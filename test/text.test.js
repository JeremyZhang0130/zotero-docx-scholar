import test from "node:test";
import assert from "node:assert/strict";
import {
  cleanDOI,
  extractDOIs,
  guessTitle,
  normalizeTitle,
  selectCrossrefMatch,
  titleSimilarity,
} from "../src/text.js";

test("清理 DOI 的 URL 前缀和句末标点", () => {
  assert.equal(cleanDOI("https://doi.org/10.1038/s41586-020-2649-2."), "10.1038/s41586-020-2649-2");
  assert.equal(cleanDOI("doi:10.1002/(SICI)1099-0844(1999)12:3<1>"), "10.1002/(SICI)1099-0844(1999)12:3<1>");
  assert.equal(cleanDOI("10.1000/test)"), "10.1000/test");
});

test("只从参考文献前提取去重 DOI", () => {
  const text = "A paper\nDOI: 10.1000/First.\nReferences\n10.1000/Second";
  assert.deepEqual(extractDOIs(text), ["10.1000/First"]);
});

test("优先使用有效的 DOCX 核心标题", () => {
  assert.equal(guessTitle("A Useful Paper Title", "Other text"), "A Useful Paper Title");
  assert.equal(guessTitle("Document", "A Title From The First Paragraph\nAuthor"), "A Title From The First Paragraph");
});

test("标题规范化与相似度容忍大小写和标点", () => {
  assert.equal(normalizeTitle("A Study: DOCX & Metadata!"), "a study docx metadata");
  assert.equal(titleSimilarity("A Study of DOCX", "a study of docx"), 1);
  assert.ok(titleSimilarity("Deep Learning for Document Analysis", "Deep learning for document analysis!") > 0.95);
  assert.ok(titleSimilarity("Deep Learning for Document Analysis", "An Unrelated Chemistry Paper") < 0.5);
});

test("Crossref 结果必须达到标题相似度阈值", () => {
  const works = [
    { DOI: "10.1000/wrong", title: ["An Unrelated Chemistry Paper"] },
    { DOI: "10.1000/right", title: ["Deep Learning for Document Analysis"] },
  ];
  const match = selectCrossrefMatch("Deep learning for document analysis", works, 0.86);
  assert.equal(match.work.DOI, "10.1000/right");
  assert.equal(selectCrossrefMatch("Completely Different Title", works, 0.86), null);
});
