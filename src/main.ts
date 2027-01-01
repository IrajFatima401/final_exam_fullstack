import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import {
  ArgumentsHost,
  BadRequestException,
  Body,
  Catch,
  Controller,
  ExceptionFilter,
  Get,
  Header,
  HttpCode,
  HttpException,
  HttpStatus,
  Module,
  Param,
  Post,
  Query,
  Req,
  Sse,
  UseGuards,
  ValidationPipe,
} from "@nestjs/common";
import {
  json as expressJson,
  NextFunction,
  Request,
  Response,
  static as files,
} from "express";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { concatMap, from, timer } from "rxjs";

import { init, db, Ledger } from "./store";
import {
  Command,
  findEarliestCommonRegister,
  generatePrintableRuling,
  Login,
  opening,
  RefreshRequest,
} from "./hearing";
import {
  analyse,
  charter,
  compile,
  decode,
  exportClaimCertificate,
  findMinimumSupport,
  findSmallestUnfoundedSet,
  fullPlan,
  getActiveCharterIR,
  plan,
  report,
  simulatePriorityClerk,
} from "./logic";
import { Note } from "./mail";
import { AuthService, SessionGuard } from "./auth.service";
import { PressService } from "./press.service";
import { AppealService } from "./appeal.service";
import { BrokerService } from "./broker";
import {
  extractTraceContext,
  httpLatency,
  INSTANCE_ID,
  queryTraces,
  recordSpan,
  redactSensitive,
  register,
} from "./telemetry";

type AuthedRequest = Request & {
  actor: string;
  sessionId?: string;
  requestId?: string;
  traceId?: string;
};

// Per-client analysis rate limiter (bounds amount of heavy analysis accepted per client)
const clientAnalysisWindow = new Map<
  string,
  { count: number; resetAt: number }
>();
const MAX_ANALYSIS_PER_MIN = Number(process.env.MAX_ANALYSIS_PER_MIN || 180);

function enforceAnalysisBudget(req: Request) {
  const ip = req.ip || req.socket?.remoteAddress || "local";
  const now = Date.now();
  const cur = clientAnalysisWindow.get(ip);
  if (!cur || now > cur.resetAt) {
    clientAnalysisWindow.set(ip, { count: 1, resetAt: now + 60_000 });
    return;
  }
  cur.count += 1;
  if (cur.count > MAX_ANALYSIS_PER_MIN) {
    throw new HttpException(
      {
        message: `Analysis budget exceeded (${MAX_ANALYSIS_PER_MIN}/min per client)`,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

@Catch()
class StructuredExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<AuthedRequest>();

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    const rawResp =
      exception instanceof HttpException ? exception.getResponse() : null;

    let message = "Internal server error";
    let diagnostics: unknown = undefined;
    let extra: Record<string, unknown> = {};

    if (typeof rawResp === "string") {
      message = rawResp;
    } else if (rawResp && typeof rawResp === "object") {
      const obj = rawResp as Record<string, unknown>;
      if (Array.isArray(obj.message)) {
        message = obj.message.join("; ");
        diagnostics = obj.message;
      } else if (typeof obj.message === "string") {
        message = obj.message;
      }
      if (obj.diagnostics) diagnostics = obj.diagnostics;
      if (obj.lastAcceptedRevision) {
        extra = { lastAcceptedRevision: obj.lastAcceptedRevision };
      }
    } else if (exception instanceof Error) {
      message = exception.message;
    }

    res.status(status).json(
      redactSensitive({
        statusCode: status,
        message,
        ...(diagnostics !== undefined ? { diagnostics } : {}),
        ...extra,
        requestId: req.requestId || res.getHeader("X-Request-Id"),
        instance: INSTANCE_ID,
        traceId: req.traceId || res.getHeader("X-Trace-Id"),
      }),
    );
  }
}

@Controller()
class PublicController {
  constructor(private readonly authService: AuthService) {}

  @Get("health")
  async health() {
    await db.query("SELECT 1");
    return {
      ok: true,
      node: INSTANCE_ID,
      charterRevision: getActiveCharterIR().revisionHash,
      version: process.env.RELEASE_VERSION || "1.0.0",
    };
  }

  @Get("metrics")
  @Header("Content-Type", "text/plain; version=0.0.4")
  metrics() {
    return register.metrics();
  }

  @Get("api/openapi")
  openapi() {
    if (existsSync("ops/openapi.json")) {
      return JSON.parse(readFileSync("ops/openapi.json", "utf8"));
    }
    return {
      openapi: "3.1.0",
      info: { title: "Postmark Tribunal API", version: "1.0.0" },
    };
  }

  @Post("login")
  async login(@Body() input: Login) {
    return this.authService.login(input.name, input.password);
  }

  @Post("auth/refresh")
  @HttpCode(200)
  async refresh(@Body() input: RefreshRequest) {
    return this.authService.refresh(input.refreshToken);
  }
}

@Controller("api")
@UseGuards(SessionGuard)
class CharterAndConsoleController {
  constructor(
    private readonly authService: AuthService,
    private readonly ledger: Ledger,
    private readonly pressService: PressService,
    private readonly appealService: AppealService,
  ) {}

  @Post("logout")
  @HttpCode(200)
  logout(@Req() req: AuthedRequest) {
    return this.authService.logout(req.sessionId);
  }

  @Get("charter")
  async getCharter(@Query("revision") revision?: string) {
    if (revision) {
      const ir = await this.ledger.resolveCharterIR(revision);
      return {
        title: ir.title,
        letters: ir.letters,
        rules: ir.rules.map((r) => r.raw),
        starts: ir.starts,
        required: ir.required,
        forbidden: ir.forbidden,
        alarm: ir.alarm,
        permits: ir.permits,
        revisionHash: ir.revisionHash,
      };
    }
    return {
      ...charter,
      revisionHash: getActiveCharterIR().revisionHash,
    };
  }

  @Get("charter/revisions")
  charterRevisions() {
    return this.ledger.listCharterRevisions();
  }

  @Post("charter")
  async importCharter(@Body() body: Record<string, unknown>) {
    const payload =
      typeof body?.rawInput === "string" ? body.rawInput : JSON.stringify(body);
    if (Buffer.byteLength(payload, "utf8") > 65_536) {
      throw new BadRequestException("Charter import exceeds 64 KB limit");
    }
    return this.ledger.importCharter(payload);
  }

  @Get("exhibits/a1")
  exhibitA1() {
    return this.appealService.buildExhibitA1Correspondence();
  }

  @Get("exhibits/a2")
  exhibitA2() {
    const raw = existsSync("data/exhibits/exhibit-a2-clerk.json")
      ? readFileSync("data/exhibits/exhibit-a2-clerk.json", "utf8")
      : JSON.stringify(charter);
    const ir = getActiveCharterIR();
    const a2IR = existsSync("data/exhibits/exhibit-a2-clerk.json")
      ? require("./interpreter").parseCharterDocument(raw)
      : ir;
    return {
      charter: JSON.parse(raw),
      unlimitedGraph: analyse([], a2IR),
      alphabeticalPriorityClerk: simulatePriorityClerk(a2IR, a2IR.starts[0]),
      limitedExperimentFourSteps: simulatePriorityClerk(
        a2IR,
        a2IR.starts[0],
        4,
      ),
    };
  }

  @Get("hearing/:id/plan")
  async getPlan(
    @Param("id") id: string,
    @Query("full") full?: string,
    @Req() req?: Request,
  ) {
    if (req) enforceAnalysisBudget(req);
    const head = await this.ledger.read(id);
    const ir = await this.ledger.resolveCharterIR(head.charterRevision);
    if (full === "true" || full === "1") {
      return fullPlan(ir);
    }
    return plan(ir);
  }

  @Get("hearing/:id/analysis")
  async analysis(
    @Param("id") id: string,
    @Query("permits") ids = "",
    @Req() req: Request,
  ) {
    enforceAnalysisBudget(req);
    const head = await this.ledger.read(id);
    const ir = await this.ledger.resolveCharterIR(head.charterRevision);
    const permitList = ids
      ? ids
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
    return analyse(permitList, ir);
  }

  @Post("hearing/:id/check")
  async check(
    @Param("id") id: string,
    @Body()
    data: {
      bits: string;
      permits?: string[];
      letter?: string;
      includeCertificate?: boolean;
    },
    @Req() req: Request,
  ) {
    enforceAnalysisBudget(req);
    const head = await this.ledger.read(id);
    const ir = await this.ledger.resolveCharterIR(head.charterRevision);
    if (
      typeof data?.bits !== "string" ||
      data.bits.length !== ir.letters.length ||
      /[^01]/.test(data.bits)
    ) {
      throw new BadRequestException("Invalid word");
    }
    const permits = data.permits ?? [];
    const rep = report(decode(data.bits, ir), compile(permits, ir), ir);
    const support =
      data.letter && ir.letters.includes(data.letter)
        ? findMinimumSupport(ir, data.bits, data.letter, permits)
        : undefined;
    const unfounded =
      rep.terminal && !rep.grounded
        ? findSmallestUnfoundedSet(ir, data.bits, permits)
        : undefined;
    const certificate =
      data.includeCertificate && rep.terminal
        ? exportClaimCertificate(ir, data.bits, permits)
        : undefined;

    return {
      ...rep,
      ...(support ? { support } : {}),
      ...(unfounded ? { unfounded } : {}),
      ...(certificate ? { certificate } : {}),
    };
  }

  @Get("hearing/:id/bulletins")
  bulletins(@Param("id") id: string) {
    return this.pressService.readBulletinsEdition(id);
  }

  @Post("hearing/:id/reconcile")
  reconcile(
    @Param("id") id: string,
    @Body() body?: { rebuildMissing?: boolean },
  ) {
    return this.pressService.reconcileAndRebuildEdition(id, {
      rebuildMissing: Boolean(body?.rebuildMissing),
    });
  }

  @Get("hearing/:id/notes")
  notes(@Param("id") id: string) {
    return this.ledger.readNotes(id);
  }

  @Post("hearing/:id/notes")
  writeNote(
    @Param("id") id: string,
    @Body() note: Note,
    @Req() req: AuthedRequest,
  ) {
    return this.ledger.writeNote(id, note, req.actor);
  }

  @Sse("hearing/:id/feed")
  feed(
    @Param("id") id: string,
    @Query("after") after = "0",
    @Req() req: Request,
  ) {
    const lastEventHeader = req.headers["last-event-id"];
    let cursor = Number(
      typeof lastEventHeader === "string" && lastEventHeader !== ""
        ? lastEventHeader
        : after,
    );
    if (!Number.isFinite(cursor) || cursor < 0) cursor = 0;

    return timer(0, 1000).pipe(
      concatMap(() => this.ledger.events(id)),
      concatMap((rows) =>
        from(
          rows
            .filter((e) => e.version > cursor)
            .map((e) => {
              cursor = e.version;
              return {
                id: String(e.version),
                data: {
                  hearing: id,
                  version: e.version,
                  actor: e.actor,
                  action: e.command.action,
                  letter: e.command.letter ?? null,
                  bits: e.snapshot.trace.at(-1) ?? "",
                  phase: e.snapshot.phase,
                  at: e.at,
                },
              };
            }),
        ),
      ),
    );
  }

  @Get("hearing/:id")
  state(@Param("id") id: string, @Query("at") at?: string) {
    return this.ledger.read(id, at === undefined ? undefined : Number(at));
  }

  @Get("hearing/:id/events")
  events(@Param("id") id: string) {
    return this.ledger.events(id);
  }

  @Get("hearing/:id/ruling")
  async ruling(@Param("id") id: string) {
    const headRow = await db
      .getRepository(require("./store").Hearing)
      .findOneBy({ id });
    const st = headRow?.state ?? opening();
    const ir = await this.ledger.resolveCharterIR(st.charterRevision);
    return generatePrintableRuling(id, st, ir);
  }

  @Post("hearing/:id/fork")
  async forkConvergence(
    @Param("id") id: string,
    @Body()
    body: {
      officialWord: string;
      forkWord: string;
      permits?: string[];
    },
  ) {
    const head = await this.ledger.read(id);
    const ir = await this.ledger.resolveCharterIR(head.charterRevision);
    if (
      typeof body?.officialWord !== "string" ||
      typeof body?.forkWord !== "string" ||
      body.officialWord.length !== ir.letters.length ||
      body.forkWord.length !== ir.letters.length
    ) {
      throw new BadRequestException(
        "Provide valid officialWord and forkWord bit strings",
      );
    }
    return findEarliestCommonRegister(
      ir,
      body.officialWord,
      body.forkWord,
      body.permits ?? head.permits ?? [],
    );
  }

  @Post("hearing/:id")
  async command(
    @Param("id") id: string,
    @Body() c: Command,
    @Req() req: AuthedRequest,
  ) {
    const res = await this.ledger.apply(id, c, req.actor, req.traceId || "");
    // In single-process local mode (no external worker container), relay & process outbox asynchronously
    if (
      !process.env.DATABASE_URL &&
      process.env.DISABLE_EMBEDDED_WORKER !== "true"
    ) {
      setImmediate(() => {
        void this.pressService
          .relayOutboxBatch()
          .then(() => this.pressService.runWorkerTick("local-press-1"))
          .catch(() => {});
      });
    }
    return res;
  }

  // Resumable Permit Jobs & Press Operations
  @Post("jobs/plan")
  async submitPlanJob(
    @Body()
    body: {
      immunePermitIds?: string[];
      excludedStartIndices?: number[];
      charterRevision?: string;
    },
    @Req() req: AuthedRequest,
  ) {
    enforceAnalysisBudget(req);
    const job = await this.pressService.submitPermitJob(
      body,
      req.traceId || "",
    );
    if (
      !process.env.DATABASE_URL &&
      process.env.DISABLE_EMBEDDED_WORKER !== "true"
    ) {
      setImmediate(() => {
        void this.pressService
          .processPendingPermitJobsTick("local-press-1")
          .catch(() => {});
      });
    }
    return job;
  }

  @Get("jobs/plan/:jobId")
  getPlanJob(@Param("jobId") jobId: string) {
    return this.pressService.getPermitJobStatus(jobId);
  }

  @Post("jobs/plan/:jobId/cancel")
  @HttpCode(200)
  cancelPlanJob(@Param("jobId") jobId: string) {
    return this.pressService.cancelPermitJob(jobId);
  }

  @Get("press/audit")
  async pressAudit() {
    return {
      fencingAudit: await this.pressService.listFencingAudit(),
      quarantine: await this.pressService.listQuarantine(),
    };
  }

  @Post("press/quarantine/:qid/redrive")
  redrive(@Param("qid") qid: string) {
    return this.pressService.redriveQuarantined(Number(qid));
  }

  @Get("telemetry/traces")
  traces(@Query("traceId") traceId?: string) {
    return {
      instance: INSTANCE_ID,
      spans: queryTraces(traceId, 150),
    };
  }

  // Part D Appeal Endpoints
  @Post("appeals/predictions")
  createPrediction(
    @Body()
    body: {
      oldCharter: Record<string, unknown> | string;
      newCharter: Record<string, unknown> | string;
      targetConclusion:
        | "operational_accepted"
        | "grounded_count"
        | "optimal_permit_cost"
        | "fixed_count";
      predictedEffect: string;
      reason: string;
    },
  ) {
    return this.appealService.recordPrediction(body as never);
  }

  @Get("appeals/predictions")
  listPredictions() {
    return this.appealService.listPredictions();
  }

  @Post("appeals/predictions/:predId/evaluate")
  @HttpCode(200)
  evaluatePrediction(
    @Param("predId") predId: string,
    @Body() body?: { correctionNote?: string },
  ) {
    return this.appealService.evaluatePrediction(predId, body?.correctionNote);
  }

  @Post("appeals/counterexample")
  @HttpCode(200)
  counterexample(
    @Body()
    body: {
      claimId:
        | "fixed_implies_grounded"
        | "priority_termination_implies_all_runs_finite"
        | "every_charter_has_fixed_register";
    },
  ) {
    return this.appealService.buildMinimalCounterexample(
      body?.claimId || "priority_termination_implies_all_runs_finite",
    );
  }

  @Get("appeals/bundle/:hearingId")
  appealBundle(
    @Param("hearingId") hearingId: string,
    @Query("incident") incident?: string,
  ) {
    return this.appealService.exportAppealBundle(hearingId, incident);
  }
}

// Explicit NestJS Modular Boundaries (Part C — Authority and Service Boundaries)
@Module({
  providers: [BrokerService, AuthService, SessionGuard],
  exports: [BrokerService, AuthService, SessionGuard],
})
export class AuthModule {}

@Module({
  providers: [Ledger],
  exports: [Ledger],
})
export class LedgerModule {}

@Module({
  imports: [LedgerModule],
  providers: [PressService],
  exports: [PressService],
})
export class PressModule {}

@Module({
  imports: [LedgerModule],
  providers: [AppealService],
  exports: [AppealService],
})
export class AppealModule {}

@Module({
  imports: [AuthModule, LedgerModule, PressModule, AppealModule],
  controllers: [PublicController, CharterAndConsoleController],
})
export class AppModule {}

export async function createPostmarkApp() {
  await init();
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  app.use(expressJson({ limit: "128kb" }));
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );
  app.useGlobalFilters(new StructuredExceptionFilter());

  app.use((req: AuthedRequest, res: Response, next: NextFunction) => {
    const requestId = randomUUID();
    const { traceId, parentSpanId } = extractTraceContext(
      req.headers as Record<string, unknown>,
    );
    const startMs = Date.now();
    const stop = httpLatency.startTimer();

    req.requestId = requestId;
    req.traceId = traceId;
    res.setHeader("X-Request-Id", requestId);
    res.setHeader("X-Node", INSTANCE_ID);
    res.setHeader("X-Trace-Id", traceId);

    res.on("finish", () => {
      const routeLabel = req.route?.path
        ? String(req.route.path)
        : req.path.startsWith("/api/hearing/")
          ? "/api/hearing/:id"
          : req.path;
      const seconds = stop({
        method: req.method,
        route: routeLabel,
        status: String(res.statusCode),
        replica: INSTANCE_ID,
      });

      recordSpan({
        traceId,
        parentSpanId,
        name: `${req.method} ${routeLabel}`,
        service: "postmark-api",
        startMs,
        status: res.statusCode >= 400 ? "ERROR" : "OK",
        attributes: {
          requestId,
          method: req.method,
          path: req.path,
          status: res.statusCode,
        },
      });

      if (process.env.QUIET_HTTP_LOGS !== "true") {
        console.log(
          JSON.stringify(
            redactSensitive({
              request: requestId,
              traceId,
              node: INSTANCE_ID,
              method: req.method,
              path: req.path,
              status: res.statusCode,
              seconds,
            }),
          ),
        );
      }
    });
    next();
  });

  app.use(files("public"));
  // SPA fallback for client-side React Router routes (/editor, /desk, /laboratory, /margins, /journal, /split-docket, /appeal)
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (
      req.method === "GET" &&
      !req.path.startsWith("/api") &&
      !req.path.startsWith("/health") &&
      !req.path.startsWith("/metrics") &&
      !req.path.startsWith("/login") &&
      !req.path.startsWith("/auth") &&
      existsSync("public/index.html")
    ) {
      res.sendFile("index.html", { root: "public" });
      return;
    }
    next();
  });

  return app;
}

async function main() {
  const app = await createPostmarkApp();
  await app.listen(
    Number(process.env.PORT || 3000),
    process.env.HOST || "127.0.0.1",
  );
}

if (require.main === module) {
  void main();
}
