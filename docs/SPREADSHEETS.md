# 电子表格：高级编辑器、完整备份与编程接口

文枢 1.15 使用 **Univer OSS 1.3.1** 作为高级电子表格编辑器。中文界面、脚本、样式和所需插件随发行包离线提供。表格仍保存在文枢原有页面块或资料的 `workbook` 字段中；普通页面预览、资料引用、专用表格页面和 HTTP 自动化接口共用同一内容源。

## 编辑与保存

打开表格的“编辑工作簿”操作，或进入专用电子表格页面，即可使用完整工作簿界面。上方文枢工具栏负责保存、关闭、文件导入及导出，下方 Univer 工具栏负责单元格和工作表编辑。

| 已接入能力 | 实现 |
| --- | --- |
| 单元格与区域选择、多格复制粘贴、填充、键盘导航 | Univer Sheets Core |
| 公式编辑栏、跨表公式、计算、撤销和重做 | Sheets Core 与开源公式引擎 |
| 字体、字号、颜色、边框、对齐、换行、数字格式、合并 | Sheets Core |
| 行列插入、删除、尺寸调整、隐藏，冻结，工作表创建、重命名、移动、删除 | Sheets Core |
| 查找与替换 | Sheets Find Replace 开源预设 |
| 排序和筛选 | Sheets Sort、Sheets Filter 开源预设 |
| 数据验证和条件格式 | Sheets Data Validation、Sheets Conditional Formatting 开源预设 |
| 完整工作簿备份、Excel/CSV 兼容导出、导入原文件下载 | 文枢文件适配层与已有 SheetJS |

库的所有功能仍受文枢工作簿容量限制：最多 **20 张表、每表 5000 行 × 100 列、50000 个有数据或格式的单元格，工作簿总 JSON 大小 1.5 MiB**。总大小包括规范单元格、原生快照和可选的导入原文件。项目原有 8 MiB 限制保持不变。界面拦截超过行列和表数限制的插入；保存、导入和 API 写入还会执行完整模型校验。超过限制时会保留当前草稿并给出错误，不会截断后保存。

本次没有接入 Pro/商业插件，也没有加入图表、透视表、图片编辑、VBA/宏执行、外部连接或第三方实时协作服务。项目原有多人保存与冲突检查继续生效；它不等于电子表格引擎的实时单元格协同编辑。

### 单元格提交、计算与关闭

“保存到页面”、导出和公共读取 API 会先结束正在输入的单元格，然后等待 Univer 最新公式计算结果已经应用，最后取得快照。等待计算超时或提交失败时，操作会明确失败，草稿保留。操作期间工作簿暂时锁定，避免取快照时继续输入。

`Ctrl/Cmd+S` 保存到原文枢页面。表格在同源独立 iframe 内运行，复制、粘贴、撤销、查找和右键菜单由表格处理。Univer 的菜单和颜色弹层位于 iframe 自己的文档中，不会被外层原生 `<dialog>` 的 inert 区域挡住。外层与 iframe 直接传递同源实例能力，校验框架来源和实例代次；不设置可接收任意命令的 `postMessage` 通道。

关闭会先取得最后一份快照；仍在保存、导入或等待服务器确认时不能关闭。普通未保存草稿只提示一次放弃确认。若快照因超限等错误无法生成，关闭会明确询问是否放弃无法保存的内容，取消后可继续修正。浏览器离开提示保留。

只读状态关闭全部编辑与保存能力，但仍允许查看和导出。编辑期间权限撤销或项目、工作空间、页面来源改变时，草稿保留，原文枢事务会阻止写入。迟到的服务器确认只确认它所提交的版本，不会清掉随后输入的新草稿。

## 数据模型与无损往返

旧工作簿仍使用规范模型：`version: 1`、`activeSheet`、`sheets[].cells`、合并和行列尺寸。高级编辑器保存时增加以下扩展：

```json
{
  "native": {
    "engine": "univer",
    "formatVersion": 1,
    "version": "1.3.1",
    "snapshot": { "id": "...", "sheetOrder": [], "sheets": {}, "styles": {}, "resources": [] }
  }
}
```

`native.snapshot` 是完整的 Univer 工作簿快照，保留公式、共享公式、富文本、字体与边框等样式、工作表属性、冻结、隐藏和已接入插件数据。`sheets[].cells` 是同一快照的阅读/API 投影；两者必须通过规范化校验并保持一致，不能分别随意修改。版本不兼容、引用缺失、损坏富文本或不安全元数据会作为受控校验错误拒绝。

适配层位于：

- `public/core/spreadsheet-adapter.js`：`workbookToNative()` 与 `nativeToWorkbook()`。
- `public/core/spreadsheet-native.js`：原生模型校验、规范投影、资源分流和旧单元格操作同步。
- `public/spreadsheet-session.js`：输入提交与计算屏障、草稿版本、权限、保存和关闭保护。
- `public/spreadsheet-frame.js`：固定版本 Univer Facade 与会话适配。

加载插件前会对已支持 `resources[].data` 的非空 JSON 内容进行安全结构检查；空字符串是 Univer 的合法空插件状态。未接入插件的资源作为不透明字符串保存，不交给库反序列化执行，保存时原样放回。对象原型键、异常嵌套、非法数字、单元格越界及超大快照均被拒绝。

旧 `editWorkbook` 操作接口对值和基础格式的安全编辑会同时更新原生快照，保留无关元数据。原生工作簿的行列和工作表结构操作要求使用高级编辑器或下述 Facade 回调，因为只改规范数组无法可靠移动筛选、条件格式和验证范围。旧 API 改变值或公式时会清除原生计算缓存，防止阅读预览显示旧结果；普通页面预览会自动进行只读重算；在高级编辑器打开并保存后，计算结果写入正式工作簿快照。

### 公式预览边界

高级编辑器采用 Univer 的公式引擎。保存后的 `cachedValue` 来自完成计算的原生快照，阅读预览使用该最近保存的结果。普通预览和服务端不会加载整个 Univer UI，也不会执行 VBA、脚本或网络函数。有效原生缓存正常显示，不标为“未重算”。缺少原生缓存或旧轻量解析器不支持的公式，会交给离线 Univer 公式 Worker 只读重算；结果仅用于显示和交换文件导出，不自动保存工程。等待、失败、循环引用和实际公式错误分别呈现，无法求值时仍需在工作簿中检查公式。

## 导入、导出与恢复

| 格式 | 行为和边界 |
| --- | --- |
| 完整工作簿备份 `.wenshu-sheet.json` | 完整保存规范模型、原生快照、插件资源以及可选导入原文件，适合高级功能无损恢复 |
| Excel `.xlsx` | 保持既有 SheetJS 兼容导出：值、公式、多工作表、基本格式、合并、行列尺寸；高级原生特性可能不能映射，导出会给出兼容性提示 |
| CSV | 只导出活动工作表的显示值；不含公式、样式、其他工作表及插件特性，提供明确提示并防止文本公式注入 |
| 下载导入原文件 | 下载最初导入的原始字节；**不包含此后在文枢中的修改** |

完整备份的文件信封为：

```json
{
  "format": "wenshu-workbook",
  "version": 1,
  "workbook": { "version": 1, "activeSheet": "sheet1", "sheets": [], "native": {} }
}
```

示例中的 `workbook` 为结构示意；实际文件必须含合法工作表。可从编辑器的“导入工作簿”或资料导入入口恢复同一种完整备份。文枢项目 ZIP 导出和恢复也保留完整工作簿字段。

外部 XLSX、XLS、ET、ODS、CSV、TSV/TXT 文件仍由已有 SheetJS 导入。映射层导入单元格、公式及缓存、多表、基本格式、合并和尺寸；不能映射的特性会列出提示。若规范工作簿连同原文件能够装入同一 1.5 MiB 预算，则增加 `sourceFile: {name, encoding: "base64", data}`，保留原始文件，以便日后下载未映射的内容。若放不下，导入明确提示未保留原文件；用户应自行保留该源文件。完整 JSON 备份不会把自身再次作为原文件嵌套。

高级编辑器与文件兼容转换不是同一能力：已在 Univer 中创建的高级特性可通过完整 JSON 和项目备份往返；不能据此推断 SheetJS 会无损转换任意 Excel 文件的所有特性。

## 浏览器公共 API

打开工作簿后，公共接口位于 **`window.WenShuSpreadsheets`**。它与已有、冻结的 `window.WenShu` 自动化桥并存，不修改或覆盖原接口。API 操作当前打开的草稿；只有 `save()` 会请求文枢原来的页面/资料事务。

```js
const sheets = window.WenShuSpreadsheets;
const editors = sheets.list(); // [{ id, dirty, busy }]
const editorId = sheets.getActive();

// 提交当前单元格并等待计算，取得完整规范工作簿与 native 快照。
const workbook = await sheets.getWorkbook(editorId);
const sheetId = workbook.activeSheet;

const values = await sheets.readRange(sheetId, 'A1:C3', { editorId });
const rawCells = await sheets.readRange(sheetId, 'A1:C3', { editorId, raw: true });

// 数组形状须与范围一致；可写文本、有限数值、布尔值、null 和 =公式。
await sheets.writeRange(sheetId, 'A1:C3', [
  ['名称', '数量', '金额'],
  ['纸张', 2, 10],
  ['合计', '=SUM(B2:B2)', '=SUM(C2:C2)'],
], { editorId });

await sheets.save(editorId); // 使用原保存目标、权限和乐观并发检查

// 默认返回导出结果，不自动下载。result.bytes 是文件字节。
const result = await sheets.export({ editorId, format: 'json' });
await sheets.export({ editorId, format: 'json', download: true });
```

返回值都是独立副本；修改 `getWorkbook()` 或 `readRange()` 的结果不会改变编辑器。调用时未指定 `editorId` 就使用活动编辑器。所有读取、写入、保存和导出均为异步操作；必须 `await`，不要并发提交对同一编辑器的更改。没有打开工作簿、范围越界、只读、正忙或保存失败均会给出异常。

### 使用完整 Univer Facade

需要格式、行列、工作表或已加载插件功能时，可通过受会话保护的回调取得当前 **FWorkbook Facade**：

```js
await sheets.editWorkbook(async workbook => {
  const sheet = workbook.getActiveSheet();
  sheet.getRange('A1:C1').setFontWeight('bold');
  sheet.getRange('A1:C1').setBackgroundColor('#E8F0FE');
  sheet.getRange('A2:C3').sort({ column: 1, ascending: false });
  if (!sheet.getFilter()) sheet.getRange('A1:C3').createFilter();

  const summary = workbook.create('汇总', 60, 20);
  summary.getRange('A1:B1').setValues([['说明', '结果']]);
}, { editorId });
await sheets.save(editorId);
```

`editWorkbook(callback, {editorId})` 在调用前后提交输入、等待计算并校验完整快照。 v1.15 的回调还可接受第二个参数 `(facade, currentSnapshot)`：这是同一串行操作中、写入前刚捕获的完整工作簿副本（含扩展配置），可在回调内检查记录或字段的预期值；修改该副本不会直接改动引擎。只读或忙碌时拒绝执行；权限改变后保存仍会失败。回调使用固定版本 1.3.1 的 Facade，库完整 API 见 [官方 Facade 文档](https://docs.univer.ai/reference/facade)。回调内请等待自己启动的异步工作，不要把 Facade 保存到外部供回调结束后继续修改；不要在回调内部再次调用同一会话的 `save/readRange/writeRange/editWorkbook`，应在回调完成后调用。回调不是回滚事务：中途抛错可能已改变部分草稿，错误会保留草稿供用户检查；保存才进入文枢事务。

这个接口供当前页面内可信的自动化代码调用，不是跨站脚本执行入口，不接受脚本字符串。HTTP/原自动化接口的完整工作簿更新仍提交规范 `workbook` 对象，而非以上 JSON 文件信封。

## 离线构建和验证

运行 `npm run vendor` 会生成 `public/vendor/univer/univer.js`、`univer.css`、许可文件和 `MANIFEST.json`。构建入口 `scripts/univer-entry.js` 固定六个开源预设及中文资源；`scripts/vendor-univer.mjs` 固定版本、输出位置和许可信息。运行时不依赖 CDN。原版预览无需加载这套大型编辑器资源。

相关回归包括原生快照往返、共享公式引用展开、继承样式、资源 JSON 安全校验、真实 Univer Facade 的范围与公式计算、会话提交/计算屏障、权限撤销、迟到 ACK、异步关闭、文件备份恢复以及实际 HTTP/ZIP/重启的数据往返。浏览器视觉与菜单交互验证应单独记录，不能以 Node 模型测试代替。

上游：[Univer 开源仓库及 Apache-2.0 许可证](https://github.com/dream-num/univer)、[官方安装说明](https://docs.univer.ai/guides/sheets/getting-started/installation)。本项目的具体能力以已固定的依赖、预设及本文列出的接入范围为准。


## v1.15 视图与智能表格

v1.15/v1.16 的工作簿扩展保留兼容读取。v1.17 工具栏使用“图表与指标”管理区域表格、指标和十类图表，智能表格使用独立资料与编辑页，由“转换为智能表格”复制数据生成。旧扩展及新独立资料均由完整 JSON/工程 ZIP 保存，XLSX/CSV 不保存自定义视图。见 [表格视图](SPREADSHEET_VIEWS.md)、[独立智能表格](SMART_TABLES.md) 和 [旧原生绑定](SMART_TABLES_LEGACY.md)。
