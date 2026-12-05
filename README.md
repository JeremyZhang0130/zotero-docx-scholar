# DOCX Scholar

适用于 Zotero 7–10 的 DOCX 阅读与论文信息整理插件原型（已适配本机 Zotero 10.0.10）。

## 功能

- 双击 DOCX 后在 Zotero 自定义标签页中阅读；保留常用标题、表格、公式文本和内嵌图片。
- 右键选择“整理 DOCX 论文信息”，或自动处理新加入的独立 DOCX。
- 从 `docProps/core.xml` 和正文提取标题，从参考文献之前的正文提取 DOI。
- 优先通过 Zotero 自带 DOI 翻译器获取完整题录；无 DOI 时查询 Crossref，并校验标题相似度。
- 为独立附件创建父条目；已有父条目时只填充空字段，不覆盖已有内容。
- 保留合集归属，并通过 Zotero 附件 API 按父条目元数据重命名 DOCX。
- 支持“系统应用打开”；双击时按住 Alt 也可绕过内置预览。

## 构建与安装

需要 Node.js 18 或更高版本。

```powershell
npm install
npm run package
```

生成的安装包位于 `dist/zotero-docx-scholar-0.1.3.xpi`。在 Zotero 中打开“工具 → 插件”，从齿轮菜单选择“Install Plugin From File”，选择该 XPI 后重启。

这是本地开发版本，不提供在线更新。清单中的 `.invalid` 更新地址是专门保留的不可解析域名，用于满足 Zotero 的本地插件清单要求，不会下载或安装其他插件；发布公开版本时应替换为真实的 HTTPS 更新清单地址。

开发验证：

```powershell
npm test
npm run build
```

## 使用说明

1. 将 `.docx` 文件拖入 Zotero，或作为已有论文条目的附件加入。
2. 独立 DOCX 默认会在加入后自动检索；也可右键手动整理。自动模式只处理独立附件，标题检索阈值为至少 0.92，减少误匹配。
3. 双击附件打开内置标签页；工具栏可手动整理、调整字号或调用系统应用。
4. 在 Zotero 设置的 DOCX Scholar 面板中可关闭自动检索、文件重命名，并设置 Crossref 联系邮箱。

## 边界

这是阅读与题录整理原型，不是 Word 排版引擎。复杂排版、文本框、批注、修订、分页和数学公式可能与 Microsoft Word 不完全一致；暂不支持 PDF 式高亮批注。预览不会修改原 DOCX。标题匹配依赖文档正文和 Crossref 数据，中文论文、无 DOI 论文或未被 Crossref 收录的论文可能需要手动整理。网络请求会访问 Crossref 和 DOI 翻译器所需的数据源。
