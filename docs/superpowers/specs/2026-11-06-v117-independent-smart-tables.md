# v1.17 独立智能表格设计

用户要求：以 v1.16 LAN 为基线，将智能表格作为独立资料和独立页面类型，普通表格仅作为可选转换来源；界面和日常操作参考当前 WPS 智能表格。用户已确认转换生成独立副本，两份数据分别编辑。

## 数据与兼容

新增资料类型、内容块类型和专用页面类型 `smartTable`，规范负载键为 `smartTable`。独立模型不包含 Univer 工作簿或工作表地址；结构为 `{version:1,activeTableId,tables:[{id,title,description,fields,records,views}]}`。每条记录有稳定 ID，值以字段 ID 为键。转换来源只保留名称、工作表名、范围和时间等说明，不建立持续依赖。

普通电子表格继续是 `spreadsheet`。新入口和新智能表格不进入普通工作簿的编辑页面。v1.16 的旧智能配置和嵌入引用继续可读取，不能因升级打开旧数据而删除配置；提供转换入口生成独立资源。普通工作簿的智能视图创建入口收进独立转换流程。旧普通工作簿中的图表、公式、格式、数据保持原样。

新增类型贯通验证、资源引用、专用页面、资料库、搜索、首页、普通页面嵌入、JSON/完整 ZIP 导入导出、ID 重映射、服务器 API、权限和并发预期。移除引用不删除源资料。

## 功能与界面

左栏按数据表组织视图，可搜索、新建/重命名/复制/删除表和视图。主区域包含紧凑工具栏与单一视图；不显示普通工作簿，不叠加透明画布。

视图包括表格、看板、日历、甘特、画册和表单。表格包含固定表头、字段类型图标、行号、行选择、字段列宽、紧凑/标准/宽松/超高行高、记录数及数值汇总。看板支持按选项字段分组和拖动更改分组；日历支持日期字段映射与月导航；甘特支持起止字段和日期范围；画册提供卡片视图；表单提供按字段校验新增记录。

字段支持文本、长文本、数字、货币、百分比、进度、日期、复选框、单选、多选、链接、邮箱及真实记录元信息；公式仅使用安全解析，不能执行用户脚本。字段管理含搜索、显示/隐藏、排序和添加/编辑/删除；字段编辑含名称、类型、选项、必填、默认值和去重校验。类型更改不能静默丢弃旧值。

工具栏有添加记录、字段/卡片管理、筛选、排序、分组、行高、条件格式、查找及视图配置。筛选支持多条件和全部/任一；排序和分组支持多字段。每个显示的按钮必须能完成其动作。WPS 云端 AI、插件、审批及高级权限服务不显示为假入口。

记录支持侧栏详情、单元格编辑、复制/插入/删除、子记录和批量选择。详情与格子操作修改相同稳定记录；过滤排序不得用显示行号定位写入。复制粘贴和日期/选项校验失败时保留输入和错误原因。删除、字段删除和表删除需在自己的应用内展示真实影响范围及确认，支持撤销已提交到本地编辑草稿的动作。

保存继续通过项目事务、编辑权限、expected 和 ACK 边界；只读可查看及本次筛选排序，不写资料。保存失败/冲突/权限撤销保留草稿并可导出。切换、关闭、导入替换前处理当前输入，不得因重绘丢掉输入。界面保存状态对应真实状态。

## 接口约定

核心文件 `public/core/smart-document.js`：

```js
createSmartDocument(options = {}) // {title?, id?, actor?, now?} -> document
normalizeSmartDocument(document) // 有界、纯 JSON、拒绝危险键和无效引用
applySmartDocumentOperations(document, operations, context = {}) // {actor?,now?} -> next document，整批原子验证
convertWorkbookToSmartDocument(workbook, options = {}) // {sheetId?,range?,title?,legacyTableId?,actor?,now?} -> {document,warnings}
```

核心导出 `SMART_DOCUMENT_SCHEMA`、`SMART_FIELD_TYPES`（type 到中文名称的对象）、`SMART_VIEW_TYPES`（grid/kanban/calendar/gantt/gallery/form 到名称的对象）、`SMART_FILTER_OPERATORS` 和 `SMART_DOCUMENT_LIMITS`。

投影文件 `public/core/smart-document-query.js`：

```js
projectSmartTable(document, {tableId,viewId,search='',options={}} = {})
// {table,view,fields,records,groups,totalCount,filteredCount,summary}
// records 保留 id/parentId/元信息，values 包含安全计算后的可见值。
// groups 为 {key,label,fieldId,records,children,count} 递归数组；无分组为空数组。
// summary[fieldId] 为 {count,filled,sum,average,min,max}。
formatSmartValue(field, value) // 纯文本
```

视图 `options` 使用：`hiddenFieldIds`、`fieldOrder`、`columnWidths`、`filters:[{fieldId,operator,value}]`、`filterMode:'and'|'or'`、`sorts:[{fieldId,direction:'asc'|'desc'}]`、`groups:[{fieldId,direction}]`、`rowHeight:'compact'|'standard'|'comfortable'|'extra'`、`titleFieldId`、`groupFieldId`、`dateFieldId`、`startFieldId`、`endFieldId`、`coverFieldId`、`showFieldNames`、`conditionalFormats:[{id,fieldId,operator,value,color,target:'cell'|'row'}]`、`summaries:{fieldId:aggregate}`。视图类型为 `grid`、`kanban`、`calendar`、`gantt`、`gallery`、`form`。

字段结构 `{id,title,type,required?,options?:string[],defaultValue?,unique?,width?,formula?}`。单元格值为 string/number/boolean/null/string[]；未知旧值必须有可见错误或保留为文本，不能静默丢弃。记录结构 `{id,values,parentId?,createdAt?,updatedAt?,createdBy?,updatedBy?}`。

操作：`table:add/update/remove/duplicate`（tableId、table 或 patch）；`field:add/update/remove/move`（tableId、field/fieldId、patch 或 index）；`record:add/update/remove/duplicate/move`（tableId、record/recordId/recordIds、values、index、parentId）；`view:add/update/remove/duplicate/move`（tableId、view/viewId、patch 或 index）。新增对象可省略 ID，由核心生成。record:remove 默认保留子记录并将其 parentId 清空，只有显式 cascade:true 才包含后代。禁止移除最后一个数据表或最后一个视图。

编辑器文件 `public/smart-document-editor.js`：

```js
mountSmartDocumentEditor(container, {document,title,editable,actor,onSave,onState,beforeClose,onClose})
openSmartDocumentEditor(options)
// 返回 element, ready, getDocument(), flush(), save(), requestClose(), destroy(),
// isDirty(), isBusy(), setEditable(value), setTitle(value), acknowledge(document)
// flush 可异步；save 返回 boolean。onSave 接收规范 document 并等待真正持久化。
```

预览文件 `public/smart-document-view.js` 导出 `renderSmartDocument(document,{blockId,tableId,viewId,editable})` 和 `mountSmartDocumentViews(root,{onEdit})`；沿用现有交互块的 cleanup/ready 约定。

转换窗口 `public/smart-document-convert.js` 导出 `openSmartDocumentConversion({workbook,title,resources,onConvert})`，可选择已有普通工作簿和工作表/区域，显示范围、字段和前几条记录预览；确认后调用 `onConvert({document,title,warnings})`。取消不创建资料。普通编辑器通过 `onConvertToSmartTable(workbook)` 由宿主打开窗口并创建资料/专用页。

## 验证

先测试独立模型、转换副本隔离、原子批处理、字段引用与危险输入、稳定 ID 写回、筛选排序分组和真实元信息；再测试资源/页面/引用/导入导出/权限/冲突。使用真实 Chrome 验证从创建/转换到编辑、配置、保存、重开、只读、撤权和小屏幕的完整流程；保存应用截图。WPS 调研仅记录界面菜单，截图保存在发行目录之外，不分发用户表格内容。
