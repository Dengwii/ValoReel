# ValoReel（无畏影集）

<p align="center">
  <strong>专为《无畏契约》本地“无畏时刻（ACLOS）”打造的高光资料库与可视化剪辑工具</strong>
</p>

<p align="center">
  <img alt="Client" src="https://img.shields.io/badge/Client-%E6%97%A0%E7%95%8F%E6%97%B6%E5%88%BB%20(ACLOS)-ff4655?style=flat-square" />
  <img alt="Platform" src="https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6?style=flat-square" />
  <img alt="Runtime" src="https://img.shields.io/badge/Node.js-14%2B-339933?style=flat-square" />
  <img alt="Dependencies" src="https://img.shields.io/badge/Dependencies-Zero-2cd4a3?style=flat-square" />
  <img alt="Storage" src="https://img.shields.io/badge/Database-Read--Only-6c757d?style=flat-square" />
</p>

> **适用范围说明**：本工具**仅适用于内置“无畏时刻（ACLOS）”自动录制功能的《无畏契约》客户端**，暂不支持未内置该组件的 Riot Client 国际服。

**ValoReel** 是一款轻量、零第三方依赖的本地桌面工具，用于在无需启动游戏客户端的情况下，统一管理、筛选、回放和剪辑《无畏契约》在本地生成的“无畏时刻”高光视频与游戏截图。

所有本地数据解析均以**只读方式**进行，不修改官方客户端数据库，不联网上传任何个人录像或战绩数据。

---

## 环境要求

- **操作系统**：Windows 10 / Windows 11
- **运行环境**：[Node.js](https://nodejs.org/) v14.0 及以上（**零第三方 npm 依赖，无需执行 `npm install`**）
- **浏览器**：Microsoft Edge 或 Google Chrome（用于以独立桌面应用窗口模式运行）
- **FFmpeg（可选，仅剪辑导出需要）**：按以下顺序自动检测，无需手动配置：
  1. 偏好设置中自定义指定的路径
  2. 项目目录下的 `ffmpeg.exe` 或 `bin/ffmpeg.exe`
  3. 本机 `C:` ~ `H:` 盘《无畏契约》内置录制组件自带的 `ffmpeg.exe`
  4. 系统环境变量 `PATH` 中的 `ffmpeg.exe`

---

## 快速开始

### 方式一：独立桌面窗口启动（推荐）
直接双击项目根目录下的：
- `启动ValoReel.vbs`（无命令行黑框，静默启动服务并以独立窗口打开）
- 或 `启动ValoReel.bat`

### 方式二：命令行启动
```bash
git clone https://github.com/Dengwii/ValoReel.git
cd ValoReel
node server.js
```
启动后在浏览器访问 `http://127.0.0.1:17420` 即可。

---

## 快捷键说明

| 快捷键 | 适用范围 | 功能说明 |
| :--- | :--- | :--- |
| `Space` | 视频详情 | 播放 / 暂停 |
| `←` / `→` | 视频详情 | 快退 / 快进 5 秒 |
| `[` / `]` | 视频详情 | 跳转至上一个 / 下一个击杀红点 |
| `↑` / `↓` | 视频详情 | 增大 / 减小音量 |
| `M` | 视频详情 | 静音 / 取消静音 |
| `F` | 视频详情 | 进入 / 退出全屏 |
| `S` | 剪辑模式 | 在当前播放头位置分割片段 |
| `Delete` / `Backspace` | 剪辑模式 | 删除当前选中的片段 |
| `Esc` | 全局 | 关闭弹窗或下拉菜单 |

---

## 隐私与数据安全

- **全程只读官方数据**：对 `%APPDATA%\ACLOS\WonderfulDb` 与 `config.json` 仅做只读解析，绝不写入或篡改任何官方客户端文件。
- **纯本地运行**：服务仅监听 `127.0.0.1:17420`，除按需拉取并本地缓存官方静态特工/地图图标资源外，无任何第三方数据上报。
- **SMB 凭据隔离**：连接加密 SMB 共享时，账号密码交由 Windows 系统原生 `cmdkey` / 凭据管理器处理，不以明文保存在 `app-config.json` 中。

---

## 常见问题

**Q：支持 Riot Client 国际服吗？**  
A：不支持。国际服客户端未内置腾讯 ACLOS“无畏时刻”自动录制组件，不会生成 `WonderfulDb` 数据库与 `wonderfulVideos<OpenID>` 目录结构，因此本工具仅适用于内置无畏时刻的《无畏契约》客户端。

**Q：为什么部分更早期的历史录像没有显示特工头像、地图和 KDA？**  
A：官方本地 `WonderfulDb` 仅保留最近 100 场对局的详细记录，超出后会从数据库移除索引但视频仍留在硬盘中。本工具会尽可能通过 `snapshot` 快照库与旧版文件名补全信息，对于仅存哈希命名的早期录像则展示为历史录像，仍支持正常播放、倍速、剪辑与连杀类型筛选。

**Q：如何访问存放在 NAS / 其他主机 SMB 共享中的录像？**  
A：点击右上角账号胶囊打开「切换账号 / 目录」，在底部输入框填写 UNC 路径（如 `\\192.168.1.10\Videos\Valorant`）即可；既可直接指向 `wonderfulVideos<OpenID>`，也可指向其上级目录自动识别其中的多个账号。如需认证，界面会自动弹出 SMB 登录框。

---

## 免责声明

本项目为独立开源的个人本地工具，仅用于整理与浏览用户自己电脑上已生成的本地录像文件，与 **Riot Games** 或 **腾讯游戏（Tencent Games）** 无任何官方关联。《无畏契约（VALORANT）》及相关商标、游戏素材版权均归其各自所有者所有。

## License

[MIT](https://opensource.org/licenses/MIT)
