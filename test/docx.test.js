import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import JSZip from "jszip";
import { parseDOCX } from "../src/docx.js";

async function fixture() {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
  zip.file("_rels/.rels", `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  zip.file("docProps/core.xml", `<?xml version="1.0"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>A Sample Paper About DOCX</dc:title></cp:coreProperties>`);
  zip.file("word/document.xml", `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>A Sample Paper About DOCX</w:t></w:r></w:p><w:p><w:r><w:t>DOI: 10.1000/sample.123.</w:t></w:r></w:p></w:body></w:document>`);
  return zip.generateAsync({ type: "uint8array" });
}

test("解析 DOCX 核心属性、正文和 DOI", async () => {
  const result = await parseDOCX(await fixture());
  assert.equal(result.title, "A Sample Paper About DOCX");
  assert.match(result.html, /A Sample Paper About DOCX/);
  assert.deepEqual(result.dois, ["10.1000/sample.123"]);
});

test("兼容 Zotero IOUtils 返回的跨上下文字节数组", async () => {
  const bytes = await fixture();
  const foreignBytes = vm.runInNewContext(`new Uint8Array(${bytes.byteLength})`);
  foreignBytes.set(bytes);
  assert.equal(foreignBytes instanceof Uint8Array, false);
  assert.equal(ArrayBuffer.isView(foreignBytes), true);

  const result = await parseDOCX(foreignBytes);
  assert.equal(result.title, "A Sample Paper About DOCX");
  assert.match(result.html, /A Sample Paper About DOCX/);
});
