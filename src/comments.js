/** Blank a match but keep its length and line breaks, so offsets stay valid. */
export function blank(text) {
  return text.replace(/[^\r\n]/g, " ");
}

/**
 * Block comments, plus the things that may contain a comment marker without
 * being one: strings on a single line ("/api/*") and line comments.
 */
const BLOCK_COMMENT_OR_LITERAL =
  /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\\n])*`/g;

/**
 * Blank C-style block comments, keeping every offset and line number.
 * @param {string} text
 * @returns {string}
 */
export function stripBlockComments(text) {
  if (!text.includes("/*") || !text.includes("*/")) return text;
  // Nothing after the last "*/" can be a closed comment. Stopping there also
  // keeps a file full of unclosed "/*" from being searched again and again.
  const end = text.lastIndexOf("*/") + 2;
  const head = text.slice(0, end).replace(BLOCK_COMMENT_OR_LITERAL, (match) => (match.startsWith("/*") ? blank(match) : match));
  return head + text.slice(end);
}
