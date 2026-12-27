/**
 * Patterns that depend on the file being read: which names hold the
 * environment there (`from os import environ as env`, `const cfg = process.env`)
 * and which keys are taken out of it by destructuring.
 *
 * Only bindings made in the same file are followed. Nothing is resolved across
 * modules.
 */

const KEY = "([A-Z][A-Z0-9_]*)";

/** A single quoted literal with nothing added to it, so not a runtime key. */
const PLAIN_LITERAL = "\\s*([\"'`])[^\"'`$]*\\1\\s*";

const escape = (name) => name.replace(/\$/g, "\\$");
const anyOf = (names) => [...new Set(names)].map(escape).join("|");

// --- JavaScript ---------------------------------------------------------------

/** Not a property of something else, but `...process.env.X` is fine. */
const JS_START = "(?<![\\w$]|(?<!\\.\\.)\\.)";
const JS_ENV_OBJECT = "(?:(?:globalThis|global)\\.)?process\\??\\.env|import\\.meta\\.env|Bun\\.env";
/** The object itself, not one of its members or a longer name. */
const JS_WHOLE = "(?![\\w$])(?!\\s*(?:\\?\\.|[.\\[(]))";

/**
 * One-letter names are left out: in bundled code they are reused for unrelated
 * things. Repetitions are bounded so that hostile input stays fast.
 */
const JS_ALIAS = new RegExp(
  `\\b(?:const|let|var)\\s+([A-Za-z_$][\\w$]+)\\s*(?::[^=;\\n]{1,200})?=\\s*\\(?\\s*(?:${JS_ENV_OBJECT})${JS_WHOLE}`,
  "g",
);
const JS_ENV_FROM_PROCESS =
  /\{([^{}]*)\}\s*(?:=\s*process(?![\w$])(?!\s*(?:\?\.|[.[(]))|(?:=\s*require\(\s*|from\s*)["'](?:node:)?process["'])/g;
const SVELTE_STATIC_IMPORT = /\bimport\s*\{([^{}]*)\}\s*from\s*["']\$env\/static\/(?:private|public)["']/g;

/** Destructuring patterns longer than this are not looked at. */
const MAX_PATTERN_LENGTH = 10_000;
/** How many `{` before the closing brace may be tried as its start. */
const MAX_OPENINGS = 50;

/**
 * Split the `{...}` that starts at `open` into its top-level items.
 * Understands strings, comments and nesting. Returns null when it never closes.
 */
function readBraces(text, open, limit) {
  const items = [];
  let depth = 0;
  let item = "";
  let start = open + 1;
  const push = () => items.push({ text: item, index: start });

  for (let i = open; i < limit; i++) {
    const char = text[i];
    const next = text[i + 1];
    if (char === "/" && (next === "/" || next === "*")) {
      const end = next === "/" ? text.indexOf("\n", i) : text.indexOf("*/", i) + 1;
      if (end <= i) return null;
      item += text.slice(i, end + 1).replace(/[^\n]/g, " ");
      i = end;
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      let end = i + 1;
      while (end < limit && text[end] !== char) end += text[end] === "\\" ? 2 : 1;
      if (end >= limit) return null;
      item += text.slice(i, end + 1);
      i = end;
      continue;
    }
    if ("{[(".includes(char)) {
      depth += 1;
      if (depth === 1) continue;
    } else if ("}])".includes(char)) {
      depth -= 1;
      if (depth === 0) {
        push();
        return { items, end: i };
      }
    } else if (depth === 1 && (char === "," || char === ";")) {
      push();
      item = "";
      start = i + 1;
      continue;
    }
    item += char;
  }
  return null;
}

/** Find the pattern that closes at `close` by trying each `{` before it. */
function readPatternEndingAt(text, close, after) {
  const floor = Math.max(after, close - MAX_PATTERN_LENGTH);
  const before = text.slice(floor, close);
  let open = before.lastIndexOf("{");
  for (let tries = 0; open !== -1 && tries < MAX_OPENINGS; tries++) {
    const pattern = readBraces(text, floor + open, close + 1);
    if (pattern && pattern.end === close) return pattern;
    open = open === 0 ? -1 : before.lastIndexOf("{", open - 1);
  }
  return null;
}

function destructuredKeys(text, envObjects) {
  const keys = [];
  const dynamic = [];
  // `} = process.env`, with an optional type annotation, cast or parenthesis.
  const anchor = new RegExp(`\\}\\s*(?::[^=;{}]*)?=\\s*\\(?\\s*(?:${envObjects})${JS_WHOLE}`, "g");
  let previousEnd = 0;
  for (const match of text.matchAll(anchor)) {
    const pattern = readPatternEndingAt(text, match.index, previousEnd);
    previousEnd = match.index + match[0].length;
    if (!pattern) continue;
    for (const item of pattern.items) {
      const offset = item.index + item.text.search(/\S|$/);
      const name = item.text.trim();
      const known = /^(["']?)([A-Z][A-Z0-9_]*)\1\s*(?:$|[:=?])/.exec(name);
      if (known) keys.push({ key: known[2], index: offset });
      else if (name.startsWith("[")) dynamic.push(offset);
    }
  }
  return { keys, dynamic };
}

/** @param {string} text source with comments blanked */
export function javascriptBindings(text) {
  const aliases = [];
  for (const match of text.matchAll(JS_ALIAS)) aliases.push(match[1]);
  for (const match of text.matchAll(JS_ENV_FROM_PROCESS)) {
    const env = /(?:^|,)\s*env\s*(?:(?::|\bas\b)\s*([A-Za-z_$][\w$]*)\s*)?(?:$|,)/.exec(match[1]);
    if (env) aliases.push(env[1] ?? "env");
  }

  const envObjects = aliases.length > 0 ? `${JS_ENV_OBJECT}|(?:${anyOf(aliases)})` : JS_ENV_OBJECT;
  const object = `${JS_START}(?:${envObjects})`;
  const { keys, dynamic } = destructuredKeys(text, envObjects);

  for (const match of text.matchAll(SVELTE_STATIC_IMPORT)) {
    const start = match.index + match[0].indexOf("{") + 1;
    for (const name of match[1].matchAll(/(?:^|,)\s*([A-Z][A-Z0-9_]*)\s*(?=$|,|\bas\b)/g)) {
      keys.push({ key: name[1], index: start + name.index + name[0].indexOf(name[1]) });
    }
  }

  return {
    patterns: [
      new RegExp(`${object}\\??\\.${KEY}(?![\\w$])`, "dg"),
      new RegExp(`${object}(?:\\?\\.)?\\[\\s*["'\`]${KEY}["'\`]\\s*\\]`, "dg"),
      new RegExp(`["'\`]${KEY}["'\`]\\s+in\\s+(?:${envObjects})${JS_WHOLE}`, "dg"),
    ],
    dynamic: [new RegExp(`${object}(?:\\?\\.)?\\[(?!${PLAIN_LITERAL}\\])`, "g")],
    keys,
    dynamicAt: dynamic,
  };
}

// --- Python -------------------------------------------------------------------

/** Read the names bound by `from <module> import a, b as c` (also in brackets). */
function pythonImports(text, module) {
  const bound = new Map();
  const statement = new RegExp(`^[ \\t]*from[ \\t]+${module}[ \\t]+import[ \\t]*(?:\\(([^)]{0,1000})\\)|([^\\n]*))`, "gm");
  for (const match of text.matchAll(statement)) {
    const names = (match[1] ?? match[2]).replace(/#[^\n]*/g, "");
    for (const part of names.split(",")) {
      const name = /^\s*(\w+)(?:\s+as\s+(\w+))?\s*;?\s*$/.exec(part);
      if (name) bound.set(name[1], [...(bound.get(name[1]) ?? []), name[2] ?? name[1]]);
    }
  }
  return bound;
}

/** Names assigned from an expression, as in `env = os.environ`. */
function pythonAssignments(text, expression) {
  const statement = new RegExp(`^[ \\t]*(\\w+)[ \\t]*(?::[^=\\n]+)?=[ \\t]*(?:${expression})[ \\t]*(?:#[^\\n]*)?\\r?$`, "gm");
  return [...text.matchAll(statement)].map((match) => match[1]);
}

/** @param {string} text source with comment lines blanked */
export function pythonBindings(text) {
  const imported = pythonImports(text, "os");
  const modules = ["os"];
  for (const match of text.matchAll(/^[ \t]*import[ \t]+(?:[^\n]*,[ \t]*)?os[ \t]+as[ \t]+(\w+)/gm)) modules.push(match[1]);

  const os = `(?<!\\w)(?:${anyOf(modules)})`;
  const reference = (attribute) => {
    const direct = `${os}\\.${attribute}`;
    const names = [...(imported.get(attribute) ?? [])];
    const known = names.length > 0 ? `${direct}|(?<![\\w.])(?:${anyOf(names)})` : direct;
    names.push(...pythonAssignments(text, known));
    return names.length > 0 ? `(?:${direct}|(?<![\\w.])(?:${anyOf(names)}))` : direct;
  };
  const environ = reference("environ");
  const getenv = reference("getenv");

  const patterns = [
    new RegExp(`${environ}\\[\\s*["']${KEY}["']\\s*\\]`, "dg"),
    new RegExp(`(?:${environ}\\.get|${getenv})\\(\\s*["']${KEY}["']\\s*[,)]`, "dg"),
    new RegExp(`["']${KEY}["']\\s+(?:not\\s+)?in\\s+${environ}(?!\\w)(?!\\s*[.\\[(])`, "dg"),
  ];
  const decouple = pythonImports(text, "decouple").get("config");
  if (decouple) patterns.push(new RegExp(`(?<![\\w.])(?:${anyOf(decouple)})\\(\\s*["']${KEY}["']\\s*[,)]`, "dg"));

  return {
    patterns,
    dynamic: [
      new RegExp(`${environ}\\[(?!${PLAIN_LITERAL}\\])`, "g"),
      new RegExp(`(?:${environ}\\.get|${getenv})\\((?!${PLAIN_LITERAL}[,)])(?!\\s*\\))`, "g"),
    ],
    keys: [],
    dynamicAt: [],
  };
}
