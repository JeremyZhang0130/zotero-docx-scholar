import test from "node:test";
import assert from "node:assert/strict";
import { createViewAttachmentWrapper } from "../src/index.js";

const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

function attachment(id, contentType = DOCX_TYPE) {
  return {
    id,
    attachmentContentType: contentType,
    isAttachment: () => true,
    isFileAttachment: () => true,
    isNote: () => false,
    getField: () => "",
  };
}

function setup({ openInternal } = {}) {
  const internal = [];
  const external = [];
  const errors = [];
  const items = new Map([
    [1, attachment(1)],
    [2, attachment(2, "application/pdf")],
    [3, attachment(3)],
  ]);
  const original = function (...args) {
    external.push({ args, context: this });
    return "external";
  };
  const wrapped = createViewAttachmentWrapper({
    original,
    getItem: async (id) => items.get(id),
    openInternal: openInternal || (async (id) => {
      internal.push(id);
      return `tab-${id}`;
    }),
    onError: (error) => errors.push(error),
  });
  return { wrapped, internal, external, errors };
}

test("数组形式的 DOCX 附件在 Zotero 内部打开", async () => {
  const { wrapped, internal, external } = setup();
  const pane = {};
  const result = await wrapped.call(pane, [1], {});

  assert.deepEqual(internal, [1]);
  assert.deepEqual(result, ["tab-1"]);
  assert.equal(external.length, 0);
});

test("单个非 DOCX 附件保留原始打开参数", async () => {
  const { wrapped, internal, external } = setup();
  const pane = {};
  const event = {};
  const extraData = { location: "page" };
  await wrapped.call(pane, 2, event, true, extraData);

  assert.deepEqual(internal, []);
  assert.equal(external.length, 1);
  assert.equal(external[0].context, pane);
  assert.deepEqual(external[0].args, [2, event, true, extraData]);
});

test("混合附件只将 DOCX 路由到内部阅读器", async () => {
  const { wrapped, internal, external } = setup();
  const event = {};
  await wrapped([1, 2, 3], event);

  assert.deepEqual(internal, [1, 3]);
  assert.equal(external.length, 1);
  assert.deepEqual(external[0].args[0], [2]);
  assert.equal(external[0].args[1], event);
});

test("Alt 双击保留系统应用打开方式", async () => {
  const { wrapped, internal, external } = setup();
  await wrapped([1], { altKey: true });

  assert.deepEqual(internal, []);
  assert.equal(external.length, 1);
  assert.deepEqual(external[0].args[0], [1]);
});

test("内部阅读失败不会回退到外部 Word", async () => {
  const failure = new Error("预览失败");
  const { wrapped, external, errors } = setup({
    openInternal: async () => {
      throw failure;
    },
  });
  await wrapped([1], {});

  assert.equal(external.length, 0);
  assert.deepEqual(errors, [failure]);
});
