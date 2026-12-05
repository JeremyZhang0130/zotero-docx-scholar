import { parseDOCX } from "./docx.js";

const ALLOWED_TAGS = new Set([
  "A", "P", "BR", "EM", "STRONG", "B", "I", "U", "S", "SUB", "SUP",
  "H1", "H2", "H3", "H4", "H5", "H6", "BLOCKQUOTE", "UL", "OL", "LI",
  "TABLE", "THEAD", "TBODY", "TFOOT", "TR", "TD", "TH", "IMG", "FIGURE",
  "FIGCAPTION", "HR", "CODE", "PRE", "SPAN", "DIV",
]);
const DROP_WITH_CONTENT = new Set(["SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED", "LINK", "META", "FORM"]);

function sanitize(document) {
  for (const element of [...document.body.querySelectorAll("*")]) {
    if (!element.isConnected) continue;
    if (DROP_WITH_CONTENT.has(element.tagName)) {
      element.remove();
      continue;
    }
    if (!ALLOWED_TAGS.has(element.tagName)) {
      element.replaceWith(...element.childNodes);
      continue;
    }
    for (const attribute of [...element.attributes]) {
      const keep = (element.tagName === "A" && attribute.name === "href")
        || (element.tagName === "IMG" && ["src", "alt", "title"].includes(attribute.name))
        || (["TD", "TH"].includes(element.tagName) && ["colspan", "rowspan"].includes(attribute.name));
      if (!keep) element.removeAttribute(attribute.name);
    }
    if (element.tagName === "A") {
      const href = element.getAttribute("href") || "";
      if (!/^https?:\/\//i.test(href)) {
        element.replaceWith(...element.childNodes);
      }
    }
    if (element.tagName === "IMG") {
      const src = element.getAttribute("src") || "";
      if (!/^data:image\/(?:png|jpe?g|gif);base64,/i.test(src)) element.remove();
    }
  }
}

function element(document, tag, className, text) {
  const node = document.createElementNS("http://www.w3.org/1999/xhtml", tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export class ReaderManager {
  constructor({ openExternal, organize }) {
    this.openExternal = openExternal;
    this.organize = organize;
    this.windows = new Map();
  }

  registerWindow(window) {
    if (this.windows.has(window)) return;
    const tabs = window.Zotero_Tabs;
    const state = { tabs: new Map(), opening: new Map(), hooks: [], closed: false };
    this.windows.set(window, state);
    if (!tabs?.tabHooks) return;

    const install = (action, handler) => {
      tabs.tabHooks[action] ||= {};
      const previous = tabs.tabHooks[action].docxscholar;
      tabs.tabHooks[action].docxscholar = handler;
      state.hooks.push({ action, previous, handler });
    };
    install("refocus", async (tab) => {
      tabs.getTabContent(tab.id)?.querySelector(".docx-scholar-root")?.focus();
    });
    install("getTitle", async (tab) => {
      const item = await Zotero.Items.getAsync(tab.data.itemID);
      return item?.parentItem?.getField("title") || item?.getField("title") || "DOCX";
    });
    install("restoreState", async (savedTab, index) => {
      const itemID = savedTab.data?.itemID;
      if (!itemID || !Zotero.Items.exists(itemID)) return { itemID: null };
      await this.open(itemID, window, {
        id: savedTab.id,
        index,
        select: savedTab.selected,
      });
      return { itemID };
    });
  }

  removeWindow(window) {
    const state = this.windows.get(window);
    if (!state) return;
    state.closed = true;
    const tabs = window.Zotero_Tabs;
    for (const tabID of [...state.tabs.values()]) {
      try {
        tabs.close(tabID);
      } catch (_) {
        tabs.getTabContent(tabID)?.replaceChildren();
      }
    }
    for (const { action, previous, handler } of state.hooks) {
      if (tabs.tabHooks[action]?.docxscholar !== handler) continue;
      if (previous) tabs.tabHooks[action].docxscholar = previous;
      else delete tabs.tabHooks[action].docxscholar;
    }
    this.windows.delete(window);
  }

  open(itemID, window, options = {}) {
    const state = this.windows.get(window);
    if (!state || state.closed) return Promise.reject(new Error("Zotero 窗口尚未初始化"));
    const existingID = state.tabs.get(itemID);
    if (existingID && window.Zotero_Tabs.getTabContent(existingID)) {
      window.Zotero_Tabs.select(existingID);
      return Promise.resolve(existingID);
    }
    if (state.opening.has(itemID)) return state.opening.get(itemID);

    const promise = this._open(itemID, window, state, options);
    state.opening.set(itemID, promise);
    const clear = () => {
      if (state.opening.get(itemID) === promise) state.opening.delete(itemID);
    };
    promise.then(clear, clear);
    return promise;
  }

  async _open(itemID, window, state, options) {
    const item = await Zotero.Items.getAsync(itemID);
    if (!item?.isAttachment()) throw new Error("找不到 DOCX 附件");
    if (this.windows.get(window) !== state || state.closed) {
      throw new Error("DOCX 阅读器已停用");
    }
    const existingID = state.tabs.get(itemID);
    if (existingID && window.Zotero_Tabs.getTabContent(existingID)) {
      window.Zotero_Tabs.select(existingID);
      return existingID;
    }

    const title = item.parentItem?.getField("title")
      || item.getField("title")
      || item.attachmentFilename
      || "DOCX";
    const { id, container } = window.Zotero_Tabs.add({
      id: options.id,
      type: "docxscholar",
      title,
      data: { itemID },
      index: options.index,
      select: options.select !== false,
      onClose: () => {
        if (state.tabs.get(itemID) === id) state.tabs.delete(itemID);
      },
    });
    state.tabs.set(itemID, id);
    this.render(container, item, window);
    return id;
  }

  render(container, item, window) {
    const document = window.document;
    const root = element(document, "div", "docx-scholar-root");
    root.tabIndex = 0;
    const toolbar = element(document, "div", "docx-scholar-toolbar");
    const title = element(document, "div", "docx-scholar-title", item.attachmentFilename || "DOCX");
    const spacer = element(document, "div", "docx-scholar-spacer");
    const status = element(document, "div", "docx-scholar-status", "正在读取 DOCX…");
    const viewer = element(document, "div", "docx-scholar-scroll");
    const article = element(document, "article", "docx-scholar-document");
    viewer.append(article);

    const button = (label, handler, className = "") => {
      const node = element(document, "button", `docx-scholar-button ${className}`.trim(), label);
      node.type = "button";
      node.addEventListener("click", handler);
      toolbar.append(node);
      return node;
    };
    toolbar.append(title, spacer);
    const retrieveButton = button("整理论文信息", async () => {
      retrieveButton.disabled = true;
      try {
        const result = await this.organize(item, (message) => { status.textContent = message; });
        status.textContent = `整理完成（${result.source}）`;
        title.textContent = result.parent.getField("title") || title.textContent;
      } catch (error) {
        status.textContent = `整理失败：${error.message || error}`;
      } finally {
        retrieveButton.disabled = false;
      }
    }, "primary");
    button("系统应用打开", async () => {
      try {
        await this.openExternal(item.id, window);
      } catch (error) {
        status.textContent = `无法调用系统应用：${error.message || error}`;
      }
    });
    button("A−", () => {
      const size = Number.parseFloat(window.getComputedStyle(article).fontSize) || 17;
      article.style.fontSize = `${Math.max(12, size - 1)}px`;
    });
    button("A＋", () => {
      const size = Number.parseFloat(window.getComputedStyle(article).fontSize) || 17;
      article.style.fontSize = `${Math.min(28, size + 1)}px`;
    });
    root.append(toolbar, status, viewer);
    container.replaceChildren(root);

    article.addEventListener("click", (event) => {
      const link = event.target.closest("a");
      if (!link) return;
      event.preventDefault();
      event.stopPropagation();
      const href = link.getAttribute("href");
      if (/^https?:\/\//i.test(href)) Zotero.launchURL(href);
    });

    (async () => {
      const path = await item.getFilePathAsync();
      if (!path) throw new Error("文件尚未下载到本地");
      const bytes = await IOUtils.read(path);
      const parsed = await parseDOCX(bytes);
      if (!container.isConnected) return;
      const parsedDocument = new window.DOMParser().parseFromString(parsed.html, "text/html");
      sanitize(parsedDocument);
      article.replaceChildren(...parsedDocument.body.childNodes);
      const details = [];
      if (parsed.title) details.push(`检测标题：${parsed.title}`);
      if (parsed.dois.length) details.push(`DOI：${parsed.dois[0]}`);
      details.push(`${parsed.text.replace(/\s/g, "").length.toLocaleString()} 字符`);
      status.textContent = details.join(" · ");
      status.title = parsed.messages.map((message) => message.message).filter(Boolean).join("\n");
    })().catch((error) => {
      if (!container.isConnected) return;
      status.textContent = `无法预览：${error.message || error}`;
      article.textContent = "可使用工具栏中的“系统应用打开”查看原文件。";
    });
  }
}
