# 贡献指南

感谢你愿意改进钥匣。这个项目是一个纯前端的 Chromium MV3 扩展，没有构建服务器、没有远程代码，所有逻辑都在本地运行。

## 开发环境

- Node.js 20 或更高版本（CI 使用 Node 24）
- npm 10+
- Chromium 系浏览器（Edge / Chrome / Brave），最低版本 116

```bash
npm install
npm run build      # 输出到 dist/
npm run watch      # 开发时增量构建
npm test           # 单元测试
npm run test:e2e   # 用本机 Edge 跑真实扩展 E2E（会打开浏览器）
```

加载扩展：浏览器扩展页 → 开发人员模式 → 加载解压缩的扩展 → 选择 `dist/`。

## 提交前检查

```bash
npm test
npm run build
npm run zip
```

如果改动涉及 UI 或浏览器 API，请至少手工验证一次对应的 popup / 管理器 / 自动填充流程。E2E 依赖本机 Edge，CI 只跑单元测试与构建。

`npm run test:e2e` 结束时会自动运行 `python scripts/mask-screenshots.py`，把账号、邮箱、手机号、恢复码、TOTP 密钥和验证码打码。提交截图前确认没有被还原成未打码版本；也可以单独运行 `npm run mask-screenshots`。

## 代码约定

- 原生 JavaScript（ES modules）+ esbuild，没有前端框架；新增 UI 尽量复用 `src/ui/common.js`、`modal.js` 和现有样式。
- 面向用户的文本使用中文；代码注释可以中英文混合，但同一文件内保持一致。
- 不要新增运行时网络请求。项目刻意保持 `host_permissions: []`，任何联网能力都需要在 PR 里说明安全影响。
- 不要提交 `node_modules/`、`dist/`、`release/`、`tests/output/` 或任何真实保险库。
- **绝对不要**把真实的 `.kdbx` 文件、主密码、2FA 密钥、恢复码或 Cookie 放进 Issue、PR 或测试 fixture。
- 新增第三方依赖前，请确认许可证与 GPL-2.0-or-later 兼容，并在 `THIRD_PARTY_NOTICES.md` 中登记。

## 提交 PR

1. 从 `main` 拉一个分支（如 `fix/popup-search`）。
2. 保持提交聚焦；格式化、重构和功能改动尽量分开。
3. 在 PR 描述里写清楚：改了什么、为什么、怎么验证的（命令或手工步骤）。
4. 如果改动涉及安全边界（注入、消息 API、存储、剪贴板、CSP），请单独说明。

## 发布

维护者使用：

```bash
npm run release -- patch   # 或 minor / major / 1.2.3
```

脚本会校验工作区、跑测试、同步版本号、提交、打标签并推送；标签触发 `.github/workflows/release.yml` 自动构建并创建 GitHub Release。

## 安全问题

请不要在公开 Issue 中披露漏洞，按 [SECURITY.md](SECURITY.md) 的流程私密报告。
