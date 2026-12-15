# 🎮 NAS 联机游戏大厅（NAS Game Lobby）

一款专为 **私有 NAS Docker 部署** 与 **手机端 PWA 可缓存体验** 打造的多人联机小游戏大厅：

- **Docker 单容器服务端**：内置 Node.js + Fastify + Socket.IO + SQLite（WAL），无需外部数据库或 CDN，待机内存极低，通过 GitHub Actions 自动构建 `linux/amd64` 与 `linux/arm64` 双架构镜像发布至 GHCR。
- **手机端 PWA 应用体验**：通过你的 NAS 域名 + HTTPS 访问即可一键“添加到主屏幕”全屏运行；支持按游戏分包缓存与 **一键缓存全部 18 款游戏**，断网仍可畅玩单人游戏并在恢复联网后自动同步全服排行榜。
- **公网暗号保护**：内置 `ACCESS_PASSCODE` 服务端签名鉴权与防暴力破解限流，首次输入暗号即记住本机，既防陌生人乱入又零注册门槛。
- **内置全量 18 款经典小游戏 + 专属背景音乐 + 插件化扩展**：涵盖棋牌桌游、聚会派对、轻度实时对战、单人离线冲榜四大类；大厅与全部 18 款游戏均配齐风格各异的纯离线循环背景音乐（BGM 独立开关与音量调节、手机切后台自动静音），并支持通过 `/data/custom-games` 目录热挂载外置静态 HTML5 小游戏。

---

## 📦 内置 18 款小游戏一览

| 分类 | 游戏清单 | 特性 |
| :--- | :--- | :--- |
| **棋牌 / 桌游回合制（7 款）** | 五子棋、井字棋、翻翻棋（暗棋）、飞行棋、中国象棋、UNO、欢乐斗地主 | 服务端权威校验、手牌严格私密隔离、支持 AI 补位、手机防误触落子、悔棋 |
| **聚会派对类（4 款）** | 你画我猜、谁是卧底、狼人杀（轻法官自动主持）、抢答竞猜 | 实时触屏画板、按住掀牌防偷窥、自动法官夜晚私密操作、后台自定义熟人词库与题库 |
| **轻度实时对战（4 款）** | 贪吃蛇大作战、双人桌面冰球、反应力 PK、坦克大战 | 服务端高频 Tick 同步、手机虚拟摇杆 / 双端镜像推杆视角、支持 AI 机器人 |
| **单人离线冲榜（3 款）** | 2048、俄罗斯方块、扫雷 | 纯离线可用、本地自动保存进度、IndexedDB 离线成绩队列、联网自动同步 NAS 日榜/总榜 |

---

## 🚀 NAS 一键部署（Docker Compose）

本仓库通过 GitHub Actions 自动构建多架构镜像并发布到 GHCR：`ghcr.io/cherinme/nas-game-lobby:latest`（同时支持 x86_64 群晖/飞牛/Unraid 与 ARM64 树莓派/ARM NAS，无需本地编译）。

### 1. 创建 `docker-compose.yml`

```yaml
services:
  nas-game-lobby:
    image: ghcr.io/cherinme/nas-game-lobby:latest
    container_name: nas-game-lobby
    restart: unless-stopped
    ports:
      - "3000:3000"
    environment:
      - PORT=3000
      - DATA_DIR=/data
      # 大厅访问暗号（强烈建议公网访问时修改为自己的暗号；留空则免密公开）
      - ACCESS_PASSCODE=play2026
      # 管理后台口令（用于维护词库、题库与活跃房间；留空则禁用后台）
      - ADMIN_PASSCODE=admin2026
      - ROOM_IDLE_TIMEOUT_MINUTES=30
      - TZ=Asia/Shanghai
    volumes:
      - ./data:/data
    healthcheck:
      test: ["CMD", "node", "-e", "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 15s
```

### 2. 启动与更新

```bash
# 启动
docker compose up -d

# 升级到最新版本（数据保存在 ./data 卷中，升级不丢战绩与词库）
docker compose pull && docker compose up -d
```

> **提示**：如果你在 NAS 上使用 **群晖 Container Manager / 飞牛 fnOS Docker / 极空间 / Unraid**，直接导入上述 Compose 配置即可；确保给容器配置 **HTTPS 反向代理 + WebSocket 转发**，以启用完整手机 PWA 离线缓存体验。详细配置见 [反向代理配置指南](docs/reverse-proxy.md)。

---

## 📱 配套 Android APK（脱离 NAS 独立服务端 + 客户端与网页 100% 互通）

除了通过 NAS Docker + 手机浏览器 PWA 游玩，本仓库还提供 **配套 Android APK**（自动由 GitHub Actions 构建并发布在 [Releases 页面](https://github.com/cherinme/nas-game-lobby/releases/tag/android-latest)）：

- **🌐 客户端模式（连接 NAS 或好友手机）**：输入你的 NAS 域名（`https://...`）或直接扫码，与 iPhone Safari、安卓浏览器、电脑网页端 **100% 互通同房对战**，记住历史服务器一键切换。
- **📡 手机独立做服务端（脱离 NAS 随时开局）**：APK 内嵌完整游戏服务端（Node.js + 全部 18 款小游戏引擎 + 前台保活服务）。在露营、聚会、无 NAS 环境下，只需打开手机热点或连同一 Wi-Fi，点一下 **启动手机独立游戏服务端**，屏幕自动生成局域网地址与二维码——周围朋友无论用 **iPhone 浏览器、安卓浏览器还是本 APK**，扫码即进房开战！
- **✈️ 纯离线单机 + AI 人机模式**：无任何网络时，一键启动本机回环引擎，不仅能离线玩 2048 / 俄罗斯方块 / 扫雷，还能与内置 AI 离线对弈五子棋、象棋、翻翻棋、飞行棋、UNO、斗地主、贪吃蛇、桌面冰球、坦克大战！

---

## 📱 手机端 PWA 安装与离线缓存

1. 用手机浏览器访问你的 `https://<NAS域名>`。
2. 输入你配置的 `ACCESS_PASSCODE`（本机仅需输入一次），设置昵称与头像进入大厅。
3. **添加到桌面**：
   - **iOS Safari**：底部“分享” → **添加到主屏幕**。
   - **Android Chrome / Edge**：浏览器菜单 → **安装应用 / 添加到主屏幕**。
4. **预缓存全部游戏**：点击底部 **离线缓存** → 点击 **一键缓存全部 18 款游戏**，即可把所有游戏前端分包常驻手机本地。

---

## 🧩 塞入你自己的小游戏（两种扩展方式）

### 方式一：外置静态 HTML5 小游戏热挂载（无需重打镜像）
将任意纯前端 HTML5 小游戏目录放入 NAS 映射目录 `./data/custom-games/<英文目录名>/`：

```text
data/custom-games/my-game/
├── index.html   # 必需
└── game.json    # 可选元数据
```

`game.json` 示例：
```json
{
  "name": "像素飞鸟",
  "icon": "🐦",
  "summary": "我的自定义小游戏",
  "category": "solo",
  "scoreDirection": "higher",
  "scoreUnit": "分"
}
```

游戏结束时调用下面一行代码，即可把成绩上报到 NAS 全服排行榜：
```js
window.parent.postMessage({ type: 'NGL_SUBMIT_SCORE', score: 128 }, '*');
```

### 方式二：按插件规范开发新的联机游戏
1. 在 `packages/shared/src/catalog.ts` 中注册游戏元数据（`GameManifest`）。
2. 在 `apps/server/src/games/` 中实现 `ServerGamePlugin` 并在 `registerAll.ts` 注册。
3. 在 `apps/web/src/games/` 中实现 React 组件并在 `registry.ts` 与 `vite.config.ts` 中登记。
4. 推送至 GitHub `main` 分支，GitHub Actions 自动验证并构建发布新版多架构镜像。

---

## 🛠️ 本地开发与测试

需要 Node.js `>= 22.13`（推荐 Node 24 LTS，内置 `node:sqlite` 零 C++ 编译依赖）：

```bash
npm install
npm run typecheck
npm run build
npm test

# 启动完整服务（默认 http://127.0.0.1:3000）
npm start
```

更多需求背景与系统架构说明请参阅 [需求规格与架构设计文档](docs/PRD.md)。
