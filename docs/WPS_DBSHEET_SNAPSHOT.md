# 采集 WPS 多维表格快照

采集脚本适用于 WPS 开放平台文件类型为 `db`、扩展名为 `.dbt` 的多维表格。`.ksheet` 智能表格使用另一套接口。运行环境需要 Node.js 22 或更高版本。 [WPS 文件类型说明](https://open.wps.cn/documents/app-integration-dev/wps365/server/introduce)

## 使用开放平台读取

用有该文件读权限的 WPS 开放平台应用或用户取得 `kso.dbsheet.read` 授权的访问令牌。在本机运行环境中提供 `WENSHU_WPS_APP_ID`、`WENSHU_WPS_APP_SECRET`、`WENSHU_WPS_ACCESS_TOKEN`，再填写开放平台的 `file_id` 和文档名。浏览器分享地址 `/l/{link_id}` 使用独立的分享链接 ID。凭证由运行环境提供，快照文件只包含数据、字段、视图及记录元信息。 [文件 ID 说明](https://open.wps.cn/documents/app-integration-dev/wps365/server/introduce) [获取 Schema](https://open.wps.cn/documents/app-integration-dev/wps365/server/dbsheet/get-schema) [列举记录](https://open.wps.cn/documents/app-integration-dev/wps365/server/dbsheet/records/list-record) [KSO-1 签名](https://open.wps.cn/documents/app-integration-dev/wps365/server/api-description/signature-description)

```powershell
node scripts/wps-dbsheet-snapshot.mjs collect --file-id '开放平台文件ID' --name '原文档名' --out 'D:\本地私有目录\源快照.json' --view-records
```

脚本先读取完整 Schema，再逐页查询每个数据表的全部记录，保留字段 ID 键、原始值和记录元信息。视图详情单独保存，包含接口返回的筛选、排序、分组和字段属性。Schema 中的仪表盘及智能文档关联页会原样保留为结构信息。脚本保存接口返回的 JSON，附件二进制需要另行导出。 [获取 Schema](https://open.wps.cn/documents/app-integration-dev/wps365/server/dbsheet/get-schema) [列举记录](https://open.wps.cn/documents/app-integration-dev/wps365/server/dbsheet/records/list-record) [获取视图](https://open.wps.cn/documents/app-integration-dev/wps365/server/dbsheet/views/get-view)

`--view-records` 会查询每个视图并记录 WPS 返回的记录 ID 顺序，供迁移后逐视图核对。查询失败时会标明数据表和视图 ID，供检查该视图类型和授权；可以省略此选项，只采集数据、字段与视图配置。 [列举记录](https://open.wps.cn/documents/app-integration-dev/wps365/server/dbsheet/records/list-record)

采集期间应暂停源文档编辑。脚本会复查 Schema，验证记录数、重复 ID 和分页游标。WPS 开放接口分别返回各页，采集前后的 Schema 一致仍有可能出现期间的单元格编辑。采集结束后，脚本写出一个新 JSON 文件。

## 仅采集字段与视图结构

字段核对可使用同样的文件 ID 和读取权限运行 `schema`。此命令只请求一次获取 Schema 接口，保存返回的 `data` 对象，其中包含字段类型和 WPS 公开的字段设置。脚本不请求记录或视图详情，也不覆盖已有文件。输出可直接用于离线组装的 `--schema` 参数。WPS 网页的子菜单和账号相关交互仍需实际操作核对。 [获取 Schema](https://open.wps.cn/documents/app-integration-dev/wps365/server/dbsheet/get-schema)

```powershell
node scripts/wps-dbsheet-snapshot.mjs schema --file-id '开放平台文件ID' --out 'D:\本地私有目录\字段结构.json'
```

## 离线组装

已有官方接口返回的 JSON 时，可在离线模式下组装。Schema 文件可以是完整成功响应，也可以只包含响应的 `data` 对象。记录文件为 JSON 对象，每个键是数据表 ID，值是按照返回顺序合并的全部 `data.records`。查询记录时传 `prefer_id: true` 和 `text_value: "original"`，保留每条记录的原始 `fields` JSON 字符串，直到分页游标为空。空数据表对应空数组。

```powershell
node scripts/wps-dbsheet-snapshot.mjs assemble --schema schema-response.json --records records-by-sheet.json --name '原文档名' --out '源快照.json'
```

另有视图查询结果时，可以加上 `--view-records-file records-by-view.json`。文件按数据表 ID、视图 ID 两层索引，值为该视图分页返回的记录 ID 数组，例如 `{"3":{"view1":["rec2","rec1"]}}`。

已有单个视图的详情响应时，可以加上 `--view-details-file view-details.json`。文件同样按数据表 ID、视图 ID 两层索引，值为各个响应的原始 `data.view` 对象。

在线采集将开始时间保存为 `capturedAt`。离线组装可用 `--captured-at '2027-01-03T16:00:00Z'` 提供源数据的采集时间，格式为带秒和可选三位毫秒的 UTC 时间。文枢用这一时点核对视图行和计算结果。旧快照没有该值时，沿用导入时点。含相对日期条件的源视图应在同一个上海自然日内采集，避免分次读取跨过日期边界。

生成的快照使用 `wenshu-wps-dbsheet-snapshot` v1 格式。文枢的 WPS 快照导入会进一步核对字段和视图能否转换。

## 时间、百分比和货币

时间字段支持十二或二十四小时制的分钟和秒格式。原值含秒数时保留到秒，分钟值补零秒。百分比按原始比例保存，`0.5` 对应 `50%`，可保留 `0%` 到 `0.0000%` 的显示精度。 [WPS V7 参数](https://open-docs.wpscdn.cn/docs-md/zh/app-integration-dev/wps365/server/dbsheet/parameters-description.md) · [WPS 百分比说明](https://help.wps.cn/c/dbsheet-cjjc/2087730480338427905?entry=category&from=dbsheet-cjjc)

等级字段支持 WPS V7 示例中的 `max_value` 与 `max`。上限须为 1 至 5 的整数，两个属性同时存在时须一致。导入保留等级上限以及单元格原值。 [WPS V7 参数](https://open-docs.wpscdn.cn/docs-md/zh/app-integration-dev/wps365/server/dbsheet/parameters-description.md)

普通日期可按年月或月日显示。快照中的记录值与指定日期默认值仍需含完整年月日，导入保留原有日期及随值提供的时分秒。WPS V7 响应示例中，`Normal` 模式配合显式空字符串表示日期未设默认值，导入后新行留空。指定日期缺少有效的值时，导入会报告对应字段。 [WPS V7 日期参数](https://open-docs.wpscdn.cn/docs-md/zh/app-integration-dev/wps365/server/dbsheet/parameters-description.md) · [WPS 日期默认值](https://help.wps.cn/c/dbsheet-cjjc/2087734535194402817?entry=category&from=dbsheet-cjjc)

创建时间和最后修改时间可按 `hh:mm:ss;@` 或 `[$-409]h:mm:ss AM/PM;@` 等格式显示为上海时区的时分秒。记录级完整时间戳用于计算、排序和导出，快照应提供相应记录元信息。WPS 返回 `2024/12/09 17:47:18` 这样的原始时间时，文枢按上海时间与元信息核对，保留字段原有的显示格式。 [WPS V7 自动时间参数](https://open.wps.cn/documents/app-integration-dev/wps365/server/dbsheet/parameters-description)

货币保留原始金额，已确认的美元和欧元千分位格式最多显示三位小数。人民币和日元共用的符号需要更多来源信息才能确定币种。未知掩码、格式化字符串代替原始数值的情况会在导入前报告。 [WPS V7 货币参数](https://open-docs.wpscdn.cn/docs-md/zh/app-integration-dev/wps365/server/dbsheet/parameters-description.md)

## 视图日期筛选

日期、创建时间和最后修改时间支持迁移 `GreaterEquAndLessEqu`。导入保留两个静态日期或日期时间端点及原有的全部满足或任一满足关系。日期端点按上海自然日匹配，日期时间端点按秒比较，两端均包含。遇到缺失、倒序或未知编码的区间端点时，导入会说明对应视图和字段。 [WPS 区间筛选](https://open.wps.cn/documents/app-integration-dev/guide/dbsheet/Api/Record/Condition) · [WPS 视图详情](https://open.wps.cn/documents/app-integration-dev/wps365/server/dbsheet/views/get-view)

数字、货币、等级和进度字段的 `GreaterEquAndLessEqu` 可按两个 `Text` 型数值边界导入。两端均包含，视图仍比较原始数值。缺少边界、倒序或不能精确保存的整数会给出诊断。快照包含视图记录 ID 时，导入会比对命中记录与顺序。该形式使用公开规则构造的快照验证。百分比边界的单位仍待原生 V7 响应确认。 [WPS V7 筛选规则](https://open.wps.cn/documents/app-integration-dev/wps365/server/dbsheet/parameters-description) · [WPS 数值匹配方式](https://open.wps.cn/documents/app-integration-dev/guide/dbsheet/Api/View/query-view/QueryFields)

普通日期字段支持 WPS 筛选文档中的 `DynamicSimple` 条件。等于支持当天、昨天、明天、最近 7／30 天及当前、上一和下一周或月。大于与小于支持昨天、当天和明天。快照核验使用采集时点，打开导入后的视图时仍按当前上海日期计算。「指定值」的小时和分钟编码，以及真实 V7 视图中的相对日期表示，仍需授权样本核对。本次使用按公开规则构造的快照验收。 [WPS 相对日期条件](https://open.wps.cn/documents/app-integration-dev/guide/dbsheet/Api/Record/Condition)

## 公式字段

`RANK([@分数],[分数])` 中，第二个参数按整列引用导入，源名次与重新计算结果必须一致。单项查找引用可用 `VALUE` 转为数值后排名。已验证按公开公式和 V7 字段定义构造的快照。 [WPS 多维表排名写法](https://bbs.wps.cn/topic/49070)

公式结果的 `[h]:mm`、`[h]:mm:ss` 可作为累计时长导入。快照需提供原始的小数天数，导入会核对重算值，保留可继续运算的数值。带结束标记 `;@` 的同类掩码也可识别。`TEXT` 中的累计时长掩码按文本结果核对。相关导入已用合成 V7 快照验证。

生产报工模板的 `=YEAR([生产日期])&TEXT(WEEKNUM([生产日期],2),"年第0周(按自然周)")` 可以迁移。旧式未标明范围的普通日期字段，在 `YEAR` 和 `WEEKNUM` 的首个参数中可按当前记录保存。表达式中的其他未标明范围的引用仍需满足已有迁移规则。导入按源快照核对周标签。 [WPS 制造业周汇总模板](https://bbs.wps.cn/topic/11764)

WPS 示例中的日期和时间拼接公式可以导入，例如 `=CONCAT(TEXT([日期2],"YYYY-mm-DD")," ",TEXT([时间],"hh:mm:ss"))`。这种兼容写法要求日期或时间字段直接作为 `TEXT` 的首个参数，第二个参数是对应类型的固定格式。导入按当前记录计算，并逐行核对快照中的原始结果。 [WPS 日期和时间拼接示例](https://bbs.wps.cn/topic/18232)

文枢读取已确认的 V7 `Formula.data` 配置。普通算术和直接引用支持本表 `[字段名]` 写法，函数应使用 `[@字段名]` 明确引用当前记录。导入将名称转换为稳定字段 ID，保留已知的数字和百分比结果格式，并以快照中的原始数值或文本逐行核对重算结果。 [WPS V7 公式参数](https://open-docs.wpscdn.cn/docs-md/zh/app-integration-dev/wps365/server/dbsheet/parameters-description.md) · [WPS 公式引用写法](https://open.wps.cn/documents/app-integration-dev/guide/dbsheet/Api/Field/formula-field/Formula)

对使用 `{1,2,3}` 等横向数组常量、最终返回原始数字或文本的公式，导入会保留数组表达式并核对每行重算值。WPS 社区公布了这种公式写法，当前使用合成 V7 快照验证导入。 [WPS 数组公式案例](https://bbs.wps.cn/topic/44573)

导入也接受 `{1;2;3}` 等纵向单列数组和 `XLOOKUP` 的升序或降序二分搜索。WPS 样表已核对实际公式和计算结果。合成 V7 快照验证了公式保存、重开和逐行结果比对，真实 V7 数组序列化仍待实测。

`SUMIF` 和 `SUMIFS` 的条件列与求和列可使用本表 `[字段名]`，条件中的当前行值用 `[@字段名]`。例如 `=SUMIF([项目],[@项目],[金额])`。省略 `SUMIF` 的求和列时使用条件列。导入会分别保存整列和当前行引用，字段改名后仍可继续重算。 [WPS 单条件汇总](https://bbs.wps.cn/topic/98928) · [WPS 多条件汇总](https://bbs.wps.cn/topic/80436)

`COUNTIF` 和 `COUNTIFS` 的条件列也可使用本表 `[字段名]`。含 `TEXT(数值,"000")` 或 `TEXT(数值,"0000")` 的编号公式会保留字符串前导零，并逐行核对快照里的原始文本。 [WPS 连续编号和分组编号](https://bbs.wps.cn/topic/42945)

汇报用的 `TEXT([@比例],"0.00%")` 和 `TEXT([@比例],"0%")` 可以作为文本公式导入。导入会核对百分号、小数位和尾零。 [WPS 多维表格环比案例](https://bbs.wps.cn/topic/77918) · [WPS 工单齐套率案例](https://bbs.wps.cn/topic/40359)

`XLOOKUP([@编号]-1,[编号],[销量])` 可以直接使用本表整列作为查找和返回范围。公式里本行销量用 `[@销量]` 明确引用。纯序列自动编号按实际数字序号匹配这个计算出的查找值。 [WPS 多维表格环比案例](https://bbs.wps.cn/topic/77918)

`XLOOKUP` 的查找范围和返回范围都可用 `&""` 转为文本并参与迁移。导入按原始文本核对结果，保留前导零，支持带表名的列和该范围位置的本表整列。 [WPS 工序核对示例](https://bbs.wps.cn/topic/93072)

导入也会保留 `XLOOKUP` 的通配符匹配模式 `2`、正反向查找和未匹配的返回值，并核对原始结果。已用合成 V7 样本验证跨表查找与缓存不一致的诊断。 [WPS XLOOKUP 文档](https://www.wps.cn/article/xlookup-function-vs-vlookup-guide.html)

分组排名可用 `COUNTA`、`UNIQUE` 和 `FILTER` 组合。`FILTER` 的数据列与条件列可以使用本表 `[字段名]`。条件中的当前记录用 `[@字段名]`，多个条件可以相乘。导入按稳定字段 ID 保存引用并逐行核对原始排名。有歧义的列引用和不符的结果会在导入前报告。 [WPS 分组排名案例](https://bbs.wps.cn/cms/0EYvAOFt.html)

快照可导入 `INT([@创建时间]-TIME(7,,))` 的报工日切公式。对于按数字序列值返回的公式，支持年/月/日、年-月-日、月-日、中文星期、两种日期加星期，以及带时分或时分秒的日期显示。可使用 `aaaa` 表示中文星期，格式可带 `;@`。导入保留自动时间元信息，逐行核对原始值，并报告日期形文本或无法显示的序列值。 [WPS 报工日切案例](https://bbs.wps.cn/topic/89158) · [WPS 公式字段教程](https://bbs.wps.cn/topic/18232) · [WPS V7 参数](https://open.wps.cn/documents/app-integration-dev/wps365/server/dbsheet/parameters-description)

时间公式结果可保留十二或二十四小时显示，以及分钟或秒精度。`[$-409]h:mm:ss AM/PM;@` 可导入为十二小时时间显示。公式货币格式识别 `¥`、`$`、`€`、`£` 前缀和零至三位小数，可带千位分隔。导入校对原始计算值，显示精度不会舍入保存的数值。 [WPS 公式字段教程](https://bbs.wps.cn/topic/18232) · [WPS V7 数字格式](https://open-docs.wpscdn.cn/docs-md/zh/app-integration-dev/wps365/server/dbsheet/parameters-description.md)

导入保留 WPS `xlDbDashBoardSheet` 仪表盘的名称和排列顺序，供 `SHEET` 与 `SHEETSNAME` 计算。仪表盘图表和布局留在 WPS 原件中。仪表盘只出现在快照的 Schema 中，记录和视图索引只包括数据表。 [WPS 获取 Schema](https://open.wps.cn/documents/app-integration-dev/wps365/server/dbsheet/get-schema)

可导入使用 `源表![字段名]` 或 `'含空格的表名'![字段名]` 引用指定数据表整列的公式，以及 `当前表![@[起始字段]:[结束字段]]` 的本行连续字段范围。导入解析唯一的表名和字段名，并对 `SUM`、`XLOOKUP` 等支持的公式核对原始结果。名称重名、含义有歧义的裸字段、跨表当前行范围、未知结果类型或格式掩码会给出诊断。用 WPS 公开语法构造的快照验证了保存和 ZIP 恢复，真实 V7 原始数组结果仍待验证。 [WPS 公式属性](https://open.wps.cn/documents/app-integration-dev/guide/dbsheet/Api/Field/formula-field/Formula) · [WPS 多维表格跨表案例](https://bbs.wps.cn/topic/78683) · [WPS 本行范围案例](https://bbs.wps.cn/topic/61142)

可导入 `150%` 这类数字百分数常量。导入时给常量加括号，保留加减运算的含义，引号内的文本保持原样。 [WPS 多维表格条件公式示例](https://bbs.wps.cn/topic/68528)

## 直连查找引用和统计

V7 的直连查找引用与统计可使用数据表 ID、目标字段 ID 及已确认的 `And` 字段等值条件。统计可省略条件，汇总完整来源表。导入逐条校验结果的类型、数值和顺序。未知过滤规则和返回编码会给出诊断。 [WPS 多维表格参数第 14–15 节](https://open.wps.cn/documents/app-integration-dev/wps365/server/dbsheet/parameters-description)

按关联字段取值的数值查找引用支持 `Sum`、`Average`、`Min` 和 `Max`。导入沿用关联记录的 ID，校验各行的原始聚合结果数组，再按关联记录重新计算。缓存数值与来源不一致、格式有歧义或来源字段类型不兼容时会指出对应字段和记录。此形状已用合成快照验证。 [WPS 关联查找引用](https://bbs.wps.cn/topic/19307) · [WPS V7 参数](https://open.wps.cn/documents/app-integration-dev/wps365/server/dbsheet/parameters-description)

按关联字段查找文本、数字、金额、百分比、进度、等级或复选框时，也可导入 `Unique`、`Counta` 和 `CountaUnique`。去重按关联顺序保留首次出现，计数跳过空值，并保留 `0` 和 `false`。导入校验原始缓存的类型、顺序和结果。合成快照通过验证，真实 WPS 缓存顺序仍待核对。 [WPS 查找引用方式](https://bbs.wps.cn/topic/19307) · [WPS V7 参数](https://open.wps.cn/documents/app-integration-dev/wps365/server/dbsheet/parameters-description)

## 自动关联的来源视图

V7 自动匹配的 Link 配置可指定 link_view。导入保留来源视图，按视图的筛选和排序执行匹配，再以快照中的原始关联记录 ID 逐行比对结果与顺序。视图缺失或回算结果不一致时，导入会给出诊断。文枢中删除已关联的来源视图后，自动匹配结果为空，直至重新设置来源范围。WPS 原页对来源视图成员和顺序的实际处理仍待实测。 [WPS 多维表格参数第 14 节](https://open.wps.cn/documents/app-integration-dev/wps365/server/dbsheet/parameters-description)

文枢自动关联支持不等于和排序比较。V7 导入支持已确认的等值条件。带不等或范围运算符的原生响应仍待核对，遇到未知条件配置时给出迁移诊断。

## 双向关联

当两张表的手动 `Link` 字段明确通过 `link_field` 互相指定时，可保留双向关联。两侧的单条／多条设置须一致，每条记录的反向关联也须存在。导入保留两侧各自的视图限制和记录 ID 顺序。若快照声明的主字段与记录标题所用的字段顺序冲突，则报告该冲突。真实 WPS 成对快照仍待验证。 [WPS 多维表格参数第 14 节](https://open.wps.cn/documents/app-integration-dev/wps365/server/dbsheet/parameters-description)

## 联系人字段

`RecordCreator` 表示「添加此记录的人」。导入可识别 WPS `GetField` 示例中随该配置返回的 `default_value_array` 人员资料，保存动态默认规则。新增记录从当前会话取得创建者身份，无法取得身份时保持为空。`Normal` 配合 `default_value` 可迁移单个指定人 ID。`Normal` 下的非空默认数组仍会给出诊断，等待能够确认固定多人默认值语义的源样本。 [WPS V7 联系人参数第 20 节](https://open-docs.wpscdn.cn/docs-md/zh/app-integration-dev/wps365/server/dbsheet/parameters-description.md)

## 地址字段

地址按原始区划名称顺序及详细地址文本保存，识别 V7 的 `districts`、`detail` 及可选的 `type: Address`，同时迁移层级、详细地址和结构化地区预设。导入时保留历史区划名称和原有详址。未来录入时使用项目服务上的离线区划目录。只有拼接文本的预设无法确认原始层级，会给出迁移诊断。 [WPS 参数表](https://open-docs.wpscdn.cn/docs-md/zh/app-integration-dev/wps365/server/dbsheet/parameters-description.md) · [WPS 地址字段值](https://open.wps.cn/documents/app-integration-dev/guide/dbsheet/Api/Field/address-field/getValue)

## 附件字段

文枢会保留附件字段和 WPS 的仅拍照上传设置。支持将 `Cloud` 类型附件中的标准 WPS 云文档分享短链导入为外部引用，例如 `https://kdocs.cn/l/分享码`。支持的短链使用 HTTPS，不含查询参数或片段。文件名、MIME 类型、大小及单元格内的顺序随引用保存。打开时由 WPS 校验分享权限。字段的显示样式使用文枢默认的缩略图模式。 [多维表格参数说明](https://open.wps.cn/documents/app-integration-dev/wps365/server/dbsheet/parameters-description) [WPS 云文档附件示例](https://open.wps.cn/documents/app-integration-dev/guide/dbsheet/Api/Field/attachment-field/setValue)

快照不含文件实体。对于上传到 WPS 的原始文件、缺少分享短链的引用和带临时参数的下载地址，导入会根据表、记录和字段指出冲突，并在写入前停止。请从源文档导出文件后在文枢中另行上传。导入过程中不会请求附件地址。WPS 内部附件标识和图片尺寸信息仅用于识别源格式。
