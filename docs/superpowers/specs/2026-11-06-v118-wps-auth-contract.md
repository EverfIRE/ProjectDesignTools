# v1.18 可选 WPS 登录实施合同

用户尚未回复权限来源选择，按已向用户说明的推荐假设实施：WPS 验证身份，文枢按已验证的账号 ID 管理各项目成员与读写角色。登录成功不自动授予项目权限。现有 WPS 企业/文档权限继承不属于该假设的实现。

## 服务端数据

新增 accessMode='wps'，未启用项目继续 protected/public-read/open。记录字段 wpsAccess={version:1,appId,owner:{companyId,userId},members:[{companyId,userId,role:'reader'|'editor'}]}，成员最多200，严格去重和JSON校验。owner隐含编辑及管理权限，成员列表不能更改owner。以 appId/companyId/userId 共同识别身份，名称只作显示。wps模式 password/readerPassword 必须null；非wps模式不保存wpsAccess。配置密钥和OAuth token不进入project/record/backup。

创建/切换到wps必须先验证当前浏览器的WPS身份，由服务器设置owner；客户端不能提供owner或自选角色。新建/恢复的输入字段为 wpsMembers 数组（不包含owner），已有wps项目更新成员使用同字段，owner只能由服务器继承。仅owner能修改wps项目访问策略及永久删除工程。角色仍使用editor/reader，与旧操作兼容。

## OAuth 与端点

createApp 接受可注入 wpsOAuthClient（纯client具有 authorizationUrl/exchangeCode/fetchUser）；生产从 WENSHU_WPS_APP_ID、WENSHU_WPS_APP_SECRET、WENSHU_WPS_REDIRECT_URI 配置。无配置时既有应用照常启动，WPS状态明确 unavailable，创建wps项目拒绝。部分/坏配置也不能退化为免密。

- GET /api/auth/wps/status -> {available:boolean,authenticated:boolean,identity?:{appId,companyId,userId,name},message?:string}，无token/secret。
- GET /api/auth/wps/start?returnTo=/wps-auth-complete.html：产生随机state和浏览器绑定HttpOnly/SameSite=Lax cookie；捕获固定redirectUri。跳转official auth URL。returnTo仅同源受控相对路径，不接受外部跳转。
- GET /api/auth/wps/callback：严格校验一次性state+绑定cookie、授权拒绝、超时和重放，交换code并签名获取身份；生成仅服务端内存持有的WPS身份会话和HttpOnly cookie，期限不超过provider token有效期及24h；OAuth code/token不出现在回到页面的URL。处理后303到受控complete页面（失败仅安全error code）。
- POST /api/auth/wps/logout：同源校验并清理当前WPS身份，撤销基于该身份的工程会话。
- 工程 POST /join 在wps模式显式分支，不调用passwordRequired放行；读取已验证cookie，按owner/members决定role，忽略/拒绝自选role及昵称，未登录401、非成员403。
- POST /api/projects 和导入最终提交在wps模式同样要求cookie身份。PUT /access切换/成员修改轮换accessRevision，断开旧WS并让当前owner重新获session。GET /access无凭证仅公共mode/hasPassword；带有效owner bearer可返回私有wpsMembers/owner信息与canManageAccess。

工程返回既有 {project,token,clientId,nickname,role,access}；WPS还返回 authProvider:'wps',wpsIdentity:{appId,companyId,userId,name}，access.canManageAccess由服务器判断。客户端metadata仅提示；所有HTTP/WS/media/export/render及后续写入继续以server session校验。WPS身份过期、登出、成员删除、模式变化不能继续使用旧capability。appId变化与旧policy不符时拒绝并准确报错。

## 前端

创建/导入/迁移/访问设置使用统一访问模式字段。选wps隐藏并禁用密码，提供成员配置和WPS身份状态；服务器未配置时明确不可用，不假报创建成功。登录用同源受控popup，保留当前表单/草稿；complete页面只发同源完成通知，不传令牌，父窗口重新GET status核实。所有入口运行后再次检查当前表单、工程和workspace。

加入wps项目隐藏自选nickname/role/password，显示WPS登录及真实成员拒绝原因；已登录时自动按服务器返回角色进入。项目链接、图表页和资料入口均不得经密码路径绕过。非owner成员仍可按角色编辑，但不能改变WPS成员策略。

## 备份/兼容

现有项目ZIP/JSON只含内容，不含认证密钥/令牌。导入为新项目时显式选择目标访问策略，默认protected；不从备份中的伪字段推导开放权限。服务器数据目录记录可保留wpsAccess，重启后必须重新WPS登录，未配置原appid时保持拒绝。不要修改旧数据目录或正在运行的服务。

## 验证

OAuth provider fake仅为本机fixture注入，不允许生产通过env修改官方token/user endpoint。先写失败测试覆盖签名、CSRF/重放/错误码/失败清理、create/join/members/role/owner/WS/API/media/export、重启和旧密码模式。真实Chrome用本机fake provider走popup/回调和身份cookie（独立测试数据），不得借用用户当前WPS cookies。没有真实应用凭证时只声明协议/fixture验证，部署指南写明尚需APP注册和线上回调验收。

## 文件所有权

- smart_ui：smart-document几何相关文件和新grid browser test。
- smart_model：server/wps-oauth-client.js、provider client tests、WPS_LOGIN_RESEARCH.md。
- smart_integration：server/app.js、storage/project-access/restore/项目导入等服务端必要文件、新server/wps-*（除client）、服务端/协议测试及offline server schema。不要编辑public文件。
- root：public/project-access*、session/project-manager/wiki/app及其UI integration、popup完成页、新UI browser测试、版本/文档/最终回归发行。
