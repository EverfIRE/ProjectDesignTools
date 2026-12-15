import { SMART_DOCUMENT_LIMITS } from './core/smart-document.js';
import { parseSmartFormula, resolveSmartBareCountifsScopes, resolveSmartBareCrossTableLookupKey, resolveSmartPackedFormulaColumn,
  resolveSmartBareDateScopes, resolveSmartBareLinkCount, resolveSmartPriorRecordRatio, smartFormulaRowRangeFields } from './core/smart-document-formula.js';
import { esc } from './smart-document-render.js';
import { formulaResultFamily, updateFormulaFormatChoices } from './smart-document-formula-format-settings.js';
import { openSmartWorkdayCalendar } from './smart-document-workday-calendar.js';

const operators = { '+': '+ 加', '-': '− 减', '*': '× 乘', '/': '÷ 除' };
const blankSimpleParts = ['', '', ''];
const pendingModeChange = '请先确定或取消当前公式修改，再切换编辑方式';
const simpleTypes = new Set(['number', 'currency', 'percent', 'progress', 'date', 'formula']);
const searchOnlyFunctions = new Set(['AVG', 'SWITCH', 'LOOKUP', 'INDEX']);
const scopeOptions = [
  ['row', '引用本行记录的字段内容', '[@字段]'],
  ['column', '引用整列字段的内容', '[字段]'],
];
const functions = [
  ['TODAY', '日期函数', '返回上海时区的当天日期序列号。可将结果显示格式设为日期。', 'TODAY()'],
  ['MONTH', '日期函数', '提取日期的月份。', 'MONTH(日期)'],
  ['DATEDIF', '日期函数', 'Y 计算整年，M 计算整月，D 计算相隔的日历天数，YM 计算整年后剩余的整月，MD 计算忽略年月的日数差，YD 计算忽略年份的日数差。颠倒开始和结束日期时结果反号。可用 DATEDIF([@生日], TODAY(), "Y") 计算周岁。', 'DATEDIF(开始日期, 结束日期, "单位")'],
  ['DAY', '日期函数', '提取日期在当月的日号。', 'DAY(日期)'],
  ['HOUR', '日期函数', '从时间或日期时间取小时，范围为 0～23。', 'HOUR(时间)'],
  ['MINUTE', '日期函数', '从时间或日期时间取分钟，范围为 0～59。', 'MINUTE(时间)'],
  ['NOW', '日期函数', '返回本次计算时上海时区的日期时间序列号。选择带时分秒的日期格式可显示完整时间。', 'NOW()'],
  ['SECOND', '日期函数', '从时间或日期时间取秒数，范围为 0～59。', 'SECOND(时间)'],
  ['WEEKDAY', '日期函数', '返回星期序号。省略类型时星期日为 1，类型 2 时星期一为 1，类型 3 时星期一为 0。类型 11–17 用于改变一周的起始日。', 'WEEKDAY(日期, [返回类型])'],
  ['WEEKNUM', '日期函数', '返回一年中的周序号。1 月 1 日所在周为第 1 周。返回类型 1 从星期日算起，类型 2 从星期一算起。', 'WEEKNUM(日期, [返回类型])'],
  ['WORKDAY', '日期函数', '从起始日期向前或向后计算指定工作日后的日期。跳过周六、周日和指定的假期日期。', 'WORKDAY(开始日期, 工作日数, [假期日期或日期列])'],
  ['YEAR', '日期函数', '提取日期的年份。', 'YEAR(日期)'],
  ['DATE', '日期函数', '按年、月、日生成日期序列号，可用结果的日期格式显示。', 'DATE(年, 月, 日)'],
  ['DAYS360', '日期函数', '按每月 30 天计算两个日期间的天数，方法为 FALSE 时采用美式规则，为 TRUE 时采用欧洲规则。', 'DAYS360(开始日期, 结束日期, [欧洲规则])'],
  ['NETWORKDAYS', '日期函数', '计算含起止日期的工作日数。跳过周六、周日和指定的假期日期。', 'NETWORKDAYS(开始日期, 结束日期, [假期日期或日期列])'],
  ['NETWORKDAYS.PLUS', '日期函数', '按文档的自定义假期计算含起止日期的工作日数。法定节假日覆盖中国大陆 2025–2027 年公布的安排。', 'NETWORKDAYS.PLUS(开始日期, 结束日期)'],
  ['EDATE', '日期函数', '按整月偏移日期。目标月没有同一日时取月末，月数为负值时向前推算。', 'EDATE(开始日期, 月数)'],
  ['EOMONTH', '日期函数', '返回偏移月份的最后一天。月数为 0 时返回开始日期所在月的月末。', 'EOMONTH(开始日期, 月数)'],
  ['DATEVALUE', '日期函数', '将含完整年份的日期文本转为日期序列号。忽略文本中的时间部分。', 'DATEVALUE(日期文本)'],
  ['DAYS', '日期函数', '计算结束日期减去开始日期的天数。带小数的日期序列号保留日内精度。', 'DAYS(结束日期, 开始日期)'],
  ['TIME', '日期函数', '把小时、分钟和秒转换为一天中的小数值，超过一天时取日内时间。空参数按 0 计算，须保留两个逗号。', 'TIME(小时, 分钟, 秒)'],
  ['TIMEVALUE', '日期函数', '把时间文本转换为一天中的小数值，支持 24 小时制和 AM/PM。', 'TIMEVALUE(时间文本)'],
  ['WORKDAY.INTL', '日期函数', '可自定义周休息日，例如 11 表示只休周日，0000011 表示周六、周日休息。', 'WORKDAY.INTL(开始日期, 工作日数, [周末规则], [假期日期或日期列])'],
  ['YEARFRAC', '日期函数', '按日计数基准计算两个日期间的年数。可选 0 到 4，默认采用美式 30/360。', 'YEARFRAC(开始日期, 结束日期, [基准])'],

  ['OR', '逻辑函数', '任一条件成立时返回真。', 'OR(条件1, 条件2, …)'],
  ['IF', '逻辑函数', '根据条件选择返回其中一个结果。', 'IF(条件, 条件成立时的值, 条件不成立时的值)'],
  ['AND', '逻辑函数', '全部条件成立时返回真。', 'AND(条件1, 条件2, …)'],
  ['NOT', '逻辑函数', '返回条件相反的逻辑值。', 'NOT(条件)'],
  ['IFERROR', '逻辑函数', '表达式发生计算错误时使用备用值，例如除数为零。', 'IFERROR(表达式, 备用值)'],
  ['IFS', '逻辑函数', '依次判断，返回第一个 TRUE 条件对应的值。数值 1 表示 TRUE，0 表示 FALSE。可用 TRUE 或 1 作兜底。百分数可直接用于比较，与加减组合时用括号，例如 (150%) + 1。', 'IFS(条件1, 返回值1, 条件2, 返回值2, …)'],
  ['FALSE', '逻辑函数', '返回逻辑值 FALSE。也可直接输入 FALSE。', 'FALSE()'],
  ['TRUE', '逻辑函数', '返回逻辑值 TRUE。也可直接输入 TRUE。', 'TRUE()'],
  ['IFNA', '逻辑函数', '表达式返回 #N/A 时使用备用值，例如查找无匹配或 IFS 没有满足的条件。', 'IFNA(表达式, 备用值)'],
  ['SWITCH', '逻辑函数', '返回第一个匹配值对应的结果。可留空匹配值以匹配空白，也可在最后指定无匹配时的默认结果。', 'SWITCH(表达式, 匹配值1, 结果1, …, [默认值])'],

  ['MID', '文本函数', '从指定位置截取文本，开始位置从 1 开始计数。', 'MID(文本, 开始位置, 字符数)'],
  ['CONCAT', '文本函数', '按顺序拼接提供的值。', 'CONCAT(值1, 值2, …)'],
  ['LEFT', '文本函数', '从左侧返回指定数量的字符，保留前导零。省略字符数时取 1 个字符。', 'LEFT(文本, [字符数])'],
  ['FIND', '文本函数', '查找文本首次出现的位置，从 1 开始计数。区分大小写，按字面匹配符号。', 'FIND(查找文本, 来源文本, [开始位置])'],
  ['LEN', '文本函数', '返回值转换为文本后的长度。', 'LEN(值)'],
  ['REPLACE', '文本函数', '从指定位置替换给定字符数。起始位置从 1 开始。', 'REPLACE(原文本, 起始位置, 字符数, 新文本)'],
  ['RIGHT', '文本函数', '从右侧返回指定数量的字符，保留前导零。省略字符数时取 1 个字符。', 'RIGHT(文本, [字符数])'],
  ['SEARCH', '文本函数', '查找文本首次出现的位置，不区分大小写。支持 * 和 ? 通配符，前加 ~ 可以查找符号本身。', 'SEARCH(查找文本, 来源文本, [开始位置])'],
  ['SUBSTITUTE', '文本函数', '按原文匹配并替换文本，区分大小写。新文本的位置留空时删除匹配内容。可指定替换第几次出现的内容。', 'SUBSTITUTE(原文本, 旧文本, 新文本, [出现序号])'],
  ['TRIM', '文本函数', '删除首尾普通空格，将词间连续的普通空格压缩为一个。', 'TRIM(文本)'],
  ['CHAR', '文本函数', '取编码的整数部分。1 至 127 返回对应的 ASCII 字符，128 至 255 返回替换字符 �。要按 Unicode 码点取字符，请用 UNICHAR。', 'CHAR(编码)'],
  ['CONCATENATE', '文本函数', '按顺序拼接单个值，也可先用 TEXT 格式化日期或时间。', 'CONCATENATE(值1, 值2, …)'],
  ['T', '文本函数', '原样返回文本，其他值返回空字符串。', 'T(值)'],
  ['UPPER', '文本函数', '将文本中的字母转换为大写。', 'UPPER(文本)'],
  ['TEXT', '文本函数', '按格式将数字、日期或时间转成文本。TEXT(7,"000") 返回 007，TEXT(7,"第0周") 返回 第7周。TEXT(12,"[DBNum1]") 返回 一十二。TEXT(0.756,"0%") 返回 76%，TEXT(0.125,"0.00%") 返回 12.50%。TEXT(1.5,"0.0天") 返回 1.5天。可用 "盈利0.00元;亏本0.00元;持平" 分别设置正数、负数和零的格式。日期时间可用 YYYY-MM-DD、hh:mm:ss，或用 aaaa 显示中文星期。累计时长可用 [h]:mm:ss，例如 TEXT(1.125,"[h]:mm:ss") 返回 27:00:00。', 'TEXT(数字、日期或时间, "格式")'],
  ['NUMBERSTRING', '文本函数', '把正整数转换为中文。类型 1 为小写，2 为大写，3 为逐位读写。', 'NUMBERSTRING(正整数, 类型)'],
  ['MIDB', '文本函数', '按单字节和双字节位置截取文本。字节位置从 1 开始。', 'MIDB(文本, 开始位置, 字节数)'],
  ['FINDB', '文本函数', '按单字节和双字节位置查找文本，区分大小写。', 'FINDB(查找文本, 来源文本, [开始位置])'],
  ['SEARCHB', '文本函数', '按单字节和双字节位置查找，忽略大小写，支持 * 和 ?。', 'SEARCHB(查找文本, 来源文本, [开始位置])'],
  ['VALUE', '文本函数', '将数字文本或单个引用结果转换为数值，支持千分位、百分比、货币及标准日期和时间文本。', 'VALUE(文本或数值)'],
  ['LOWER', '文本函数', '将文本中的字母转换为小写。', 'LOWER(文本)'],
  ['REPT', '文本函数', '按给定次数重复文本。小数次数截为整数，结果最多 32767 个字符。', 'REPT(文本, 次数)'],
  ['TEXTJOIN', '文本函数', '用分隔符连接文本、整列或数组中的各项，包括查找引用的列表和 FILTER 的结果。第二个参数为 TRUE 时忽略空白。', 'TEXTJOIN(分隔符, 忽略空白, 文本、整列或数组1, …)'],
  ['ASC', '文本函数', '将全角英数、常用符号和全角空格转为半角。', 'ASC(文本)'],
  ['CLEAN', '文本函数', '删除文本中的 ASCII 0～31 控制字符。', 'CLEAN(文本)'],
  ['ENCODEURL', '文本函数', '对文本按 UTF-8 进行百分号编码，可用于组成网址参数。', 'ENCODEURL(文本)'],
  ['EXACT', '文本函数', '逐字符比较两个值的文本表示，区分大小写和空格。', 'EXACT(文本1, 文本2)'],
  ['FIXED', '文本函数', '按指定位数舍入并返回文本。默认保留两位小数，可关闭分组逗号。', 'FIXED(数值, [小数位数], [不显示逗号])'],
  ['FORMULATEXT', '文本函数', '返回同一文档中公式字段保存的表达式文本，保留原有引用和等号。', 'FORMULATEXT(公式字段)'],
  ['NUMBERVALUE', '文本函数', '按指定小数分隔符和分组符把文本转为数值，默认使用点和逗号。', 'NUMBERVALUE(文本, [小数分隔符], [分组符])'],
  ['TEXTAFTER', '文本函数', '提取指定分隔符之后的文本。出现序号默认为 1，负数从末尾查找。忽略大小写或匹配文本末尾时，对应参数填 1。附件字段使用文件名，多项以「、」连接。例如 TEXTAFTER([@电子图纸],".",-1) 可取最后一个点之后的扩展名。', 'TEXTAFTER(文本, 分隔符, [出现序号], [忽略大小写], [匹配末尾], [无匹配时的值])'],
  ['TEXTBEFORE', '文本函数', '提取指定分隔符之前的文本。出现序号默认为 1，负数从末尾查找。忽略大小写或匹配文本末尾时，对应参数填 1。附件字段使用文件名，多项以「、」连接。例如 TEXTBEFORE([@电子图纸],".") 可取第一个点之前的图纸编号。', 'TEXTBEFORE(文本, 分隔符, [出现序号], [忽略大小写], [匹配末尾], [无匹配时的值])'],
  ['UNICHAR', '文本函数', '返回与 Unicode 码点对应的字符。', 'UNICHAR(码点)'],
  ['UNICODE', '文本函数', '返回第一个字符的 Unicode 码点。', 'UNICODE(文本)'],

  ['MAXIFS', '数值函数', '返回同时满足所有条件的最大数值或最晚日期。值列和条件列须来自同一数据表，无匹配时返回 0。', 'MAXIFS(值列, 条件列1, 条件1, …)'],
  ['MINIFS', '数值函数', '返回同时满足所有条件的最小数值或最早日期。值列和条件列须来自同一数据表，无匹配时返回 0。', 'MINIFS(值列, 条件列1, 条件1, …)'],
  ['SUM', '数值函数', '对提供的数值求和。', 'SUM(数值1, 数值2, …)'],
  ['SUMIFS', '数值函数', '对同时满足所有条件的记录求和。值列和条件列须来自同一数据表，条件可用 "<=" & [@字段名]。无匹配时返回 0。', 'SUMIFS(值列, 条件列1, 条件1, …)'],
  ['ROUNDDOWN', '数值函数', '沿靠近零的方向按指定位数舍入。位数为负值时舍入到小数点左侧。', 'ROUNDDOWN(数值, 小数位数)'],
  ['ROUND', '数值函数', '按指定小数位数四舍五入，省略位数时舍入到整数。', 'ROUND(数值, 小数位数)'],
  ['ROUNDUP', '数值函数', '沿远离零的方向按指定位数舍入。位数为负值时舍入到小数点左侧。', 'ROUNDUP(数值, 小数位数)'],
  ['INT', '数值函数', '向下取整。例如 INT(-3.2) 返回 -4。可直接引用日期字段，得到当天的日期序号。', 'INT(数值或日期字段)'],
  ['MOD', '数值函数', '返回除法余数。非零余数的符号与除数相同，除数为 0 时返回错误。', 'MOD(被除数, 除数)'],
  ['EVEN', '数值函数', '沿远离零的方向取最接近的偶数。', 'EVEN(数值)'],
  ['ODD', '数值函数', '沿远离零的方向取最接近的奇数。', 'ODD(数值)'],
  ['EXP', '数值函数', '返回自然常数 e 的指定次幂。', 'EXP(指数)'],
  ['LOG', '数值函数', '计算正数的对数。默认底数为 10，指定底数须为不等于 1 的正数。', 'LOG(数值, [底数])'],
  ['POWER', '数值函数', '计算底数的指定次幂。', 'POWER(底数, 指数)'],
  ['SQRT', '数值函数', '返回非负数的平方根。', 'SQRT(数值)'],
  ['ABS', '数值函数', '返回数值的绝对值。', 'ABS(数值)'],
  ['CEILING', '数值函数', '将数值沿远离 0 的方向舍入到最近的同号基数倍数。', 'CEILING(数值, 舍入基数)'],
  ['FLOOR', '数值函数', '将数值沿靠近 0 的方向舍入到最近的同号基数倍数。', 'FLOOR(数值, 舍入基数)'],
  ['SIN', '数值函数', '按弧度计算正弦值。', 'SIN(弧度)'],
  ['SUMIF', '数值函数', '按一个条件求和。省略求和列时，对条件列本身求和。无匹配时返回 0。', 'SUMIF(条件列, 条件, [求和列])'],

  ['ERROR.TYPE', '信息函数', '返回计算错误的编号。除以零为 2，值错误为 3，引用错误为 4，数值超范围为 6，无匹配为 7。没有错误时返回无匹配错误。', 'ERROR.TYPE(值)'],
  ['ISBLANK', '信息函数', '判断值是否为空白，数值 0 和 FALSE 视为已填写。', 'ISBLANK(值)'],
  ['ISERROR', '信息函数', '判断表达式是否产生计算错误，包括无匹配错误。', 'ISERROR(值)'],
  ['ISNUMBER', '信息函数', '判断结果是否为数值。数字文本仍按文本判断。', 'ISNUMBER(值)'],
  ['ISTEXT', '信息函数', '判断结果是否为文本。空字符串属于文本。', 'ISTEXT(值)'],
  ['SHEET', '信息函数', '返回数据表或导入仪表盘在文档中的位置，从 1 起算。省略参数时使用公式所在的数据表。直接引用时使用字段所属的数据表。传入文本或用 [@字段]&"" 取得字段文本时，按名称查找。', 'SHEET([名称或引用])'],
  ['SHEETSNAME', '信息函数', '按文档顺序返回数据表和导入仪表盘的名称。留空引用参数。方向 0 为横向，1 为纵向。INDEX 可按列表位置取值，指定行号和列号时按返回方向取值。范围 0 包含全部名称，1 排除当前数据表。可用 TEXTJOIN("、",TRUE,SHEETSNAME()) 连接全部名称。', 'SHEETSNAME([引用], [结果方向], [名称范围])'],

  ['AVERAGE', '统计函数', '计算所给数值的平均值。', 'AVERAGE(数值1, 数值2, …)'],
  ['AVERAGEIF', '统计函数', '计算满足一个条件的数值平均值。省略值列时使用条件列。无匹配数值时返回错误。', 'AVERAGEIF(条件列, 条件, [值列])'],
  ['AVERAGEIFS', '统计函数', '计算同时满足所有条件的数值平均值。空白和文本不计入平均值。', 'AVERAGEIFS(值列, 条件列1, 条件1, …)'],
  ['COUNT', '统计函数', '统计数值个数。', 'COUNT(数值或整列, …)'],
  ['COUNTA', '统计函数', '统计非空值个数。本行关联记录可以按条数统计。', 'COUNTA(值或整列, …)'],
  ['COUNTBLANK', '统计函数', '统计空白单元格。空字符串视为空白，数值 0 仍视为已填写。', 'COUNTBLANK(值或整列)'],
  ['COUNTIF', '统计函数', '统计条件列中满足指定条件的记录数。', 'COUNTIF(条件列, 条件)'],
  ['COUNTIFS', '统计函数', '统计同时满足所有条件的值。各条件列须来自同一数据表。可用 表名![@[起始字段]:[结束字段]] 统计本行字段，文字条件支持 * 和 ?。', 'COUNTIFS(条件列或本行字段范围, 条件1, …)'],
  ['LARGE', '统计函数', '取第几大的数值。位次从 1 开始，重复的数值按出现次数计入。', 'LARGE(数据列或数组, 位次)'],
  ['MAX', '统计函数', '返回所给数值中的最大值。', 'MAX(数值1, 数值2, …)'],
  ['MIN', '统计函数', '返回所给数值中的最小值。', 'MIN(数值1, 数值2, …)'],
  ['RANK', '统计函数', '返回数值的名次。排序方式为 0 或省略时从大到小，其他数值从小到大。相同数值并列，并影响后续名次。', 'RANK(数值, 数据列或数组, [排序方式])'],
  ['SMALL', '统计函数', '取第几小的数值。位次从 1 开始，重复的数值按出现次数计入。', 'SMALL(数据列或数组, 位次)'],
  ['AVG', '统计函数', '计算所给数值的平均值。', 'AVG(数值1, 数值2, …)'],

  ['FILTER', '查找与引用函数', '按条件筛选同一数据表中的值。多个条件可相乘，无匹配时可指定备用值。', 'FILTER(值列, 条件, 无匹配时的值)'],
  ['SORT', '查找与引用函数', '排序单列结果。排序序号为 1，顺序 1 为升序，-1 为降序。可用 INDEX 读取指定位置。', 'SORT(值列, [排序序号], [顺序])'],
  ['SORTBY', '查找与引用函数', '按一列或多列对值列排序。排序列和原值须对应同一批记录，顺序 1 为升序，-1 为降序。', 'SORTBY(值列, 排序列1, [顺序1], …)'],
  ['UNIQUE', '查找与引用函数', '按首次出现的顺序保留不重复的值，可用于整列或 FILTER 的结果。', 'UNIQUE(值列或筛选结果)'],
  ['XLOOKUP', '查找与引用函数', '匹配模式 0 为精确匹配，-1 为精确或下一个较小的值，1 为精确或下一个较大的值，2 为通配符匹配。搜索模式 1 从首条开始，-1 从末条开始，2 在升序数据中二分查找，-2 在降序数据中二分查找。通配符使用 1 或 -1 搜索，* 匹配任意字符，? 匹配一个字符，~ 可转义。没有匹配时返回指定值，省略时返回 #N/A。范围可用 {1;2;3} 指定纵向常量数组，或用 &"" 将同表的列逐行转换为文本。', 'XLOOKUP(查找值, 查找列, 返回列, [未找到时的值], [匹配模式], [搜索模式])'],
  ['LOOKUP', '查找与引用函数', '在升序范围中取最后一个小于或等于查找值的同类值。也可取同表最后一个符合条件的结果，例如 LOOKUP(1,0/([状态]="完成"),[结果])。', 'LOOKUP(查找值, 查找范围, [返回范围])'],
  ['INDEX', '查找与引用函数', '按从 1 开始的序号，从整列或函数返回的列表中取一个值。单列写法的列号可省略或填写 1。序号超出可引用范围时返回 #REF!。', 'INDEX(值列或列表, 序号, [列号])'],
];

const signatures = new Map(functions.map(([name, , , syntax]) => [name, syntax]));
const groupsByFunction = new Map(functions.map(([name, group]) => [name, group]));
const referencePattern = /(?:(?:'((?:[^']|'')+)'|([\p{L}\p{N}_-]+))!)?\[@\[([^\]\r\n]+)\]\s*:\s*\[([^\]\r\n]+)\]\]|(?:'((?:[^']|'')+)'|([\p{L}\p{N}_-]+))!\[([^\]\r\n]+)\]|("(?:[^"]|"")*"|'(?:[^']|'')*')|\[([@#]?)([^\]\r\n]+)\]|\{([A-Za-z0-9_-]{1,64})\}/gu;
// The draft may end inside a quoted value, table name, or reference.
const callTokens = /"(?:[^"]|"")*(?:"|$)|'(?:[^']|'')*(?:'|$)|\[[^[\]]*(?:\[[^[\]]*(?:\]|$)[^[\]]*)*(?:\]|$)|(?<![A-Z0-9_.])([A-Z][A-Z0-9_.]*)\s*\(|[()]/giu;

function enclosingFunction(source, caret) {
  const parentheses = [];
  for (const [token, name] of source.slice(0, caret).matchAll(callTokens)) {
    if (token === ')') parentheses.pop();
    else if (name || token === '(') parentheses.push(name?.toUpperCase());
  }
  return parentheses.findLast(Boolean);
}

function completionTokenAt(source, caret) {
  const beforeCaret = source.slice(0, caret);
  const match = /(?<![\p{L}\p{N}_.])\p{L}[\p{L}\p{N}_.]*$/u.exec(beforeCaret);
  if (!match) return;
  const start = match.index, previous = beforeCaret.slice(0, start).trimEnd().at(-1);
  if (previous && !'=,(+-*/^&<>'.includes(previous)) return;
  for (const token of beforeCaret.matchAll(callTokens)) {
    if (token.index + token[0].length > start) return;
  }
  const end = caret + /^[\p{L}\p{N}_.]*/u.exec(source.slice(caret))[0].length;
  const open = /^\s*\(/u.exec(source.slice(end))?.[0];
  return { name: match[0].toUpperCase(), start, end, caret, open };
}
const dateScopeCall = /\b(?:YEAR|WEEKNUM|NOW)\s*\(/iu;

function findNamedReference(items, name, label, displayNames) {
  const explicit = items.find(item => item.id === name || displayNames?.get(item.id) === name);
  if (explicit) return explicit;
  const byTitle = items.filter(item => item.title === name);
  if (byTitle.length > 1) throw Error(`${label}「${name}」存在重名，请从引用列表选择`);
  return byTitle[0];
}

function findPackedColumn(name, tables, display) {
  return resolveSmartPackedFormulaColumn(name,
    label => findNamedReference(tables, label, '数据表', display?.tableNames),
    (table, label) => findNamedReference(table.fields, label, '字段', display?.fieldNames.get(table.id)));
}

// The expression picker stores stable IDs. Typed WPS-style names are resolved
// once, leaving references intact when a field or its data table is renamed.
export function resolveSmartFormulaNames(source, tables, tableId, display, { resolveBareIds = false, bareScope = '#' } = {}) {
  const current = tables.find(table => table.id === tableId);
  let hasPackedColumn = false;
  const rewrite = (localScope, useBareIds) => source.replace(referencePattern, (match, quotedRangeTable, bareRangeTable, start, end, quotedTable, bareTable, remoteField, literal, scope, localField, legacyField) => {
    if (literal || legacyField) return match;
    if (start !== undefined) {
      const tableName = bareRangeTable ?? quotedRangeTable?.replaceAll("''", "'");
      const table = tableName === undefined ? current : findNamedReference(tables, tableName, '数据表', display?.tableNames);
      if (!table) throw Error(`公式引用的数据表不存在：${tableName ?? tableId}`);
      if (table.id !== tableId) throw Error('本行字段范围须引用当前数据表');
      const [first, last] = [start, end].map(name => {
        const field = findNamedReference(table.fields, name, '字段', display?.fieldNames.get(tableId));
        if (!field) throw Error(`公式引用的字段不存在：${name}`);
        return field.id;
      });
      return `[@[${first}]:[${last}]]`;
    }
    if (remoteField !== undefined) {
      const tableName = bareTable ?? quotedTable.replaceAll("''", "'");
      const table = findNamedReference(tables, tableName, '数据表', display?.tableNames);
      if (!table) throw Error(`公式引用的数据表不存在：${tableName}`);
      const field = findNamedReference(table.fields, remoteField, '字段', display?.fieldNames.get(table.id));
      if (!field) throw Error(`公式引用的字段不存在：${table.title}!${remoteField}`);
      return `${table.id}![${field.id}]`;
    }
    if (!current || !useBareIds && current.fields.some(field => field.id === localField)) return match;
    const field = findNamedReference(current.fields, localField, '字段', display?.fieldNames.get(tableId));
    if (field) return `[${scope || localScope}${field.id}]`;
    if (!scope) {
      const packed = findPackedColumn(localField, tables, display);
      if (packed) {
        hasPackedColumn = true;
        return `${packed.table.id}![${packed.field.id}]`;
      }
    }
    return match;
  });
  const resolved = rewrite(bareScope, resolveBareIds);
  return hasPackedColumn && bareScope === '#'
    ? resolveSmartBareCrossTableLookupKey(rewrite('', true)) ?? resolved : resolved;
}

function displayNamesFor(items, fieldNames = false) {
  const ids = new Set(items.map(item => item.id));
  const titles = new Map();
  for (const item of items) titles.set(item.title, (titles.get(item.title) ?? 0) + 1);
  const names = new Map();
  const reserved = new Set([...ids, ...titles.keys()]);
  for (const { id, title } of items) {
    const safeTitle = fieldNames ? title.replaceAll(']', '］').replace(/[\r\n]/g, ' ').replace(/^[@#]/, '') : title;
    const needsId = safeTitle !== title || titles.get(title) > 1 || ids.has(title) && (fieldNames || title !== id);
    let name = safeTitle;
    if (needsId) {
      name = `${safeTitle}（${id}）`;
      while (reserved.has(name)) name += '·';
      reserved.add(name);
    }
    names.set(id, name);
  }
  return names;
}

const quoteFormulaTable = name => /^[\p{L}\p{N}_-]+$/u.test(name) ? name : `'${name.replaceAll("'", "''")}'`;

function simpleParts(source, fields) {
  if (!source.trim()) return blankSimpleParts;
  try {
    const { tree } = parseSmartFormula(source);
    if (tree.type === 'binary' && Object.hasOwn(operators, tree.op)
      && tree.left.type === 'ref' && tree.right.type === 'ref'
      && fields.has(tree.left.value) && fields.has(tree.right.value)) {
      return [tree.left.value, tree.op, tree.right.value];
    }
  } catch { /* The advanced editor displays the parser's diagnostic. */ }
  return null;
}

export function formulaSettingsMarkup(field) {
  return `<div class="sd-formula-setting" data-formula hidden data-formula-field-id="${esc(field?.id)}">
    <input type="hidden" name="formula" value="${esc(field?.formula || '')}">
    <input type="hidden" name="formulaEditorMode" value="${esc(field?.formulaEditorMode || '')}">
    <output data-formula-preview hidden></output>
    <button type="button" data-formula-edit aria-haspopup="dialog" aria-expanded="false">编辑公式</button>
  </div>`;
}

export function readFormulaSettings(form) {
  if (form.querySelector('[data-formula-edit]').getAttribute('aria-expanded') === 'true') {
    throw Error('请先确定或取消公式编辑');
  }
  const { formula, formulaEditorMode } = form.elements;
  return { formula: formula.value, ...(formulaEditorMode.value ? { formulaEditorMode: formulaEditorMode.value } : {}) };
}

export function bindSmartFormulaSettings(form, { tables, tableId, prepareFormula, confirmFormula, formulaDraft, getWorkdayCalendar, saveWorkdayCalendar }) {
  const container = form.querySelector('[data-formula]');
  const button = container.querySelector('[data-formula-edit]');
  const input = form.elements.formula;
  const modeInput = form.elements.formulaEditorMode;
  const preview = container.querySelector('[data-formula-preview]');
  const currentTable = tables.find(table => table.id === tableId);
  const fields = (currentTable?.fields ?? []).filter(field => field.id !== container.dataset.formulaFieldId);
  const allTables = new Map(tables.map(table => [table.id, table]));
  const familyFor = tree => formulaResultFamily(tree,
    (id, sourceTableId) => allTables.get(sourceTableId ?? tableId)?.fields.find(field => field.id === id),
    name => groupsByFunction.get(name));
  let resultFamily;
  if (input.value) {
    try { resultFamily = familyFor(parseSmartFormula(input.value).tree); }
    catch { /* Existing invalid expressions can still be opened for repair. */ }
    updateFormulaFormatChoices(form, resultFamily);
  }
  const titles = new Map(fields.map(field => [field.id, field.title]));
  const simpleFields = fields.filter(field => simpleTypes.has(field.type));
  const simpleIds = new Set(simpleFields.map(field => field.id));
  const display = { tableNames: displayNamesFor(tables), fieldNames: new Map(tables.map(table => [table.id, displayNamesFor(table.fields, true)])) };
  const fieldLabel = field => display.fieldNames.get(tableId)?.get(field.id) ?? field.title;
  const fieldReference = (table, field, scope) => {
    const name = display.fieldNames.get(table.id).get(field.id);
    if (scope === 'table' || table.id !== tableId) return `${quoteFormulaTable(display.tableNames.get(table.id))}![${name}]`;
    return `[${scope === 'row' ? '@' : ''}${name}]`;
  };
  const fieldGroups = tables.map(table => {
    const local = table.id === tableId;
    return { table, local, entries: (local ? fields : table.fields).map(field => {
      const syntax = fieldReference(table, field, local ? 'row' : 'column');
      return {
        key: local ? `field:${field.id}` : `table:${table.id}:${field.id}`,
        label: field.title, displayName: display.fieldNames.get(table.id).get(field.id), tableTitle: table.title, scope: local ? 'row' : 'table',
        description: local ? '读取当前记录中的字段值。' : `读取「${table.title}」中该字段的全部值。`, syntax, insert: syntax,
      };
    }) };
  }).filter(group => group.entries.length);
  const functionGroups = new Map();
  for (const [name, group, description, syntax] of functions) {
    if (!functionGroups.has(group)) functionGroups.set(group, []);
    functionGroups.get(group).push({
      key: `function:${name}`, label: name, group, description, syntax, insert: `${name}()`, inCall: true,
      searchOnly: searchOnlyFunctions.has(name),
    });
  }
  const entries = [...fieldGroups.flatMap(group => group.entries), ...[...functionGroups.values()].flat()];

  function referenceDetails(quotedTable, bareTable, remoteField, scope, localField, legacyField) {
    try {
      if (remoteField !== undefined) {
        const table = findNamedReference(tables, bareTable ?? quotedTable.replaceAll("''", "'"), '数据表', display.tableNames);
        const field = table && findNamedReference(table.fields, remoteField, '字段', display.fieldNames.get(table.id));
        return field ? { table, field, scope: 'table' } : null;
      }
      const field = findNamedReference(currentTable?.fields ?? [], localField ?? legacyField, '字段', display.fieldNames.get(tableId));
      if (!field) {
        const packed = !scope && localField && findPackedColumn(localField, tables, display);
        return packed ? { ...packed, scope: 'table' } : null;
      }
      const column = scope === '#' || !scope && !legacyField && localField !== field.id;
      return { table: currentTable, field, scope: column ? 'column' : 'row' };
    } catch {
      return null;
    }
  }

  function displayFormula(source) {
    return source.replace(referencePattern, (match, _quotedRangeTable, _bareRangeTable, start, end, quotedTable, bareTable, remoteField, literal, scope, localField, legacyField) => {
      if (literal) return match;
      if (start !== undefined) {
        const names = display.fieldNames.get(tableId);
        return names?.has(start) && names.has(end)
          ? `${quoteFormulaTable(display.tableNames.get(tableId))}![@[${names.get(start)}]:[${names.get(end)}]]`
          : match;
      }
      const reference = referenceDetails(quotedTable, bareTable, remoteField, scope, localField, legacyField);
      return reference ? fieldReference(reference.table, reference.field, reference.scope) : match;
    });
  }

  function normalizePastedScopes(source) {
    try {
      if (/^\s*=?\s*XLOOKUP\s*\(/iu.test(source) && /\[[^\[\]\r\n]+![^\[\]\r\n]+\]/u.test(source)) {
        const resolved = resolveSmartFormulaNames(source, tables, tableId, display);
        if (resolved !== source && parseSmartFormula(resolved).tree.args?.[0]?.type === 'ref') return displayFormula(resolved);
      }
      if (/\b(?:COUNTIFS|COUNTA)\s*\(/iu.test(source)) {
        const bare = resolveSmartFormulaNames(source, tables, tableId, display, { resolveBareIds: true, bareScope: '' });
        const resolved = resolveSmartBareCountifsScopes(bare)
          ?? resolveSmartBareLinkCount(bare, id => fields.some(field => field.id === id && field.type === 'recordLink'));
        if (resolved) return displayFormula(resolved);
      }
      if (dateScopeCall.test(source)) {
        const bare = resolveSmartFormulaNames(source, tables, tableId, display, { resolveBareIds: true, bareScope: '' });
        const dateScopes = resolveSmartBareDateScopes(bare, id => fields.some(field => field.id === id && field.type === 'date'));
        if (dateScopes) return displayFormula(dateScopes);
      }
      if (!/^\s*=?\s*IFERROR\s*\(/iu.test(source)) return;
      const firstReference = source.matchAll(referencePattern).next().value;
      if (firstReference?.[9] !== '') return;
      const resolved = resolveSmartFormulaNames(source, tables, tableId, display, { resolveBareIds: true });
      const ratio = resolveSmartPriorRecordRatio(resolved, parseSmartFormula(resolved).tree);
      if (ratio) return displayFormula(ratio);
    } catch { /* The normal draft validator reports unresolved fields and syntax errors. */ }
  }

  function showPreview() {
    preview.hidden = !input.value;
    preview.title = input.value;
    preview.textContent = displayFormula(input.value);
  }

  button.addEventListener('click', () => {
    if (button.disabled || button.getAttribute('aria-expanded') === 'true') return;
    try { prepareFormula?.(); }
    catch (failure) {
      form.querySelector('[data-panel-error]').textContent = failure.message;
      return;
    }
    const templateDraft = formulaDraft;
    formulaDraft = undefined;
    const editingFormula = templateDraft?.formula ?? input.value;
    const editingMode = templateDraft?.formulaEditorMode ?? modeInput.value;
    const owner = form.ownerDocument;
    const dialog = owner.createElement('dialog');
    dialog.className = 'sd-formula-dialog';
    dialog.dataset.formulaEditor = '';
    const fieldOptions = '<option value="">选择一个字段</option>' + simpleFields.map(field => `<option value="${esc(field.id)}">${esc(fieldLabel(field))}</option>`).join('');
    const itemMarkup = entry => {
      const label = `${entry.scope === 'row' ? '@' : ''}${entry.displayName ?? entry.label}`;
      return `<button type="button" data-formula-item="${esc(entry.key)}">${esc(label)}${entry.scope === 'table' ? '<small>整列</small>' : ''}</button>`;
    };
    const tableMarkup = ({ table, local, entries }) => `<div data-formula-table="${esc(table.id)}">
      <button type="button" class="sd-formula-table-toggle" data-formula-table-toggle="${esc(table.id)}" aria-expanded="${local}">${esc(display.tableNames.get(table.id))}</button>
      <div class="sd-formula-table-fields" data-formula-table-fields ${local ? '' : 'hidden'}>${entries.map(itemMarkup).join('')}</div>
    </div>`;
    const fieldMarkup = fieldGroups.length ? `<section data-formula-group><h4>字段</h4>${fieldGroups.map(tableMarkup).join('')}</section>` : '';
    dialog.innerHTML = `<header><h3 data-formula-heading></h3><button type="button" data-formula-switch></button></header>
      <div class="sd-formula-simple" data-formula-simple>
        <select data-formula-left aria-label="左侧字段">${fieldOptions}</select>
        <select data-formula-operator aria-label="运算符"><option value="" disabled>选择运算符</option>${Object.entries(operators).map(([operator, label]) => `<option value="${operator}">${label}</option>`).join('')}</select>
        <select data-formula-right aria-label="右侧字段">${fieldOptions}</select>
      </div>
      <div class="sd-formula-advanced" data-formula-advanced hidden>
        <div class="sd-formula-expression-box">
          <span class="sd-formula-equals" data-formula-equals aria-hidden="true">=</span>
          <div class="sd-formula-expression-body">
            <div class="sd-formula-mirror" aria-hidden="true"><div data-formula-mirror-text></div></div>
            <textarea aria-label="公式" data-formula-expression rows="3" maxlength="${SMART_DOCUMENT_LIMITS.formula * (SMART_DOCUMENT_LIMITS.title + 3)}" spellcheck="false"></textarea>
            <div class="sd-formula-scope-buttons" data-formula-scope-buttons></div>
          </div>
          <code class="sd-formula-call-hint" data-formula-call-hint role="status" hidden></code>
        </div>
        <div class="sd-formula-reference">
          <div class="sd-formula-library">
            <input type="search" data-formula-search placeholder="搜索字段或函数" aria-label="搜索字段或函数" autocomplete="off">
            <div class="sd-formula-items" data-formula-items>${fieldMarkup}${[...functionGroups].map(([group, entries]) => `<section data-formula-group="${group}"><h4>${group}</h4>${entries.map(itemMarkup).join('')}</section>`).join('')}<p data-formula-no-results hidden>没有匹配的字段或函数</p></div>
          </div>
          <section class="sd-formula-help" data-formula-help aria-label="字段或函数用法" hidden><h4></h4><p></p>
            ${saveWorkdayCalendar ? '<button type="button" data-workday-calendar-open aria-haspopup="dialog" aria-expanded="false" hidden>自定义假期</button>' : ''}
            <span>用法</span><code></code></section>
        </div>
        <small class="sd-note">Ctrl+Enter 插入当前选项</small>
      </div>
      <p role="alert" class="sd-error sd-formula-error" data-formula-error></p>
      <footer><button type="button" data-formula-cancel data-action="panel-cancel">取消</button><button type="button" data-formula-confirm class="sd-primary">确定</button></footer>
      <div class="sd-formula-reference-menu" data-formula-reference-menu role="menu" aria-label="引用范围" hidden>
        ${scopeOptions.map(([scope, label, syntax]) => `<button type="button" data-formula-scope-choice="${scope}" role="menuitemradio" aria-checked="false"><span>${label}</span><small>语法：${syntax}</small></button>`).join('')}
      </div>`;
    (form.closest('.sd-panel') || form.parentElement).append(dialog);
    const get = selector => dialog.querySelector(selector);
    const textarea = get('[data-formula-expression]'), search = get('[data-formula-search]');
    const callHint = get('[data-formula-call-hint]');
    const mirrorText = get('[data-formula-mirror-text]'), scopeButtons = get('[data-formula-scope-buttons]');
    const scopeMenu = get('[data-formula-reference-menu]'), scopeChoices = [...scopeMenu.querySelectorAll('button')];
    const simple = get('[data-formula-simple]'), advanced = get('[data-formula-advanced]');
    const heading = get('[data-formula-heading]'), toggle = get('[data-formula-switch]');
    const controls = ['left', 'operator', 'right'].map(part => get(`[data-formula-${part}]`));
    const error = get('[data-formula-error]'), help = get('[data-formula-help]');
    const workdayCalendar = get('[data-workday-calendar-open]');
    const items = [...dialog.querySelectorAll('[data-formula-item]')];
    const entriesByKey = new Map(entries.map(entry => [entry.key, entry]));
    const groupNodes = [...dialog.querySelectorAll('[data-formula-table]')];
    const library = get('[data-formula-items]');
    const libraryGroups = [...library.querySelectorAll('[data-formula-group]')];
    const functionSections = libraryGroups.filter(group => group.dataset.formulaGroup);
    const sortedFunctions = functionSections.map(section => [...section.querySelectorAll('[data-formula-item]')]
      .sort((a, b) => a.dataset.formulaItem.localeCompare(b.dataset.formulaItem, 'en')));
    const textSection = functionSections.find(section => section.dataset.formulaGroup === '文本函数');
    const numberSection = functionSections.find(section => section.dataset.formulaGroup === '数值函数');
    const noResults = get('[data-formula-no-results]');
    const expandedTables = new Set([tableId]);
    const searchOverrides = new Map();
    let activeItem, visibleItems = [], mode;
    let simpleOriginal = editingFormula, originalParts = simpleParts(simpleOriginal, simpleIds);
    let originalAdvanced, originalDisplay, leadingEquals;
    let draftReferences = [], activeReference = null;
    let completionToken;

    function setError(message = '') {
      error.textContent = message;
      textarea.setAttribute('aria-invalid', String(Boolean(message)));
    }
    function validate(source) {
      try {
        const resolved = resolveSmartFormulaNames(source, tables, tableId, display);
        const { references, columns, rowRanges } = parseSmartFormula(resolved);
        const missing = references.find(id => !titles.has(id));
        if (missing) {
          if (missing === container.dataset.formulaFieldId) throw Error('公式不能引用自己的字段');
          throw Error(`公式引用的字段不存在：${missing}`);
        }
        for (const reference of columns) {
          const sourceTable = allTables.get(reference.tableId ?? tableId);
          if (sourceTable?.id === tableId && reference.fieldId === container.dataset.formulaFieldId) throw Error('公式不能引用自己的字段');
          if (!sourceTable?.fields.some(field => field.id === reference.fieldId)) throw Error(`公式引用的整列字段不存在：${reference.fieldId}`);
        }
        for (const range of rowRanges) {
          const fields = smartFormulaRowRangeFields(currentTable?.fields ?? [], range);
          if (fields.some(field => field.id === container.dataset.formulaFieldId)) throw Error('公式不能引用自己的字段');
        }
        setError();
        return resolved;
      } catch (failure) {
        setError(failure.message);
        return null;
      }
    }
    function selectItem(item, scroll = false) {
      activeItem?.removeAttribute('aria-current');
      activeItem = item;
      help.hidden = !item;
      if (!item) return;
      item.setAttribute('aria-current', 'true');
      const entry = entriesByKey.get(item.dataset.formulaItem);
      if (workdayCalendar) workdayCalendar.hidden = entry.key !== 'function:NETWORKDAYS.PLUS';
      help.querySelector('h4').textContent = entry.label;
      help.querySelector('p').textContent = entry.description;
      help.querySelector('code').textContent = entry.syntax;
      if (scroll) item.scrollIntoView({ block: 'nearest' });
    }
    function filterEntries(resetSelection = false) {
      const query = (completionToken?.name ?? search.value.trim()).toLocaleLowerCase('zh-CN');
      for (const item of items) {
        const { key, label, displayName = '', group = '', tableTitle = '', scope, searchOnly } = entriesByKey.get(item.dataset.formulaItem);
        const name = label.toLocaleLowerCase('zh-CN');
        if (searchOnly) item.hidden = name !== query;
        else if (completionToken) {
          item.hidden = scope ? scope !== 'row' || ![name, displayName.toLocaleLowerCase('zh-CN')].some(value => value.startsWith(query))
            : !name.startsWith(query);
        } else {
          item.hidden = !`${label} ${displayName} ${group} ${tableTitle} ${key.slice(key.indexOf(':') + 1)}`.toLocaleLowerCase('zh-CN').includes(query);
        }
      }
      for (const group of groupNodes) {
        const id = group.dataset.formulaTable;
        const expanded = query ? searchOverrides.get(id) ?? true : expandedTables.has(id);
        group.hidden = !group.querySelector('[data-formula-item]:not([hidden])');
        group.querySelector('[data-formula-table-toggle]').setAttribute('aria-expanded', String(expanded));
        group.querySelector('[data-formula-table-fields]').hidden = !expanded;
      }
      for (const group of libraryGroups) group.hidden = !group.querySelector('[data-formula-item]:not([hidden])');
      visibleItems = [...library.querySelectorAll('[data-formula-item]')].filter(item => !item.closest('[hidden]'));
      noResults.hidden = items.some(item => !item.hidden);
      const exact = visibleItems.find(item => entriesByKey.get(item.dataset.formulaItem).label.toLocaleLowerCase('zh-CN') === query);
      selectItem(exact ?? (!resetSelection && visibleItems.includes(activeItem) ? activeItem : visibleItems[0]));
    }

    function advancedSource() {
      return textarea.value === originalDisplay ? originalAdvanced : `${leadingEquals ? '=' : ''}${textarea.value}`;
    }

    function setAdvancedSource(source) {
      originalAdvanced = source;
      leadingEquals = /^\s*=/.test(source);
      originalDisplay = displayFormula(source.replace(/^\s*=/, ''));
      textarea.value = originalDisplay;
    }

    function positionScopeMenu() {
      if (!activeReference) return;
      const anchor = activeReference.control.getBoundingClientRect();
      const bounds = dialog.getBoundingClientRect();
      const width = scopeMenu.offsetWidth, height = scopeMenu.offsetHeight;
      const left = Math.max(4, Math.min(dialog.clientWidth - width - 4, anchor.left - bounds.left));
      const below = anchor.bottom - bounds.top + 2;
      const top = below + height <= dialog.clientHeight ? below : Math.max(4, anchor.top - bounds.top - height - 2);
      scopeMenu.style.left = `${left + dialog.scrollLeft}px`;
      scopeMenu.style.top = `${top + dialog.scrollTop}px`;
    }

    function closeScopeMenu(restoreFocus = false) {
      if (!activeReference) return;
      activeReference.control.setAttribute('aria-expanded', 'false');
      activeReference = null;
      scopeMenu.hidden = true;
      if (restoreFocus) textarea.focus({ preventScroll: true });
    }

    function positionReferenceControls() {
      if (mode !== 'advanced') return;
      mirrorText.style.width = `${textarea.clientWidth}px`;
      mirrorText.style.transform = `translate(${-textarea.scrollLeft}px, ${-textarea.scrollTop}px)`;
      const bounds = textarea.getBoundingClientRect();
      for (const { chip, control } of draftReferences) {
        if (!control) continue;
        const last = Array.from(chip.getClientRects()).at(-1);
        control.hidden = !(last && last.bottom <= bounds.bottom - 12 && last.bottom >= bounds.top + 7);
        if (control.hidden) continue;
        control.style.left = `${Math.max(0, Math.min(last.right - bounds.left - 13, textarea.clientWidth - 15))}px`;
        control.style.top = `${last.bottom - bounds.top + 1}px`;
      }
      if (activeReference?.control.hidden) closeScopeMenu(true);
      else positionScopeMenu();
    }

    function showScopeMenu(reference) {
      positionReferenceControls();
      if (reference.control.hidden) return;
      if (activeReference === reference) { closeScopeMenu(true); return; }
      closeScopeMenu();
      activeReference = reference;
      reference.control.setAttribute('aria-expanded', 'true');
      scopeMenu.hidden = false;
      for (const choice of scopeChoices) choice.setAttribute('aria-checked', String(choice.dataset.formulaScopeChoice === reference.scope));
      positionScopeMenu();
      scopeChoices.find(choice => choice.dataset.formulaScopeChoice === reference.scope)?.focus({ preventScroll: true });
    }

    function drawReferences() {
      closeScopeMenu();
      const text = textarea.value;
      const mirror = owner.createDocumentFragment(), controls = owner.createDocumentFragment();
      draftReferences = [];
      let offset = 0;
      for (const match of text.matchAll(referencePattern)) {
        const [source, , , rangeStart, , quotedTable, bareTable, remoteField, literal, scope, localField, legacyField] = match;
        if (literal) continue;
        const details = rangeStart === undefined ? referenceDetails(quotedTable, bareTable, remoteField, scope, localField, legacyField) : { scope: 'range' };
        if (!details) continue;
        const start = match.index, end = start + source.length;
        mirror.append(text.slice(offset, start));
        const chip = owner.createElement('span');
        chip.dataset.formulaReferenceChip = details.scope;
        chip.textContent = source;
        mirror.append(chip);
        const reference = { ...details, chip, start, end };
        draftReferences.push(reference);
        if (details.scope === 'row' || details.scope === 'column') {
          const control = owner.createElement('button');
          control.type = 'button';
          control.dataset.formulaScopeButton = details.scope;
          control.setAttribute('aria-label', `切换 ${source} 的引用范围`);
          control.setAttribute('aria-haspopup', 'menu');
          control.setAttribute('aria-expanded', 'false');
          control.title = '引用范围（Alt+↓）';
          control.addEventListener('click', () => showScopeMenu(reference));
          controls.append(control);
          reference.control = control;
        }
        offset = end;
      }
      mirror.append(text.slice(offset));
      mirrorText.replaceChildren(mirror);
      scopeButtons.replaceChildren(controls);
      positionReferenceControls();
    }

    function showCallHint() {
      const name = !completionToken && owner.activeElement === textarea && textarea.selectionStart === textarea.selectionEnd
        ? enclosingFunction(textarea.value, textarea.selectionStart) : undefined;
      const signature = signatures.get(name) ?? '';
      callHint.hidden = !signature;
      if (callHint.textContent !== signature) callHint.textContent = signature;
    }

    function setCompletion(token) {
      if (!token && !completionToken) return;
      if (Boolean(token) !== Boolean(completionToken)) {
        if (token) {
          functionSections.forEach((section, index) => section.append(...sortedFunctions[index]));
          library.insertBefore(numberSection, textSection);
        } else {
          for (const item of items) item.parentElement.append(item);
          for (const group of libraryGroups) library.insertBefore(group, noResults);
        }
      }
      completionToken = token;
      filterEntries(true);
    }

    function updateDraft({ validateDraft = true, stripEquals = true } = {}) {
      const marker = validateDraft && stripEquals && /^\s*=/.exec(textarea.value);
      if (marker) {
        leadingEquals = true;
        textarea.setRangeText('', 0, marker[0].length, 'preserve');
      }
      drawReferences();
      if (!validateDraft) return;
      const token = owner.activeElement === textarea && textarea.selectionStart === textarea.selectionEnd
        ? completionTokenAt(textarea.value, textarea.selectionStart) : undefined;
      setCompletion(token);
      showCallHint();
      if ((!completionToken || !visibleItems.length) && textarea.value.trim()) validate(advancedSource());
      else setError();
    }

    function replaceDraftText(text, start, end) {
      textarea.focus({ preventScroll: true });
      textarea.setSelectionRange(start, end);
      // In Chromium this participates in the same undo history as typing.
      if (owner.execCommand?.('insertText', false, text)) return;
      textarea.setRangeText(text, start, end, 'end');
      updateDraft();
    }

    function insert(item) {
      if (!item) return;
      const entry = entriesByKey.get(item.dataset.formulaItem);
      const { start = textarea.selectionStart, end = textarea.selectionEnd, open } = completionToken ?? {};
      const existingCall = entry.inCall && open;
      const replacement = existingCall ? entry.label : entry.insert;
      if (textarea.value.length - (end - start) + replacement.length > textarea.maxLength) {
        setError(`公式最多可输入 ${textarea.maxLength} 个字符`);
        return;
      }
      setCompletion();
      replaceDraftText(replacement, start, end);
      const position = existingCall ? start + replacement.length + open.length
        : textarea.selectionStart - Number(Boolean(entry.inCall));
      textarea.setSelectionRange(position, position);
      setCompletion();
      showCallHint();
    }
    function showMode(nextMode) {
      setCompletion();
      mode = dialog.dataset.formulaMode = nextMode;
      const simpleMode = mode === 'simple';
      simple.hidden = !simpleMode;
      advanced.hidden = simpleMode;
      heading.textContent = simpleMode ? '简易运算' : '高级函数运算';
      dialog.setAttribute('aria-label', heading.textContent);
      toggle.textContent = simpleMode ? '进入高级函数编辑' : '进入简易运算';
      setError();
      if (simpleMode) controls.forEach((control, index) => { control.value = originalParts[index]; });
      else { filterEntries(); drawReferences(); }
      (simpleMode ? controls[0] : textarea).focus();
    }
    function simpleSource() {
      const values = controls.map(control => control.value);
      if (values.every((value, index) => value === originalParts[index])) return simpleOriginal;
      const [left, operator, right] = values;
      return left || right ? `${left ? `[${left}]` : ''} ${operator} ${right ? `[${right}]` : ''}` : '';
    }
    function switchMode() {
      if (mode === 'simple') {
        const source = simpleSource();
        if (confirmFormula && editingFormula && !controls.every((control, index) => control.value === originalParts[index])) {
          const savedParts = simpleParts(editingFormula, simpleIds);
          if (!savedParts || !controls.every((control, index) => control.value === savedParts[index])) {
            setError(pendingModeChange);
            return;
          }
        }
        setAdvancedSource(source || originalAdvanced);
        showMode('advanced');
        textarea.setSelectionRange(textarea.value.length, textarea.value.length);
        return;
      }
      let parts, source;
      try {
        source = resolveSmartFormulaNames(advancedSource(), tables, tableId, display);
        parts = simpleParts(source, simpleIds);
      } catch { /* The current expression cannot be represented by the simple editor. */ }
      if (confirmFormula && editingFormula && source !== undefined && source !== editingFormula) {
        setError(parts ? pendingModeChange : `此表达式不能用两个字段的四则运算表示。${pendingModeChange}`);
        return;
      }
      if (source === editingFormula && (editingMode === 'advanced' || !parts)) {
        simpleOriginal = '';
        originalParts = blankSimpleParts;
        showMode('simple');
        return;
      }
      if (!parts) { setError('此表达式不能用两个字段的四则运算表示'); return; }
      simpleOriginal = source;
      originalParts = parts;
      showMode('simple');
    }
    function dismiss() {
      resize.disconnect();
      dialog.close();
      dialog.remove();
      button.setAttribute('aria-expanded', 'false');
      const focus = button.disabled ? form.closest('.sd-panel')?.querySelector('[data-action="panel-cancel"]') : button;
      focus?.focus({ preventScroll: true });
    }
    function confirm() {
      if (button.disabled) return;
      if (mode === 'simple' && (!controls[0].value || !controls[2].value)) { setError('请选择两个运算字段'); return; }
      if (mode === 'simple' && !controls[1].value) { setError('请选择运算符号'); return; }
      const source = mode === 'advanced' && !textarea.value.trim()
        ? '' : validate(mode === 'simple' ? simpleSource() : advancedSource());
      if (source === null) return;
      if (input.value === source && (mode === 'advanced' || modeInput.value === mode)) { dismiss(); return; }
      const unchangedTemplate = templateDraft && source === editingFormula && mode === 'advanced';
      const savedMode = source ? (unchangedTemplate && editingMode || mode) : '';
      const nextFamily = source ? familyFor(parseSmartFormula(source).tree) : 'default';
      const resetIncompatible = !input.value || nextFamily !== resultFamily;
      let bubbles = true;
      try {
        if (confirmFormula) bubbles = confirmFormula({
          source, previous: input.value, mode: savedMode, previousMode: modeInput.value, family: nextFamily, resetIncompatible, templateDraft,
        });
      } catch (failure) {
        setError(failure.message);
        return;
      }
      dismiss();
      updateFormulaFormatChoices(form, nextFamily, resetIncompatible);
      resultFamily = nextFamily;
      input.value = source;
      modeInput.value = savedMode;
      showPreview();
      input.dispatchEvent(new owner.defaultView.Event('input', { bubbles }));
    }

    toggle.addEventListener('click', switchMode);
    workdayCalendar?.addEventListener('click', () => {
      if (button.disabled || workdayCalendar.hidden || workdayCalendar.getAttribute('aria-expanded') === 'true') return;
      openSmartWorkdayCalendar(dialog, workdayCalendar, { calendar: getWorkdayCalendar?.(), save: saveWorkdayCalendar });
    });
    get('[data-formula-confirm]').addEventListener('click', confirm);
    get('[data-formula-cancel]').addEventListener('click', event => { event.stopPropagation(); dismiss(); });
    dialog.addEventListener('cancel', event => { event.preventDefault(); dismiss(); });
    simple.addEventListener('input', () => setError());
    search.addEventListener('input', () => { searchOverrides.clear(); filterEntries(); });
    textarea.addEventListener('focus', showCallHint);
    textarea.addEventListener('blur', () => { setCompletion(); showCallHint(); });
    textarea.addEventListener('selectionchange', () => {
      if (completionToken && (textarea.selectionStart !== completionToken.caret || textarea.selectionEnd !== completionToken.caret)) setCompletion();
      showCallHint();
    });
    textarea.addEventListener('compositionstart', () => setCompletion());
    textarea.addEventListener('input', event => updateDraft({ validateDraft: !event.isComposing }));
    textarea.addEventListener('compositionend', () => updateDraft());
    textarea.addEventListener('paste', event => {
      if (textarea.selectionStart !== 0) return;
      const clipboard = event.clipboardData?.getData('text/plain') ?? '';
      const normalized = textarea.selectionEnd === textarea.value.length ? normalizePastedScopes(clipboard) : undefined;
      const text = normalized ?? clipboard;
      const marker = /^\s*=/.exec(text);
      if (!marker && !normalized) return;
      event.preventDefault();
      if (marker) leadingEquals = true;
      const body = text.slice(marker?.[0].length ?? 0).replace(/\r\n?/g, '\n');
      if (!/^\s*=/.test(body)) replaceDraftText(body, 0, textarea.selectionEnd);
      else {
        textarea.setRangeText(body, 0, textarea.selectionEnd, 'end');
        updateDraft({ stripEquals: false });
      }
    });
    textarea.addEventListener('scroll', positionReferenceControls);
    dialog.addEventListener('scroll', positionScopeMenu);
    dialog.addEventListener('pointerdown', event => {
      if (activeReference && !event.target.closest('[data-formula-reference-menu], [data-formula-scope-button]')) closeScopeMenu();
    });
    scopeMenu.addEventListener('click', event => {
      const choice = event.target.closest('[data-formula-scope-choice]');
      if (!choice || !activeReference) return;
      const { table, field, scope, start, end } = activeReference;
      const next = choice.dataset.formulaScopeChoice;
      closeScopeMenu(true);
      if (next !== scope) replaceDraftText(fieldReference(table, field, next), start, end);
    });
    library.addEventListener('mousedown', event => {
      if (completionToken && event.target.closest('[data-formula-item]')) event.preventDefault();
    });
    library.addEventListener('focusin', event => { if (event.target.matches('[data-formula-item]')) selectItem(event.target); });
    library.addEventListener('pointerover', event => {
      const item = event.target.closest('[data-formula-item]');
      if (item && item !== activeItem) selectItem(item);
    });
    library.addEventListener('click', event => {
      const tableToggle = event.target.closest('[data-formula-table-toggle]');
      if (tableToggle) {
        const id = tableToggle.dataset.formulaTableToggle;
        const expand = tableToggle.getAttribute('aria-expanded') === 'false';
        if (search.value.trim()) searchOverrides.set(id, expand);
        else if (expand) expandedTables.add(id);
        else expandedTables.delete(id);
        filterEntries();
        return;
      }
      const item = event.target.closest('[data-formula-item]');
      if (item) { selectItem(item); insert(item); }
    });
    dialog.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        if (activeReference) closeScopeMenu(true);
        else dismiss();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') event.preventDefault();
      if (mode !== 'advanced') return;
      if (activeReference && scopeMenu.contains(event.target)) {
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          event.preventDefault();
          scopeChoices.find(choice => choice !== event.target)?.focus();
        }
        return;
      }
      if (event.target === textarea && event.altKey && event.key === 'ArrowDown') {
        const position = textarea.selectionStart;
        const reference = draftReferences.find(item => item.control && item.start <= position && position <= item.end);
        if (reference) { event.preventDefault(); showScopeMenu(reference); return; }
      }
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey || event.target === search)) {
        event.preventDefault();
        insert(activeItem);
      }
      const navigatingCompletion = event.target === textarea && completionToken
        && !event.altKey && !event.shiftKey && !event.ctrlKey && !event.metaKey;
      if ((event.target === search || navigatingCompletion) && ['ArrowUp', 'ArrowDown'].includes(event.key) && visibleItems.length) {
        event.preventDefault();
        const index = visibleItems.indexOf(activeItem), delta = event.key === 'ArrowDown' ? 1 : -1;
        selectItem(visibleItems[(index + delta + visibleItems.length) % visibleItems.length], true);
      }
    });

    setAdvancedSource(editingFormula);
    const resize = new ResizeObserver(() => {
      if (!dialog.isConnected) resize.disconnect();
      else positionReferenceControls();
    });
    resize.observe(textarea);
    resize.observe(dialog);
    button.setAttribute('aria-expanded', 'true');
    dialog.showModal();
    showMode('advanced');
  });
  showPreview();
}
