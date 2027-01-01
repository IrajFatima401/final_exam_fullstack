import {
  Injectable,
  ExecutionContext,
  UnauthorizedException,
  BadRequestException,
} from "@nestjs/common";
import { compare, hashSync } from "bcryptjs";
import jwt from "jsonwebtoken";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { db, runSerializedTransaction } from "./store";
import { SessionEntity } from "./entities";
import { defaultBroker } from "./broker";

const secret = process.env.JWT_SECRET || randomBytes(48).toString("hex");
if (
  process.env.DATABASE_URL &&
  (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32)
) {
  throw new Error("Set a shared signing key (JWT_SECRET >= 32 chars)");
}

const credentials = new Map(
  ["clerk", "inspector", "judge"].map((role) => {
    const pass = process.env[role.toUpperCase() + "_PASSWORD"];
    if (process.env.DATABASE_URL && !pass) {
      throw new Error("Configure role passwords");
    }
    return [role, hashSync(pass || role + "-local", 10)];
  }),
);

const JWT_OPTS = { issuer: "postmark", audience: "console" };
const ACCESS_TTL_SECONDS = Number(process.env.ACCESS_TTL_SECONDS || 900); // 15 minutes short-lived credential
const REFRESH_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

@Injectable()
export class AuthService {
  async login(name: string, password: string) {
    const hash = credentials.get(name);
    if (!hash || !(await compare(password, hash))) {
      throw new UnauthorizedException("Invalid credentials");
    }

    const sessionId = randomUUID();
    const rawRefreshSecret = randomBytes(32).toString("hex");
    const refreshToken = `${sessionId}.${rawRefreshSecret}`;
    const now = new Date();
    const expiresAt = new Date(now.getTime() + REFRESH_TTL_MS).toISOString();

    await db.getRepository(SessionEntity).insert({
      sessionId,
      actor: name,
      refreshTokenHash: sha256(refreshToken),
      generation: 1,
      revoked: false,
      expiresAt,
      createdAt: now.toISOString(),
    });

    const token = jwt.sign({ sid: sessionId, gen: 1 }, secret, {
      ...JWT_OPTS,
      subject: name,
      expiresIn: ACCESS_TTL_SECONDS,
    });

    return {
      role: name,
      token,
      refreshToken,
      sessionId,
      generation: 1,
      expiresIn: ACCESS_TTL_SECONDS,
    };
  }

  /**
   * Rotates both access and refresh credentials atomically.
   * When two simultaneous renewal requests race with the same refresh token,
   * exactly one commits generation N -> N+1 and the concurrent contender receives 401.
   */
  async refresh(presentedRefreshToken: string) {
    const dotIdx = presentedRefreshToken.indexOf(".");
    if (dotIdx <= 0) {
      throw new UnauthorizedException("Malformed refresh token");
    }
    const sessionId = presentedRefreshToken.slice(0, dotIdx);
    const presentedHash = sha256(presentedRefreshToken);

    return runSerializedTransaction(async (manager) => {
      const repo = manager.getRepository(SessionEntity);
      const session = await repo.findOne({
        where: { sessionId },
        ...(process.env.DATABASE_URL
          ? { lock: { mode: "pessimistic_write" as const } }
          : {}),
      });

      if (!session || session.revoked) {
        throw new UnauthorizedException("Session is invalid or signed out");
      }
      if (new Date(session.expiresAt).getTime() <= Date.now()) {
        throw new UnauthorizedException("Session has expired");
      }
      if (session.refreshTokenHash !== presentedHash) {
        // Simultaneous renewal loser or token replay attempt: reject immediately
        throw new UnauthorizedException(
          "Refresh token has already been rotated or invalidated",
        );
      }

      const nextGeneration = session.generation + 1;
      const nextRefreshToken = `${sessionId}.${randomBytes(32).toString("hex")}`;
      session.generation = nextGeneration;
      session.refreshTokenHash = sha256(nextRefreshToken);
      await repo.save(session);

      const token = jwt.sign({ sid: sessionId, gen: nextGeneration }, secret, {
        ...JWT_OPTS,
        subject: session.actor,
        expiresIn: ACCESS_TTL_SECONDS,
      });

      return {
        role: session.actor,
        token,
        refreshToken: nextRefreshToken,
        sessionId,
        generation: nextGeneration,
        expiresIn: ACCESS_TTL_SECONDS,
      };
    });
  }

  /**
   * Revokes the shared session record in PostgreSQL/SQL.js and broadcasts revocation
   * to Redis so sign-out immediately takes effect across ALL stateless API replicas.
   */
  async logout(sessionId?: string) {
    if (!sessionId) return { ok: true };
    await db
      .getRepository(SessionEntity)
      .update({ sessionId }, { revoked: true });
    await defaultBroker.setCache(
      `session:${sessionId}:revoked`,
      "1",
      ACCESS_TTL_SECONDS + 120,
    );
    return { ok: true, sessionId, revoked: true };
  }

  async verifyAccessToken(rawToken: string): Promise<{
    actor: string;
    sessionId?: string;
  }> {
    let payload: jwt.JwtPayload;
    try {
      payload = jwt.verify(rawToken, secret, {
        ...JWT_OPTS,
        algorithms: ["HS256"],
      }) as jwt.JwtPayload;
    } catch {
      throw new UnauthorizedException("Invalid or expired access token");
    }

    const actor = payload.sub;
    if (!actor || !["clerk", "inspector", "judge"].includes(actor)) {
      throw new UnauthorizedException("Invalid role claim");
    }

    const sid = typeof payload.sid === "string" ? payload.sid : undefined;
    if (sid) {
      // Fast revocation check in Redis, backed by shared database session table across replicas
      const cachedRevoked = await defaultBroker.getCache(
        `session:${sid}:revoked`,
      );
      if (cachedRevoked === "1") {
        throw new UnauthorizedException("Session has been signed out");
      }
      const session = await db
        .getRepository(SessionEntity)
        .findOneBy({ sessionId: sid });
      if (!session || session.revoked) {
        await defaultBroker.setCache(
          `session:${sid}:revoked`,
          "1",
          ACCESS_TTL_SECONDS + 60,
        );
        throw new UnauthorizedException("Session has been signed out");
      }
    }

    return { actor, sessionId: sid };
  }
}

@Injectable()
export class SessionGuard {
  constructor(private readonly authService: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const headerAuth = req.headers.authorization || "";
    const queryToken =
      typeof req.query?.access_token === "string" ? req.query.access_token : "";
    const rawToken = headerAuth.startsWith("Bearer ")
      ? headerAuth.slice(7)
      : queryToken;

    if (!rawToken) {
      throw new UnauthorizedException("Missing bearer credentials");
    }

    const { actor, sessionId } =
      await this.authService.verifyAccessToken(rawToken);
    req.actor = actor;
    req.sessionId = sessionId;

    if (req.params?.id && !/^[a-z0-9-]{1,40}$/.test(req.params.id)) {
      throw new BadRequestException(
        "Invalid hearing identifier (expected 1-40 lowercase letters, digits or hyphens)",
      );
    }
    return true;
  }
}
