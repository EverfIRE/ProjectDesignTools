# 材质编辑与文档预览

在项目资料中新建「渲染预览」，资料类型选择「WebGPU 材质」。打开资料后可以从空白图开始，也可以载入金属表面、遮罩网格、半透明流光或加法能量边缘示例。在页面中添加「渲染预览」组件，再选择这份资料。双击已引用的组件可打开同一份材质。

## 创建、编辑和发布

1. 添加材质节点，从输出引脚连接输入。编辑参数和 HLSL 时，预览会更新。编译失败会标出相关节点，并保留之前的有效画面。
2. 材质球适合检查光照、金属和法线。平面、背景、相交地面和时间轴适合检查透明、加法和深度淡出。贴图可上传 PNG、JPEG 或 WebP，也可以复用工程内图片。
3. 保存草稿保留编辑状态。发布后，文档按该版本加载着色器、贴图、参数和封面。读者可以旋转相机或临时调整数值参数。浏览器缺少 WebGPU 时显示封面和原因。
4. 从资料菜单导出 `.material.zip` 后，可以在其他工程通过「导入资料」恢复材质及附件。

## 数据和部署

材质是现有 `webgl` 渲染资料的一种格式，`language` 为 `material`。节点图是草稿的编辑源，文档组件引用资料 ID。发布过程写入独立的编译产物、封面和纹理映射，最后在一次资料更新中切换版本。图、发布产物和贴图均可随项目备份，也可单独导出为 `.material.zip`。页面菜单中的「导出页面和渲染资料」包含该页引用的资料及附件。旧备份内保存的归档原件和录屏也可访问。

服务默认启用材质插件。运行 `node server/index.js --no-material-plugin` 或在服务环境设置 `WENSHU_MATERIAL_PLUGIN=off` 可停用。恢复默认设置后重启即可重新启用。浏览器通过 HTTPS 或 localhost 使用 WebGPU，编译 HLSL、C++ 时使用随应用分发的 Slang 和 Clang/WASM。

数值参数按名称和类型分配 16 字节对齐的槽位。在「材质和预览设置」选择「命名参数结构」，参数按标量或向量映射为 `MaterialParameters` 的成员。右侧生成代码显示成员名称、类型和偏移。驱动每次获得当前图和实例的参数，代码修改后的结构体由独立 Worker 从 WASM 读取，再上传到 WebGPU uniform buffer。

载入「C++ 动态金属」可看到完整接线。以下函数可粘贴到同一案例的「C++ 预览驱动」，在 1 秒时切换粗糙度，并增加基础色的蓝色分量。

```cpp
void updateMaterial(MaterialParameters& parameters, float time, int frame) {
  parameters.p_Roughness *= time < 1.0f ? 0.5f : 1.5f;
  parameters.p_BaseColor.z += 0.1f;
}
```

旧材质可以继续选择「原有索引接口」并使用 `wenshu_uniform(int index, float time, int frame, float value)`。独立「C++ 与着色器」代码案例使用其四分量接口。网页专用 C++ 驱动随络简材质资料保存。

## 验证

设置 `WENSHU_TEST_BROWSER_PATH` 后，可运行 `node --test tests/material-editor.browser.test.js`。浏览器回归覆盖节点编辑和撤销、C++ 与 WASM 参数绑定、颜色空间、法线、粗糙度、遮罩、透明排序和深度淡出。已发布材质在 GPU 设备丢失时回落到封面。
