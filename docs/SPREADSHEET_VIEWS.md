# 表格视图的数据与接口

v1.17 的普通工作簿左侧只显示图表、指标和区域预览。智能表格改为独立资料及专用页面，通过“转换为智能表格”预览后复制来源数据；不再与普通工作簿共用编辑页。旧智能配置和显式嵌入仍保留兼容读取。详见 [独立智能表格](SMART_TABLES.md)。

## 数据模型

视图是一份纯 JSON 配置，不接受脚本、ECharts 回调函数或任意 HTML。普通页面仍使用 `type: "spreadsheet"` 内容块，增加可选 `viewId`；省略或空字符串显示完整工作簿。共享资料的 `resourceId` 保持原语义。

```json
{
  "version": 1,
  "views": [
    {
      "id": "monthly_revenue",
      "title": "月度收入与利润",
      "type": "bar",
      "source": { "sheetId": "sheet1", "range": "A1:C13" },
      "options": { "header": true, "categoryColumn": 0, "seriesColumns": [1, 2], "legend": true, "color": "#287B69", "maxRows": 1000 }
    }
  ],
  "smartTables": [],
  "floating": [
    { "id": "float_revenue", "sheetId": "sheet1", "viewId": "monthly_revenue", "x": 40, "y": 40, "width": 520, "height": 330 }
  ]
}
```

以上对象位于 `workbook.extensions`。坐标采用工作表 100% 缩放下、单元格区域起点为原点的像素。引用外部资料时给悬浮项增加 `resourceId`；`sheetId` 仍为承载悬浮组件的当前工作簿工作表，`viewId` 属于外部资料。

| 字段 | 约定 |
| --- | --- |
| `type` | `table`, `metric`, `bar`, `horizontalBar`, `stackedBar`, `line`, `area`, `pie`, `donut`, `scatter`, `radar`, `heatmap`, `grid`, `kanban`, `calendar`, `gantt` |
| `source.range` | 有界 A1 范围，例如 `A1:D20`；支持 `$` 绝对地址输入并规范化 |
| `categoryColumn`, `valueColumn`, `seriesColumns` | **API 使用区域内从 0 开始的列号**；界面显示从 1 开始 |
| `header` | 默认 true；区域第一行作为列名 |
| `aggregate` | `sum`, `average`, `count`, `min`, `max`, `first`, `last` |
| `maxRows` | 1–5000，默认 1000；真实截断会显示提示 |
| `precision`, `unit` | 指标卡数值小数位上限和单位 |
| `color` | 六位十六进制主色；其他配色由内置图表主题补充 |
| `smartTableId` | 智能表格定义 ID |
| 智能映射字段 | `titleFieldId`, `groupFieldId`, `dateFieldId`, `startFieldId`, `endFieldId` |

单工作簿最多 80 个视图、80 个悬浮实例、24 个智能表格；图表最多 24 个数值系列。悬浮宽度为 180–2400，高度为 120–1600。工作簿仍遵守 1.5 MiB、20 张表、每表 5000 行/100 列、总非空单元格 50000 的原限制。视图只引用区域，不额外复制记录。

Univer 原生快照仍为高级单元格数据的权威来源。修改 extensions 不改写 native snapshot；原生结构变化造成引用失效时保留配置并显示来源不可用。智能表格绑定原生表格时，原生表格 ID 和稳定列 ID 用于跟随范围变化，详见 [旧版智能区域兼容文档](SMART_TABLES_LEGACY.md)。

## 浏览器公开接口

先打开一个电子表格编辑器，使用已有 `window.WenShuSpreadsheets`。以下操作沿用当前实例、编辑权限、计算完成和保存确认流程：

```js
const api = window.WenShuSpreadsheets;
const workbook = await api.getWorkbook();
const extensions = structuredClone(workbook.extensions ?? {
  version: 1, views: [], smartTables: [], floating: []
});

extensions.views.push({
  id: 'income_trend',
  title: '收入趋势',
  type: 'line',
  source: { sheetId: workbook.activeSheet, range: 'A1:C13' },
  options: { header: true, categoryColumn: 0, seriesColumns: [1, 2] }
});

await api.updateExtensions(extensions, { expected: workbook.extensions ?? null });
await api.save();
```

`updateExtensions` 只更新扩展，返回完整工作簿草稿。`expected` 可比较原配置，避免异步操作覆盖新修改；省略时仍检查编辑权限和实例存活。它不会自动提交到页面或服务器，需调用 `save()`。实例关闭、只读、忙碌、计算失败或内容不合法时抛出明确错误。`openViews({editorId?})` 打开视图管理窗口，`list()` 可列出现有编辑器。

现有 `readRange`、`writeRange`、`editWorkbook`、`export` 继续可用。值和公式改动使用这些 API 或原生 Facade，避免手工改动规范单元格后遗忘同步 native。完整 API 见 [SPREADSHEETS.md](SPREADSHEETS.md)。

## 服务端自动化操作

HTTP 自动化仍走现有动作接口与 `expectedRevision`。`resource.update` 可以提交带有 extensions 的完整工作簿，`block.update` 的 patch 接受 `viewId`。归档删除新增 `page.purge` 和 `trash.empty`。服务发现、OpenAPI 和离线 action catalog 已包含相应字段及动作，调用格式见 [AUTOMATION_API.md](AUTOMATION_API.md)。

复制/引用一个普通页面组件仅复制布局与 `viewId`，不会删除或重建共享工作簿。整个工程导入时，悬浮项的外部 `resourceId` 跟随资料映射；工作簿内部的视图 ID 不变。

## 只读计算与导出

`spreadsheet-formula-preview` 在隔离 Worker 中使用同版本 Univer 核心公式引擎。预览结果存于 WeakMap，不附加到工程 JSON，不影响修订号；关闭视图会取消所属等待。有效原生缓存直接显示，真实错误不伪装为结果。

所有图表选项由固定的构建函数根据数据生成。工具提示使用 ECharts richText 模式，标题、字段和记录在 HTML 视图中转义。图表资源本地提供，运行时无需 CDN 或商业许可服务。

完整工作簿备份和工程 ZIP 保留 extensions。XLSX/CSV 交换不包含自定义视图、智能字段类型及悬浮布局；原始导入文件下载仍只包含导入当时的内容。

## 实现入口

- `public/core/spreadsheet-views.js`：视图/悬浮配置、容量和 JSON schema。
- `public/core/spreadsheet-view-data.js`：区域读数、公式显示值和指标汇总。
- `public/core/spreadsheet-chart-options.js`：数据到 ECharts 选项。
- `public/spreadsheet-views-editor.js`：普通图表/指标配置、来源选择；智能表格转换由 `public/smart-document-convert.js` 处理。
- `public/spreadsheet-floating.js`：悬浮渲染、坐标、拖动、缩放和取消处理。
- `public/spreadsheet-session.js`：扩展更新、草稿状态、权限和保存事务。

上游参考：<https://univer.ai/demo/web-app>、<https://docs.univer.ai/>、<https://echarts.apache.org/en/download.html>。Univer 1.3.1 与 ECharts 6.0.0 的开源代码及许可随包保留；商业 Univer Bases 未纳入发行包。

使用 `WenShuSpreadsheets.selectView(viewId, {editorId})` 可切换当前编辑窗口的视图，空字符串返回普通工作簿；返回 `false` 表示当前草稿或状态阻止切换，错误原因显示在编辑窗口。切换本身不写入工程。
