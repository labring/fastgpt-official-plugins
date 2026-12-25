import type { JsonValue } from "./json";

export type JsonPathResultType =
  | "value"
  | "path"
  | "pointer"
  | "parent"
  | "parentProperty"
  | "all";

export type JsonPathMatch = {
  value: unknown;
  path: string;
  pointer: string;
  parent: unknown;
  parentProperty: string | number | null;
};

type PathSegment = string | number;

type NodeEntry = {
  value: unknown;
  parent: unknown;
  parentProperty: PathSegment | null;
  segments: PathSegment[];
};

type Selector =
  | { type: "name"; name: string }
  | { type: "wildcard" }
  | { type: "index"; index: number }
  | {
      type: "slice";
      start: number | null;
      end: number | null;
      step: number | null;
    }
  | { type: "filter"; expr: FilterExpr };

type Step = {
  descendant: boolean;
  selectors: Selector[];
};

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function evaluateJsonPath({
  json,
  path,
  resultType = "value",
  flatten = false,
}: {
  json: JsonValue;
  path: string;
  resultType?: JsonPathResultType;
  flatten?: boolean;
}): unknown[] {
  const steps = parseJsonPath(path);
  let current: NodeEntry[] = [
    {
      value: json,
      parent: null,
      parentProperty: null,
      segments: [],
    },
  ];

  for (const step of steps) {
    const next: NodeEntry[] = [];
    for (const node of current) {
      const targets = step.descendant ? collectDescendants(node) : [node];
      for (const target of targets) {
        for (const selector of step.selectors) {
          applySelector(target, selector, json, next);
        }
      }
    }
    current = next;
  }

  if (resultType === "value") {
    const values = current.map((entry) => entry.value);
    if (!flatten) {
      return values;
    }
    const flattened: unknown[] = [];
    for (const item of values) {
      if (Array.isArray(item)) {
        flattened.push(...item);
      } else {
        flattened.push(item);
      }
    }
    return flattened;
  }

  return current.map((entry) => {
    switch (resultType) {
      case "path":
        return formatNormalizedPath(entry.segments);
      case "pointer":
        return formatJsonPointer(entry.segments);
      case "parent":
        return entry.parent;
      case "parentProperty":
        return entry.parentProperty;
      case "all":
        return {
          path: formatNormalizedPath(entry.segments),
          value: entry.value,
          parent: entry.parent,
          parentProperty: entry.parentProperty,
          pointer: formatJsonPointer(entry.segments),
        } satisfies JsonPathMatch;
      default:
        return entry.value;
    }
  });
}

function collectDescendants(node: NodeEntry): NodeEntry[] {
  const result: NodeEntry[] = [];
  const visit = (current: NodeEntry) => {
    result.push(current);
    const val = current.value;
    if (Array.isArray(val)) {
      for (let i = 0; i < val.length; i++) {
        visit({
          value: val[i],
          parent: val,
          parentProperty: i,
          segments: [...current.segments, i],
        });
      }
    } else if (isPlainObject(val)) {
      for (const key of Object.keys(val)) {
        visit({
          value: val[key],
          parent: val,
          parentProperty: key,
          segments: [...current.segments, key],
        });
      }
    }
  };
  visit(node);
  return result;
}

function applySelector(
  node: NodeEntry,
  selector: Selector,
  root: JsonValue,
  out: NodeEntry[],
): void {
  const val = node.value;

  switch (selector.type) {
    case "name": {
      if (
        isPlainObject(val) &&
        !FORBIDDEN_KEYS.has(selector.name) &&
        Object.hasOwn(val, selector.name)
      ) {
        out.push({
          value: val[selector.name],
          parent: val,
          parentProperty: selector.name,
          segments: [...node.segments, selector.name],
        });
      }
      return;
    }
    case "wildcard": {
      if (Array.isArray(val)) {
        for (let i = 0; i < val.length; i++) {
          out.push({
            value: val[i],
            parent: val,
            parentProperty: i,
            segments: [...node.segments, i],
          });
        }
      } else if (isPlainObject(val)) {
        for (const key of Object.keys(val)) {
          out.push({
            value: val[key],
            parent: val,
            parentProperty: key,
            segments: [...node.segments, key],
          });
        }
      }
      return;
    }
    case "index": {
      if (Array.isArray(val)) {
        const idx =
          selector.index < 0 ? val.length + selector.index : selector.index;
        if (idx >= 0 && idx < val.length) {
          out.push({
            value: val[idx],
            parent: val,
            parentProperty: idx,
            segments: [...node.segments, idx],
          });
        }
      }
      return;
    }
    case "slice": {
      if (!Array.isArray(val)) {
        return;
      }
      const len = val.length;
      const step = selector.step ?? 1;
      if (step === 0) {
        return;
      }

      const defaultStart = step >= 0 ? 0 : len - 1;
      const defaultEnd = step >= 0 ? len : -len - 1;
      const rawStart = selector.start ?? defaultStart;
      const rawEnd = selector.end ?? defaultEnd;

      const normStart = rawStart >= 0 ? rawStart : len + rawStart;
      const normEnd = rawEnd >= 0 ? rawEnd : len + rawEnd;

      if (step > 0) {
        const lower = Math.min(Math.max(normStart, 0), len);
        const upper = Math.min(Math.max(normEnd, 0), len);
        for (let i = lower; i < upper; i += step) {
          out.push({
            value: val[i],
            parent: val,
            parentProperty: i,
            segments: [...node.segments, i],
          });
        }
      } else {
        const upper = Math.min(Math.max(normStart, -1), len - 1);
        const lower = Math.min(Math.max(normEnd, -1), len - 1);
        for (let i = upper; i > lower; i += step) {
          out.push({
            value: val[i],
            parent: val,
            parentProperty: i,
            segments: [...node.segments, i],
          });
        }
      }
      return;
    }
    case "filter": {
      if (Array.isArray(val)) {
        for (let i = 0; i < val.length; i++) {
          if (evalFilterExpr(selector.expr, val[i], root)) {
            out.push({
              value: val[i],
              parent: val,
              parentProperty: i,
              segments: [...node.segments, i],
            });
          }
        }
      } else if (isPlainObject(val)) {
        for (const key of Object.keys(val)) {
          if (evalFilterExpr(selector.expr, val[key], root)) {
            out.push({
              value: val[key],
              parent: val,
              parentProperty: key,
              segments: [...node.segments, key],
            });
          }
        }
      }
      return;
    }
  }
}

function parseJsonPath(rawPath: string): Step[] {
  const input = rawPath.trim();
  if (!input) {
    throw new Error("Empty JSONPath expression");
  }

  let pos = 0;
  if (input[pos] === "$") {
    pos++;
  }

  const steps: Step[] = [];

  while (pos < input.length) {
    let descendant = false;

    if (input[pos] === ".") {
      if (input[pos + 1] === ".") {
        descendant = true;
        pos += 2;
      } else {
        pos += 1;
      }

      if (pos >= input.length) {
        throw new Error(`Unexpected end of JSONPath at position ${pos}`);
      }

      if (input[pos] === "[") {
        const { selectors, nextPos } = parseBracketSelectors(input, pos);
        steps.push({ descendant, selectors });
        pos = nextPos;
      } else if (input[pos] === "*") {
        steps.push({ descendant, selectors: [{ type: "wildcard" }] });
        pos += 1;
      } else {
        const { ident, nextPos } = readMemberName(input, pos);
        if (!ident) {
          throw new Error(
            `Expected property name at position ${pos} in "${input}"`,
          );
        }
        steps.push({
          descendant,
          selectors: [{ type: "name", name: ident }],
        });
        pos = nextPos;
      }
    } else if (input[pos] === "[") {
      const { selectors, nextPos } = parseBracketSelectors(input, pos);
      steps.push({ descendant: false, selectors });
      pos = nextPos;
    } else if (steps.length === 0 && input[0] !== "$") {
      const { ident, nextPos } = readMemberName(input, pos);
      if (!ident) {
        throw new Error(`Unexpected token "${input[pos]}" at position ${pos}`);
      }
      steps.push({
        descendant: false,
        selectors: [{ type: "name", name: ident }],
      });
      pos = nextPos;
    } else {
      throw new Error(
        `Unexpected character "${input[pos]}" at position ${pos} in "${input}"`,
      );
    }
  }

  return steps;
}

function readMemberName(
  input: string,
  start: number,
): { ident: string; nextPos: number } {
  let pos = start;
  while (pos < input.length) {
    const ch = input[pos];
    if (!ch || ch === "." || ch === "[" || ch === "]" || /\s/.test(ch)) {
      break;
    }
    pos++;
  }
  return { ident: input.slice(start, pos), nextPos: pos };
}

function parseBracketSelectors(
  input: string,
  startPos: number,
): { selectors: Selector[]; nextPos: number } {
  let pos = startPos + 1; // skip '['
  const selectors: Selector[] = [];

  const skipWs = () => {
    while (pos < input.length) {
      const ch = input[pos];
      if (!ch || !/\s/.test(ch)) {
        break;
      }
      pos++;
    }
  };

  skipWs();
  if (pos >= input.length || input[pos] === "]") {
    throw new Error(`Empty bracket selector at position ${startPos}`);
  }

  while (pos < input.length) {
    skipWs();
    const ch = input[pos];

    if (ch === "*") {
      selectors.push({ type: "wildcard" });
      pos++;
    } else if (ch === "'" || ch === '"') {
      const { value, nextPos } = readQuotedString(input, pos);
      selectors.push({ type: "name", name: value });
      pos = nextPos;
    } else if (ch === "?") {
      pos++; // skip '?'
      skipWs();
      const { exprSource, nextPos } = readFilterExpressionSource(input, pos);
      selectors.push({
        type: "filter",
        expr: parseFilterExpression(exprSource),
      });
      pos = nextPos;
    } else {
      const tokenStart = pos;
      while (pos < input.length && input[pos] !== "," && input[pos] !== "]") {
        pos++;
      }
      const raw = input.slice(tokenStart, pos).trim();
      if (!raw) {
        throw new Error(
          `Empty selector inside brackets at position ${tokenStart}`,
        );
      }

      if (raw.includes(":")) {
        selectors.push(parseSliceSelector(raw));
      } else if (/^-?\d+$/.test(raw)) {
        selectors.push({ type: "index", index: Number.parseInt(raw, 10) });
      } else {
        selectors.push({ type: "name", name: raw });
      }
    }

    skipWs();
    if (input[pos] === ",") {
      pos++;
      continue;
    }
    if (input[pos] === "]") {
      return { selectors, nextPos: pos + 1 };
    }
    throw new Error(`Expected "," or "]" at position ${pos} in "${input}"`);
  }

  throw new Error(`Unclosed "[" starting at position ${startPos}`);
}

function parseSliceSelector(raw: string): Selector {
  const parts = raw.split(":");
  if (parts.length < 2 || parts.length > 3) {
    throw new Error(`Invalid slice selector "${raw}"`);
  }
  const parsePart = (part: string | undefined): number | null => {
    const trimmed = part?.trim() ?? "";
    if (!trimmed) {
      return null;
    }
    if (!/^-?\d+$/.test(trimmed)) {
      throw new Error(`Invalid slice number "${trimmed}" in "${raw}"`);
    }
    return Number.parseInt(trimmed, 10);
  };

  return {
    type: "slice",
    start: parsePart(parts[0]),
    end: parsePart(parts[1]),
    step: parts.length === 3 ? parsePart(parts[2]) : null,
  };
}

function readQuotedString(
  input: string,
  startPos: number,
): { value: string; nextPos: number } {
  const quote = input[startPos];
  let pos = startPos + 1;
  let value = "";

  while (pos < input.length) {
    const ch = input[pos];
    if (ch === "\\") {
      pos++;
      if (pos >= input.length) {
        throw new Error("Unterminated escape sequence in string literal");
      }
      const esc = input[pos];
      switch (esc) {
        case "n":
          value += "\n";
          break;
        case "r":
          value += "\r";
          break;
        case "t":
          value += "\t";
          break;
        case "b":
          value += "\b";
          break;
        case "f":
          value += "\f";
          break;
        case "u": {
          const hex = input.slice(pos + 1, pos + 5);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
            throw new Error(`Invalid unicode escape "\\u${hex}"`);
          }
          value += String.fromCharCode(Number.parseInt(hex, 16));
          pos += 4;
          break;
        }
        default:
          value += esc;
          break;
      }
      pos++;
      continue;
    }
    if (ch === quote) {
      return { value, nextPos: pos + 1 };
    }
    value += ch;
    pos++;
  }

  throw new Error(`Unterminated string starting at position ${startPos}`);
}

function readFilterExpressionSource(
  input: string,
  startPos: number,
): { exprSource: string; nextPos: number } {
  let pos = startPos;
  let parenDepth = 0;
  let bracketDepth = 0;

  while (pos < input.length) {
    const ch = input[pos];
    if (ch === "'" || ch === '"') {
      pos = readQuotedString(input, pos).nextPos;
      continue;
    }
    if (ch === "(") {
      parenDepth++;
    } else if (ch === ")") {
      if (parenDepth === 0) {
        throw new Error(`Unexpected ")" in filter at position ${pos}`);
      }
      parenDepth--;
    } else if (ch === "[") {
      bracketDepth++;
    } else if (ch === "]") {
      if (bracketDepth === 0 && parenDepth === 0) {
        break;
      }
      if (bracketDepth === 0) {
        throw new Error(
          `Unclosed "(" in filter starting at position ${startPos}`,
        );
      }
      bracketDepth--;
    } else if (ch === "," && parenDepth === 0 && bracketDepth === 0) {
      break;
    }
    pos++;
  }

  if (parenDepth !== 0 || bracketDepth !== 0) {
    throw new Error(
      `Unbalanced filter expression starting at position ${startPos}`,
    );
  }

  const exprSource = input.slice(startPos, pos).trim();
  if (!exprSource) {
    throw new Error(`Empty filter expression at position ${startPos}`);
  }
  return { exprSource, nextPos: pos };
}

// ============================================================================
// Safe Recursive-Descent Filter Expression Parser & Evaluator (no eval/vm)
// ============================================================================

type FilterToken =
  | { kind: "number"; value: number }
  | { kind: "string"; value: string }
  | { kind: "regex"; pattern: string; flags: string }
  | { kind: "ident"; value: string }
  | { kind: "op"; value: string }
  | { kind: "punct"; value: string };

type FilterExpr =
  | { kind: "literal"; value: unknown }
  | { kind: "regex"; pattern: string; flags: string }
  | { kind: "current" }
  | { kind: "root" }
  | { kind: "array"; items: FilterExpr[] }
  | { kind: "member"; object: FilterExpr; property: string }
  | { kind: "index"; object: FilterExpr; index: FilterExpr }
  | { kind: "call"; callee: string; args: FilterExpr[] }
  | { kind: "method"; object: FilterExpr; method: string; args: FilterExpr[] }
  | { kind: "unary"; op: string; operand: FilterExpr }
  | { kind: "binary"; op: string; left: FilterExpr; right: FilterExpr };

const MULTI_CHAR_OPS = ["===", "!==", "==", "!=", "<=", ">=", "&&", "||", "=~"];
const SINGLE_CHAR_OPS = new Set(["<", ">", "+", "-", "*", "/", "%", "!"]);
const PUNCT_CHARS = new Set(["(", ")", "[", "]", ".", ","]);

function tokenizeFilter(source: string): FilterToken[] {
  const tokens: FilterToken[] = [];
  let pos = 0;

  const canStartRegex = () => {
    const prev = tokens[tokens.length - 1];
    if (!prev) {
      return true;
    }
    if (prev.kind === "op") {
      return true;
    }
    if (
      prev.kind === "punct" &&
      (prev.value === "(" || prev.value === "," || prev.value === "[")
    ) {
      return true;
    }
    return (
      prev.kind === "ident" && (prev.value === "in" || prev.value === "typeof")
    );
  };

  while (pos < source.length) {
    const ch = source[pos];
    if (ch === undefined) {
      break;
    }
    if (/\s/.test(ch)) {
      pos++;
      continue;
    }

    if (ch === "'" || ch === '"') {
      const { value, nextPos } = readQuotedString(source, pos);
      tokens.push({ kind: "string", value });
      pos = nextPos;
      continue;
    }

    if (ch === "/" && canStartRegex()) {
      pos++;
      let pattern = "";
      let inClass = false;
      let closed = false;
      while (pos < source.length) {
        const c = source[pos];
        if (c === "\\") {
          pattern += c + (source[pos + 1] ?? "");
          pos += 2;
          continue;
        }
        if (c === "[") {
          inClass = true;
        } else if (c === "]") {
          inClass = false;
        } else if (c === "/" && !inClass) {
          pos++;
          closed = true;
          break;
        }
        pattern += c ?? "";
        pos++;
      }
      if (!closed) {
        throw new Error("Unterminated regular expression in filter");
      }
      let flags = "";
      while (pos < source.length) {
        const flagCh = source[pos];
        if (!flagCh || !/[a-z]/i.test(flagCh)) {
          break;
        }
        flags += flagCh;
        pos++;
      }
      tokens.push({ kind: "regex", pattern, flags });
      continue;
    }

    if (/\d/.test(ch)) {
      const numMatch = /^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(
        source.slice(pos),
      );
      if (!numMatch) {
        throw new Error(`Invalid number at position ${pos} in filter`);
      }
      tokens.push({ kind: "number", value: Number(numMatch[0]) });
      pos += numMatch[0].length;
      continue;
    }

    const multiOp = MULTI_CHAR_OPS.find((op) => source.startsWith(op, pos));
    if (multiOp) {
      tokens.push({ kind: "op", value: multiOp });
      pos += multiOp.length;
      continue;
    }

    if (SINGLE_CHAR_OPS.has(ch)) {
      tokens.push({ kind: "op", value: ch });
      pos++;
      continue;
    }

    if (PUNCT_CHARS.has(ch)) {
      tokens.push({ kind: "punct", value: ch });
      pos++;
      continue;
    }

    if (ch === "@" || ch === "$") {
      tokens.push({ kind: "ident", value: ch });
      pos++;
      continue;
    }

    if (/[A-Za-z_]/.test(ch)) {
      const idMatch = /^[A-Za-z_][A-Za-z0-9_$]*/.exec(source.slice(pos));
      if (idMatch) {
        tokens.push({ kind: "ident", value: idMatch[0] });
        pos += idMatch[0].length;
        continue;
      }
    }

    throw new Error(`Unexpected token "${ch}" in filter expression`);
  }

  return tokens;
}

function parseFilterExpression(source: string): FilterExpr {
  const tokens = tokenizeFilter(source);
  let pos = 0;

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const matchOp = (...ops: string[]): string | null => {
    const t = peek();
    if (t && t.kind === "op" && ops.includes(t.value)) {
      pos++;
      return t.value;
    }
    return null;
  };

  const matchIdent = (name: string): boolean => {
    const t = peek();
    if (t && t.kind === "ident" && t.value === name) {
      pos++;
      return true;
    }
    return false;
  };

  const matchPunct = (value: string): boolean => {
    const t = peek();
    if (t && t.kind === "punct" && t.value === value) {
      pos++;
      return true;
    }
    return false;
  };

  const parseOr = (): FilterExpr => {
    let expr = parseAnd();
    while (matchOp("||")) {
      expr = { kind: "binary", op: "||", left: expr, right: parseAnd() };
    }
    return expr;
  };

  const parseAnd = (): FilterExpr => {
    let expr = parseEquality();
    while (matchOp("&&")) {
      expr = { kind: "binary", op: "&&", left: expr, right: parseEquality() };
    }
    return expr;
  };

  const parseEquality = (): FilterExpr => {
    let expr = parseRelational();
    for (
      let op = matchOp("===", "!==", "==", "!=");
      op !== null;
      op = matchOp("===", "!==", "==", "!=")
    ) {
      expr = { kind: "binary", op, left: expr, right: parseRelational() };
    }
    return expr;
  };

  const parseRelational = (): FilterExpr => {
    let expr = parseAdditive();
    while (true) {
      const op = matchOp("<=", ">=", "<", ">", "=~");
      if (op) {
        expr = { kind: "binary", op, left: expr, right: parseAdditive() };
      } else if (matchIdent("in")) {
        expr = { kind: "binary", op: "in", left: expr, right: parseAdditive() };
      } else {
        break;
      }
    }
    return expr;
  };

  const parseAdditive = (): FilterExpr => {
    let expr = parseMultiplicative();
    for (let op = matchOp("+", "-"); op !== null; op = matchOp("+", "-")) {
      expr = { kind: "binary", op, left: expr, right: parseMultiplicative() };
    }
    return expr;
  };

  const parseMultiplicative = (): FilterExpr => {
    let expr = parseUnary();
    for (
      let op = matchOp("*", "/", "%");
      op !== null;
      op = matchOp("*", "/", "%")
    ) {
      expr = { kind: "binary", op, left: expr, right: parseUnary() };
    }
    return expr;
  };

  const parseUnary = (): FilterExpr => {
    const op = matchOp("!", "-", "+");
    if (op) {
      return { kind: "unary", op, operand: parseUnary() };
    }
    if (matchIdent("typeof")) {
      return { kind: "unary", op: "typeof", operand: parseUnary() };
    }
    return parsePostfix();
  };

  const parseArgList = (): FilterExpr[] => {
    const args: FilterExpr[] = [];
    if (matchPunct(")")) {
      return args;
    }
    while (true) {
      args.push(parseOr());
      if (matchPunct(",")) {
        continue;
      }
      if (matchPunct(")")) {
        return args;
      }
      throw new Error('Expected "," or ")" in argument list');
    }
  };

  const parsePostfix = (): FilterExpr => {
    let expr = parsePrimary();
    while (true) {
      if (matchPunct(".")) {
        const prop = consume();
        if (!prop || prop.kind !== "ident") {
          throw new Error("Expected property name after '.' in filter");
        }
        if (matchPunct("(")) {
          expr = {
            kind: "method",
            object: expr,
            method: prop.value,
            args: parseArgList(),
          };
        } else {
          expr = { kind: "member", object: expr, property: prop.value };
        }
      } else if (matchPunct("[")) {
        const indexExpr = parseOr();
        if (!matchPunct("]")) {
          throw new Error('Expected "]" in filter index access');
        }
        expr = { kind: "index", object: expr, index: indexExpr };
      } else {
        break;
      }
    }
    return expr;
  };

  const parsePrimary = (): FilterExpr => {
    const token = peek();
    if (!token) {
      throw new Error("Unexpected end of filter expression");
    }

    if (token.kind === "number" || token.kind === "string") {
      pos++;
      return { kind: "literal", value: token.value };
    }

    if (token.kind === "regex") {
      pos++;
      return { kind: "regex", pattern: token.pattern, flags: token.flags };
    }

    if (token.kind === "punct" && token.value === "(") {
      pos++;
      const inner = parseOr();
      if (!matchPunct(")")) {
        throw new Error('Expected ")" in filter expression');
      }
      return inner;
    }

    if (token.kind === "punct" && token.value === "[") {
      pos++;
      const items: FilterExpr[] = [];
      if (!matchPunct("]")) {
        while (true) {
          items.push(parseOr());
          if (matchPunct(",")) {
            continue;
          }
          if (matchPunct("]")) {
            break;
          }
          throw new Error('Expected "," or "]" in array literal');
        }
      }
      return { kind: "array", items };
    }

    if (token.kind === "ident") {
      pos++;
      if (token.value === "@") {
        return { kind: "current" };
      }
      if (token.value === "$") {
        return { kind: "root" };
      }
      if (token.value === "true") {
        return { kind: "literal", value: true };
      }
      if (token.value === "false") {
        return { kind: "literal", value: false };
      }
      if (token.value === "null") {
        return { kind: "literal", value: null };
      }
      if (token.value === "undefined") {
        return { kind: "literal", value: undefined };
      }
      if (matchPunct("(")) {
        return {
          kind: "call",
          callee: token.value,
          args: parseArgList(),
        };
      }
      throw new Error(`Unsupported identifier "${token.value}" in filter`);
    }

    throw new Error(`Unexpected token in filter expression`);
  };

  const parsed = parseOr();
  if (pos < tokens.length) {
    throw new Error("Unexpected trailing tokens in filter expression");
  }
  return parsed;
}

function evalFilterExpr(
  expr: FilterExpr,
  current: unknown,
  root: JsonValue,
): unknown {
  switch (expr.kind) {
    case "literal":
      return expr.value;
    case "regex":
      return new RegExp(expr.pattern, expr.flags);
    case "current":
      return current;
    case "root":
      return root;
    case "array":
      return expr.items.map((item) => evalFilterExpr(item, current, root));
    case "member":
      return readSafeProperty(
        evalFilterExpr(expr.object, current, root),
        expr.property,
      );
    case "index": {
      const target = evalFilterExpr(expr.object, current, root);
      const index = evalFilterExpr(expr.index, current, root);
      if (typeof index === "number" || typeof index === "string") {
        return readSafeProperty(target, index);
      }
      return undefined;
    }
    case "call": {
      const args = expr.args.map((arg) => evalFilterExpr(arg, current, root));
      return evalBuiltinFunction(expr.callee, args);
    }
    case "method": {
      const target = evalFilterExpr(expr.object, current, root);
      const args = expr.args.map((arg) => evalFilterExpr(arg, current, root));
      return evalSafeMethod(target, expr.method, args);
    }
    case "unary": {
      const value = evalFilterExpr(expr.operand, current, root);
      switch (expr.op) {
        case "!":
          return !value;
        case "-":
          return -Number(value);
        case "+":
          return +Number(value);
        case "typeof":
          return typeof value;
        default:
          throw new Error(`Unsupported unary operator "${expr.op}"`);
      }
    }
    case "binary": {
      if (expr.op === "&&") {
        const left = evalFilterExpr(expr.left, current, root);
        return left ? evalFilterExpr(expr.right, current, root) : left;
      }
      if (expr.op === "||") {
        const left = evalFilterExpr(expr.left, current, root);
        return left ? left : evalFilterExpr(expr.right, current, root);
      }
      const left = evalFilterExpr(expr.left, current, root);
      const right = evalFilterExpr(expr.right, current, root);
      switch (expr.op) {
        case "===":
          return left === right;
        case "!==":
          return left !== right;
        case "==":
          // biome-ignore lint/suspicious/noDoubleEquals: intentional JSONPath loose equality support
          return left == right;
        case "!=":
          // biome-ignore lint/suspicious/noDoubleEquals: intentional JSONPath loose inequality support
          return left != right;
        case "<":
          return compareOrdered(left, right, (a, b) => a < b);
        case "<=":
          return compareOrdered(left, right, (a, b) => a <= b);
        case ">":
          return compareOrdered(left, right, (a, b) => a > b);
        case ">=":
          return compareOrdered(left, right, (a, b) => a >= b);
        case "+":
          if (typeof left === "string" || typeof right === "string") {
            return String(left) + String(right);
          }
          return Number(left) + Number(right);
        case "-":
          return Number(left) - Number(right);
        case "*":
          return Number(left) * Number(right);
        case "/":
          return Number(left) / Number(right);
        case "%":
          return Number(left) % Number(right);
        case "in":
          if (Array.isArray(right)) {
            return right.includes(left);
          }
          if (isPlainObject(right) && typeof left === "string") {
            return !FORBIDDEN_KEYS.has(left) && Object.hasOwn(right, left);
          }
          if (typeof right === "string" && typeof left === "string") {
            return right.includes(left);
          }
          return false;
        case "=~": {
          if (typeof left !== "string") {
            return false;
          }
          if (right instanceof RegExp) {
            return right.test(left);
          }
          if (typeof right === "string") {
            return new RegExp(right).test(left);
          }
          return false;
        }
        default:
          throw new Error(`Unsupported binary operator "${expr.op}"`);
      }
    }
  }
}

function compareOrdered(
  left: unknown,
  right: unknown,
  cmp: (a: number | string, b: number | string) => boolean,
): boolean {
  if (typeof left === "number" && typeof right === "number") {
    return cmp(left, right);
  }
  if (typeof left === "string" && typeof right === "string") {
    return cmp(left, right);
  }
  return false;
}

function readSafeProperty(target: unknown, key: string | number): unknown {
  if (target === null || target === undefined) {
    return undefined;
  }
  if (typeof target === "string" && key === "length") {
    return target.length;
  }
  if (Array.isArray(target)) {
    if (key === "length") {
      return target.length;
    }
    const idx = typeof key === "number" ? key : Number(key);
    if (Number.isInteger(idx)) {
      const normalized = idx < 0 ? target.length + idx : idx;
      return normalized >= 0 && normalized < target.length
        ? target[normalized]
        : undefined;
    }
    return undefined;
  }
  if (isPlainObject(target)) {
    const prop = String(key);
    if (FORBIDDEN_KEYS.has(prop)) {
      return undefined;
    }
    return Object.hasOwn(target, prop) ? target[prop] : undefined;
  }
  return undefined;
}

function evalBuiltinFunction(name: string, args: unknown[]): unknown {
  switch (name) {
    case "length": {
      const val = args[0];
      if (typeof val === "string" || Array.isArray(val)) {
        return val.length;
      }
      if (isPlainObject(val)) {
        return Object.keys(val).length;
      }
      return undefined;
    }
    case "match": {
      const [str, pattern] = args;
      if (typeof str !== "string" || typeof pattern !== "string") {
        return false;
      }
      return new RegExp(`^(?:${pattern})$`).test(str);
    }
    case "search": {
      const [str, pattern] = args;
      if (typeof str !== "string" || typeof pattern !== "string") {
        return false;
      }
      return new RegExp(pattern).test(str);
    }
    default:
      throw new Error(`Unsupported filter function "${name}"`);
  }
}

function evalSafeMethod(
  target: unknown,
  method: string,
  args: unknown[],
): unknown {
  if (typeof target === "string") {
    switch (method) {
      case "includes":
        return typeof args[0] === "string" ? target.includes(args[0]) : false;
      case "startsWith":
        return typeof args[0] === "string" ? target.startsWith(args[0]) : false;
      case "endsWith":
        return typeof args[0] === "string" ? target.endsWith(args[0]) : false;
      case "indexOf":
        return typeof args[0] === "string" ? target.indexOf(args[0]) : -1;
      case "toLowerCase":
        return target.toLowerCase();
      case "toUpperCase":
        return target.toUpperCase();
      case "trim":
        return target.trim();
      case "match":
        if (args[0] instanceof RegExp) {
          return target.match(args[0]);
        }
        if (typeof args[0] === "string") {
          return target.match(new RegExp(args[0]));
        }
        return null;
      default:
        throw new Error(`Unsupported string method "${method}" in filter`);
    }
  }
  if (Array.isArray(target)) {
    switch (method) {
      case "includes":
        return target.includes(args[0]);
      case "indexOf":
        return target.indexOf(args[0]);
      default:
        throw new Error(`Unsupported array method "${method}" in filter`);
    }
  }
  if (target instanceof RegExp && method === "test") {
    return typeof args[0] === "string" ? target.test(args[0]) : false;
  }
  return undefined;
}

function formatNormalizedPath(segments: PathSegment[]): string {
  if (segments.length === 0) {
    return "$";
  }
  return (
    "$" +
    segments
      .map((seg) =>
        typeof seg === "number"
          ? `[${seg}]`
          : `['${seg.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}']`,
      )
      .join("")
  );
}

function formatJsonPointer(segments: PathSegment[]): string {
  if (segments.length === 0) {
    return "";
  }
  return (
    "/" +
    segments
      .map((seg) => String(seg).replace(/~/g, "~0").replace(/\//g, "~1"))
      .join("/")
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
