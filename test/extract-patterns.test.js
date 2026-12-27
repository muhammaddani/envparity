import test from "node:test";
import assert from "node:assert/strict";

import { extractFromSource } from "../src/extract.js";

/** Assert the exact keys (and optionally lines) found in a snippet. */
function finds(name, filename, source, expected, dynamicLines = []) {
  test(name, () => {
    const text = Array.isArray(source) ? source.join("\n") : source;
    const { usages, dynamic } = extractFromSource(text, filename);
    const withLines = expected.some((item) => item.includes(":"));
    assert.deepEqual(
      usages.map((usage) => (withLines ? `${usage.key}:${usage.line}` : usage.key)),
      expected,
    );
    assert.deepEqual(dynamic.map((item) => item.line), dynamicLines);
  });
}

// --- JavaScript / TypeScript -------------------------------------------------

finds("js: destructuring with rename and default", "db.js",
  'const { DB_URL, API_KEY: key, PORT = "3000", "QUOTED_KEY": q, lower, ...rest } = process.env;',
  ["DB_URL", "API_KEY", "PORT", "QUOTED_KEY"]);

finds("js: multi-line destructuring reports the line of each key", "db.ts", [
  "const {",
  "  DB_URL,",
  "  // OLD_KEY,",
  "  API_KEY: key, // don't use { OTHER_KEY }",
  "  /* GONE_KEY, */",
  '  JSON_OPTIONS = "{}",',
  "  FALLBACK = {},",
  "} = process.env;",
], ["DB_URL:2", "API_KEY:4", "JSON_OPTIONS:6", "FALLBACK:7"]);

finds("js: a renamed target or a default value is not a key", "db.js",
  "const { API_KEY: LOCAL_NAME, REGION = DEFAULT_REGION } = process.env;", ["API_KEY", "REGION"]);

finds("js: destructuring from other env objects", "db.ts", [
  "const { VITE_A } = import.meta.env;",
  "const { BUN_A } = Bun.env;",
  "const { TYPED_A }: NodeJS.ProcessEnv = process.env;",
  "const { CAST_A } = process.env as Record<string, string>;",
  "const { CAST_B } = (process.env as any);",
  "const { OR_A } = process.env ?? {};",
  "function start({ PARAM_A } = process.env) {}",
], ["VITE_A", "BUN_A", "TYPED_A", "CAST_A", "CAST_B", "OR_A", "PARAM_A"]);

finds("js: destructuring from something else is not an env read", "db.js", [
  "const { NOT_A } = settings;",
  "const { NOT_B } = process.env.JSON_CONFIG;",
  "const { NOT_C } = parse(process.env);",
  "const { NOT_D } = other.process.env;",
  "const { NOT_E } = process.environment;",
  "// const { NOT_F } = process.env;",
  "// const {",
  "//   NOT_G,",
  "// } = process.env;",
], ["JSON_CONFIG"]);

finds("js: a computed key in destructuring is dynamic", "db.js",
  "const { [name]: value, KNOWN } = process.env;", ["KNOWN"], [1]);

finds("js: optional chaining, globalThis, Bun and spread", "app.ts", [
  "const a = process.env?.OPT_A;",
  'const b = process.env?.["OPT_B"];',
  "const c = globalThis.process.env.GLOBAL_A;",
  "const d = Bun.env.BUN_A;",
  "const e = import.meta.env?.VITE_A;",
  'const f = [...process.env.ORIGINS.split(",")];',
  "const g = process?.env?.OPT_C;",
], ["OPT_A", "OPT_B", "GLOBAL_A", "BUN_A", "VITE_A", "ORIGINS", "OPT_C"]);

finds("js: `in` checks", "app.js", [
  'if ("FLAG_A" in process.env) {}',
  'if ("NOT_A" in process.env.JSON_A) {}',
  'if ("NOT_B" in options) {}',
], ["FLAG_A", "JSON_A"]);

finds("js: aliases of process.env in the same file", "app.ts", [
  "const settings = process.env;",
  "const a = settings.ALIAS_A;",
  'const b = settings["ALIAS_B"];',
  "const { ALIAS_C } = settings;",
  "const d = other.settings.NOT_A;",
  "const e = settings[name];",
], ["ALIAS_A", "ALIAS_B", "ALIAS_C"], [6]);

finds("js: env taken from process", "app.ts", [
  'import { env as nodeEnv, argv } from "node:process";',
  "const { env: procEnv } = process;",
  'const { env } = require("process");',
  "const a = nodeEnv.PROC_A;",
  'const b = procEnv["PROC_B"];',
  'const c = env["PROC_C"];',
], ["PROC_A", "PROC_B", "PROC_C"]);

finds("js: one-letter aliases are too ambiguous to follow", "bundle.js",
  "var e = process.env; function f(e) { return e.NOT_A; }", []);

finds("js: the value of one variable is not an alias", "app.js", [
  "const mode = process.env.MODE_A;",
  "const x = mode.NOT_A;",
], ["MODE_A"]);

finds("js: NestJS generics, getOrThrow and wrapped calls", "main.ts", [
  'this.configService.get<string>("NEST_A");',
  'configService.getOrThrow("NEST_B");',
  "configService.getOrThrow<Record<string, number>>(",
  '  "NEST_C",',
  ");",
], ["NEST_A:1", "NEST_B:2", "NEST_C:4"]);

finds("js: SvelteKit static env imports", "+page.server.ts", [
  'import { SECRET_A, SECRET_B as b } from "$env/static/private";',
  'import { PUBLIC_A } from "$env/static/public";',
  'import { NOT_A } from "$lib/constants";',
], ["SECRET_A", "SECRET_B", "PUBLIC_A"]);

finds("js: private class fields are not comments", "client.js", [
  "class Client {",
  "  #token = process.env.PRIVATE_A;",
  "}",
], ["PRIVATE_A:2"]);

finds("js: comment markers inside strings do not hide code", "routes.js", [
  'app.get("/api/*", handler);',
  "const a = process.env.AFTER_GLOB;",
  "/* process.env.NOT_A */",
  "const url = 'https://example.com/*'; const b = process.env.SAME_LINE;",
  "/* it's process.env.NOT_B */ const c = process.env.AFTER_COMMENT;",
], ["AFTER_GLOB", "SAME_LINE", "AFTER_COMMENT"]);

finds("js: mixed-case names are not cut into a shorter key", "app.js", [
  "const a = process.env.Path;",
  "const b = env.Production;",
  "const c = process.env.NODE_ENVx;",
], []);

finds("js: keys assembled at runtime are dynamic", "app.js", [
  "process.env[`PREFIX_${name}`];",
  'process.env["PREFIX_" + name];',
  "Deno.env.get(`PREFIX_${name}`);",
  "process.env[`PLAIN_A`];",
  'process.env["lowercase"];',
], ["PLAIN_A"], [1, 2, 3]);

// --- Python ------------------------------------------------------------------

finds("python: names imported from os", "app.py", [
  "from os import environ, getenv",
  'a = environ["PY_A"]',
  'b = environ.get("PY_B")',
  'c = getenv("PY_C", "x")',
  "d = environ[name]",
  "e = getenv(name)",
], ["PY_A", "PY_B", "PY_C"], [5, 6]);

finds("python: wrapped imports and renamed names", "app.py", [
  "import os as _system",
  "from os import (",
  "    environ as env_map,  # the environment",
  "    getenv as read,",
  ")",
  'a = _system.environ["REN_A"]',
  'b = _system.getenv("REN_B")',
  'c = env_map["REN_C"]',
  'd = read("REN_D")',
], ["REN_A", "REN_B", "REN_C", "REN_D"]);

finds("python: aliases assigned in the same file", "app.py", [
  "import os",
  "settings = os.environ",
  "read: Callable = os.getenv",
  'a = settings["ASG_A"]',
  'b = settings.get("ASG_B")',
  'c = read("ASG_C")',
  'value = os.environ["ASG_D"]',
  'd = value["NOT_A"]',
], ["ASG_A", "ASG_B", "ASG_C", "ASG_D"]);

finds("python: names that were not imported from os are left alone", "app.py", [
  "import os",
  "from wsgi import environ",
  'a = environ["NOT_A"]',
  'b = getenv("NOT_B")',
  'c = request.environ["NOT_C"]',
  'd = config("NOT_D")',
  '# from os import getenv',
  '    # os.getenv("NOT_E")',
], []);

finds("python: calls wrapped over several lines", "settings.py", [
  "import os",
  "a = os.environ.get(",
  '    "WRAP_A", "default"',
  ")",
  "b = os.environ[",
  '    "WRAP_B"',
  "]",
], ["WRAP_A:3", "WRAP_B:6"]);

finds("python: `in` checks", "app.py", [
  "import os",
  'if "FLAG_A" in os.environ: pass',
  'if "FLAG_B" not in os.environ: pass',
  'if "NOT_A" in os.environ.get("LIST_A", ""): pass',
  'if "NOT_B" in options: pass',
], ["FLAG_A", "FLAG_B", "LIST_A"]);

finds("python: django-environ and environs typed readers", "settings.py", [
  'a = env.bool("DJ_A", default=False)',
  'b = env.str("DJ_B")',
  'c = env.db_url("DJ_C")',
  'd = env.update("NOT_A")',
], ["DJ_A", "DJ_B", "DJ_C"]);

finds("python: python-decouple config()", "settings.py", [
  "from decouple import Csv, config",
  'a = config("DEC_A", default="", cast=Csv())',
  'b = self.config("NOT_A")',
], ["DEC_A"]);

finds("python: keys assembled at runtime are dynamic", "app.py", [
  "import os",
  'os.environ[f"PREFIX_{name}"]',
  'os.environ["PREFIX_" + name]',
  'os.getenv("PREFIX_%s" % name)',
], [], [2, 3, 4]);

// --- All languages -----------------------------------------------------------

finds("wrapped calls are found in other languages too", "main.go",
  ["token := os.Getenv(", '\t"GO_A",', ")"].join("\n").replace(",\n)", ")"), ["GO_A:2"]);

finds("windows line endings keep the right line numbers", "app.js",
  "const {\r\n  CRLF_A,\r\n} = process.env;\r\nprocess.env.CRLF_B;\r\n", ["CRLF_A:2", "CRLF_B:4"]);

test("hostile input does not make the scan slow", () => {
  const size = 500_000;
  const fill = (text) => text.repeat(Math.ceil(size / text.length));
  const inputs = [
    ["a.js", `${fill("/*")} process.env.A`],
    ["a.js", fill("} = process.env;")],
    ["a.js", fill("{{{} = process.env;")],
    ["a.js", `${fill("{")}} = process.env;`],
    ["a.js", `${fill("const ab:")} process.env`],
    ["a.ts", `${fill("configService.get<")} process.env`],
    ["a.js", `process.env[${fill(" ")}`],
    ["a.py", `${fill("from os import (\n")} environ`],
    ["a.py", `${fill("import os,")} environ`],
  ];
  for (const [filename, source] of inputs) {
    const started = performance.now();
    extractFromSource(source, filename);
    const elapsed = performance.now() - started;
    // Normally well under a second; the unbounded patterns took 6 seconds or more.
    assert.ok(elapsed < 3000, `${source.slice(0, 20)} took ${elapsed.toFixed(0)} ms`);
  }
});
