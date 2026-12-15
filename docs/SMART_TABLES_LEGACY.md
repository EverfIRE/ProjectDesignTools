# 智能表格与开放 API

文枢的智能表格由同一份工作簿中的单元格、字段定义和视图配置组成。记录值仍在原工作表；表格、看板、日历、甘特图读取同一来源区域。字段或视图设置进入工作簿草稿，返回工作簿后执行保存。

## 使用范围

在高级工作簿中先选择包含标题行的数据区域，再点击左栏“创建智能表格”（也可从“视图与智能表格”进入）。创建流程同时启用 Univer 原生表格的表头筛选和表格样式，然后为该区域建立四个视图。已有的相同原生表格可以直接绑定。左栏列出各个已保存视图，右侧直接显示记录编辑器；无需浮放在单元格上。

| 功能 | 当前行为 |
| --- | --- |
| 原生表格 | 使用 Univer 开源 Table 插件；通过其 Facade 管理名称、区域、筛选、主题、计算列等原生能力 |
| 字段 | 文本、数字、日期、勾选、单选状态；可设置必填和状态选项 |
| 表格视图 | 查看、搜索、按字段排序、直接编辑字段；每页 100 条记录 |
| 看板 | 按字段分组；显示已配置的空状态列和原数据中的未知状态；可拖动卡片修改分组字段 |
| 日历 | 按一个日期字段显示月历；保留日期缺失或无效的记录列表 |
| 甘特图 | 使用开始、结束日期；显示包含首尾两天的持续时间；倒序或缺失日期进入未排期列表 |
| 记录详情 | 在看板、日历、甘特图或表格行号上打开，编辑同一行的字段 |
| 添加记录 | 优先使用来源区域内的空行；区域已满时，将已绑定的原生表格扩展到经过检查的下一空行 |
| 页面与悬浮视图 | 共享纯 HTML 只读渲染器，数据来自当前工作簿；配置与布局由工作簿视图模块保存 |

字段设置只约束智能表格编辑入口。用户在原生工作表中自由输入的数据仍然保留；与字段类型或必填规则不符的值会显示检查标记，不会因修改字段类型而被批量转换或删除。原生表格筛选与各智能视图的搜索、排序独立；智能视图读取来源区域内的全部记录。

日期字段接受有效的 `YYYY-MM-DD`；读取已有 Excel 数值日期时识别 1900 与原生 1904 日期系统。Excel 的虚构日期 `1900-02-29` 不转换成真实日历日期。智能字段的新日期输入保存为 ISO 日期字符串。已有数字日期不因打开视图而改写。

自动追加只执行一次原生 `setTableRange`。下一行若有内容、公式、独立格式、合并单元格或其他原生表格，则拒绝扩展并保留原数据。到当前工作表末行时，需先在原生工作表插入空行；到 5000 行上限时不能继续追加。未绑定原生表格的固定区域由“字段设置”明确扩展，避免跨两个事务自动吸收并发写入的数据。

这是工作簿内的数据视图，不是独立关系数据库。当前没有跨表关联字段、数据库事务、WPS 云端自动化或逐字段权限模型，也不宣称兼容完整 WPS/Excel 功能。工作簿的现有权限、冲突检查、导出和保存流程继续生效。

## 开源依赖及来源

本实现锁定 `@univerjs/preset-sheets-table@1.3.1`。该包及其依赖 `@univerjs/sheets-table@1.3.1`、`@univerjs/sheets-table-ui@1.3.1` 的发布元数据声明 Apache-2.0。预设已包含对应的 Facade；中文语言包与 CSS 一并编入本地浏览器构建。

- [Univer 1.3.1 Table 官方指南](https://docs.univer.ai/guides/sheets/features/table)：原生表格预设、插件、Facade、筛选、主题与区域管理。
- [npm 固定版本元数据：preset-sheets-table 1.3.1](https://registry.npmjs.org/@univerjs/preset-sheets-table/1.3.1)：许可证与确切依赖。
- [npm 固定版本元数据：sheets-table 1.3.1](https://registry.npmjs.org/@univerjs/sheets-table/1.3.1)：模型插件版本与许可证。
- [Univer 源码仓库](https://github.com/dream-num/univer)：Table 模型、序列化和 Facade 的上游实现。
- [Univer Bases 官方安装说明](https://docs.univer.ai/guides/bases/getting-started/installation)：另一个产品，其安装示例使用 `@univerjs-pro/bases`、`bases-ui` 和许可证插件。本实现未引入这些商业包。

`scripts/univer-entry.js` 注册 Table 预设；`scripts/vendor-univer.mjs` 将它纳入锁定版本/许可检查。依赖构建保留上游许可与 NOTICE。表格视图本身为文枢代码，不依赖外部数据库、CDN 或许可证服务器。

## 持久化模型

智能表格定义位于 `workbook.extensions.smartTables`，与视图及悬浮布局同级；原生表格仍由 `workbook.native.snapshot.resources` 的 `SHEET_TABLE_PLUGIN` 保存。

```json
{
  "version": 1,
  "views": [],
  "smartTables": [{
    "id": "tasks",
    "title": "任务表",
    "source": { "sheetId": "sheet1", "range": "A1:D20" },
    "nativeTableId": "native_tasks",
    "fields": [
      { "id": "name", "title": "任务", "column": 0, "type": "text", "required": true, "nativeColumnId": "col_name" },
      { "id": "status", "title": "状态", "column": 1, "type": "status", "required": false, "options": ["待办", "进行中", "完成"], "nativeColumnId": "col_status" },
      { "id": "start", "title": "开始日期", "column": 2, "type": "date", "required": false, "nativeColumnId": "col_start" },
      { "id": "end", "title": "结束日期", "column": 3, "type": "date", "required": false, "nativeColumnId": "col_end" }
    ]
  }],
  "floating": []
}
```

`column` 从零开始，是相对于来源区域的列偏移。首行为表头；后续行为记录。`nativeTableId`、`nativeColumnId` 可省略；未绑定时使用固定来源区域，绑定时根据原生表格及字段标识定位当前区域与列。创建或更新绑定会从真实原生表格提取列标识；不会根据显示名称猜测列。

原生表格插入列后，已绑定字段继续跟随稳定的列标识。原生表格移动后，读取其当前区域和工作表。字段列被删除、来源越界、表格被移除或表头被隐藏时显示不可用状态并拒绝写入。字段与视图定义保留，便于解除绑定或重新配置。

删除一个智能字段定义不删除单元格或原生表格。引用该定义的视图保留，并显示来源不可用。删除工作表也不会自动清除相关定义。记录标识表示当前表格和工作表行号，**不是永久数据库主键**；行插入、删除和排序后应重新读取记录位置。

最多支持 24 个智能表格、每表 100 个字段、每个状态字段 100 个选项。来源受工作簿既有的 5000 行、100 列、非空单元格数量与总字节限制约束。智能表格元数据也计入工作簿大小。

完整工作簿备份（`.wenshu-sheet.json`）和工程备份保留这些配置。Excel/CSV 为交换文件，不包含文枢自定义视图、智能字段和悬浮位置；导出入口会说明该限制。

## 纯数据 API

浏览器和 Node 均可导入 `public/core/smart-table.js`。该模块不访问 DOM，不调用 `normalizeWorkbook`；工作簿总体验证由上层完成。独立的 `smart-table-schema.js` 提供 JSON Schema 与限制常量，避免验证器和公式预览的循环初始化。

| 导出 | 作用 |
| --- | --- |
| `SMART_TABLE_LIMITS` / `SMART_TABLE_SCHEMA` | 限制与单个智能表格的 JSON Schema |
| `SMART_TABLE_FIELD_TYPES` / `SMART_TABLE_VIEW_TYPES` | 支持的字段、视图类型 |
| `normalizeSmartTables(raw, sheets, path?)` | 验证、复制并规范化定义数组；保留失效引用，由读取入口报告不可用 |
| `smartTableRange(address)` | 验证 A1 区域并返回零基、包含终点的矩形 |
| `inferSmartTableFields(workbook, source)` | 读取表头和现有值，推断文本、数字、日期、勾选类型；状态类型由用户明确设置 |
| `createSmartTable(workbook, definition)` | 返回带新定义的工作簿副本；缺省 ID 自动分配，缺省字段从来源推断 |
| `updateSmartTable(workbook, id, patch)` | 修改名称、来源、字段或原生绑定；`nativeTableId: null` 解除绑定 |
| `removeSmartTable(workbook, id)` | 删除字段定义；保留单元格、原生表格与其他视图配置 |
| `readSmartTable(workbook, id)` | 读取字段、实际行位置、值、公式结果、检查项与空行位置 |
| `projectSmartTable(workbook, id, options)` | 从同一记录集生成四类视图的数据投影 |
| `makeSmartTableCellEdit(workbook, id, row, fieldId, input)` | 验证一个字段输入，返回标量与原生字面值写入描述；不执行写入 |
| `assertSmartTableCellEditCurrent(workbook, edit)` | 在真实写入事务内对新快照校验来源、字段类型、原生绑定、目标位置和整行值；返回重新构建的字面值描述 |
| `makeSmartTableAppendPlan(workbook, id)` | 计划复用空行或扩展下一行，检查内容、格式、合并、其他表格与边界 |
| `assertSmartTableAppendCurrent(workbook, plan)` | 在原生范围更新的事务内重新验证追加位置及预期状态 |

创建/更新/删除 API 返回副本，不改变传入的工作簿。`readSmartTable` 对不可用来源返回 `error`，不会用空白工作簿替代原内容。

读取结果包含：

```js
{
  table, source, sheetName, range, fields,
  records: [{
    id, row,                      // row 为真实工作表的零基行号
    values,                       // 按 field.id 索引的当前值/计算结果
    typedValues,                  // 可供排序、日期或布尔投影使用的解释值
    displayValues,                // 显示文本；公式待计算与错误会明确标识
    formulas, computed,           // 原公式文本、临时公式生成结果标记
    issues, empty
  }],
  blankRows, count, error
}
```

`records` 包含来源内的空行；默认投影排除空行，`grid` 可用 `includeEmpty: true` 显示它们。空行判定会检查全部来源列，避免字段子集隐藏的数据被当成新记录位置。未占用行共享只读空映射，以控制大空区域的内存开销。

公式通过公共 `createFormulaEngine` 显示。保存的原生计算值、只读临时计算结果和错误状态遵循工作簿的统一公式逻辑。临时公式及溢出结果不写回模型。公式单元格和临时公式生成结果不能由字段表单覆盖。

### 视图参数

```js
projectSmartTable(workbook, 'tasks', {
  type: 'kanban',                 // grid | kanban | calendar | gantt
  titleFieldId: 'name',
  groupFieldId: 'status',         // 看板
  dateFieldId: 'start',           // 日历
  month: '2026-11',               // 日历；省略时使用上海时区的当前月份
  startFieldId: 'start',          // 甘特
  endFieldId: 'end',              // 甘特
  search: '资料',                 // 当前视图中的显示文本搜索
  sortFieldId: 'start',
  sortDirection: 'asc'
});
```

省略字段映射时按字段类型选择默认值。明确指定了不存在或类型不符的日期字段时报告错误，不悄悄改用其他列。看板保留未知状态；日历保留无日期记录；甘特保留无效排期。

### 在当前高级编辑器中创建定义

```js
import { createSmartTable } from '/core/smart-table.js';

const api = window.WenShuSpreadsheets;
const before = await api.getWorkbook();
const next = createSmartTable(before, {
  id: 'tasks',
  title: '任务表',
  source: { sheetId: 'sheet1', range: 'A1:D20' }
});
await api.updateExtensions(next.extensions, {
  expected: before.extensions ?? null
});
await api.save();
```

这个例子创建固定区域的智能字段定义。要使用原生表格绑定，先在 `editWorkbook` 的 Facade 回调里创建表格或选择已有表格，取得完整快照后再传入 `nativeTableId`：

```js
const api = window.WenShuSpreadsheets;
const captured = await api.editWorkbook(async fWorkbook => {
  const sheet = fWorkbook.getSheetBySheetId('sheet1');
  const id = await sheet.addTable(
    'TasksData', sheet.getRange('A1:D20').getRange(), 'native_tasks',
    { tableStyleId: 'table-default-4' }
  );
  if (!id) throw new Error('原生表格未创建');
});
const next = createSmartTable(captured, {
  id: 'tasks', title: '任务表',
  source: { sheetId: 'sheet1', range: 'A1:D20' },
  nativeTableId: 'native_tasks'
});
await api.updateExtensions(next.extensions, { expected: captured.extensions ?? null });
```

原生 Facade 还提供 `getTableList`、`getTableInfo`、`getSubTableInfos`、`setTableFilter`、`setTableRange`、`setTableName`、`removeTable` 等接口。它们修改的是原生表格模型；应用级字段名称和视图设置由智能表格 API 管理。所有写入仍受编辑器权限、忙碌与会话状态约束。

### 安全的字段写入

```js
import {
  makeSmartTableCellEdit, assertSmartTableCellEditCurrent
} from '/core/smart-table.js';
import { nativeToWorkbook } from '/core/spreadsheet-adapter.js';

const api = window.WenShuSpreadsheets;
const current = await api.getWorkbook();
const edit = makeSmartTableCellEdit(current, 'tasks', 6, 'status', '完成');
// edit.range 对应该表格当前位置的真实单元格，例如 B7。
await api.editWorkbook((fWorkbook, captured) => {
  // 第二个参数是同一串行事务内、提交输入并完成计算之后的独立快照。
  const fresh = nativeToWorkbook(
    JSON.parse(JSON.stringify(fWorkbook.save())),
    captured.activeSheet, structuredClone(captured)
  );
  const checked = assertSmartTableCellEditCurrent(fresh, edit);
  fWorkbook.getSheetBySheetId(checked.sheetId)
    .getRange(checked.range)
    .setValues(checked.cellValues);
});
```

写入描述的 `values` 是标量二维数组；`cellValues` 是原生 `ICellData` 二维数组。应将 **`cellValues`** 交给 Univer：文本、状态、日期字符串使用 `FORCE_STRING`（`t: 4`），数字使用 `t: 2`，布尔值使用 `t: 3`；清除输入使用 `null`。这确保 `=SUM(...)`、`00123`、`#N/A` 等文本保持字面值，不因通用输入解析而变成公式、数字或错误。

写入只清理被编辑单元格的公式/富文本标记，保留已有格式。写入描述中的 `expected` 是提交时的来源、原生绑定、字段与整行值快照，包含未显示的来源列。必须在实际串行事务里调用校验器；提交前单独调用一次 `flush()` 无法关闭随后发生的竞争窗口。校验器会重新生成 `cellValues`，不会盲信传入描述里的原生对象。内置宿主在校验失败后读取新快照，但保留未提交输入，便于复制、核对或重新编辑。

## 嵌入编辑器与只读渲染

`public/smart-table-editor.js` 同时导出：

```js
renderSmartTableView(workbook, tableId, { type, ...viewOptions });
// 返回经过 HTML/属性转义的只读 HTML；不含写入控件或脚本。

mountSmartTableEditor(container, {
  workbook, tableId, editable: true,
  viewOptions: { type: 'grid' },
  onWrite: async edit => updatedWorkbook,
  onAppendRecord: async plan => updatedWorkbook,         // 可选，原生范围追加
  onChange: async nextWorkbook => updatedWorkbook,
  onOptionsChange: async viewOptions => updatedWorkbook, // 可选
  onClose: () => {}
});
// => { update, flush, isDirty, isBusy, destroy }
```

`onWrite` 应使用宿主现有事务/权限入口并返回完整工作簿，也可在回调中调用 `update({workbook})`。不能仅写一个单元格而让原生快照与兼容单元格模型分离。`onOptionsChange` 如果持久化设置，也应返回完整工作簿，以免后续字段设置覆盖新的视图配置。

`onAppendRecord` 应在同一串行 Facade 回调内调用 `assertSmartTableAppendCurrent`，然后执行已绑定表格的 `setTableRange`，最后返回完整快照。不能在校验后异步等待其他事务再盲目扩展区域。

关闭、切换目标或宿主保存前调用 `await editor.flush()`。它会提交仍在输入的字段，并拒绝未应用的字段设置、无效输入或来源已变化的草稿。权限变化后显示可复制的未提交输入，用户可明确放弃这些输入；字段设置的取消入口继续可用。返回快照若没有应用请求的值，会显示失败并保留草稿；不会假报保存成功。`destroy()` 只清理界面与监听器，不隐式写入。

只读 HTML 默认每个展示列表最多显示 200 条；`limit` 可设为 1–500。表格支持 `offset`，并显示实际切片范围与总数；看板限制可见分组数量，日历支持展开同日记录，甘特保留未排期列表。宿主应加载 `smart-table-editor.css`。

## 验证记录与限制

自动化覆盖位于：

- `tests/smart-table.test.js`：定义校验、CRUD 不变性、公式/日期/空行、四种投影、原生引用失效、资源校验、HTML 转义、有界输出、并发写入与追加区域预期状态检查。
- `tests/smart-table-editor.test.js`：用事件宿主验证草稿提交、权限变化、异步关闭、来源冲突、返回快照检查、追加记录、IME 与视图配置保留。此测试不模拟浏览器布局。
- `tests/smart-table-runtime.test.js`：在真实 Univer 1.3.1 开源模型/公式/Table 插件中创建、筛选、调整范围、保存重开、字段字面值写入、格式保留、列插入/删除后的绑定、安全追加和并发拒绝。

命令：

```sh
node --test tests/smart-table.test.js tests/smart-table-editor.test.js tests/smart-table-runtime.test.js
node --test tests/spreadsheet-native.test.js tests/spreadsheet-native-regression.test.js
```

本轮没有浏览器视觉验收证据；Node 事件测试、纯 HTML 检查和真实 Univer 模型测试不能代替实际浏览器中的日历布局、拖放与原生表格工具栏操作验证。全量构建、许可清单与项目级回归由 v1.15 集成流程统一记录。
