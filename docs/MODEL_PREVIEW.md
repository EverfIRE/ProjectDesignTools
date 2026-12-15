# 三维模型预览

在页面编辑模式的“组件 → 媒体”中添加“三维模型”，点击“上传或选择模型”。可上传 FBX、OBJ、Maya ASCII（.ma）或 Maya Binary（.mb），也可复用当前项目媒体库中的文件。项目首页的同名组件通过右侧编辑栏上传，保存首页后生效。

- 拖动旋转，滚轮或双指捏合缩放，右键拖动平移。“复位”重新居中并适应当前显示尺寸。视角只影响自己的浏览器。
- 要指出修改位置，打开“批注”，使用笔刷或框选，再填写意见。操作、权限和版本处理见[模型批注](MODEL_ANNOTATIONS.md)。同一附件可在多个组件中复用，每个组件保留自己的批注。
- 文件随项目附件保存。Markdown 保留模型引用、说明和组件信息。跨项目迁移原始文件及批注请使用完整项目 ZIP。

## 坐标与尺寸

- FBX 读取文件中的全局坐标轴、轴向符号和单位比例，保留节点变换。Maya 使用解析得到的单位和上轴信息，未声明上轴时按 Y 向上显示。
- OBJ 尝试读取文件头的明确注释，例如 `# up axis: Z` 和 `# units: mm`。缺少声明时默认 Y 向上，尺寸标作“模型单位”。
- 导出设置和文件声明不一致时，打开“批注 → 坐标与单位”，选择源文件的朝上方向、正面、左右镜像和源单位。浏览器按项目和模型记住这些校准值，原文件保持不变。可随时“恢复文件设置”。显示单位可临时切换为毫米、厘米、米、英寸或英尺。

## 支持范围

需要启用 WebGL 2。单个附件最大 100 MiB。建议使用静态单文件模型。复杂模型可先减面或简化贴图。

- **FBX 7.x** 可读取浏览器支持的内嵌图片。模型中指向磁盘或网络的贴图不会加载。**UTF-8 OBJ** 不加载独立 MTL 和贴图。预览不播放骨骼动画。
- **Maya** 可直接读取 UTF-8 .ma、FOR4 或 FOR8 容器的 .mb 中受支持的多边形网格和部分基础图元。预览不执行脚本、加载插件或解析外部引用，不求解动画、蒙皮、变形器或完整建模历史。材质、凹面、带孔多边形等显示可能与 Maya 有差异。
- 显示“基础网格”时，批注对应未变形的网格。显示“部分网格”时，场景中可能缺少对象。遇到不支持的几何，或需检查特定帧的变形效果，可在 Maya 中烘焙并导出 FBX 或 OBJ，另加模型组件进行批注，保留原组件供下载。
- Maya ASCII 预览限 32 MiB，二进制预览限 100 MiB。解析限时 20 秒，最多生成 100 万三角面和 4096 个网格分组，另有顶点、细分等保护限制。已上传的 Maya 文件即使没有可显示的网格，也可通过“下载源文件”取回原件。下载后在 Maya 中打开前请确认来源可信。

## 实现与验证

预览依赖由 `node scripts/vendor.mjs` 生成，运行时无需 CDN。进入可见区域附近才读取模型，缩放、旋转、窗口尺寸变化或贴图就绪时重绘。离开预览范围后释放 WebGL 上下文，重新进入时恢复初始视角。

Maya 解析基于 [@rodeo.build/maya](https://www.npmjs.com/package/@rodeo.build/maya)，构建时适配二进制容器对齐与网格缓存。后台工作线程读取场景并计算法线与包围体，直接传递几何缓冲区。模型批注使用原始文件摘要，项目迁移重新分配附件编号不改变摘要。

运行 `node --test tests/model-space.test.js tests/model-notes.test.js tests/maya.test.js tests/project-transfer.test.js` 验证解析与备份。指定 `WENSHU_TEST_BROWSER_PATH` 为 Chrome 可执行文件路径，再运行 `node --test tests/model-preview.browser.test.js` 验证实际上传、下载、预览、媒体库复用和批注。可用 [cgkit 的 Maya 立方体](https://github.com/yamins81/cgkit/blob/master/unittests/data/polycubescene.mb) 和 [Autodesk maya-usd 的 rig 样例](https://github.com/Autodesk/maya-usd/tree/dev/test/testSamples/switchVariants) 额外检查不同版本的二进制读取和基础姿态显示。
