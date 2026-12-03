import http from 'http';
import net from 'net';

const PORT = Number(process.env.GATEWAY_PORT || 8080);
const HOST = process.env.GATEWAY_HOST || '0.0.0.0';

const ROUTES = [
  {
    prefix: '/mc',
    targetHost: '127.0.0.1',
    targetPort: 3000,
    stripPrefix: true,
    name: 'Minecraft 26.3 Web Dashboard',
  },
];

// 直接對根路徑開放或由相對/絕對引用產生的 Minecraft Dashboard 路徑
const MC_PASSTHROUGH_PREFIXES = [
  '/join',
  '/player',
  '/api/',
  '/styles.css',
  '/app.js',
  '/join.js',
  '/favicon.ico',
];

function resolveUpstream(reqUrl, headers = {}) {
  const urlPath = (reqUrl || '/').split('?')[0];

  for (const r of ROUTES) {
    if (urlPath === r.prefix || urlPath.startsWith(`${r.prefix}/`)) {
      const rewritten = r.stripPrefix ? (reqUrl.slice(r.prefix.length) || '/') : reqUrl;
      return { host: r.targetHost, port: r.targetPort, path: rewritten.startsWith('/') ? rewritten : `/${rewritten}` };
    }
  }

  for (const p of MC_PASSTHROUGH_PREFIXES) {
    if (urlPath === p || urlPath.startsWith(p)) {
      return { host: '127.0.0.1', port: 3000, path: reqUrl };
    }
  }

  const referer = String(headers.referer || '');
  if (referer.includes('/mc') || referer.includes('/join') || referer.includes('/player')) {
    return { host: '127.0.0.1', port: 3000, path: reqUrl };
  }

  return null;
}

function renderIndexHtml() {
  return `<!DOCTYPE html>
<html lang="zh-TW">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Antigravity Gateway — 服務入口</title>
  <style>
    body { margin:0; font-family: system-ui, -apple-system, "Microsoft JhengHei UI", sans-serif; background:#0b0f17; color:#e6edf3; display:flex; align-items:center; justify-content:center; min-height:100vh; }
    .card { background:#151c28; border:1px solid #263248; border-radius:14px; padding:28px; width:min(520px, 92vw); box-shadow:0 16px 40px rgba(0,0,0,0.4); }
    h1 { margin:0 0 8px; font-size:20px; }
    p { margin:0 0 20px; color:#9aa5b4; font-size:14px; }
    .links { display:flex; flex-direction:column; gap:10px; }
    a { display:flex; justify-content:space-between; align-items:center; padding:12px 16px; border-radius:10px; background:#1c2638; color:#e6edf3; text-decoration:none; border:1px solid #2c3b55; font-weight:600; }
    a:hover { border-color:#10b981; color:#34d399; }
    span.sub { font-size:12px; color:#9aa5b4; font-weight:400; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Antigravity Gateway 統一入口</h1>
    <p>單一 Tunnel 反向代理（運行於 :${PORT}）</p>
    <div class="links">
      <a href="/mc/"><span>⛏ Minecraft 26.3 Web Dashboard</span><span class="sub">/mc/ → :3000</span></a>
      <a href="/join"><span>🎮 Minecraft 玩家中心 / 註冊頁</span><span class="sub">/join → :3000/join</span></a>
    </div>
  </div>
</body>
</html>`;
}

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (urlPath === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      status: 'ok',
      service: 'antigravity-gateway',
      port: PORT,
      routes: [
        { path: '/mc/', target: 'http://127.0.0.1:3000/' },
        { path: '/join', target: 'http://127.0.0.1:3000/join' },
      ],
    }));
    return;
  }

  if (urlPath === '/mc') {
    const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
    res.writeHead(302, { Location: `/mc/${qs}` });
    res.end();
    return;
  }

  if (urlPath === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(renderIndexHtml());
    return;
  }

  const upstream = resolveUpstream(req.url, req.headers);
  if (!upstream) {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, error: '找不到對應的服務路由' }));
    return;
  }

  const headers = {
    ...req.headers,
    host: `${upstream.host}:${upstream.port}`,
    'x-forwarded-host': req.headers.host || '',
    'x-forwarded-proto': req.headers['x-forwarded-proto'] || 'http',
    'x-forwarded-for': req.headers['x-forwarded-for'] || req.socket.remoteAddress || '',
  };

  const proxyReq = http.request(
    {
      hostname: upstream.host,
      port: upstream.port,
      path: upstream.path,
      method: req.method,
      headers,
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
      proxyRes.pipe(res, { end: true });
    }
  );

  proxyReq.on('error', (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: `上游服務暫時無法連線: ${err.message}` }));
    } else {
      res.end();
    }
  });

  req.pipe(proxyReq, { end: true });
});

server.on('upgrade', (req, socket, head) => {
  const upstream = resolveUpstream(req.url, req.headers) || { host: '127.0.0.1', port: 3000, path: req.url || '/' };
  const upstreamSocket = net.connect(upstream.port, upstream.host, () => {
    let rawReq = `${req.method} ${upstream.path} HTTP/${req.httpVersion}\r\n`;
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const k = req.rawHeaders[i];
      const v = k.toLowerCase() === 'host' ? `${upstream.host}:${upstream.port}` : req.rawHeaders[i + 1];
      rawReq += `${k}: ${v}\r\n`;
    }
    rawReq += '\r\n';
    upstreamSocket.write(rawReq);
    if (head && head.length) {
      upstreamSocket.write(head);
    }
    upstreamSocket.pipe(socket);
    socket.pipe(upstreamSocket);
  });

  upstreamSocket.on('error', () => {
    socket.destroy();
  });
  socket.on('error', () => {
    upstreamSocket.destroy();
  });
});

server.listen(PORT, HOST, () => {
  console.log(`Antigravity-Gateway listening on http://${HOST}:${PORT}`);
});
