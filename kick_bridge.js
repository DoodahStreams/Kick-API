/**
 * kick_bridge.js — Full Refreshed Kick Bridge & Choreographed Overlay
 *   - 1920px edge-bouncing avatars (clamped spawn, walk, zoomies & resize)
 *   - Boss-independent Avatar Walk Speed slider (0.25x–3.00x)
 *   - Verbose Centrifugo & webhook logging ([CENTRIFUGO], [CHAT IN], [WEBHOOK])
 *   - Cache-Control: no-store on /overlay so OBS always loads the latest build
 *   - Dashboard Test Avatars toggle + Clear Test Avatars button (synced via WS)
 *   - Default-ON Kick chat action announcements (ACTION_CHAT_MESSAGES=0 to disable)
 *   - Single bold nameplate above each avatar (no duplicates)
 *   - Hard-stop frozenX guard via lockAvatarAtX()
 *   - Detailed Metallic SVG Flying Saucer (!ufo) with tractor beam & spin-away exit
 *   - 3x Rat King Boss with tracking bold HUD, !attack runner, and 3rd-hit counter-attack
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
const ACTION_CHAT_MESSAGES = process.env.ACTION_CHAT_MESSAGES !== '0';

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

let overlaySettings = {
    avatarScale: 1.0,
    avatarSpeed: 1.0,
    idleTimeoutMs: 20 * 60 * 1000,
    showTestAvatars: false
};

const STATIC_IMAGES = {
    '/bat.png': { file: 'bat.png', type: 'image/png' },
    '/plug.png': { file: 'Butt Plug.png', type: 'image/png' },
    '/doll.jpg': { file: 'doll.jpg', type: 'image/jpeg' },
    '/frank.jpg': { file: 'frank.jpg', type: 'image/jpeg' },
    '/cat.jpg': { file: 'Voodoo Large Cat_3.jpg', type: 'image/jpeg' },
    '/reaper.png': { file: 'repear.png', type: 'image/png' },
    '/ratking.png': { file: 'Gemini_Generated_Image_3ed580bbc117b71f.png', type: 'image/png' }
};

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
    .shell { max-width: 1280px; margin: 0 auto; display: grid; gap: 16px; }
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
    .stat-label { font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.1em; color: var(--muted); margin-bottom: 6px; margin-top: 12px; }
    .stat-label:first-child { margin-top: 0; }
    .stat-value { font-size: 1.05rem; font-weight: 700; display: flex; align-items: center; gap: 8px; }
    .dot { width: 10px; height: 10px; border-radius: 50%; background: var(--amber); box-shadow: 0 0 10px var(--amber); flex-shrink: 0; }
    .dot.ok { background: var(--green); box-shadow: 0 0 10px var(--green); }
    .dot.err { background: var(--red); box-shadow: 0 0 10px var(--red); }
    .controls-bar { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px; align-items: center; }
    .control-group { display: flex; flex-direction: column; gap: 6px; }
    .control-header { display: flex; justify-content: space-between; align-items: center; font-size: 0.82rem; font-weight: 700; }
    .control-val { color: var(--cyan); font-family: ui-monospace, SFMono-Regular, monospace; }
    input[type="range"] { width: 100%; accent-color: var(--pink); cursor: pointer; height: 6px; }
    select {
      background: #090b14; border: 1px solid var(--border); border-radius: 8px;
      padding: 9px 12px; color: var(--text); font-size: 0.85rem; outline: none; width: 100%;
    }
    select:focus { border-color: var(--cyan); }
    .main-grid { display: grid; grid-template-columns: 1.35fr 1fr; gap: 16px; }
    @media (max-width: 920px) { .main-grid { grid-template-columns: 1fr; } }
    .section-title {
      display: flex; align-items: center; justify-content: space-between;
      margin-bottom: 12px; padding-bottom: 8px; border-bottom: 1px solid var(--border);
    }
    .section-title h2 { font-size: 0.95rem; text-transform: uppercase; letter-spacing: 0.08em; color: var(--cyan); }
    .trigger-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(128px, 1fr)); gap: 9px; margin-bottom: 10px; }
    .trigger-btn {
      background: var(--panel-alt); border: 1px solid var(--border); border-radius: 10px;
      padding: 11px 8px; color: var(--text); font-weight: 700; font-size: 0.82rem;
      cursor: pointer; display: flex; flex-direction: column; align-items: center; gap: 4px; transition: all 0.14s ease;
    }
    .trigger-btn span.sub { font-size: 0.68rem; font-weight: 500; color: var(--muted); }
    .trigger-btn:hover { border-color: var(--pink); box-shadow: 0 0 16px rgba(255, 42, 133, 0.28); transform: translateY(-2px); }
    .trigger-btn.boss { border-color: rgba(255, 42, 133, 0.75); background: linear-gradient(135deg, rgba(255, 42, 133, 0.22), rgba(40, 10, 30, 0.85)); }
    .trigger-btn.group { border-color: rgba(0, 240, 255, 0.65); background: linear-gradient(135deg, rgba(0, 240, 255, 0.16), rgba(12, 26, 46, 0.88)); }
    .trigger-btn.fun { border-color: rgba(0, 255, 157, 0.55); background: linear-gradient(135deg, rgba(0, 255, 157, 0.14), rgba(12, 34, 28, 0.88)); }
    .field-row { display: flex; gap: 8px; margin-top: 6px; flex-wrap: wrap; align-items: center; }
    input[type="text"], input[type="password"] {
      flex: 1; min-width: 180px; background: #090b14; border: 1px solid var(--border);
      border-radius: 8px; padding: 9px 12px; color: var(--text); font-size: 0.85rem; outline: none;
    }
    input:focus { border-color: var(--cyan); box-shadow: 0 0 0 2px rgba(0, 240, 255, 0.15); }
    .check-row { display: flex; align-items: center; gap: 8px; font-size: 0.82rem; color: var(--green); margin-top: 8px; font-weight: 600; }
    .chat-box {
      height: 620px; overflow-y: auto; background: #090b14; border: 1px solid var(--border);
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
        <span>1920px Bounded · Boss-Independent Speed · Test Avatars Control · Live WS Logs</span>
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

    <section class="card controls-bar">
      <div class="control-group">
        <div class="control-header">
          <label for="avatarScaleSlider">Avatar Size (Boss = 3×)</label>
          <span class="control-val" id="avatarScaleVal">1.00x</span>
        </div>
        <input type="range" id="avatarScaleSlider" min="0.6" max="2.2" step="0.05" value="1.0" />
      </div>
      <div class="control-group">
        <div class="control-header">
          <label for="avatarSpeedSlider">Avatar Walk Speed (Normal Only)</label>
          <span class="control-val" id="avatarSpeedVal">1.00x</span>
        </div>
        <input type="range" id="avatarSpeedSlider" min="0.25" max="3.0" step="0.05" value="1.0" />
      </div>
      <div class="control-group">
        <div class="control-header">
          <label for="idleTimeoutSelect">Chatter Inactivity Timeout</label>
          <span class="control-val" id="idleTimeoutVal">20 min</span>
        </div>
        <select id="idleTimeoutSelect">
          <option value="300000">5 minutes</option>
          <option value="600000">10 minutes</option>
          <option value="1200000" selected>20 minutes (Default)</option>
          <option value="1800000">30 minutes</option>
          <option value="3600000">60 minutes</option>
          <option value="0">Never (Keep on screen)</option>
        </select>
      </div>
      <div class="control-group">
        <div class="control-header">
          <label>Test Avatars (Demo Cast)</label>
          <span class="control-val" id="testAvatarsVal">OFF</span>
        </div>
        <div class="field-row" style="margin-top:0;">
          <button class="btn btn-cyan" id="toggleTestAvatarsBtn" type="button">Turn ON</button>
          <button class="btn btn-pink" id="clearTestAvatarsBtn" type="button">Clear Test</button>
        </div>
      </div>
      <div class="control-group" style="align-items:flex-end; justify-content:center;">
        <button class="btn btn-cyan" id="resetSettingsBtn" type="button">Reset Defaults</button>
      </div>
    </section>

    <div class="main-grid">
      <section class="card">
        <div class="section-title">
          <h2>Characters, Boss &amp; Actions</h2>
          <span style="font-size:0.75rem;color:var(--muted);">FrozenX Engine</span>
        </div>

        <div class="stat-label">Target Viewer (optional)</div>
        <div class="field-row" style="margin-bottom:10px;">
          <input type="text" id="targetUserInput" placeholder="Leave blank for active avatar, or enter viewer name" />
        </div>

        <label class="check-row">
          <input type="checkbox" id="postActionToChatCheck" checked />
          <span>Send action announcements to Kick chat automatically</span>
        </label>

        <div class="stat-label">Characters (Spawn / Switch)</div>
        <div class="trigger-grid">
          <button class="trigger-btn" type="button" data-action="spawn_cat">Cat<span class="sub">!cat</span></button>
          <button class="trigger-btn" type="button" data-action="spawn_plug">Plug<span class="sub">!plug</span></button>
          <button class="trigger-btn" type="button" data-action="spawn_bat">Bat<span class="sub">!bat</span></button>
          <button class="trigger-btn" type="button" data-action="spawn_frank">Frank<span class="sub">!frank</span></button>
          <button class="trigger-btn" type="button" data-action="spawn_doll">Doll<span class="sub">!doll</span></button>
          <button class="trigger-btn" type="button" data-action="spawn_reaper">Reaper<span class="sub">!reaper</span></button>
        </div>

        <div class="stat-label">Choreographed Actions</div>
        <div class="trigger-grid">
          <button class="trigger-btn fun" type="button" data-action="action_fight">Cartoon Fight<span class="sub">!fight</span></button>
          <button class="trigger-btn fun" type="button" data-action="action_poop">Slow Poop (10s)<span class="sub">!poop</span></button>
          <button class="trigger-btn fun" type="button" data-action="action_scoot">Carpet Scoot (10s)<span class="sub">!scoot</span></button>
          <button class="trigger-btn fun" type="button" data-action="action_pie">Pie + Splat<span class="sub">!pie</span></button>
          <button class="trigger-btn fun" type="button" data-action="action_slip">Banana Slip<span class="sub">!slip</span></button>
          <button class="trigger-btn fun" type="button" data-action="action_bonk">Hammer Bonk<span class="sub">!bonk</span></button>
          <button class="trigger-btn fun" type="button" data-action="action_anvil">1000T Anvil<span class="sub">!anvil</span></button>
          <button class="trigger-btn fun" type="button" data-action="action_swap">Abduct &amp; Swap<span class="sub">!swap</span></button>
          <button class="trigger-btn fun" type="button" data-action="action_faint">Drama Faint<span class="sub">!faint</span></button>
          <button class="trigger-btn fun" type="button" data-action="action_zoomies">Coffee Zoomies<span class="sub">!zoomies</span></button>
          <button class="trigger-btn fun" type="button" data-action="action_fish">Fishing (20s)<span class="sub">!fish</span></button>
        </div>

        <div class="stat-label">Group Actions (SVG Saucer Spin-Away · Spotlight · Chaos)</div>
        <div class="trigger-grid">
          <button class="trigger-btn group" type="button" data-action="group_ufo">Flying Saucer<span class="sub">!ufo</span></button>
          <button class="trigger-btn group" type="button" data-action="group_spotlight">Spotlight<span class="sub">!spotlight</span></button>
          <button class="trigger-btn group" type="button" data-action="group_brawl">Mass Brawl<span class="sub">!brawl</span></button>
          <button class="trigger-btn group" type="button" data-action="group_mass_dance">Mass Dance<span class="sub">!massdance</span></button>
          <button class="trigger-btn group" type="button" data-action="group_conga">Conga Line<span class="sub">!conga</span></button>
          <button class="trigger-btn group" type="button" data-action="group_freeze">Freeze Tag<span class="sub">!freeze</span></button>
        </div>

        <div class="stat-label">Rat King Boss (3× Scale · Tracking HUD · Counter-Attack)</div>
        <div class="trigger-grid">
          <button class="trigger-btn boss" type="button" data-action="boss_ratking">Drop Rat King<span class="sub">!ratking</span></button>
          <button class="trigger-btn boss" type="button" data-action="boss_attack">Attack Boss<span class="sub">!attack</span></button>
          <button class="trigger-btn boss" type="button" data-action="boss_end">End Boss<span class="sub">boss_end</span></button>
        </div>

        <div class="stat-label">Admin Secret (optional if BRIDGE_TOKEN_SECRET is unset)</div>
        <div class="field-row">
          <input type="password" id="adminSecret" placeholder="BRIDGE_TOKEN_SECRET (saved in browser)" />
          <button class="btn" id="saveSecretBtn" type="button">Save</button>
        </div>

        <div class="stat-label">Custom Trigger Payload</div>
        <div class="field-row">
          <input type="text" id="customAction" placeholder="e.g. action_anvil or action_fish" />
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
    const targetUserInput = document.getElementById('targetUserInput');
    const postActionCheck = document.getElementById('postActionToChatCheck');
    const chatSendInput = document.getElementById('chatSendInput');
    const chatSendBtn = document.getElementById('chatSendBtn');
    const chatToast = document.getElementById('chatToast');

    const scaleSlider = document.getElementById('avatarScaleSlider');
    const scaleVal = document.getElementById('avatarScaleVal');
    const speedSlider = document.getElementById('avatarSpeedSlider');
    const speedVal = document.getElementById('avatarSpeedVal');
    const timeoutSelect = document.getElementById('idleTimeoutSelect');
    const timeoutVal = document.getElementById('idleTimeoutVal');
    const testAvatarsVal = document.getElementById('testAvatarsVal');
    const toggleTestAvatarsBtn = document.getElementById('toggleTestAvatarsBtn');
    const clearTestAvatarsBtn = document.getElementById('clearTestAvatarsBtn');

    let showTestAvatars = false;

    secretInput.value = localStorage.getItem('bridge_secret') || '';
    const savedPostAction = localStorage.getItem('post_action_chat');
    postActionCheck.checked = savedPostAction === null ? true : savedPostAction === '1';
    postActionCheck.addEventListener('change', () => {
      localStorage.setItem('post_action_chat', postActionCheck.checked ? '1' : '0');
    });

    const savedScale = Number(localStorage.getItem('overlay_avatar_scale') || '1');
    const savedSpeed = Number(localStorage.getItem('overlay_avatar_speed') || '1');
    const savedTimeout = Number(localStorage.getItem('overlay_idle_timeout_ms') ?? String(20 * 60 * 1000));
    scaleSlider.value = String(savedScale);
    speedSlider.value = String(savedSpeed);
    timeoutSelect.value = String(savedTimeout);

    function formatTimeoutLabel(ms) {
      if (!ms || Number(ms) <= 0) return 'Never';
      return Math.round(Number(ms) / 60000) + ' min';
    }
    function syncControlLabels() {
      scaleVal.textContent = Number(scaleSlider.value).toFixed(2) + 'x';
      speedVal.textContent = Number(speedSlider.value).toFixed(2) + 'x';
      timeoutVal.textContent = formatTimeoutLabel(timeoutSelect.value);
      testAvatarsVal.textContent = showTestAvatars ? 'ON' : 'OFF';
      toggleTestAvatarsBtn.textContent = showTestAvatars ? 'Turn OFF' : 'Turn ON';
    }
    syncControlLabels();

    function showToast(msg, isErr) {
      toastEl.textContent = msg; toastEl.className = isErr ? 'toast err' : 'toast';
      setTimeout(() => { if (toastEl.textContent === msg) toastEl.textContent = ''; }, 4000);
    }
    function showChatToast(msg, isErr) {
      chatToast.textContent = msg; chatToast.className = isErr ? 'toast err' : 'toast';
      setTimeout(() => { if (chatToast.textContent === msg) chatToast.textContent = ''; }, 4000);
    }

    async function pushOverlaySettings(quiet, extraPayload) {
      const avatarScale = Number(scaleSlider.value);
      const avatarSpeed = Number(speedSlider.value);
      const idleTimeoutMs = Number(timeoutSelect.value);
      localStorage.setItem('overlay_avatar_scale', String(avatarScale));
      localStorage.setItem('overlay_avatar_speed', String(avatarSpeed));
      localStorage.setItem('overlay_idle_timeout_ms', String(idleTimeoutMs));
      syncControlLabels();
      const secret = secretInput.value.trim();
      try {
        const res = await fetch('/api/settings', {
          method: 'POST',
          headers: Object.assign({ 'Content-Type': 'application/json' }, secret ? { Authorization: 'Bearer ' + secret } : {}),
          body: JSON.stringify(Object.assign({ avatarScale, avatarSpeed, idleTimeoutMs, showTestAvatars }, extraPayload || {}))
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
        if (!quiet) showToast('Overlay settings updated');
      } catch (err) {
        if (!quiet) showToast('Settings sync failed: ' + err.message, true);
      }
    }

    let scaleDebounce = null;
    scaleSlider.addEventListener('input', () => {
      syncControlLabels();
      if (scaleDebounce) clearTimeout(scaleDebounce);
      scaleDebounce = setTimeout(() => pushOverlaySettings(true), 120);
    });
    let speedDebounce = null;
    speedSlider.addEventListener('input', () => {
      syncControlLabels();
      if (speedDebounce) clearTimeout(speedDebounce);
      speedDebounce = setTimeout(() => pushOverlaySettings(true), 120);
    });
    timeoutSelect.addEventListener('change', () => pushOverlaySettings(false));
    toggleTestAvatarsBtn.addEventListener('click', () => {
      showTestAvatars = !showTestAvatars;
      pushOverlaySettings(false, { clearTestAvatars: !showTestAvatars });
    });
    clearTestAvatarsBtn.addEventListener('click', () => {
      showTestAvatars = false;
      pushOverlaySettings(false, { clearTestAvatars: true });
    });
    document.getElementById('resetSettingsBtn').addEventListener('click', () => {
      scaleSlider.value = '1'; speedSlider.value = '1'; timeoutSelect.value = String(20 * 60 * 1000); showTestAvatars = false;
      pushOverlaySettings(false, { clearTestAvatars: true });
    });

    function appendMsg(opts) {
      const div = document.createElement('div'); div.className = opts.sys ? 'chat-msg sys' : 'chat-msg';
      const t = document.createElement('span'); t.className = 'chat-time';
      t.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      div.appendChild(t);
      if (!opts.sys && opts.username) { const u = document.createElement('span'); u.className = 'chat-user'; u.textContent = opts.username + ':'; div.appendChild(u); }
      const c = document.createElement('span'); c.textContent = opts.content; div.appendChild(c);
      chatBox.appendChild(div); chatBox.scrollTop = chatBox.scrollHeight;
    }

    document.getElementById('copyOverlayBtn').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(overlayUrl); showToast('Copied ' + overlayUrl); } catch { showToast('Overlay URL: ' + overlayUrl); }
    });
    document.getElementById('copyWsBtn').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(wsUrl); showToast('Copied ' + wsUrl); } catch { showToast('OBS URL: ' + wsUrl); }
    });
    document.getElementById('saveSecretBtn').addEventListener('click', () => {
      localStorage.setItem('bridge_secret', secretInput.value.trim()); showToast('Admin secret saved in browser.');
    });

    async function refreshHealth() {
      try {
        const res = await fetch('/health'); const data = await res.json();
        document.getElementById('channelName').textContent = '#' + (data.channel || 'voodoogirl');
        document.getElementById('obsCount').textContent = (data.obsClients ?? 0) + ' connected';
        document.getElementById('kickStatus').textContent = data.status || 'Unknown';
        if (data.overlaySettings) {
          if (typeof data.overlaySettings.avatarScale === 'number') scaleSlider.value = String(data.overlaySettings.avatarScale);
          if (typeof data.overlaySettings.avatarSpeed === 'number') speedSlider.value = String(data.overlaySettings.avatarSpeed);
          if (typeof data.overlaySettings.idleTimeoutMs === 'number') timeoutSelect.value = String(data.overlaySettings.idleTimeoutMs);
          if (typeof data.overlaySettings.showTestAvatars === 'boolean') showTestAvatars = data.overlaySettings.showTestAvatars;
          syncControlLabels();
        }
        const dot = document.getElementById('kickDot'); dot.className = 'dot';
        const s = (data.status || '').toLowerCase();
        if (s.includes('connected') || s.includes('oauth ready')) dot.classList.add('ok');
        else if (s.includes('expired')) dot.classList.add('err');
        if (data.oauthConnected) document.getElementById('tokenExpiry').textContent = 'OAuth Active';
        else if (data.tokenExpiresAt) {
          const mins = Math.round((new Date(data.tokenExpiresAt).getTime() - Date.now()) / 60000);
          document.getElementById('tokenExpiry').textContent = mins > 0 ? ('Expires in ' + mins + 'm') : 'Expired';
        } else document.getElementById('tokenExpiry').textContent = data.hasToken ? 'Active' : 'Not connected';
      } catch {
        document.getElementById('kickStatus').textContent = 'Bridge offline'; document.getElementById('kickDot').className = 'dot err';
      }
    }
    refreshHealth(); setInterval(refreshHealth, 10000);

    function connectWs() {
      const ws = new WebSocket(wsUrl);
      ws.onopen = () => appendMsg({ sys: true, content: 'Connected to ' + wsUrl });
      ws.onmessage = (evt) => {
        try {
          const pkt = JSON.parse(evt.data);
          if (pkt.type === 'chat') appendMsg({ username: pkt.username, content: pkt.content });
          else if (pkt.type === 'status' && pkt.log) { appendMsg({ sys: true, content: pkt.log }); refreshHealth(); }
          else if (pkt.type === 'trigger') appendMsg({ sys: true, content: '[TRIGGER] ' + pkt.action + (pkt.targetUser ? (' -> ' + pkt.targetUser) : '') });
        } catch {}
      };
      ws.onclose = () => { appendMsg({ sys: true, content: 'Disconnected. Reconnecting in 3s...' }); setTimeout(connectWs, 3000); };
    }
    connectWs();

    async function fireTrigger(action) {
      const secret = secretInput.value.trim(), targetUser = targetUserInput.value.trim() || undefined, announceChat = postActionCheck.checked;
      try {
        const res = await fetch('/api/trigger', {
          method: 'POST',
          headers: Object.assign({ 'Content-Type': 'application/json' }, secret ? { Authorization: 'Bearer ' + secret } : {}),
          body: JSON.stringify({ action, source: 'dashboard', targetUser, announceChat })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
        showToast('Fired: ' + action + (data.chatAnnounced ? ' (posted to Kick chat)' : ''));
      } catch (err) { showToast('Trigger failed: ' + err.message, true); }
    }

    document.querySelectorAll('.trigger-btn').forEach((btn) => btn.addEventListener('click', () => fireTrigger(btn.dataset.action)));
    document.getElementById('sendCustomBtn').addEventListener('click', () => {
      const val = document.getElementById('customAction').value.trim();
      if (!val) return showToast('Enter a custom action name first.', true);
      fireTrigger(val);
    });
    document.getElementById('pushJwtBtn').addEventListener('click', async () => {
      const token = document.getElementById('jwtInput').value.trim(), secret = secretInput.value.trim();
      if (!token.startsWith('eyJ')) return showToast('Token must start with eyJ', true);
      try {
        const res = await fetch('/token', {
          method: 'POST',
          headers: Object.assign({ 'Content-Type': 'application/json' }, secret ? { Authorization: 'Bearer ' + secret } : {}),
          body: JSON.stringify({ token })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
        showToast('JWT updated & reconnecting!'); document.getElementById('jwtInput').value = ''; refreshHealth();
      } catch (err) { showToast('JWT update failed: ' + err.message, true); }
    });

    async function sendToKickChat() {
      const content = chatSendInput.value.trim(), secret = secretInput.value.trim();
      if (!content) return; chatSendBtn.disabled = true;
      try {
        const res = await fetch('/api/chat', {
          method: 'POST',
          headers: Object.assign({ 'Content-Type': 'application/json' }, secret ? { Authorization: 'Bearer ' + secret } : {}),
          body: JSON.stringify({ content })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
        chatSendInput.value = ''; showChatToast('Sent to Kick chat!');
      } catch (err) { showChatToast('Send failed: ' + err.message, true); }
      finally { chatSendBtn.disabled = false; chatSendInput.focus(); }
    }
    chatSendBtn.addEventListener('click', sendToKickChat);
    chatSendInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') sendToKickChat(); });
    document.getElementById('clearChatBtn').addEventListener('click', () => { chatBox.innerHTML = ''; });
  </script>
</body>
</html>`;

// ─────────────────────────────────────────────────────────────────────────────
// EMBEDDED OBS OVERLAY HTML (/overlay)
// ─────────────────────────────────────────────────────────────────────────────
const OVERLAY_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>VoodooGirl // Bottom Avatar Overlay</title>
  <style>
    :root { --avatar-scale: 1; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 100%; height: 100%; overflow: hidden;
      background: transparent; font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
    }
    .stage { position: relative; width: 100%; height: 100%; pointer-events: none; }
    .stage.shake { animation: stageImpactShake 0.42s cubic-bezier(0.36, 0.07, 0.19, 0.97); }
    @keyframes stageImpactShake {
      0%, 100% { transform: translate(0, 0); }
      20% { transform: translate(-10px, 8px); }
      40% { transform: translate(10px, -6px); }
      60% { transform: translate(-7px, 4px); }
      80% { transform: translate(6px, -3px); }
    }

    /* Full-screen Pie Splat */
    .screen-pie-splat {
      position: fixed; inset: 0; display: flex; align-items: center; justify-content: center;
      pointer-events: none; opacity: 0; z-index: 9999; transition: opacity 0.65s ease;
    }
    .screen-pie-splat.active { opacity: 1; animation: screenPieImpact 0.28s cubic-bezier(0.22, 1.5, 0.36, 1) forwards; }
    .screen-pie-splat.melting svg { transform: translateY(140px) scaleY(1.18); transition: transform 2.4s cubic-bezier(0.4, 0, 0.85, 0.6); }
    .screen-pie-splat svg { width: min(56vw, 560px); height: auto; filter: drop-shadow(0 12px 24px rgba(0, 0, 0, 0.35)); }
    @keyframes screenPieImpact { 0% { transform: scale(0.18) rotate(-14deg); } 70% { transform: scale(1.08) rotate(3deg); } 100% { transform: scale(1) rotate(0deg); } }

    /* Spotlight beam */
    .spotlight-beam {
      position: absolute; bottom: 0; left: 50%; width: 260px; height: 92%;
      transform: translateX(-50%); opacity: 0;
      background: radial-gradient(ellipse at 50% 88%, rgba(0, 240, 255, 0.36), rgba(255, 42, 133, 0.14) 48%, transparent 74%);
      clip-path: polygon(34% 0%, 66% 0%, 100% 100%, 0% 100%);
      transition: opacity 0.25s ease; z-index: 5;
    }
    .spotlight-beam.active { opacity: 1; }

    /* Metallic SVG Flying Saucer */
    .ufo {
      position: absolute; top: 24px; left: -360px; width: 300px; height: 132px;
      transform: translateX(-50%); opacity: 0; overflow: visible; z-index: 28;
      transition: left 0.85s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.22s ease;
      filter: drop-shadow(0 0 24px rgba(56, 189, 248, 0.6));
    }
    .ufo.active { opacity: 1; animation: saucerHover 1.1s ease-in-out infinite alternate; }
    .ufo.exit-spin { animation: saucerSpinAway 0.72s cubic-bezier(0.55, 0, 0.85, 0.35) forwards; }
    .saucer-svg { overflow: visible; display: block; }
    .tractor-cone { opacity: 0; transform-origin: 160px 86px; transition: opacity 0.28s ease; }
    .ufo.beaming .tractor-cone { opacity: 1; animation: beamPulse 0.45s ease-in-out infinite alternate; }
    .rim-lights .bulb { animation: rimChase 0.72s linear infinite; }
    .rim-lights .b2 { animation-delay: -0.10s; } .rim-lights .b3 { animation-delay: -0.20s; }
    .rim-lights .b4 { animation-delay: -0.30s; } .rim-lights .b5 { animation-delay: -0.40s; }
    .rim-lights .b6 { animation-delay: -0.50s; } .rim-lights .b7 { animation-delay: -0.60s; }
    @keyframes saucerHover { from { transform: translate(-50%, 0) rotate(-2.5deg); } to { transform: translate(-50%, -10px) rotate(2.5deg); } }
    @keyframes beamPulse { from { opacity: 0.65; } to { opacity: 1; } }
    @keyframes rimChase { 0%, 100% { filter: brightness(0.75); } 50% { filter: brightness(2.2); } }
    @keyframes saucerSpinAway {
      0% { transform: translate(-50%, 0) rotate(0deg) scale(1); opacity: 1; }
      28% { transform: translate(-42%, -18px) rotate(-18deg) scale(1.08); opacity: 1; }
      100% { transform: translate(calc(50vw + 420px), -140px) rotate(18deg) scale(0.45); opacity: 0; }
    }

    /* Banner */
    .action-banner {
      position: absolute; left: 50%; top: 14px;
      transform: translate(-50%, -20px) scale(0.94); opacity: 0;
      padding: 8px 20px; border-radius: 999px; border: 2px solid #00f0ff;
      background: rgba(9, 12, 24, 0.92); color: #ffffff;
      font-weight: 800; font-size: 0.95rem; letter-spacing: 0.08em; text-transform: uppercase;
      box-shadow: 0 0 24px rgba(0, 240, 255, 0.45), 0 0 12px rgba(255, 42, 133, 0.4);
      transition: opacity 0.2s ease, transform 0.22s ease; white-space: nowrap; z-index: 35;
    }
    .action-banner.show { opacity: 1; transform: translate(-50%, 0) scale(1); }
    .action-banner .tag { color: #ff2a85; margin-right: 8px; }

    /* Boss HUD nested inside Boss Walker so it tracks the boss */
    .boss-bar-hud {
      width: calc(260px * var(--avatar-scale) * 1.45);
      max-width: 92vw; display: none; flex-direction: column; align-items: center; gap: 3px;
      margin-bottom: 4px; z-index: 30; pointer-events: none;
      filter: drop-shadow(0 0 14px rgba(255, 42, 133, 0.7));
    }
    .boss-bar-hud.active { display: flex; }
    .boss-title {
      font-size: calc(1.05rem * var(--avatar-scale)); font-weight: 900;
      letter-spacing: 0.12em; text-transform: uppercase; color: #ffffff;
      text-shadow: 0 0 10px #ff2a85, 0 2px 4px #000; white-space: nowrap;
    }
    .boss-bar-wrap {
      width: 100%; height: 14px; border-radius: 999px;
      background: rgba(8, 10, 20, 0.94); border: 2px solid #ffffff; overflow: hidden;
    }
    .boss-bar-fill { height: 100%; width: 100%; background: linear-gradient(90deg, #ff2a85, #00f0ff); transition: width 0.22s ease; }
    .boss-hp-text {
      font-size: calc(0.86rem * var(--avatar-scale)); font-weight: 900; color: #00f0ff;
      letter-spacing: 0.05em; text-shadow: 0 2px 4px #000; white-space: nowrap;
    }

    .lane { position: absolute; left: 0; right: 0; bottom: 0; height: 240px; z-index: 10; overflow: visible; }
    .boss-walker { position: absolute; bottom: 8px; left: 60%; display: none; flex-direction: column; align-items: center; gap: 4px; z-index: 16; will-change: left; }
    .boss-walker.active { display: flex; }
    .boss-walker.dropping { animation: bossDropIn 0.65s cubic-bezier(0.22, 1.25, 0.36, 1) forwards; }
    .boss-walker.attacking .boss-sprite { animation: bossLunge 0.45s ease-out; }
    .boss-walker.hit .boss-sprite { animation: bossHitFlash 0.3s ease; }
    .boss-walker.flip .boss-sprite img { transform: scaleX(-1); }
    .boss-bubble { padding: 6px 14px; border-radius: 12px; background: rgba(24, 9, 26, 0.95); border: 2px solid #ff2a85; color: #fff; font-weight: 900; font-size: 0.92rem; white-space: nowrap; }
    .boss-sprite { width: calc(78px * var(--avatar-scale) * 3); height: calc(78px * var(--avatar-scale) * 3); display: flex; align-items: center; justify-content: center; }
    .boss-sprite img { width: 100%; height: 100%; object-fit: contain; display: block; }
    @keyframes bossDropIn { 0% { transform: translateY(-420px) scale(0.8); opacity: 0; } 75% { transform: translateY(10px) scale(1.06); opacity: 1; } 100% { transform: translateY(0) scale(1); opacity: 1; } }
    @keyframes bossLunge { 0%, 100% { transform: translateX(0) scale(1); } 50% { transform: translateX(-46px) scale(1.18); } }
    @keyframes bossHitFlash { 0% { filter: brightness(2.5); } 100% { filter: brightness(1); } }

    .boss-shockwave {
      position: absolute; bottom: 10px;
      width: calc(48px * var(--avatar-scale)); height: calc(140px * var(--avatar-scale));
      border-radius: 50%; border: 4px solid #ff2a85;
      box-shadow: 0 0 24px #ff2a85, inset 0 0 18px rgba(255, 42, 133, 0.65);
      transform: translateX(-50%) scale(0.3); opacity: 0.95; pointer-events: none; z-index: 25;
      animation: shockwaveExpand 0.45s cubic-bezier(0.2, 0.85, 0.3, 1) forwards;
    }
    @keyframes shockwaveExpand { to { transform: translateX(-50%) scale(2.6); opacity: 0; } }

    /* Avatars (Bubble -> Single Bold Nameplate -> Sprite) */
    .avatar { position: absolute; bottom: 10px; left: 24px; display: flex; flex-direction: column; align-items: center; gap: 4px; will-change: transform, left, bottom; }
    .bubble { order: 1; margin-bottom: 2px; max-width: 260px; padding: 5px 10px; border-radius: 10px; background: rgba(10, 13, 26, 0.92); border: 1px solid rgba(0, 240, 255, 0.75); color: #eef2ff; font-size: 0.75rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .nameplate { order: 2; padding: 3px 11px; border-radius: 999px; background: rgba(6, 8, 16, 0.94); border: 1.5px solid rgba(0, 240, 255, 0.9); color: #ffffff; font-size: calc(0.88rem * var(--avatar-scale)); font-weight: 900; letter-spacing: 0.04em; text-shadow: 0 0 8px rgba(0, 240, 255, 0.65), 0 2px 4px #000; white-space: nowrap; }
    .sprite { order: 3; position: relative; width: calc(78px * var(--avatar-scale)); height: calc(78px * var(--avatar-scale)); display: flex; align-items: center; justify-content: center; filter: drop-shadow(0 0 10px rgba(0, 240, 255, 0.45)); animation: walkBob 0.52s ease-in-out infinite alternate; }
    .sprite img { width: 100%; height: 100%; object-fit: contain; display: block; }
    .avatar.char-frank .sprite img, .avatar.char-doll .sprite img, .avatar.char-cat .sprite img { mix-blend-mode: screen; filter: contrast(1.08); }
    .avatar.flip .sprite img { transform: scaleX(-1); }

    .avatar.attacking-boss .sprite { animation: bossChargeDash 0.32s ease-in-out infinite alternate; filter: drop-shadow(0 0 14px rgba(255, 42, 133, 0.9)); }
    @keyframes bossChargeDash { from { transform: translateY(0) scale(1.12) rotate(-8deg); } to { transform: translateY(-8px) scale(1.2) rotate(8deg); } }
    .avatar.boss-knocked .sprite { transform: translateY(14px) rotate(-78deg); filter: drop-shadow(0 0 14px rgba(255, 42, 133, 0.9)); animation: none; }

    /* Cartoon Fight Cloud */
    .fight-cloud { position: absolute; bottom: calc(18px * var(--avatar-scale)); width: calc(210px * var(--avatar-scale)); height: calc(120px * var(--avatar-scale)); transform: translateX(-50%) scale(0.2); opacity: 0; z-index: 26; pointer-events: none; transition: opacity 0.18s ease, transform 0.25s cubic-bezier(0.22, 1.4, 0.36, 1); }
    .fight-cloud.active { opacity: 1; transform: translateX(-50%) scale(1); }
    .puff { position: absolute; border-radius: 50%; background: radial-gradient(circle at 35% 30%, #fff, #cfd7f5 62%, #7d88b5 100%); border: 3px solid #121528; animation: cloudChurn 0.26s ease-in-out infinite alternate; }
    .puff.p1 { width: 48%; height: 62%; left: 4%; bottom: 8%; } .puff.p2 { width: 54%; height: 76%; left: 24%; bottom: 18%; animation-delay: -0.09s; }
    .puff.p3 { width: 48%; height: 64%; left: 48%; bottom: 10%; animation-delay: -0.18s; } .puff.p4 { width: 38%; height: 52%; left: 14%; bottom: 2%; animation-delay: -0.14s; }
    .puff.p5 { width: 40%; height: 54%; left: 44%; bottom: 2%; animation-delay: -0.05s; }
    .fight-stars { position: absolute; inset: -26% -8% 18% -8%; animation: starOrbit 1.1s linear infinite; }
    .fight-star { position: absolute; font-size: calc(24px * var(--avatar-scale)); text-shadow: 0 0 10px #ffb800, 0 0 18px #ff2a85; }
    .fight-star.s1 { top: 4%; left: 18%; } .fight-star.s2 { top: 0%; right: 20%; } .fight-star.s3 { bottom: 16%; left: 4%; } .fight-star.s4 { bottom: 14%; right: 6%; }
    .fight-callout { position: absolute; top: -18px; left: 50%; transform: translateX(-50%) rotate(-6deg); padding: 2px 10px; border-radius: 8px; background: #ff2a85; border: 2px solid #fff; color: #fff; font-weight: 900; font-size: 0.78rem; white-space: nowrap; animation: calloutPop 0.35s ease-in-out infinite alternate; }
    .avatar.in-fight .sprite { opacity: 0.32; animation: fightScuffle 0.14s ease-in-out infinite alternate; }
    @keyframes cloudChurn { from { transform: scale(0.94) translateY(2px); } to { transform: scale(1.09) translateY(-4px); } }
    @keyframes starOrbit { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
    @keyframes calloutPop { from { transform: translateX(-50%) rotate(-7deg) scale(0.96); } to { transform: translateX(-50%) translateY(-6px) rotate(6deg) scale(1.12); } }
    @keyframes fightScuffle { from { transform: translateX(-10px) rotate(-10deg); } to { transform: translateX(10px) rotate(10deg); } }

    /* Slow Poop (10s) */
    .avatar.poop-struggle .sprite { animation: poopStruggle 0.28s ease-in-out infinite alternate; }
    .avatar.poop-squat .sprite { animation: poopSquat 0.45s ease-in-out infinite alternate; }
    .avatar.poop-cover .sprite { animation: poopCoverSweep 0.42s ease-in-out infinite alternate; }
    @keyframes poopStruggle { 0% { transform: translateX(-4px) rotate(-7deg); } 50% { transform: translateY(-4px) scaleX(0.95); } 100% { transform: translateX(4px) rotate(7deg); } }
    @keyframes poopSquat { from { transform: translateY(18px) scaleY(0.64) scaleX(1.22); } to { transform: translateY(22px) scaleY(0.58) scaleX(1.26); } }
    @keyframes poopCoverSweep { from { transform: translateX(-16px) translateY(6px) rotate(-14deg); } to { transform: translateX(16px) translateY(6px) rotate(14deg); } }
    .poop-scene { position: absolute; bottom: 8px; width: calc(68px * var(--avatar-scale)); height: calc(74px * var(--avatar-scale)); transform: translateX(-50%); pointer-events: none; z-index: 9; }
    .poop-icon { position: absolute; bottom: 2px; left: 50%; font-size: calc(30px * var(--avatar-scale)); transform: translateX(-50%) scale(0.2); opacity: 0; transition: transform 0.35s cubic-bezier(0.22, 1.35, 0.36, 1), opacity 0.25s ease; }
    .poop-scene.dropped .poop-icon { opacity: 1; transform: translateX(-50%) scale(1); }
    .poop-scene.covered .poop-icon { transform: translateX(-50%) translateY(8px) scale(0.75); opacity: 0.32; }
    .dirt-mound { position: absolute; bottom: 0; left: 50%; width: calc(62px * var(--avatar-scale)); height: calc(24px * var(--avatar-scale)); border-radius: 50% 50% 10px 10px / 100% 100% 8px 8px; background: radial-gradient(circle at 40% 30%, #8c6d4f, #5b432c 70%, #3a2a1c 100%); border: 2px solid #2b1e14; transform: translateX(-50%) scaleY(0); transform-origin: bottom center; opacity: 0; transition: transform 0.75s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.4s ease; }
    .poop-scene.covered .dirt-mound { opacity: 1; transform: translateX(-50%) scaleY(1); }
    .steam-wrap { position: absolute; bottom: calc(22px * var(--avatar-scale)); left: 50%; width: calc(46px * var(--avatar-scale)); height: calc(52px * var(--avatar-scale)); transform: translateX(-50%); opacity: 0; transition: opacity 0.5s ease; }
    .poop-scene.steaming .steam-wrap { opacity: 1; }
    .steam-wisp { position: absolute; bottom: 0; width: 6px; height: 22px; border-radius: 999px; background: rgba(235, 245, 255, 0.72); filter: blur(2px); animation: steamRise 1.6s ease-in-out infinite; }
    .steam-wisp.w1 { left: 18%; } .steam-wisp.w2 { left: 46%; animation-delay: -0.55s; height: 28px; } .steam-wisp.w3 { left: 74%; animation-delay: -1.1s; }
    @keyframes steamRise { 0% { transform: translateY(0) scaleX(0.9); opacity: 0; } 25% { opacity: 0.85; } 65% { transform: translateY(-22px) translateX(4px) scaleX(1.3); opacity: 0.6; } 100% { transform: translateY(-40px) translateX(-4px) scaleX(1.6); opacity: 0; } }

    /* Carpet Scoot (10s) */
    .avatar.scoot-sit .sprite { transform: translateY(16px) scaleY(0.72) scaleX(1.18) rotate(-14deg); animation: none; }
    .avatar.scoot-drag .sprite { animation: buttDragPull 0.62s ease-in-out infinite; }
    @keyframes buttDragPull { 0%, 100% { transform: translateY(16px) scaleY(0.72) scaleX(1.18) rotate(-14deg); } 35% { transform: translateY(14px) scaleY(0.68) scaleX(1.24) rotate(-6deg); } 65% { transform: translateY(18px) scaleY(0.66) scaleX(1.20) rotate(-18deg); } }
    .scoot-trail { position: absolute; bottom: 9px; height: calc(10px * var(--avatar-scale)); border-radius: 999px; background: linear-gradient(90deg, rgba(110, 82, 54, 0), rgba(110, 82, 54, 0.72) 25%, rgba(92, 66, 42, 0.85)); filter: blur(1px); pointer-events: none; z-index: 8; transition: opacity 0.8s ease; }

    /* Props & Action States */
    .dizzy-stars { position: absolute; top: -22px; left: 50%; transform: translateX(-50%); font-size: calc(18px * var(--avatar-scale)); white-space: nowrap; animation: dizzySpin 0.75s linear infinite; z-index: 25; pointer-events: none; }
    @keyframes dizzySpin { 0%, 100% { transform: translateX(-50%) scaleX(1); } 50% { transform: translateX(-50%) translateY(-6px) scaleX(-1); } }
    .banana-peel { position: absolute; bottom: 10px; font-size: calc(30px * var(--avatar-scale)); transform: translateX(-50%); z-index: 9; pointer-events: none; }
    .avatar.slip-fall .sprite { transform: translateY(18px) rotate(-92deg); transition: transform 0.35s cubic-bezier(0.22, 1.4, 0.36, 1); animation: none; }

    .giant-hammer { position: absolute; font-size: calc(68px * var(--avatar-scale)); transform-origin: bottom right; transform: translateX(-10%) rotate(-75deg); transition: transform 0.16s cubic-bezier(0.55, 0, 1, 0.45); z-index: 30; pointer-events: none; }
    .giant-hammer.swing { transform: translateX(-35%) rotate(18deg); }
    .avatar.pancaked .sprite { transform: translateY(22px) scaleY(0.28) scaleX(1.55); animation: none; transition: transform 0.14s ease; }

    .anvil-shadow { position: absolute; bottom: 6px; height: calc(14px * var(--avatar-scale)); width: calc(20px * var(--avatar-scale)); border-radius: 50%; background: radial-gradient(ellipse, rgba(0, 0, 0, 0.85), transparent 75%); transform: translateX(-50%); z-index: 8; transition: width 1.05s ease-in, opacity 0.35s ease; }
    .anvil-svg-wrap { position: absolute; bottom: 540px; width: calc(112px * var(--avatar-scale)); height: calc(74px * var(--avatar-scale)); transform: translateX(-50%); z-index: 32; pointer-events: none; filter: drop-shadow(0 10px 18px rgba(0, 0, 0, 0.85)); transition: bottom 0.22s cubic-bezier(0.65, 0, 1, 0.55); }
    .anvil-svg-wrap.landed { bottom: calc(54px * var(--avatar-scale)); }
    .anvil-svg-wrap svg { width: 100%; height: 100%; display: block; }

    .teleport-beam { position: absolute; bottom: 0; width: calc(92px * var(--avatar-scale)); height: 100%; transform: translateX(-50%); opacity: 0.85; z-index: 27; pointer-events: none; clip-path: polygon(28% 0%, 72% 0%, 100% 100%, 0% 100%); }
    .teleport-beam.pink { background: linear-gradient(180deg, rgba(255,42,133,0.1), rgba(255,42,133,0.65)); }
    .teleport-beam.cyan { background: linear-gradient(180deg, rgba(0,240,255,0.1), rgba(0,240,255,0.65)); }

    .faint-spot { position: absolute; bottom: 0; width: calc(130px * var(--avatar-scale)); height: 78%; transform: translateX(-50%); z-index: 6; pointer-events: none; background: radial-gradient(ellipse at 50% 92%, rgba(255,255,255,0.34), rgba(0,240,255,0.12) 45%, transparent 72%); clip-path: polygon(36% 0%, 64% 0%, 100% 100%, 0% 100%); }
    .avatar.fainted .sprite { transform: translateY(22px) rotate(-88deg); opacity: 0.82; animation: none; transition: transform 0.55s ease; }

    .flying-pie { position: absolute; bottom: calc(46px * var(--avatar-scale)); font-size: calc(42px * var(--avatar-scale)); z-index: 34; pointer-events: none; }
    .coffee-mug { position: absolute; top: 8px; right: -22px; font-size: calc(28px * var(--avatar-scale)); z-index: 22; pointer-events: none; }
    .avatar.zoomies .sprite { animation: zoomieSpin 0.18s linear infinite; }
    @keyframes zoomieSpin { 0%, 100% { transform: scale(1.16) rotate(-14deg); } 50% { transform: scale(1.24) rotate(14deg); } }

    /* Fishing (20s) */
    .fish-rod { position: absolute; top: -18px; right: -26px; font-size: calc(34px * var(--avatar-scale)); transform-origin: bottom left; transform: rotate(22deg); transition: transform 0.35s ease; z-index: 20; }
    .avatar.fishing-cast .fish-rod { transform: rotate(-42deg); }
    .avatar.fishing-reel .fish-rod { animation: rodReel 0.25s ease-in-out infinite alternate; }
    @keyframes rodReel { from { transform: rotate(-10deg); } to { transform: rotate(-56deg); } }
    .fish-puddle { position: absolute; bottom: 6px; width: calc(108px * var(--avatar-scale)); height: calc(24px * var(--avatar-scale)); border-radius: 50%; background: radial-gradient(ellipse, #00f0ff, #0c4a6e 72%, rgba(0,240,255,0.2)); border: 2px solid rgba(255,255,255,0.55); transform: translateX(-50%); z-index: 7; }
    .fish-bobber { position: absolute; bottom: 18px; width: 120px; height: 34px; display: flex; align-items: center; gap: 6px; z-index: 14; font-size: 22px; pointer-events: none; }
    .fish-line { height: 2px; flex: 1; background: linear-gradient(90deg, rgba(0,240,255,0.9), rgba(255,255,255,0.65)); }
    .catch-card { position: absolute; bottom: calc(124px * var(--avatar-scale)); left: 50%; transform: translateX(-50%) scale(0.85); padding: 8px 14px; border-radius: 14px; background: rgba(10,14,28,0.95); border: 2px solid #00ff9d; color: #fff; font-weight: 800; font-size: 0.85rem; white-space: nowrap; z-index: 32; animation: catchPop 0.45s ease forwards; }
    @keyframes catchPop { 0% { transform: translateX(-50%) translateY(18px) scale(0.7); opacity: 0; } 100% { transform: translateX(-50%) translateY(0) scale(1); opacity: 1; } }

    /* Group states */
    .avatar.grp-ufo-abduct .sprite { animation: ufoPullUp 2.6s ease-in-out 1 forwards; }
    @keyframes ufoPullUp { 0% { transform: translateY(0) scale(1); opacity: 1; } 38% { transform: translateY(-290px) scale(0.55) rotate(24deg); opacity: 0.9; } 52% { transform: translateY(-330px) scale(0.15) rotate(45deg); opacity: 0; } 68% { transform: translateY(-290px) scale(0.6) rotate(12deg); opacity: 0.9; } 100% { transform: translateY(0) scale(1); opacity: 1; } }
    .avatar.grp-wave .sprite { animation: waveSpin 0.7s ease-in-out 3; }
    .avatar.grp-brawl .sprite { animation: brawlClobber 0.25s ease-in-out 8; }
    .avatar.grp-dance .sprite { animation: danceHop 0.32s ease-in-out 6; }
    .avatar.grp-jump .sprite { animation: jumpHigh 0.55s ease-out 3; }
    .avatar.grp-freeze .sprite { animation: none; transform: scale(1.06); }
    @keyframes walkBob { from { transform: translateY(0) rotate(-3deg); } to { transform: translateY(-7px) rotate(3deg); } }
    @keyframes waveSpin { 0%, 100% { transform: rotate(0) scale(1); } 50% { transform: rotate(22deg) scale(1.16); } }
    @keyframes brawlClobber { 0%, 100% { transform: translateX(-18px) rotate(-14deg) scale(1.15); } 50% { transform: translateX(18px) rotate(14deg) scale(1.2); } }
    @keyframes danceHop { 0%, 100% { transform: translateY(0) scaleX(1.06); } 50% { transform: translateY(-18px) scaleX(0.94); } }
    @keyframes jumpHigh { 0% { transform: translateY(0); } 45% { transform: translateY(-48px); } 100% { transform: translateY(0); } }
  </style>
</head>
<body>
  <div class="stage" id="stage">
    <div class="screen-pie-splat" id="screenPieSplat" aria-hidden="true">
      <svg viewBox="0 0 500 420" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <radialGradient id="creamGrad" cx="42%" cy="35%" r="62%">
            <stop offset="0%" stop-color="#ffffff" /><stop offset="68%" stop-color="#fff8e8" /><stop offset="100%" stop-color="#e8dcc0" />
          </radialGradient>
        </defs>
        <path d="M105,155 C60,125 65,65 135,90 C155,35 235,35 250,92 C290,32 370,58 360,118 C430,108 455,172 395,210 C445,255 395,310 340,282 C338,340 315,395 305,312 C288,370 250,415 245,305 C225,352 195,392 188,296 C155,335 100,312 128,254 C62,248 52,182 105,155 Z" fill="url(#creamGrad)" stroke="#d9ccb0" stroke-width="5" />
        <circle cx="248" cy="168" r="22" fill="#e11d48" />
      </svg>
    </div>

    <div class="spotlight-beam" id="spotlightBeam"></div>

    <div class="ufo" id="ufo" aria-hidden="true">
      <svg class="saucer-svg" viewBox="0 0 320 140" width="300" height="132">
        <defs>
          <radialGradient id="craftDome" cx="35%" cy="25%" r="70%">
            <stop offset="0%" stop-color="#ffffff" stop-opacity="0.95" /><stop offset="35%" stop-color="#7dd3fc" stop-opacity="0.45" />
            <stop offset="78%" stop-color="#0f172a" stop-opacity="0.82" /><stop offset="100%" stop-color="#020617" stop-opacity="0.95" />
          </radialGradient>
          <linearGradient id="armorHull" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#cbd5e1" /><stop offset="22%" stop-color="#64748b" /><stop offset="55%" stop-color="#1e293b" />
            <stop offset="85%" stop-color="#0f172a" /><stop offset="100%" stop-color="#38bdf8" />
          </linearGradient>
          <linearGradient id="beamGrad" x1="50%" y1="0%" x2="50%" y2="100%">
            <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.52" /><stop offset="55%" stop-color="#22d3ee" stop-opacity="0.16" /><stop offset="100%" stop-color="#38bdf8" stop-opacity="0" />
          </linearGradient>
        </defs>
        <polygon class="tractor-cone" points="116,86 204,86 286,580 34,580" fill="url(#beamGrad)" />
        <ellipse cx="160" cy="88" rx="46" ry="8" fill="#020617" stroke="#38bdf8" stroke-width="1.5" />
        <path d="M104,66 C112,18 208,18 216,66 Z" fill="url(#craftDome)" stroke="#94a3b8" stroke-width="2.5" />
        <path d="M16,72 Q160,42 304,72 Q294,98 160,100 Q26,98 16,72 Z" fill="url(#armorHull)" stroke="#e2e8f0" stroke-width="2" />
        <path d="M52,67 Q160,53 268,67" fill="none" stroke="#0f172a" stroke-width="2.5" />
        <line x1="92" y1="61" x2="84" y2="92" stroke="#0f172a" stroke-width="2" />
        <line x1="160" y1="56" x2="160" y2="99" stroke="#0f172a" stroke-width="2" />
        <line x1="228" y1="61" x2="236" y2="92" stroke="#0f172a" stroke-width="2" />
        <g class="rim-lights">
          <circle class="bulb b1" cx="44" cy="76" r="4" fill="#38bdf8" /><circle class="bulb b2" cx="84" cy="84" r="4" fill="#f8fafc" />
          <circle class="bulb b3" cx="124" cy="89" r="4" fill="#38bdf8" /><circle class="bulb b4" cx="160" cy="91" r="4.5" fill="#fbbf24" />
          <circle class="bulb b5" cx="196" cy="89" r="4" fill="#38bdf8" /><circle class="bulb b6" cx="236" cy="84" r="4" fill="#f8fafc" />
          <circle class="bulb b7" cx="276" cy="76" r="4" fill="#38bdf8" />
        </g>
      </svg>
    </div>

    <div class="action-banner" id="actionBanner"><span class="tag">ACTION</span><span id="actionLabel">READY</span></div>

    <div class="lane" id="lane">
      <div class="fight-cloud" id="fightCloud">
        <div class="puff p1"></div><div class="puff p2"></div><div class="puff p3"></div><div class="puff p4"></div><div class="puff p5"></div>
        <div class="fight-stars"><span class="fight-star s1">★</span><span class="fight-star s2">✦</span><span class="fight-star s3">★</span><span class="fight-star s4">💥</span></div>
        <div class="fight-callout" id="fightCallout">POW!</div>
      </div>
      <div class="boss-walker" id="bossWalker">
        <div class="boss-bar-hud" id="bossBarHud">
          <div class="boss-title">BOSS: RAT KING (3×)</div>
          <div class="boss-bar-wrap"><div class="boss-bar-fill" id="bossBarFill"></div></div>
          <div class="boss-hp-text" id="bossHpText">500 / 500 HP · TYPE !attack</div>
        </div>
        <div class="boss-bubble" id="bossBubble">We are Cooking</div>
        <div class="boss-sprite" id="bossSprite"></div>
      </div>
    </div>
  </div>

  <script>
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = proto + '//' + location.host;
    const stage = document.getElementById('stage');
    const lane = document.getElementById('lane');
    const banner = document.getElementById('actionBanner');
    const actionLabel = document.getElementById('actionLabel');
    const spotlightBeam = document.getElementById('spotlightBeam');
    const ufoEl = document.getElementById('ufo');
    const screenPieSplat = document.getElementById('screenPieSplat');
    const fightCloud = document.getElementById('fightCloud');
    const fightCallout = document.getElementById('fightCallout');

    const bossBarHud = document.getElementById('bossBarHud');
    const bossBarFill = document.getElementById('bossBarFill');
    const bossHpText = document.getElementById('bossHpText');
    const bossWalker = document.getElementById('bossWalker');
    const bossBubble = document.getElementById('bossBubble');
    const bossSprite = document.getElementById('bossSprite');

    const CHARACTER_IMAGES = { cat: '/cat.jpg', plug: '/plug.png', bat: '/bat.png', frank: '/frank.jpg', doll: '/doll.jpg', reaper: '/reaper.png' };
    bossSprite.innerHTML = '<img src="/ratking.png" alt="Rat King" />';

    const FISH_POOL = [
      { emoji: '🐟', name: 'Neon Carp', rarity: 'Common' }, { emoji: '🐠', name: 'Glitter Trout', rarity: 'Common' },
      { emoji: '🐡', name: 'Swamp Puffer', rarity: 'Uncommon' }, { emoji: '🦈', name: 'Pocket Shark', rarity: 'Rare' },
      { emoji: '🦑', name: 'Cyber Squid', rarity: 'Rare' }, { emoji: '🐙', name: 'Disco Octopus', rarity: 'Epic' },
      { emoji: '🦀', name: 'Radio Crab', rarity: 'Uncommon' }, { emoji: '🥾', name: 'Boot of Shame', rarity: 'Trash' },
      { emoji: '🦆', name: 'Rubber Duckfish', rarity: 'Mythic' }, { emoji: '👑', name: 'Rat King Sardine', rarity: 'Legendary' }
    ];
    const CALLOUTS = ['POW!', 'BAM!', 'WHAM!', 'BONK!', 'KAPOW!'];
    const CHARACTER_LIST = ['cat', 'plug', 'bat', 'frank', 'doll', 'reaper'];
    const CHAR_CLASSES = ['char-cat', 'char-plug', 'char-bat', 'char-frank', 'char-doll', 'char-reaper'];
    const GROUP_ANIM_CLASSES = ['grp-ufo-abduct', 'grp-wave', 'grp-brawl', 'grp-dance', 'grp-jump', 'grp-freeze'];
    const GROUP_ACTIONS = new Set(['group_ufo', 'group_spotlight', 'group_brawl', 'group_mass_dance', 'group_conga', 'group_freeze']);

    let overlayConfig = { avatarScale: 1.0, avatarSpeed: 1.0, idleTimeoutMs: 20 * 60 * 1000, showTestAvatars: false };
    const avatarsByUser = new Map();
    let lastActiveUserKey = null, bannerTimer = null, bossBubbleTimer = null, fightTimer = null, calloutTimer = null;
    let freezeUntil = 0, spotlightTarget = null, spotlightUntil = 0, ufoBusy = false;
    let bossActive = false, bossIsDemo = false, bossHp = 500, bossHitCount = 0;
    const BOSS_MAX_HP = 500, BOSS_SPEED = 64, BOSS_COUNTER_EVERY = 3;
    let bossX = 900, bossDir = -1;

    function getStageBounds() {
      const stageWidth = Math.max(320, window.innerWidth || 1920);
      const spriteW = 78 * overlayConfig.avatarScale;
      const minX = 24;
      const maxX = Math.max(minX + 40, stageWidth - spriteW - 24);
      return { stageWidth, spriteW, minX, maxX };
    }

    function clampAllToBounds() {
      const { stageWidth, minX, maxX } = getStageBounds();
      for (const entry of avatarsByUser.values()) {
        entry.x = Math.max(minX, Math.min(maxX, entry.x));
        if (typeof entry.frozenX === 'number') {
          entry.frozenX = Math.max(minX, Math.min(maxX, entry.frozenX));
        }
        entry.el.style.left = entry.x + 'px';
      }
      if (bossActive) {
        const bossW = 78 * overlayConfig.avatarScale * 3;
        bossX = Math.max(40, Math.min(stageWidth - bossW - 40, bossX));
        bossWalker.style.left = bossX + 'px';
      }
    }
    window.addEventListener('resize', clampAllToBounds);

    function spawnDemoCast() {
      spawnOrUpdateAvatar('Cat', 'Meow!', 'cat', true);
      spawnOrUpdateAvatar('Plug', 'Powered up!', 'plug', true);
      spawnOrUpdateAvatar('Bat', 'Flapping in!', 'bat', true);
      spawnOrUpdateAvatar('Frank', 'Alive!', 'frank', true);
      spawnOrUpdateAvatar('Doll', 'Pinned!', 'doll', true);
      spawnOrUpdateAvatar('Reaper', 'Ready.', 'reaper', true);
      if (!bossActive) dropRatKingBoss(true);
    }

    function clearDemoAvatars() {
      for (const [key, entry] of avatarsByUser.entries()) {
        if (entry.isDemo) {
          clearEntryAction(entry);
          entry.el.remove();
          avatarsByUser.delete(key);
          if (lastActiveUserKey === key) lastActiveUserKey = null;
        }
      }
      if (bossIsDemo && bossActive) endRatKingBoss('DEMO CLEARED');
    }

    function applyOverlaySettings(next, clearTest) {
      if (next && typeof next === 'object') {
        if (typeof next.avatarScale === 'number' && !Number.isNaN(next.avatarScale)) {
          overlayConfig.avatarScale = Math.max(0.6, Math.min(2.2, next.avatarScale));
          document.documentElement.style.setProperty('--avatar-scale', String(overlayConfig.avatarScale));
        }
        if (typeof next.avatarSpeed === 'number' && !Number.isNaN(next.avatarSpeed)) {
          overlayConfig.avatarSpeed = Math.max(0.25, Math.min(3.0, next.avatarSpeed));
        }
        if (typeof next.idleTimeoutMs === 'number' && !Number.isNaN(next.idleTimeoutMs)) {
          overlayConfig.idleTimeoutMs = Math.max(0, next.idleTimeoutMs);
        }
        if (typeof next.showTestAvatars === 'boolean') {
          overlayConfig.showTestAvatars = next.showTestAvatars;
          if (overlayConfig.showTestAvatars) spawnDemoCast();
          else clearDemoAvatars();
        }
      }
      if (clearTest) clearDemoAvatars();
      clampAllToBounds();
    }

    function showActionBanner(action, source) {
      actionLabel.textContent = source ? (action + ' · ' + source) : action;
      banner.classList.add('show');
      if (bannerTimer) clearTimeout(bannerTimer);
      bannerTimer = setTimeout(() => banner.classList.remove('show'), 4200);
    }
    function sayBossCatchphrase(line) {
      bossBubble.textContent = line || 'We are Cooking'; bossBubble.style.display = 'block';
      if (bossBubbleTimer) clearTimeout(bossBubbleTimer);
      bossBubbleTimer = setTimeout(() => { bossBubble.textContent = 'We are Cooking'; }, 4200);
    }
    function updateBossHud() {
      bossBarFill.style.width = Math.max(0, Math.min(100, (bossHp / BOSS_MAX_HP) * 100)) + '%';
      bossHpText.textContent = bossHp + ' / ' + BOSS_MAX_HP + ' HP · TYPE !attack';
    }
    function dropRatKingBoss(isDemoFlag) {
      bossActive = true; bossIsDemo = Boolean(isDemoFlag); bossHp = BOSS_MAX_HP; bossHitCount = 0;
      const width = window.innerWidth || 1920, bossW = 78 * overlayConfig.avatarScale * 3;
      bossX = Math.max(40, Math.min(width - bossW - 40, width * 0.62)); bossDir = -1;
      updateBossHud(); bossBarHud.classList.add('active'); bossWalker.classList.add('active'); bossWalker.classList.remove('dropping');
      void bossWalker.offsetWidth; bossWalker.classList.add('dropping');
      sayBossCatchphrase('We are Cooking'); showActionBanner('RAT KING (3×) DROPPED', 'boss');
    }
    function endRatKingBoss(msg) {
      bossActive = false; bossIsDemo = false; bossHitCount = 0;
      bossBarHud.classList.remove('active'); bossWalker.classList.remove('active', 'dropping', 'attacking', 'hit');
      showActionBanner(msg || 'BOSS ENDED', 'boss');
    }

    function pickCharacter(username) {
      let hash = 0, s = String(username || 'viewer');
      for (let i = 0; i < s.length; i++) hash = (hash * 31 + s.charCodeAt(i)) >>> 0;
      return CHARACTER_LIST[hash % CHARACTER_LIST.length];
    }
    function renderSprite(charKey) { return '<img src="' + (CHARACTER_IMAGES[charKey] || CHARACTER_IMAGES.cat) + '" alt="' + charKey + '" />'; }
    function getAvatarName(entry) { return entry.name || entry.key; }

    function clearEntryAction(entry) {
      if (typeof entry.actionTimer === 'function') entry.actionTimer();
      else if (entry.actionTimer) clearTimeout(entry.actionTimer);
      entry.actionTimer = null; entry.lockUntil = 0; entry.frozenX = null; entry.zoomiesUntil = 0;
      entry.el.style.transition = '';
      entry.el.classList.remove(
        ...GROUP_ANIM_CLASSES, 'in-fight', 'attacking-boss', 'boss-knocked',
        'poop-struggle', 'poop-squat', 'poop-cover', 'scoot-sit', 'scoot-drag',
        'slip-fall', 'pancaked', 'fainted', 'zoomies', 'fishing-cast', 'fishing-reel'
      );
    }

    function lockAvatarAtX(entry, durationMs) {
      const { stageWidth, spriteW, minX, maxX } = getStageBounds();
      const parkedX = Math.max(minX, Math.min(maxX, entry.x));
      entry.x = parkedX; entry.frozenX = parkedX; entry.lockUntil = performance.now() + durationMs;
      entry.el.style.transition = 'none'; entry.el.style.left = parkedX + 'px';
      return { parkedX, spriteW, width: stageWidth };
    }

    function spawnOrUpdateAvatar(username, text, forcedChar, isDemoFlag) {
      const rawName = String(username || 'viewer').trim() || 'viewer', key = rawName.toLowerCase();
      let entry = avatarsByUser.get(key);
      const charKey = (forcedChar && CHARACTER_IMAGES[forcedChar]) ? forcedChar : (entry ? entry.charKey : pickCharacter(rawName));
      if (!entry) {
        const el = document.createElement('div'); el.className = 'avatar char-' + charKey;
        const bubble = document.createElement('div'); bubble.className = 'bubble'; bubble.style.display = 'none';
        const nameplate = document.createElement('div'); nameplate.className = 'nameplate';
        nameplate.textContent = rawName;
        const sprite = document.createElement('div'); sprite.className = 'sprite'; sprite.innerHTML = renderSprite(charKey);
        el.appendChild(bubble); el.appendChild(nameplate); el.appendChild(sprite); lane.appendChild(el);
        const direction = Math.random() < 0.5 ? 1 : -1;
        if (direction === -1) el.classList.add('flip');
        const { minX, maxX } = getStageBounds();
        const speed = 42 + Math.random() * 26;
        const startX = minX + Math.random() * (maxX - minX);
        el.style.left = startX + 'px';
        entry = {
          key, name: rawName, el, bubble, nameplate, sprite, charKey, isDemo: Boolean(isDemoFlag),
          x: startX, y: 10, direction, speed,
          lockUntil: 0, frozenX: null, zoomiesUntil: 0, zoomieTargetX: startX, zoomieNextSwitch: 0,
          bubbleTimer: null, actionTimer: null, lastActive: Date.now()
        };
        avatarsByUser.set(key, entry);
      } else {
        entry.name = rawName; entry.nameplate.textContent = rawName;
        if (!isDemoFlag) entry.isDemo = false;
        if (forcedChar && CHARACTER_IMAGES[forcedChar]) {
          entry.charKey = forcedChar; entry.el.classList.remove(...CHAR_CLASSES); entry.el.classList.add('char-' + forcedChar);
          entry.sprite.innerHTML = renderSprite(forcedChar);
        }
      }
      entry.lastActive = Date.now(); lastActiveUserKey = key;
      if (text) {
        entry.bubble.textContent = text; entry.bubble.style.display = 'block';
        if (entry.bubbleTimer) clearTimeout(entry.bubbleTimer);
        entry.bubbleTimer = setTimeout(() => { entry.bubble.style.display = 'none'; }, 5500);
      }
      return entry;
    }

    function pickRandomAvatar() { const e = Array.from(avatarsByUser.values()); return e.length ? e[Math.floor(Math.random() * e.length)] : spawnOrUpdateAvatar('voodoogirl', 'Picked!', 'cat'); }
    function resolveSingleTarget(source, targetUser) {
      if (targetUser) return spawnOrUpdateAvatar(targetUser, null, null);
      if (source && String(source).startsWith('chat:')) return spawnOrUpdateAvatar(String(source).slice(5), null, null);
      if (lastActiveUserKey && avatarsByUser.has(lastActiveUserKey)) return avatarsByUser.get(lastActiveUserKey);
      return avatarsByUser.size ? avatarsByUser.values().next().value : spawnOrUpdateAvatar('voodoogirl', null, 'cat');
    }
    function pickPair(source, targetUser) {
      const list = Array.from(avatarsByUser.values()), first = resolveSingleTarget(source, targetUser);
      let second = list.find((e) => e.key !== first.key) || spawnOrUpdateAvatar('Rival', 'Ready!', first.charKey === 'cat' ? 'plug' : 'cat');
      return [first, second];
    }

    function triggerBossCounterAttack(fallbackTarget) {
      if (!bossActive) return;
      const { spriteW, minX, maxX } = getStageBounds(), bossW = spriteW * 3;
      const bossCenter = bossX + bossW * 0.5;
      let victim = fallbackTarget || null, bestDist = Infinity;
      for (const e of avatarsByUser.values()) {
        const dist = Math.abs((e.x + spriteW * 0.5) - bossCenter);
        if (dist < bestDist) { bestDist = dist; victim = e; }
      }
      if (!victim) return;
      clearEntryAction(victim);
      const victimName = getAvatarName(victim), startX = victim.x;
      const pushDir = (startX + spriteW * 0.5) < bossCenter ? -1 : 1;
      const knockX = Math.max(minX, Math.min(maxX, startX + pushDir * (220 * overlayConfig.avatarScale)));
      victim.frozenX = startX; victim.lockUntil = performance.now() + 3200;
      sayBossCatchphrase('MY TURN!! 🐀💥');
      bossWalker.classList.remove('attacking', 'hit'); void bossWalker.offsetWidth; bossWalker.classList.add('attacking');
      showActionBanner('RAT KING COUNTER: ' + victimName.toUpperCase(), 'boss');

      const wave = document.createElement('div'); wave.className = 'boss-shockwave'; wave.style.left = (bossCenter + pushDir * (bossW * 0.35)) + 'px'; lane.appendChild(wave);
      const stars = document.createElement('div'); stars.className = 'dizzy-stars'; stars.textContent = '💫 ⭐ 💫';
      victim.el.classList.add('boss-knocked'); victim.el.classList.toggle('flip', pushDir === 1);
      victim.bubble.textContent = 'WHOA—!!'; victim.bubble.style.display = 'block';
      victim.x = knockX; victim.frozenX = knockX;
      victim.el.style.transition = 'left 0.38s cubic-bezier(0.15, 0.85, 0.3, 1)'; victim.el.style.left = knockX + 'px';
      stage.classList.remove('shake'); void stage.offsetWidth; stage.classList.add('shake');

      const timers = [
        setTimeout(() => wave.remove(), 500),
        setTimeout(() => { victim.sprite.appendChild(stars); victim.bubble.textContent = '*stunned*'; }, 380),
        setTimeout(() => { victim.el.classList.remove('boss-knocked'); stars.remove(); victim.bubble.style.display = 'none'; victim.frozenX = null; victim.lockUntil = 0; victim.el.style.transition = ''; }, 3000)
      ];
      victim.actionTimer = () => { timers.forEach(clearTimeout); wave.remove(); stars.remove(); victim.el.classList.remove('boss-knocked'); };
    }

    function triggerBossAttack(source, targetUser) {
      if (!bossActive) dropRatKingBoss(false);
      const attacker = resolveSingleTarget(source, targetUser), attackerName = getAvatarName(attacker);
      clearEntryAction(attacker);
      const { spriteW, minX, maxX } = getStageBounds(), bossW = spriteW * 3;
      const returnX = Math.max(minX, Math.min(maxX, attacker.x));
      const bossCenter = bossX + bossW * 0.5;
      const hitX = bossCenter < (returnX + spriteW * 0.5)
        ? Math.max(minX, Math.min(maxX, bossX + bossW - 24))
        : Math.max(minX, Math.min(maxX, bossX - spriteW + 24));

      attacker.lockUntil = performance.now() + 2200; attacker.frozenX = hitX;
      attacker.el.classList.add('attacking-boss'); attacker.el.classList.toggle('flip', hitX < returnX);
      attacker.bubble.textContent = 'FOR THE PARTY!! ⚔️'; attacker.bubble.style.display = 'block';
      attacker.el.style.transition = 'left 0.34s cubic-bezier(0.2, 0.9, 0.3, 1)'; attacker.el.style.left = hitX + 'px';

      const dmg = 45 + Math.floor(Math.random() * 45);
      bossHitCount += 1;
      const shouldCounter = (bossHp - dmg) > 0 && (bossHitCount % BOSS_COUNTER_EVERY === 0);

      const timers = [
        setTimeout(() => {
          bossHp = Math.max(0, bossHp - dmg); updateBossHud(); sayBossCatchphrase('We are Cooking');
          bossWalker.classList.remove('attacking', 'hit'); void bossWalker.offsetWidth; bossWalker.classList.add('attacking', 'hit');
          stage.classList.remove('shake'); void stage.offsetWidth; stage.classList.add('shake');
          attacker.bubble.textContent = 'CRITICAL -' + dmg + '!';
          showActionBanner(attackerName.toUpperCase() + ' HIT RAT KING (-' + dmg + ')', source || 'attack');
        }, 340),
        setTimeout(() => {
          attacker.frozenX = returnX; attacker.x = returnX;
          attacker.el.classList.toggle('flip', returnX < hitX);
          attacker.el.style.transition = 'left 0.45s ease-out'; attacker.el.style.left = returnX + 'px';
        }, 950),
        setTimeout(() => {
          attacker.el.classList.remove('attacking-boss'); attacker.el.style.transition = '';
          attacker.frozenX = null; attacker.lockUntil = 0; attacker.bubble.style.display = 'none';
          if (bossHp <= 0) endRatKingBoss('RAT KING DEFEATED BY ' + attackerName.toUpperCase() + '!');
          else if (shouldCounter) triggerBossCounterAttack(attacker);
        }, 1500)
      ];
      attacker.actionTimer = () => { timers.forEach(clearTimeout); attacker.el.classList.remove('attacking-boss'); };
    }

    function triggerCartoonFight(source, targetUser) {
      const [a, b] = pickPair(source, targetUser); clearEntryAction(a); clearEntryAction(b);
      const { stageWidth, spriteW, minX, maxX } = getStageBounds();
      const centerX = Math.max(160, Math.min(stageWidth - 160, (a.x + b.x) / 2 || stageWidth * 0.5));
      if (fightTimer) clearTimeout(fightTimer); if (calloutTimer) clearInterval(calloutTimer);
      a.lockUntil = b.lockUntil = performance.now() + 4600;
      a.el.style.transition = b.el.style.transition = 'left 0.45s cubic-bezier(0.22, 1, 0.36, 1)';
      a.x = a.frozenX = Math.max(minX, Math.min(maxX, centerX - spriteW * 0.72));
      b.x = b.frozenX = Math.max(minX, Math.min(maxX, centerX + spriteW * 0.05));
      a.el.style.left = a.x + 'px'; b.el.style.left = b.x + 'px';
      a.el.classList.toggle('flip', false); b.el.classList.toggle('flip', true);
      a.bubble.textContent = 'Run those hands!'; b.bubble.textContent = 'Come get it!'; a.bubble.style.display = b.bubble.style.display = 'block';
      fightTimer = setTimeout(() => {
        a.el.style.transition = b.el.style.transition = ''; a.el.classList.add('in-fight'); b.el.classList.add('in-fight');
        fightCloud.style.left = (centerX + spriteW * 0.5) + 'px'; fightCloud.classList.add('active');
        let idx = 0; fightCallout.textContent = CALLOUTS[0];
        calloutTimer = setInterval(() => { idx = (idx + 1) % CALLOUTS.length; fightCallout.textContent = CALLOUTS[idx]; }, 520);
      }, 450);
      setTimeout(() => {
        if (calloutTimer) clearInterval(calloutTimer); fightCloud.classList.remove('active');
        clearEntryAction(a); clearEntryAction(b); a.bubble.style.display = b.bubble.style.display = 'none';
      }, 4600);
      showActionBanner('CARTOON FIGHT: ' + getAvatarName(a) + ' vs ' + getAvatarName(b), source || 'fight');
    }

    function triggerSlowPoop(source, targetUser) {
      const entry = resolveSingleTarget(source, targetUser); clearEntryAction(entry);
      const { parkedX, spriteW, width } = lockAvatarAtX(entry, 10000);
      const scene = document.createElement('div'); scene.className = 'poop-scene'; scene.style.left = Math.max(60, Math.min(width - 60, parkedX + spriteW * 0.5)) + 'px';
      scene.innerHTML = '<div class="steam-wrap"><span class="steam-wisp w1"></span><span class="steam-wisp w2"></span><span class="steam-wisp w3"></span></div><div class="poop-icon">💩</div><div class="dirt-mound"></div>';
      lane.appendChild(scene);
      entry.el.classList.add('poop-struggle'); entry.bubble.textContent = 'Uh oh... gotta go... 💦'; entry.bubble.style.display = 'block';
      showActionBanner('POOP EMERGENCY: ' + getAvatarName(entry), source || 'poop');
      const timers = [
        setTimeout(() => { entry.bubble.textContent = 'HOLD IT... HOLD IT!! 😫'; }, 1800),
        setTimeout(() => { entry.el.classList.remove('poop-struggle'); entry.el.classList.add('poop-squat'); entry.bubble.textContent = 'HNNNNNG...!!'; scene.classList.add('dropped'); }, 3500),
        setTimeout(() => { entry.el.classList.remove('poop-squat'); entry.el.classList.add('poop-cover'); entry.bubble.textContent = '*scrapes dirt over it*'; scene.classList.add('covered'); }, 6200),
        setTimeout(() => { scene.classList.add('steaming'); }, 8200),
        setTimeout(() => { entry.el.classList.remove('poop-cover'); entry.bubble.textContent = "Wasn't me. 😇"; }, 8800),
        setTimeout(() => { entry.bubble.style.display = 'none'; entry.frozenX = null; entry.lockUntil = 0; entry.el.style.transition = ''; }, 10000),
        setTimeout(() => { scene.style.transition = 'opacity 0.8s ease'; scene.style.opacity = '0'; }, 13500),
        setTimeout(() => scene.remove(), 14400)
      ];
      entry.actionTimer = () => { timers.forEach(clearTimeout); scene.remove(); };
    }

    function triggerCarpetScoot(source, targetUser) {
      const entry = resolveSingleTarget(source, targetUser); clearEntryAction(entry);
      const { parkedX, spriteW, width } = lockAvatarAtX(entry, 10000);
      const { minX, maxX } = getStageBounds();
      const dir = entry.direction >= 0 ? 1 : -1; entry.el.classList.toggle('flip', dir === -1);
      const endX = Math.max(minX, Math.min(maxX, parkedX + dir * Math.min(340, Math.max(180, width * 0.22))));
      const trail = document.createElement('div'); trail.className = 'scoot-trail'; trail.style.left = (parkedX + spriteW * 0.5) + 'px'; trail.style.width = '0px'; lane.appendChild(trail);
      entry.el.classList.add('scoot-sit'); entry.bubble.textContent = '*sits down suspiciously*'; entry.bubble.style.display = 'block';
      showActionBanner('CARPET SCOOT (10s): ' + getAvatarName(entry), source || 'scoot');
      let dragFrame = null;
      const timers = [
        setTimeout(() => {
          entry.el.classList.remove('scoot-sit'); entry.el.classList.add('scoot-drag'); entry.bubble.textContent = 'Hold on... almost got it...';
          const dragStart = performance.now(), dragDur = 7600;
          function stepDrag(t) {
            const p = Math.min(1, (t - dragStart) / dragDur);
            const curX = parkedX + (endX - parkedX) * Math.max(0, Math.min(1, p + Math.sin(p * Math.PI * 16) * 0.008));
            entry.x = curX; entry.frozenX = curX; entry.el.style.left = curX + 'px';
            trail.style.left = (Math.min(parkedX, curX) + spriteW * 0.5) + 'px'; trail.style.width = Math.abs(curX - parkedX) + 'px';
            if (p < 1) dragFrame = requestAnimationFrame(stepDrag);
          }
          dragFrame = requestAnimationFrame(stepDrag);
        }, 1200),
        setTimeout(() => { entry.el.classList.remove('scoot-drag'); entry.bubble.textContent = 'Much better. 😌'; }, 8800),
        setTimeout(() => { entry.bubble.style.display = 'none'; entry.frozenX = null; entry.lockUntil = 0; entry.el.style.transition = ''; }, 10000),
        setTimeout(() => { trail.style.opacity = '0'; }, 12500), setTimeout(() => trail.remove(), 13400)
      ];
      entry.actionTimer = () => { timers.forEach(clearTimeout); if (dragFrame) cancelAnimationFrame(dragFrame); trail.remove(); };
    }

    function triggerPieScreenSplat(source, targetUser) {
      const entry = resolveSingleTarget(source, targetUser); clearEntryAction(entry);
      const { parkedX, spriteW } = lockAvatarAtX(entry, 4800);
      const pie = document.createElement('div'); pie.className = 'flying-pie'; pie.textContent = '🥧'; pie.style.left = '-60px'; lane.appendChild(pie);
      pie.style.transition = 'left 0.42s cubic-bezier(0.25, 0.9, 0.45, 1)'; void pie.offsetWidth; pie.style.left = (parkedX + spriteW * 0.35) + 'px';
      entry.bubble.textContent = 'Wait— is that a—'; entry.bubble.style.display = 'block';
      showActionBanner('PIE IN THE FACE: ' + getAvatarName(entry), source || 'pie');
      const timers = [
        setTimeout(() => {
          pie.remove(); entry.bubble.textContent = 'MY FACE!! 🥧💦';
          stage.classList.remove('shake'); void stage.offsetWidth; stage.classList.add('shake');
          screenPieSplat.classList.remove('active', 'melting'); void screenPieSplat.offsetWidth; screenPieSplat.classList.add('active');
        }, 420),
        setTimeout(() => screenPieSplat.classList.add('melting'), 1550),
        setTimeout(() => screenPieSplat.classList.remove('active', 'melting'), 4100),
        setTimeout(() => { entry.bubble.style.display = 'none'; entry.frozenX = null; entry.lockUntil = 0; entry.el.style.transition = ''; }, 4800)
      ];
      entry.actionTimer = () => { timers.forEach(clearTimeout); pie.remove(); screenPieSplat.classList.remove('active', 'melting'); };
    }

    function triggerBananaSlip(source, targetUser) {
      const entry = resolveSingleTarget(source, targetUser); clearEntryAction(entry);
      const { parkedX, spriteW, width } = lockAvatarAtX(entry, 5400);
      const peel = document.createElement('div'); peel.className = 'banana-peel'; peel.textContent = '🍌'; peel.style.left = Math.max(60, Math.min(width - 60, parkedX + spriteW * 0.5)) + 'px'; lane.appendChild(peel);
      const stars = document.createElement('div'); stars.className = 'dizzy-stars'; stars.textContent = '⭐ 💫 ⭐';
      entry.bubble.textContent = 'Ooh, shiny... 👀'; entry.bubble.style.display = 'block';
      showActionBanner('BANANA WIPEOUT: ' + getAvatarName(entry), source || 'slip');
      const timers = [
        setTimeout(() => { entry.bubble.textContent = 'WHOOPS!!'; entry.el.classList.add('slip-fall'); entry.sprite.appendChild(stars); stage.classList.remove('shake'); void stage.offsetWidth; stage.classList.add('shake'); }, 650),
        setTimeout(() => { entry.bubble.textContent = 'My pride...'; }, 2900),
        setTimeout(() => { entry.el.classList.remove('slip-fall'); stars.remove(); peel.remove(); entry.bubble.style.display = 'none'; entry.frozenX = null; entry.lockUntil = 0; entry.el.style.transition = ''; }, 5300)
      ];
      entry.actionTimer = () => { timers.forEach(clearTimeout); peel.remove(); stars.remove(); };
    }

    function triggerHammerBonk(source, targetUser) {
      const entry = resolveSingleTarget(source, targetUser); clearEntryAction(entry);
      const { parkedX, spriteW } = lockAvatarAtX(entry, 4000);
      const hammer = document.createElement('div'); hammer.className = 'giant-hammer'; hammer.textContent = '🔨';
      hammer.style.left = (parkedX + spriteW * 0.5) + 'px'; hammer.style.bottom = (64 * overlayConfig.avatarScale) + 'px'; lane.appendChild(hammer);
      const stars = document.createElement('div'); stars.className = 'dizzy-stars'; stars.textContent = '⭐ ✦ ⭐';
      entry.bubble.textContent = 'Huh?'; entry.bubble.style.display = 'block'; showActionBanner('GIANT BONK: ' + getAvatarName(entry), source || 'bonk');
      const timers = [
        setTimeout(() => hammer.classList.add('swing'), 450),
        setTimeout(() => { entry.el.classList.add('pancaked'); entry.bubble.textContent = 'BONK!!'; entry.sprite.appendChild(stars); stage.classList.remove('shake'); void stage.offsetWidth; stage.classList.add('shake'); }, 610),
        setTimeout(() => hammer.remove(), 1050),
        setTimeout(() => { entry.el.classList.remove('pancaked'); stars.remove(); entry.bubble.style.display = 'none'; entry.frozenX = null; entry.lockUntil = 0; entry.el.style.transition = ''; }, 3900)
      ];
      entry.actionTimer = () => { timers.forEach(clearTimeout); hammer.remove(); stars.remove(); };
    }

    function triggerAnvilDrop(source, targetUser) {
      const entry = resolveSingleTarget(source, targetUser); clearEntryAction(entry);
      const { parkedX, spriteW } = lockAvatarAtX(entry, 5200); const cx = parkedX + spriteW * 0.5;
      const shadow = document.createElement('div'); shadow.className = 'anvil-shadow'; shadow.style.left = cx + 'px'; lane.appendChild(shadow);
      const anvil = document.createElement('div'); anvil.className = 'anvil-svg-wrap'; anvil.style.left = cx + 'px';
      anvil.innerHTML = '<svg viewBox="0 0 160 100" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="ironGrad" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="#94a3b8" /><stop offset="28%" stop-color="#334155" /><stop offset="75%" stop-color="#0f172a" /><stop offset="100%" stop-color="#020617" /></linearGradient></defs><path d="M8,34 Q34,26 52,20 L138,20 Q146,20 146,30 L146,40 L124,48 L118,74 L142,84 L142,94 L26,94 L26,84 L52,74 L46,48 L18,44 Q8,42 8,34 Z" fill="url(#ironGrad)" stroke="#e2e8f0" stroke-width="2.5" stroke-linejoin="round" /><text x="86" y="38" text-anchor="middle" fill="#f8fafc" font-size="13" font-weight="900" font-family="sans-serif">1000T</text></svg>';
      lane.appendChild(anvil);
      entry.bubble.textContent = 'WAIT— LOOK UP!!'; entry.bubble.style.display = 'block'; showActionBanner('1000T ANVIL DROP: ' + getAvatarName(entry), source || 'anvil');
      const timers = [
        setTimeout(() => { shadow.style.width = (118 * overlayConfig.avatarScale) + 'px'; }, 60),
        setTimeout(() => anvil.classList.add('landed'), 1050),
        setTimeout(() => { entry.el.classList.add('pancaked'); entry.bubble.textContent = '*FLAT AS A PANCAKE*'; stage.classList.remove('shake'); void stage.offsetWidth; stage.classList.add('shake'); }, 1270),
        setTimeout(() => { anvil.style.transition = 'bottom 0.6s ease-in, opacity 0.4s ease'; anvil.style.bottom = '540px'; anvil.style.opacity = '0'; shadow.style.opacity = '0'; }, 3750),
        setTimeout(() => { anvil.remove(); shadow.remove(); entry.el.classList.remove('pancaked'); entry.bubble.style.display = 'none'; entry.frozenX = null; entry.lockUntil = 0; entry.el.style.transition = ''; }, 4950)
      ];
      entry.actionTimer = () => { timers.forEach(clearTimeout); anvil.remove(); shadow.remove(); };
    }

    function triggerSwap(source, targetUser) {
      const [a, b] = pickPair(source, targetUser); clearEntryAction(a); clearEntryAction(b);
      a.lockUntil = b.lockUntil = performance.now() + 5600;
      const spriteW = 78 * overlayConfig.avatarScale;
      const beamA = document.createElement('div'); beamA.className = 'teleport-beam pink'; beamA.style.left = (a.x + spriteW * 0.5) + 'px'; lane.appendChild(beamA);
      const beamB = document.createElement('div'); beamB.className = 'teleport-beam cyan'; beamB.style.left = (b.x + spriteW * 0.5) + 'px'; lane.appendChild(beamB);
      showActionBanner('TELEPORT SWAP: ' + getAvatarName(a) + ' ⇄ ' + getAvatarName(b), source || 'swap');
      const t1 = setTimeout(() => {
        const ax = a.x, bx = b.x; a.x = a.frozenX = bx; b.x = b.frozenX = ax;
        a.el.style.left = a.x + 'px'; b.el.style.left = b.x + 'px';
        a.bubble.textContent = 'Wait— who am I?'; b.bubble.textContent = 'How did I get here?'; a.bubble.style.display = b.bubble.style.display = 'block';
      }, 900);
      const t2 = setTimeout(() => { beamA.remove(); beamB.remove(); }, 1800);
      const t3 = setTimeout(() => { a.bubble.style.display = b.bubble.style.display = 'none'; a.frozenX = b.frozenX = null; a.lockUntil = b.lockUntil = 0; }, 5500);
      a.actionTimer = () => { clearTimeout(t1); clearTimeout(t2); clearTimeout(t3); beamA.remove(); beamB.remove(); };
    }

    function triggerFaint(source, targetUser) {
      const entry = resolveSingleTarget(source, targetUser); clearEntryAction(entry);
      const { parkedX, spriteW } = lockAvatarAtX(entry, 5800);
      const spot = document.createElement('div'); spot.className = 'faint-spot'; spot.style.left = (parkedX + spriteW * 0.5) + 'px'; lane.appendChild(spot);
      entry.bubble.textContent = '*gasp*'; entry.bubble.style.display = 'block'; showActionBanner('DRAMA FAINT: ' + getAvatarName(entry), source || 'faint');
      const timers = [
        setTimeout(() => { entry.el.classList.add('fainted'); entry.bubble.textContent = '*dies dramatically*'; }, 400),
        setTimeout(() => { entry.el.classList.remove('fainted'); spot.remove(); entry.bubble.textContent = 'I lived.'; }, 4600),
        setTimeout(() => { entry.bubble.style.display = 'none'; entry.frozenX = null; entry.lockUntil = 0; entry.el.style.transition = ''; }, 5800)
      ];
      entry.actionTimer = () => { timers.forEach(clearTimeout); spot.remove(); };
    }

    function triggerZoomies(source, targetUser) {
      const entry = resolveSingleTarget(source, targetUser); clearEntryAction(entry);
      const mug = document.createElement('div'); mug.className = 'coffee-mug'; mug.textContent = '☕'; entry.sprite.appendChild(mug);
      entry.bubble.textContent = '*chugs espresso*'; entry.bubble.style.display = 'block'; showActionBanner('COFFEE ZOOMIES: ' + getAvatarName(entry), source || 'zoomies');
      const timers = [
        setTimeout(() => { mug.remove(); entry.el.classList.add('zoomies'); entry.zoomiesUntil = performance.now() + 5800; entry.zoomieNextSwitch = 0; entry.bubble.textContent = 'ZOOMIES!! ⚡'; }, 900),
        setTimeout(() => { entry.el.classList.remove('zoomies'); entry.zoomiesUntil = 0; entry.bubble.textContent = 'Whoa...'; }, 6700),
        setTimeout(() => { entry.bubble.style.display = 'none'; }, 7400)
      ];
      entry.actionTimer = () => { timers.forEach(clearTimeout); mug.remove(); entry.zoomiesUntil = 0; };
    }

    function triggerFishing(source, targetUser, forcedFish) {
      const entry = resolveSingleTarget(source, targetUser); clearEntryAction(entry);
      const { parkedX, width } = lockAvatarAtX(entry, 20000);
      const fish = forcedFish || FISH_POOL[Math.floor(Math.random() * FISH_POOL.length)], angler = getAvatarName(entry);
      const rod = document.createElement('div'); rod.className = 'fish-rod'; rod.textContent = '🎣'; entry.sprite.appendChild(rod);
      const dirSign = entry.direction >= 0 ? 1 : -1;
      const puddle = document.createElement('div'); puddle.className = 'fish-puddle'; puddle.style.left = Math.max(60, Math.min(width - 60, parkedX + (dirSign === 1 ? 156 : -78))) + 'px';
      const bobber = document.createElement('div'); bobber.className = 'fish-bobber'; bobber.innerHTML = '<div class="fish-line"></div><span class="bob">🔴</span>';
      entry.bubble.textContent = 'Pulling out rod...'; entry.bubble.style.display = 'block'; showActionBanner('FISHING (20s): ' + angler, source || 'fish');
      let catchCard = null, cardTimer = null;
      const timers = [
        setTimeout(() => { entry.el.classList.add('fishing-cast'); entry.bubble.textContent = 'Casting line...'; lane.appendChild(puddle); bobber.style.left = (parkedX + (dirSign === 1 ? 74 : -118)) + 'px'; lane.appendChild(bobber); }, 4000),
        setTimeout(() => { bobber.querySelector('.bob').textContent = '⚡'; entry.el.classList.remove('fishing-cast'); entry.el.classList.add('fishing-reel'); entry.bubble.textContent = 'BITE! Reeling in!!'; }, 12000),
        setTimeout(() => {
          bobber.querySelector('.bob').textContent = fish.emoji; entry.bubble.textContent = 'CAUGHT: ' + fish.emoji + ' ' + fish.name + '!';
          catchCard = document.createElement('div'); catchCard.className = 'catch-card'; catchCard.textContent = fish.emoji + ' ' + fish.name + ' (' + fish.rarity + ')'; entry.el.appendChild(catchCard);
          showActionBanner(angler + ' caught ' + fish.emoji + ' ' + fish.name, 'fish');
          cardTimer = setTimeout(() => { catchCard?.remove(); catchCard = null; }, 4000);
        }, 16000),
        setTimeout(() => { rod.remove(); bobber.remove(); puddle.remove(); catchCard?.remove(); entry.el.classList.remove('fishing-cast', 'fishing-reel'); entry.bubble.style.display = 'none'; entry.frozenX = null; entry.lockUntil = 0; entry.el.style.transition = ''; }, 20000)
      ];
      entry.actionTimer = () => { timers.forEach(clearTimeout); if (cardTimer) clearTimeout(cardTimer); rod.remove(); bobber.remove(); puddle.remove(); catchCard?.remove(); };
    }

    function runGroupState(entry, cls, bubbleText, durationMs) {
      clearEntryAction(entry); entry.el.classList.add(cls); entry.bubble.textContent = bubbleText; entry.bubble.style.display = 'block';
      entry.actionTimer = setTimeout(() => { entry.el.classList.remove(...GROUP_ANIM_CLASSES); entry.bubble.style.display = 'none'; }, durationMs || 2400);
    }

    function triggerGroupAction(action, source) {
      const entries = Array.from(avatarsByUser.values());
      if (!entries.length) entries.push(spawnOrUpdateAvatar('voodoogirl', 'Here!', 'cat'));
      if (action === 'group_ufo') {
        if (ufoBusy) return; ufoBusy = true;
        const target = pickRandomAvatar(), width = window.innerWidth || 1920;
        target.lockUntil = performance.now() + 3600; target.bubble.textContent = 'WAIT NO—!!'; target.bubble.style.display = 'block';
        ufoEl.classList.remove('beaming', 'exit-spin'); ufoEl.style.left = '-360px'; ufoEl.classList.add('active'); void ufoEl.offsetWidth;
        ufoEl.style.left = Math.max(120, Math.min(width - 120, target.x + 39 * overlayConfig.avatarScale)) + 'px';
        showActionBanner('UFO ABDUCTING ' + getAvatarName(target).toUpperCase(), source || 'ufo');
        setTimeout(() => { ufoEl.classList.add('beaming'); target.el.classList.add('grp-ufo-abduct'); }, 900);
        setTimeout(() => { ufoEl.classList.remove('beaming'); target.el.classList.remove('grp-ufo-abduct'); target.bubble.textContent = 'What just happened?'; target.lockUntil = 0; }, 3550);
        setTimeout(() => { ufoEl.classList.remove('active'); ufoEl.classList.add('exit-spin'); }, 3750);
        setTimeout(() => { ufoEl.classList.remove('exit-spin'); ufoEl.style.left = '-360px'; ufoBusy = false; }, 4550);
        return;
      }
      if (action === 'group_spotlight') { spotlightTarget = pickRandomAvatar(); spotlightUntil = Date.now() + 5500; spotlightBeam.classList.add('active'); runGroupState(spotlightTarget, 'grp-wave', 'SPOTLIGHT!', 5500); showActionBanner('SPOTLIGHT: ' + getAvatarName(spotlightTarget).toUpperCase(), source || 'spotlight'); return; }
      if (action === 'group_brawl') { for (const e of entries) runGroupState(e, 'grp-brawl', 'BRAWL!', 2200); showActionBanner('GROUP: MASS BRAWL', source || 'group'); return; }
      if (action === 'group_mass_dance') { for (const e of entries) runGroupState(e, 'grp-dance', 'DANCE!', 2400); showActionBanner('GROUP: MASS DANCE', source || 'group'); return; }
      if (action === 'group_conga') { for (const e of entries) runGroupState(e, 'grp-jump', 'CONGA!', 2400); showActionBanner('GROUP: CONGA LINE', source || 'group'); return; }
      if (action === 'group_freeze') { freezeUntil = Date.now() + 3500; for (const e of entries) runGroupState(e, 'grp-freeze', 'FROZEN!', 3500); showActionBanner('GROUP: FREEZE TAG', source || 'group'); }
    }

    function handleTrigger(action, source, targetUser, data) {
      const a = String(action || '').toLowerCase();
      if (a.startsWith('spawn_')) { const ch = a.replace('spawn_', ''), entry = resolveSingleTarget(source, targetUser); spawnOrUpdateAvatar(getAvatarName(entry), ch.toUpperCase() + ' joined!', ch); showActionBanner(ch.toUpperCase() + ' SPAWNED', source || 'trigger'); return; }
      if (a === 'boss_ratking' || a === 'boss_start') return dropRatKingBoss(false);
      if (a === 'boss_attack') return triggerBossAttack(source, targetUser);
      if (a === 'boss_end') return endRatKingBoss('BOSS ENDED');
      if (GROUP_ACTIONS.has(a)) return triggerGroupAction(a, source);
      if (a === 'action_fight' || a === 'fight') return triggerCartoonFight(source, targetUser);
      if (a === 'action_poop' || a === 'poop') return triggerSlowPoop(source, targetUser);
      if (a === 'action_scoot' || a === 'scoot') return triggerCarpetScoot(source, targetUser);
      if (a === 'action_pie' || a === 'pie') return triggerPieScreenSplat(source, targetUser);
      if (a === 'action_slip' || a === 'slip') return triggerBananaSlip(source, targetUser);
      if (a === 'action_bonk' || a === 'bonk') return triggerHammerBonk(source, targetUser);
      if (a === 'action_anvil' || a === 'anvil') return triggerAnvilDrop(source, targetUser);
      if (a === 'action_swap' || a === 'swap') return triggerSwap(source, targetUser);
      if (a === 'action_faint' || a === 'faint') return triggerFaint(source, targetUser);
      if (a === 'action_zoomies' || a === 'zoomies') return triggerZoomies(source, targetUser);
      if (a === 'action_fish' || a === 'fish') return triggerFishing(source, targetUser, data?.fish || null);
    }

    let lastFrame = performance.now();
    function tick(now) {
      const dt = Math.min(0.1, (now - lastFrame) / 1000); lastFrame = now;
      const { stageWidth, spriteW, minX, maxX } = getStageBounds();
      const wallNow = Date.now(), frozen = wallNow < freezeUntil;

      // Boss keeps its own steady default speed (independent of Avatar Walk Speed slider)
      if (bossActive && !frozen) {
        const bossW = spriteW * 3;
        bossX += bossDir * BOSS_SPEED * dt;
        if (bossX < 40) { bossX = 40; bossDir = 1; }
        if (bossX > stageWidth - bossW - 40) { bossX = stageWidth - bossW - 40; bossDir = -1; }
        bossWalker.style.left = bossX + 'px';
        bossWalker.classList.toggle('flip', bossDir === 1);
      }

      for (const [key, entry] of avatarsByUser.entries()) {
        if (!entry.isDemo && overlayConfig.idleTimeoutMs > 0 && (wallNow - entry.lastActive > overlayConfig.idleTimeoutMs)) {
          clearEntryAction(entry); entry.el.remove(); avatarsByUser.delete(key);
          if (lastActiveUserKey === key) lastActiveUserKey = null; continue;
        }
        if (frozen || entry.lockUntil > now) {
          if (typeof entry.frozenX === 'number') {
            entry.x = Math.max(minX, Math.min(maxX, entry.frozenX));
            entry.el.style.left = entry.x + 'px';
          }
          continue;
        }
        entry.frozenX = null;
        if (entry.zoomiesUntil > now) {
          if (now >= entry.zoomieNextSwitch) {
            entry.zoomieTargetX = minX + Math.random() * (maxX - minX);
            entry.zoomieNextSwitch = now + 220 + Math.random() * 200;
          }
          const dx = entry.zoomieTargetX - entry.x;
          entry.x = Math.max(minX, Math.min(maxX, entry.x + dx * Math.min(1, dt * 8.5)));
          entry.el.classList.toggle('flip', dx < 0);
          entry.el.style.left = entry.x + 'px';
        } else {
          entry.x += entry.direction * entry.speed * overlayConfig.avatarSpeed * dt;
          if (entry.x >= maxX) {
            entry.x = maxX;
            entry.direction = -1;
            entry.el.classList.add('flip');
          } else if (entry.x <= minX) {
            entry.x = minX;
            entry.direction = 1;
            entry.el.classList.remove('flip');
          }
          entry.el.style.left = entry.x + 'px';
        }
      }

      if (spotlightTarget && wallNow < spotlightUntil && avatarsByUser.has(spotlightTarget.key)) spotlightBeam.style.left = (spotlightTarget.x + (39 * overlayConfig.avatarScale)) + 'px';
      else if (spotlightBeam.classList.contains('active')) { spotlightBeam.classList.remove('active'); spotlightTarget = null; }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);

    function connect() {
      const ws = new WebSocket(wsUrl);
      ws.onmessage = (evt) => {
        try {
          const pkt = JSON.parse(evt.data);
          if (pkt.type === 'settings') applyOverlaySettings(pkt.settings, pkt.clearTestAvatars);
          else if (pkt.type === 'chat') spawnOrUpdateAvatar(pkt.username, pkt.content, null, false);
          else if (pkt.type === 'trigger') handleTrigger(pkt.action, pkt.source || 'trigger', pkt.targetUser, pkt.data);
        } catch {}
      };
      ws.onclose = () => setTimeout(connect, 3000);
    }
    connect();

    if (new URLSearchParams(location.search).get('demo') === '1') {
      spawnDemoCast();
    }
  </script>
</body>
</html>`;

// ─────────────────────────────────────────────────────────────────────────────
// OAUTH 2.1, CENTRIFUGO & HTTP/WS SERVER
// ─────────────────────────────────────────────────────────────────────────────
const pendingAuthFlows = new Map();
let oauthState = { accessToken: (process.env.KICK_OAUTH_ACCESS_TOKEN || '').trim(), refreshToken: (process.env.KICK_OAUTH_REFRESH_TOKEN || '').trim(), expiresAtMs: 0, username: '', userId: null };
let oauthRefreshTimer = null, oauthRefreshInFlight = null;

function loadPersistedOAuth() {
    if (!OAUTH_STATE_FILE) return;
    try {
        if (!fs.existsSync(OAUTH_STATE_FILE)) return;
        const raw = JSON.parse(fs.readFileSync(OAUTH_STATE_FILE, 'utf8'));
        if (raw && typeof raw === 'object') {
            oauthState = { accessToken: raw.accessToken || oauthState.accessToken, refreshToken: raw.refreshToken || oauthState.refreshToken, expiresAtMs: Number(raw.expiresAtMs || 0), username: raw.username || '', userId: raw.userId ?? null };
            if (oauthState.username) channelName = oauthState.username;
            if (oauthState.userId) broadcasterUserId = Number(oauthState.userId);
        }
    } catch {}
}
function persistOAuth() { if (!OAUTH_STATE_FILE) return; try { fs.mkdirSync(path.dirname(OAUTH_STATE_FILE), { recursive: true }); fs.writeFileSync(OAUTH_STATE_FILE, JSON.stringify(oauthState, null, 2), 'utf8'); } catch {} }
function base64UrlEncode(buf) { return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, ''); }
function createPkcePair() { const v = base64UrlEncode(crypto.randomBytes(32)); return { codeVerifier: v, codeChallenge: base64UrlEncode(crypto.createHash('sha256').update(v).digest()) }; }
function pruneExpiredAuthFlows() { const now = Date.now(); for (const [k, v] of pendingAuthFlows.entries()) if (now - v.createdAt > 10 * 60 * 1000) pendingAuthFlows.delete(k); }
function scheduleOAuthRefresh() { if (oauthRefreshTimer) { clearTimeout(oauthRefreshTimer); oauthRefreshTimer = null; } if (!oauthState.refreshToken || !oauthState.expiresAtMs) return; oauthRefreshTimer = setTimeout(() => { refreshKickOAuthToken().catch(() => {}); }, Math.max(15_000, oauthState.expiresAtMs - Date.now() - 120_000)); }
async function fetchKickUserProfile(accessToken) {
    try {
        const res = await fetch('https://api.kick.com/public/v1/users', { headers: { Authorization: `Bearer ${accessToken}` } });
        if (!res.ok) return;
        const json = await res.json().catch(() => null);
        const user = Array.isArray(json?.data) ? json.data[0] : json?.data || json;
        if (user?.user_id) { oauthState.userId = Number(user.user_id); broadcasterUserId = oauthState.userId; }
        if (user?.name || user?.username) { oauthState.username = String(user.name || user.username); channelName = oauthState.username; }
        persistOAuth();
    } catch {}
}
async function subscribeKickChatWebhook() {
    const accessToken = await getValidKickAccessToken();
    if (!accessToken || !broadcasterUserId) {
        console.warn('[WEBHOOK] Skipped subscribe: missing accessToken or broadcasterUserId');
        return;
    }
    try {
        const res = await fetch('https://api.kick.com/public/v1/events/subscriptions', {
            method: 'POST',
            headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ broadcaster_user_id: broadcasterUserId, events: [{ name: 'chat.message.sent', version: 1 }], method: 'webhook' })
        });
        const text = await res.text();
        console.log(`[WEBHOOK] Subscribe HTTP ${res.status}:`, text.slice(0, 300));
    } catch (err) {
        console.error('[WEBHOOK] Subscribe error:', err.message);
    }
}
async function exchangeOAuthToken(paramsObj) {
    const res = await fetch('https://id.kick.com/oauth/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(paramsObj).toString() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error_description || data.error || `OAuth token HTTP ${res.status}`);
    oauthState.accessToken = String(data.access_token || '').trim();
    if (data.refresh_token) oauthState.refreshToken = String(data.refresh_token).trim();
    oauthState.expiresAtMs = Date.now() + Number(data.expires_in || 3600) * 1000;
    persistOAuth(); scheduleOAuthRefresh(); return data;
}
async function refreshKickOAuthToken() {
    if (!KICK_CLIENT_ID || !KICK_CLIENT_SECRET || !oauthState.refreshToken) return false;
    if (oauthRefreshInFlight) return oauthRefreshInFlight;
    oauthRefreshInFlight = (async () => {
        try { await exchangeOAuthToken({ grant_type: 'refresh_token', client_id: KICK_CLIENT_ID, client_secret: KICK_CLIENT_SECRET, refresh_token: oauthState.refreshToken }); return true; }
        catch { return false; } finally { oauthRefreshInFlight = null; }
    })();
    return oauthRefreshInFlight;
}
async function getValidKickAccessToken() {
    if (!oauthState.accessToken && oauthState.refreshToken) await refreshKickOAuthToken();
    else if (oauthState.accessToken && oauthState.expiresAtMs && Date.now() >= oauthState.expiresAtMs - 60_000) await refreshKickOAuthToken();
    return oauthState.accessToken;
}

let tokenRejected = false, refreshTimer = null, refreshInFlight = null;
function decodeJwtExpMs(token) { try { const p = token.split('.'); if (p.length !== 3) return null; const d = JSON.parse(Buffer.from(p[1], 'base64url').toString('utf8')); return typeof d.exp === 'number' ? d.exp * 1000 : null; } catch { return null; } }
function extractTokenAndUrl(data) {
    const conn = data?.data?.connections?.find((c) => c.provider === 'centrifugo') || data?.connections?.find((c) => c.provider === 'centrifugo');
    const token = conn?.credentials?.token || conn?.token || data?.data?.token || data?.token;
    const url = conn?.credentials?.url || conn?.url || data?.data?.url || data?.url;
    return { token: typeof token === 'string' ? token.trim() : '', url: typeof url === 'string' ? url.trim() : '' };
}
function scheduleProactiveRefresh(token) { if (refreshTimer) { clearTimeout(refreshTimer); refreshTimer = null; } const expMs = decodeJwtExpMs(token); if (!expMs) return; refreshTimer = setTimeout(async () => { refreshTimer = null; if (await fetchFreshCentrifugoToken()) connectToKickChat(false); }, Math.max(15_000, expMs - Date.now() - REFRESH_LEAD_MS)); }
async function fetchFreshCentrifugoToken() {
    if (refreshInFlight) return refreshInFlight;
    refreshInFlight = (async () => {
        const headers = { accept: 'application/json', 'content-type': 'application/json', origin: 'https://kick.com', referer: 'https://kick.com/', 'x-app-platform': 'web', 'user-agent': 'Mozilla/5.0' };
        if (KICK_BEARER_TOKEN) headers.authorization = `Bearer ${KICK_BEARER_TOKEN}`;
        if (KICK_COOKIE) headers.cookie = KICK_COOKIE;
        try {
            const res = await fetch(AUTH_CONNECTION_URL, { method: 'POST', headers, body: JSON.stringify({ client_id: CENTRIFUGO_CLIENT_ID, client: { id: CENTRIFUGO_CLIENT_ID, type: 'web' }, channel_id: broadcasterUserId, chatroom_id: chatroomId }) });
            if (!res.ok) return false;
            const { token, url } = extractTokenAndUrl((await res.json().catch(() => null)) || {});
            if (url) currentUrl = url;
            if (!token || !token.startsWith('eyJ')) return false;
            currentToken = token; tokenRejected = false; scheduleProactiveRefresh(currentToken); return true;
        } catch { return false; } finally { refreshInFlight = null; }
    })();
    return refreshInFlight;
}

const clients = new Set();
function broadcast(payload) { const json = JSON.stringify(payload); for (const c of clients) if (c.readyState === WebSocket.OPEN) c.send(json); }

const FISH_NAMES = ['🐟 Neon Carp', '🐠 Glitter Trout', '🐡 Swamp Puffer', '🦈 Pocket Shark', '🦑 Cyber Squid', '🐙 Disco Octopus', '🦀 Radio Crab', '🥾 Boot of Shame', '🦆 Rubber Duckfish', '👑 Rat King Sardine'];
const CHAT_COMMAND_TRIGGERS = {
    '!cat': 'spawn_cat', '!plug': 'spawn_plug', '!bat': 'spawn_bat', '!frank': 'spawn_frank', '!doll': 'spawn_doll', '!reaper': 'spawn_reaper',
    '!ratking': 'boss_ratking', '!boss': 'boss_ratking', '!attack': 'boss_attack', '!hit': 'boss_attack',
    '!ufo': 'group_ufo', '!spotlight': 'group_spotlight', '!brawl': 'group_brawl', '!massdance': 'group_mass_dance', '!conga': 'group_conga', '!freeze': 'group_freeze',
    '!fight': 'action_fight', '!poop': 'action_poop', '!scoot': 'action_scoot', '!pie': 'action_pie', '!slip': 'action_slip', '!bonk': 'action_bonk',
    '!anvil': 'action_anvil', '!swap': 'action_swap', '!faint': 'action_faint', '!zoomies': 'action_zoomies', '!fish': 'action_fish'
};

async function postKickChatMessage(content, type = 'bot') {
    let accessToken = await getValidKickAccessToken();
    if (!accessToken || !broadcasterUserId) return false;
    const payload = { broadcaster_user_id: broadcasterUserId, content: String(content).slice(0, 500), type };
    let res = await fetch('https://api.kick.com/public/v1/chat', { method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    if (res.status === 401 && (await refreshKickOAuthToken())) res = await fetch('https://api.kick.com/public/v1/chat', { method: 'POST', headers: { Authorization: `Bearer ${oauthState.accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    return res.ok;
}

function formatActionChatLine(action, source, targetUser, extra) {
    const actor = targetUser || (source && String(source).startsWith('chat:') ? String(source).slice(5) : 'Someone');
    if (action === 'action_pie') return `🥧 ${actor} got pied in the face — SPLAT on the screen!`;
    if (action === 'action_fight') return `💥 ${actor} started a cartoon brawl!`;
    if (action === 'action_poop') return `💩 ${actor} is struggling to hold it in... (10s)`;
    if (action === 'action_scoot') return `🐾 ${actor} is dragging their butt across the floor! (10s)`;
    if (action === 'action_slip') return `🍌 ${actor} slipped on a banana peel!`;
    if (action === 'action_bonk') return `🔨 BONK! A giant hammer flattened ${actor}!`;
    if (action === 'action_anvil') return `⬛ 1000T anvil incoming on ${actor}!`;
    if (action === 'action_swap') return `🌀 ${actor} triggered a teleport swap!`;
    if (action === 'action_faint') return `😵 ${actor} fainted dramatically under the spotlight!`;
    if (action === 'action_zoomies') return `☕ ${actor} chugged espresso and got the zoomies!`;
    if (action === 'action_fish') return `🎣 ${actor} cast their line${extra?.fishLabel ? ` and reeled in ${extra.fishLabel}!` : ' (20s)!'}`;
    if (action === 'group_ufo') return `🛸 A metallic flying saucer beamed in to abduct a random viewer!`;
    if (action === 'boss_ratking') return `👑 RAT KING (3×) dropped onto the floor — We are Cooking!`;
    if (action === 'boss_attack') return `⚔️ ${actor} charged the Rat King! We are Cooking!`;
    return `⚡ Action triggered: ${action} (${actor})`;
}

function emitChatCommandTrigger(username, content) {
    const firstWord = String(content || '').trim().split(/\s+/)[0].toLowerCase();
    const action = CHAT_COMMAND_TRIGGERS[firstWord];
    if (!action) return;
    const extra = action === 'action_fish' ? { fishLabel: FISH_NAMES[Math.floor(Math.random() * FISH_NAMES.length)] } : null;
    console.log(`[CMD] ${username} -> ${firstWord} (${action}) -> ${clients.size} WS clients`);
    broadcast({ type: 'trigger', action, source: `chat:${username}`, targetUser: username, data: { username, command: firstWord, ...(extra || {}) }, ts: Date.now() });
    if (ACTION_CHAT_MESSAGES) postKickChatMessage(formatActionChatLine(action, `chat:${username}`, username, extra), 'bot').catch(() => {});
}

function getBridgeStatus() {
    if (kickWs && kickWs.readyState === WebSocket.OPEN && !tokenRejected) return { text: `Connected (#${channelName})`, tone: 'ok' };
    if (oauthState.accessToken) return { text: `OAuth Ready (#${channelName})`, tone: 'ok' };
    if (!currentToken) return { text: 'Connect with Kick or POST /token', tone: 'warn' };
    if (tokenRejected) return { text: 'Kick token expired (POST /token)', tone: 'err' };
    return { text: 'Reconnecting to Kick...', tone: 'warn' };
}
function isAuthorized(req) {
    if (!BRIDGE_TOKEN_SECRET) return true;
    return (req.headers.authorization || '') === `Bearer ${BRIDGE_TOKEN_SECRET}`;
}
function readJsonBody(req, maxBytes = 16384) {
    return new Promise((resolve, reject) => {
        let size = 0; const chunks = [];
        req.on('data', (c) => { size += c.length; if (size > maxBytes) { reject(new Error('Payload too large')); req.destroy(); return; } chunks.push(c); });
        req.on('end', () => { try { const r = Buffer.concat(chunks).toString('utf8'); resolve(r ? JSON.parse(r) : {}); } catch { reject(new Error('Invalid JSON')); } });
        req.on('error', reject);
    });
}

const server = http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const urlPath = parsedUrl.pathname;
    res.setHeader('Access-Control-Allow-Origin', process.env.ALLOWED_ORIGIN || '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    if (req.method === 'GET' && (urlPath === '/' || urlPath === '/dashboard')) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(DASHBOARD_HTML);
        return;
    }
    if (req.method === 'GET' && urlPath === '/overlay') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store, no-cache, must-revalidate' });
        res.end(OVERLAY_HTML);
        return;
    }
    if (req.method === 'GET' && STATIC_IMAGES[urlPath]) {
        const asset = STATIC_IMAGES[urlPath];
        fs.readFile(path.join(__dirname, asset.file), (err, data) => {
            if (err) { res.writeHead(404); res.end('Not found: ' + asset.file); return; }
            res.writeHead(200, { 'Content-Type': asset.type, 'Cache-Control': 'public, max-age=86400' }); res.end(data);
        });
        return;
    }
    if (req.method === 'GET' && urlPath === '/health') {
        const expMs = currentToken ? decodeJwtExpMs(currentToken) : null;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, channel: channelName, broadcasterUserId, chatroomId, status: getBridgeStatus().text, obsClients: clients.size, overlaySettings, actionChatMessages: ACTION_CHAT_MESSAGES, oauthConnected: Boolean(oauthState.accessToken || oauthState.refreshToken), hasToken: Boolean(currentToken), tokenRejected, tokenExpiresAt: expMs ? new Date(expMs).toISOString() : null }));
        return;
    }
    if (req.method === 'POST' && urlPath === '/api/settings') {
        if (!isAuthorized(req)) { res.writeHead(401); res.end(JSON.stringify({ error: 'Unauthorized' })); return; }
        try {
            const body = await readJsonBody(req);
            if (typeof body?.avatarScale === 'number' && !Number.isNaN(body.avatarScale)) overlaySettings.avatarScale = Math.max(0.6, Math.min(2.2, body.avatarScale));
            if (typeof body?.avatarSpeed === 'number' && !Number.isNaN(body.avatarSpeed)) overlaySettings.avatarSpeed = Math.max(0.25, Math.min(3.0, body.avatarSpeed));
            if (typeof body?.idleTimeoutMs === 'number' && !Number.isNaN(body.idleTimeoutMs)) overlaySettings.idleTimeoutMs = Math.max(0, body.idleTimeoutMs);
            if (typeof body?.showTestAvatars === 'boolean') overlaySettings.showTestAvatars = body.showTestAvatars;
            broadcast({ type: 'settings', settings: overlaySettings, clearTestAvatars: Boolean(body?.clearTestAvatars), ts: Date.now() });
            res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: true, settings: overlaySettings }));
        } catch (err) { res.writeHead(400); res.end(JSON.stringify({ error: err.message })); }
        return;
    }
    if (req.method === 'GET' && urlPath === '/auth/login') {
        if (!KICK_CLIENT_ID || !KICK_REDIRECT_URI) { res.writeHead(503); res.end('Set KICK_CLIENT_ID and KICK_REDIRECT_URI.'); return; }
        pruneExpiredAuthFlows();
        const state = base64UrlEncode(crypto.randomBytes(16)), { codeVerifier, codeChallenge } = createPkcePair();
        pendingAuthFlows.set(state, { codeVerifier, createdAt: Date.now() });
        const authUrl = new URL('https://id.kick.com/oauth/authorize');
        authUrl.searchParams.set('response_type', 'code'); authUrl.searchParams.set('client_id', KICK_CLIENT_ID); authUrl.searchParams.set('redirect_uri', KICK_REDIRECT_URI);
        authUrl.searchParams.set('scope', KICK_SCOPES); authUrl.searchParams.set('code_challenge', codeChallenge); authUrl.searchParams.set('code_challenge_method', 'S256'); authUrl.searchParams.set('state', state);
        res.writeHead(302, { Location: authUrl.toString() }); res.end(); return;
    }
    if (req.method === 'GET' && urlPath === '/auth/callback') {
        const code = parsedUrl.searchParams.get('code') || '', state = parsedUrl.searchParams.get('state') || '';
        const flow = pendingAuthFlows.get(state); pendingAuthFlows.delete(state);
        if (!code || !flow) { res.writeHead(400); res.end('Invalid OAuth state.'); return; }
        try {
            await exchangeOAuthToken({ grant_type: 'authorization_code', client_id: KICK_CLIENT_ID, client_secret: KICK_CLIENT_SECRET, redirect_uri: KICK_REDIRECT_URI, code_verifier: flow.codeVerifier, code });
            await fetchKickUserProfile(oauthState.accessToken); await subscribeKickChatWebhook();
            broadcast({ type: 'status', text: `OAuth Connected (#${channelName})`, tone: 'ok', log: `Connected Kick account #${channelName}` });
            res.writeHead(302, { Location: '/?connected=1' }); res.end();
        } catch (err) { res.writeHead(500); res.end(`OAuth failed: ${err.message}`); }
        return;
    }
    if (req.method === 'POST' && urlPath === '/webhook/kick') {
        try {
            const eventType = String(req.headers['kick-event-type'] || '').toLowerCase(), body = await readJsonBody(req, 65536);
            console.log('[WEBHOOK]', eventType || 'unknown', JSON.stringify(body).slice(0, 300));
            if (eventType === 'chat.message.sent' || (!eventType && body?.content && body?.sender)) {
                const username = body?.sender?.username || body?.sender?.slug || body?.sender?.name || 'viewer', content = String(body?.content || '').trim();
                if (content) { broadcast({ type: 'chat', username, content, source: 'webhook' }); emitChatCommandTrigger(username, content); }
            }
            res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: true }));
        } catch (err) { res.writeHead(400); res.end(JSON.stringify({ error: err.message })); }
        return;
    }
    if (req.method === 'POST' && urlPath === '/api/chat') {
        if (!isAuthorized(req)) { res.writeHead(401); res.end(JSON.stringify({ error: 'Unauthorized' })); return; }
        try {
            const body = await readJsonBody(req), content = String(body?.content || '').trim().slice(0, 500);
            if (!content) { res.writeHead(400); res.end(JSON.stringify({ error: 'content required' })); return; }
            if (!(await postKickChatMessage(content, body?.type === 'bot' ? 'bot' : 'user'))) { res.writeHead(502); res.end(JSON.stringify({ error: 'Kick API rejected' })); return; }
            const sender = oauthState.username || channelName;
            broadcast({ type: 'chat', username: sender, content }); emitChatCommandTrigger(sender, content);
            res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: true }));
        } catch (err) { res.writeHead(400); res.end(JSON.stringify({ error: err.message })); }
        return;
    }
    if (req.method === 'POST' && urlPath === '/api/trigger') {
        if (!isAuthorized(req)) { res.writeHead(401); res.end(JSON.stringify({ error: 'Unauthorized' })); return; }
        try {
            const body = await readJsonBody(req), action = String(body?.action || '').trim();
            if (!action) { res.writeHead(400); res.end(JSON.stringify({ error: 'action required' })); return; }
            const targetUser = body?.targetUser ? String(body.targetUser).trim() : undefined, source = String(body?.source || 'dashboard');
            const payload = { type: 'trigger', action, source, targetUser, data: body?.data || null, ts: Date.now() };
            broadcast(payload);
            let chatAnnounced = false;
            const shouldAnnounce = typeof body?.announceChat === 'boolean' ? body.announceChat : ACTION_CHAT_MESSAGES;
            if (shouldAnnounce) chatAnnounced = await postKickChatMessage(formatActionChatLine(action, source, targetUser, body?.data), 'bot').catch(() => false);
            res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: true, clients: clients.size, chatAnnounced, payload }));
        } catch (err) { res.writeHead(400); res.end(JSON.stringify({ error: err.message })); }
        return;
    }
    if (req.method === 'POST' && urlPath === '/token') {
        if (!isAuthorized(req)) { res.writeHead(401); res.end(JSON.stringify({ error: 'Unauthorized' })); return; }
        try {
            const token = (await readJsonBody(req))?.token;
            if (typeof token !== 'string' || !token.trim().startsWith('eyJ')) { res.writeHead(400); res.end(JSON.stringify({ error: 'Invalid JWT' })); return; }
            currentToken = token.trim(); tokenRejected = false; scheduleProactiveRefresh(currentToken); connectToKickChat(false);
            res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: true }));
        } catch (err) { res.writeHead(400); res.end(JSON.stringify({ error: err.message })); }
        return;
    }
    res.writeHead(404); res.end(JSON.stringify({ error: 'Not found' }));
});

const wss = new WebSocket.Server({ server });
wss.on('connection', (ws) => {
    clients.add(ws); const st = getBridgeStatus();
    ws.send(JSON.stringify({ type: 'settings', settings: overlaySettings, ts: Date.now() }));
    ws.send(JSON.stringify({ type: 'status', text: st.text, tone: st.tone, log: `Kick bridge linked to #${channelName}` }));
    ws.on('close', () => clients.delete(ws));
});

let kickWs = null, reconnectTimer = null, cmdId = 1, manualClose = false;
function scheduleReconnect(delayMs = 5000, forceRefresh = false) { if (reconnectTimer) return; reconnectTimer = setTimeout(() => { reconnectTimer = null; connectToKickChat(forceRefresh); }, delayMs); }
async function connectToKickChat(forceRefresh = false) {
    cmdId = 1;
    const expMs = currentToken ? decodeJwtExpMs(currentToken) : null;
    if (forceRefresh || !currentToken || (expMs && Date.now() >= expMs - 15_000) || tokenRejected) {
        if (!(await fetchFreshCentrifugoToken()) && !currentToken) { scheduleReconnect(20_000, true); return; }
    } else scheduleProactiveRefresh(currentToken);
    if (kickWs) { manualClose = true; try { kickWs.removeAllListeners(); kickWs.close(); } catch {} }
    manualClose = false;
    kickWs = new WebSocket(currentUrl, { headers: { Origin: 'https://kick.com', 'User-Agent': 'Mozilla/5.0' } });
    kickWs.on('open', () => kickWs.send(JSON.stringify({ connect: { token: currentToken, name: 'js' }, id: cmdId++ })));
    kickWs.on('message', (raw) => {
        for (const line of raw.toString().split('\n').filter(Boolean)) {
            let msg; try { msg = JSON.parse(line); } catch { continue; }
            if (Object.keys(msg).length === 0) { if (kickWs?.readyState === WebSocket.OPEN) kickWs.send('{}'); continue; }
            if (msg.connect) {
                tokenRejected = false;
                console.log(`[CENTRIFUGO] Connected! Subscribing to chatroom_${chatroomId}, channel_${broadcasterUserId}, chatrooms.${chatroomId}.v2`);
                for (const ch of [`chatroom_${chatroomId}`, `channel_${broadcasterUserId}`, `channel.${broadcasterUserId}`, `chatrooms.${chatroomId}.v2`]) {
                    kickWs.send(JSON.stringify({ subscribe: { channel: ch, flag: 1 }, id: cmdId++ }));
                }
                broadcast({ type: 'status', text: `Connected (#${channelName})`, tone: 'ok', log: `Listening to Kick chat (#${channelName})` });
                continue;
            }
            if (msg.error) {
                console.error('[CENTRIFUGO ERROR]', JSON.stringify(msg.error));
                if (msg.error.code === 109) {
                    tokenRejected = true; manualClose = true; try { kickWs.close(); } catch {} scheduleReconnect(15_000, true); return;
                }
                continue;
            }
            if (msg.subscribe) {
                console.log('[CENTRIFUGO SUB OK]', JSON.stringify(msg.subscribe));
                continue;
            }
            const pubData = msg.push?.pub?.data ?? msg.pub?.data;
            if (pubData) {
                console.log('[CENTRIFUGO PUSH]', JSON.stringify(pubData).slice(0, 300));
                let d = pubData;
                if (typeof d === 'string') { try { d = JSON.parse(d); } catch { d = null; } }
                if (d && typeof d.data === 'string') { try { d = JSON.parse(d.data); } catch {} }
                const inner = d?.data && typeof d.data === 'object' ? d.data : d;
                const username = inner?.sender?.username || inner?.sender?.slug || inner?.user?.username || d?.sender?.username;
                const content = inner?.content ?? inner?.message ?? d?.content;
                if (username && typeof content === 'string' && content.trim()) {
                    console.log(`[CHAT IN] ${username}: ${content.trim()}`);
                    broadcast({ type: 'chat', username, content: content.trim() });
                    emitChatCommandTrigger(username, content.trim());
                }
            }
        }
    });
    kickWs.on('close', (code) => { if (!manualClose) scheduleReconnect(5000, code === 3500); });
    kickWs.on('error', () => {});
}

loadPersistedOAuth();
scheduleOAuthRefresh();
server.listen(PORT, HOST, () => {
    console.log(`VoodooGirl Kick Bridge + Overlay listening on ${HOST}:${PORT} (chat announcements: ${ACTION_CHAT_MESSAGES ? 'ON' : 'OFF'})`);
    if (ENABLE_VIEWER_WS && VIEWER_WS_TOKEN) new WebSocket(`wss://websockets.kick.com/viewer/v1/connect?token=${encodeURIComponent(VIEWER_WS_TOKEN)}`, { headers: { Origin: 'https://kick.com' } }).on('error', () => {});
    if (currentToken || KICK_COOKIE || KICK_BEARER_TOKEN) connectToKickChat(true);
});