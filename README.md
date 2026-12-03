# Antigravity-Gateway

輕量級本機反向代理閘道（純 Node.js 內建模組），搭配單一 Cloudflare Tunnel 提供固定入口與子路徑分流。

- / : 統一服務入口頁
- /health : 健康檢查
- /mc/、/join : 導向 Minecraft 26.3 Dashboard (:3000)
- 支援 WebSocket 透傳轉發
