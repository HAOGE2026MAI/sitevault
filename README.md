# 钥匣

[![CI](https://github.com/HAOGE2026MAI/sitevault/actions/workflows/ci.yml/badge.svg)](https://github.com/HAOGE2026MAI/sitevault/actions/workflows/ci.yml)
[![GitHub release](https://img.shields.io/github/v/release/HAOGE2026MAI/sitevault?label=release)](https://github.com/HAOGE2026MAI/sitevault/releases)
[![License: GPL-2.0-or-later](https://img.shields.io/badge/license-GPL--2.0--or--later-blue.svg)](LICENSE)

> 按**网站**管理账号与 2FA 验证码的轻量浏览器扩展。数据保存在本地加密的 **KDBX 4** 数据库里，可直接用 KeePassXC 打开。

![管理器](docs/screenshots/manager.png)

<p align="center">
  <img src="docs/screenshots/popup.png" width="392" alt="Popup 快速面板">
  <img src="docs/screenshots/presets.png" width="640" alt="常用网站选择器">
</p>

## 它解决什么问题

大多数验证器（Google Authenticator、Authy）是"一串按时间排序的令牌"，账号一多就找不到谁是谁；而密码管理器里的 2FA 又常常和密码混在一起，缺少"按站点聚合"的视角。

钥匣把两者合成一个**站点优先**的模型：

- 一个网站 = 一组账号，`github.com` 下的工作号、小号、CI 机器人排在同一个站点里；
- 每个账号旁边直接显示当前 6 位验证码和剩余秒数，点一下复制；
- 打开 popup 时自动识别当前网页，把对应账号置顶；
- 所有内容存进一个加密的 KDBX 4 文件，导出后 KeePassXC 能直接打开，反之亦然。

## 功能

**站点与账号**

- 内置 **70+ 常用网站模板**（GitHub、Gmail、阿里云、淘宝、Steam…），按分类或关键词选择后自动填入名称和网址
- 按可注册域名聚合（`mail.example.com` 与 `qr.example.com` 都会归到 `example.com`）
- 单站点多账号，支持搜索、分组路径保留、批量导入
- 账号卡片以**用户名**为主标识，网址/账号名称作为次要信息；左上角显示当前列表序号
- 网站类型显示为**彩色标签**：开发蓝、邮箱橙、社交粉、购物金、游戏紫、其他灰；标签文字优先用账号名称（未填写时使用内置品牌名，例如 `Discord`），悬停显示完整名称与类型
- 账号字段：名称、用户名、密码、网址、备注、**类别、图标**、关联邮箱、关联手机号、恢复编码、2FA
- 账号保存后可手动指定**类别**，覆盖自动识别；类别本身可增删改、改颜色
- **常用网站可自定义**：添加自己的网址、改名、改分类；自定义网站排在选择器最前面，内置条目也能改名、改分类、改网址
- **网站图标**：内置目录随扩展打包真实 logo（不联网）；自定义网址用本地 favicon 缓存兜底；预设和账号都可以上传自定义图片
- **卡片 / 表格双视图**：表格一行一个账号，13 列覆盖全部字段，适合整体核对
- **账号历史版本**：每次保存自动留档，点「历史」查看/恢复任意旧版本
- **外部文件夹自动备份**：保存即写入插件之外的目录，卸载插件数据仍在
- 密码生成器（20 位，可读性过滤）与强度提示
- 深色 / 浅色 / 跟随系统

**2FA**

- **完全可选**：只保存「网址 + 账号 + 密码」也能正常使用，验证码留空即可
- 标准 TOTP（RFC 6238），SHA-1 / SHA-256 / SHA-512
- 位数 1–10、周期 1–86400 秒可调
- 支持 **Steam Guard** 编码器
- 兼容 KeePassXC 的三种存储格式：`otpauth://` URI、KeeOtp 查询串、旧版 `TOTP Settings`
- 支持 `TimeOtp-*`（KeePass 2.x 插件）字段的读取与迁移
- **默认点击后才计算验证码**，再点一次复制，30 秒后自动收起；可在设置切换为常显
- 账号编辑器显示「当前密钥」（默认打码），点眼睛查看完整 Base32，可一键复制
- 显示后带倒计时进度条，剩余 ≤5 秒变琥珀色
- 扫码录入（图片或摄像头），生成二维码导出到手机验证器

**浏览器集成**

- MV3 扩展，Edge / Chrome / Brave 等 Chromium 浏览器通用
- popup 自动匹配当前网站的账号，优先显示同域、其次同站点
- 点击"填充"才注入内容脚本，只把**那一个账号**的用户名/密码/验证码交给页面
- 支持登录表单、二次验证页、iframe（`allFrames`）
- 自动锁定、剪贴板自动清除

**数据**

- KDBX 4（AES-256 数据加密，Argon2id 密钥派生）
- 导入：`.kdbx`、KeePassXC CSV、Chrome/Edge 密码 CSV、Bitwarden CSV、1Password CSV
- 导出：`.kdbx`（推荐）、KeePassXC 兼容 CSV、JSON 明文备份
- KDBX 合并导入会按「标题 + 用户名 + 密码 + URL + 2FA 密钥」去重，并重建分组
- 删除的条目进入 KDBX 回收站

### 主密码不设任何限制

主密码只要求**非空**，长度和字符种类都由你自己决定：

- 1 位、3 位、200 位都可以
- 纯数字、纯中文、纯符号、带空格的短语都可以
- 不做强度拦截，只在你输入偏短时给一句提示

> 没有任何限制意味着弱主密码也能建库。请自行评估风险：KDBX 的 Argon2id 只能提高离线爆破成本，无法弥补过短的密码。

## 快速开始

### 下载现成构建（推荐）

1. 打开 [Releases](https://github.com/HAOGE2026MAI/sitevault/releases)，下载最新的 `sitevault-x.y.z.zip`
2. 解压到任意目录
3. 按下方 Edge / Chrome 的「加载解压缩的扩展」步骤，选择解压后的目录

### 从源码构建

```bash
git clone https://github.com/HAOGE2026MAI/sitevault.git
cd sitevault
npm install
npm run build
```

### Edge

1. 打开 [`edge://extensions/`](edge://extensions/)
2. 打开左下角「开发人员模式」
3. 点击「加载解压缩的扩展」，选择 `sitevault/dist` 目录
4. 把钥匙图标固定到工具栏；快捷键 `Alt+Shift+K` 可直接打开 popup

### Chrome

`chrome://extensions/` → 开发人员模式 → 加载已解压的扩展程序 → 选择 `dist`。

> `npm run zip` 会在 `release/` 下生成 `sitevault-<版本>.zip`，内容与 GitHub Release 的附件一致。
> 首次使用会引导创建保险库，主密码只需非空；**主密码无法找回**。

## 使用指南

### 站点是怎么来的

站点键取条目 URL 的可注册域名：

| URL | 站点 |
| --- | --- |
| `https://github.com/login` | `github.com` |
| `https://mail.google.com/` | `google.com` |
| `https://foo.github.io/x` | `foo.github.io`（私有后缀单独成站） |
| `http://localhost:8080` | `localhost` |
| URL 为空 | 使用 KDBX 分组名（导入 KeePassXC 文件夹时） |

### 从常用网站新建

点击「新建账号」会先打开常用网站选择器：

1. 用分类（内置的开发与云 / 邮箱 / 社交等，或你自己新增的类别）或搜索框找到网站；
2. 点击后自动填入名称和网址，接着填用户名、密码即可保存；
3. 想保存自定义网站，点左下角「管理常用网站」→「添加自定义网站」；
4. 编辑新账号时也可以点右上角「常用网站」重新选择。

2FA 留空就是普通的账号密码库；需要时再把密钥或 `otpauth://` 链接填进去。

### 表格视图

右上角的双图标可以在「卡片」和「表格」之间切换，选择会记住。

![所有账号的表格视图](docs/screenshots/table.png)

表格列：序号、名称、用户名、网站、类型、密码、2FA、关联邮箱、手机号、恢复码、备注、更新时间、操作。

- 密码始终打码显示，点击即可复制；用户名、邮箱、手机号同样是点击复制
- 2FA 列显示位数/周期与状态，不直接展示验证码
- 恢复码只显示条数，具体内容在编辑器里
- 名称 / 用户名 / 网站 / 更新时间四列可点击表头排序，再点一次反向
- 点任意一行打开右侧编辑器；切到表格时如果没有未保存修改，会自动收起编辑器让表格占满宽度
- 搜索、站点筛选在表格视图下同样生效

### 历史版本（防误改）

每个账号每次保存都会自动记录一个历史版本（存 KDBX 内建 history，导出后 KeePassXC 也能看到）：

- 编辑器底部「历史」按钮打开列表：保存时间、名称、用户名、**相对上一版改了哪些字段**
- 点「恢复此版本」即可回滚；恢复前当前内容也会存入历史，所以**恢复本身可再撤销**
- 每个账号保留最近 25 个版本，超出自动淘汰最旧的
- 搜索/筛选不影响历史；历史随 KDBX 一起导出导入

### 外部备份（防误卸载）

设置 → 外部备份：

1. 点「选择备份文件夹」→ 浏览器目录选择器，选一个**插件之外**的文件夹（如 `D:\Backups\钥匣`）
2. 固定写**一个** `sitevault-backup.kdbx`，每次备份直接覆盖，不留一堆带时间戳的旧文件
3. 每次保存账号后自动写（可在设置关闭自动改为手动），也可点「立即备份」
4. 备份文件就是加密 KDBX：插件被卸载、浏览器数据被清空，文件仍在
5. 重装后：设置 → 导入 → 选 `.kdbx` → 输主密码 → 全部数据恢复

> 目录授权存在浏览器的 IndexedDB 里，卸载插件会同时清掉授权，但**文件夹和文件不受影响**。重装后重新选一次目录即可。

### 网站图标

- **内置常用网站**使用随扩展打包的 64×64 本地 logo（`assets/logos/`），不发起网络请求
- 自定义网址/账号没有打包图标时，读取浏览器**本地 favicon 缓存**；再失败则回退到站点首字母 + 彩色底
- 账号编辑器「图标 → 上传图片」可以给单个账号指定图片
- 管理常用网站 → 编辑网站 → 「上传图标」可以给预设指定图片，之后新建账号直接使用
- 上传图片会压缩成 96×96 PNG 存起来（账号图标存 KDBX 的 `SV Icon`，预设图标存本地目录）
- 点「恢复默认」/「使用网站图标」清除自定义图片

### 常用网站管理

创建账号时打开的「选择常用网站」里，点左下角 **「管理常用网站」**：

![常用网站选择器](docs/screenshots/preset-picker.png)

![管理常用网站](docs/screenshots/preset-manager.png)

![类别管理](docs/screenshots/preset-categories.png)

- **添加自定义网站**：填名称、网址、分类即可保存，之后直接出现在选择器最前面
- 每行右侧的下拉框可以**直接改分类**（立即保存）
- 铅笔图标编辑名称/网址/分类；自定义网站可删除，内置网站可「恢复默认」
- 内置网站的网址同样可以改，但只影响之后的选择和标签匹配，已保存的账号不会变
- 修改只影响之后的选择和标签匹配，**已经保存的账号不会被改动**
- 顶部切到 **「类别管理」** 可以新增、改名、改颜色或删除类别（“其他”作为兜底不能删）
- 删除类别时，使用它的常用网站会自动归到“其他”；已保存账号的类别值保留，显示上回退为“其他”

### 修改已创建的内容

| 想撤销改动 | 编辑器 → 历史 → 恢复此版本 |
| 想改什么 | 入口 |
| --- | --- |
| 账号的名称 / 用户名 / 密码 / 网址 / 备注 | 左侧站点列表点账号，或点卡片上的铅笔图标 |
| 关联邮箱 / 手机号 / 恢复编码 | 同上，在「关联信息与恢复」里改 |
| 2FA 密钥 / 位数 / 周期 / 算法 | 同上，在「两步验证」里改；点「清除 2FA」可整体移除 |
| **保险库名称** | 设置 → 保险库 → 改「保险库名称」→ 保存名称 |
| **主密码** | 设置 → 修改主密码（长度、字符种类不限） |
| 自动锁定 / 剪贴板时间 / 主题 / 验证码显示 | 设置 → 安全 |
| 站点归属 | 改账号的「网址」即可，站点按域名自动重算 |

> 改名不会改变已保存的账号数据，名称写入 KDBX 元数据，KeePassXC 中显示为数据库名称。

### 关联邮箱 / 手机号 / 恢复编码

账号编辑器里的「关联信息与恢复（可选）」：

- **关联邮箱 / 关联手机号**：显示在卡片上，点击即可复制；搜索也支持按邮箱/手机号查账号
- **恢复编码**：每行一个，或整段粘贴；作为受保护字段（`SV Recovery`）保存在 KDBX 中，KeePassXC 里显示为受保护的附加属性
- 卡片只显示「恢复码 N」数量，不直接展示具体编码；完整内容在编辑器里查看和复制
- 导出：KDBX 原样保留；JSON 包含这些字段；CSV 末尾增加 `Email`、`Phone`、`Recovery Codes`、`Category` 四列

### 2FA 怎么填

打开账号编辑器，在「两步验证（TOTP，可选）」里操作：

1. 在 **「2FA 密钥（Base32）或 otpauth:// 链接」** 输入框粘贴任意一种：
   - `otpauth://totp/GitHub:me?secret=JBSWY3DPEHPK3PXP&issuer=GitHub`
   - 直接粘贴 Base32 密钥：`JBSWY3DPEHPK3PXP`
   - KeeOtp：`key=JBSWY3DPEHPK3PXP&step=30&size=6`
   - 旧版：`30;6` 或 `30;S`（Steam）
2. 下方 **「验证码参数」** 就是 Number of Digits / Token Period：
   - **位数 (Digits)**：默认 6；Steam 是 5
   - **周期秒 (Period)**：默认 30
   - **算法 (Algorithm)**：SHA1 / SHA256 / SHA512
   - **Steam 编码**：Valve 账号勾选
3. 保存后账号卡片显示「点击查看验证码」：**第一次点击计算并显示，第二次点击复制**，30 秒后自动收起。
4. 编辑器里的 **「当前密钥」** 默认打码；点眼睛显示完整 Base32，点复制按钮复制。也可以直接点「复制验证码」计算一次并复制。
5. 设置 → **验证码显示** 可以切换「点击后显示（推荐）」或「常显并自动刷新」。

![账号编辑器：密钥、位数、周期与按需验证码](docs/screenshots/on-demand.png)

支持从二维码图片识别，或用摄像头实时扫描。保存时会统一写成 KeePassXC 使用的 `otp` 属性（`otpauth://` URI，受保护字段）。

> Base32 容错规则与 KeePassXC 完全一致：`0→O`、`1→L`、`8→B`，忽略空格和非法字符。

### Popup

- 有当前网站时：顶部显示「当前网站」，同站点账号优先，其他站点折叠在下方
- 无当前网站时（比如在新标签页打开 popup）：所有站点默认展开
- 验证码默认隐藏：点一次「点击查看验证码」显示，再点一次复制；点击 ↓ 填入当前页；点击铅笔进入管理器编辑
- `/` 聚焦搜索，`Esc` 清空

### 自动填充

自动填充是**显式触发**的：

1. 在登录页点击扩展图标；
2. 在对应账号上点击"填充"。

扩展随后才注入内容脚本，并把该账号的数据发给页面。不会在后台自动填表，也不会把整个保险库暴露给网页。

### 自动锁定与剪贴板

- 默认 10 分钟无操作锁定；可在设置里改为 1/5/15/30/60 分钟或「从不」
- 复制密码/验证码后默认 20 秒清除剪贴板（会先确认剪贴板内容仍是刚才复制的值）
- 验证码默认点击后计算，不常驻刷新；可切换为常显
- 锁定后后台立即丢弃内存中的数据库和主密码

## 数据模型

| 概念 | 存储位置 |
| --- | --- |
| 保险库 | `chrome.storage.local` 中的 KDBX 4 密文（Base64） |
| 站点 | 条目 URL 的可注册域名，实时计算，不落库 |
| 账号 | KDBX 条目：`Title` / `UserName` / `Password` / `URL` / `Notes` |
| 2FA | 条目 `otp` 属性中的 `otpauth://` URI（受保护） |
| 分组 | 保留原始 KDBX 组路径，导入时重建 |
| 设置 | `chrome.storage.local` 的 `sv:settings` |
| 解锁态 | 主密码临时放在 `chrome.storage.session`（仅内存，浏览器退出即清空） |

## 安全模型

**做了什么**

- 主密码 → Argon2id（64 MiB、3 轮、并行度 2）→ AES-256 加密 KDBX 4
- 主密码只保存在 `chrome.storage.session`（MV3 的进程内存储，不落盘、内容脚本不可读），用于 Service Worker 被回收后无缝恢复
- 自动锁定 / 手动锁定会同时清空内存数据库、session 密码和 TOTP 计时器
- 无任何网络权限、无远程代码；`host_permissions` 为空，只有用户点击扩展时才拿到 `activeTab`
- CSP 仅允许 `'self'` 与 Argon2 所需的 `'wasm-unsafe-eval'`
- 内容脚本只在点击"填充"时注入，且只收到单条账号数据
- 剪贴板定时清除；深色模式不影响明文寿命

**没做什么（请知悉）**

- 不能防御已控制你操作系统/浏览器配置文件的恶意软件、键盘记录器或调试器
- 解锁期间，扩展进程内的明文可被拥有扩展调试权限的人读取
- 主密码强度是唯一防线；KDBX 的 Argon2 参数已经尽量高，但弱密码仍可被离线爆破
- 没有硬件密钥、Secure Enclave 或生物识别绑定

建议：使用 16 位以上的随机主密码、开启磁盘加密、把恢复码离线保存，并定期导出 `.kdbx` 备份。

## 兼容性

| 项目 | 状态 |
| --- | --- |
| KeePassXC 2.7+ | 双向兼容（KDBX 4、AES-256、Argon2id/AES-KDF、`otp` 属性） |
| pykeepass | 已验证可解密并读取账号与 `otpauth://` |
| KDBX 3.1 / 4 | 可读取（kdbxweb）；新建统一为 KDBX 4 |
| KeePassXC CSV | 导入 / 导出（含 TOTP 列） |
| Chrome / Edge 密码 CSV | 导入 |
| Bitwarden CSV | 导入（仅 login 类型） |
| 1Password CSV | 导入（Title/Url/Username/Password/OTPAuth） |
| Google Authenticator 迁移二维码 | ❌ 不支持 `otpauth-migration://`，请先导入 Aegis/2FAS 再导出 CSV |
| Passkey / WebAuthn | ❌ 未实现 |

## 快捷键

| 操作 | 快捷键 |
| --- | --- |
| 打开 popup | `Alt+Shift+K`（可在 `edge://extensions/shortcuts` 修改） |
| 聚焦搜索 | `Ctrl/Cmd + K` |
| 保存编辑 | `Ctrl/Cmd + S` |
| 新建账号 | `Ctrl/Cmd + N` |
| 立即锁定 | `Ctrl/Cmd + L` |
| 关闭弹窗/编辑器 | `Esc` |

## 开发

```bash
npm install
npm run build      # 输出到 dist/
npm run watch      # 开发时增量构建
npm test           # 36 个单元测试
npm run test:e2e   # 用本机 Edge 跑真实扩展 E2E（会打开浏览器，结束后自动给截图打码）
npm run mask-screenshots  # 单独给 docs/screenshots 里的账号信息打码
npm run icons      # 重新生成图标（需要 Python + Pillow）
npm run zip        # 打包 release/sitevault-<版本>.zip
npm run backup     # 提交当前改动并推送到 GitHub（日常备份）
```

### 发布新版本

```bash
npm run release -- patch   # 1.0.0 → 1.0.1，也支持 minor / major / 1.2.3
```

发布脚本会检查工作区、运行单元测试、同步 `package.json` / `package-lock.json` / `manifest.json` 的版本号，然后提交、打标签并推送。标签 `vX.Y.Z` 推送后，[Release 工作流](.github/workflows/release.yml) 会自动构建并创建附带 `sitevault-X.Y.Z.zip` 的 GitHub Release。

日常改动不想发版时，用 `npm run backup` 一键提交并推送到 GitHub，相当于把源码备份到远端。

### 测试覆盖

单元测试（Node）：

- RFC 6238 / KeePassXC 官方测试向量（含 Steam `FR8RV` / `9P3VP`）
- SHA-1/256/512 与 `node:crypto` 独立实现交叉比对
- Base32 容错、otpauth/KeeOtp/legacy 解析、周期边界
- KDBX 建库/保存/重载、Unicode、历史、回收站、合并去重、CSV 往返、JSON 导出
- 站点归组与 tab 匹配
- 表单填充（jsdom，含确认密码不误填、验证码单独页）
- 关联邮箱/手机号/恢复编码的 KDBX 往返与 CSV 列映射
- 常用网站目录完整性、分类/关键词过滤、Featured 排序
- 站点标签匹配（Discord / Gmail / GitHub / 未知站点）
- 保险库改名（去空格、空名拒绝、60 字上限、改名后条目保留）
- 历史版本：留档顺序、恢复旧值、恢复后再撤销、保存重载后仍在
- 常用网站合并：内置改名/改分类、自定义站点匹配与搜索
- 图标 data URL 白名单（拒绝 SVG/脚本，限制大小）

E2E（Playwright + Edge 实机加载扩展）：

1. 用 2 位主密码创建保险库（验证无长度限制）
2. 在预设选择器里搜索并选择 GitHub
3. 新建无 2FA 账号（Gmail），校验「未设置 2FA · 仅账号密码」卡片
4. 校验验证码按需显示、密钥打码/显示、位数与周期字段、彩色站点标签
5. 填写关联邮箱/手机号/恢复编码，校验卡片元数据、持久化、CSV/JSON 导出
6. 刷新后持久化
7. 锁定 / 解锁
8. CSV 导入
9. 二维码图片扫描录入
10. 切换表格视图，校验 13 列、字段值、打码密码与排序
11. 误改密码 → 历史列表 → 恢复原值 → 再次查看历史确认误改也留档
12. 手动把类别改成「游戏」→ 标签变紫 → 还原为自动
13. 管理常用网站：添加自定义站点、行内改分类、内置改分类后恢复默认
14. 类别管理：新增带颜色的类别、应用到网站、删除后回退到“其他”；内置“游戏”可改名、删除后 Steam 归到“其他”
15. 网站图标：favicon 全部加载；给自定义站点和账号上传图片并恢复默认
16. 导出 KDBX
17. 同文件合并导入 → 全部去重
18. 导出 CSV / JSON 并校验内容
19. 保存设置并重新打开校验
20. 设置里重命名保险库并重新打开校验
21. 改成 3 位主密码 → 旧密码解锁失败 → 新密码成功
22. 真实 Chromium DOM 下的自动填充
23. 生成 TOTP 导出二维码
24. popup 按需显示验证码并点击复制

另外用 **pykeepass** 独立打开导出的 KDBX，验证不是自有格式。

> 浏览器工具栏弹出的 popup 无法由 Playwright 直接驱动，因此“点扩展图标 → 填充”这一步的工具栏链路建议首次使用时手工确认一次；内容脚本的 DOM 行为已在 jsdom 与真实 Chromium 中覆盖。

### 目录结构

```text
sitevault/
├─ manifest.json            MV3 清单
├─ build.mjs                esbuild 构建 + 静态资源复制
├─ .github/workflows/       CI 与标签发布自动构建
├─ src/
│  ├─ background.js         Service Worker：保险库、消息 API、自动锁定
│  ├─ lib/
│  │  ├─ totp.js            KeePassXC TOTP 移植（RFC 6238 + Steam）
│  │  ├─ base32.js          KeePassXC Base32 容错移植
│  │  ├─ vault.js           KDBX 4 读写、DTO、合并、导入
│  │  ├─ sites.js           站点归组与 tab 匹配
│  │  ├─ password.js        密码生成器
│  │  ├─ presets.js         内置常用网站目录
│  │  └─ csv.js             CSV 解析与列映射
│  ├─ ui/
│  │  ├─ popup.*            快速面板
│  │  ├─ manager.*          全页管理器
│  │  ├─ common.js          UI 工具、TOTP 渲染控制器
│  │  ├─ modal.js           共享模态框 / 确认框
│  │  ├─ preset-picker.js   常用网站选择器
│  │  └─ icons.js           内联 SVG 图标
│  └─ content/autofill.js   登录表单填充
├─ scripts/
│  ├─ e2e.mjs               Playwright + Edge 端到端测试
│  ├─ make-icons.py         图标生成
│  ├─ mask-screenshots.py   E2E 截图打码（账号/邮箱/手机/恢复码/密钥）
│  ├─ release.mjs           版本号同步 + 提交 + 打标签 + 推送
│  ├─ backup.mjs            日常改动一键提交并推送
│  └─ zip.mjs               打包 release
├─ tests/                   单元测试与二维码 fixture
└─ docs/screenshots/        E2E 截图
```

### 扩展点

- **同步**：目前只有手动导入/导出。保险库就是一个 KDBX 字节串，接 WebDAV/S3/自建服务只需在 `background.js` 的存取层加同步。
- **Passkey**：MV3 支持 `chrome.webauthn` 代理，但需要额外权限与 UI。
- **Firefox**：核心逻辑不依赖 Chrome 专有 API 的地方很多，但 `chrome.scripting`、`storage.session`、`alarms` 行为需要适配。

## 为什么不是直接改 KeePassXC

KeePassXC 是 C++/Qt 桌面应用，浏览器扩展的沙箱里无法加载它的二进制或 Qt 运行时。因此本项目：

1. 沿用 KeePassXC 的**数据格式**（KDBX 4 + `otp` 属性 + 三种 TOTP 兼容格式）；
2. 逐行移植它的 **TOTP/Base32 实现**（含边界与 Steam 编码器），并用它的官方测试向量验证；
3. 用纯前端的 `kdbxweb` 读写同一个数据库文件。

结果是：扩展里改的账号，KeePassXC 能打开；KeePassXC 里加的验证码，扩展也能读。

## 已知限制

- 仅支持 Chromium 系浏览器（Edge / Chrome / Brave），Firefox 未适配
- 自动填充没有内联下拉菜单，需要先点扩展再点账号；不会自动提交表单
- 保险库保存在扩展存储中，不直接映射成本地文件；换设备需导出 `.kdbx` 再导入
- 每次保存都会重新执行 Argon2 派生（约 0.2–1 秒），大附件数据库会更慢
- 自动锁定的检查粒度为 1 分钟（`chrome.alarms` 限制）
- 摄像头扫码依赖 `getUserMedia`，首次会弹权限框；被系统策略禁用时只能上传图片
- 复制后若立刻关闭 popup，定时清除会随页面销毁而取消（管理器页面保持打开时正常）
- 不解析 `otpauth-migration://`（Google Authenticator 批量导出格式）

## 许可证

本项目以 **GPL-2.0-or-later** 发布，见 [LICENSE](LICENSE)。

TOTP 与 Base32 实现移植自 [KeePassXC](https://github.com/keepassxreboot/keepassxc)（GPL-2.0-or-later）。
第三方组件许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

本项目不是 KeePassXC 官方项目，与其维护者无关。
