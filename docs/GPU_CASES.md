# 渲染预览

在页面编辑时添加「渲染预览」，选中空组件后，在右栏引用现有资料或新建资料。双击组件打开对应资料的编辑。代码区支持语法高亮和长行自动换行，左右分隔栏可拖动，也可用方向键调整。Ctrl+Enter 或 ⌘+Enter 可试跑草稿。「保存代码」提交到当前资料，「另存为」用草稿创建可复用的新资料。浏览器着色器和脚本提供七种源码示例。材质图与参数绑定见 [材质编辑与预览](MATERIALS.md)。

保存的浏览器案例进入视口后自动试跑。启动预热后，连续两个约一秒的窗口低于 24 FPS 会停止自动运行。当前浏览器标签页记住本段源码的结果，编辑源码后可以重新试跑。工具栏的「运行」可手动覆盖停播。自动运行的案例移出视口时释放运行窗口。页面框选可从空白处拖动，或按住 Shift 从组件上开始，贴近画布边缘会继续滚动。

## GLSL 与 ShaderToy

将完整的 `mainImage` 源码粘贴到空代码区，或全选现有源码后粘贴，编辑器会识别 ShaderToy 并显示源码。也可粘贴或导入 ShaderToy 导出的 JSON。多 Pass 案例按 Common、各缓冲和 Image 分页显示，输入通道在「Pass 设置与输入通道」中编辑。「资料」也可直接导入 ShaderToy JSON 和 `.glsl`、`.frag`、`.wgsl`、`.hlsl` 文件。编辑器中的「ShaderToy 双 Pass」是上一帧反馈示例。

ShaderToy JSON 中的 Common、Buffer A–D、Cubemap A、Sound 和 Image 按顺序处理。通道按导出的输出 ID 接线。已完成的 Pass 提供本帧内容，自反馈与尚未完成的 Pass 提供上一帧内容。运行端提供 `iResolution`、`iTime`、`iTimeDelta`、`iFrame`、`iFrameRate`、`iMouse`、`iDate`、`iSampleRate`、`iChannelTime`、`iChannelResolution` 和四个 `iChannel` 采样器。

图像、立方纹理、体纹理、键盘、视频和音乐可用作通道。摄像头和麦克风通过案例工具栏开启，浏览器按自己的权限设置提示。关闭采集或离开案例时释放采集。Sound Pass 和音乐在点击画布中的「启用声音」后播放。视频通道默认静音。ShaderToy 官方 `/media/a/` 依赖由工作空间服务读取，依赖源站正常提供文件。自有图像、音频和视频可使用 Base64 data URL，体纹理使用 `data:application/octet-stream;base64,…`，立方纹理可传入六面文件地址。

「GLSL ES」支持 WebGL 2 片元 GLSL，用 `main` 写输出颜色。用 `mainImage` 时也可使用上述着色器内置变量。

## 多 Pass 配置和交换格式

在编辑器中可通过「＋ Pass」增加缓冲区。每个页签直接编辑该 Pass 的源码，切换页签保留草稿。JSON 用于整例导入、导出和自动化。

```json
{
  "language": "shadertoy",
  "passes": [
    {
      "name": "Trail",
      "scale": 0.5,
      "channels": ["Trail"],
      "source": "void mainImage(out vec4 c,in vec2 p){ vec2 uv=p/iResolution.xy; c=vec4(texture(iChannel0,uv).rgb*0.985+vec3(0.002,0.006,0.009),1.); }"
    },
    {
      "name": "Image",
      "channels": ["Trail"],
      "source": "void mainImage(out vec4 c,in vec2 p){ c=texture(iChannel0,p/iResolution.xy); }"
    }
  ]
}
```

`common` 为共享源码。每个 Pass 接受四个通道，数组位置对应通道号，`null` 留空。缓冲区引用可使用名称简写，也可写作 `{"type":"buffer","pass":"Trail","filter":"linear","wrap":"clamp"}`。中间 Pass 的 `scale` 接受 0.125 到 1。默认显示 Image，也可使用 `output` 指定一个图像 Pass。GLSL ES 使用 WebGL 2，WGSL 和 HLSL 使用 WebGPU。

## WGSL 与 HLSL

WebGPU 需要支持它的浏览器和 GPU 适配器。局域网中的地址通常需要 HTTPS，本机可以使用 `localhost`。WGSL 和 HLSL 图形 Pass 使用全屏三角形。WGSL 入口默认是 `@fragment fn main`，可用 `entry` 指定。已有 `channel0` 到 `channel3`、`sampler0` 到 `sampler3`，以及 `wenshu.resolution`、`wenshu.time`、`wenshu.delta`、`wenshu.frame`、`wenshu.mouse`、`wenshu.date`、`wenshu.rate`、`wenshu.sampleRate`、`wenshu.channelTimes`、`wenshu.channelResolution` 和 `wenshu.cpp`。WebGPU 通道可绑定中间缓冲区、2D 图像和键盘。

HLSL 使用 `float4 main(float4 p : SV_Position) : SV_Target` 等片元入口。浏览器的编译 Worker 用随工作空间提供的 Slang 转成 WGSL。HLSL 同样可通过 `wenshu`、`channel0` 到 `channel3` 和 `sampler0` 到 `sampler3` 读取帧与通道。编译错误会带 Pass 名称呈现。

## C++ 与着色器协作

在渲染预览编辑器选择「C++ 与着色器」，再载入当前格式示例。源码分为 `C++`、`Source`、`Tint` 和 `Image` 四个相关页签。`Source` 绘制输入纹理，`Tint` 把 C++ 计算的动态颜色乘到输入上，`Image` 显示计算结果。将 C++ 中第一项改成固定的 `0.0f` 再运行，预览中的红色通道会消失。

Clang/LLD 在浏览器 Worker 中将 C++17 编译成 WebAssembly。运行窗每帧调用导出的 `extern "C" float wenshu_uniform(int index, float time, int frame)` 四次。索引 `0` 到 `3` 分别对应 `x` 到 `w`。运行窗把四个 `float` 写入 `WenshuFrame` uniform buffer 的第 144 字节起始位置，再通过 `GPUQueue.writeBuffer` 上传。WGSL 和 HLSL 读取 `wenshu.cpp`，GLSL 和 ShaderToy 读取 `iCpp`。WebAssembly 在独立 Worker 执行，运行窗为单帧计算设有超时。

| D3D12 对应概念 | WebGPU 绑定 | 示例中的用途 |
| --- | --- | --- |
| CBV | Group 0 / Binding 0，uniform buffer `wenshu` | `Tint` 读取 `wenshu.cpp`，取得 C++ 返回的颜色 |
| SRV | Group 0 / Binding 1，只读纹理 `channel0` | `Tint` 用 `textureLoad` 读取 `Source`，`Image` 用 `textureSample` 读取 `Tint` 的输出 |
| UAV | Group 0 / Binding 9，只写 `rgba16float` 存储纹理 `wenshuOutput` | `Tint` 的计算着色器调用 `textureStore` 写入每个像素 |

示例使用 [WebGPU 的 Bind Group](https://www.w3.org/TR/webgpu/#bind-groups)。同一帧内先执行 `Source`，再调度 `Tint`，最后绘制 `Image`。`Tint` 输出纹理同时具备 `STORAGE_BINDING` 和 `TEXTURE_BINDING` 用途，在两个 Pass 中分别作为可写纹理和只读纹理绑定。原生 Direct3D 12 的视图类型见 [资源绑定概述](https://learn.microsoft.com/windows/win32/direct3d12/resource-binding-flow-of-control)。

编写计算 Pass 时，选择 WGSL，在非最终 Pass 的「输出类型」中选择「计算 Pass」。组合 JSON 使用 `"kind": "compute"`。在 `@workgroup_size(wenshuWorkgroupSize, wenshuWorkgroupSize)` 中使用运行窗提供的尺寸常量，线程数量按输出纹理大小向上取整。着色器可用 `textureDimensions(wenshuOutput)` 过滤超出边界的线程，后续 Pass 像引用图像缓冲区一样选择计算 Pass 作为通道来源。C++ 和其他格式的着色器也可分别导入源码，原有 `iCpp` 和 `wenshu.cpp` 绑定继续可用。

## 资料与隔离

工作空间保存源码与所选语言。编译产物用于本次运行。页面、项目备份和独立资料导出均保留源码。ShaderToy 图形、摄像头和麦克风素材通过受控通道传给运行窗。图形代码在独立、无网络访问的沙盒中执行。
