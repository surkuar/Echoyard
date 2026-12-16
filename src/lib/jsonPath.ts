/**
 * JSONPath for filtering a response (#95): most of RFC 9535, plus `=~` for
 * regular expressions and `.length`. Filters are parsed and walked here, never
 * evaluated as code, and numbers too big for a JS number stay exact.
 */
import { entries, isContainer, LosslessNumber, type Json } from "./jsonTree";

type Selector =
  | { type: "name"; name: string }
  | { type: "index"; index: number }
  | { type: "wildcard" }
  | { type: "slice"; start?: number; end?: number; step: number }
  | { type: "filter"; test: Expr };

interface Segment {
  /** `..`: apply to the node and everything below it. */
  descend: boolean;
  selectors: Selector[];
}

type Operand =
  | { type: "literal"; value: Json }
  | { type: "regex"; regex: RegExp }
  | { type: "path"; fromRoot: boolean; segments: Segment[] };

type Operator = "==" | "!=" | "<" | "<=" | ">" | ">=" | "=~";

type Expr =
  | { type: "or" | "and"; left: Expr; right: Expr }
  | { type: "not"; expr: Expr }
  | { type: "exists"; operand: Operand }
  | { type: "compare"; op: Operator; left: Operand; right: Operand };

const OPERATORS: Operator[] = ["==", "!=", "<=", ">=", "=~", "<", ">"];
const NAME = /[^\s.[\]()'",?*!=<>&|@$:~]+/y;
const NUMBER = /-?(?:\d+(?:\.\d+)?)(?:[eE][+-]?\d+)?/y;
const INTEGER = /-?\d+/y;

class Parser {
  private at = 0;
  constructor(private readonly text: string) {}

  parse(): Segment[] {
    this.space();
    if (!this.eat("$")) this.fail("A path starts with $");
    const segments = this.segments();
    this.space();
    if (this.at < this.text.length) this.fail("Unexpected text");
    return segments;
  }

  private fail(message: string): never {
    const where =
      this.at >= this.text.length ? "at the end" : `at "${this.rest()}"`;
    throw new Error(`${message} ${where}`);
  }

  private rest() {
    const rest = this.text.slice(this.at);
    return rest.length > 12 ? `${rest.slice(0, 12)}…` : rest;
  }

  private space() {
    while (/\s/.test(this.text[this.at] ?? "")) this.at++;
  }

  private eat(token: string): boolean {
    if (!this.text.startsWith(token, this.at)) return false;
    this.at += token.length;
    return true;
  }

  private match(pattern: RegExp): string | undefined {
    pattern.lastIndex = this.at;
    const found = pattern.exec(this.text)?.[0];
    if (found !== undefined) this.at += found.length;
    return found;
  }

  private segments(): Segment[] {
    const out: Segment[] = [];
    for (;;) {
      const before = this.at;
      this.space();
      if (this.eat("..")) {
        out.push({
          descend: true,
          selectors: this.eat("[") ? this.bracket() : [this.dotted()],
        });
      } else if (this.eat(".")) {
        out.push({ descend: false, selectors: [this.dotted()] });
      } else if (this.eat("[")) {
        out.push({ descend: false, selectors: this.bracket() });
      } else {
        this.at = before;
        return out;
      }
    }
  }

  private dotted(): Selector {
    if (this.eat("*")) return { type: "wildcard" };
    const name = this.match(NAME);
    if (name === undefined) this.fail("Expected a name");
    return { type: "name", name };
  }

  private bracket(): Selector[] {
    const selectors: Selector[] = [];
    do {
      this.space();
      selectors.push(this.selector());
      this.space();
    } while (this.eat(","));
    if (!this.eat("]")) this.fail("Expected ]");
    return selectors;
  }

  private selector(): Selector {
    if (this.eat("*")) return { type: "wildcard" };
    if (this.eat("?")) return { type: "filter", test: this.or() };
    const quoted = this.string();
    if (quoted !== undefined) return { type: "name", name: quoted };

    const start = this.integer();
    this.space();
    if (!this.eat(":")) {
      if (start === undefined) this.fail("Expected an index or a name");
      return { type: "index", index: start };
    }
    this.space();
    const end = this.integer();
    this.space();
    let step = 1;
    if (this.eat(":")) {
      this.space();
      step = this.integer() ?? 1;
    }
    return { type: "slice", start, end, step };
  }

  private integer(): number | undefined {
    const found = this.match(INTEGER);
    return found === undefined ? undefined : Number(found);
  }

  private string(): string | undefined {
    const quote = this.text[this.at];
    if (quote !== "'" && quote !== '"') return undefined;
    let out = "";
    for (let i = this.at + 1; i < this.text.length; i++) {
      const c = this.text[i];
      if (c === quote) {
        this.at = i + 1;
        return out;
      }
      if (c === "\\") {
        const next = this.text[++i];
        out += next === "n" ? "\n" : next === "t" ? "\t" : (next ?? "");
      } else out += c;
    }
    this.fail("Unclosed string");
  }

  private or(): Expr {
    let left = this.and();
    for (;;) {
      this.space();
      if (!this.eat("||")) return left;
      left = { type: "or", left, right: this.and() };
    }
  }

  private and(): Expr {
    let left = this.unary();
    for (;;) {
      this.space();
      if (!this.eat("&&")) return left;
      left = { type: "and", left, right: this.unary() };
    }
  }

  private unary(): Expr {
    this.space();
    if (this.eat("!")) return { type: "not", expr: this.unary() };
    if (this.eat("(")) {
      const expr = this.or();
      this.space();
      if (!this.eat(")")) this.fail("Expected )");
      return expr;
    }
    const left = this.operand();
    this.space();
    const op = OPERATORS.find((o) => this.eat(o));
    if (!op) {
      if (left.type !== "path") this.fail("Expected a comparison");
      return { type: "exists", operand: left };
    }
    this.space();
    const right = this.operand();
    if (op === "=~" && right.type !== "regex" && right.type !== "literal")
      this.fail("=~ needs a regular expression");
    return { type: "compare", op, left, right };
  }

  private operand(): Operand {
    this.space();
    const root = this.eat("$");
    if (root || this.eat("@"))
      return { type: "path", fromRoot: root, segments: this.segments() };
    const quoted = this.string();
    if (quoted !== undefined) return { type: "literal", value: quoted };
    if (this.eat("/")) return this.regex();
    for (const [word, value] of [
      ["true", true],
      ["false", false],
      ["null", null],
    ] as const)
      if (this.eat(word)) return { type: "literal", value };
    const number = this.match(NUMBER);
    if (number === undefined) this.fail("Expected a value");
    const n = Number(number);
    return {
      type: "literal",
      value: String(n) === number ? n : new LosslessNumber(number),
    };
  }

  private regex(): Operand {
    let source = "";
    for (; this.at < this.text.length; this.at++) {
      const c = this.text[this.at];
      if (c === "/") {
        this.at++;
        const flags = this.match(/[imsu]*/y) ?? "";
        try {
          return { type: "regex", regex: new RegExp(source, flags) };
        } catch {
          this.fail("Invalid regular expression");
        }
      }
      source += c;
      if (c === "\\") source += this.text[++this.at] ?? "";
    }
    this.fail("Unclosed regular expression");
  }
}

const isNumber = (v: Json): v is number | LosslessNumber =>
  typeof v === "number" || v instanceof LosslessNumber;

/** -1, 0 or 1; integers of any size are compared exactly. */
function compareNumbers(
  a: number | LosslessNumber,
  b: number | LosslessNumber,
): number {
  const [x, y] = [String(a), String(b)];
  if (/^-?\d+$/.test(x) && /^-?\d+$/.test(y)) {
    const [m, n] = [BigInt(x), BigInt(y)];
    return m < n ? -1 : m > n ? 1 : 0;
  }
  return Math.sign(Number(x) - Number(y));
}

function equal(a: Json, b: Json): boolean {
  if (isNumber(a) || isNumber(b))
    return isNumber(a) && isNumber(b) && compareNumbers(a, b) === 0;
  if (!isContainer(a) || !isContainer(b)) return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const left = entries(a);
  return (
    left.length === entries(b).length &&
    left.every(
      ([k, v]) =>
        Object.hasOwn(b, k) && equal(v, (b as Record<string, Json>)[k]),
    )
  );
}

/** The single value a filter operand stands for; undefined when there's none. */
function valueOf(
  operand: Operand,
  current: Json,
  root: Json,
): Json | undefined {
  if (operand.type === "literal") return operand.value;
  if (operand.type === "regex") return undefined;
  const found = walk(
    operand.segments,
    operand.fromRoot ? root : current,
    root,
    true,
  );
  return found.length === 1 ? found[0] : undefined;
}

function test(expr: Expr, current: Json, root: Json): boolean {
  switch (expr.type) {
    case "or":
      return test(expr.left, current, root) || test(expr.right, current, root);
    case "and":
      return test(expr.left, current, root) && test(expr.right, current, root);
    case "not":
      return !test(expr.expr, current, root);
    case "exists": {
      const o = expr.operand;
      return (
        o.type === "path" &&
        walk(o.segments, o.fromRoot ? root : current, root, true).length > 0
      );
    }
    case "compare": {
      const a = valueOf(expr.left, current, root);
      if (expr.op === "=~") {
        if (typeof a !== "string") return false;
        if (expr.right.type === "regex") return expr.right.regex.test(a);
        const b = valueOf(expr.right, current, root);
        return typeof b === "string" && new RegExp(b).test(a);
      }
      const b = valueOf(expr.right, current, root);
      // Two missing values are equal to each other and to nothing else.
      const same = a === undefined || b === undefined ? a === b : equal(a, b);
      if (expr.op === "==") return same;
      if (expr.op === "!=") return !same;
      let order: number;
      if (a !== undefined && b !== undefined && isNumber(a) && isNumber(b))
        order = compareNumbers(a, b);
      else if (typeof a === "string" && typeof b === "string")
        order = a < b ? -1 : a > b ? 1 : 0;
      else return false;
      if (expr.op === "<") return order < 0;
      if (expr.op === "<=") return order <= 0;
      if (expr.op === ">") return order > 0;
      return order >= 0;
    }
  }
}

function select(
  selector: Selector,
  node: Json,
  root: Json,
  out: Json[],
  inFilter: boolean,
) {
  switch (selector.type) {
    case "name": {
      if (
        isContainer(node) &&
        !Array.isArray(node) &&
        Object.hasOwn(node, selector.name)
      )
        out.push(node[selector.name]);
      else if (
        inFilter &&
        selector.name === "length" &&
        (Array.isArray(node) || typeof node === "string")
      )
        out.push(node.length);
      return;
    }
    case "index": {
      if (!Array.isArray(node)) return;
      const i =
        selector.index < 0 ? node.length + selector.index : selector.index;
      if (i >= 0 && i < node.length) out.push(node[i]);
      return;
    }
    case "slice": {
      if (!Array.isArray(node) || selector.step === 0) return;
      const { step } = selector;
      const length = node.length;
      const from = (i: number) => (i < 0 ? length + i : i);
      const clamp = (i: number, low: number, high: number) =>
        Math.min(Math.max(i, low), high);
      if (step > 0) {
        const start = clamp(from(selector.start ?? 0), 0, length);
        const end = clamp(from(selector.end ?? length), 0, length);
        for (let i = start; i < end; i += step) out.push(node[i]);
      } else {
        const start = clamp(from(selector.start ?? length - 1), -1, length - 1);
        const end =
          selector.end === undefined
            ? -1
            : clamp(from(selector.end), -1, length - 1);
        for (let i = start; i > end; i += step) out.push(node[i]);
      }
      return;
    }
    case "wildcard":
    case "filter": {
      if (!isContainer(node)) return;
      for (const [, child] of entries(node))
        if (selector.type === "wildcard" || test(selector.test, child, root))
          out.push(child);
    }
  }
}

function walk(
  segments: Segment[],
  start: Json,
  root: Json,
  inFilter: boolean,
): Json[] {
  let nodes: Json[] = [start];
  for (const { descend, selectors } of segments) {
    const next: Json[] = [];
    const apply = (node: Json) => {
      for (const s of selectors) select(s, node, root, next, inFilter);
    };
    const visit = (node: Json) => {
      apply(node);
      if (isContainer(node))
        for (const [, child] of entries(node)) visit(child);
    };
    for (const node of nodes) (descend ? visit : apply)(node);
    nodes = next;
  }
  return nodes;
}

/** Every value `path` matches in `data`. Throws on an invalid path. */
export function queryJson(data: Json, path: string): Json[] {
  return walk(new Parser(path).parse(), data, data, false);
}

/** Indented JSON text, writing big numbers exactly as they were received. */
export function stringifyJson(value: Json, indent = ""): string {
  if (value instanceof LosslessNumber) return value.source;
  if (!isContainer(value)) return JSON.stringify(value);
  const inner = `${indent}  `;
  const array = Array.isArray(value);
  const items = entries(value).map(
    ([k, v]) =>
      `${inner}${array ? "" : `${JSON.stringify(k)}: `}${stringifyJson(v, inner)}`,
  );
  const [open, close] = array ? ["[", "]"] : ["{", "}"];
  if (!items.length) return `${open}${close}`;
  return `${open}\n${items.join(",\n")}\n${indent}${close}`;
}
