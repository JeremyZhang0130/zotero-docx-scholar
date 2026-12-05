import { parseDOCX } from "./docx.js";
import { selectCrossrefMatch, titleSimilarity } from "./text.js";

const PREFS = "extensions.zotero.docxscholar.";

function pref(key) {
  return Zotero.Prefs.get(PREFS + key);
}

function debug(message) {
  Zotero.debug(`DOCX Scholar: ${message}`);
}

async function crossrefRequest(url) {
  const email = String(pref("crossrefEmail") || "").trim();
  if (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    url += `${url.includes("?") ? "&" : "?"}mailto=${encodeURIComponent(email)}`;
  }
  const response = await Zotero.HTTP.request("GET", url, {
    responseType: "json",
    timeout: 30000,
    headers: { Accept: "application/json" },
  });
  const payload = typeof response.response === "string"
    ? JSON.parse(response.response)
    : response.response || JSON.parse(response.responseText);
  return payload.message;
}

async function findDOIByTitle(title, minimumScore) {
  const query = new URLSearchParams({
    "query.bibliographic": title,
    rows: "5",
    select: "DOI,title",
  });
  const message = await crossrefRequest(`https://api.crossref.org/works?${query}`);
  return selectCrossrefMatch(title, message?.items || [], minimumScore);
}

async function translateDOI(doi, libraryID) {
  const translation = new Zotero.Translate.Search();
  translation.setIdentifier({ itemType: "journalArticle", DOI: doi });
  const translators = await translation.getTranslators();
  if (!translators.length) throw new Error("Zotero 找不到可用的 DOI 翻译器");
  translation.setTranslator(translators);
  const items = await translation.translate({ libraryID });
  if (!items?.length) throw new Error(`DOI ${doi} 未返回论文信息`);
  return items[0];
}

async function mergeIntoExistingParent(parent, translated) {
  if (!parent.getCreators().length && translated.getCreators().length) {
    parent.setCreators(translated.getCreators());
  }
  for (const field of translated.getFields()) {
    try {
      const value = translated.getField(field);
      if (value && !parent.getField(field)) parent.setField(field, value);
    } catch (_) {
      // 不同条目类型不共享所有字段，忽略不适用的字段。
    }
  }
  const tags = new Map(parent.getTags().map((tag) => [`${tag.tag}:${tag.type || 0}`, tag]));
  for (const tag of translated.getTags()) {
    const key = `${tag.tag}:${tag.type || 0}`;
    if (!tags.has(key)) tags.set(key, tag);
  }
  parent.setTags([...tags.values()]);
  parent.setCollections([...new Set([...parent.getCollections(), ...translated.getCollections()])]);
  try {
    await parent.saveTx();
  } finally {
    if (translated.id && translated.id !== parent.id) {
      try {
        await translated.eraseTx();
      } catch (cleanupError) {
        debug(`清理临时翻译条目失败：${cleanupError}`);
      }
    }
  }
}

async function attachAndRename(attachment, parent, created, renameFile) {
  const collectionIDs = attachment.getCollections();
  try {
    if (created) {
      parent.setCollections([...new Set([...parent.getCollections(), ...collectionIDs])]);
      await parent.saveTx();
      attachment.setCollections([]);
      attachment.parentItemID = parent.id;
    }
    attachment.setField("title", parent.getField("title") || attachment.getField("title"));
    await attachment.saveTx();
  } catch (error) {
    if (created && parent.id) {
      attachment.parentItemID = null;
      attachment.setCollections(collectionIDs);
      try {
        await parent.eraseTx();
      } catch (cleanupError) {
        debug(`清理未完成的新父条目失败：${cleanupError}`);
      }
    }
    throw error;
  }

  if (renameFile && attachment.isFileAttachment()) {
    try {
      const path = await attachment.getFilePathAsync();
      if (path) {
        const extension = path.match(/\.docx$/i)?.[0] || ".docx";
        const baseName = await Zotero.Attachments.getFileBaseNameFromItem(parent);
        const modernAPI = Number.parseInt(Zotero.version, 10) >= 8;
        const result = modernAPI
          ? await attachment.renameAttachmentFile(baseName + extension, { updateTitle: false, unique: true })
          : await attachment.renameAttachmentFile(baseName + extension, false, true);
        if (result === false || (typeof result === "number" && result < 0)) {
          throw new Error(`Zotero 重命名返回 ${result}`);
        }
      }
    } catch (error) {
      debug(`附件已整理，但重命名失败：${error}`);
    }
  }
}

export async function organizeDOCX(attachment, { automatic = false, onStatus = () => {} } = {}) {
  if (!attachment?.isAttachment() || !attachment.isFileAttachment()) {
    throw new Error("所选条目不是本地 DOCX 附件");
  }
  const filePath = await attachment.getFilePathAsync();
  if (!filePath || !/\.docx$/i.test(filePath)) {
    throw new Error("附件不是可用的 DOCX 文件，或文件尚未下载到本地");
  }

  onStatus("正在读取 DOCX…");
  const bytes = await IOUtils.read(filePath);
  const document = await parseDOCX(bytes);
  let translated = null;
  let source = "";
  let matchScore = null;
  const doiErrors = [];

  for (const doi of document.dois) {
    try {
      onStatus(`正在通过 DOI 检索：${doi}`);
      const candidate = await translateDOI(doi, attachment.libraryID);
      const candidateTitle = candidate.getField("title");
      if (document.title && candidateTitle && titleSimilarity(document.title, candidateTitle) < 0.35) {
        if (candidate.id) await candidate.eraseTx();
        doiErrors.push(`${doi} 的标题与正文不符`);
        continue;
      }
      translated = candidate;
      source = `DOI: ${doi}`;
      break;
    } catch (error) {
      doiErrors.push(`${doi}: ${error.message || error}`);
    }
  }

  if (!translated) {
    if (!document.title) {
      throw new Error("未能从文档属性或首页正文识别标题，请手动添加论文信息");
    }
    const configured = Number.parseFloat(pref("minimumTitleScore")) || 0.86;
    const minimumScore = automatic
      ? Math.max(0.92, Math.min(0.99, configured))
      : Math.max(0.7, Math.min(0.99, configured));
    onStatus("正在按标题查询 Crossref…");
    const match = await findDOIByTitle(document.title, minimumScore);
    if (!match) {
      const detail = doiErrors.length ? `；DOI 检索也未成功（${doiErrors[0]}）` : "";
      throw new Error(`Crossref 中没有足够可靠的标题匹配（阈值 ${minimumScore.toFixed(2)}）${detail}`);
    }
    onStatus(`标题匹配 ${(match.score * 100).toFixed(0)}%，正在获取完整信息…`);
    translated = await translateDOI(match.work.DOI, attachment.libraryID);
    source = `Crossref 标题匹配 ${(match.score * 100).toFixed(0)}%`;
    matchScore = match.score;
  }

  const parentItemID = attachment.parentItemID;
  const existingParent = parentItemID ? await Zotero.Items.getAsync(parentItemID) : null;
  let parent;
  let created = false;
  if (existingParent?.isRegularItem()) {
    onStatus("正在补全已有父条目…");
    parent = existingParent;
    await mergeIntoExistingParent(parent, translated);
  } else {
    parent = translated;
    created = true;
    if (!parent.id) {
      parent.libraryID = attachment.libraryID;
      await parent.saveTx();
    }
  }

  onStatus("正在整理附件…");
  await attachAndRename(attachment, parent, created, pref("renameFiles") !== false);
  return { parent, created, source, matchScore, extractedTitle: document.title };
}
