import { organizeDOCX } from "./metadata.js";
import { ReaderManager } from "./reader.js";

const PREF = "extensions.zotero.docxscholar.autoRetrieve";
const state = {
  windows: new Map(),
  queue: [],
  pending: new Map(),
  active: 0,
  notifierID: null,
  timers: new Set(),
  shuttingDown: false,
};

function debug(message) {
  Zotero.debug(`DOCX Scholar: ${message}`);
}

function mainWindow() {
  return Services.wm.getMostRecentWindow("navigator:browser");
}

function isDOCX(item) {
  if (!item?.isAttachment() || item.isNote?.() || !item.isFileAttachment()) return false;
  const contentType = item.attachmentContentType;
  if (contentType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") return true;
  return /\.docx$/i.test(item.attachmentFilename || item.getField("title") || "");
}

function selectedDOCX(window) {
  const result = new Map();
  for (const selected of window.ZoteroPane.getSelectedItems()) {
    if (isDOCX(selected)) {
      result.set(selected.id, selected);
    } else if (selected.isRegularItem()) {
      for (const item of Zotero.Items.get(selected.getAttachments())) {
        if (isDOCX(item)) result.set(item.id, item);
      }
    }
  }
  return [...result.values()];
}

function notify(window, message, error = false) {
  if (state.shuttingDown) return;
  debug(`${error ? "ERROR: " : ""}${message}`);
  try {
    const progress = new Zotero.ProgressWindow({ closeOnClick: true });
    progress.changeHeadline(error ? "DOCX Scholar：操作失败" : "DOCX Scholar");
    progress.show();
    progress.addLines(message);
    progress.startCloseTimer(error ? 7000 : 4500);
  } catch (_) {
    if (window && error) Services.prompt.alert(window, "DOCX Scholar", message);
  }
}

function pump() {
  while (!state.shuttingDown && state.active < 2 && state.queue.length) {
    const task = state.queue.shift();
    state.active++;
    (async () => {
      try {
        const result = await organizeDOCX(task.item, task.options);
        task.resolve(result);
      } catch (error) {
        task.reject(error);
      } finally {
        state.active--;
        pump();
      }
    })();
  }
}

function enqueue(item, options = {}) {
  if (state.shuttingDown) return Promise.reject(new Error("插件已停用"));
  if (state.pending.has(item.id)) return state.pending.get(item.id);
  const promise = new Promise((resolve, reject) => {
    state.queue.push({ item, options, resolve, reject });
  });
  state.pending.set(item.id, promise);
  promise.then(
    () => state.pending.delete(item.id),
    () => state.pending.delete(item.id),
  );
  pump();
  return promise;
}

export function createViewAttachmentWrapper({ original, getItem, openInternal, onError }) {
  return function (itemIDs, event) {
    const args = arguments;
    if (event?.altKey) return original.apply(this, args);

    return (async () => {
      const ids = Array.isArray(itemIDs) ? itemIDs : [itemIDs];
      const externalIDs = [];
      const tasks = [];
      for (const itemID of ids) {
        const item = await getItem(itemID);
        if (isDOCX(item)) {
          tasks.push(openInternal(itemID).catch(onError));
        } else {
          externalIDs.push(itemID);
        }
      }
      if (externalIDs.length) {
        const externalArgs = [...args];
        externalArgs[0] = Array.isArray(itemIDs) ? externalIDs : externalIDs[0];
        tasks.push(original.apply(this, externalArgs));
      }
      return Promise.all(tasks);
    })();
  };
}

async function openExternal(itemID, window) {
  const data = state.windows.get(window);
  if (data?.originalViewAttachment) {
    return data.originalViewAttachment.call(window.ZoteroPane, itemID, null);
  }
  const item = await Zotero.Items.getAsync(itemID);
  const path = await item.getFilePathAsync();
  if (!path) throw new Error("文件尚未下载到本地");
  return Zotero.launchURL(Zotero.File.pathToFileURI(path));
}

async function organizeSelected(window) {
  const items = selectedDOCX(window);
  if (!items.length) return;
  notify(window, `已加入 ${items.length} 个 DOCX 的整理论文信息任务`);
  const results = await Promise.allSettled(items.map((item) => enqueue(item)));
  const succeeded = results.filter((result) => result.status === "fulfilled");
  const failed = results.filter((result) => result.status === "rejected");
  const details = failed.slice(0, 2).map((result) => result.reason?.message || result.reason).join("；");
  notify(
    window,
    `整理完成：成功 ${succeeded.length} 个，失败 ${failed.length} 个${details ? `。${details}` : ""}`,
    failed.length > 0,
  );
}

function addToWindow(window) {
  if (!window?.ZoteroPane || state.windows.has(window)) return;
  const document = window.document;
  const data = { removeListeners: [], originalViewAttachment: null, wrappedViewAttachment: null };
  state.windows.set(window, data);
  state.reader.registerWindow(window);

  const style = document.createElementNS("http://www.w3.org/1999/xhtml", "link");
  style.rel = "stylesheet";
  style.href = `${state.rootURI}content/style.css`;
  style.dataset.docxScholar = "style";
  document.documentElement.append(style);

  const popup = document.getElementById("zotero-itemmenu");
  if (popup) {
    const separator = document.createXULElement("menuseparator");
    separator.setAttribute("data-docx-scholar", "menu");
    const open = document.createXULElement("menuitem");
    open.setAttribute("data-docx-scholar", "menu");
    open.setAttribute("label", "在 DOCX Scholar 中打开");
    const retrieve = document.createXULElement("menuitem");
    retrieve.setAttribute("data-docx-scholar", "menu");
    retrieve.setAttribute("label", "整理 DOCX 论文信息");
    const external = document.createXULElement("menuitem");
    external.setAttribute("data-docx-scholar", "menu");
    external.setAttribute("label", "用系统应用打开 DOCX");
    popup.append(separator, open, retrieve, external);

    const onShowing = () => {
      const count = selectedDOCX(window).length;
      for (const node of [separator, open, retrieve]) node.hidden = count === 0;
      external.hidden = count !== 1;
    };
    const onOpen = () => {
      for (const item of selectedDOCX(window)) {
        state.reader.open(item.id, window).catch((error) => notify(window, error.message, true));
      }
    };
    const onExternal = () => {
      const item = selectedDOCX(window)[0];
      if (item) openExternal(item.id, window).catch((error) => notify(window, error.message, true));
    };
    popup.addEventListener("popupshowing", onShowing);
    open.addEventListener("command", onOpen);
    retrieve.addEventListener("command", () => organizeSelected(window));
    external.addEventListener("command", onExternal);
    data.removeListeners.push(() => {
      popup.removeEventListener("popupshowing", onShowing);
      open.removeEventListener("command", onOpen);
      external.removeEventListener("command", onExternal);
    });
  }

  if (typeof window.ZoteroPane.viewAttachment === "function") {
    const original = window.ZoteroPane.viewAttachment;
    const wrapped = createViewAttachmentWrapper({
      original,
      getItem: (itemID) => Zotero.Items.getAsync(itemID),
      openInternal: (itemID) => state.reader.open(itemID, window),
      onError: (error) => notify(window, error.message || String(error), true),
    });
    data.originalViewAttachment = original;
    data.wrappedViewAttachment = wrapped;
    window.ZoteroPane.viewAttachment = wrapped;
  } else {
    debug("未找到 ZoteroPane.viewAttachment，无法安装 DOCX 内部打开拦截器");
  }
}

function removeFromWindow(window) {
  const data = state.windows.get(window);
  if (!data) return;
  if (data.wrappedViewAttachment && window.ZoteroPane.viewAttachment === data.wrappedViewAttachment) {
    window.ZoteroPane.viewAttachment = data.originalViewAttachment;
  }
  for (const remove of data.removeListeners) remove();
  for (const node of window.document.querySelectorAll("[data-docx-scholar]")) node.remove();
  state.reader.removeWindow(window);
  state.windows.delete(window);
}

export function init({ id, version, rootURI }) {
  state.id = id;
  state.version = version;
  state.rootURI = rootURI;
  state.shuttingDown = false;
  state.reader = new ReaderManager({
    openExternal,
    organize: (item, onStatus) => enqueue(item, { onStatus }),
  });
}

export function addToAllWindows() {
  const enumerator = Services.wm.getEnumerator("navigator:browser");
  while (enumerator.hasMoreElements()) addToWindow(enumerator.getNext());
}

export { addToWindow, removeFromWindow };

export async function startup() {
  if (state.notifierID) return;
  state.notifierID = Zotero.Notifier.registerObserver({
    observe: (event, type, ids) => {
      if (event !== "add" || type !== "item" || Zotero.Prefs.get(PREF) === false) return;
      const timer = setTimeout(async () => {
        state.timers.delete(timer);
        if (state.shuttingDown) return;
        try {
          const items = await Zotero.Items.getAsync(ids);
          if (state.shuttingDown) return;
          for (const item of items) {
            if (!isDOCX(item) || item.parentItemID) continue;
            enqueue(item, { automatic: true })
              .then((result) => notify(mainWindow(), `已整理《${result.parent.getField("title")}》（${result.source}）`))
              .catch((error) => notify(mainWindow(), `${item.attachmentFilename || "DOCX"}：${error.message || error}`, true));
          }
        } catch (error) {
          notify(mainWindow(), `读取新附件失败：${error.message || error}`, true);
        }
      }, 1500);
      state.timers.add(timer);
    },
  }, ["item"], state.id);
}

export async function shutdown() {
  if (state.shuttingDown) return;
  state.shuttingDown = true;
  if (state.notifierID) {
    Zotero.Notifier.unregisterObserver(state.notifierID);
    state.notifierID = null;
  }
  for (const timer of state.timers) clearTimeout(timer);
  state.timers.clear();
  const unfinished = [...new Set(state.pending.values())];
  for (const task of state.queue.splice(0)) {
    task.reject(new Error("插件已停用"));
  }
  for (const window of [...state.windows.keys()]) removeFromWindow(window);
  await Promise.allSettled(unfinished);
}
