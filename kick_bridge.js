/**
 * kick_bridge.js — Complete Single-File Cloud Kick Bridge
 *   - Embedded Dashboard (/ & /dashboard)
 *   - Embedded Bottom-Lane Overlay (/overlay) with Cat, Plug, Bat, Frank, Reaper + Rat King Boss
 *   - Full action roster: Scoot, Hug, Hi 5, Spin, Wave, Dance, Jump, Race, Alert, Bonk, Yeet, Flex, Sleep, Peek, Rage, GG
 *   - Kick OAuth 2.1 PKCE + Webhook Receiver + /api/chat + /api/trigger + WebSocket Relay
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
// EMBEDDED DASHBOARD HTML (/)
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
    .shell { max-width: 1240px; margin: 0 auto; display: grid; gap: 16px; }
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
    .btn-pink {
      background: linear-gradient(135deg, var(--pink), #b81d62);
      border-color: rgba(255, 42, 133, 0.7); color: #fff;
    }
    .btn-cyan {
      background: linear-gradient(135deg, rgba(0, 240, 255, 0.22), rgba(0, 140, 255, 0.22));
      border-color: rgba(0, 240, 255, 0.6); color: var(--cyan);
    }
    .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
    .card {
      background: rgba(15, 18, 32, 0.92); border: 1px solid var(--border);
      border-radius: 14px; padding: 16px;
    }
    .stat-label { font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.1em; color: var(--muted); margin-bottom: 6px; margin-top: 8px; }
    .stat-label:first-child { margin-top: 0; }
    .stat-value { font-size: 1.05rem; font-weight: 700; display: flex; align-items: center; gap: 8px; }
    .dot { width: 10px; height: 10px; border-radius: 50%; background: var(--amber); box-shadow: 0 0 10px var(--amber); flex-shrink: 0; }
    .dot.ok { background: var(--green); box-shadow: 0 0 10px var(--green); }
    .dot.err { background: var(--red); box-shadow: 0 0 10px var(--red); }
    .main-grid { display: grid; grid-template-columns: 1.25fr 1fr; gap: 16px; }
    @media (max-width: 900px) { .main-grid { grid-template-columns: 1fr; } }
    .section-title {
      display: flex; align-items: center; justify-content: space-between;
      margin-bottom: 12px; padding-bottom: 8px; border-bottom: 1px solid var(--border);
    }
    .section-title h2 { font-size: 0.95rem; text-transform: uppercase; letter-spacing: 0.08em; color: var(--cyan); }
    .trigger-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(126px, 1fr)); gap: 9px; margin-bottom: 12px; }
    .trigger-btn {
      background: var(--panel-alt); border: 1px solid var(--border); border-radius: 10px;
      padding: 11px 8px; color: var(--text); font-weight: 700; font-size: 0.82rem;
      cursor: pointer; display: flex; flex-direction: column; align-items: center; gap: 4px; transition: all 0.14s ease;
    }
    .trigger-btn span.sub { font-size: 0.68rem; font-weight: 500; color: var(--muted); }
    .trigger-btn:hover { border-color: var(--pink); box-shadow: 0 0 16px rgba(255, 42, 133, 0.28); transform: translateY(-2px); }
    .trigger-btn.boss { border-color: rgba(255, 42, 133, 0.75); background: linear-gradient(135deg, rgba(255, 42, 133, 0.22), rgba(40, 10, 30, 0.85)); }
    .field-row { display: flex; gap: 8px; margin-top: 6px; flex-wrap: wrap; }
    input[type="text"], input[type="password"] {
      flex: 1; min-width: 180px; background: #090b14; border: 1px solid var(--border);
      border-radius: 8px; padding: 9px 12px; color: var(--text); font-size: 0.85rem; outline: none;
    }
    input:focus { border-color: var(--cyan); box-shadow: 0 0 0 2px rgba(0, 240, 255, 0.15); }
    .chat-box {
      height: 490px; overflow-y: auto; background: #090b14; border: 1px solid var(--border);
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
        <span>Cat · Plug · Bat · Frank · Reaper + Rat King Boss + Full Actions</span>
      </div>
      <div class="auth-actions">
        <a href="/auth/login" class="btn btn-kick" id="connectKickBtn">Connect with Kick</a>
        <a href="/overlay?demo=1" target="_blank" rel="noopener" class="btn">Preview Overlay</a>
        <button class="btn btn-cyan" id="copyOverlayBtn" type="button">Copy Overlay URL</button>
        <button class="btn btn-cyan" id="copyWsBtn" type="button">Copy OBS WS URL</button>
      </div>
    </header>

    <section class="stats">
      <div class="card">
        <div class="stat-label">Channel Connection</div>
        <div class="stat-value"><span class="dot" id="kickDot"></span><span id="kickStatus">Checking...</span></div>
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
          <h2>Characters, Rat King Boss &amp; Actions</h2>
          <span style="font-size:0.75rem;color:var(--muted);">Sends to /overlay</span>
        </div>

        <div class="stat-label">Characters (Spawn / Switch)</div>
        <div class="trigger-grid">
          <button class="trigger-btn" type="button" data-action="spawn_cat">Cat<span class="sub">!cat</span></button>
          <button class="trigger-btn" type="button" data-action="spawn_plug">Plug<span class="sub">!plug</span></button>
          <button class="trigger-btn" type="button" data-action="spawn_bat">Bat<span class="sub">!bat</span></button>
          <button class="trigger-btn" type="button" data-action="spawn_frank">Frank<span class="sub">!frank</span></button>
          <button class="trigger-btn" type="button" data-action="spawn_reaper">Reaper<span class="sub">!reaper</span></button>
        </div>

        <div class="stat-label">Rat King Boss Battle</div>
        <div class="trigger-grid">
          <button class="trigger-btn boss" type="button" data-action="boss_ratking">Summon Rat King<span class="sub">!ratking</span></button>
          <button class="trigger-btn boss" type="button" data-action="boss_attack">Attack Boss<span class="sub">!attack</span></button>
          <button class="trigger-btn boss" type="button" data-action="boss_end">End Boss<span class="sub">boss_end</span></button>
        </div>

        <div class="stat-label">Actions (Classic + Sabotage)</div>
        <div class="trigger-grid">
          <button class="trigger-btn" type="button" data-action="avatar_scoot">Scoot<span class="sub">!scoot</span></button>
          <button class="trigger-btn" type="button" data-action="avatar_hug">Hug<span class="sub">!hug</span></button>
          <button class="trigger-btn" type="button" data-action="avatar_hi5">Hi 5<span class="sub">!hi5</span></button>
          <button class="trigger-btn" type="button" data-action="sabotage_spin">Spin Wheel<span class="sub">!spin</span></button>
          <button class="trigger-btn" type="button" data-action="avatar_wave">Avatar Wave<span class="sub">!wave</span></button>
          <button class="trigger-btn" type="button" data-action="avatar_dance">Dance Party<span class="sub">!dance</span></button>
          <button class="trigger-btn" type="button" data-action="avatar_jump">Crowd Jump<span class="sub">!jump</span></button>
          <button class="trigger-btn" type="button" data-action="start_race">Start Race<span class="sub">!race</span></button>
          <button class="trigger-btn" type="button" data-action="test_alert">Test Alert<span class="sub">!alert</span></button>
          <button class="trigger-btn" type="button" data-action="avatar_bonk">Bonk<span class="sub">!bonk</span></button>
          <button class="trigger-btn" type="button" data-action="avatar_yeet">Yeet<span class="sub">!yeet</span></button>
          <button class="trigger-btn" type="button" data-action="avatar_flex">Flex<span class="sub">!flex</span></button>
          <button class="trigger-btn" type="button" data-action="avatar_sleep">Sleep<span class="sub">!sleep</span></button>
          <button class="trigger-btn" type="button" data-action="avatar_peek">Peek<span class="sub">!peek</span></button>
          <button class="trigger-btn" type="button" data-action="avatar_rage">Rage<span class="sub">!rage</span></button>
          <button class="trigger-btn" type="button" data-action="avatar_gg">GG<span class="sub">!gg</span></button>
        </div>

        <div class="stat-label">Admin Secret (required for protected actions)</div>
        <div class="field-row">
          <input type="password" id="adminSecret" placeholder="BRIDGE_TOKEN_SECRET (saved in browser)" />
          <button class="btn" id="saveSecretBtn" type="button">Save</button>
        </div>

        <div class="stat-label">Custom Trigger Payload</div>
        <div class="field-row">
          <input type="text" id="customAction" placeholder="e.g. boss_ratking" />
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
    const overlayUrl = location.origin + '/overlay';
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

    document.getElementById('copyOverlayBtn').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(overlayUrl); showToast('Copied ' + overlayUrl); }
      catch { showToast('Overlay URL: ' + overlayUrl); }
    });

    document.getElementById('copyWsBtn').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(wsUrl); showToast('Copied ' + wsUrl); }
      catch { showToast('OBS URL: ' + wsUrl); }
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

        if (data.oauthConnected) document.getElementById('tokenExpiry').textContent = 'OAuth Active';
        else if (data.tokenExpiresAt) {
          const mins = Math.round((new Date(data.tokenExpiresAt).getTime() - Date.now()) / 60000);
          document.getElementById('tokenExpiry').textContent = mins > 0 ? ('Expires in ' + mins + 'm') : 'Expired';
        } else document.getElementById('tokenExpiry').textContent = data.hasToken ? 'Active' : 'Not connected';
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
    document.getElementById('clearChatBtn').addEventListener('click', () => { chatBox.innerHTML = ''; });
  </script>
</body>
</html>`;

// ─────────────────────────────────────────────────────────────────────────────
// EMBEDDED OBS CHARACTER + RAT KING BOSS OVERLAY HTML (/overlay)
// ─────────────────────────────────────────────────────────────────────────────
const OVERLAY_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>VoodooGirl // Cat, Plug, Bat, Frank, Reaper + Rat King Boss</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 100%; height: 100%; overflow: hidden;
      background: transparent; font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
    }
    .stage { position: relative; width: 100%; height: 100%; pointer-events: none; }

    .action-banner {
      position: absolute; left: 50%; top: 14px;
      transform: translate(-50%, -20px) scale(0.94); opacity: 0;
      padding: 8px 20px; border-radius: 999px; border: 2px solid #00f0ff;
      background: rgba(9, 12, 24, 0.92); color: #ffffff;
      font-weight: 800; font-size: 0.95rem; letter-spacing: 0.08em; text-transform: uppercase;
      box-shadow: 0 0 24px rgba(0, 240, 255, 0.45), 0 0 12px rgba(255, 42, 133, 0.4);
      transition: opacity 0.2s ease, transform 0.22s ease; white-space: nowrap; z-index: 30;
    }
    .action-banner.show { opacity: 1; transform: translate(-50%, 0) scale(1); }
    .action-banner .tag { color: #ff2a85; margin-right: 8px; }

    .boss-hud {
      position: absolute; right: 28px; bottom: 135px; width: 310px;
      display: none; flex-direction: column; align-items: center; gap: 6px; z-index: 25;
      filter: drop-shadow(0 0 18px rgba(255, 42, 133, 0.55));
    }
    .boss-hud.active { display: flex; }
    .boss-hud.hit .boss-sprite { animation: bossHit 0.28s ease; }
    .boss-title { font-size: 0.95rem; font-weight: 900; letter-spacing: 0.12em; text-transform: uppercase; color: #fff; text-shadow: 0 0 10px #ff2a85; }
    .boss-bar-wrap { width: 100%; height: 16px; border-radius: 999px; background: rgba(8, 10, 20, 0.92); border: 2px solid #fff; overflow: hidden; }
    .boss-bar-fill { height: 100%; width: 100%; background: linear-gradient(90deg, #ff2a85, #00f0ff); transition: width 0.25s ease; }
    .boss-hp-text { font-size: 0.72rem; font-weight: 800; color: #00f0ff; letter-spacing: 0.06em; }
    .boss-sprite { width: 120px; height: 120px; animation: bossFloat 1.8s ease-in-out infinite alternate; }

    @keyframes bossFloat { from { transform: translateY(0) rotate(-2deg); } to { transform: translateY(-10px) rotate(2deg); } }
    @keyframes bossHit {
      0% { transform: scale(1) translateX(0); filter: brightness(2.2); }
      35% { transform: scale(0.92) translateX(-10px); }
      70% { transform: scale(1.06) translateX(8px); }
      100% { transform: scale(1) translateX(0); filter: brightness(1); }
    }

    .lane { position: absolute; left: 0; right: 0; bottom: 0; height: 185px; z-index: 10; }
    .avatar {
      position: absolute; bottom: 10px; left: -140px;
      display: flex; flex-direction: column; align-items: center; gap: 3px;
      will-change: transform, left;
    }
    .bubble {
      max-width: 240px; padding: 5px 10px; border-radius: 10px;
      background: rgba(10, 13, 26, 0.92); border: 1px solid rgba(0, 240, 255, 0.75);
      color: #eef2ff; font-size: 0.75rem; line-height: 1.25; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .sprite {
      width: 72px; height: 72px; display: flex; align-items: center; justify-content: center;
      filter: drop-shadow(0 0 10px rgba(0, 240, 255, 0.45));
      animation: walkBob 0.52s ease-in-out infinite alternate;
    }
    .sprite svg { width: 100%; height: 100%; overflow: visible; }
    .avatar.flip .sprite svg { transform: scaleX(-1); }
    .nameplate {
      padding: 2px 8px; border-radius: 999px; background: rgba(7, 8, 15, 0.9);
      border: 1px solid rgba(255, 42, 133, 0.8); color: #00f0ff; font-size: 0.7rem; font-weight: 800; white-space: nowrap;
    }
    .role-badge { color: #ff2a85; margin-left: 4px; font-size: 0.62rem; text-transform: uppercase; }

    .avatar.anim-wave .sprite { animation: waveSpin 0.7s ease-in-out 3; }
    .avatar.anim-dance .sprite { animation: danceHop 0.32s ease-in-out 6; }
    .avatar.anim-jump .sprite { animation: jumpHigh 0.55s ease-out 3; }
    .avatar.anim-spin .sprite { animation: spinWheel 0.75s linear 3; }
    .avatar.anim-attack .sprite { animation: dashAttack 0.4s ease-out 2; }
    .avatar.anim-scoot .sprite { animation: scootZip 0.45s ease-in-out 3; }
    .avatar.anim-hug .sprite { animation: hugSqueeze 0.55s ease-in-out 3; }
    .avatar.anim-hi5 .sprite { animation: hi5Slap 0.4s ease-out 3; }
    .avatar.anim-bonk .sprite { animation: bonkDrop 0.35s ease-in 3; }
    .avatar.anim-yeet .sprite { animation: yeetLaunch 0.65s ease-out 2; }
    .avatar.anim-flex .sprite { animation: flexPump 0.5s ease-in-out 3; }
    .avatar.anim-sleep .sprite { animation: sleepDroop 1.4s ease-in-out 2; }
    .avatar.anim-peek .sprite { animation: peekPop 0.5s ease-out 3; }
    .avatar.anim-rage .sprite { animation: rageShake 0.14s linear 12; }

    @keyframes walkBob { from { transform: translateY(0) rotate(-3deg); } to { transform: translateY(-7px) rotate(3deg); } }
    @keyframes waveSpin { 0%, 100% { transform: rotate(0) scale(1); } 50% { transform: rotate(22deg) scale(1.16); } }
    @keyframes danceHop { 0%, 100% { transform: translateY(0) scaleX(1.06); } 50% { transform: translateY(-18px) scaleX(0.94); } }
    @keyframes jumpHigh { 0% { transform: translateY(0); } 45% { transform: translateY(-48px); } 100% { transform: translateY(0); } }
    @keyframes spinWheel { from { transform: rotate(0) scale(1.14); } to { transform: rotate(360deg) scale(1.14); } }
    @keyframes dashAttack { 0% { transform: translateX(0) scale(1); } 50% { transform: translateX(36px) scale(1.22); } 100% { transform: translateX(0) scale(1); } }
    @keyframes scootZip { 0%, 100% { transform: translateX(0) skewX(0deg); } 50% { transform: translateX(48px) skewX(-14deg); } }
    @keyframes hugSqueeze { 0%, 100% { transform: scale(1, 1); } 50% { transform: scale(1.28, 0.86); } }
    @keyframes hi5Slap { 0% { transform: translateY(0) rotate(0); } 55% { transform: translateY(-34px) rotate(28deg) scale(1.2); } 100% { transform: translateY(0) rotate(0); } }
    @keyframes bonkDrop { 0% { transform: translateY(-28px) scaleY(1.15); } 75% { transform: translateY(6px) scaleY(0.75); } 100% { transform: translateY(0) scaleY(1); } }
    @keyframes yeetLaunch { 0% { transform: translate(0, 0) rotate(0); } 60% { transform: translate(70px, -68px) rotate(240deg) scale(1.25); } 100% { transform: translate(0, 0) rotate(360deg); } }
    @keyframes flexPump { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.25, 1.12); } }
    @keyframes sleepDroop { 0%, 100% { transform: translateY(6px) rotate(-8deg); opacity: 0.85; } 50% { transform: translateY(12px) rotate(-14deg); opacity: 0.65; } }
    @keyframes peekPop { 0%, 100% { transform: translateY(0) scale(1); } 50% { transform: translateY(-22px) scale(1.08); } }
    @keyframes rageShake { 0%, 100% { transform: translateX(-5px) rotate(-4deg); } 50% { transform: translateX(5px) rotate(4deg); } }
  </style>
</head>
<body>
  <div class="stage">
    <div class="action-banner" id="actionBanner"><span class="tag">ACTION</span><span id="actionLabel">READY</span></div>
    <div class="boss-hud" id="bossHud">
      <div class="boss-title">BOSS: RAT KING</div>
      <div class="boss-bar-wrap"><div class="boss-bar-fill" id="bossBarFill"></div></div>
      <div class="boss-hp-text" id="bossHpText">500 / 500 HP · TYPE !attack</div>
      <div class="boss-sprite" id="bossSprite"></div>
    </div>
    <div class="lane" id="lane"></div>
  </div>

  <script>
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = proto + '//' + location.host;
    const lane = document.getElementById('lane');
    const banner = document.getElementById('actionBanner');
    const actionLabel = document.getElementById('actionLabel');
    const bossHud = document.getElementById('bossHud');
    const bossBarFill = document.getElementById('bossBarFill');
    const bossHpText = document.getElementById('bossHpText');
    const bossSprite = document.getElementById('bossSprite');

    const CHARACTER_SVGS = {
      cat: '<svg viewBox="0 0 80 80"><polygon points="18,34 26,10 38,28" fill="#181828" stroke="#00f0ff" stroke-width="3"/><polygon points="62,34 54,10 42,28" fill="#181828" stroke="#00f0ff" stroke-width="3"/><circle cx="40" cy="46" r="24" fill="#181828" stroke="#fff" stroke-width="3"/><circle cx="31" cy="42" r="4.5" fill="#00f0ff"/><circle cx="49" cy="42" r="4.5" fill="#00f0ff"/><polygon points="36,50 44,50 40,55" fill="#ff2a85"/><line x1="16" y1="50" x2="28" y2="52" stroke="#fff" stroke-width="2"/><line x1="64" y1="50" x2="52" y2="52" stroke="#fff" stroke-width="2"/></svg>',
      plug: '<svg viewBox="0 0 80 80"><rect x="27" y="8" width="8" height="18" rx="3" fill="#00f0ff" stroke="#fff" stroke-width="2.5"/><rect x="45" y="8" width="8" height="18" rx="3" fill="#00f0ff" stroke="#fff" stroke-width="2.5"/><rect x="18" y="24" width="44" height="36" rx="12" fill="#ff2a85" stroke="#fff" stroke-width="3"/><rect x="33" y="60" width="14" height="12" rx="4" fill="#00f0ff" stroke="#fff" stroke-width="2.5"/><circle cx="32" cy="40" r="4.5" fill="#fff"/><circle cx="48" cy="40" r="4.5" fill="#fff"/><path d="M31 50 Q40 56 49 50" stroke="#fff" stroke-width="3" fill="none" stroke-linecap="round"/></svg>',
      bat: '<svg viewBox="0 0 80 80"><path d="M4 34 Q18 14 28 38 Q18 46 4 34 Z" fill="#2b123f" stroke="#ff2a85" stroke-width="3"/><path d="M76 34 Q62 14 52 38 Q62 46 76 34 Z" fill="#2b123f" stroke="#ff2a85" stroke-width="3"/><polygon points="28,28 33,12 40,26" fill="#2b123f" stroke="#fff" stroke-width="2.5"/><polygon points="52,28 47,12 40,26" fill="#2b123f" stroke="#fff" stroke-width="2.5"/><circle cx="40" cy="44" r="18" fill="#1d112b" stroke="#fff" stroke-width="3"/><circle cx="33" cy="42" r="4" fill="#ff2a85"/><circle cx="47" cy="42" r="4" fill="#ff2a85"/><path d="M33 52 L37 56 L40 52 L43 56 L47 52" stroke="#fff" stroke-width="2.5" fill="none"/></svg>',
      frank: '<svg viewBox="0 0 80 80"><rect x="10" y="38" width="10" height="8" rx="2" fill="#00f0ff" stroke="#fff" stroke-width="2"/><rect x="60" y="38" width="10" height="8" rx="2" fill="#00f0ff" stroke="#fff" stroke-width="2"/><rect x="20" y="16" width="40" height="50" rx="8" fill="#32a852" stroke="#fff" stroke-width="3"/><path d="M20 28 L28 22 L36 28 L44 22 L52 28 L60 22 L60 16 L20 16 Z" fill="#121420" stroke="#fff" stroke-width="2"/><circle cx="32" cy="42" r="4.5" fill="#fff"/><circle cx="48" cy="42" r="4.5" fill="#fff"/><circle cx="32" cy="42" r="2" fill="#000"/><circle cx="48" cy="42" r="2" fill="#000"/><line x1="28" y1="56" x2="52" y2="56" stroke="#111" stroke-width="3"/><line x1="34" y1="52" x2="34" y2="60" stroke="#111" stroke-width="2"/><line x1="46" y1="52" x2="46" y2="60" stroke="#111" stroke-width="2"/></svg>',
      reaper: '<svg viewBox="0 0 80 80"><line x1="64" y1="10" x2="64" y2="70" stroke="#00f0ff" stroke-width="4" stroke-linecap="round"/><path d="M64 12 Q40 6 32 24 Q48 20 64 24 Z" fill="#00f0ff" stroke="#fff" stroke-width="2.5"/><path d="M16 68 Q16 14 40 12 Q64 14 64 68 Z" fill="#121320" stroke="#fff" stroke-width="3"/><ellipse cx="40" cy="40" rx="14" ry="17" fill="#06070d"/><circle cx="34" cy="38" r="4" fill="#ff2a85"/><circle cx="46" cy="38" r="4" fill="#ff2a85"/></svg>'
    };
    const RAT_KING_SVG = '<svg viewBox="0 0 120 120"><polygon points="36,34 44,10 56,28 60,8 64,28 76,10 84,34" fill="#ffd43b" stroke="#fff" stroke-width="3"/><circle cx="34" cy="42" r="16" fill="#4f465e" stroke="#fff" stroke-width="3"/><circle cx="86" cy="42" r="16" fill="#4f465e" stroke="#fff" stroke-width="3"/><circle cx="34" cy="42" r="8" fill="#ff2a85"/><circle cx="86" cy="42" r="8" fill="#ff2a85"/><ellipse cx="60" cy="68" rx="34" ry="30" fill="#4f465e" stroke="#fff" stroke-width="3.5"/><circle cx="46" cy="60" r="6" fill="#ff2a85"/><circle cx="74" cy="60" r="6" fill="#ff2a85"/><polygon points="52,74 68,74 60,84" fill="#ff2a85" stroke="#fff" stroke-width="2"/><path d="M22 74 L44 74 M22 82 L44 78 M98 74 L76 74 M98 82 L76 78" stroke="#00f0ff" stroke-width="3" stroke-linecap="round"/></svg>';
    bossSprite.innerHTML = RAT_KING_SVG;

    const CHARACTER_LIST = ['cat', 'plug', 'bat', 'frank', 'reaper'];
    const ANIM_CLASSES = [
      'anim-wave', 'anim-dance', 'anim-jump', 'anim-spin', 'anim-attack',
      'anim-scoot', 'anim-hug', 'anim-hi5', 'anim-bonk', 'anim-yeet',
      'anim-flex', 'anim-sleep', 'anim-peek', 'anim-rage'
    ];
    const avatarsByUser = new Map();
    let bannerTimer = null;
    let bossActive = false;
    let bossHp = 500;
    const BOSS_MAX_HP = 500;

    function showActionBanner(action, source) {
      actionLabel.textContent = source ? (action + ' · ' + source) : action;
      banner.classList.add('show');
      if (bannerTimer) clearTimeout(bannerTimer);
      bannerTimer = setTimeout(() => banner.classList.remove('show'), 4000);
    }

    function updateBossHud() {
      const pct = Math.max(0, Math.min(100, (bossHp / BOSS_MAX_HP) * 100));
      bossBarFill.style.width = pct + '%';
      bossHpText.textContent = bossHp + ' / ' + BOSS_MAX_HP + ' HP · TYPE !attack';
    }

    function startRatKingBoss() {
      bossActive = true;
      bossHp = BOSS_MAX_HP;
      updateBossHud();
      bossHud.classList.add('active');
      showActionBanner('RAT KING APPEARS!', 'boss');
    }

    function endRatKingBoss(msg) {
      bossActive = false;
      bossHud.classList.remove('active');
      showActionBanner(msg || 'BOSS ENDED', 'boss');
    }

    function damageRatKing(dmg, attacker) {
      if (!bossActive) startRatKingBoss();
      bossHp = Math.max(0, bossHp - dmg);
      updateBossHud();
      bossHud.classList.remove('hit');
      void bossHud.offsetWidth;
      bossHud.classList.add('hit');
      showActionBanner((attacker ? attacker + ' HIT ' : 'HIT ') + '-' + dmg + ' HP', 'ratking');
      if (bossHp <= 0) setTimeout(() => endRatKingBoss('RAT KING DEFEATED!'), 900);
    }

    function pickCharacter(username) {
      let hash = 0;
      const s = String(username || 'viewer');
      for (let i = 0; i < s.length; i++) hash = (hash * 31 + s.charCodeAt(i)) >>> 0;
      return CHARACTER_LIST[hash % CHARACTER_LIST.length];
    }

    function spawnOrUpdateAvatar(username, text, forcedChar) {
      const key = String(username || 'viewer').toLowerCase();
      let entry = avatarsByUser.get(key);
      const charKey = (forcedChar && CHARACTER_SVGS[forcedChar]) ? forcedChar : (entry ? entry.charKey : pickCharacter(username));

      if (!entry) {
        const el = document.createElement('div');
        el.className = 'avatar';
        const bubble = document.createElement('div');
        bubble.className = 'bubble';
        const sprite = document.createElement('div');
        sprite.className = 'sprite';
        sprite.innerHTML = CHARACTER_SVGS[charKey];
        const nameplate = document.createElement('div');
        nameplate.className = 'nameplate';
        const nm = document.createElement('span');
        nm.textContent = username || 'viewer';
        const role = document.createElement('span');
        role.className = 'role-badge';
        role.textContent = charKey;
        nameplate.appendChild(nm);
        nameplate.appendChild(role);
        el.appendChild(bubble);
        el.appendChild(sprite);
        el.appendChild(nameplate);
        lane.appendChild(el);

        const direction = Math.random() < 0.5 ? 1 : -1;
        if (direction === -1) el.classList.add('flip');
        const speed = 38 + Math.random() * 28;
        const startX = direction === 1 ? -110 : (window.innerWidth + 40);
        entry = { el, bubble, sprite, role, charKey, x: startX, direction, speed, bubbleTimer: null, lastActive: Date.now() };
        avatarsByUser.set(key, entry);

        if (avatarsByUser.size > 18) {
          const oldestKey = avatarsByUser.keys().next().value;
          const oldest = avatarsByUser.get(oldestKey);
          if (oldest) oldest.el.remove();
          avatarsByUser.delete(oldestKey);
        }
      } else if (forcedChar && CHARACTER_SVGS[forcedChar]) {
        entry.charKey = forcedChar;
        entry.sprite.innerHTML = CHARACTER_SVGS[forcedChar];
        entry.role.textContent = forcedChar;
      }

      entry.lastActive = Date.now();
      if (text) {
        entry.bubble.textContent = text;
        entry.bubble.style.display = 'block';
        if (entry.bubbleTimer) clearTimeout(entry.bubbleTimer);
        entry.bubbleTimer = setTimeout(() => { entry.bubble.style.display = 'none'; }, 5500);
      }
    }

    function triggerAvatarAnim(action, source) {
      const a = String(action || '').toLowerCase();
      if (a.startsWith('spawn_')) {
        const ch = a.replace('spawn_', '');
        const who = (source && source.startsWith('chat:')) ? source.slice(5) : ch;
        spawnOrUpdateAvatar(who, ch.toUpperCase() + ' joined!', ch);
        showActionBanner(ch.toUpperCase() + ' SPAWNED', source || 'trigger');
        return;
      }
      if (a === 'boss_ratking' || a === 'boss_start') { startRatKingBoss(); return; }
      if (a === 'boss_attack') {
        const attacker = (source && source.startsWith('chat:')) ? source.slice(5) : 'Squad';
        damageRatKing(40 + Math.floor(Math.random() * 45), attacker);
        for (const entry of avatarsByUser.values()) {
          entry.el.classList.remove(...ANIM_CLASSES);
          void entry.el.offsetWidth;
          entry.el.classList.add('anim-attack');
        }
        return;
      }
      if (a === 'boss_end') { endRatKingBoss('BOSS ENDED'); return; }

      const cls =
        a.includes('scoot') ? 'anim-scoot' :
        a.includes('hug') ? 'anim-hug' :
        a.includes('hi5') || a.includes('highfive') ? 'anim-hi5' :
        a.includes('bonk') ? 'anim-bonk' :
        a.includes('yeet') ? 'anim-yeet' :
        a.includes('flex') ? 'anim-flex' :
        a.includes('sleep') ? 'anim-sleep' :
        a.includes('peek') ? 'anim-peek' :
        a.includes('rage') ? 'anim-rage' :
        a.includes('spin') ? 'anim-spin' :
        a.includes('dance') ? 'anim-dance' :
        a.includes('jump') ? 'anim-jump' : 'anim-wave';

      for (const entry of avatarsByUser.values()) {
        entry.el.classList.remove(...ANIM_CLASSES);
        void entry.el.offsetWidth;
        entry.el.classList.add(cls);
      }
      showActionBanner(action, source || 'overlay');
    }

    let lastFrame = performance.now();
    function tick(now) {
      const dt = Math.min(0.1, (now - lastFrame) / 1000);
      lastFrame = now;
      const width = window.innerWidth || 1920;

      for (const [key, entry] of avatarsByUser.entries()) {
        entry.x += entry.direction * entry.speed * dt;
        if (entry.direction === 1 && entry.x > width + 120) entry.x = -120;
        if (entry.direction === -1 && entry.x < -140) entry.x = width + 120;
        entry.el.style.left = entry.x + 'px';

        if (Date.now() - entry.lastActive > 180000) {
          entry.el.remove();
          avatarsByUser.delete(key);
        }
      }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);

    function connect() {
      const ws = new WebSocket(wsUrl);
      ws.onmessage = (evt) => {
        try {
          const pkt = JSON.parse(evt.data);
          if (pkt.type === 'chat') spawnOrUpdateAvatar(pkt.username, pkt.content);
          else if (pkt.type === 'trigger') triggerAvatarAnim(pkt.action, pkt.source || 'trigger');
        } catch {}
      };
      ws.onclose = () => setTimeout(connect, 3000);
    }
    connect();

    if (new URLSearchParams(location.search).get('demo') === '1') {
      spawnOrUpdateAvatar('Cat', 'Meow!', 'cat');
      spawnOrUpdateAvatar('Plug', 'Powered up!', 'plug');
      spawnOrUpdateAvatar('Bat', 'Flapping in!', 'bat');
      spawnOrUpdateAvatar('Frank', 'Alive!', 'frank');
      spawnOrUpdateAvatar('Reaper', 'Ready.', 'reaper');
      startRatKingBoss();
    }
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
    return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function createPkcePair() {
    const codeVerifier = base64UrlEncode(crypto.randomBytes(32));
    const codeChallenge = base64UrlEncode(crypto.createHash('sha256').update(codeVerifier).digest());
    return { codeVerifier, codeChallenge };
}

function pruneExpiredAuthFlows() {
    const now = Date.now();
    for (const [key, val] of pendingAuthFlows.entries()) {
        if (now - val.createdAt > 10 * 60 * 1000) pendingAuthFlows.delete(key);
    }
}

function scheduleOAuthRefresh() {
    if (oauthRefreshTimer) { clearTimeout(oauthRefreshTimer); oauthRefreshTimer = null; }
    if (!oauthState.refreshToken || !oauthState.expiresAtMs) return;
    const delayMs = Math.max(15_000, oauthState.expiresAtMs - Date.now() - 120_000);
    oauthRefreshTimer = setTimeout(() => { refreshKickOAuthToken().catch(() => {}); }, delayMs);
}

async function fetchKickUserProfile(accessToken) {
    try {
        const res = await fetch('https://api.kick.com/public/v1/users', {
            headers: { Authorization: `Bearer ${accessToken}` }
        });
        if (!res.ok) return;
        const json = await res.json().catch(() => null);
        const user = Array.isArray(json?.data) ? json.data[0] : json?.data || json;
        if (user?.user_id) { oauthState.userId = Number(user.user_id); broadcasterUserId = oauthState.userId; }
        if (user?.name || user?.username) { oauthState.username = String(user.name || user.username); channelName = oauthState.username; }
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
            headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                broadcaster_user_id: broadcasterUserId,
                events: [{ name: 'chat.message.sent', version: 1 }],
                method: 'webhook'
            })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) console.warn(`[OAuth] Webhook subscribe failed (${res.status}):`, JSON.stringify(data));
        else console.log('[OAuth] Subscribed to chat.message.sent webhook!');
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
    if (!res.ok) throw new Error(data.error_description || data.error || `OAuth token HTTP ${res.status}`);
    oauthState.accessToken = String(data.access_token || '').trim();
    if (data.refresh_token) oauthState.refreshToken = String(data.refresh_token).trim();
    oauthState.expiresAtMs = Date.now() + Number(data.expires_in || 3600) * 1000;
    persistOAuth();
    scheduleOAuthRefresh();
    return data;
}

async function refreshKickOAuthToken() {
    if (!KICK_CLIENT_ID || !KICK_CLIENT_SECRET || !oauthState.refreshToken) return false;
    if (oauthRefreshInFlight) return oauthRefreshInFlight;
    oauthRefreshInFlight = (async () => {
        try {
            await exchangeOAuthToken({
                grant_type: 'refresh_token',
                client_id: KICK_CLIENT_ID,
                client_secret: KICK_CLIENT_SECRET,
                refresh_token: oauthState.refreshToken
            });
            broadcast({ type: 'status', text: `OAuth Connected (#${channelName})`, tone: 'ok', log: `Kick OAuth token refreshed for #${channelName}` });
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
    if (!oauthState.accessToken && oauthState.refreshToken) await refreshKickOAuthToken();
    else if (oauthState.accessToken && oauthState.expiresAtMs && Date.now() >= oauthState.expiresAtMs - 60_000) await refreshKickOAuthToken();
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
    } catch { return null; }
}

function extractTokenAndUrl(data) {
    const conn = data?.data?.connections?.find((c) => c.provider === 'centrifugo') || data?.connections?.find((c) => c.provider === 'centrifugo');
    const token = conn?.credentials?.token || conn?.token || data?.data?.token || data?.data?.connection_token || data?.centrifugo?.token || data?.connection_token || data?.token;
    const url = conn?.credentials?.url || conn?.url || data?.data?.url || data?.url;
    return { token: typeof token === 'string' ? token.trim() : '', url: typeof url === 'string' ? url.trim() : '' };
}

function scheduleProactiveRefresh(token) {
    if (refreshTimer) { clearTimeout(refreshTimer); refreshTimer = null; }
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
            accept: 'application/json, text/plain, */*', 'content-type': 'application/json',
            origin: 'https://kick.com', referer: 'https://kick.com/', 'x-app-platform': 'web',
            'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
        };
        if (KICK_BEARER_TOKEN) headers.authorization = `Bearer ${KICK_BEARER_TOKEN}`;
        if (KICK_COOKIE) headers.cookie = KICK_COOKIE;
        try {
            const res = await fetch(AUTH_CONNECTION_URL, {
                method: 'POST', headers,
                body: JSON.stringify({ client_id: CENTRIFUGO_CLIENT_ID, client: { id: CENTRIFUGO_CLIENT_ID, type: 'web' }, channel_id: broadcasterUserId, chatroom_id: chatroomId })
            });
            if (!res.ok) { consecutiveRefreshFailures++; return false; }
            const data = await res.json().catch(() => null);
            const { token, url } = extractTokenAndUrl(data || {});
            if (url) currentUrl = url;
            if (!token || !token.startsWith('eyJ')) { consecutiveRefreshFailures++; return false; }
            consecutiveRefreshFailures = 0; currentToken = token; tokenRejected = false;
            scheduleProactiveRefresh(currentToken);
            return true;
        } catch { consecutiveRefreshFailures++; return false; }
        finally { refreshInFlight = null; }
    })();
    return refreshInFlight;
}

let viewerWs = null;
let viewerReconnectTimer = null;
function connectViewerWs() {
    if (!ENABLE_VIEWER_WS || !VIEWER_WS_TOKEN) return;
    if (viewerReconnectTimer) clearTimeout(viewerReconnectTimer);
    if (viewerWs) { try { viewerWs.removeAllListeners(); viewerWs.close(); } catch {} }
    viewerWs = new WebSocket(`wss://websockets.kick.com/viewer/v1/connect?token=${encodeURIComponent(VIEWER_WS_TOKEN)}`, { headers: { Origin: 'https://kick.com' } });
    viewerWs.on('close', () => { viewerReconnectTimer = setTimeout(connectViewerWs, 30000); });
    viewerWs.on('error', () => {});
}

// ─────────────────────────────────────────────────────────────────────────────
// HTTP + WEBSOCKET SERVER
// ─────────────────────────────────────────────────────────────────────────────
const clients = new Set();

function broadcast(payload) {
    const json = JSON.stringify(payload);
    for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) client.send(json);
    }
}

const CHAT_COMMAND_TRIGGERS = {
    '!cat': 'spawn_cat',
    '!plug': 'spawn_plug',
    '!bat': 'spawn_bat',
    '!frank': 'spawn_frank',
    '!reaper': 'spawn_reaper',
    '!ratking': 'boss_ratking',
    '!boss': 'boss_ratking',
    '!attack': 'boss_attack',
    '!scoot': 'avatar_scoot',
    '!hug': 'avatar_hug',
    '!hi5': 'avatar_hi5',
    '!highfive': 'avatar_hi5',
    '!spin': 'sabotage_spin',
    '!wave': 'avatar_wave',
    '!dance': 'avatar_dance',
    '!jump': 'avatar_jump',
    '!race': 'start_race',
    '!alert': 'test_alert',
    '!bonk': 'avatar_bonk',
    '!yeet': 'avatar_yeet',
    '!flex': 'avatar_flex',
    '!sleep': 'avatar_sleep',
    '!peek': 'avatar_peek',
    '!rage': 'avatar_rage',
    '!gg': 'avatar_gg'
};

function emitChatCommandTrigger(username, content) {
    const firstWord = String(content || '').trim().split(/\s+/)[0].toLowerCase();
    const action = CHAT_COMMAND_TRIGGERS[firstWord];
    if (!action) return;
    broadcast({ type: 'trigger', action, source: `chat:${username}`, data: { username, command: firstWord }, ts: Date.now() });
}

function getBridgeStatus() {
    const kickOpen = kickWs && kickWs.readyState === WebSocket.OPEN;
    if (kickOpen && !tokenRejected) return { text: `Connected (#${channelName})`, tone: 'ok' };
    if (oauthState.accessToken) return { text: `OAuth Ready (#${channelName})`, tone: 'ok' };
    if (!currentToken) return { text: 'Connect with Kick or POST /token', tone: 'warn' };
    if (tokenRejected) return { text: 'Kick token expired (POST /token)', tone: 'err' };
    return { text: 'Reconnecting to Kick...', tone: 'warn' };
}

function isAuthorized(req) {
    if (!BRIDGE_TOKEN_SECRET) return false;
    return (req.headers.authorization || '') === `Bearer ${BRIDGE_TOKEN_SECRET}`;
}

function applyNewToken(rawToken, source = 'api') {
    const cleaned = String(rawToken || '').trim();
    if (!cleaned) return false;
    currentToken = cleaned; tokenRejected = false; consecutiveRefreshFailures = 0;
    scheduleProactiveRefresh(currentToken);
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    connectToKickChat(false);
    return true;
}

function readJsonBody(req, maxBytes = 16384) {
    return new Promise((resolve, reject) => {
        let size = 0;
        const chunks = [];
        req.on('data', (chunk) => {
            size += chunk.length;
            if (size > maxBytes) { reject(new Error('Payload too large')); req.destroy(); return; }
            chunks.push(chunk);
        });
        req.on('end', () => {
            try { const raw = Buffer.concat(chunks).toString('utf8'); resolve(raw ? JSON.parse(raw) : {}); }
            catch { reject(new Error('Invalid JSON')); }
        });
        req.on('error', reject);
    });
}

function serveDashboard(res) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(DASHBOARD_HTML); }
function serveOverlay(res) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(OVERLAY_HTML); }

const server = http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const urlPath = parsedUrl.pathname;

    res.setHeader('Access-Control-Allow-Origin', process.env.ALLOWED_ORIGIN || '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    if (req.method === 'GET' && (urlPath === '/' || urlPath === '/dashboard')) { serveDashboard(res); return; }
    if (req.method === 'GET' && urlPath === '/overlay') { serveOverlay(res); return; }

    if (req.method === 'GET' && urlPath === '/health') {
        const expMs = currentToken ? decodeJwtExpMs(currentToken) : null;
        const st = getBridgeStatus();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
            ok: true, channel: channelName, broadcasterUserId, chatroomId, status: st.text,
            obsClients: clients.size, oauthConnected: Boolean(oauthState.accessToken || oauthState.refreshToken),
            oauthExpiresAt: oauthState.expiresAtMs ? new Date(oauthState.expiresAtMs).toISOString() : null,
            hasToken: Boolean(currentToken), tokenRejected, tokenExpiresAt: expMs ? new Date(expMs).toISOString() : null
        }));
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
        if (errParam) { res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(`Kick OAuth error: ${errParam}`); return; }
        const code = parsedUrl.searchParams.get('code') || '';
        const state = parsedUrl.searchParams.get('state') || '';
        const flow = pendingAuthFlows.get(state);
        pendingAuthFlows.delete(state);
        if (!code || !flow) { res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Invalid or expired OAuth state.'); return; }
        try {
            await exchangeOAuthToken({ grant_type: 'authorization_code', client_id: KICK_CLIENT_ID, client_secret: KICK_CLIENT_SECRET, redirect_uri: KICK_REDIRECT_URI, code_verifier: flow.codeVerifier, code });
            await fetchKickUserProfile(oauthState.accessToken);
            await subscribeKickChatWebhook();
            broadcast({ type: 'status', text: `OAuth Connected (#${channelName})`, tone: 'ok', log: `Connected Kick account #${channelName} via OAuth 2.1` });
            res.writeHead(302, { Location: '/?connected=1' });
            res.end();
        } catch (err) {
            res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end(`OAuth token exchange failed: ${err.message}`);
        }
        return;
    }

    if (req.method === 'POST' && urlPath === '/webhook/kick') {
        try {
            const eventType = String(req.headers['kick-event-type'] || '').toLowerCase();
            const body = await readJsonBody(req, 65536);
            if (eventType === 'chat.message.sent' || (!eventType && body?.content && body?.sender)) {
                const username = body?.sender?.username || body?.sender?.slug || body?.sender?.name || 'viewer';
                const content = String(body?.content || '').trim();
                if (content) {
                    broadcast({ type: 'chat', username, content, messageId: body?.message_id || null, source: 'webhook' });
                    emitChatCommandTrigger(username, content);
                }
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true }));
        } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: err.message }));
        }
        return;
    }

    if (req.method === 'POST' && urlPath === '/api/chat') {
        if (!BRIDGE_TOKEN_SECRET) { res.writeHead(503, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'BRIDGE_TOKEN_SECRET is not configured' })); return; }
        if (!isAuthorized(req)) { res.writeHead(401, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'Unauthorized' })); return; }
        let accessToken = await getValidKickAccessToken();
        if (!accessToken) { res.writeHead(503, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'Kick OAuth not connected yet' })); return; }
        try {
            const body = await readJsonBody(req);
            const content = String(body?.content || '').trim().slice(0, 500);
            if (!content) { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'Message content is required' })); return; }
            const sendPayload = { broadcaster_user_id: broadcasterUserId, content, type: body?.type === 'bot' ? 'bot' : 'user' };
            let kickRes = await fetch('https://api.kick.com/public/v1/chat', { method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify(sendPayload) });
            if (kickRes.status === 401 && (await refreshKickOAuthToken())) {
                accessToken = oauthState.accessToken;
                kickRes = await fetch('https://api.kick.com/public/v1/chat', { method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify(sendPayload) });
            }
            const kickData = await kickRes.json().catch(() => ({}));
            if (!kickRes.ok) { res.writeHead(kickRes.status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: kickData?.message || `Kick API ${kickRes.status}` })); return; }
            const senderName = oauthState.username || channelName;
            broadcast({ type: 'chat', username: senderName, content });
            emitChatCommandTrigger(senderName, content);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true, data: kickData }));
        } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: err.message }));
        }
        return;
    }

    if (req.method === 'POST' && urlPath === '/api/trigger') {
        if (!BRIDGE_TOKEN_SECRET) { res.writeHead(503, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'BRIDGE_TOKEN_SECRET is not configured' })); return; }
        if (!isAuthorized(req)) { res.writeHead(401, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'Unauthorized' })); return; }
        try {
            const body = await readJsonBody(req);
            const action = String(body?.action || '').trim();
            if (!action) { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'action is required' })); return; }
            const payload = { type: 'trigger', action, source: String(body?.source || 'dashboard'), data: body?.data || null, ts: Date.now() };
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
        if (!BRIDGE_TOKEN_SECRET) { res.writeHead(503, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'BRIDGE_TOKEN_SECRET is not configured' })); return; }
        if (!isAuthorized(req)) { res.writeHead(401, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'Unauthorized' })); return; }
        try {
            const body = await readJsonBody(req);
            const token = body?.token;
            if (typeof token !== 'string' || !token.trim().startsWith('eyJ')) { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'Expected a valid eyJ Centrifugo JWT' })); return; }
            applyNewToken(token, 'POST /token');
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true }));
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
    const st = getBridgeStatus();
    ws.send(JSON.stringify({ type: 'status', text: st.text, tone: st.tone, log: `Kick bridge linked to #${channelName}` }));
    ws.on('close', () => { clients.delete(ws); });
});

server.on('error', (err) => { console.error('[ERROR]', err.message); process.exit(1); });

let kickWs = null;
let reconnectTimer = null;
let cmdId = 1;
let manualClose = false;

function scheduleReconnect(delayMs = 5000, forceRefresh = false) {
    if (reconnectTimer) return;
    reconnectTimer = setTimeout(() => { reconnectTimer = null; connectToKickChat(forceRefresh); }, delayMs);
}

function handleChatEvent(payload) {
    if (!payload) return;
    const data = typeof payload === 'string' ? (() => { try { return JSON.parse(payload); } catch { return null; } })() : payload;
    if (!data) return;
    const username = data?.sender?.username || data?.user?.username;
    const content = data?.content || data?.message;
    if (!username || !content) return;
    broadcast({ type: 'chat', username, content });
    emitChatCommandTrigger(username, content);
}

async function connectToKickChat(forceRefresh = false) {
    cmdId = 1;
    const expMs = currentToken ? decodeJwtExpMs(currentToken) : null;
    if (forceRefresh || !currentToken || (expMs && Date.now() >= expMs - 15_000) || tokenRejected) {
        const ok = await fetchFreshCentrifugoToken({ reason: 'reconnect' });
        if (!ok && !currentToken) { scheduleReconnect(20_000, true); return; }
    } else scheduleProactiveRefresh(currentToken);

    if (kickWs) { manualClose = true; try { kickWs.removeAllListeners(); kickWs.close(); } catch {} }
    manualClose = false;

    kickWs = new WebSocket(currentUrl, { headers: { Origin: 'https://kick.com', 'User-Agent': 'Mozilla/5.0' } });
    kickWs.on('open', () => { kickWs.send(JSON.stringify({ connect: { token: currentToken, name: 'js' }, id: cmdId++ })); });
    kickWs.on('message', (raw) => {
        for (const line of raw.toString().split('\n').filter(Boolean)) {
            let msg; try { msg = JSON.parse(line); } catch { continue; }
            if (Object.keys(msg).length === 0) { if (kickWs?.readyState === WebSocket.OPEN) kickWs.send('{}'); continue; }
            if (msg.connect) {
                tokenRejected = false;
                for (const ch of [`chatroom_${chatroomId}`, `channel_${broadcasterUserId}`, `channel.${broadcasterUserId}`, `chatrooms.${chatroomId}.v2`]) {
                    kickWs.send(JSON.stringify({ subscribe: { channel: ch, flag: 1 }, id: cmdId++ }));
                }
                broadcast({ type: 'status', text: `Connected (#${channelName})`, tone: 'ok', log: `Listening to Kick chat (#${channelName})` });
                continue;
            }
            if (msg.error?.code === 109) { tokenRejected = true; manualClose = true; try { kickWs.close(); } catch {} scheduleReconnect(15_000, true); return; }
            const pub = msg.push?.pub?.data;
            if (pub) handleChatEvent(pub.data || pub);
        }
    });
    kickWs.on('close', (code) => { if (!manualClose) scheduleReconnect(5000, code === 3500); });
    kickWs.on('error', () => {});
}

loadPersistedOAuth();
scheduleOAuthRefresh();

server.listen(PORT, HOST, () => {
    console.log(`VoodooGirl Kick Bridge + Overlay listening on ${HOST}:${PORT}`);
    connectViewerWs();
    if (currentToken || KICK_COOKIE || KICK_BEARER_TOKEN) connectToKickChat(true);
});