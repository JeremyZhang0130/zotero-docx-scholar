import mammoth from "mammoth/mammoth.browser.js";
import JSZip from "jszip";
import { extractDOIs, guessTitle } from "./text.js";

function decodeXML(value) {
  return String(value || "")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .trim();
}

async function readCoreProperties(arrayBuffer) {
  try {
    const zip = await JSZip.loadAsync(arrayBuffer);
    const coreFile = zip.file("docProps/core.xml");
    if (!coreFile) return {};
    const xml = await coreFile.async("string");
    const read = (tag) => decodeXML(xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i"))?.[1]);
    return {
      title: read("dc:title"),
      subject: read("dc:subject"),
      creator: read("dc:creator"),
      description: read("dc:description"),
    };
  } catch (error) {
    return {};
  }
}

export function asArrayBuffer(bytes) {
  if (bytes instanceof ArrayBuffer) return bytes;
  const view = ArrayBuffer.isView(bytes)
    ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : new Uint8Array(bytes);
  return view.slice().buffer;
}

export async function parseDOCX(bytes) {
  const arrayBuffer = asArrayBuffer(bytes);
  const [htmlResult, textResult, core] = await Promise.all([
    mammoth.convertToHtml({ arrayBuffer }),
    mammoth.extractRawText({ arrayBuffer }),
    readCoreProperties(arrayBuffer),
  ]);
  const text = textResult.value || "";
  return {
    html: htmlResult.value || "",
    text,
    core,
    title: guessTitle(core.title, text),
    dois: extractDOIs(text),
    messages: [...(htmlResult.messages || []), ...(textResult.messages || [])],
  };
}
