# 架构说明

## 进程与组件

```text
┌──────────────────────────────────────────────────────────────────┐
│ MV3 Service Worker (background.js)                               │
│  · 唯一持有解锁后的 Kdbx 实例与主密码                             │
│  · 消息 API：保险库 / 条目 / 导入导出 / 自动填充                  │
│  · chrome.alarms 自动锁定；chrome.storage.session 存解锁态        │
│  · kdbxweb + hash-wasm（Argon2id）                                │
└───────────────▲──────────────────────────▲───────────────────────┘
                │ runtime.sendMessage      │ scripting.executeScript
┌───────────────┴───────────┐   ┌──────────┴───────────────────────┐
│ Popup (ui/popup.*)        │   │ Content script (content/autofill)│
│  · 当前网站匹配、搜索      │   │  · 只有点击“填充”才注入           │
│  · TOTP 实时渲染           │   │  · 只收到单个账号的凭据           │
└───────────────────────────┘   └──────────────────────────────────┘
┌──────────────────────────────────────────────────────────────────┐
│ Manager (ui/manager.*)                                          │
│  · 站点/账号 CRUD、编辑器、扫码、导入导出、设置                  │
└──────────────────────────────────────────────────────────────────┘
```

Popup 和 Manager 都是普通扩展页面，可以直接 `import` TOTP 库在本地算码；
Service Worker 只负责数据与安全边界。

## 消息 API

所有消息形如 `{ type, ...payload }`，返回 `{ ok: true, ...data }` 或
`{ ok: false, error: { code, message } }`。

| type | 说明 |
| --- | --- |
| `vault.status` | 是否存在、是否解锁、meta、设置 |
| `vault.create` | 用主密码创建 KDBX 4（Argon2id 64 MiB / 3 轮） |
| `vault.unlock` / `vault.lock` | 解锁 / 立即锁定 |
| `vault.touch` | 刷新活动时间（防止自动锁定） |
| `vault.changePassword` | 校验当前密码后用新密码重新加密保存 |
| `vault.rename` | 修改 KDBX 元数据里的数据库名称（≤60 字） |
| `entries.history` | 返回账号的历史版本列表（新→旧，含字段差异） |
| `entries.restoreHistory` | 恢复到指定历史版本，当前值先入历史 |
| `presets.get` / `presets.save` / `presets.delete` | 常用网站的自定义条目与内置覆盖 |
| `categories.save` / `categories.delete` | 类别新增/改名/改色/删除（“其他”不可删） |
| `presets.save`（含 logo） | 预设图标写入 `custom[]` / `overrides{}` |
| `backup.now` / `backup.status` / `backup.clear` | 立即备份、状态、取消（目录选择在页面用 showDirectoryPicker） |

备份目录句柄存 IndexedDB（`sitevault-backup`，lib/backup-store.js 共享给页面与 SW）；
目录选择在管理器页面执行（`showDirectoryPicker` 只存在于 window），
写入在 service worker。固定单文件 `sitevault-backup.kdbx` 覆盖式写入。
| `vault.reset` | 清空本地保险库与设置 |
| `entries.list` | 全部条目 DTO（含解析后的 TOTP settings 与 otpauth URI） |
| `entries.save` / `entries.delete` | 新建 / 更新 / 移入回收站 |
| `entries.importKdbx` | `mode=merge|replace` |
| `entries.importCsv` | 自动识别 KeePassXC / Chrome / Bitwarden 列 |
| `entries.exportKdbx/Csv/Json` | 返回 Base64 或文本 |
| `settings.get` / `settings.update` | 自动锁定、剪贴板、主题、隐藏验证码 |
| `autofill.run` | 计算 TOTP（如需），注入内容脚本并发送单条凭据 |

**安全约束**：`background.js` 对 `sender.url` 做校验，只接受
`chrome-extension://<id>/...` 的页面消息。内容脚本运行在网页上下文，
即使它发消息也拿不到保险库数据。

## 存储

| Key | 位置 | 内容 |
| --- | --- | --- |
| `sv:vault` | `storage.local` | KDBX 4 密文（Base64） |
| `sv:meta` | `storage.local` | 名称、条目/站点数、更新时间、大小 |
| `sv:settings` | `storage.local` | 自动锁定、剪贴板、主题等 |
| `sv:password` | `storage.session` | 主密码（内存，浏览器退出清除） |
| `sv:activity` | `storage.session` | 最后一次活动时间戳 |

Service Worker 可能随时被回收。恢复路径：

```text
收到消息
  └─ state.db 存在？ → 直接使用
  └─ 否则从 session 取主密码 + local 取密文
       └─ kdbxweb 重新解密（Argon2id 约 0.2–1s）
```

## 条目 DTO

```js
{
  id, title, username, password, url, notes,
  group, groupPath: ['Work', 'Email'],
  site: 'github.com',          // URL 的可注册域，或 groupPath 回退
  otp: {
    raw: 'otpauth://...' | null,
    settings: { format, encoder, algorithm, key, digits, step },
    uri: 'otpauth://...',      // 用于导出/二维码
    source: 'uri' | 'keepass2' | 'legacy'
  } | null,
  createdAt, updatedAt, hasPassword
}
```

写入时统一落到 KeePassXC 的约定：

- `otp` 属性 = `otpauth://` URI（`ProtectedValue`）
- 删除旧的 `TimeOtp-*`、`TOTP Seed`、`TOTP Settings`，避免多来源冲突
- 编辑时仅触碰标准字段，其余自定义字段原样保留
- 更新已有条目先 `entry.pushHistory()`，删除走 `db.remove()`（回收站）

## TOTP 与 KeePassXC 的一致性

`src/lib/totp.js` 与 `src/lib/base32.js` 是 `Totp.cpp` / `Base32.cpp` 的行为移植：

| 行为 | 实现 |
| --- | --- |
| 动态截断 | `offset = hmac[last] & 0xf`，31 位大端整数 |
| 数字编码 | 默认 `0123456789`，从最低位往高位填 |
| Steam | 字母表 `23456789BCDFGHJKMNPQRTVWXY`，5 位，反向填充 |
| Base32 容错 | `0→O`、`1→L`、`8→B`，丢弃非法字符，补齐 padding |
| 输入格式 | `otpauth://`、`key=...&step=...&size=...`、`30;6` / `30;S` |
| 边界 | digits 1–10，step 1–86400 |
| 显示模式 | 默认按需（`codeMode=ondemand`）：点击才计算，30 秒后收起；可切换常显 |
| 密钥查看 | 编辑器「当前密钥」默认打码，可显示 / 复制完整 Base32 |

测试直接使用了 KeePassXC `tests/TestTotp.cpp` 的向量，包括 Steam 的
`FR8RV` / `9P3VP`。

## 站点归组

- `tldts.getDomain(host, { allowPrivateDomains: true })` 取可注册域名
- `*.github.io` 视为独立站点，避免把所有 Pages 混在一起
- IP、localhost、无 URL 时回退到 host 或 KDBX 组名
- popup 当前页匹配：先精确 host，再同可注册域
- 常用网站：内置目录 + `chrome.storage.local["sv:presets"]`（`custom[]` + `overrides{}` +
  `categories[]`），覆盖可包含 name/category/url/domain；类别含 id/label/color。
  页面用 `mergePresets()` 合并后供选择器、类型标签和 URL 匹配使用；自定义条目排在前面。
  删除类别时后端把相关 preset 归到 `other`，账号数据保持不变（显示回退）
- 账号类别：KDBX 自定义字段 `SV Category`，为空时回退到预设分类
- 账号图标：KDBX 自定义字段 `SV Icon`（仅 png/jpeg/webp/gif data URL，≤400KB）
- 网站图标：内置预设用 `assets/logos/<id>.png`（构建时复制，`logoPath`）；自定义预设/账号
  上传的 `logo` 存 data URL。没有内置/自定义图时，任意网址用
  `chrome-extension://<id>/_favicon/?pageUrl=…` 读浏览器本地缓存（`favicon` 权限），不联网
- 视图：`settings.viewMode = cards | table`，表格复用 `visibleEntries()`，只读展示、行内复制、表头排序
- 卡片标签：用 `matchPresetForUrl` 精确 host 优先、可注册域兜底，取分类；
  标签文字优先账号名称，回退到品牌名；颜色由分类决定
  （开发 / 邮箱 / 社交 / 购物 / 游戏 / 其他），未知站点归为「其他」

## 失败模式

| 场景 | 行为 |
| --- | --- |
| 主密码错误 | `InvalidKey` → `INVALID_PASSWORD`，UI 抖动提示 |
| 文件损坏 | `FileCorrupt` / `BadSignature` → 明确提示 |
| Service Worker 被回收 | 从 session 静默恢复；session 也丢失则要求重新解锁 |
| 自动锁定到期 | 清空内存与 session，广播 `event/locked` |
| 目标页面禁止注入 | `chrome://`、PDF 等 → `NO_ACCESS` 提示 |
| 页面无表单 | 内容脚本返回全 false，popup 提示「没有找到可填充的输入框」 |
