var DocxScholar;

function log(message) {
  Zotero.debug(`DOCX Scholar: ${message}`);
}

async function startup({ id, version, rootURI }) {
  try {
    Zotero.PreferencePanes.register({
      pluginID: id,
      src: rootURI + "preferences.xhtml",
    });
    Services.scriptloader.loadSubScript(rootURI + "content/plugin.js");
    DocxScholar.init({ id, version, rootURI });
    DocxScholar.addToAllWindows();
    await DocxScholar.startup();
    log(`Started ${version}`);
  } catch (error) {
    Zotero.logError(error);
    if (DocxScholar) await DocxScholar.shutdown();
    DocxScholar = undefined;
    throw error;
  }
}

function onMainWindowLoad({ window }) {
  DocxScholar.addToWindow(window);
}

function onMainWindowUnload({ window }) {
  DocxScholar.removeFromWindow(window);
}

async function shutdown() {
  if (DocxScholar) {
    await DocxScholar.shutdown();
    DocxScholar = undefined;
  }
}

function install() {}

function uninstall() {}
