# WPS 登录接入调研（v1.18）

核查日期：2026-11-06。只使用 WPS 官方公开文档与本地源码；未读取浏览器 Cookie、未复用用户登录状态、未访问真实 WPS 文档。本文区分官方事实、接入建议和仍待确认的条件。

## 当前结论与未定事项

WPS OAuth 可以提供用户身份，不能直接证明用户有权进入某个文枢项目。用户要求的行为应是：创建服务器项目时可选 WPS 模式；链接访问先认证 WPS 身份，再由服务端检查项目权限；无权时不返回项目正文；该模式不使用阅读或编辑密码。项目成员/角色来源和现有应用情况仍待用户确认；实施方已按“WPS 验证身份、文枢管理项目成员”的推荐假设制定 [v1.18 实施合同](superpowers/specs/2026-11-06-v118-wps-auth-contract.md)。这不消除真实应用配置与线上验收条件，不能把下面的 provider client 当成已经上线的 SSO。

`server/wps-oauth-client.js` 负责构造授权地址、换取凭证、获取身份与签名；`server/wps-auth.js`、`server/wps-policy.js` 和 `server/app.js` 已接入可选登录、会话及项目成员检查。旧工程继续沿用原访问设置。协议与项目授权已通过本机 OAuth 夹具和真实 Chrome 验证；尚未使用真实 WPS 应用凭据联调，部署步骤见 [WPS_LOGIN.md](WPS_LOGIN.md)。

## 已核实的官方接口

| 阶段 | 官方接口与必要内容 | 响应边界 |
| --- | --- | --- |
| 浏览器授权 | GET `https://openapi.wps.cn/oauth2/auth`，参数 `client_id`、`response_type=code`、已登记的 `redirect_uri`、`scope`、`state` | 回调携带 `code`、`state`。授权码一次性且短时有效。 |
| 服务端换令牌 | POST `https://openapi.wps.cn/oauth2/token`，`application/x-www-form-urlencoded`；`grant_type=authorization_code`、`client_id`、`client_secret`、`code`、原回调地址 | 成功是顶层 OAuth 对象，含 `access_token`、`expires_in`、`token_type` 与刷新相关字段；不是 `code/data` 包装。 |
| 服务端查身份 | GET `https://openapi.wps.cn/v7/users/current`，Bearer 用户凭证与 KSO-1 请求头 | 必须验证数值 `code === 0`，再读取 `data.id`、`company_id`、`user_name`、`avatar`。 |

官方针对只需取得当前用户身份的登录场景，给出的最小权限为 `kso.user_base.read`；此权限须先在应用后台申请。APPKEY 与 WPS 凭证只能在服务端使用。参见 [用户授权流程](https://open.wps.cn/documents/app-integration-dev/wps365/server/certification-authorization/user-authorization/flow)、[获取用户 access_token](https://open.wps.cn/documents/app-integration-dev/wps365/server/certification-authorization/get-token/get-user-access-token)、[获取用户信息](https://open.wps.cn/documents/app-integration-dev/wps365/server/certification-authorization/user-authorization/user-info)。

`refresh_expires_in` 的文档字段表写 string，示例却为数字；当前 client 接受正整数或仅含十进制数字的字符串。刷新接口仍是 `/oauth2/token`，但 client 本轮不实现自动刷新或凭证持久化。参见 [刷新用户 access_token](https://open.wps.cn/documents/app-integration-dev/wps365/server/certification-authorization/get-token/refresh-user-access-token)。

## KSO-1 的确切计算

依据官方算法和空体/JSON 两个测试向量：

```text
bodyHash = bodyBytes.length ? SHA256(bodyBytes).hexLower : ""
payload = "KSO-1" + METHOD + RequestURI + ContentType + X_Kso_Date + bodyHash
signature = HMAC_SHA256(APPKEY, UTF8(payload)).hexLower
X-Kso-Authorization = "KSO-1 " + APPID + ":" + signature
```

拼接中没有额外换行或分隔符。URI 包含实际 query；body 必须是最终发送的字节。空请求体的 hash 段为空字符串，不能替换为 SHA256 空串的摘要。日期使用 RFC1123/GMT。签名总说明称后台开启“接口签名”时才要求这些头，而用户信息页将其列为必填；client 始终发送正确签名，不依赖关闭签名配置。参见 [KSO-1 签名说明](https://open.wps.cn/documents/app-integration-dev/wps365/server/api-description/signature-description)。

本地测试使用官方公开的虚构 APPID/APPKEY 与两条已知签名，不涉及用户密钥。

## 应用类型与身份 ID 的边界

官方应用类型总览确认企业自建应用用于本企业，第三方企业应用可供不同租户安装；同页将“第三方个人应用”列为“敬请期待”。但用户授权流程又将第三方个人应用列为支持类型，开发者指南也描述该类型。公开文档存在冲突，因此不能承诺现在能新建任意个人应用、或所有普通 WPS 账号都能使用企业自建应用。应以用户已有应用类型、后台可申请权限及真实测试账号的结果为准。参见 [应用类型与形态](https://open.wps.cn/documents/app-integration-dev/guide/app-type)、[成为开发者](https://open.wps.cn/documents/app-integration-dev/guide/developer)。

`user_id` 按服务商租户隔离，也随用户所属企业变化。同一个人在不同企业或不同服务商下可能得到不同 ID。建议文枢以 `(provider='wps', appId, companyId, userId)` 作为身份键，并保存应用归属信息；跨应用/服务商迁移须显式迁移映射。不能使用昵称、头像、手机号猜测，或未经确认将两条 ID 合并。当前 client 拒绝缺失企业 ID 或用户 ID的响应；个人账号若没有可用企业标识，需要另行核实，不能补造企业 ID。参见 [用户身份体系](https://open.wps.cn/documents/app-integration-dev/guide/user)。

## 应用可用范围能否代替项目授权

官方将凭证、接口 scope、应用可用范围、数据权限列为不同维度。应用可用范围描述谁可在 WPS 产品中使用这个应用，并不是文枢项目的阅读/编辑成员表。仅成功取得用户信息，不应直接发放项目 editor 身份。参见 [应用权限体系](https://open.wps.cn/documents/app-integration-dev/guide/permission)。

可用范围接口 `/v7/developer/applications/current/subjects` 使用应用授权及 `kso.app_version.read` 或 `kso.app.read`，返回白/黑名单主体；主体可能是企业、部门、用户、用户组或关联组织，须处理完整分页及对应成员关系，不能只比对列表中的 user。另一接口 `/v7/applications` 使用用户授权 `kso.app.read`，只列当前用户有权使用且已启用的企业自建/ISV 应用。两者均需要超出最小 SSO 的权限。参见 [企业应用可用范围](https://open.wps.cn/documents/app-integration-dev/wps365/server/app/get-visibility)、[用户可用应用列表](https://open.wps.cn/documents/app-integration-dev/wps365/server/workbench/appinfo/applications)。

接入建议：默认采用“WPS 负责身份，文枢负责每项目成员与角色”。若用户明确要求所有项目共用 WPS 应用范围，可把该范围作为额外准入条件，但仍须确定谁能编辑、谁能管理项目；还要验证撤权后的重新检查、分页与缓存失效策略。上述推论不代表官方提供了文枢项目 ACL。

## 现有代码中的最小接入点

| 现有链路 | 当前事实 | 后续建议（尚未实现） |
| --- | --- | --- |
| `server/project-access.js`、`public/project-access.js` | 只有 `protected/public-read/open` | 新增独立 `wps` 策略；不能把“无密码”映射成完全免密 `open`。 |
| `server/storage.js:validateRecord`、`app.js:credentials` | 非 open 记录强制 scrypt 编辑密码；读取会重建白名单字段 | 扩展记录验证和持久化的认证/成员规则；WPS 模式密码均为 null。保留旧记录缺省行为。 |
| `app.js` 创建与 `/join` | 创建可直接签发 editor；加入的角色取请求值后校验密码 | WPS 模式创建者先有已验证身份；加入时由服务端项目 ACL 决定角色，忽略客户端自称 editor/nickname。 |
| `app.js:issueSession/sessionFor`、HTTP API、媒体 Cookie、导出票据、WebSocket hello/op | 已共享项目会话、访问版本与 editor 检查 | 身份绑定应进入统一会话；每条访问链校验同一项目 ACL/版本，切换策略或撤权吊销旧会话、WS、媒体与导出能力。 |
| `public/session.js`、`wiki.js`、`project-manager.js`、`project-access-fields.js`、`project-access-ui.js` | 浏览器恢复项目会话并维护未确认队列；创建/加入/导入/迁移共用访问字段 | 增加真实“WPS 登录/无权限”分支，隐藏并禁用两类密码；拒绝后不能回退到匿名共享快照；身份变化保留旧草稿供导出，不自动重放到其他身份。 |
| `server/automation-api.js`、`openapi.js`、`project-automation.js` | 自动化可创建、加入、导入和迁移工程 | 同步枚举、字段与鉴权，不允许绕开浏览器流程直接申请 WPS editor 会话。 |
| `server/backup.js/restore.js`、`project-transfer.js`、`local-projects.js` | 完整备份当前导出项目内容，不含服务端密码/会话；本地文件由用户直接持有 | 明确恢复后的 ACL/所有者重建方式。WPS 模式只可对服务器托管访问给出强制认证保证，不能声称加密保护已下载 ZIP 或浏览器本地副本。 |

当前 `/api/workspace` 无登录就返回工程名称/ID，`GET /projects/:id/access` 公开访问方式。如果“无权不能进”也包含隐藏项目存在性/名称，需一并限制目录和策略接口；仅隐藏页面按钮不能实现该要求。静态 JS/HTML 仍可公开分发，项目正文、资源、媒体和导出内容应在服务器认证后返回。

## 回调与会话的最小方案

1. 服务端生成有界、一次性随机 state，关联浏览器登录事务、目标项目、工作空间、有效期和站内返回位置；固定配置公共 origin，不能由未校验 Host 或任意 return URL 构造回调。
2. 浏览器只跳转官方授权页。回调先验证 state/浏览器事务/过期/重放，再在服务端换 token、查用户。用户拒绝、接口失败、未知状态或缺身份时不签发项目会话。
3. 认证成功后检查项目成员规则与实际角色，再签发文枢自己的短期会话。WPS token/APPKEY 不进 URL、前端存储、项目 JSON、备份或日志；provider client 的错误不包含上游响应正文或异常内容。
4. 项目 ACL 变更复用现有 accessRevision/吊销机制；WPS 侧撤权若也作为准入来源，另行确定检查周期或订阅事件，不能仅依赖现有 24 小时项目 token 的自然到期。
5. 回调页面完成后立即清理地址中的 code；使用 HttpOnly/SameSite/Secure 的登录事务 Cookie 或等价服务端绑定。OAuth 回调是浏览器重定向，与 WebOffice 服务端回调网关是不同概念。

这些是本地架构建议。当前公开 OAuth 页面没有明确 localhost、私网 HTTP、PKCE 的完整支持约定，不能从 WebOffice 回调网关文档推断。需要用户确认部署域名/反向代理/TLS与控制台实际回调注册；不应在离线或 WPS 不可达时自动降低为免密访问。官方 [应用安全配置](https://open.wps.cn/documents/app-integration-dev/guide/isv-app/config-app) 明确要求使用后台登记的回调地址。

## 需要用户提供的非秘密配置

- 是否已有 WPS 应用，以及应用类型、所属企业/服务商、APPID；后台是否能申请 `kso.user_base.read`、是否启用接口签名。
- 文枢部署的实际访问 origin 与拟登记回调 URL、是否有 HTTPS 反向代理、是否要求支持纯局域网地址。
- 授权来源：文枢每项目名单/邀请、企业范围，还是 WPS 应用可用范围；若后者，还需对应能力和 scope 是否可用。
- 创建者如何成为项目管理员、成员默认角色、是否允许跨企业成员，以及撤权生效时限。
- 是否要求隐藏未授权项目的名称和存在性；旧项目切换 WPS 模式、备份恢复后如何保留或重建成员。

APPKEY 是秘密，不应通过聊天、截图或项目配置提交；需要管理员后续在服务端环境/受保护配置中单独设置。没有这些条件，不能声称 WPS 登录已经可用。

## 本轮实际验证

`node --test tests/wps-oauth-client.test.js`：先观察 8 项失败，再实现并补充本机 HTTP 检查后 9/9 通过；`node --check server/wps-oauth-client.js` 通过。包含只读非秘密 metadata、最小 scope、官方签名向量、表单编码、真实响应形状、身份拒绝、凭证脱敏、64 KiB 上限和覆盖 fetch/响应流的超时。本机 loopback fixture 额外验证原生 fetch 不跟随重定向、超大响应拒绝和无响应超时。

服务端集成及真实 Chrome 使用独立本机 OAuth 服务验证了项目授权、弹窗与回调、撤权和过期后的重新认证，详见 [验证记录](VALIDATION.md)。未使用真实 APPKEY，未向 WPS API 发送授权码或 token；真实 WPS 应用联调与生产回调验收仍未执行。
