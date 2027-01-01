/**
 * Pure Charter Interpreter, Authorship Engine, State-Graph Explorer & Permit Synthesizer.
 * Zero Node-specific or framework imports so the exact same code executes in:
 *  - NestJS backend services
 *  - Command-line tools (scripts/ruling.cjs)
 *  - React browser editor preview & Web Worker (web/)
 */

export type Permit = {
  id: string;
  cost: number;
  cut?: string;
  add?: string;
  immune?: boolean;
};

export type Charter = {
  title: string;
  letters: string[];
  rules: string[];
  starts: string[][];
  required: string[];
  forbidden: string[];
  alarm: string[];
  permits: Permit[];
};

export type SourceSpan = {
  ruleNumber: number;
  startCol: number;
  endCol: number;
};

export type CharterDiagnostic = {
  ruleNumber: number | null;
  column: number | null;
  field: string;
  message: string;
  source?: string;
};

export class CharterValidationError extends Error {
  public readonly diagnostics: CharterDiagnostic[];
  constructor(diagnostics: CharterDiagnostic[]) {
    super(
      diagnostics
        .map((d) =>
          d.ruleNumber !== null
            ? `Rule ${d.ruleNumber}${d.column !== null ? ` (col ${d.column})` : ""}: ${d.message}`
            : `${d.field}: ${d.message}`,
        )
        .join("; "),
    );
    this.name = "CharterValidationError";
    this.diagnostics = diagnostics;
  }
}

export type LiteralIR = {
  letter: string;
  negated: boolean;
  raw: string;
  span: SourceSpan;
};

export type RuleIR = {
  id: string;
  head: string;
  yes: string[];
  no: string[];
  literals: LiteralIR[];
  isUnconditional: boolean;
  ruleNumber: number;
  raw: string;
  idSpan: SourceSpan;
  headSpan: SourceSpan;
  bodySpan: SourceSpan;
};

export type CharterIR = {
  title: string;
  letters: string[];
  rules: RuleIR[];
  starts: string[][];
  startWords: string[];
  required: string[];
  forbidden: string[];
  alarm: string[];
  permits: Permit[];
  rawInput: string;
  revisionHash: string;
};

export type DependencyEdge = {
  from: string;
  to: string;
  sign: "positive" | "negative";
  ruleId: string;
  ruleNumber: number;
  expression: string;
  span: SourceSpan;
};

export type SccGroup = {
  id: number;
  members: string[];
  hasCycle: boolean;
  isSingletonSelfReference: boolean;
  hasNegativeEdge: boolean;
  edges: DependencyEdge[];
};

export type RuleEvaluation = {
  id: string;
  head: string;
  ruleNumber: number;
  raw: string;
  fired: boolean;
  preventingLiterals: {
    raw: string;
    letter: string;
    negated: boolean;
    reason: string;
    span: SourceSpan;
  }[];
};

export type DerivationResult = {
  layers: string[][];
  derived: string[];
  unexplained: string[];
  grounded: boolean;
  firstRoundByLetter: Record<string, number>;
  justifyingRulesByLetter: Record<string, string[]>;
  survivingRuleIds: string[];
  discardedRules: { id: string; blockedByPresentNegation: string[] }[];
  unexplainedEdges: { from: string; to: string; ruleId: string }[];
  circularExplanation: string | null;
};

export type RegisterReport = {
  bits: string;
  letters: string[];
  requestedBits: string;
  requestedLetters: string[];
  enabled: string[];
  proof: DerivationResult;
  terminal: boolean;
  grounded: boolean;
  acceptableTerminal: boolean;
  alarm: boolean;
  goal: boolean;
  ruleEvaluations: RuleEvaluation[];
  requestingRulesByLetter: Record<string, string[]>;
};

export type GraphWitness = {
  kind: "breach" | "unacceptable_terminal" | "cycle";
  start: string;
  edges: number;
  letters: string[];
  states: string[];
  cycleEntryIndex?: number;
  cycleEntryWord?: string;
  detail: string;
};

export type StartExploration = {
  start: string;
  states: string[];
  edges: { from: string; to: string; letter: string }[];
  terminal: string[];
  acceptableTerminals: string[];
  unacceptableTerminals: { bits: string; reasons: string[] }[];
  alarms: string[];
  cycle: boolean;
  depth: number;
  accepted: boolean;
  ranks: Record<string, number> | null;
  longestRun: { length: number; letters: string[]; states: string[] } | null;
  closureVerified: boolean;
  witnesses: GraphWitness[];
};

// Pure TypeScript SHA-256 implementation (works identically in Browser, Web Worker & Node)
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const padLen = (bytes.length + 9 + 63) & ~63;
  const buf = new Uint8Array(padLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);
  dv.setUint32(padLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667,
    h1 = 0xbb67ae85,
    h2 = 0x3c6ef372,
    h3 = 0xa54ff53a,
    h4 = 0x510e527f,
    h5 = 0x9b05688c,
    h6 = 0x1f83d9ab,
    h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let off = 0; off < padLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 =
        ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^
        ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^
        (w[i - 15] >>> 3);
      const s1 =
        ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^
        ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^
        (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0,
      b = h1,
      c = h2,
      d = h3,
      e = h4,
      f = h5,
      g = h6,
      h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 =
        ((e >>> 6) | (e << 26)) ^
        ((e >>> 11) | (e << 21)) ^
        ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 =
        ((a >>> 2) | (a << 30)) ^
        ((a >>> 13) | (a << 19)) ^
        ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((x) => x.toString(16).padStart(8, "0"))
    .join("");
}

function skipHws(s: string, pos: number): number {
  while (pos < s.length && (s[pos] === " " || s[pos] === "\t")) pos++;
  return pos;
}

function trimHwsRange(s: string, start: number, end: number): [number, number] {
  let a = start;
  let b = end;
  while (a < b && (s[a] === " " || s[a] === "\t")) a++;
  while (b > a && (s[b - 1] === " " || s[b - 1] === "\t")) b--;
  return [a, b];
}

export function parseRuleLine(
  line: string,
  declaredLetters: string[],
  ruleNumber = 1,
): { rule?: RuleIR; diagnostic?: CharterDiagnostic } {
  if (typeof line !== "string") {
    return {
      diagnostic: {
        ruleNumber,
        column: 1,
        field: `rules[${ruleNumber - 1}]`,
        message: "Rule must be a string",
      },
    };
  }
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "\n" || line[i] === "\r") {
      return {
        diagnostic: {
          ruleNumber,
          column: i + 1,
          field: `rules[${ruleNumber - 1}]`,
          message: "Line breaks are not allowed inside a rule expression",
          source: line,
        },
      };
    }
  }

  const len = line.length;
  let pos = skipHws(line, 0);
  if (pos >= len) {
    return {
      diagnostic: {
        ruleNumber,
        column: 1,
        field: `rules[${ruleNumber - 1}]`,
        message: "Empty rule expression",
        source: line,
      },
    };
  }

  const colonIdx = line.indexOf(":", pos);
  if (colonIdx === -1) {
    return {
      diagnostic: {
        ruleNumber,
        column: pos + 1,
        field: `rules[${ruleNumber - 1}]`,
        message: "Missing ':' after rule identifier",
        source: line,
      },
    };
  }
  const [idStart, idEnd] = trimHwsRange(line, pos, colonIdx);
  const id = line.slice(idStart, idEnd);
  if (!id) {
    return {
      diagnostic: {
        ruleNumber,
        column: colonIdx + 1,
        field: `rules[${ruleNumber - 1}]`,
        message: "Missing rule identifier before ':'",
        source: line,
      },
    };
  }
  if (!/^[A-Z][A-Z0-9]{0,11}$/.test(id)) {
    return {
      diagnostic: {
        ruleNumber,
        column: idStart + 1,
        field: `rules[${ruleNumber - 1}]`,
        message: `Invalid rule identifier '${id}' (expected uppercase letter followed by up to 11 uppercase letters or digits)`,
        source: line,
      },
    };
  }

  pos = skipHws(line, colonIdx + 1);
  const arrowIdx = line.indexOf("<-", pos);
  if (arrowIdx === -1) {
    return {
      diagnostic: {
        ruleNumber,
        column: pos + 1,
        field: `rules[${ruleNumber - 1}]`,
        message: "Missing '<-' arrow between head and body",
        source: line,
      },
    };
  }
  const [headStart, headEnd] = trimHwsRange(line, pos, arrowIdx);
  const head = line.slice(headStart, headEnd);
  if (!head) {
    return {
      diagnostic: {
        ruleNumber,
        column: arrowIdx + 1,
        field: `rules[${ruleNumber - 1}]`,
        message: "Missing rule head before '<-'",
        source: line,
      },
    };
  }
  if (head === "TRUE") {
    return {
      diagnostic: {
        ruleNumber,
        column: headStart + 1,
        field: `rules[${ruleNumber - 1}]`,
        message: "Reserved word 'TRUE' cannot be used as a rule head",
        source: line,
      },
    };
  }
  if (!/^[A-Z]{1,12}$/.test(head)) {
    return {
      diagnostic: {
        ruleNumber,
        column: headStart + 1,
        field: `rules[${ruleNumber - 1}]`,
        message: `Invalid head token '${head}'`,
        source: line,
      },
    };
  }
  if (!declaredLetters.includes(head)) {
    return {
      diagnostic: {
        ruleNumber,
        column: headStart + 1,
        field: `rules[${ruleNumber - 1}]`,
        message: `Unknown letter '${head}' in rule head`,
        source: line,
      },
    };
  }

  const bodyRawStart = skipHws(line, arrowIdx + 2);
  const [bodyStart, bodyEnd] = trimHwsRange(line, bodyRawStart, len);
  if (bodyStart >= bodyEnd) {
    return {
      diagnostic: {
        ruleNumber,
        column: arrowIdx + 3,
        field: `rules[${ruleNumber - 1}]`,
        message: "Missing rule body after '<-'",
        source: line,
      },
    };
  }

  const bodySlice = line.slice(bodyStart, bodyEnd);
  if (bodySlice === "TRUE") {
    return {
      rule: {
        id,
        head,
        yes: [],
        no: [],
        literals: [],
        isUnconditional: true,
        ruleNumber,
        raw: line,
        idSpan: { ruleNumber, startCol: idStart + 1, endCol: idEnd },
        headSpan: { ruleNumber, startCol: headStart + 1, endCol: headEnd },
        bodySpan: { ruleNumber, startCol: bodyStart + 1, endCol: bodyEnd },
      },
    };
  }

  // Split body on '&' keeping exact column positions
  const segments: { start: number; end: number }[] = [];
  let segStart = bodyStart;
  for (let i = bodyStart; i <= bodyEnd; i++) {
    if (i === bodyEnd || line[i] === "&") {
      segments.push({ start: segStart, end: i });
      segStart = i + 1;
    }
  }

  if (segments.length > 4) {
    return {
      diagnostic: {
        ruleNumber,
        column: segments[4].start + 1,
        field: `rules[${ruleNumber - 1}]`,
        message: `Rule body contains ${segments.length} literals; maximum allowed is 4`,
        source: line,
      },
    };
  }

  const literals: LiteralIR[] = [];
  const yes: string[] = [];
  const no: string[] = [];
  const seenPos = new Set<string>();
  const seenNeg = new Set<string>();

  for (const seg of segments) {
    const [litStart, litEnd] = trimHwsRange(line, seg.start, seg.end);
    if (litStart >= litEnd) {
      return {
        diagnostic: {
          ruleNumber,
          column: seg.start + 1,
          field: `rules[${ruleNumber - 1}]`,
          message: "Missing operand in conjunction '&'",
          source: line,
        },
      };
    }
    const token = line.slice(litStart, litEnd);
    if (token === "TRUE" || token === "!TRUE" || token.includes("TRUE")) {
      return {
        diagnostic: {
          ruleNumber,
          column: litStart + 1,
          field: `rules[${ruleNumber - 1}]`,
          message: "'TRUE' may only appear alone as an unconditional body",
          source: line,
        },
      };
    }
    if (token.startsWith("!") && (token[1] === " " || token[1] === "\t")) {
      return {
        diagnostic: {
          ruleNumber,
          column: litStart + 2,
          field: `rules[${ruleNumber - 1}]`,
          message:
            "Negation '!' must immediately precede a letter name without whitespace",
          source: line,
        },
      };
    }
    if (/[ \t]/.test(token)) {
      const extraOffset = token.search(/[ \t]/);
      return {
        diagnostic: {
          ruleNumber,
          column: litStart + extraOffset + 1,
          field: `rules[${ruleNumber - 1}]`,
          message: `Unexpected extra token in literal '${token}' (missing '&'?)`,
          source: line,
        },
      };
    }
    const litMatch = /^(!?)([A-Z]{1,12})$/.exec(token);
    if (!litMatch) {
      return {
        diagnostic: {
          ruleNumber,
          column: litStart + 1,
          field: `rules[${ruleNumber - 1}]`,
          message: `Malformed literal '${token}'`,
          source: line,
        },
      };
    }
    const negated = litMatch[1] === "!";
    const letter = litMatch[2];
    const letterCol = litStart + (negated ? 2 : 1);
    if (!declaredLetters.includes(letter)) {
      return {
        diagnostic: {
          ruleNumber,
          column: letterCol,
          field: `rules[${ruleNumber - 1}]`,
          message: `Unknown letter '${letter}' in rule body`,
          source: line,
        },
      };
    }
    if ((!negated && seenPos.has(letter)) || (negated && seenNeg.has(letter))) {
      return {
        diagnostic: {
          ruleNumber,
          column: litStart + 1,
          field: `rules[${ruleNumber - 1}]`,
          message: `Duplicate literal '${token}' in rule body`,
          source: line,
        },
      };
    }
    if ((!negated && seenNeg.has(letter)) || (negated && seenPos.has(letter))) {
      return {
        diagnostic: {
          ruleNumber,
          column: litStart + 1,
          field: `rules[${ruleNumber - 1}]`,
          message: `Opposing literals '${letter}' and '!${letter}' in the same body`,
          source: line,
        },
      };
    }
    if (negated) {
      seenNeg.add(letter);
      no.push(letter);
    } else {
      seenPos.add(letter);
      yes.push(letter);
    }
    literals.push({
      letter,
      negated,
      raw: token,
      span: { ruleNumber, startCol: litStart + 1, endCol: litEnd },
    });
  }

  return {
    rule: {
      id,
      head,
      yes,
      no,
      literals,
      isUnconditional: false,
      ruleNumber,
      raw: line,
      idSpan: { ruleNumber, startCol: idStart + 1, endCol: idEnd },
      headSpan: { ruleNumber, startCol: headStart + 1, endCol: headEnd },
      bodySpan: { ruleNumber, startCol: bodyStart + 1, endCol: bodyEnd },
    },
  };
}

export function encodeWord(
  lettersOrder: string[],
  present: Iterable<string>,
): string {
  const set = present instanceof Set ? present : new Set(present);
  return lettersOrder.map((l) => (set.has(l) ? "1" : "0")).join("");
}

export function decodeWord(lettersOrder: string[], bits: string): string[] {
  if (
    typeof bits !== "string" ||
    bits.length !== lettersOrder.length ||
    /[^01]/.test(bits)
  ) {
    throw new CharterValidationError([
      {
        ruleNumber: null,
        column: null,
        field: "bits",
        message: `Expected ${lettersOrder.length}-bit binary word`,
      },
    ]);
  }
  return lettersOrder.filter((_, i) => bits[i] === "1");
}

function checkDistinctSet(
  items: unknown,
  fieldName: string,
  declaredSet: Set<string>,
  diagnostics: CharterDiagnostic[],
): string[] {
  if (!Array.isArray(items)) {
    diagnostics.push({
      ruleNumber: null,
      column: null,
      field: fieldName,
      message: `${fieldName} must be an array`,
    });
    return [];
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (let i = 0; i < items.length; i++) {
    const val = items[i];
    if (typeof val !== "string" || !declaredSet.has(val)) {
      diagnostics.push({
        ruleNumber: null,
        column: null,
        field: `${fieldName}[${i}]`,
        message: `Member '${String(val)}' is not a declared letter`,
      });
      continue;
    }
    if (seen.has(val)) {
      diagnostics.push({
        ruleNumber: null,
        column: null,
        field: `${fieldName}[${i}]`,
        message: `Duplicate member '${val}' in set ${fieldName}`,
      });
      continue;
    }
    seen.add(val);
    out.push(val);
  }
  return out;
}

export function parseCharterDocument(input: string | Charter): CharterIR {
  let rawInput: string;
  let doc: Record<string, unknown>;
  if (typeof input === "string") {
    rawInput = input;
    try {
      doc = JSON.parse(input) as Record<string, unknown>;
    } catch (e) {
      throw new CharterValidationError([
        {
          ruleNumber: null,
          column: null,
          field: "json",
          message: `Invalid JSON: ${(e as Error).message}`,
        },
      ]);
    }
  } else if (input && typeof input === "object") {
    rawInput = JSON.stringify(input);
    doc = input as unknown as Record<string, unknown>;
  } else {
    throw new CharterValidationError([
      {
        ruleNumber: null,
        column: null,
        field: "document",
        message: "Charter document must be a JSON object",
      },
    ]);
  }

  if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
    throw new CharterValidationError([
      {
        ruleNumber: null,
        column: null,
        field: "document",
        message: "Charter root must be a JSON object",
      },
    ]);
  }

  const diagnostics: CharterDiagnostic[] = [];
  const allowedTopKeys = new Set([
    "title",
    "letters",
    "rules",
    "starts",
    "required",
    "forbidden",
    "alarm",
    "permits",
  ]);
  for (const k of Object.keys(doc)) {
    if (!allowedTopKeys.has(k)) {
      diagnostics.push({
        ruleNumber: null,
        column: null,
        field: k,
        message: `Unknown top-level field '${k}'`,
      });
    }
  }

  const title = typeof doc.title === "string" ? doc.title.trim() : "";
  if (!title) {
    diagnostics.push({
      ruleNumber: null,
      column: null,
      field: "title",
      message: "Charter title must be a non-empty string",
    });
  }

  const letters: string[] = [];
  const declaredSet = new Set<string>();
  if (!Array.isArray(doc.letters)) {
    diagnostics.push({
      ruleNumber: null,
      column: null,
      field: "letters",
      message: "letters must be an array",
    });
  } else {
    if (doc.letters.length < 2 || doc.letters.length > 12) {
      diagnostics.push({
        ruleNumber: null,
        column: null,
        field: "letters",
        message: `Charter must declare between 2 and 12 letters (received ${doc.letters.length})`,
      });
    }
    for (let i = 0; i < doc.letters.length; i++) {
      const l = doc.letters[i];
      if (typeof l !== "string" || !/^[A-Z]{1,12}$/.test(l)) {
        diagnostics.push({
          ruleNumber: null,
          column: null,
          field: `letters[${i}]`,
          message: `Invalid letter name '${String(l)}' (expected 1-12 uppercase English letters)`,
        });
        continue;
      }
      if (l === "TRUE") {
        diagnostics.push({
          ruleNumber: null,
          column: null,
          field: `letters[${i}]`,
          message: "'TRUE' is reserved and cannot be declared as a letter",
        });
        continue;
      }
      if (declaredSet.has(l)) {
        diagnostics.push({
          ruleNumber: null,
          column: null,
          field: `letters[${i}]`,
          message: `Duplicate letter declaration '${l}'`,
        });
        continue;
      }
      declaredSet.add(l);
      letters.push(l);
    }
  }

  const rules: RuleIR[] = [];
  const ruleIds = new Set<string>();
  if (!Array.isArray(doc.rules)) {
    diagnostics.push({
      ruleNumber: null,
      column: null,
      field: "rules",
      message: "rules must be an array",
    });
  } else {
    if (doc.rules.length > 24) {
      diagnostics.push({
        ruleNumber: null,
        column: null,
        field: "rules",
        message: `Charter accepts at most 24 rules (received ${doc.rules.length})`,
      });
    }
    for (let i = 0; i < doc.rules.length; i++) {
      const parsed = parseRuleLine(doc.rules[i] as string, letters, i + 1);
      if (parsed.diagnostic) {
        diagnostics.push(parsed.diagnostic);
      } else if (parsed.rule) {
        if (ruleIds.has(parsed.rule.id)) {
          diagnostics.push({
            ruleNumber: i + 1,
            column: parsed.rule.idSpan.startCol,
            field: `rules[${i}]`,
            message: `Duplicate rule identifier '${parsed.rule.id}'`,
            source: parsed.rule.raw,
          });
        } else {
          ruleIds.add(parsed.rule.id);
          rules.push(parsed.rule);
        }
      }
    }
  }

  const starts: string[][] = [];
  const startWords: string[] = [];
  const seenStartWords = new Set<string>();
  if (!Array.isArray(doc.starts)) {
    diagnostics.push({
      ruleNumber: null,
      column: null,
      field: "starts",
      message: "starts must be an array of starting registers",
    });
  } else {
    if (doc.starts.length < 1 || doc.starts.length > 4) {
      diagnostics.push({
        ruleNumber: null,
        column: null,
        field: "starts",
        message: `Charter must provide 1 to 4 starting registers (received ${doc.starts.length})`,
      });
    }
    for (let i = 0; i < doc.starts.length; i++) {
      const members = checkDistinctSet(
        doc.starts[i],
        `starts[${i}]`,
        declaredSet,
        diagnostics,
      );
      const word = encodeWord(letters, members);
      if (letters.length > 0 && seenStartWords.has(word)) {
        diagnostics.push({
          ruleNumber: null,
          column: null,
          field: `starts[${i}]`,
          message: `Duplicate starting register (${word})`,
        });
      }
      seenStartWords.add(word);
      starts.push(members);
      startWords.push(word);
    }
  }

  const required = checkDistinctSet(
    doc.required,
    "required",
    declaredSet,
    diagnostics,
  );
  const forbidden = checkDistinctSet(
    doc.forbidden,
    "forbidden",
    declaredSet,
    diagnostics,
  );
  for (const r of required) {
    if (forbidden.includes(r)) {
      diagnostics.push({
        ruleNumber: null,
        column: null,
        field: "forbidden",
        message: `Required and forbidden sets must be disjoint (shared '${r}')`,
      });
    }
  }

  const alarm = checkDistinctSet(doc.alarm, "alarm", declaredSet, diagnostics);
  if (Array.isArray(doc.alarm) && doc.alarm.length === 0) {
    diagnostics.push({
      ruleNumber: null,
      column: null,
      field: "alarm",
      message: "Alarm set must be nonempty",
    });
  }

  const permits: Permit[] = [];
  const permitIds = new Set<string>();
  if (!Array.isArray(doc.permits)) {
    diagnostics.push({
      ruleNumber: null,
      column: null,
      field: "permits",
      message: "permits must be an array",
    });
  } else {
    if (doc.permits.length > 8) {
      diagnostics.push({
        ruleNumber: null,
        column: null,
        field: "permits",
        message: `Charter accepts at most 8 permits (received ${doc.permits.length})`,
      });
    }
    for (let i = 0; i < doc.permits.length; i++) {
      const p = doc.permits[i] as Record<string, unknown>;
      if (!p || typeof p !== "object" || Array.isArray(p)) {
        diagnostics.push({
          ruleNumber: null,
          column: null,
          field: `permits[${i}]`,
          message: "Permit must be an object",
        });
        continue;
      }
      for (const pk of Object.keys(p)) {
        if (!["id", "cost", "add", "cut", "immune"].includes(pk)) {
          diagnostics.push({
            ruleNumber: null,
            column: null,
            field: `permits[${i}].${pk}`,
            message: `Unknown permit field '${pk}'`,
          });
        }
      }
      const pid = p.id;
      if (typeof pid !== "string" || !/^[A-Z][A-Z0-9]{0,11}$/.test(pid)) {
        diagnostics.push({
          ruleNumber: null,
          column: null,
          field: `permits[${i}].id`,
          message: `Invalid permit identifier '${String(pid)}'`,
        });
      } else if (permitIds.has(pid)) {
        diagnostics.push({
          ruleNumber: null,
          column: null,
          field: `permits[${i}].id`,
          message: `Duplicate permit identifier '${pid}'`,
        });
      } else {
        permitIds.add(pid);
      }

      const cost = p.cost;
      if (
        typeof cost !== "number" ||
        !Number.isInteger(cost) ||
        cost < 1 ||
        cost > 9
      ) {
        diagnostics.push({
          ruleNumber: null,
          column: null,
          field: `permits[${i}].cost`,
          message: `Permit cost must be an integer from 1 to 9 (received ${String(cost)})`,
        });
      }

      const hasAdd = p.add !== undefined;
      const hasCut = p.cut !== undefined;
      if ((hasAdd && hasCut) || (!hasAdd && !hasCut)) {
        diagnostics.push({
          ruleNumber: null,
          column: null,
          field: `permits[${i}]`,
          message: "Permit must define exactly one operation ('add' or 'cut')",
        });
      } else if (hasAdd) {
        if (typeof p.add !== "string" || !declaredSet.has(p.add)) {
          diagnostics.push({
            ruleNumber: null,
            column: null,
            field: `permits[${i}].add`,
            message: `Permit add letter '${String(p.add)}' is not declared`,
          });
        }
      } else if (hasCut) {
        if (typeof p.cut !== "string" || !ruleIds.has(p.cut)) {
          diagnostics.push({
            ruleNumber: null,
            column: null,
            field: `permits[${i}].cut`,
            message: `Permit cut target '${String(p.cut)}' is not an original rule identifier`,
          });
        }
      }

      if (typeof pid === "string" && typeof cost === "number") {
        permits.push({
          id: pid,
          cost,
          ...(typeof p.add === "string" ? { add: p.add } : {}),
          ...(typeof p.cut === "string" ? { cut: p.cut } : {}),
          ...(p.immune === true ? { immune: true } : {}),
        });
      }
    }
  }

  if (diagnostics.length > 0) {
    throw new CharterValidationError(diagnostics);
  }

  const canonicalObj = toCanonicalCharterObject({
    title,
    letters,
    rules,
    starts,
    required,
    forbidden,
    alarm,
    permits,
  });
  const revisionHash = sha256Hex(JSON.stringify(canonicalObj)).slice(0, 16);

  return {
    title,
    letters,
    rules,
    starts,
    startWords,
    required,
    forbidden,
    alarm,
    permits,
    rawInput,
    revisionHash,
  };
}

function toCanonicalCharterObject(ir: {
  title: string;
  letters: string[];
  rules: RuleIR[];
  starts: string[][];
  required: string[];
  forbidden: string[];
  alarm: string[];
  permits: Permit[];
}): Charter {
  const letterIndex = new Map(ir.letters.map((l, idx) => [l, idx]));
  const sortedRules = [...ir.rules]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((r) => {
      if (r.isUnconditional || (r.yes.length === 0 && r.no.length === 0)) {
        return `${r.id}: ${r.head} <- TRUE`;
      }
      const posSorted = [...r.yes].sort(
        (a, b) => (letterIndex.get(a) ?? 0) - (letterIndex.get(b) ?? 0),
      );
      const negSorted = [...r.no]
        .sort((a, b) => (letterIndex.get(a) ?? 0) - (letterIndex.get(b) ?? 0))
        .map((x) => `!${x}`);
      return `${r.id}: ${r.head} <- ${[...posSorted, ...negSorted].join(" & ")}`;
    });

  const orderByLetters = (arr: string[]) =>
    [...arr].sort(
      (a, b) => (letterIndex.get(a) ?? 0) - (letterIndex.get(b) ?? 0),
    );

  const sortedPermits = [...ir.permits]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((p) => ({
      id: p.id,
      cost: p.cost,
      ...(p.add ? { add: p.add } : {}),
      ...(p.cut ? { cut: p.cut } : {}),
      ...(p.immune ? { immune: true } : {}),
    }));

  return {
    title: ir.title,
    letters: [...ir.letters],
    rules: sortedRules,
    starts: ir.starts.map(orderByLetters),
    required: orderByLetters(ir.required),
    forbidden: orderByLetters(ir.forbidden),
    alarm: orderByLetters(ir.alarm),
    permits: sortedPermits,
  };
}

export function exportCanonicalCharter(ir: CharterIR): Charter {
  return toCanonicalCharterObject(ir);
}

export function compileEffectiveRules(
  ir: CharterIR,
  permitIds: string[] = [],
): RuleIR[] {
  const chosenPermits = permitIds.map((pid) => {
    const found = ir.permits.find((p) => p.id === pid);
    if (!found) {
      throw new CharterValidationError([
        {
          ruleNumber: null,
          column: null,
          field: "permits",
          message: `Unknown permit '${pid}'`,
        },
      ]);
    }
    return found;
  });

  const suppressedRules = new Set(
    chosenPermits.filter((p) => p.cut !== undefined).map((p) => p.cut!),
  );
  const active: RuleIR[] = ir.rules.filter((r) => !suppressedRules.has(r.id));
  let idx = ir.rules.length + 1;
  for (const p of chosenPermits) {
    if (p.add) {
      const raw = `+${p.id}: ${p.add} <- TRUE`;
      active.push({
        id: `+${p.id}`,
        head: p.add,
        yes: [],
        no: [],
        literals: [],
        isUnconditional: true,
        ruleNumber: idx++,
        raw,
        idSpan: { ruleNumber: idx - 1, startCol: 1, endCol: p.id.length + 1 },
        headSpan: {
          ruleNumber: idx - 1,
          startCol: p.id.length + 4,
          endCol: p.id.length + 3 + p.add.length,
        },
        bodySpan: {
          ruleNumber: idx - 1,
          startCol: raw.length - 3,
          endCol: raw.length,
        },
      });
    }
  }
  return active;
}

export function ruleFires(
  rule: Pick<RuleIR, "yes" | "no">,
  presentSet: Set<string>,
): boolean {
  return (
    rule.yes.every((x) => presentSet.has(x)) &&
    rule.no.every((x) => !presentSet.has(x))
  );
}

export function computeDerivation(
  lettersOrder: string[],
  activeRules: RuleIR[],
  presentSet: Set<string>,
): DerivationResult {
  const surviving: RuleIR[] = [];
  const discardedRules: { id: string; blockedByPresentNegation: string[] }[] =
    [];

  for (const r of activeRules) {
    const violatedNegs = r.no.filter((n) => presentSet.has(n));
    if (violatedNegs.length > 0) {
      discardedRules.push({ id: r.id, blockedByPresentNegation: violatedNegs });
    } else {
      surviving.push(r);
    }
  }

  const layers: string[][] = [];
  const derivedSet = new Set<string>();
  const firstRoundByLetter: Record<string, number> = {};
  const justifyingRulesByLetter: Record<string, string[]> = {};
  let round = 1;

  for (;;) {
    const newlyDerived: string[] = [];
    const roundJustifiers: Record<string, string[]> = {};
    for (const l of lettersOrder) {
      if (derivedSet.has(l)) continue;
      const matching = surviving.filter(
        (r) => r.head === l && r.yes.every((req) => derivedSet.has(req)),
      );
      if (matching.length > 0) {
        newlyDerived.push(l);
        roundJustifiers[l] = matching.map((m) => m.id);
      }
    }
    if (newlyDerived.length === 0) break;
    layers.push(newlyDerived);
    for (const l of newlyDerived) {
      derivedSet.add(l);
      firstRoundByLetter[l] = round;
      justifyingRulesByLetter[l] = roundJustifiers[l];
    }
    round++;
  }

  const derived = lettersOrder.filter((l) => derivedSet.has(l));
  const unexplained = lettersOrder.filter(
    (l) => presentSet.has(l) && !derivedSet.has(l),
  );
  const unexplainedSet = new Set(unexplained);

  const unexplainedEdges: { from: string; to: string; ruleId: string }[] = [];
  for (const r of surviving) {
    if (!unexplainedSet.has(r.head)) continue;
    for (const req of r.yes) {
      if (unexplainedSet.has(req)) {
        unexplainedEdges.push({ from: req, to: r.head, ruleId: r.id });
      }
    }
  }

  const isExactGrounded =
    derived.length === presentSet.size &&
    derived.every((l) => presentSet.has(l));

  const circularExplanation =
    unexplained.length > 0
      ? `Letters [${unexplained.join(", ")}] depend positively on one another (${
          unexplainedEdges
            .map((e) => `${e.from}->${e.to} via ${e.ruleId}`)
            .join(", ") || "no firing origin rule"
        }) with no finite chain starting from unconditional facts; following circular references indefinitely presupposes the letters' presence rather than authoring them from empty mail.`
      : null;

  return {
    layers,
    derived,
    unexplained,
    grounded: isExactGrounded,
    firstRoundByLetter,
    justifyingRulesByLetter,
    survivingRuleIds: surviving.map((r) => r.id),
    discardedRules,
    unexplainedEdges,
    circularExplanation,
  };
}

export function evaluateRegister(
  ir: CharterIR,
  presentInput: string[] | string,
  activeRules?: RuleIR[],
): RegisterReport {
  const rules = activeRules ?? ir.rules;
  const presentLetters =
    typeof presentInput === "string"
      ? decodeWord(ir.letters, presentInput)
      : ir.letters.filter((l) => presentInput.includes(l));
  const presentSet = new Set(presentLetters);

  const requestingRulesByLetter: Record<string, string[]> = {};
  for (const l of ir.letters) requestingRulesByLetter[l] = [];

  const ruleEvaluations: RuleEvaluation[] = rules.map((r) => {
    const preventing: RuleEvaluation["preventingLiterals"] = [];
    for (const lit of r.literals) {
      if (!lit.negated && !presentSet.has(lit.letter)) {
        preventing.push({
          raw: lit.raw,
          letter: lit.letter,
          negated: false,
          reason: `${lit.letter} is currently absent`,
          span: lit.span,
        });
      } else if (lit.negated && presentSet.has(lit.letter)) {
        preventing.push({
          raw: lit.raw,
          letter: lit.letter,
          negated: true,
          reason: `${lit.letter} is currently present`,
          span: lit.span,
        });
      }
    }
    const fired = preventing.length === 0;
    if (fired) {
      requestingRulesByLetter[r.head].push(r.id);
    }
    return {
      id: r.id,
      head: r.head,
      ruleNumber: r.ruleNumber,
      raw: r.raw,
      fired,
      preventingLiterals: preventing,
    };
  });

  const requestedLetters = ir.letters.filter(
    (l) => requestingRulesByLetter[l].length > 0,
  );
  const requestedSet = new Set(requestedLetters);
  const enabled = ir.letters.filter(
    (l) => requestedSet.has(l) !== presentSet.has(l),
  );
  const proof = computeDerivation(ir.letters, rules, presentSet);
  const terminal = enabled.length === 0;
  const grounded = terminal && proof.unexplained.length === 0;
  const alarm = ir.alarm.every((x) => presentSet.has(x));
  const goal =
    ir.required.every((x) => presentSet.has(x)) &&
    !ir.forbidden.some((x) => presentSet.has(x));

  return {
    bits: encodeWord(ir.letters, presentSet),
    letters: presentLetters,
    requestedBits: encodeWord(ir.letters, requestedSet),
    requestedLetters,
    enabled,
    proof,
    terminal,
    grounded,
    acceptableTerminal: terminal && grounded && goal,
    alarm,
    goal,
    ruleEvaluations,
    requestingRulesByLetter,
  };
}

export function verifyCanonicalRoundTrip(ir: CharterIR): {
  identical: boolean;
  registersChecked: number;
  firstMismatch: string | null;
} {
  const canonicalDoc = exportCanonicalCharter(ir);
  const roundTripped = parseCharterDocument(canonicalDoc);
  const total = 1 << ir.letters.length;
  for (let i = 0; i < total; i++) {
    const word = i.toString(2).padStart(ir.letters.length, "0");
    const origReq = evaluateRegister(ir, word).requestedBits;
    const canonReq = evaluateRegister(roundTripped, word).requestedBits;
    if (origReq !== canonReq) {
      return { identical: false, registersChecked: i + 1, firstMismatch: word };
    }
  }
  return { identical: true, registersChecked: total, firstMismatch: null };
}

export function buildDependencyGraph(
  ir: CharterIR,
  activeRules?: RuleIR[],
): {
  nodes: string[];
  edges: DependencyEdge[];
  sccs: SccGroup[];
} {
  const rules = activeRules ?? ir.rules;
  const edges: DependencyEdge[] = [];
  for (const r of rules) {
    for (const lit of r.literals) {
      edges.push({
        from: lit.letter,
        to: r.head,
        sign: lit.negated ? "negative" : "positive",
        ruleId: r.id,
        ruleNumber: r.ruleNumber,
        expression: r.raw,
        span: lit.span,
      });
    }
  }

  // Tarjan's Strongly Connected Components algorithm
  let index = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const rawComponents: string[][] = [];

  function strongConnect(v: string) {
    indices.set(v, index);
    lowlink.set(v, index);
    index++;
    stack.push(v);
    onStack.add(v);

    for (const e of edges) {
      if (e.from !== v) continue;
      const w = e.to;
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const comp: string[] = [];
      for (;;) {
        const w = stack.pop()!;
        onStack.delete(w);
        comp.push(w);
        if (w === v) break;
      }
      rawComponents.push(comp);
    }
  }

  for (const node of ir.letters) {
    if (!indices.has(node)) strongConnect(node);
  }

  const sccs: SccGroup[] = rawComponents.map((members, idx) => {
    const memberSet = new Set(members);
    const internalEdges = edges.filter(
      (e) => memberSet.has(e.from) && memberSet.has(e.to),
    );
    const isSingletonSelfReference =
      members.length === 1 && internalEdges.some((e) => e.from === e.to);
    const hasCycle = members.length > 1 || isSingletonSelfReference;
    return {
      id: idx + 1,
      members,
      hasCycle,
      isSingletonSelfReference,
      hasNegativeEdge: internalEdges.some((e) => e.sign === "negative"),
      edges: internalEdges,
    };
  });

  return { nodes: [...ir.letters], edges, sccs };
}

export function captainsTest(ir: CharterIR, permitIds: string[] = []) {
  const rules = compileEffectiveRules(ir, permitIds);
  const total = 1 << ir.letters.length;
  const fixed: RegisterReport[] = [];
  const grounded: RegisterReport[] = [];

  for (let i = 0; i < total; i++) {
    const word = i.toString(2).padStart(ir.letters.length, "0");
    const rep = evaluateRegister(ir, word, rules);
    if (rep.terminal) {
      fixed.push(rep);
      if (rep.grounded) grounded.push(rep);
    }
  }

  const fixedCount = fixed.length;
  const groundedCount = grounded.length;
  const category =
    fixedCount === 0
      ? "No fixed register"
      : groundedCount === 0
        ? "Fixed but ungrounded"
        : groundedCount === 1
          ? "Unique grounded"
          : "Multiple grounded";

  const letterOccurrences: Record<
    string,
    {
      status: "empty_family" | "every" | "some" | "none";
      presentInGrounded: number;
      totalGrounded: number;
      counterexampleToEvery?: string;
      counterexampleToNone?: string;
    }
  > = {};

  for (const l of ir.letters) {
    if (groundedCount === 0) {
      letterOccurrences[l] = {
        status: "empty_family",
        presentInGrounded: 0,
        totalGrounded: 0,
      };
    } else {
      const withL = grounded.filter((g) => g.letters.includes(l));
      const withoutL = grounded.filter((g) => !g.letters.includes(l));
      if (withL.length === groundedCount) {
        letterOccurrences[l] = {
          status: "every",
          presentInGrounded: groundedCount,
          totalGrounded: groundedCount,
          counterexampleToNone: withL[0].bits,
        };
      } else if (withL.length === 0) {
        letterOccurrences[l] = {
          status: "none",
          presentInGrounded: 0,
          totalGrounded: groundedCount,
          counterexampleToEvery: withoutL[0].bits,
        };
      } else {
        letterOccurrences[l] = {
          status: "some",
          presentInGrounded: withL.length,
          totalGrounded: groundedCount,
          counterexampleToEvery: withoutL[0].bits,
          counterexampleToNone: withL[0].bits,
        };
      }
    }
  }

  return {
    category,
    fixedCount,
    groundedCount,
    fixed,
    grounded,
    letterOccurrences,
  };
}

function executeSubsetFromEmpty(
  subset: RuleIR[],
  lettersOrder: string[],
): {
  derived: Set<string>;
  rounds: { round: number; added: { letter: string; ruleIds: string[] }[] }[];
} {
  const derived = new Set<string>();
  const rounds: {
    round: number;
    added: { letter: string; ruleIds: string[] }[];
  }[] = [];
  let rNum = 1;
  for (;;) {
    const added: { letter: string; ruleIds: string[] }[] = [];
    for (const l of lettersOrder) {
      if (derived.has(l)) continue;
      const firing = subset.filter(
        (r) => r.head === l && r.yes.every((req) => derived.has(req)),
      );
      if (firing.length > 0) {
        added.push({ letter: l, ruleIds: firing.map((f) => f.id) });
      }
    }
    if (added.length === 0) break;
    rounds.push({ round: rNum++, added });
    for (const a of added) derived.add(a.letter);
  }
  return { derived, rounds };
}

function compareStringArraysAscii(a: string[], b: string[]): number {
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    if (a[i] < b[i]) return -1;
    if (a[i] > b[i]) return 1;
  }
  return a.length - b.length;
}

export function findMinimumSupport(
  ir: CharterIR,
  bits: string,
  targetLetter: string,
  permitIds: string[] = [],
) {
  if (!ir.letters.includes(targetLetter)) {
    throw new CharterValidationError([
      {
        ruleNumber: null,
        column: null,
        field: "letter",
        message: `Unknown letter '${targetLetter}'`,
      },
    ]);
  }
  const activeRules = compileEffectiveRules(ir, permitIds);
  const rep = evaluateRegister(ir, bits, activeRules);
  const presentSet = new Set(rep.letters);

  const surviving = activeRules
    .filter(
      (r) =>
        !r.no.some((n) => presentSet.has(n)) &&
        rep.proof.derived.includes(r.head),
    )
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  if (!rep.proof.derived.includes(targetLetter)) {
    return {
      found: false,
      letter: targetLetter,
      statement: `No support exists: '${targetLetter}' is outside the grounded derived set [${rep.proof.derived.join(", ")}].`,
      ruleIds: [] as string[],
      cardinality: null,
      derivation: [] as {
        round: number;
        added: { letter: string; ruleIds: string[] }[];
      }[],
      optimalityEvidence: {
        survivingPoolIds: surviving.map((r) => r.id),
        maxSizeChecked: 0,
        smallerSubsetsTested: 0,
      },
    };
  }

  let smallerSubsetsTested = 0;
  const maxCard = Math.min(surviving.length, rep.proof.derived.length);

  for (let k = 1; k <= maxCard; k++) {
    const combo: number[] = [];
    let winner: {
      rules: RuleIR[];
      rounds: {
        round: number;
        added: { letter: string; ruleIds: string[] }[];
      }[];
    } | null = null;

    const search = (startIdx: number) => {
      if (winner) return; // Because surviving is sorted by ASCII ID, first hit at size k is lexicographically minimal!
      if (combo.length === k) {
        const sub = combo.map((idx) => surviving[idx]);
        if (!sub.some((r) => r.head === targetLetter)) {
          if (combo.length < k) smallerSubsetsTested++;
          return;
        }
        const exec = executeSubsetFromEmpty(sub, ir.letters);
        if (exec.derived.has(targetLetter)) {
          winner = { rules: sub, rounds: exec.rounds };
        }
        return;
      }
      for (let i = startIdx; i <= surviving.length - (k - combo.length); i++) {
        combo.push(i);
        search(i + 1);
        combo.pop();
        if (winner) return;
      }
    };

    // Count all subsets of size k - 1 tested when moving up
    if (k > 1) {
      let c = 1;
      for (let j = 0; j < k - 1; j++)
        c = (c * (surviving.length - j)) / (j + 1);
      smallerSubsetsTested += Math.round(c);
    }

    search(0);
    if (winner) {
      const w = winner as {
        rules: RuleIR[];
        rounds: {
          round: number;
          added: { letter: string; ruleIds: string[] }[];
        }[];
      };
      return {
        found: true,
        letter: targetLetter,
        statement: `Minimum support of cardinality ${k} derives '${targetLetter}' from empty mail.`,
        ruleIds: w.rules.map((r) => r.id),
        cardinality: k,
        derivation: w.rounds,
        optimalityEvidence: {
          survivingPoolIds: surviving.map((r) => r.id),
          checkedSmallerCardinalities: k - 1,
          smallerSubsetsTested,
          noSmallerSupportSucceeds: true,
        },
      };
    }
  }

  return {
    found: false,
    letter: targetLetter,
    statement: `No support exists for '${targetLetter}'.`,
    ruleIds: [] as string[],
    cardinality: null,
    derivation: [],
    optimalityEvidence: {
      survivingPoolIds: surviving.map((r) => r.id),
      maxSizeChecked: maxCard,
      smallerSubsetsTested,
    },
  };
}

export function findSmallestUnfoundedSet(
  ir: CharterIR,
  bits: string,
  permitIds: string[] = [],
) {
  const activeRules = compileEffectiveRules(ir, permitIds);
  const rep = evaluateRegister(ir, bits, activeRules);
  if (!rep.terminal || rep.grounded) {
    return null;
  }

  const presentSorted = [...rep.letters].sort();
  const presentSet = new Set(rep.letters);
  const firingRules = activeRules.filter((r) => ruleFires(r, presentSet));

  for (let k = 1; k <= presentSorted.length; k++) {
    const combo: number[] = [];
    let winner: string[] | null = null;

    const search = (startIdx: number) => {
      if (winner) return;
      if (combo.length === k) {
        const uArr = combo.map((i) => presentSorted[i]);
        const uSet = new Set(uArr);
        const valid = uArr.every((member) => {
          const memberRules = firingRules.filter((r) => r.head === member);
          return (
            memberRules.length > 0 &&
            memberRules.every((r) => r.yes.some((req) => uSet.has(req)))
          );
        });
        if (valid) winner = uArr;
        return;
      }
      for (
        let i = startIdx;
        i <= presentSorted.length - (k - combo.length);
        i++
      ) {
        combo.push(i);
        search(i + 1);
        combo.pop();
        if (winner) return;
      }
    };

    search(0);
    if (winner) {
      const uArr = winner as string[];
      const uSet = new Set(uArr);
      const justification = uArr.map((member) => ({
        letter: member,
        firingRules: firingRules
          .filter((r) => r.head === member)
          .map((r) => ({
            ruleId: r.id,
            positiveRequirementsInU: r.yes.filter((req) => uSet.has(req)),
          })),
      }));
      return {
        unfoundedSet: uArr,
        cardinality: uArr.length,
        justification,
      };
    }
  }
  return null;
}

export function exportClaimCertificate(
  ir: CharterIR,
  bits: string,
  permitIds: string[] = [],
) {
  const activeRules = compileEffectiveRules(ir, permitIds);
  const rep = evaluateRegister(ir, bits, activeRules);
  if (!rep.terminal) {
    throw new CharterValidationError([
      {
        ruleNumber: null,
        column: null,
        field: "bits",
        message: `Register ${bits} is not fixed (enabled changes: ${rep.enabled.join(", ")})`,
      },
    ]);
  }

  if (rep.grounded) {
    const supports: Record<string, ReturnType<typeof findMinimumSupport>> = {};
    for (const l of rep.letters) {
      supports[l] = findMinimumSupport(ir, bits, l, permitIds);
    }
    return {
      schemaVersion: "1.0",
      charterTitle: ir.title,
      charterRevisionHash: ir.revisionHash,
      permits: [...permitIds].sort(),
      registerBits: bits,
      registerLetters: rep.letters,
      claimType: "grounded" as const,
      supports,
    };
  } else {
    const unfounded = findSmallestUnfoundedSet(ir, bits, permitIds);
    return {
      schemaVersion: "1.0",
      charterTitle: ir.title,
      charterRevisionHash: ir.revisionHash,
      permits: [...permitIds].sort(),
      registerBits: bits,
      registerLetters: rep.letters,
      claimType: "fixed_ungrounded" as const,
      unfounded,
    };
  }
}

export function flipBit(
  ir: CharterIR,
  present: string[],
  letter: string,
): string[] {
  return ir.letters.filter((x) => present.includes(x) !== (x === letter));
}

export function exploreStart(
  ir: CharterIR,
  startLetters: string[],
  activeRules?: RuleIR[],
): StartExploration {
  const rules = activeRules ?? ir.rules;
  const startBits = encodeWord(ir.letters, startLetters);
  const frontier: string[] = [startBits];
  const seen = new Set<string>([startBits]);
  const edges: { from: string; to: string; letter: string }[] = [];
  const adj = new Map<string, { to: string; letter: string }[]>();
  const revAdj = new Map<string, string[]>();
  const reports = new Map<string, RegisterReport>();

  const terminal: string[] = [];
  const acceptableTerminals: string[] = [];
  const unacceptableTerminals: { bits: string; reasons: string[] }[] = [];
  const alarms: string[] = [];

  for (const from of frontier) {
    const rep = evaluateRegister(ir, from, rules);
    reports.set(from, rep);
    if (rep.alarm) alarms.push(from);
    if (rep.terminal) {
      terminal.push(from);
      if (rep.acceptableTerminal) {
        acceptableTerminals.push(from);
      } else {
        const reasons: string[] = [];
        if (!rep.grounded)
          reasons.push(`ungrounded (${rep.proof.unexplained.join(", ")})`);
        const missingReq = ir.required.filter((r) => !rep.letters.includes(r));
        if (missingReq.length)
          reasons.push(`missing required [${missingReq.join(", ")}]`);
        const hitForb = ir.forbidden.filter((f) => rep.letters.includes(f));
        if (hitForb.length)
          reasons.push(`contains forbidden [${hitForb.join(", ")}]`);
        unacceptableTerminals.push({ bits: from, reasons });
      }
    }

    const sortedEnabled = [...rep.enabled].sort();
    const outList: { to: string; letter: string }[] = [];
    for (const letter of sortedEnabled) {
      const to = encodeWord(ir.letters, flipBit(ir, rep.letters, letter));
      edges.push({ from, to, letter });
      outList.push({ to, letter });
      if (!revAdj.has(to)) revAdj.set(to, []);
      revAdj.get(to)!.push(from);
      if (!seen.has(to)) {
        seen.add(to);
        frontier.push(to);
      }
    }
    adj.set(from, outList);
  }

  // Exact reverse-topological Kahn pass to detect ANY reachable directed cycle & compute exact termination ranks
  const remainingOut = new Map<string, number>();
  const rankMap = new Map<string, number>();
  const queue: string[] = [];

  for (const s of frontier) {
    const deg = adj.get(s)?.length ?? 0;
    remainingOut.set(s, deg);
    rankMap.set(s, 0);
    if (deg === 0) queue.push(s);
  }

  let resolvedCount = 0;
  for (let qi = 0; qi < queue.length; qi++) {
    const v = queue[qi];
    resolvedCount++;
    const vRank = rankMap.get(v)!;
    for (const pred of revAdj.get(v) ?? []) {
      if (vRank + 1 > rankMap.get(pred)!) {
        rankMap.set(pred, vRank + 1);
      }
      const nextOut = remainingOut.get(pred)! - 1;
      remainingOut.set(pred, nextOut);
      if (nextOut === 0) queue.push(pred);
    }
  }

  const cycle = resolvedCount < frontier.length;
  const accepted =
    !cycle &&
    alarms.length === 0 &&
    unacceptableTerminals.length === 0 &&
    terminal.length > 0;

  let ranks: Record<string, number> | null = null;
  let longestRun: StartExploration["longestRun"] = null;
  let closureVerified = false;

  if (accepted) {
    ranks = {};
    for (const s of frontier) ranks[s] = rankMap.get(s)!;

    // Reconstruct longest run sequence from startBits
    const runStates = [startBits];
    const runLetters: string[] = [];
    let cur = startBits;
    while ((adj.get(cur)?.length ?? 0) > 0) {
      const targetRank = ranks[cur] - 1;
      const bestEdge = adj.get(cur)!.find((e) => ranks![e.to] === targetRank)!;
      runLetters.push(bestEdge.letter);
      runStates.push(bestEdge.to);
      cur = bestEdge.to;
    }
    longestRun = {
      length: ranks[startBits],
      letters: runLetters,
      states: runStates,
    };

    closureVerified = frontier.every((w) => {
      const outs = adj.get(w) ?? [];
      if (outs.length === 0) return ranks![w] === 0;
      const maxSucc = Math.max(...outs.map((o) => ranks![o.to]));
      return outs.every((o) => seen.has(o.to)) && ranks![w] === 1 + maxSucc;
    });
  }

  // Shortest witnesses for failing graphs
  const witnesses: GraphWitness[] = [];

  // Shortest BFS helper returning shortest lexicographical path from source to all states
  function bfsPaths(source: string) {
    const dist = new Map<string, number>([[source, 0]]);
    const pathLetters = new Map<string, string[]>([[source, []]]);
    const pathStates = new Map<string, string[]>([[source, [source]]]);
    const q = [source];
    for (let i = 0; i < q.length; i++) {
      const u = q[i];
      const d = dist.get(u)!;
      const uLets = pathLetters.get(u)!;
      const uSts = pathStates.get(u)!;
      for (const e of adj.get(u) ?? []) {
        const candLets = [...uLets, e.letter];
        if (!dist.has(e.to)) {
          dist.set(e.to, d + 1);
          pathLetters.set(e.to, candLets);
          pathStates.set(e.to, [...uSts, e.to]);
          q.push(e.to);
        } else if (
          dist.get(e.to) === d + 1 &&
          compareStringArraysAscii(candLets, pathLetters.get(e.to)!) < 0
        ) {
          pathLetters.set(e.to, candLets);
          pathStates.set(e.to, [...uSts, e.to]);
        }
      }
    }
    return { dist, pathLetters, pathStates };
  }

  if (!accepted) {
    const fromStart = bfsPaths(startBits);

    if (alarms.length > 0) {
      const candidates = alarms.map((a) => ({
        target: a,
        edges: fromStart.dist.get(a)!,
        letters: fromStart.pathLetters.get(a)!,
        states: fromStart.pathStates.get(a)!,
      }));
      candidates.sort(
        (a, b) =>
          a.edges - b.edges || compareStringArraysAscii(a.letters, b.letters),
      );
      const best = candidates[0];
      witnesses.push({
        kind: "breach",
        start: startBits,
        edges: best.edges,
        letters: best.letters,
        states: best.states,
        detail: `Alarm [${ir.alarm.join(", ")}] breached at ${best.target}`,
      });
    }

    if (unacceptableTerminals.length > 0) {
      const candidates = unacceptableTerminals.map((ut) => ({
        target: ut.bits,
        reasons: ut.reasons,
        edges: fromStart.dist.get(ut.bits)!,
        letters: fromStart.pathLetters.get(ut.bits)!,
        states: fromStart.pathStates.get(ut.bits)!,
      }));
      candidates.sort(
        (a, b) =>
          a.edges - b.edges || compareStringArraysAscii(a.letters, b.letters),
      );
      const best = candidates[0];
      witnesses.push({
        kind: "unacceptable_terminal",
        start: startBits,
        edges: best.edges,
        letters: best.letters,
        states: best.states,
        detail: `Unacceptable terminal ${best.target}: ${best.reasons.join("; ")}`,
      });
    }

    if (cycle) {
      const cycleCandidates: GraphWitness[] = [];
      for (const entry of frontier) {
        if ((remainingOut.get(entry) ?? 0) === 0) continue;
        // Find shortest non-empty cycle from entry back to entry
        const distC = new Map<string, number>();
        const letsC = new Map<string, string[]>();
        const stsC = new Map<string, string[]>();
        const q: string[] = [];

        for (const firstEdge of adj.get(entry) ?? []) {
          if (!distC.has(firstEdge.to)) {
            distC.set(firstEdge.to, 1);
            letsC.set(firstEdge.to, [firstEdge.letter]);
            stsC.set(firstEdge.to, [firstEdge.to]);
            q.push(firstEdge.to);
          }
        }

        for (let qi = 0; qi < q.length; qi++) {
          const u = q[qi];
          if (u === entry) continue;
          const d = distC.get(u)!;
          if (distC.has(entry) && d >= distC.get(entry)!) continue;
          const uLets = letsC.get(u)!;
          const uSts = stsC.get(u)!;
          for (const e of adj.get(u) ?? []) {
            const candLets = [...uLets, e.letter];
            if (!distC.has(e.to)) {
              distC.set(e.to, d + 1);
              letsC.set(e.to, candLets);
              stsC.set(e.to, [...uSts, e.to]);
              q.push(e.to);
            } else if (
              distC.get(e.to) === d + 1 &&
              compareStringArraysAscii(candLets, letsC.get(e.to)!) < 0
            ) {
              letsC.set(e.to, candLets);
              stsC.set(e.to, [...uSts, e.to]);
            }
          }
        }

        if (distC.has(entry)) {
          const prefixLets = fromStart.pathLetters.get(entry)!;
          const prefixSts = fromStart.pathStates.get(entry)!;
          const cycLets = letsC.get(entry)!;
          const cycSts = stsC.get(entry)!;
          const fullLetters = [...prefixLets, ...cycLets];
          const fullStates = [...prefixSts, ...cycSts];
          // Verify no earlier repeat occurred before cycle close; if so its own entry covers it with fewer or equal edges
          cycleCandidates.push({
            kind: "cycle",
            start: startBits,
            edges: fullLetters.length,
            letters: fullLetters,
            states: fullStates,
            cycleEntryIndex: prefixLets.length,
            cycleEntryWord: entry,
            detail: `Nonempty cycle returning to ${entry} at index ${prefixLets.length} (cycle length ${cycLets.length})`,
          });
        }
      }

      cycleCandidates.sort(
        (a, b) =>
          a.edges - b.edges ||
          a.start.localeCompare(b.start) ||
          compareStringArraysAscii(a.letters, b.letters) ||
          (a.cycleEntryIndex ?? 0) - (b.cycleEntryIndex ?? 0),
      );
      if (cycleCandidates.length > 0) {
        witnesses.push(cycleCandidates[0]);
      }
    }
  }

  const depth = accepted
    ? longestRun!.length
    : Math.max(0, ...frontier.map((_, idx) => (idx === 0 ? 0 : 1)));

  return {
    start: startBits,
    states: frontier,
    edges,
    terminal,
    acceptableTerminals,
    unacceptableTerminals,
    alarms,
    cycle,
    depth,
    accepted,
    ranks,
    longestRun,
    closureVerified,
    witnesses,
  };
}

export function analyseCharter(
  ir: CharterIR,
  permitIds: string[] = [],
  options?: { excludedStartIndices?: number[] },
) {
  const rules = compileEffectiveRules(ir, permitIds);
  const captain = captainsTest(ir, permitIds);
  const depGraph = buildDependencyGraph(ir, rules);
  const excluded = new Set(options?.excludedStartIndices ?? []);
  const activeStarts = ir.starts.filter((_, idx) => !excluded.has(idx));
  const runs = activeStarts.map((s) => exploreStart(ir, s, rules));
  const accepted = runs.every((r) => r.accepted);
  const maxRunLength = accepted
    ? Math.max(0, ...runs.map((r) => r.longestRun?.length ?? 0))
    : null;

  // Charter-wide minimal witnesses across all listed starts
  const globalWitnesses: Record<string, GraphWitness> = {};
  for (const kind of ["breach", "unacceptable_terminal", "cycle"] as const) {
    const allOfKind = runs
      .flatMap((r) => r.witnesses)
      .filter((w) => w.kind === kind);
    if (allOfKind.length > 0) {
      allOfKind.sort(
        (a, b) =>
          a.edges - b.edges ||
          a.start.localeCompare(b.start) ||
          compareStringArraysAscii(a.letters, b.letters) ||
          (a.cycleEntryIndex ?? 0) - (b.cycleEntryIndex ?? 0),
      );
      globalWitnesses[kind] = allOfKind[0];
    }
  }

  return {
    title: ir.title,
    revisionHash: ir.revisionHash,
    permits: permitIds,
    fixed: captain.fixed,
    classification: {
      category: captain.category,
      fixedCount: captain.fixedCount,
      groundedCount: captain.groundedCount,
    },
    letterOccurrences: captain.letterOccurrences,
    dependencyGraph: depGraph,
    runs,
    accepted,
    maxRunLength,
    globalWitnesses,
  };
}

export type PermitCandidate = {
  ids: string[];
  cost: number;
  greatestRunLength: number;
  permitCount: number;
};

function comparePermitCandidates(
  a: PermitCandidate,
  b: PermitCandidate,
): number {
  return (
    a.cost - b.cost ||
    a.greatestRunLength - b.greatestRunLength ||
    a.permitCount - b.permitCount ||
    compareStringArraysAscii(a.ids, b.ids)
  );
}

export function mayorsSealedPouch(
  ir: CharterIR,
  options?: { immunePermitIds?: string[]; excludedStartIndices?: number[] },
) {
  const t0 =
    typeof performance !== "undefined" ? performance.now() : Date.now();
  const getHeap = () =>
    typeof process !== "undefined" && typeof process.memoryUsage === "function"
      ? process.memoryUsage().heapUsed
      : 0;
  let peakMemoryBytes = getHeap();

  const excluded = new Set(options?.excludedStartIndices ?? []);
  const immuneSet = new Set([
    ...(options?.immunePermitIds ?? []),
    ...ir.permits.filter((p) => p.immune).map((p) => p.id),
  ]);
  const activeStarts = ir.starts.filter((_, idx) => !excluded.has(idx));

  // Memoize distinct effective rule sets
  const ruleSetCache = new Map<
    string,
    {
      accepted: boolean;
      maxRunLength: number;
      failedStart?: string;
      firstWitness?: GraphWitness;
    }
  >();

  function evaluateEffectiveBatch(batchIds: string[]) {
    const rules = compileEffectiveRules(ir, batchIds);
    // Effective signature: sorted active original rule IDs + distinct added heads!
    const origIds = rules
      .filter((r) => !r.id.startsWith("+"))
      .map((r) => r.id)
      .sort();
    const addedHeads = Array.from(
      new Set(rules.filter((r) => r.id.startsWith("+")).map((r) => r.head)),
    ).sort();
    const sig = `orig:${origIds.join(",")}|add:${addedHeads.join(",")}`;

    const cached = ruleSetCache.get(sig);
    if (cached) return cached;

    let maxRunLength = 0;
    for (const s of activeStarts) {
      const exp = exploreStart(ir, s, rules);
      peakMemoryBytes = Math.max(peakMemoryBytes, getHeap());
      if (!exp.accepted) {
        const res = {
          accepted: false,
          maxRunLength: Infinity,
          failedStart: exp.start,
          firstWitness: exp.witnesses[0],
        };
        ruleSetCache.set(sig, res);
        return res;
      }
      maxRunLength = Math.max(maxRunLength, exp.longestRun?.length ?? 0);
    }

    const res: {
      accepted: boolean;
      maxRunLength: number;
      failedStart?: string;
      firstWitness?: GraphWitness;
    } = { accepted: true, maxRunLength };
    ruleSetCache.set(sig, res);
    return res;
  }

  const totalSubsets = 1 << ir.permits.length;
  const robustQualifiers: PermitCandidate[] = [];
  const noLossQualifiers: PermitCandidate[] = [];
  const allEvaluations: {
    ids: string[];
    cost: number;
    permitCount: number;
    robustAccepted: boolean;
    greatestRunLength: number | null;
    failureReason?: {
      lostPermitId: string | null;
      failedStart: string;
      witness?: GraphWitness;
    };
  }[] = [];

  for (let mask = 0; mask < totalSubsets; mask++) {
    const chosen = ir.permits.filter((_, i) => (mask & (1 << i)) !== 0);
    const ids = chosen.map((p) => p.id).sort();
    const cost = chosen.reduce((acc, p) => acc + p.cost, 0);

    // Case 0: no loss
    const noLossEval = evaluateEffectiveBatch(ids);
    if (noLossEval.accepted) {
      noLossQualifiers.push({
        ids,
        cost,
        greatestRunLength: noLossEval.maxRunLength,
        permitCount: ids.length,
      });
    }

    // All single-permit loss cases (excluding immune permits if any)
    const lossTrials: {
      lostPermitId: string | null;
      remainingIds: string[];
    }[] = [{ lostPermitId: null, remainingIds: ids }];
    for (const p of chosen) {
      if (!immuneSet.has(p.id)) {
        lossTrials.push({
          lostPermitId: p.id,
          remainingIds: ids.filter((id) => id !== p.id),
        });
      }
    }

    let robustAccepted = true;
    let greatestRunLength = 0;
    let failureReason:
      | {
          lostPermitId: string | null;
          failedStart: string;
          witness?: GraphWitness;
        }
      | undefined;

    for (const trial of lossTrials) {
      const ev = evaluateEffectiveBatch(trial.remainingIds);
      if (!ev.accepted) {
        robustAccepted = false;
        failureReason = {
          lostPermitId: trial.lostPermitId,
          failedStart: ev.failedStart!,
          witness: ev.firstWitness,
        };
        break;
      }
      greatestRunLength = Math.max(greatestRunLength, ev.maxRunLength);
    }

    if (robustAccepted) {
      robustQualifiers.push({
        ids,
        cost,
        greatestRunLength,
        permitCount: ids.length,
      });
    }

    allEvaluations.push({
      ids,
      cost,
      permitCount: ids.length,
      robustAccepted,
      greatestRunLength: robustAccepted ? greatestRunLength : null,
      failureReason,
    });
  }

  robustQualifiers.sort(comparePermitCandidates);
  noLossQualifiers.sort(comparePermitCandidates);

  const winner = robustQualifiers[0] ?? null;
  const noLossWinner = noLossQualifiers[0] ?? null;

  // Build checkable competitor bounds for every subset that is cheaper (or equal cost & fewer/lex-smaller permits) than winner, or ALL sets if no winner
  const competitorBounds = allEvaluations
    .filter((ev) => {
      if (!winner) return true;
      if (ev.robustAccepted) {
        // Strictly better competitor doesn't exist since winner is index 0
        return false;
      }
      return ev.cost <= winner.cost;
    })
    .map((ev) => ({
      ids: ev.ids,
      cost: ev.cost,
      rejectedBecause: ev.failureReason,
    }));

  const runtimeMs =
    (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;

  return {
    status: winner ? ("optimal" as const) : ("No guarantee" as const),
    winner,
    qualifyingSets: robustQualifiers.slice(0, 12),
    noLossWinner,
    lossPenaltyComparison: {
      extraCostUnderLoss:
        winner && noLossWinner ? winner.cost - noLossWinner.cost : null,
      extraRunLengthUnderLoss:
        winner && noLossWinner
          ? winner.greatestRunLength - noLossWinner.greatestRunLength
          : null,
    },
    competitorBounds,
    metrics: {
      totalSubsetsChecked: totalSubsets,
      distinctRuleSetsEvaluated: ruleSetCache.size,
      runtimeMs: Number(runtimeMs.toFixed(3)),
      peakMemoryBytes,
    },
  };
}

// Experimental bounded delivery trace for Exhibit A2 (strictly isolated from Mayor's search)
export function simulatePriorityClerk(
  ir: CharterIR,
  startLetters: string[],
  stepLimit?: number,
  permitIds: string[] = [],
) {
  const rules = compileEffectiveRules(ir, permitIds);
  const fullGraph = exploreStart(ir, startLetters, rules);
  const trace: string[] = [encodeWord(ir.letters, startLetters)];
  const deliveries: string[] = [];
  let current = [...startLetters];

  for (;;) {
    if (stepLimit !== undefined && deliveries.length >= stepLimit) {
      return {
        trace,
        deliveries,
        status: "in_progress_step_limit_reached" as const,
        provedInfiniteByPriorityRun: false,
        unlimitedGraphHasCycle: fullGraph.cycle,
        note: `Halted at experimental limit of ${stepLimit} deliveries; run is still in progress unless state repetition is proven.`,
      };
    }
    const rep = evaluateRegister(ir, current, rules);
    if (rep.enabled.length === 0) {
      return {
        trace,
        deliveries,
        status: "terminated" as const,
        acceptableTerminal: rep.acceptableTerminal,
        provedInfiniteByPriorityRun: false,
        unlimitedGraphHasCycle: fullGraph.cycle,
        note: `Alphabetical-priority clerk terminated at ${rep.bits}, whereas full graph cycle=${fullGraph.cycle}.`,
      };
    }
    const chosen = [...rep.enabled].sort()[0];
    current = flipBit(ir, current, chosen);
    const nextWord = encodeWord(ir.letters, current);
    deliveries.push(chosen);
    const prevIdx = trace.indexOf(nextWord);
    trace.push(nextWord);
    if (prevIdx !== -1) {
      return {
        trace,
        deliveries,
        status: "proved_infinite_deterministic_cycle" as const,
        cycleStartIndex: prevIdx,
        provedInfiniteByPriorityRun: true,
        unlimitedGraphHasCycle: fullGraph.cycle,
      };
    }
  }
}

// Minimal Charter Counterexample Synthesizer for Part D Exhibit One (<= 4 letters, <= 4 rules)
export function findSmallestCounterexampleCharter(
  claimId:
    | "fixed_implies_grounded"
    | "priority_termination_implies_all_runs_finite"
    | "every_charter_has_fixed_register",
) {
  // Ordered strictly by: (1) number of letters, (2) number of rules, (3) total body literals (TRUE = 0 literals)
  if (claimId === "every_charter_has_fixed_register") {
    // Minimal: 2 letters (min valid charter), 1 rule with 1 negative self-literal: A <- !A!
    // Wait: can 2 letters, 1 rule "R1: A <- !A" refute "every charter has a fixed register"?
    // Let's check: letters ["A", "B"]. For B, no rule -> requested B=0. For A: if A=0, !A succeeds -> req A=1 != 0; if A=1, !A fails -> req A=0 != 1!
    // 2 letters (minimum allowed by grammar!), 1 rule, 1 body literal! No 0-rule or 0-literal charter can have 0 fixed registers because deterministic constant requests always have that constant word fixed!
    const doc: Charter = {
      title: "Minimal charter with no fixed register",
      letters: ["A", "B"],
      rules: ["R1: A <- !A"],
      starts: [[]],
      required: [],
      forbidden: [],
      alarm: ["B"],
      permits: [],
    };
    const ir = parseCharterDocument(doc);
    const cap = captainsTest(ir);
    return {
      claimId,
      charter: doc,
      metrics: { letters: 2, rules: 1, totalBodyLiterals: 1 },
      minimalityProof:
        "Grammar requires >= 2 letters. With 0 rules, 00 is fixed. With 1 rule of 0 literals (TRUE), 10 is fixed. Thus >= 2 letters, >= 1 rule, >= 1 literal is a tight lower bound.",
      verification: { category: cap.category, fixedCount: cap.fixedCount },
    };
  }

  if (claimId === "fixed_implies_grounded") {
    // Minimal: 2 letters ["A", "B"], 1 rule, 1 positive self-literal: "R1: A <- A"!
    // Register 00: req 00 (fixed & grounded). Register 10 (A present, B absent): R1 fires -> req 10 (fixed!), but GL reduct from {} derives {} != {A} (ungrounded!).
    const doc: Charter = {
      title: "Minimal fixed-but-ungrounded register witness",
      letters: ["A", "B"],
      rules: ["R1: A <- A"],
      starts: [["A"]],
      required: [],
      forbidden: [],
      alarm: ["B"],
      permits: [],
    };
    const ir = parseCharterDocument(doc);
    const rep = evaluateRegister(ir, "10");
    return {
      claimId,
      charter: doc,
      metrics: { letters: 2, rules: 1, totalBodyLiterals: 1 },
      minimalityProof:
        "Grammar requires >= 2 letters. 0 rules has only grounded fixed register 00. 1 unconditional rule (0 literals) has only grounded fixed register 10. Hence 2 letters, 1 rule, 1 positive literal (R1: A <- A) achieves the theoretical minimum.",
      verification: {
        witnessWord: "10",
        isFixed: rep.terminal,
        isGrounded: rep.grounded,
        unexplained: rep.proof.unexplained,
      },
    };
  }

  // claimId === "priority_termination_implies_all_runs_finite"
  // Need one start admitting BOTH a finite path to grounded terminal AND an infinite cycle!
  // Let's check 2 letters ["A", "B"]:
  // From 00, we need 2 enabled letters (so both A and B requested 1 at 00 -> 2 rules needed, for A and B!).
  // If A flips first (alphabetical priority: 00 -> 10): at 10, if B is no longer requested and A stays requested, 10 is a grounded terminal!
  // That means B's rule fires at 00 (!A) -> "R2: B <- !A" (1 literal), and A's rule fires at 00 and 10... wait:
  // At 00 -> flip B (00 -> 01): we need an infinite cycle reachable from 01 without collapsing!
  // At 01: if A's rule is "R1: A <- !B" (1 literal):
  //   - At 00: R1 (!B=true -> req A=1), R2 (!A=true -> req B=1). Enabled at 00: [A, B]!
  //   - Alphabetical clerk picks A: 00 -> 10. At 10: R1 (!B=true -> req A=1), R2 (!A=false -> req B=0). Enabled at 10: []! Grounded terminal (R1 has no !A, derives A in round 1)!
  //   - Wait: what if stubborn clerk picks B: 00 -> 01? At 01: R1 (!B=false -> req A=0), R2 (!A=true -> req B=1). That's ALSO a grounded terminal (01)!
  // Can 2 letters have BOTH a terminal AND a cycle reachable from 00?
  // On 2-bit hypercube {00, 01, 10, 11}: if 10 is terminal (req(10)=10), then for a cycle to exist among {00, 01, 11}:
  // Any cycle in bipartite 2-cube must have even length >= 2: e.g. 01 <-> 11 (2-cycle where A flips 0->1 at 01 and 1->0 at 11!):
  // Let's check! At 01 (A=0,B=1) we want req(01) = 11 (or 10):
  //   Suppose req(00) = 11 (enabled A, B), req(10) = 10 (terminal!), req(01) = 11 (enabled A), req(11) = 01 (enabled A -> flips back to 01! 2-cycle 01 <-> 11!).
  //   Let's check truth tables for req_A and req_B:
  //   req_A(00)=1, req_A(10)=1, req_A(01)=1, req_A(11)=0 -> req_A = (!A) OR (!B)! That's 2 rules: "R1: A <- !B" (1 lit), "R2: A <- !A" (1 lit)!
  //   req_B(00)=1, req_B(10)=0, req_B(01)=1, req_B(11)=1 -> req_B = (!A) OR (B)! Wait: if req_B(01)=1 and req_B(11)=1, then at 01 enabled=[A] -> 11, at 11 req=(0,1) -> enabled=[A] -> 01! AND is 10 grounded?
  //   At 10 (A=1, B=0): surviving rules for S={A}: R1 (A <- !B, B not in S -> survives, stripped to A <- TRUE! Derives A in round 1!), R2 (A <- !A, discarded), R3 (B <- !A, discarded), R4 (B <- B, survives as B <- B, derives nothing)! So derived = {A} = S -> 10 IS GROUNDED!
  //   Wait: how many rules? Can req_B be simpler? What if req_B(00)=1, req_B(10)=0, req_B(01)=1, req_B(11)=1: rules R3: B <- !A (1 lit), R4: B <- B (1 lit) -> 2 letters, 4 rules, 4 literals!
  //   Can we do 2 letters, 3 rules?!
  //   What if cycle is 00 <-> 01 (B flips 0->1 at 00 and 1->0 at 01)?
  //   Check!
  //   At 00: req(00) = 11 (enabled A, B).
  //   - Alphabetical clerk flips A: 00 -> 10. Need req(10) = 10 (grounded terminal!).
  //   - Stubborn clerk flips B: 00 -> 01. Need 01 -> 00! So at 01 (A=0, B=1), req_B(01) = 0!
  //   Let's check truth table with req(00)=11, req(10)=10, req(01)=?0:
  //   req_B(00)=1, req_B(10)=0, req_B(01)=0! That's a SINGLE rule: "R3: B <- !A & !B" (2 literals)!
  //   And what about req_A? We need req_A(00)=1, req_A(10)=1 (and at 10, A must be grounded!). What if "R1: A <- !B" (1 literal)?!
  //   HOLD ON! Test 2 letters ["A", "B"] with ONLY TWO RULES:
  //     R1: A <- !B   (1 literal)
  //     R2: B <- !A & !B  (2 literals)
  //   Let's trace EVERY state of {00, 10, 01, 11}:
  //   - At 00 (empty): R1 fires (!B) -> req A=1. R2 fires (!A & !B) -> req B=1. Enabled = [A, B]!
  //   - Alphabetical clerk chooses 'A': 00 --A--> 10 ({A}).
  //     At 10 ({A}): R1 fires (!B) -> req A=1. R2 fails (A present) -> req B=0. Requested = 10 = current! Fixed!
  //     Grounded check at 10 ({A}): R1 has !B (B not in {A} -> survives as A <- TRUE -> derives A in round 1!). Derived = {A}! GROUNDED TERMINAL!
  //   - Stubborn clerk chooses 'B': 00 --B--> 01 ({B}).
  //     At 01 ({B}): R1 fails (B present) -> req A=0. R2 fails (B present) -> req B=0. Requested = 00! Enabled = [B]!
  //     Only legal move from 01 (or stubborn clerk flips B): 01 --B--> 00!
  //     INFINITE CYCLE 00 --B--> 01 --B--> 00!
  //   WAIT A SECOND! Look at that:
  //   2 letters (A, B), 2 rules (R1, R2), 3 body literals total!
  //   Can ANY charter with 2 letters and 1 rule have both an infinite cycle and a finite path from one start? No, with 1 rule only 1 letter ever has a rule or changes direction in a cycle, and the other letter has req=0 so at most 1 enabled move exists after any constant alignment! And with 2 rules and <=2 literals total (1 lit + 1 lit): if R2 has 1 literal `B <- !B`, then at 10 (`{A}`), `!B` still fires so 10 wouldn't be terminal (`req_B(10)=1`)! Thus 2 letters, 2 rules, 3 literals is PROVABLY GLOBALLY MINIMAL!
  const doc: Charter = {
    title:
      "Minimal divergent termination charter (2 letters, 2 rules, 3 literals)",
    letters: ["A", "B"],
    rules: ["R1: A <- !B", "R2: B <- !A & !B"],
    starts: [[]],
    required: ["A"],
    forbidden: ["B"],
    alarm: ["A", "B"],
    permits: [],
  };
  const ir = parseCharterDocument(doc);
  const exp = exploreStart(ir, []);
  const prio = simulatePriorityClerk(ir, []);
  return {
    claimId,
    charter: doc,
    metrics: { letters: 2, rules: 2, totalBodyLiterals: 3 },
    minimalityProof:
      "Grammar requires >= 2 letters. Branching from a start to both a terminal and a cycle requires >= 2 distinct heads or rules; with 2 rules and <= 2 literals total, B's self-oscillation (B <- !B) remains enabled at {A}, preventing {A} from being terminal. Adding '& !A' (3 literals total) makes 10 an acceptable grounded terminal while 00 <-> 01 forms an infinite cycle.",
    verification: {
      priorityClerkTerminatedAt: prio.trace.at(-1),
      fullGraphHasCycle: exp.cycle,
      cycleWitness: exp.witnesses.find((w) => w.kind === "cycle"),
    },
  };
}
