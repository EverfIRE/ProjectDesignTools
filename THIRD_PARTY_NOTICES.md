# 第三方组件与许可证

LinkWeave 自有源码使用根目录 [LICENSE](LICENSE) 中的 MIT 许可证。第三方组件保留各自的版权和许可条件，不能仅以 LinkWeave 的许可证替代。

| 组件 | 本次锁定版本 | 用途 | 许可证与源码 |
| --- | --- | --- | --- |
| fflate | 0.8.3 | 文档归档与恢复 | MIT，[许可证及构建产物](public/core/archive-codec.js) |
| acme-client | 5.4.0 | 服务器 DNS-01 验证和证书续签 | MIT，[源码](https://github.com/publishlab/node-acme-client)。运行包在 server/acme.cjs 中保留依赖许可全文。 |
| @rodeo.build/maya | 0.1.1 | 在后台线程读取 Maya ASCII 和二进制场景 | MIT，[许可证](public/vendor/licenses/_rodeo.build_maya@0.1.1/LICENSE-MIT)，[第三方声明](public/vendor/licenses/_rodeo.build_maya@0.1.1/NOTICES.md)，[上游仓库](https://github.com/rodeobuild/rodeo/tree/main/web/packages/maya) |
| Three.js | 0.183.2 | FBX / OBJ 解析、WebGL 预览、相机控制。构建时保留 FBX 坐标轴与单位信息，并将内嵌贴图 URL 交给组件管理 | MIT，[许可证](public/vendor/licenses/three@0.183.2/LICENSE)，[上游仓库](https://github.com/mrdoob/three.js) |
| Mermaid | 11.17.2 | 本地 Mermaid 标准预览；发行包中为独立 ESM 构建与动态加载分块 | MIT；[原始许可证](public/vendor/mermaid/LICENSE)；[上游仓库](https://github.com/mermaid-js/mermaid) |
| Marked | 18.1.3 | 本地 GFM Markdown 解析，配合 LinkWeave 自有安全渲染规则 | MIT；[原始许可证](public/vendor/markdown/LICENSE)；[上游仓库](https://github.com/markedjs/marked) |
| KaTeX | 0.16.47 | Markdown 数学公式排版、样式与字体 | MIT；[原始许可证](public/vendor/licenses/katex@0.16.47/LICENSE)；[上游仓库](https://github.com/KaTeX/KaTeX) |
| asciimath-parser | 0.6.11 | 将 AsciiMath 转换为 TeX，随 KaTeX 合并到 `markdown/math.js` | MIT；[原始许可证](public/vendor/licenses/asciimath-parser@0.6.11/LICENSE)；[上游仓库](https://github.com/widcardw/asciimath-parser) |
| ws | 8.22.1 | Node.js 服务端 WebSocket 通信 | MIT；[原始许可证](node_modules/ws/LICENSE)；[上游仓库](https://github.com/websockets/ws) |
| SheetJS CE | 0.20.3 | Excel / WPS 表格文件导入与 XLSX / CSV 导出；离线 ESM 与代码页 | Apache-2.0；[原始许可证](public/vendor/spreadsheet/LICENSE)；[上游发布](https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz)；[来源和 SHA-256](third-party/sheetjs-0.20.3/manifest.json) |
| Univer OSS | 1.3.1 | 离线高级表格编辑、公式、格式、筛选、排序、查找替换、数据验证、条件格式、原生 Table、预览公式 Worker 与 Facade API；仅使用开源插件 | Apache-2.0；[组件与许可清单](public/vendor/univer/MANIFEST.json)；[许可原文集合](public/vendor/licenses/packages.json)；[上游仓库](https://github.com/dream-num/univer) |
| Apache ECharts | 6.0.0 | 离线图表视图，SVG 渲染器；柱状、折线、饼图、散点、雷达和热力图模块 | Apache-2.0；[构建清单](public/vendor/echarts/MANIFEST.json)；[原始许可证](public/vendor/licenses/echarts@6.0.0/LICENSE)；[上游仓库](https://github.com/apache/echarts) |
| ZXing JS 与 ts-custom-error | 0.21.3 / 3.3.1 | 在浏览器本地识别条码并生成二维码 | [构建与许可清单](public/vendor/zxing/MANIFEST.json)；[原始版权声明](public/vendor/zxing/NOTICE.txt)；[ZXing 上游仓库](https://github.com/zxing-js/library) |
| PDF.js | 6.5.438 | 浏览器原生 PDF 查看器不可用时，在本地逐页预览 PDF 附件 | [Apache-2.0](public/vendor/pdfjs/LICENSE)；[上游仓库](https://github.com/mozilla/pdf.js) |
| ACadSharp 与 .NET WebAssembly | 3.8.35 / 10.0.15 | 在浏览器 Worker 离线读取 DWG 图纸 | [版本与文件哈希](public/vendor/dwg/MANIFEST.json)；[ACadSharp MIT](public/vendor/dwg/ACadSharp-LICENSE.txt)；[CSUtilities MIT](public/vendor/dwg/CSUtilities-LICENSE.txt)；[.NET 许可](public/vendor/dwg/DOTNET-LICENSE.txt)；[.NET 第三方声明](public/vendor/dwg/DOTNET-THIRD-PARTY-NOTICES.txt)；[WebAssembly 构建声明](public/vendor/dwg/WEBASSEMBLY-PACK-THIRD-PARTY-NOTICES.txt) |
| real-china-division | 0.3.0 | 离线地址字段的五级行政区划目录，按上游明确的归属关系转换并拆分为同源 JSON | CC BY 4.0；[上游发布](https://github.com/nbsetsail/real-china-division/releases/tag/0.3.0)；[原始数据许可](public/vendor/licenses/real-china-division@0.3.0/DATA-LICENSE.md)；[署名与改动声明](public/vendor/address-regions/NOTICE.txt) |
| Noto Sans SC | 2.004 | 离线中文后备字体，用于阅读界面和服务器截图 | SIL OFL 1.1；[原始许可证](public/assets/fonts/OFL.txt)；[原始文件来源与 SHA-256](public/assets/fonts/SOURCES.json)；[上游目录](https://github.com/google/fonts/tree/main/ofl/notosanssc) |
| Noto Color Emoji | 2.057 | 无系统表情字体时显示页面图标 | SIL OFL 1.1；[原始许可证](public/assets/fonts/NotoColorEmoji-OFL.txt)；[来源与 SHA-256](public/assets/fonts/SOURCES.json)；[上游目录](https://github.com/googlefonts/noto-emoji/tree/main/2D/fonts) |

`public/vendor/mermaid/` 和 `public/vendor/markdown/` 原样复制上游发布的 JavaScript，不修改其中的版权或许可证注释。Mermaid 分块中同时包含其他开源项目的代码；这些内嵌声明同样适用。Mermaid 自身依赖的 Marked 16.x 与 wiki 使用的 Marked 18.1.3 分别保留许可记录。

`scripts/vendor.mjs` 会从安装后的 Mermaid 依赖树、Marked、ws 及实际打包的 Univer、ECharts 组件与依赖复制可用的 LICENSE、COPYING 和 NOTICE 文件；只在 README 中提供许可的包，会保留其中的许可章节。这些文本存放在 `public/vendor/licenses/`。对应包名、版本、声明许可证与文件路径见 [packages.json](public/vendor/licenses/packages.json)。为避免遗漏，这份清单是安装依赖树的保守超集，包含部分构建辅助类型包；不表示这些包的全部代码都随运行文件分发。具体构建版本与文件哈希见 [VENDOR_MANIFEST.json](public/vendor/VENDOR_MANIFEST.json)，精确安装来源见 [package-lock.json](package-lock.json)。

未分发上游 sourcemap、类型声明、重复的 UMD/未压缩构建或 Mermaid 的整个 `node_modules`。ws 的可选原生加速模块没有随发行包分发；Node.js 22+ 可运行这里使用的纯 JavaScript 版本。

Node.js 由用户自行安装，不包含在 ZIP 中。Docker 方案基于官方 `node:22-alpine` 镜像，该镜像内的 Node.js、Alpine Linux 与系统软件另有各自的许可声明。第一次获取基础镜像可能需要网络；应用正常运行不需要 npm 下载或 CDN。

`public/assets/fonts/NotoSansSC.ttf` 是 Google Fonts 上游发布的原始可变字体文件，未做改名、子集化或格式转换，版权归属及完整许可见同目录 `OFL.txt`。中文字符在服务器缺少系统中文字体时使用这一后备字体，不需要访问字体 CDN。可选截图功能调用服务器已安装的 Chromium、Chrome 或 Edge；这些浏览器没有随本发行包分发。

`public/assets/fonts/NotoColorEmoji.ttf` 同样保留上游原始字体及其 OFL 许可；不分发该仓库其他图像或工具。优先使用已有系统表情字体，缺少时使用此文件显示页面图标。

重新分发本项目时，请一并保留根目录 LICENSE、本文件、第三方原始许可文件和 JavaScript 中的声明。更新依赖后重新运行 `npm run vendor`，并核对本文件的版本表。

SheetJS CE 的固定发行文件保存在 `third-party/sheetjs-0.20.3/`，`scripts/vendor-spreadsheet.mjs` 校验源文件 SHA-256 后复制至浏览器离线目录；未从旧 npm xlsx 包取代此版本。运行时不访问上游 CDN。

Univer 1.3.1 由 `scripts/univer-entry.js` 与 `scripts/vendor-univer.mjs` 使用 esbuild 编译、合并和压缩为本地 ESM、CSS，生成相应的 `*.LEGAL.txt` 声明文件；包含中文语言包，不使用 `@univerjs-pro` 组件或远程 CDN。构建调整记录在 `public/vendor/univer/MANIFEST.json`。普通源码注释中的原始版权头另外汇集于 [NOTICE.txt](public/vendor/univer/NOTICE.txt)，相同原文去重并记录来源文件。Univer 核心与本包启用的预设使用 Apache-2.0；React、RxJS、图标和其他实际依赖按各自许可证分发，精确版本见该清单，许可正文见 `public/vendor/licenses/`。NOTICE 和 LEGAL 声明文件须与 JavaScript、CSS 一同保留。该集成不表示对 Excel、WPS 或 Univer Pro 全部功能的兼容承诺。

`@univerjs/protocol@1.3.1` 的 npm 发布包声明 Apache-2.0，但未携带独立 LICENSE。生成脚本仅在 protocol 与 core 的版本、许可证和同源仓库声明，以及原始文件 SHA-256 均匹配已审核版本时，将 `@univerjs/core@1.3.1/LICENSE` 原样复制到 protocol 的许可目录，并从 protocol 原始 ESM 文件逐字保留 DreamNum 版权头为 NOTICE；不修改安装包。补全原因、文件来源和哈希记录在 `public/vendor/licenses/packages.json`。该例外不用于其他缺少许可的包；实际打包的 Univer 依赖仍缺许可文件时，构建会停止。

Apache ECharts 6.0.0 由 `scripts/vendor-echarts.mjs` 按需编译为本地 ESM，使用 SVGRenderer；该构建同时包含 zrender 6.0.0（BSD-3-Clause）和 tslib 2.3.0（0BSD）。实际模块、依赖、修改说明与许可路径见 `public/vendor/echarts/MANIFEST.json`。上游 ECharts NOTICE 原文另保存在 `public/vendor/echarts/NOTICE.txt`，并保留链接的 `*.LEGAL.txt`。智能表格记录视图由文枢实现，原生 Table 预设使用 Univer OSS；未引入商业 Univer Bases。

`scripts/vendor-zxing.mjs` 生成按需加载的条码识别和二维码生成 ESM。ZXing JS 0.21.3 的 npm 元数据声明 MIT，发布包内的原始 LICENSE 和源码版权头使用 Apache-2.0。打包保留该原始 LICENSE、源码版权声明及 ts-custom-error 3.3.1 的 MIT 许可证。

DWG 转换器由 `scripts/dwg-preview/` 内的源代码生成。使用 .NET SDK 10.0.404 和锁定的 NuGet 依赖运行 `node scripts/vendor-dwg.mjs` 可更新离线文件。设置 `WENSHU_DWG_DOTNET` 可指定 SDK 的可执行文件。发行包包含编译好的浏览器模块，正常运行仅需原有的 Node.js 和浏览器。ACadSharp 和 CSUtilities 许可证分别来自 NuGet 声明的 [ACadSharp 提交](https://github.com/DomCR/ACadSharp/tree/90c6f871ff6f37a66170316ebd7a736c1b1ca828) 及其固定的 [CSUtilities 子模块](https://github.com/DomCR/CSUtilities/tree/a6505ab24bb45eac91e912179b2049136b7e88af)。

- GPU 案例使用 Slang 2026.23.1 的官方 WebAssembly 编译器。下载来源与文件哈希记在 `public/vendor/gpu-toolchains/MANIFEST.json`，发行许可证位于同目录的 `licenses`。
- C++ 浏览器编译使用 Ben Smith 的 wasm-clang（Clang/LLD 8.0.1、MemFS 和配套 WASI sysroot）。上游提交和本地文件哈希见工具链清单，LLVM、WASI libc 和 musl 的许可文件随包分发。
