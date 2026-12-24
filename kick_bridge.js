/**
 * kick_bridge.js — Single-File Cloud Kick Bridge + Embedded Dashboard + OAuth 2.1 + Webhooks
 *
 * No public/ folder required — the dashboard is served directly from DASHBOARD_HTML below.
 *
 * Routes:
 *   GET  /               -> Embedded dark cyberpunk dashboard
 *   GET  /dashboard      -> Embedded dark cyberpunk dashboard
 *   GET  /health         -> Bridge status, OAuth state, OBS client count
 *   GET  /auth/login     -> Starts Kick OAuth 2.1 PKCE login flow
 *   GET  /auth/callback  -> Exchanges auth code, fetches profile & subscribes chat webhook
 *   POST /webhook/kick   -> Receives official Kick webhooks (e.g. chat.message.sent)
 *   POST /api/chat       -> Sends chat message via Kick API (Bearer BRIDGE_TOKEN_SECRET)
 *   POST /api/trigger    -> Broadcasts OBS trigger payload (Bearer BRIDGE_TOKEN_SECRET)
 *   POST /token          -> Fallback Centrifugo JWT update (Bearer BRIDGE_TOKEN_SECRET)
 *   WS   /               -> Live OBS overlay & dashboard event stream
 */

const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const WebSocket = require('ws');

// ─────────────────────────────────────────────────────────────────────────────
// CONFIGURATION (ENV-DRIVEN)
// ─────────────────────────────────────────────────────────────────────────────
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '0.0.0.0';

let channelName = (process.env.CHANNEL_NAME || 'voodoogirl').trim();
let broadcasterUserId = Number(process.env.BROADCASTER_USER_ID || 2009713);
let chatroomId = Number(process.env.CHATROOM_ID || 2002217);

const BRIDGE_TOKEN_SECRET = (process.env.BRIDGE_TOKEN_SECRET || '').trim();

// Kick OAuth 2.1 (id.kick.com)
const KICK_CLIENT_ID = (process.env.KICK_CLIENT_ID || '').trim();
const KICK_CLIENT_SECRET = (process.env.KICK_CLIENT_SECRET || '').trim();
const KICK_REDIRECT_URI = (process.env.KICK_REDIRECT_URI || '').trim();
const KICK_SCOPES = (
    process.env.KICK_SCOPES || 'user:read channel:read chat:write events:subscribe'
).trim();
const OAUTH_STATE_FILE = (process.env.OAUTH_STATE_FILE || '').trim();

// Optional Centrifugo fallback / auto-refresh
const AUTH_CONNECTION_URL = (
    process.env.KICK_AUTH_CONNECTION_URL ||
    'https://web.kick.com/api/v1/realtime/auth/connection'
).trim();
const CENTRIFUGO_CLIENT_ID = (process.env.CENTRIFUGO_CLIENT_ID || '172248').trim();
const REFRESH_LEAD_MS = Number(process.env.TOKEN_REFRESH_LEAD_MS || 120_000);

let currentToken = (process.env.CENTRIFUGO_TOKEN || '').trim();
let currentUrl = (
    process.env.CENTRIFUGO_URL ||
    'wss://realtime.us-east-1.platform.kick.com/connection/websocket'
).trim();

const VIEWER_WS_TOKEN = (process.env.KICK_VIEWER_TOKEN || '').trim();
const ENABLE_VIEWER_WS = process.env.ENABLE_VIEWER_WS === '1';
const KICK_BEARER_TOKEN = (process.env.KICK_BEARER_TOKEN || '').trim();
const KICK_COOKIE = (process.env.KICK_COOKIE || '').trim();

// ─────────────────────────────────────────────────────────────────────────────
// EMBEDDED DASHBOARD HTML (NO public/ FOLDER NEEDED)
// ─────────────────────────────────────────────────────────────────────────────
const DASHBOARD_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>VoodooGirl // Kick Bridge Dashboard</title>
  <style>
    :root {
      --bg: #07080f;
      --panel: #0f1220;
      --panel-alt: #14182b;
      --border: #252b48;
      --cyan: #00f0ff;
      --pink: #ff2a85;
      --green: #00ff9d;
      --amber: #ffb800;
      --red: #ff3b5c;
      --text: #eef2ff;
      --muted: #8b95b8;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
      background:
        radial-gradient(circle at 12% 10%, rgba(0, 240, 255, 0.12), transparent 35%),
        radial-gradient(circle at 88% 12%, rgba(255, 42, 133, 0.12), transparent 35%),
        var(--bg);
      color: var(--text);
      min-height: 100vh;
      padding: 20px;
    }
    .shell { max-width: 1220px; margin: 0 auto; display: grid; gap: 16px; }
    .topbar {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
      gap: 14px; background: linear-gradient(135deg, rgba(15, 18, 32, 0.95), rgba(20, 24, 43, 0.92));
      border: 1px solid var(--border); border-radius: 14px; padding: 16px 20px;
      box-shadow: 0 0 28px rgba(0, 240, 255, 0.08);
    }
    .brand { display: flex; flex-direction: column; gap: 4px; }
    .brand h1 {
      font-size: 1.35rem; letter-spacing: 0.06em; text-transform: uppercase;
      background: linear-gradient(90deg, var(--cyan), var(--pink));
      -webkit-background-clip: text; -webkit-text-fill-color: transparent; font-weight: 800;
    }
    .brand span { font-size: 0.82rem; color: var(--muted); letter-spacing: 0.04em; }
    .auth-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .btn {
      border: 1px solid var(--border); background: var(--panel-alt); color: var(--text);
      padding: 10px 16px; border-radius: 10px; font-weight: 700; font-size: 0.88rem;
      cursor: pointer; transition: transform 0.12s ease, box-shadow 0.15s ease, border-color 0.15s ease;
      text-decoration: none; display: inline-flex; align-items: center; gap: 8px;
    }
    .btn:hover { transform: translateY(-1px); border-color: var(--cyan); box-shadow: 0 0 14px rgba(0, 240, 255, 0.25); }
    .btn-kick {
      background: linear-gradient(135deg, #00e676, #00c853); color: #06120a;
      border-color: #00ff9d; box-shadow: 0 0 18px rgba(0, 255, 157, 0.28);
    }
    .btn-kick:hover { border-color: #ffffff; box-shadow: 0 0 24px rgba(0, 255, 157, 0.45); }
    .btn-pink {
      background: linear-gradient(135deg, var(--pink), #b81d62);
      border-color: rgba(255, 42, 133, 0.7); color: #fff;
    }
    .btn-pink:hover { box-shadow: 0 0 18px rgba(255, 42, 133, 0.4); border-color: #fff; }
    .btn-cyan {
      background: linear-gradient(135deg, rgba(0, 240, 255, 0.22), rgba(0, 140, 255, 0.22));
      border-color: rgba(0, 240, 255, 0.6); color: var(--cyan);
    }
    .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
    .card {
      background: rgba(15, 18, 32, 0.92); border: 1px solid var(--border);
      border-radius: 14px; padding: 16px;
    }
    .stat-label { font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.1em; color: var(--muted); margin-bottom: 6px; }
    .stat-value { font-size: 1.05rem; font-weight: 700; display: flex; align-items: center; gap: 8px; }
    .dot { width: 10px; height: 10px; border-radius: 50%; background: var(--amber); box-shadow: 0 0 10px var(--amber); flex-shrink: 0; }
    .dot.ok { background: var(--green); box-shadow: 0 0 10px var(--green); }
    .dot.err { background: var(--red); box-shadow: 0 0 10px var(--red); }
    .main-grid { display: grid; grid-template-columns: 1.15fr 1fr; gap: 16px; }
    @media (max-width: 900px) { .main-grid { grid-template-columns: 1fr; } }
    .section-title {
      display: flex; align-items: center; justify-content: space-between;
      margin-bottom: 12px; padding-bottom: 8px; border-bottom: 1px solid var(--border);
    }
    .section-title h2 { font-size: 0.95rem; text-transform: uppercase; letter-spacing: 0.08em; color: var(--cyan); }
    .trigger-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(145px, 1fr)); gap: 10px; margin-bottom: 16px; }
    .trigger-btn {
      background: var(--panel-alt); border: 1px solid var(--border); border-radius: 10px;
      padding: 14px 10px; color: var(--text); font-weight: 700; font-size: 0.85rem;
      cursor: pointer; display: flex; flex-direction: column; align-items: center; gap: 6px; transition: all 0.14s ease;
    }
    .trigger-btn span.sub { font-size: 0.7rem; font-weight: 500; color: var(--muted); }
    .trigger-btn:hover { border-color: var(--pink); box-shadow: 0 0 16px rgba(255, 42, 133, 0.28); transform: translateY(-2px); }
    .field-row { display: flex; gap: 8px; margin-top: 8px; flex-wrap: wrap; }
    input[type="text"], input[type="password"] {
      flex: 1; min-width: 180px; background: #090b14; border: 1px solid var(--border);
      border-radius: 8px; padding: 9px 12px; color: var(--text); font-size: 0.85rem; outline: none;
    }
    input:focus { border-color: var(--cyan); box-shadow: 0 0 0 2px rgba(0, 240, 255, 0.15); }
    .chat-box {
      height: 360px; overflow-y: auto; background: #090b14; border: 1px solid var(--border);
      border-radius: 10px; padding: 12px; display: flex; flex-direction: column; gap: 8px; font-size: 0.88rem;
    }
    .chat-msg {
      padding: 7px 10px; border-radius: 8px; background: rgba(20, 24, 43, 0.75);
      border-left: 3px solid var(--cyan); line-height: 1.35; word-break: break-word;
    }
    .chat-msg.sys { border-left-color: var(--pink); color: var(--muted); font-size: 0.8rem; }
    .chat-user { font-weight: 800; color: var(--cyan); margin-right: 6px; }
    .chat-time { font-size: 0.7rem; color: var(--muted); float: right; margin-left: 8px; }
    .toast { margin-top: 10px; font-size: 0.8rem; min-height: 1.2em; color: var(--green); }
    .toast.err { color: var(--red); }
    details { margin-top: 14px; border-top: 1px solid var(--border); padding-top: 10px; }
    summary { cursor: pointer; font-size: 0.8rem; color: var(--muted); font-weight: 600; user-select: none; }
    summary:hover { color: var(--cyan); }
  </style>
</head>
<body>
  <div class="shell">
    <header class="topbar">
      <div class="brand">
        <h1>VoodooGirl // Kick Bridge</h1>
        <span>Live Channel Control &amp; OBS Overlay Relay</span>
      </div>
      <div class="auth-actions">
        <a href="/auth/login" class="btn btn-kick" id="connectKickBtn">⚡ Connect with Kick</a>
        <button class="btn btn-cyan" id="copyWsBtn" type="button">Copy OBS WS URL</button>
      </div>
    </header>

    <section class="stats">
      <div class="card">
        <div class="stat-label">Channel Connection</div>
        <div class="stat-value">
          <span class="dot" id="kickDot"></span>
          <span id="kickStatus">Checking...</span>
        </div>
      </div>
      <div class="card">
        <div class="stat-label">Connected Channel</div>
        <div class="stat-value" id="channelName">#voodoogirl</div>
      </div>
      <div class="card">
        <div class="stat-label">OBS Overlays Active</div>
        <div class="stat-value" id="obsCount">0 connected</div>
      </div>
      <div class="card">
        <div class="stat-label">Token / Auth Status</div>
        <div class="stat-value" id="tokenExpiry">—</div>
      </div>
    </section>

    <div class="main-grid">
      <section class="card">
        <div class="section-title">
          <h2>Manual OBS Trigger Deck</h2>
          <span style="font-size:0.75rem;color:var(--muted);">Sends to connected overlays</span>
        </div>

        <div class="trigger-grid">
          <button class="trigger-btn" type="button" data-action="sabotage_spin">
            🎡 Spin Wheel<span class="sub">sabotage_spin</span>
          </button>
          <button class="trigger-btn" type="button" data-action="avatar_wave">
            👋 Avatar Wave<span class="sub">avatar_wave</span>
          </button>
          <button class="trigger-btn" type="button" data-action="avatar_dance">
            💃 Dance Party<span class="sub">avatar_dance</span>
          </button>
          <button class="trigger-btn" type="button" data-action="avatar_jump">
            🦘 Crowd Jump<span class="sub">avatar_jump</span>
          </button>
          <button class="trigger-btn" type="button" data-action="start_race">
            🏁 Start Race<span class="sub">start_race</span>
          </button>
          <button class="trigger-btn" type="button" data-action="test_alert">
            ✨ Test Alert<span class="sub">test_alert</span>
          </button>
        </div>

        <div class="stat-label" style="margin-top:6px;">Admin Secret (required for protected actions)</div>
        <div class="field-row">
          <input type="password" id="adminSecret" placeholder="BRIDGE_TOKEN_SECRET (saved in browser)" />
          <button class="btn" id="saveSecretBtn" type="button">Save</button>
        </div>

        <div class="stat-label" style="margin-top:14px;">Custom Trigger Payload</div>
        <div class="field-row">
          <input type="text" id="customAction" placeholder="e.g. boss_spawn" />
          <button class="btn btn-pink" id="sendCustomBtn" type="button">Fire</button>
        </div>

        <div class="toast" id="actionToast"></div>

        <details>
          <summary>Manual Centrifugo JWT Fallback (optional)</summary>
          <div class="field-row">
            <input type="password" id="jwtInput" placeholder="Paste eyJ... Centrifugo JWT" />
            <button class="btn btn-cyan" id="pushJwtBtn" type="button">Update JWT</button>
          </div>
        </details>
      </section>

      <section class="card">
        <div class="section-title">
          <h2>Live Chat Feed</h2>
          <button class="btn" id="clearChatBtn" type="button" style="padding:4px 10px;font-size:0.74rem;">Clear</button>
        </div>
        <div class="chat-box" id="chatBox">
          <div class="chat-msg sys">Connecting to bridge WebSocket...</div>
        </div>
        <div class="field-row" style="margin-top: 12px;">
          <input type="text" id="chatSendInput" maxlength="500" placeholder="Send a message to Kick chat..." />
          <button class="btn btn-kick" id="chatSendBtn" type="button">Send</button>
        </div>
        <div class="toast" id="chatToast" style="margin-top:6px;"></div>
      </section>
    </div>
  </div>

  <script>
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = proto + '//' + location.host;
    const chatBox = document.getElementById('chatBox');
    const toastEl = document.getElementById('actionToast');
    const secretInput = document.getElementById('adminSecret');
    const chatSendInput = document.getElementById('chatSendInput');
    const chatSendBtn = document.getElementById('chatSendBtn');
    const chatToast = document.getElementById('chatToast');

    secretInput.value = localStorage.getItem('bridge_secret') || '';

    function showToast(msg, isErr) {
      toastEl.textContent = msg;
      toastEl.className = isErr ? 'toast err' : 'toast';
      setTimeout(() => { if (toastEl.textContent === msg) toastEl.textContent = ''; }, 4000);
    }

    function showChatToast(msg, isErr) {
      chatToast.textContent = msg;
      chatToast.className = isErr ? 'toast err' : 'toast';
      setTimeout(() => { if (chatToast.textContent === msg) chatToast.textContent = ''; }, 4000);
    }

    function appendMsg(opts) {
      const div = document.createElement('div');
      div.className = opts.sys ? 'chat-msg sys' : 'chat-msg';
      const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const t = document.createElement('span');
      t.className = 'chat-time';
      t.textContent = time;
      div.appendChild(t);
      if (!opts.sys && opts.username) {
        const u = document.createElement('span');
        u.className = 'chat-user';
        u.textContent = opts.username + ':';
        div.appendChild(u);
      }
      const c = document.createElement('span');
      c.textContent = opts.content;
      div.appendChild(c);
      chatBox.appendChild(div);
      chatBox.scrollTop = chatBox.scrollHeight;
    }

    document.getElementById('copyWsBtn').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(wsUrl);
        showToast('Copied ' + wsUrl);
      } catch {
        showToast('OBS URL: ' + wsUrl);
      }
    });

    document.getElementById('saveSecretBtn').addEventListener('click', () => {
      localStorage.setItem('bridge_secret', secretInput.value.trim());
      showToast('Admin secret saved in browser.');
    });

    async function refreshHealth() {
      try {
        const res = await fetch('/health');
        const data = await res.json();
        document.getElementById('channelName').textContent = '#' + (data.channel || 'voodoogirl');
        document.getElementById('obsCount').textContent = (data.obsClients ?? 0) + ' connected';
        document.getElementById('kickStatus').textContent = data.status || 'Unknown';

        const dot = document.getElementById('kickDot');
        dot.className = 'dot';
        const s = (data.status || '').toLowerCase();
        if (s.includes('connected') || s.includes('oauth ready')) dot.classList.add('ok');
        else if (s.includes('expired')) dot.classList.add('err');

        if (data.oauthConnected) {
          document.getElementById('tokenExpiry').textContent = 'OAuth Active';
        } else if (data.tokenExpiresAt) {
          const exp = new Date(data.tokenExpiresAt);
          const mins = Math.round((exp.getTime() - Date.now()) / 60000);
          document.getElementById('tokenExpiry').textContent = mins > 0 ? ('Expires in ' + mins + 'm') : 'Expired';
        } else {
          document.getElementById('tokenExpiry').textContent = data.hasToken ? 'Active' : 'Not connected';
        }
      } catch {
        document.getElementById('kickStatus').textContent = 'Bridge offline';
        document.getElementById('kickDot').className = 'dot err';
      }
    }

    refreshHealth();
    setInterval(refreshHealth, 10000);

    function connectWs() {
      const ws = new WebSocket(wsUrl);
      ws.onopen = () => appendMsg({ sys: true, content: 'Connected to ' + wsUrl });
      ws.onmessage = (evt) => {
        try {
          const pkt = JSON.parse(evt.data);
          if (pkt.type === 'chat') appendMsg({ username: pkt.username, content: pkt.content });
          else if (pkt.type === 'status' && pkt.log) { appendMsg({ sys: true, content: pkt.log }); refreshHealth(); }
          else if (pkt.type === 'trigger') appendMsg({ sys: true, content: '[TRIGGER] ' + pkt.action });
        } catch {}
      };
      ws.onclose = () => {
        appendMsg({ sys: true, content: 'Disconnected. Reconnecting in 3s...' });
        setTimeout(connectWs, 3000);
      };
    }
    connectWs();

    async function fireTrigger(action) {
      const secret = secretInput.value.trim();
      try {
        const res = await fetch('/api/trigger', {
          method: 'POST',
          headers: Object.assign({ 'Content-Type': 'application/json' }, secret ? { Authorization: 'Bearer ' + secret } : {}),
          body: JSON.stringify({ action, source: 'dashboard' })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
        showToast('Fired trigger: ' + action);
      } catch (err) {
        showToast('Trigger failed: ' + err.message, true);
      }
    }

    document.querySelectorAll('.trigger-btn').forEach((btn) => {
      btn.addEventListener('click', () => fireTrigger(btn.dataset.action));
    });

    document.getElementById('sendCustomBtn').addEventListener('click', () => {
      const val = document.getElementById('customAction').value.trim();
      if (!val) return showToast('Enter a custom action name first.', true);
      fireTrigger(val);
    });

    document.getElementById('pushJwtBtn').addEventListener('click', async () => {
      const token = document.getElementById('jwtInput').value.trim();
      const secret = secretInput.value.trim();
      if (!token.startsWith('eyJ')) return showToast('Token must start with eyJ', true);
      try {
        const res = await fetch('/token', {
          method: 'POST',
          headers: Object.assign({ 'Content-Type': 'application/json' }, secret ? { Authorization: 'Bearer ' + secret } : {}),
          body: JSON.stringify({ token })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
        showToast('JWT updated & reconnecting!');
        document.getElementById('jwtInput').value = '';
        refreshHealth();
      } catch (err) {
        showToast('JWT update failed: ' + err.message, true);
      }
    });

    async function sendToKickChat() {
      const content = chatSendInput.value.trim();
      const secret = secretInput.value.trim();
      if (!content) return;
      chatSendBtn.disabled = true;
      try {
        const res = await fetch('/api/chat', {
          method: 'POST',
          headers: Object.assign({ 'Content-Type': 'application/json' }, secret ? { Authorization: 'Bearer ' + secret } : {}),
          body: JSON.stringify({ content })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
        chatSendInput.value = '';
        showChatToast('Sent to Kick chat!');
      } catch (err) {
        showChatToast('Send failed: ' + err.message, true);
      } finally {
        chatSendBtn.disabled = false;
        chatSendInput.focus();
      }
    }

    chatSendBtn.addEventListener('click', sendToKickChat);
    chatSendInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') sendToKickChat(); });

    document.getElementById('clearChatBtn').addEventListener('click', () => {
      chatBox.innerHTML = '';
    });
  </script>
</body>
</html>`;

// ─────────────────────────────────────────────────────────────────────────────
// OAUTH 2.1 STATE & AUTO-REFRESH
// ─────────────────────────────────────────────────────────────────────────────
const pendingAuthFlows = new Map();

let oauthState = {
    accessToken: (process.env.KICK_OAUTH_ACCESS_TOKEN || '').trim(),
    refreshToken: (process.env.KICK_OAUTH_REFRESH_TOKEN || '').trim(),
    expiresAtMs: 0,
    username: '',
    userId: null
};

let oauthRefreshTimer = null;
let oauthRefreshInFlight = null;

function loadPersistedOAuth() {
    if (!OAUTH_STATE_FILE) return;
    try {
        if (!fs.existsSync(OAUTH_STATE_FILE)) return;
        const raw = JSON.parse(fs.readFileSync(OAUTH_STATE_FILE, 'utf8'));
        if (raw && typeof raw === 'object') {
            oauthState = {
                accessToken: raw.accessToken || oauthState.accessToken,
                refreshToken: raw.refreshToken || oauthState.refreshToken,
                expiresAtMs: Number(raw.expiresAtMs || 0),
                username: raw.username || '',
                userId: raw.userId ?? null
            };
            if (oauthState.username) channelName = oauthState.username;
            if (oauthState.userId) broadcasterUserId = Number(oauthState.userId);
        }
    } catch (err) {
        console.warn('[OAuth] Failed to load persisted state:', err.message);
    }
}

function persistOAuth() {
    if (!OAUTH_STATE_FILE) return;
    try {
        fs.mkdirSync(path.dirname(OAUTH_STATE_FILE), { recursive: true });
        fs.writeFileSync(OAUTH_STATE_FILE, JSON.stringify(oauthState, null, 2), 'utf8');
    } catch (err) {
        console.warn('[OAuth] Failed to persist state:', err.message);
    }
}

function base64UrlEncode(buf) {
    return Buffer.from(buf)
        .toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/g, '');
}

function createPkcePair() {
    const codeVerifier = base64UrlEncode(crypto.randomBytes(32));
    const challengeHash = crypto.createHash('sha256').update(codeVerifier).digest();
    const codeChallenge = base64UrlEncode(challengeHash);
    return { codeVerifier, codeChallenge };
}

function pruneExpiredAuthFlows() {
    const now = Date.now();
    for (const [key, val] of pendingAuthFlows.entries()) {
        if (now - val.createdAt > 10 * 60 * 1000) {
            pendingAuthFlows.delete(key);
        }
    }
}

function scheduleOAuthRefresh() {
    if (oauthRefreshTimer) {
        clearTimeout(oauthRefreshTimer);
        oauthRefreshTimer = null;
    }
    if (!oauthState.refreshToken || !oauthState.expiresAtMs) return;

    const delayMs = Math.max(15_000, oauthState.expiresAtMs - Date.now() - 120_000);
    oauthRefreshTimer = setTimeout(() => {
        refreshKickOAuthToken().catch(() => {});
    }, delayMs);
}

async function fetchKickUserProfile(accessToken) {
    try {
        const res = await fetch('https://api.kick.com/public/v1/users', {
            headers: { Authorization: `Bearer ${accessToken}` }
        });
        if (!res.ok) return;
        const json = await res.json().catch(() => null);
        const user = Array.isArray(json?.data) ? json.data[0] : json?.data || json;
        if (user?.user_id) {
            oauthState.userId = Number(user.user_id);
            broadcasterUserId = oauthState.userId;
        }
        if (user?.name || user?.username) {
            oauthState.username = String(user.name || user.username);
            channelName = oauthState.username;
        }
        persistOAuth();
    } catch (err) {
        console.warn('[OAuth] Profile fetch skipped:', err.message);
    }
}

async function subscribeKickChatWebhook() {
    const accessToken = await getValidKickAccessToken();
    if (!accessToken || !broadcasterUserId) return;
    try {
        const res = await fetch('https://api.kick.com/public/v1/events/subscriptions', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                broadcaster_user_id: broadcasterUserId,
                events: [{ name: 'chat.message.sent', version: 1 }],
                method: 'webhook'
            })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            console.warn(`[OAuth] Webhook subscribe failed (${res.status}):`, JSON.stringify(data));
            return;
        }
        console.log('[OAuth] Subscribed to chat.message.sent webhook!');
    } catch (err) {
        console.warn('[OAuth] Webhook subscribe error:', err.message);
    }
}

async function exchangeOAuthToken(paramsObj) {
    const form = new URLSearchParams(paramsObj);
    const res = await fetch('https://id.kick.com/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString()
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error(data.error_description || data.error || `OAuth token HTTP ${res.status}`);
    }

    oauthState.accessToken = String(data.access_token || '').trim();
    if (data.refresh_token) {
        oauthState.refreshToken = String(data.refresh_token).trim();
    }
    const expiresInSec = Number(data.expires_in || 3600);
    oauthState.expiresAtMs = Date.now() + expiresInSec * 1000;
    persistOAuth();
    scheduleOAuthRefresh();
    return data;
}

async function refreshKickOAuthToken() {
    if (!KICK_CLIENT_ID || !KICK_CLIENT_SECRET || !oauthState.refreshToken) {
        return false;
    }
    if (oauthRefreshInFlight) return oauthRefreshInFlight;

    oauthRefreshInFlight = (async () => {
        try {
            console.log('[OAuth] Refreshing Kick access token...');
            await exchangeOAuthToken({
                grant_type: 'refresh_token',
                client_id: KICK_CLIENT_ID,
                client_secret: KICK_CLIENT_SECRET,
                refresh_token: oauthState.refreshToken
            });
            console.log('[OAuth] Kick access token refreshed.');
            broadcast({
                type: 'status',
                text: `OAuth Connected (#${channelName})`,
                tone: 'ok',
                log: `Kick OAuth token refreshed for #${channelName}`
            });
            return true;
        } catch (err) {
            console.error('[OAuth] Refresh failed:', err.message);
            return false;
        } finally {
            oauthRefreshInFlight = null;
        }
    })();

    return oauthRefreshInFlight;
}

async function getValidKickAccessToken() {
    if (!oauthState.accessToken && oauthState.refreshToken) {
        await refreshKickOAuthToken();
    } else if (
        oauthState.accessToken &&
        oauthState.expiresAtMs &&
        Date.now() >= oauthState.expiresAtMs - 60_000
    ) {
        await refreshKickOAuthToken();
    }
    return oauthState.accessToken;
}

// ─────────────────────────────────────────────────────────────────────────────
// CENTRIFUGO FALLBACK & AUTO-RENEW
// ─────────────────────────────────────────────────────────────────────────────
let tokenRejected = false;
let consecutiveRefreshFailures = 0;
let refreshTimer = null;
let refreshInFlight = null;

function decodeJwtExpMs(token) {
    try {
        const parts = token.split('.');
        if (parts.length !== 3) return null;
        const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
        return typeof payload.exp === 'number' ? payload.exp * 1000 : null;
    } catch {
        return null;
    }
}

function extractTokenAndUrl(data) {
    const conn =
        data?.data?.connections?.find((c) => c.provider === 'centrifugo') ||
        data?.connections?.find((c) => c.provider === 'centrifugo');

    const token =
        conn?.credentials?.token ||
        conn?.token ||
        data?.data?.token ||
        data?.data?.connection_token ||
        data?.centrifugo?.token ||
        data?.connection_token ||
        data?.token;

    const url = conn?.credentials?.url || conn?.url || data?.data?.url || data?.url;
    return {
        token: typeof token === 'string' ? token.trim() : '',
        url: typeof url === 'string' ? url.trim() : ''
    };
}

function scheduleProactiveRefresh(token) {
    if (refreshTimer) {
        clearTimeout(refreshTimer);
        refreshTimer = null;
    }
    const expMs = decodeJwtExpMs(token);
    if (!expMs) return;
    const delayMs = Math.max(15_000, expMs - Date.now() - REFRESH_LEAD_MS);
    refreshTimer = setTimeout(async () => {
        refreshTimer = null;
        const ok = await fetchFreshCentrifugoToken({ reason: 'proactive' });
        if (ok) connectToKickChat(false);
    }, delayMs);
}

async function fetchFreshCentrifugoToken({ reason = 'auto' } = {}) {
    if (refreshInFlight) return refreshInFlight;

    refreshInFlight = (async () => {
        const headers = {
            accept: 'application/json, text/plain, */*',
            'content-type': 'application/json',
            origin: 'https://kick.com',
            referer: 'https://kick.com/',
            'x-app-platform': 'web',
            'user-agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
        };
        if (KICK_BEARER_TOKEN) headers.authorization = `Bearer ${KICK_BEARER_TOKEN}`;
        if (KICK_COOKIE) headers.cookie = KICK_COOKIE;

        try {
            const res = await fetch(AUTH_CONNECTION_URL, {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    client_id: CENTRIFUGO_CLIENT_ID,
                    client: { id: CENTRIFUGO_CLIENT_ID, type: 'web' },
                    channel_id: broadcasterUserId,
                    chatroom_id: chatroomId
                })
            });
            if (!res.ok) {
                consecutiveRefreshFailures++;
                return false;
            }
            const data = await res.json().catch(() => null);
            const { token, url } = extractTokenAndUrl(data || {});
            if (url) currentUrl = url;
            if (!token || !token.startsWith('eyJ')) {
                consecutiveRefreshFailures++;
                return false;
            }
            consecutiveRefreshFailures = 0;
            currentToken = token;
            tokenRejected = false;
            scheduleProactiveRefresh(currentToken);
            console.log(`[Kick] Centrifugo JWT renewed (${reason}).`);
            return true;
        } catch {
            consecutiveRefreshFailures++;
            return false;
        } finally {
            refreshInFlight = null;
        }
    })();

    return refreshInFlight;
}

// ─────────────────────────────────────────────────────────────────────────────
// OPTIONAL VIEWER WEBSOCKET KEEPALIVE
// ─────────────────────────────────────────────────────────────────────────────
let viewerWs = null;
let viewerReconnectTimer = null;

function connectViewerWs() {
    if (!ENABLE_VIEWER_WS || !VIEWER_WS_TOKEN) return;
    if (viewerReconnectTimer) clearTimeout(viewerReconnectTimer);
    if (viewerWs) {
        try {
            viewerWs.removeAllListeners();
            viewerWs.close();
        } catch {}
    }
    const viewerUrl = `wss://websockets.kick.com/viewer/v1/connect?token=${encodeURIComponent(VIEWER_WS_TOKEN)}`;
    viewerWs = new WebSocket(viewerUrl, { headers: { Origin: 'https://kick.com' } });
    viewerWs.on('open', () => console.log('[Kick Viewer] Connected.'));
    viewerWs.on('close', (code) => {
        console.log(`[Kick Viewer] Closed (${code}). Reconnecting in 30s...`);
        viewerReconnectTimer = setTimeout(connectViewerWs, 30000);
    });
    viewerWs.on('error', (err) => console.warn('[Kick Viewer] Error:', err.message));
}

// ─────────────────────────────────────────────────────────────────────────────
// HTTP + WEBSOCKET SERVER
// ─────────────────────────────────────────────────────────────────────────────
const clients = new Set();

function broadcast(payload) {
    const json = JSON.stringify(payload);
    for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) {
            client.send(json);
        }
    }
}

function getBridgeStatus() {
    const kickOpen = kickWs && kickWs.readyState === WebSocket.OPEN;
    if (kickOpen && !tokenRejected) {
        return { text: `Connected (#${channelName})`, tone: 'ok' };
    }
    if (oauthState.accessToken) {
        return { text: `OAuth Ready (#${channelName})`, tone: 'ok' };
    }
    if (!currentToken) {
        return { text: 'Connect with Kick or POST /token', tone: 'warn' };
    }
    if (tokenRejected) {
        return { text: 'Kick token expired (POST /token)', tone: 'err' };
    }
    return { text: 'Reconnecting to Kick...', tone: 'warn' };
}

function isAuthorized(req) {
    if (!BRIDGE_TOKEN_SECRET) return false;
    return (req.headers.authorization || '') === `Bearer ${BRIDGE_TOKEN_SECRET}`;
}

function applyNewToken(rawToken, source = 'api') {
    const cleaned = String(rawToken || '').trim();
    if (!cleaned) return false;
    currentToken = cleaned;
    tokenRejected = false;
    consecutiveRefreshFailures = 0;
    scheduleProactiveRefresh(currentToken);
    console.log(`[Kick] Centrifugo token applied via ${source}. Reconnecting...`);
    if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
    }
    connectToKickChat(false);
    return true;
}

function readJsonBody(req, maxBytes = 16384) {
    return new Promise((resolve, reject) => {
        let size = 0;
        const chunks = [];
        req.on('data', (chunk) => {
            size += chunk.length;
            if (size > maxBytes) {
                reject(new Error('Payload too large'));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => {
            try {
                const raw = Buffer.concat(chunks).toString('utf8');
                resolve(raw ? JSON.parse(raw) : {});
            } catch {
                reject(new Error('Invalid JSON'));
            }
        });
        req.on('error', reject);
    });
}

function serveDashboard(res) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(DASHBOARD_HTML);
}

const server = http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const urlPath = parsedUrl.pathname;

    res.setHeader('Access-Control-Allow-Origin', process.env.ALLOWED_ORIGIN || '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
    }

    if (req.method === 'GET' && (urlPath === '/' || urlPath === '/dashboard')) {
        serveDashboard(res);
        return;
    }

    if (req.method === 'GET' && urlPath === '/health') {
        const expMs = currentToken ? decodeJwtExpMs(currentToken) : null;
        const st = getBridgeStatus();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
            JSON.stringify({
                ok: true,
                channel: channelName,
                broadcasterUserId,
                chatroomId,
                status: st.text,
                obsClients: clients.size,
                oauthConnected: Boolean(oauthState.accessToken || oauthState.refreshToken),
                oauthExpiresAt: oauthState.expiresAtMs
                    ? new Date(oauthState.expiresAtMs).toISOString()
                    : null,
                hasToken: Boolean(currentToken),
                tokenRejected,
                tokenExpiresAt: expMs ? new Date(expMs).toISOString() : null
            })
        );
        return;
    }

    if (req.method === 'GET' && urlPath === '/auth/login') {
        if (!KICK_CLIENT_ID || !KICK_REDIRECT_URI) {
            res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Set KICK_CLIENT_ID and KICK_REDIRECT_URI in environment variables.');
            return;
        }
        pruneExpiredAuthFlows();
        const state = base64UrlEncode(crypto.randomBytes(16));
        const { codeVerifier, codeChallenge } = createPkcePair();
        pendingAuthFlows.set(state, { codeVerifier, createdAt: Date.now() });

        const authUrl = new URL('https://id.kick.com/oauth/authorize');
        authUrl.searchParams.set('response_type', 'code');
        authUrl.searchParams.set('client_id', KICK_CLIENT_ID);
        authUrl.searchParams.set('redirect_uri', KICK_REDIRECT_URI);
        authUrl.searchParams.set('scope', KICK_SCOPES);
        authUrl.searchParams.set('code_challenge', codeChallenge);
        authUrl.searchParams.set('code_challenge_method', 'S256');
        authUrl.searchParams.set('state', state);

        res.writeHead(302, { Location: authUrl.toString() });
        res.end();
        return;
    }

    if (req.method === 'GET' && urlPath === '/auth/callback') {
        const errParam = parsedUrl.searchParams.get('error');
        if (errParam) {
            res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end(`Kick OAuth error: ${errParam}`);
            return;
        }

        const code = parsedUrl.searchParams.get('code') || '';
        const state = parsedUrl.searchParams.get('state') || '';
        const flow = pendingAuthFlows.get(state);
        pendingAuthFlows.delete(state);

        if (!code || !flow) {
            res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Invalid or expired OAuth state. Try clicking Connect with Kick again.');
            return;
        }

        try {
            await exchangeOAuthToken({
                grant_type: 'authorization_code',
                client_id: KICK_CLIENT_ID,
                client_secret: KICK_CLIENT_SECRET,
                redirect_uri: KICK_REDIRECT_URI,
                code_verifier: flow.codeVerifier,
                code
            });
            await fetchKickUserProfile(oauthState.accessToken);
            await subscribeKickChatWebhook();
            broadcast({
                type: 'status',
                text: `OAuth Connected (#${channelName})`,
                tone: 'ok',
                log: `Connected Kick account #${channelName} via OAuth 2.1`
            });
            res.writeHead(302, { Location: '/?connected=1' });
            res.end();
        } catch (err) {
            res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end(`OAuth token exchange failed: ${err.message}`);
        }
        return;
    }

    // Official Kick Webhook Receiver (e.g. chat.message.sent)
    if (req.method === 'POST' && urlPath === '/webhook/kick') {
        try {
            const eventType = String(req.headers['kick-event-type'] || '').toLowerCase();
            const body = await readJsonBody(req, 65536);

            if (eventType === 'chat.message.sent' || (!eventType && body?.content && body?.sender)) {
                const username =
                    body?.sender?.username ||
                    body?.sender?.slug ||
                    body?.sender?.name ||
                    'viewer';
                const content = String(body?.content || '').trim();

                if (content) {
                    console.log(`[Kick Webhook] ${username}: ${content}`);
                    broadcast({
                        type: 'chat',
                        username,
                        content,
                        messageId: body?.message_id || null,
                        source: 'webhook'
                    });
                }
            } else if (eventType) {
                console.log(`[Kick Webhook] Received event: ${eventType}`);
                broadcast({
                    type: 'status',
                    text: `Connected (#${channelName})`,
                    tone: 'ok',
                    log: `[Webhook] ${eventType}`
                });
            }

            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true }));
        } catch (err) {
            console.error('[Kick Webhook] Error:', err.message);
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: err.message }));
        }
        return;
    }

    if (req.method === 'POST' && urlPath === '/api/chat') {
        if (!BRIDGE_TOKEN_SECRET) {
            res.writeHead(503, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'BRIDGE_TOKEN_SECRET is not configured' }));
            return;
        }
        if (!isAuthorized(req)) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Unauthorized' }));
            return;
        }

        let accessToken = await getValidKickAccessToken();
        if (!accessToken) {
            res.writeHead(503, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Kick OAuth not connected yet (click Connect with Kick)' }));
            return;
        }

        try {
            const body = await readJsonBody(req);
            const content = String(body?.content || '').trim().slice(0, 500);
            const replyToMessageId = body?.reply_to_message_id || undefined;
            if (!content) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Message content is required' }));
                return;
            }

            const sendPayload = {
                broadcaster_user_id: broadcasterUserId,
                content,
                type: body?.type === 'bot' ? 'bot' : 'user',
                ...(replyToMessageId ? { reply_to_message_id: replyToMessageId } : {})
            };

            let kickRes = await fetch('https://api.kick.com/public/v1/chat', {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${accessToken}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(sendPayload)
            });

            if (kickRes.status === 401 && (await refreshKickOAuthToken())) {
                accessToken = oauthState.accessToken;
                kickRes = await fetch('https://api.kick.com/public/v1/chat', {
                    method: 'POST',
                    headers: {
                        Authorization: `Bearer ${accessToken}`,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify(sendPayload)
                });
            }

            const kickData = await kickRes.json().catch(() => ({}));
            if (!kickRes.ok) {
                res.writeHead(kickRes.status, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: kickData?.message || `Kick API ${kickRes.status}` }));
                return;
            }

            broadcast({
                type: 'chat',
                username: oauthState.username || channelName,
                content
            });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true, data: kickData }));
        } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: err.message }));
        }
        return;
    }

    if (req.method === 'POST' && urlPath === '/api/trigger') {
        if (!BRIDGE_TOKEN_SECRET) {
            res.writeHead(503, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'BRIDGE_TOKEN_SECRET is not configured' }));
            return;
        }
        if (!isAuthorized(req)) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Unauthorized' }));
            return;
        }

        try {
            const body = await readJsonBody(req);
            const action = String(body?.action || '').trim();
            if (!action) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'action is required' }));
                return;
            }
            const payload = {
                type: 'trigger',
                action,
                source: String(body?.source || 'dashboard'),
                data: body?.data || null,
                ts: Date.now()
            };
            broadcast(payload);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true, clients: clients.size, payload }));
        } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: err.message }));
        }
        return;
    }

    if (req.method === 'POST' && urlPath === '/token') {
        if (!BRIDGE_TOKEN_SECRET) {
            res.writeHead(503, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'BRIDGE_TOKEN_SECRET is not configured' }));
            return;
        }
        if (!isAuthorized(req)) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Unauthorized' }));
            return;
        }

        try {
            const body = await readJsonBody(req);
            const token = body?.token;
            if (typeof token !== 'string' || !token.trim().startsWith('eyJ')) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Expected a valid eyJ Centrifugo JWT in "token"' }));
                return;
            }
            applyNewToken(token, 'POST /token');
            const expMs = decodeJwtExpMs(currentToken);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
                JSON.stringify({
                    ok: true,
                    tokenExpiresAt: expMs ? new Date(expMs).toISOString() : null
                })
            );
        } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: err.message }));
        }
        return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
});

const wss = new WebSocket.Server({ server });

wss.on('connection', (ws) => {
    clients.add(ws);
    console.log(`[OBS] Overlay connected (${clients.size} active)`);
    const st = getBridgeStatus();
    ws.send(
        JSON.stringify({
            type: 'status',
            text: st.text,
            tone: st.tone,
            log: `Kick bridge linked to #${channelName}`
        })
    );

    ws.on('message', (raw) => {
        try {
            const pkt = JSON.parse(raw.toString());
            if (pkt?.type === 'set_centrifugo_token' && typeof pkt.token === 'string') {
                if (!BRIDGE_TOKEN_SECRET || pkt.secret !== BRIDGE_TOKEN_SECRET) return;
                applyNewToken(pkt.token, 'ws');
            }
        } catch {}
    });

    ws.on('close', () => {
        clients.delete(ws);
        console.log(`[OBS] Overlay disconnected (${clients.size} active)`);
    });
});

server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
        console.error(`[ERROR] Port ${PORT} is already in use!`);
    } else {
        console.error('[ERROR] Server error:', err.message);
    }
    process.exit(1);
});

// ─────────────────────────────────────────────────────────────────────────────
// KICK CENTRIFUGO CHAT LISTENER (OPTIONAL FALLBACK)
// ─────────────────────────────────────────────────────────────────────────────
let kickWs = null;
let reconnectTimer = null;
let cmdId = 1;
let manualClose = false;

function scheduleReconnect(delayMs = 5000, forceRefresh = false) {
    if (reconnectTimer) return;
    const st = getBridgeStatus();
    broadcast({ type: 'status', text: st.text, tone: st.tone });
    reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        connectToKickChat(forceRefresh);
    }, delayMs);
}

function handleChatEvent(payload) {
    if (!payload) return;
    const data =
        typeof payload === 'string'
            ? (() => {
                  try {
                      return JSON.parse(payload);
                  } catch {
                      return null;
                  }
              })()
            : payload;
    if (!data) return;

    const username = data?.sender?.username || data?.user?.username;
    const content = data?.content || data?.message;
    if (!username || !content) return;

    broadcast({ type: 'chat', username, content });
}

async function connectToKickChat(forceRefresh = false) {
    cmdId = 1;

    const expMs = currentToken ? decodeJwtExpMs(currentToken) : null;
    const expiredOrMissing = !currentToken || (expMs && Date.now() >= expMs - 15_000);

    if (forceRefresh || expiredOrMissing || tokenRejected) {
        const ok = await fetchFreshCentrifugoToken({ reason: 'reconnect' });
        if (!ok && !currentToken) {
            scheduleReconnect(20_000, true);
            return;
        }
    } else if (currentToken) {
        scheduleProactiveRefresh(currentToken);
    }

    if (kickWs) {
        manualClose = true;
        try {
            kickWs.removeAllListeners();
            kickWs.close();
        } catch {}
    }
    manualClose = false;

    kickWs = new WebSocket(currentUrl, {
        headers: {
            Origin: 'https://kick.com',
            'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
        }
    });

    kickWs.on('open', () => {
        kickWs.send(JSON.stringify({ connect: { token: currentToken, name: 'js' }, id: cmdId++ }));
    });

    kickWs.on('message', (raw) => {
        for (const line of raw.toString().split('\n').filter(Boolean)) {
            let msg;
            try {
                msg = JSON.parse(line);
            } catch {
                continue;
            }
            if (Object.keys(msg).length === 0) {
                if (kickWs?.readyState === WebSocket.OPEN) kickWs.send('{}');
                continue;
            }
            if (msg.connect) {
                tokenRejected = false;
                consecutiveRefreshFailures = 0;
                scheduleProactiveRefresh(currentToken);
                for (const channel of [
                    `chatroom_${chatroomId}`,
                    `channel_${broadcasterUserId}`,
                    `channel.${broadcasterUserId}`,
                    `chatrooms.${chatroomId}.v2`
                ]) {
                    kickWs.send(JSON.stringify({ subscribe: { channel, flag: 1 }, id: cmdId++ }));
                }
                broadcast({
                    type: 'status',
                    text: `Connected (#${channelName})`,
                    tone: 'ok',
                    log: `Listening to Kick chat (#${channelName})`
                });
                continue;
            }
            if (msg.error?.code === 109) {
                tokenRejected = true;
                manualClose = true;
                try {
                    kickWs.close();
                } catch {}
                scheduleReconnect(15_000, true);
                return;
            }
            const pub = msg.push?.pub?.data;
            if (pub) {
                handleChatEvent(pub.data || pub);
            }
        }
    });

    kickWs.on('close', (code, reason) => {
        if (manualClose) return;
        const expired = code === 3500 || String(reason || '').includes('token');
        if (expired) tokenRejected = true;
        scheduleReconnect(5000, expired);
    });

    kickWs.on('error', (err) => console.error('[Kick] WebSocket error:', err.message));
}

loadPersistedOAuth();
scheduleOAuthRefresh();

server.listen(PORT, HOST, () => {
    console.log(`===================================================`);
    console.log(` VoodooGirl Kick Bridge + Embedded UI on ${HOST}:${PORT}`);
    console.log(`===================================================`);
    connectViewerWs();
    if (currentToken || KICK_COOKIE || KICK_BEARER_TOKEN) {
        connectToKickChat(true);
    }
});