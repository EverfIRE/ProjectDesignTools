# 签名插件目录

插件管理员在 `/plugins.html` 查看已安装版本和签名目录，安装、启用、停用或回滚到上一版本。新安装的插件默认停用。切换版本保留当前启用状态。正在使用扩展资料的项目仍保留原有数据和附件，可以等待兼容版本恢复使用。

## 配置服务

在服务进程或容器中设置下列环境变量，然后重启络简。通过 HTTPS 使用插件管理页。

| 环境变量 | 值 |
| --- | --- |
| `WENSHU_PLUGIN_CATALOG_URL` | HTTPS 签名目录文件地址，例如 `https://packages.example.com/luojian/catalog.json` |
| `WENSHU_PLUGIN_TRUSTED_KEYS` | JSON 对象，键为目录公钥 ID，值为对应的 Ed25519 公钥 PEM |
| `WENSHU_PLUGIN_ADMIN_SECRET` | 服务管理员设置的随机密钥，供插件管理页连接 |

密钥仅存于当前打开的管理页内存。标签页关闭或主动断开后，需要重新输入。可通过 `GET /api/admin/plugins/catalog` 读取目录，通过 `GET /api/admin/plugins` 读取已安装版本。管理接口接受 `Authorization: Bearer <管理员密钥>`。`POST /api/admin/plugins/install` 接受 `{ "id": "sample-counter", "version": "1.1.0" }`，`POST /api/admin/plugins/enable`、`disable` 和 `rollback` 接受 `{ "id": "sample-counter" }`。已启用的资料入口可通过 `GET /api/plugins` 读取。

## 发布示例计数器和评审清单

在有 OpenSSL 的开发环境生成签名密钥。私钥应保存在发布方可控的位置。

```sh
openssl genpkey -algorithm ED25519 -out counter-private.pem
openssl pkey -in counter-private.pem -pubout -out counter-public.pem
node examples/plugin-counter/publish.mjs counter-private.pem counter-publisher ./counter-dist
```

将 `counter-dist` 内的两个文件发布到同一个 HTTPS 目录。将 `WENSHU_PLUGIN_CATALOG_URL` 指向 `catalog.json`，把 `counter-public.pem` 的内容配置为 `WENSHU_PLUGIN_TRUSTED_KEYS` 中 `counter-publisher` 的值。此后可在管理页安装并启用计数器，再在项目资料中选择计数器。其数据版本为 `1`，浏览器根据签名契约填充初始数据 `{ "count": 0 }`。

同一示例包还提供「评审清单」。项目资料中的初始数据是 `{"items":[]}`。外部 AI 可用同一资料类型创建记录，并通过 `resource.update` 修改 `extension.data.items`。每项包含 `text` 和 `done`。

## 扩展资料数据契约

签名目录的资料声明可以通过 `contentByVersion` 为 `dataVersions` 中的指定版本提供 `{"schema": …, "defaultData": …}`。契约支持 JSON Schema 的有界子集。对象支持 `properties`、`required` 和布尔值 `additionalProperties`。数组使用 `items` 和可选的 `minItems`、`maxItems`。字符串使用 `minLength`、`maxLength`，整数及数字使用 `minimum`、`maximum`。也支持布尔值、`null` 和 `description`。契约最多 16 KiB、128 个 schema 节点、8 层嵌套，目录校验会检查默认值符合格式。

网页和远程 AI 可以按版本取得同一契约。列表中的 `contractVersions` 标识已声明契约的版本，网页按需访问 `GET /api/plugins/{pluginId}/types/{resourceType}/{dataVersion}`。外部 AI 可调用 `extension_types`。创建时明确提交资料数据，对新记录和发生变更的扩展正文执行契约检查。

旧版插件仍可按旧的通用资料结构加载。已有资料在插件停用或更新后仍保留原件。如果新版契约与旧内容不兼容，宿主显示原始 JSON 并允许导出。编辑者可以手动修正并保存，再重新打开插件界面。

## 签名与执行边界

- 目录外层 JSON 包含 `keyId`、`manifest` 和 `signature`。后两项使用无填充的 Base64URL。Ed25519 对 `manifest` 解码得到的原始 UTF-8 字节签名。目录正文的 `format` 是 `luojian-plugin-catalog`，`version` 是 `1`，`plugins` 包含版本、资源类型和包声明。
- `package` 声明包含 `url`、`sha256` 和 `bytes`。SHA-256 和大小基于部署的插件包原始文件。下载只访问配置的 HTTPS 目录同源地址，拒绝重定向和超限内容。目录外层最大 512 KiB，单个插件包最大 4 MiB。
- 插件包 JSON 的 `format` 是 `luojian-plugin-package`，`version` 是 `1`，`id` 和 `pluginVersion` 对应签名目录。`entries` 将单层 HTML 文件名映射为无填充的 Base64URL UTF-8 文件。每个 HTML 入口最大 1 MiB，脚本、样式和静态图像可内嵌。提交新脚本或改动声明时使用新的插件版本号。
- 浏览器将每个入口加载到沙箱中。插件通过宿主消息接收当前资料数据并提交更改，网络访问受 CSP 限制。服务端处理安装、版本状态和宿主声明规则。已验证的包、签名目录和安装记录存放在 `DATA_DIR/plugin-catalog`，部署迁移时可把该目录纳入服务备份。

## 项目后台规则

项目管理者可以在「访问设置」启用当前版本签名目录中的规则，并查看最近执行结果。规则只能写入所属共享工程。升级或停用插件会暂停以原版本登记的规则，确认新版后可重新启用。规则清单可声明 `project.changed` 或 `interval`，按分钟运行的定时规则允许 1 至 1440 分钟。重启期间错过的定时周期只补跑最近一次。

一个项目每轮按顺序处理一项任务，不同项目可并发执行，每轮最多四个项目同时推进。任务队列满时保留待登记的定时周期，等队列腾出位置后继续处理。积压的 `project.changed` 事件按规则合并，持久保存最后一个修订与事件计数，再登记一项任务。

规则可用 `condition: {"kind":"page.title-contains","pageId":"page_one","text":"审核"}` 检查标题。内容动作复用页面、资料与表格命令，关联目标使用项目中的稳定 ID。在同一规则内，可以先提交内容，再发出一个对外通知。由插件规则产生的改动跳过事件规则，避免循环调用。

外部通知使用管理员设置的 `WENSHU_PLUGIN_CONNECTIONS`，例如 `{"review_events":"https://automation.example.com/review-events"}`。插件通过 `{"kind":"webhook","connection":"review_events"}` 引用该连接。通知包含任务、项目、插件和规则 ID 以及已保存修订号。接收服务可以使用 `Idempotency-Key` 去重，处于结果未知状态的任务可先在接收方按任务 ID 核对。
- 服务重启时重新校验已安装版本使用的目录签名。更换信任公钥时保留旧公钥，直到使用新公钥重新发布并安装所需版本。签名无法验证时，相应资料入口和后台规则暂停提供，管理员可从可信目录重新安装。
