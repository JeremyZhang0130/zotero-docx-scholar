const DOI_PATTERN = /10\.\d{4,9}\/[-._;()/:A-Z0-9]+/gi;

export function cleanDOI(value) {
  if (!value) return "";
  let doi = String(value)
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
    .replace(/^doi:\s*/i, "");
  doi = doi.replace(/[.,;:!?]+$/g, "");
  const pairs = [["(", ")"], ["[", "]"], ["{", "}"]];
  for (const [open, close] of pairs) {
    while (doi.endsWith(close)) {
      const opens = doi.split(open).length - 1;
      const closes = doi.split(close).length - 1;
      if (closes <= opens) break;
      doi = doi.slice(0, -1);
    }
  }
  return doi;
}

export function extractDOIs(text, limit = 3) {
  const source = String(text || "").slice(0, 60000);
  const references = source.search(/\n\s*(?:references|bibliography|参考文献)\s*\n/i);
  const frontMatter = references > 0 ? source.slice(0, references) : source.slice(0, 20000);
  const result = [];
  for (const match of frontMatter.matchAll(DOI_PATTERN)) {
    const doi = cleanDOI(match[0]);
    if (doi && !result.some((item) => item.toLowerCase() === doi.toLowerCase())) {
      result.push(doi);
      if (result.length >= limit) break;
    }
  }
  DOI_PATTERN.lastIndex = 0;
  return result;
}

export function normalizeTitle(title) {
  return String(title || "")
    .normalize("NFKD")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(
        current[j - 1] + 1,
        previous[j] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[b.length];
}

export function titleSimilarity(a, b) {
  const left = normalizeTitle(a);
  const right = normalizeTitle(b);
  if (!left || !right) return 0;
  if (left === right) return 1;
  const editScore = 1 - levenshtein(left, right) / Math.max(left.length, right.length);
  const leftTokens = new Set(left.split(" "));
  const rightTokens = new Set(right.split(" "));
  let intersection = 0;
  for (const token of leftTokens) {
    if (rightTokens.has(token)) intersection++;
  }
  const tokenScore = (2 * intersection) / (leftTokens.size + rightTokens.size);
  return Math.max(0, editScore * 0.65 + tokenScore * 0.35);
}

function validTitle(value) {
  const title = String(value || "").replace(/\s+/g, " ").trim();
  if (title.length < 8 || title.length > 300 || !/\p{L}/u.test(title)) return false;
  if (/@|https?:\/\/|^10\.\d{4,9}\//i.test(title)) return false;
  if (/^(?:abstract|keywords?|references|bibliography|article|research article|received|accepted|copyright|参考文献|摘要|关键词)\b/i.test(title)) return false;
  if (/^(?:untitled|document\d*|microsoft word|新建文档)/i.test(title)) return false;
  if (/^(?:department|university|school of|volume|vol\.|issue|journal of)\b/i.test(title)) return false;
  return true;
}

export function guessTitle(coreTitle, rawText) {
  const core = String(coreTitle || "").replace(/\s+/g, " ").trim();
  if (validTitle(core)) return core;
  const lines = String(rawText || "")
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, 30);
  for (const line of lines) {
    const candidate = line.replace(/^\d+(?:\.\d+)*[.)]?\s+/, "").trim();
    if (validTitle(candidate)) return candidate;
  }
  return "";
}

export function selectCrossrefMatch(title, works, minimumScore) {
  let best = null;
  for (const work of works || []) {
    const candidateTitle = Array.isArray(work.title) ? work.title[0] : work.title;
    if (!work.DOI || !candidateTitle) continue;
    const score = titleSimilarity(title, candidateTitle);
    if (!best || score > best.score) best = { work, score, title: candidateTitle };
  }
  return best && best.score >= minimumScore ? best : null;
}
