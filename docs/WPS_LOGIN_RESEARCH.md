# WPS 登录接入调研（v1.18）

2026-11-06 的调研只使用 WPS 官方公开文档与本地源码。2026-12-16 补充了单台设备的真实账号基础登录验证，详见[验证记录](VALIDATION.md)。未访问真实 WPS 文档。

## 当前接入方式

WPS OAuth 提供账号身份。络简按每个工程的所有者、个人和通讯录用户组授权决定读写权限。客户端创建或绑定工程时仅确认本人的 WPS 身份，不提交名单。绑定后由服务器管理员在 Windows 本机管理页分配权限。已绑定工程的客户端无法切换访问模式。

本文保留早期调研与[原始设计](superpowers/specs/2026-11-06-v118-wps-auth-contract.md)供追溯。当前部署、授权步骤与限制见 [WPS 登录配置](WPS_LOGIN.md)，接口边界见[工程访问设置](ACCESS.md)。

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

## 当前服务端实现

- `server/wps-oauth-client.js` 负责授权地址、换取凭证、用户信息和签名。`server/wps-auth.js` 管理登录会话，`server/wps-policy.js` 核验工程内的身份与角色。WPS 应用可用范围不会自动授予项目权限。
- `server/wps-admin-access.js` 按权限版本读取和保存人员及组。只有本机管理进程能访问，普通工程会话和浏览器自动化均无法分配权限。保存实际变更后，旧会话失效。管理端不签发工程会话。
- `server/wps-project-directory.js` 使用项目及权限版本限定可选目录。个人授权优先，组成员关系由服务端动态查询，缓存最长 60 秒。组成员核验失败时不授予该组权限。
- 完整服务器数据目录保留工程访问策略。项目内容备份不带登录密钥与会话。把 ZIP 导入为新工程时，需重新选择访问方式和分配权限。

## 2026-11-06 调研时的回调与会话设计建议

1. 服务端生成有界、一次性随机 state，关联浏览器登录事务、目标项目、工作空间、有效期和站内返回位置；固定配置公共 origin，不能由未校验 Host 或任意 return URL 构造回调。
2. 浏览器只跳转官方授权页。回调先验证 state/浏览器事务/过期/重放，再在服务端换 token、查用户。用户拒绝、接口失败、未知状态或缺身份时不签发项目会话。
3. 认证成功后检查项目成员规则与实际角色，再签发文枢自己的短期会话。WPS token/APPKEY 不进 URL、前端存储、项目 JSON、备份或日志；provider client 的错误不包含上游响应正文或异常内容。
4. 项目 ACL 变更复用现有 accessRevision/吊销机制；WPS 侧撤权若也作为准入来源，另行确定检查周期或订阅事件，不能仅依赖现有 24 小时项目 token 的自然到期。
5. 回调页面完成后立即清理地址中的 code；使用 HttpOnly/SameSite/Secure 的登录事务 Cookie 或等价服务端绑定。OAuth 回调是浏览器重定向，与 WebOffice 服务端回调网关是不同概念。

这些是本地架构建议。当前公开 OAuth 页面没有明确 localhost、私网 HTTP、PKCE 的完整支持约定，不能从 WebOffice 回调网关文档推断。需要用户确认部署域名/反向代理/TLS与控制台实际回调注册；不应在离线或 WPS 不可达时自动降低为免密访问。官方 [应用安全配置](https://open.wps.cn/documents/app-integration-dev/guide/isv-app/config-app) 明确要求使用后台登记的回调地址。

## 部署前核对

核对应用 ID、可用范围、实际回调地址、用户基础信息授权及目录所需的企业和根部门 ID。密钥只在服务器本机管理页、管理员脚本或受保护的进程环境中配置。换机时保留原应用 ID，在新机重新配置密钥并实际登录验证。

## 2026-11-06 的本机验证

`node --test tests/wps-oauth-client.test.js`：先观察 8 项失败，再实现并补充本机 HTTP 检查后 9/9 通过；`node --check server/wps-oauth-client.js` 通过。包含只读非秘密 metadata、最小 scope、官方签名向量、表单编码、真实响应形状、身份拒绝、凭证脱敏、64 KiB 上限和覆盖 fetch/响应流的超时。本机 loopback fixture 额外验证原生 fetch 不跟随重定向、超大响应拒绝和无响应超时。

服务端集成及真实 Chrome 使用独立本机 OAuth 服务验证了项目授权、弹窗与回调、撤权和过期后的重新认证。该轮只测试了模拟账号。
