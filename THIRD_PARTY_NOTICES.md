# 第三方组件与许可

本项目自身以 GNU GPL v2 或更高版本发布（见 `LICENSE`）。其中 TOTP 生成与
Base32 处理逻辑移植自 KeePassXC（GPL-2.0-or-later），因此整体保持 GPL 许可。

以下第三方库以各自的许可证随扩展分发：

| 组件 | 用途 | 许可证 | 版权 |
| --- | --- | --- | --- |
| [kdbxweb](https://github.com/keeweb/kdbxweb) | KDBX 4 读写 | MIT | Copyright (c) 2015 Antelle |
| [hash-wasm](https://github.com/Daninet/hash-wasm) | Argon2id（WebAssembly） | MIT | Copyright (c) 2020 Dani Biró |
| [jsQR](https://github.com/cozmo/jsQR) | 二维码识别 | Apache-2.0 | Copyright (c) 2017 Cosmo Wolfe |
| [tldts](https://github.com/remusao/tldts) | 可注册域名解析 | MIT | Copyright (c) 2017 Thomas Parisot |
| [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) | 二维码生成 | MIT | Copyright (c) 2009 Kazuhiko Arase |

## 网站图标

`assets/logos/` 中的网站图标用于识别对应网站，相关商标归各网站所有者所有。
图标取自各站点公开的 favicon / 品牌资源；部分品牌图标来自
[Simple Icons](https://simpleicons.org/)（CC0 1.0）。这些图标不表示任何隶属或背书关系。

## KeePassXC

- 项目：https://github.com/keepassxreboot/keepassxc
- 许可证：GPL-2.0-or-later
- 复用部分：`src/core/Totp.cpp`、`src/core/Base32.cpp` 的算法与边界行为，
  以及 KDBX 4 条目字段约定（`otp` 属性中的 `otpauth://` URI、
  `TimeOtp-*`、`TOTP Seed` / `TOTP Settings` 兼容格式）。
- 本项目不是 KeePassXC 官方项目，与其维护者无关。

完整的 GPL v2 文本见项目根目录的 `LICENSE`。
