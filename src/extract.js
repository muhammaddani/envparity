/**
 * Extract environment-variable reads from source code.
 *
 * This is intentionally pattern based: envparity never executes project code,
 * never resolves imports, and never needs a language server. That keeps it
 * instant, safe, and usable on any repository.
 */

import { javascriptBindings, pythonBindings } from "./bindings.js";
import { blank, stripBlockComments } from "./comments.js";

const COMMENT_LINE = /^[ \t]*(?:\/\/|#(?!\{)|<!--|\*|--\s).*$/gm;
/** `#token = process.env.TOKEN` is a private field in JavaScript, not a comment. */
const JS_COMMENT_LINE = /^[ \t]*(?:\/\/|#!|<!--|\*).*$/gm;
const PYTHON_COMMENT_LINE = /^[ \t]*#.*$/gm;

const LANGUAGES = [
  {
    name: "javascript",
    test: (base) => /\.(?:[cm]?[jt]sx?|vue|svelte)$/i.test(base) && !/\.min\.(?:js|mjs)$/i.test(base),
    stripComments: true,
    commentLine: JS_COMMENT_LINE,
    bindings: javascriptBindings,
    patterns: [
      /\bDeno\.env\.get\(\s*["'`]([A-Z][A-Z0-9_]*)["'`]/g,
      /\bconfigService\.get(?:OrThrow)?\s*(?:<[^()]{0,200}>)?\(\s*["'`]([A-Z][A-Z0-9_]*)["'`]/g,
      /(?<![\w$.])(?:env|environment)\.([A-Z][A-Z0-9_]*)(?![\w$])/g,
    ],
    dynamic: [/\bDeno\.env\.get\((?!\s*(["'`])[^"'`$]*\1\s*[,)])(?!\s*\))/g],
  },
  {
    name: "python",
    test: (base) => /\.pyi?$/i.test(base),
    stripComments: false,
    commentLine: PYTHON_COMMENT_LINE,
    bindings: pythonBindings,
    patterns: [
      /(?<![\w.])env\(\s*["']([A-Z][A-Z0-9_]*)["']/g,
      // Typed readers of django-environ and environs.
      /(?<![\w.])env\.(?:str|bool|int|float|decimal|json|list|tuple|dict|url|path|bytes|uuid|date|datetime|timedelta|enum|log_level|db|db_url|cache|cache_url|email|email_url|search_url)\(\s*["']([A-Z][A-Z0-9_]*)["']/g,
    ],
    dynamic: [],
  },
  {
    name: "go",
    test: (base) => base.endsWith(".go"),
    stripComments: true,
    patterns: [/\bos\.(?:Getenv|LookupEnv)\(\s*"([A-Z][A-Z0-9_]*)"\s*\)/g],
    dynamic: [/\bos\.(?:Getenv|LookupEnv)\(\s*[^\s")]/],
  },
  {
    name: "rust",
    test: (base) => base.endsWith(".rs"),
    stripComments: true,
    patterns: [
      /\benv::var(?:_os)?\(\s*"([A-Z][A-Z0-9_]*)"\s*\)/g,
      /\boption_env!\(\s*"([A-Z][A-Z0-9_]*)"\s*\)/g,
    ],
    dynamic: [/\benv::var(?:_os)?\(\s*[^\s")]/],
  },
  {
    name: "ruby",
    test: (base) => /\.(?:rb|rake|erb)$/i.test(base),
    stripComments: false,
    patterns: [
      /\bENV\[\s*["']([A-Z][A-Z0-9_]*)["']\s*\]/g,
      /\bENV\.fetch\(\s*["']([A-Z][A-Z0-9_]*)["']/g,
    ],
    dynamic: [/\bENV\[\s*[^\s"']/, /\bENV\.fetch\(\s*[^\s"')]/],
  },
  {
    name: "php",
    test: (base) => base.endsWith(".php"),
    stripComments: true,
    patterns: [
      /\bgetenv\(\s*["']([A-Z][A-Z0-9_]*)["']\s*\)/g,
      /\$_ENV\[\s*["']([A-Z][A-Z0-9_]*)["']\s*\]/g,
      /\benv\(\s*["']([A-Z][A-Z0-9_]*)["']/g,
    ],
    dynamic: [/\bgetenv\(\s*[^\s"')]/, /\$_ENV\[\s*[^\s"']/],
  },
  {
    name: "jvm",
    test: (base) => /\.(?:java|kt|kts|scala)$/i.test(base),
    stripComments: true,
    patterns: [
      /System\.getenv\(\s*"([A-Z][A-Z0-9_]*)"\s*\)/g,
      /@Value\(\s*"\$\{([A-Z][A-Z0-9_]*)(?::[^}]*)?\}"\)/g,
    ],
    dynamic: [/System\.getenv\(\s*[^\s")]/],
  },
  {
    name: "csharp",
    test: (base) => base.endsWith(".cs"),
    stripComments: true,
    patterns: [/Environment\.GetEnvironmentVariable\(\s*"([A-Z][A-Z0-9_]*)"\s*\)/g],
    dynamic: [/Environment\.GetEnvironmentVariable\(\s*[^\s")]/],
  },
  {
    name: "c",
    test: (base) => /\.(?:c|h|cc|cpp|cxx|hpp|hh)$/i.test(base),
    stripComments: true,
    patterns: [/\bgetenv\(\s*"([A-Z][A-Z0-9_]*)"\s*\)/g],
    dynamic: [/\bgetenv\(\s*[^\s")]/],
  },
  {
    name: "elixir",
    test: (base) => /\.(?:ex|exs)$/i.test(base),
    stripComments: false,
    patterns: [/\bSystem\.get_env\(\s*"([A-Z][A-Z0-9_]*)"\s*\)/g],
    dynamic: [/\bSystem\.get_env\(\s*[^\s")]/],
  },
  {
    name: "dart",
    test: (base) => base.endsWith(".dart"),
    stripComments: true,
    patterns: [
      /\bString\.fromEnvironment\(\s*["']([A-Z][A-Z0-9_]*)["']/g,
      /\bPlatform\.environment\[\s*["']([A-Z][A-Z0-9_]*)["']\s*\]/g,
    ],
    dynamic: [],
  },
  {
    name: "shell",
    test: (base) => /\.(?:sh|bash|zsh|ksh)$/i.test(base),
    stripComments: false,
    patterns: [/\$\{([A-Z][A-Z0-9_]*)(?::?[-=?+][^{}]*)?\}/g],
    dynamic: [],
  },
  {
    name: "dockerfile",
    test: (base) => /^(?:Dockerfile(?:\..+)?|.*\.dockerfile)$/i.test(base),
    stripComments: false,
    patterns: [/\$\{([A-Z][A-Z0-9_]*)(?::?[-=?+][^{}]*)?\}/g],
    dynamic: [],
  },
  {
    name: "compose",
    test: (base) => /^(?:docker-)?compose(?:\.[\w-]+)?\.ya?ml$/i.test(base),
    stripComments: false,
    patterns: [/\$\{([A-Z][A-Z0-9_]*)(?::?[-=?+][^{}]*)?\}/g],
    dynamic: [],
  },
];

/**
 * @param {string} basename
 * @returns {string|null} language name
 */
export function detectLanguage(basename) {
  const language = LANGUAGES.find((candidate) => candidate.test(basename));
  return language ? language.name : null;
}

/**
 * @param {string} content
 * @param {string} filename basename or path; only the basename is inspected
 * @returns {{lang: string, usages: {key: string, line: number}[], dynamic: {line: number, text: string}[]} | null}
 */
export function extractFromSource(content, filename) {
  const basename = filename.split(/[\\/]/).pop();
  const language = LANGUAGES.find((candidate) => candidate.test(basename));
  if (!language) return null;

  // Cheap gate: no env-like token and no shell interpolation means there is
  // nothing this file could contribute. Skipping here keeps large repos fast.
  if (!/env|configService|decouple|\$\{/i.test(content)) {
    return { lang: language.name, usages: [], dynamic: [] };
  }

  const withoutBlocks = language.stripComments ? stripBlockComments(content) : content;
  const text = withoutBlocks.replace(language.commentLine ?? COMMENT_LINE, blank);
  const lineOf = lineFinder(text);
  const found = [];
  const dynamicOffsets = [];

  // Patterns run over the whole text, so calls wrapped over several lines match.
  const bindings = language.bindings?.(text);
  for (const pattern of [...language.patterns, ...(bindings?.patterns ?? [])]) {
    for (const match of text.matchAll(withIndices(pattern))) {
      found.push({ key: match[1], index: match.indices[1][0] });
    }
  }
  for (const pattern of [...language.dynamic, ...(bindings?.dynamic ?? [])]) {
    for (const match of text.matchAll(pattern.global ? pattern : new RegExp(pattern, "g"))) {
      dynamicOffsets.push(match.index);
    }
  }
  if (bindings) {
    found.push(...bindings.keys);
    dynamicOffsets.push(...bindings.dynamicAt);
  }

  const usages = [];
  const seen = new Set();
  for (const { key, index } of found.sort((a, b) => a.index - b.index)) {
    const line = lineOf(index);
    const marker = `${key}:${line}`;
    if (seen.has(marker)) continue;
    seen.add(marker);
    usages.push({ key, line });
  }

  const dynamicLines = [...new Set(dynamicOffsets.map(lineOf))].sort((a, b) => a - b);
  const lines = dynamicLines.length > 0 ? text.split("\n") : [];
  const dynamic = dynamicLines.map((line) => ({ line, text: lines[line - 1].trim().slice(0, 160) }));

  return { lang: language.name, usages, dynamic };
}

/** Return a function that turns an offset into a 1-based line number. */
function lineFinder(text) {
  let starts = null;
  return (offset) => {
    if (!starts) {
      starts = [0];
      for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
    }
    let low = 0;
    let high = starts.length;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (starts[middle] <= offset) low = middle;
      else high = middle;
    }
    return low + 1;
  };
}

const indexed = new WeakMap();
/** The same pattern with match indices, which give the exact line of the key. */
function withIndices(pattern) {
  if (pattern.hasIndices) return pattern;
  if (!indexed.has(pattern)) indexed.set(pattern, new RegExp(pattern.source, `${pattern.flags}d`));
  return indexed.get(pattern);
}
