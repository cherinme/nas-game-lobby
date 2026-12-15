# NAS 域名 + HTTPS 反向代理配置指南（支持 PWA 与 WebSocket 实时对战）

手机浏览器（特别是 iOS Safari 与 Android Chrome）启用 **PWA 离线缓存（Service Worker）** 及 **“添加到主屏幕”全屏 App 体验** 必须通过 **HTTPS** 访问；同时多人联机依赖 **WebSocket（WSS）** 长连接，因此反向代理必须放行 `Upgrade` / `Connection` 请求头并设置合理的读写超时。

以下以容器监听 `http://127.0.0.1:3000`（或你的 NAS 内网 IP `http://192.168.1.10:3000`）为例。

---

## 1. Nginx / OpenResty / 宝塔 / 1Panel

```nginx
server {
    listen 443 ssl http2;
    server_name game.example.com;

    ssl_certificate     /path/to/fullchain.pem;
    ssl_certificate_key /path/to/privkey.pem;

    # 静态资源与普通 API
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # WebSocket 支持（Socket.IO）
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";

        # 长连接防断流超时（建议至少 1 小时）
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }

    # Service Worker 禁止被代理层强缓存，确保新版本及时生效
    location = /sw.js {
        proxy_pass http://127.0.0.1:3000;
        add_header Cache-Control "no-cache, no-store, must-revalidate";
    }
}
```

---

## 2. Caddy（最省心，自动申请 HTTPS 证书）

```caddyfile
game.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

Caddy v2 默认自动透传 WebSocket 协议头并自动续签 Let's Encrypt 证书。

---

## 3. 群晖 DSM 自带反向代理

1. 打开 **控制面板 → 登录门户 → 高级 → 反向代理服务器 → 新增**。
2. 来源：协议 `HTTPS`，主机名填写你的域名（如 `game.example.com`），端口 `443`（或自定义 HTTPS 端口）。
3. 目的地：协议 `HTTP`，主机名 `localhost`（或 NAS 内网 IP），端口 `3000`。
4. **关键一步**：切换到 **自定义标题** 标签页 → 点击 **新增 → WebSocket**（群晖会自动补齐 `Upgrade` 和 `Connection` 两个请求头）。
5. 切换到 **高级设置** → 将 **代理读取超时 / 代理发送超时** 改为 `3600`。
6. 保存即可。

---

## 4. Lucky（国产 NAS 常用反代神器）

1. 在 **Web 服务** 中新建 HTTPS 规则，配置好 ACME 自动证书。
2. 添加子规则：前端域名填 `game.example.com`，后端地址填 `http://127.0.0.1:3000`。
3. 确认已勾选 **WebSocket 支持**（默认开启）及透传真实 IP 请求头。

---

## 5. 手机端安装为桌面 App（PWA）

- **iPhone (Safari)**：访问你的 `https://` 域名 → 点底部 **分享** 按钮 → 选择 **添加到主屏幕** → 从桌面图标打开即为全屏独立 App。
- **Android (Chrome / Edge / 夸克 / 系统浏览器)**：访问域名后点击菜单中的 **安装应用 / 添加到主屏幕**。
- 首次进入后，可点击大厅右上角 **离线缓存** → 点击 **一键缓存全部 18 款游戏**，聚会前用 Wi-Fi 预下载完毕，后续进房秒开、单机小游戏断网也能畅玩。
