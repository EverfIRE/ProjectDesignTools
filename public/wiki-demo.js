import {createWorkbook} from './core/spreadsheet.js';
import {defaultPlot,plotTemplate} from './core/plot.js';
import {WEBGL_GALAXY_EXAMPLE} from './webgl-examples.js';
import {createPage,createBlock} from './core/wiki.js';
import {createTemplate} from './core/graph.js';

const block=(id,type,options)=>createBlock(type,{id,...options});
const heading=(id,content)=>block(id,'heading',{content});
const text=(id,content,options={})=>block(id,'markdown',{content,...options});
const link=(id,pageId,span=6)=>block(id,'pageLink',{pageId,span});
export function demoPages(){
 const now=new Date().toISOString();
 const workbook=createWorkbook();workbook.sheets[0].name='项目计划';workbook.sheets[0].rowCount=30;workbook.sheets[0].columnCount=8;workbook.sheets[0].cells={A1:{value:'任务',style:{bold:true,fillColor:'#e4efe6'}},B1:{value:'数量',style:{bold:true,fillColor:'#e4efe6'}},C1:{value:'单价',style:{bold:true,fillColor:'#e4efe6'}},D1:{value:'小计',style:{bold:true,fillColor:'#e4efe6'}},A2:{value:'原型设计'},B2:{value:3},C2:{value:500},D2:{value:null,formula:'=B2*C2'},A3:{value:'内容整理'},B3:{value:5},C3:{value:200},D3:{value:null,formula:'=B3*C3'},C5:{value:'合计'},D5:{value:null,formula:'=SUM(D2:D3)'}};
 const plot=defaultPlot();plot.title='阻尼振动';plot.expressions=[{id:'curve_1',label:'位移',expression:'a * exp(-b*x) * sin(w*x)',color:'#26785b',visible:true}];plot.parameters=[{name:'a',min:0,max:3,step:0.1,value:1},{name:'b',min:0,max:1,step:0.05,value:0.15},{name:'w',min:0.5,max:5,step:0.1,value:2}];plot.xMin=0;plot.xMax=12;
 const make=(id,title,options)=>createPage(title,{id,createdAt:now,updatedAt:now,...options});
 return [
 make('guide','项目指南',{icon:'📖',summary:'页面编辑、资料组织与项目协作。',cover:'sage',order:0,tags:['入门','协作'],blocks:[
  block('guide_tip','callout',{content:'这组示例页面可直接编辑。点击「编辑此页」修改内容，点击「完成编辑」返回阅读。',tone:'success'}),
  heading('guide_h1','项目资料与图表'),text('guide_intro','在项目中管理页面、图表、图片和视频。页面支持标题、摘要、标签、层级与相互引用。\n\n图表可在画布中编辑，也可使用 Mermaid 源码。页面内的图表引用会随原图更新。'),
  block('guide_image','image',{url:'/assets/knowledge-overview.png',alt:'项目资料编辑、连接与阅读示意图',caption:'页面、图表与媒体的组织示例。'}),
  heading('guide_h2','使用指南'),link('guide_link1','quickstart'),link('guide_link2','collaboration'),
  heading('guide_h3','操作步骤'),text('guide_steps','1. **创建页面**：为一个主题建立独立入口，并补充摘要与标签。\n2. **添加内容**：插入文字、提示、图片、动态图、视频或图表。\n3. **组织层级**：把有关联的页面放在同一个父页面下。\n4. **建立链接**：输入 `[[页面标题]]` 或插入页面链接卡片。\n5. **邀请伙伴**：创建局域网项目，分别分享编辑或阅读入口。'),
  block('guide_link3','pageLink',{pageId:'system'})
 ]}),
 make('quickstart','新成员入门',{icon:'🌱',parentId:'guide',order:0,cover:'sage',summary:'查找资料、收藏页面与查看图表。',tags:['入门'],blocks:[
  heading('quick_h1','阅读操作'),text('quick_intro','**浏览与搜索。** 左侧页面树显示项目资料的层级；顶部搜索支持标题、标签和正文。\n\n**页面可以收藏。** 点击星标后，可以从左侧「我的收藏」重新找到它。收藏和最近阅读记录保存在你当前的浏览器。\n\n**查看图表。** 页面内图表引用项目中的图文档；编辑者打开图形工作台修改后，这里会显示最新内容。'),
  heading('quick_h2','建议阅读顺序'),link('quick_link1','system'),link('quick_link2','collaboration'),link('quick_link3','media'),link('quick_link4','decisions'),
  block('quick_note','callout',{content:'阅读者可搜索、收藏、查看媒体和复制页面链接。点击「编辑此页」后，需要输入编辑密码才能修改。',tone:'info'})
 ]}),
 make('collaboration','协作与编辑',{icon:'🤝',parentId:'guide',order:1,cover:'blue',summary:'加入项目、编辑内容块与处理同步冲突。',tags:['协作','操作指南'],blocks:[
  heading('collab_h1','创建与加入项目'),text('collab_start','在运行服务的电脑上创建协作项目，设置编辑密码；需要只读访问时，可以同时设置阅读密码。伙伴通过这台电脑的局域网 IP 打开络简，输入项目编号、密码和昵称。\n\n新建工程时选择本地或服务器保存。在工作空间中可将现有工程连同媒体迁移到另一端。首次打开显示独立示例工程，示例也可以删除或手动恢复。'),
  block('collab_diagram','diagram',{docId:'welcome',caption:'图表直接引用已有图文档。编辑画布后，页面内的图形一起更新。'}),
  heading('collab_h2','页面排版'),text('collab_blocks','- 点击 **添加内容**，选择正文、标题、图片、GIF、视频、图表或页面链接。\n- 拖动块左上角的六点手柄调整顺序，也可以使用上移、下移按钮。\n- 在右侧选择整行、半行或三分之一，组合成双栏与三栏。\n- 双击原文直接修改。右侧面板支持加粗、列表、引用、链接和代码，也可切换到 Markdown 源码。\n- 切换到阅读视图，所有编辑控件会收起。'),
  block('collab_conflict','callout',{content:'同一内容块的文字发生并发冲突时，你的草稿会留在本机，可以查看并另存为新块。请留意底部的保存和连接状态。',tone:'warning'}),
  heading('collab_h3','数据在哪里'),text('collab_data','共享页面和图表保存在服务电脑的 `data/` 目录。上传的媒体保存在同一数据目录下的独立资源文件夹中。通过「下载项目」保存包含媒体的 ZIP 备份；「导入项目 ZIP」可将其恢复为新项目，并设置新密码。JSON 只保存内容和媒体引用。迁移服务时，请停止服务后复制整个 `data/`。')
 ]}),
 make('system','方案与关系',{icon:'🧩',order:1,cover:'blue',summary:'系统结构、依赖关系与方案记录模板。',tags:['设计','图表'],blocks:[
  block('system_note','callout',{content:'示例图表可在页面编辑状态下打开画布修改。页面和图表共享同一项目数据。',tone:'info'}),
  heading('system_h1','任务依赖图'),text('system_intro','下方展示项目内的任务依赖图。进入页面编辑状态后，点击图表右上角的 **编辑图表** 打开画布。\n\n节点、连线方向与连接点都可以单独调整。'),
  block('system_diagram','diagram',{docId:'dependencies',caption:'任务依赖关系示例。'}),
  heading('system_h2','记录一个方案'),text('system_table','| 事项 | 要写清楚的内容 |\n| --- | --- |\n| 目标 | 希望解决什么问题，怎样判断有效 |\n| 约束 | 时间、资源、依赖和兼容范围 |\n| 方案 | 核心结构、处理流程和关键取舍 |\n| 验证 | 已验证的结果与仍待确认的部分 |'),
  heading('system_h3','相关资料'),link('system_link1','decisions'),link('system_link2','media')
 ]}),
 make('media','图文与媒体',{icon:'🖼️',order:2,cover:'amber',summary:'图片、GIF 与视频的上传和查看方式。',tags:['媒体','操作指南'],blocks:[
  text('media_intro','这些示例媒体随应用一同提供，断开外网也能查看。在本地或服务器工程中，你可以上传自己的 PNG、JPEG、WebP、GIF、MP4、WebM 或 Ogg 文件。'),
  heading('media_h1','图片与 GIF 并排展示'),
  block('media_image','image',{span:6,url:'/assets/knowledge-overview.png',alt:'项目资料工作流示意图',caption:'图片：点击可放大查看。'}),
  block('media_gif','image',{span:6,url:'/assets/collaboration-flow.gif',alt:'信息在编辑、保存和阅读之间流动的动态图',caption:'GIF：变化过程直接在页面中播放。'}),
  heading('media_h2','视频播放'),block('media_video','video',{url:'/assets/collaboration-flow.mp4',caption:'视频：支持播放、暂停、音量与进度拖动。这个示例没有音轨。'}),
  block('media_tip','callout',{content:'上传的资源保存在当前工程中。服务器工程的阅读者也能查看已上传媒体。直接粘贴媒体地址时，外部文件需要在阅读者的网络中可访问。',tone:'neutral'})
 ]}),
 make('decisions','决策记录',{icon:'📝',order:3,cover:'rose',summary:'记录问题、备选方案、决定与后续行动。',tags:['决策','模板'],blocks:[
  heading('decision_h1','记录方式'),text('decision_intro','每项决策可使用独立页面，记录问题、备选方案、结论和行动，并链接到相关资料。'),
  heading('decision_h2','记录模板'),text('decision_table','| 项目 | 内容 |\n| --- | --- |\n| 问题 | 当前需要做出的决定 |\n| 选项 | 考虑过的方案与各自代价 |\n| 结论 | 选定的方案与判断依据 |\n| 后续行动 | 负责人、验证方式和下一步 |'),
  block('decision_callout','callout',{content:'**示例结论：** 将流程图与步骤说明放在同一页面，负责人在流程变更后同时更新两者。',tone:'success'}),
  text('decision_links','相关资料：[[system|方案与关系]] · [[collaboration|协作与编辑]]'),
  heading('decision_h3','后续行动'),text('decision_tasks','- [ ] 整理项目现有资料\n- [ ] 为关键流程添加关系图\n- [ ] 邀请一位伙伴试读并反馈')
 ]}),
 make('spreadsheets','表格与计算',{icon:'📊',order:4,cover:'blue',summary:'项目计划、公式与 Excel / WPS 文件。',tags:['表格','示例'],blocks:[text('sheet_intro','点击「编辑此页」，选择表格后打开「编辑电子表格」。可批量粘贴单元格、调整格式、管理工作表，也可导入 Excel / WPS 文件或导出 .xlsx。'),block('demo_sheet','spreadsheet',{workbook})]}),
 make('formula_lab','公式实验',{icon:'📈',order:5,cover:'sage',summary:'通过参数与公式调试函数曲线。',tags:['公式','示例'],blocks:[text('plot_intro','拖动参数滑块查看曲线变化，或打开「调试」修改表达式与范围。阅读时的调整只影响当前视图；编辑者可以在「编辑公式绘图」中保存默认配置。'),block('demo_plot','plot',{plot})]}),
 make('dynamic_examples','动态绘图与 WebGL',{order:6,cover:'blue',summary:'用可调参数观察波的叠加和星系旋转。',tags:['函数','WebGL','示例'],blocks:[
  heading('waves_h1','双波源干涉'),
  text('waves_intro','播放 phase 观察波阵面变化。gap 控制波源间距，k 控制波数，amp 控制振幅。橙线是 y = 0 的剖面。拖动切换观察角度，滚轮缩放。'),
  block('demo_wave_interference','plot',{plot:plotTemplate('interference')}),
  heading('galaxy_h1','粒子星系'),
  text('galaxy_intro','运行后拖动旋转、滚轮缩放。可以调节星系转速，暂停后仍可调整视角。'),
  block('demo_galaxy','webgl',{content:WEBGL_GALAXY_EXAMPLE,language:'javascript',caption:'粒子星系'}),
 ]}),
 make('operations','运行与维护',{icon:'🛠️',parentId:'guide',order:2,cover:'slate',summary:'局域网运行、项目备份与版本升级。',tags:['部署','操作指南'],blocks:[
  heading('ops_h1','在局域网中运行'),text('ops_start','运行 `start.bat`（Windows）或 `./start.sh`（macOS / Linux）。首次访问需在设备上信任启动日志所列的本机证书，再打开 `https://localhost:3210`。其他设备使用服务器的局域网 IP 访问，设备之间需允许 TCP 3210 连接。\n\n运行应用需要 Node.js 22 或更新版本。发行包已经携带浏览器渲染与协作运行依赖。'),
  heading('ops_h2','备份和升级'),text('ops_backup','1. 等待界面显示所有修改已保存。\n2. 停止服务，备份整个 `data/` 文件夹。\n3. 解压新版本，将原 `data/` 放到新版本相同位置。\n4. 启动新服务，使用原项目编号和密码重新加入。\n\n「下载项目」提供包含项目媒体的 ZIP 备份；JSON 导出不包含图片和视频文件。'),
  block('ops_boundary','callout',{content:'HTTPS 加密设备与服务端之间的连接。项目密码负责授权，只读密码与编辑密码可按不同使用者分开发放。',tone:'neutral'})
 ]})
 ];
}
export function createDemoProject(){const now=new Date().toISOString();return{id:'local',name:'示例工程',revision:0,createdAt:now,updatedAt:now,pages:demoPages(),documents:[{id:'welcome',name:'示例工作流',mode:'graph',source:'',graph:createTemplate('welcome')},{id:'dependencies',name:'任务依赖关系',mode:'graph',source:'',graph:createTemplate('dag')},{id:'connections',name:'团队关系网络',mode:'graph',source:'',graph:createTemplate('complete')}]};}
export function createLocalProject(){const now=new Date().toISOString();return{id:'local',name:'我的工作空间',revision:0,createdAt:now,updatedAt:now,pages:[],documents:[{id:'welcome',name:'第一张图表',mode:'graph',source:'',graph:createTemplate('blank')}]};}
export const PAGE_TEMPLATES=[{id:'blank',name:'空白页面',description:'不预填内容',icon:'file'},{id:'guide',name:'项目说明',description:'目标、背景、结构与相关资料',icon:'book'},{id:'decision',name:'决策记录',description:'问题、选择、理由与行动',icon:'callout'},{id:'howto',name:'操作指南',description:'准备事项、步骤与常见问题',icon:'check'}];import { templateBlocks } from './core/template-blocks.js';
export { templateBlocks };
