# 重建内置 MCP

本目录保存随服务端发行的 stdio 客户端源码。使用 Node.js 24，在本目录的独立副本中执行以下命令。无需安装 Codex 插件或访问已部署的服务器。

```sh
npm ci
npm run build
npm run verify
```

打包脚本从 `src/index.mjs` 生成 `dist/server.cjs`，复制 `src/server-ca.mjs` 并根据实际打包的依赖生成许可声明。验证模式在内存重建并逐字节比较这三个文件。

版本升级时同步修改 `package.json`、锁文件的根版本及 `.codex-plugin/plugin.json`。将生成的三个文件同步回仓库，核对两个运行文件的 SHA-256 后更新仓库根目录的 `scripts/install-mcp.mjs` 中的 `pinned` 和 `pinnedCA`。在仓库根目录运行以下命令验证实际发行入口和安装包校验。

```sh
node --test tests/mcp-*.test.js tests/lan-client.test.js
```

接入包只包含 `mcpFiles` 列出的发行文件。安装时不读取源码、依赖目录或任何开发者的本机授权记录。
