/**
 * kick_bridge.js — Complete Updated Single-File Cloud Kick Bridge
 *   - Embedded Dashboard (/ & /dashboard) with Avatar Scale Slider + Chatter Timeout (default 20m)
 *   - Separate Group Actions vs Single-Avatar Gags + Rat King Boss controls
 *   - Optional action -> Kick chat announcements (POST /api/chat, guarded by ACTION_CHAT_MESSAGES=1)
 *   - 20-second Fishing sequence (!fish / avatar_fish): pull rod, cast, hook, reel & display 1 of 10 fish
 *   - Boss is 3x avatar size (scales with --avatar-scale), patrols floor lane, lunges, says "We are Cooking"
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
const ACTION_CHAT_MESSAGES = process.env.ACTION_CHAT_MESSAGES === '1';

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

// Streamer-adjustable overlay settings (default: 1.0x scale, 20 min inactivity timeout)
let overlaySettings = {
    avatarScale: 1.0,
    idleTimeoutMs: 20 * 60 * 1000
};

// Repo-root static images (exact filenames matching uploaded assets)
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
    .controls-bar { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 14px; align-items: center; }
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
    .trigger-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(124px, 1fr)); gap: 9px; margin-bottom: 10px; }
    .trigger-btn {
      background: var(--panel-alt); border: 1px solid var(--border); border-radius: 10px;
      padding: 11px 8px; color: var(--text); font-weight: 700; font-size: 0.82rem;
      cursor: pointer; display: flex; flex-direction: column; align-items: center; gap: 4px; transition: all 0.14s ease;
    }
    .trigger-btn span.sub { font-size: 0.68rem; font-weight: 500; color: var(--muted); }
    .trigger-btn:hover { border-color: var(--pink); box-shadow: 0 0 16px rgba(255, 42, 133, 0.28); transform: translateY(-2px); }
    .trigger-btn.boss { border-color: rgba(255, 42, 133, 0.75); background: linear-gradient(135deg, rgba(255, 42, 133, 0.22), rgba(40, 10, 30, 0.85)); }
    .trigger-btn.group { border-color: rgba(0, 240, 255, 0.65); background: linear-gradient(135deg, rgba(0, 240, 255, 0.16), rgba(12, 26, 46, 0.88)); }
    .field-row { display: flex; gap: 8px; margin-top: 6px; flex-wrap: wrap; align-items: center; }
    input[type="text"], input[type="password"] {
      flex: 1; min-width: 180px; background: #090b14; border: 1px solid var(--border);
      border-radius: 8px; padding: 9px 12px; color: var(--text); font-size: 0.85rem; outline: none;
    }
    input:focus { border-color: var(--cyan); box-shadow: 0 0 0 2px rgba(0, 240, 255, 0.15); }
    .check-row { display: flex; align-items: center; gap: 8px; font-size: 0.8rem; color: var(--muted); margin-top: 8px; }
    .chat-box {
      height: 600px; overflow-y: auto; background: #090b14; border: 1px solid var(--border);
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
        <span>Single-Avatar Gags · 20s Fishing · Group Chaos · 3× Rat King Boss</span>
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
      <div class="control-group" style="align-items:flex-end; justify-content:center;">
        <button class="btn btn-cyan" id="resetSettingsBtn" type="button">Reset Defaults (1x / 20m)</button>
      </div>
    </section>

    <div class="main-grid">
      <section class="card">
        <div class="section-title">
          <h2>Characters, Boss &amp; Separated Actions</h2>
          <span style="font-size:0.75rem;color:var(--muted);">Group vs Single-Avatar</span>
        </div>

        <div class="stat-label">Target Viewer (optional for single-avatar buttons)</div>
        <div class="field-row" style="margin-bottom:10px;">
          <input type="text" id="targetUserInput" placeholder="Leave blank for 1 active avatar, or enter viewer name" />
        </div>

        <label class="check-row">
          <input type="checkbox" id="postActionToChatCheck" />
          <span>Also announce dashboard triggers as messages in Kick chat</span>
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

        <div class="stat-label">Rat King Boss (3× Scale · Floor Lane)</div>
        <div class="trigger-grid">
          <button class="trigger-btn boss" type="button" data-action="boss_ratking">Drop Rat King<span class="sub">!ratking</span></button>
          <button class="trigger-btn boss" type="button" data-action="boss_attack">Attack Boss<span class="sub">!attack</span></button>
          <button class="trigger-btn boss" type="button" data-action="boss_end">End Boss<span class="sub">boss_end</span></button>
        </div>

        <div class="stat-label">Group Actions (UFO Abducts 1 · Spotlight Tracks 1 · Mass Chaos)</div>
        <div class="trigger-grid">
          <button class="trigger-btn group" type="button" data-action="group_ufo">UFO Abduct<span class="sub">!ufo</span></button>
          <button class="trigger-btn group" type="button" data-action="group_spotlight">Spotlight<span class="sub">!spotlight</span></button>
          <button class="trigger-btn group" type="button" data-action="group_brawl">Mass Brawl<span class="sub">!brawl</span></button>
          <button class="trigger-btn group" type="button" data-action="group_mass_dance">Mass Dance<span class="sub">!massdance</span></button>
          <button class="trigger-btn group" type="button" data-action="group_conga">Conga Line<span class="sub">!conga</span></button>
          <button class="trigger-btn group" type="button" data-action="group_freeze">Freeze Tag<span class="sub">!freeze</span></button>
        </div>

        <div class="stat-label">Single-Avatar Gags &amp; Actions</div>
        <div class="trigger-grid">
          <button class="trigger-btn boss" type="button" data-action="avatar_fish">Fish (20s)<span class="sub">!fish</span></button>
          <button class="trigger-btn" type="button" data-action="avatar_scoot">Scoot (10s)<span class="sub">!scoot</span></button>
          <button class="trigger-btn" type="button" data-action="avatar_poop">Poop &amp; Cover<span class="sub">!poop</span></button>
          <button class="trigger-btn" type="button" data-action="avatar_zoomies">Zoomies<span class="sub">!zoomies</span></button>
          <button class="trigger-btn" type="button" data-action="avatar_slip">Wipeout<span class="sub">!slip</span></button>
          <button class="trigger-btn" type="button" data-action="avatar_fart">Fart &amp; Blame<span class="sub">!fart</span></button>
          <button class="trigger-btn" type="button" data-action="avatar_faint">Drama Faint<span class="sub">!faint</span></button>
          <button class="trigger-btn" type="button" data-action="avatar_shame">Walk of Shame<span class="sub">!shame</span></button>
          <button class="trigger-btn" type="button" data-action="avatar_bonk">Bonk<span class="sub">!bonk</span></button>
          <button class="trigger-btn" type="button" data-action="avatar_yeet">Yeet<span class="sub">!yeet</span></button>
          <button class="trigger-btn" type="button" data-action="avatar_rage">Rage<span class="sub">!rage</span></button>
          <button class="trigger-btn" type="button" data-action="avatar_hug">Hug<span class="sub">!hug</span></button>
          <button class="trigger-btn" type="button" data-action="avatar_hi5">Hi 5<span class="sub">!hi5</span></button>
          <button class="trigger-btn" type="button" data-action="avatar_dance">Dance<span class="sub">!dance</span></button>
          <button class="trigger-btn" type="button" data-action="avatar_jump">Jump<span class="sub">!jump</span></button>
          <button class="trigger-btn" type="button" data-action="avatar_sleep">Sleep<span class="sub">!sleep</span></button>
          <button class="trigger-btn" type="button" data-action="avatar_peek">Peek<span class="sub">!peek</span></button>
          <button class="trigger-btn" type="button" data-action="avatar_flex">Flex<span class="sub">!flex</span></button>
          <button class="trigger-btn" type="button" data-action="avatar_gg">GG<span class="sub">!gg</span></button>
          <button class="trigger-btn" type="button" data-action="sabotage_spin">Spin Wheel<span class="sub">!spin</span></button>
          <button class="trigger-btn" type="button" data-action="start_race">Race<span class="sub">!race</span></button>
          <button class="trigger-btn" type="button" data-action="test_alert">Alert<span class="sub">!alert</span></button>
        </div>

        <div class="stat-label">Admin Secret (required for protected actions)</div>
        <div class="field-row">
          <input type="password" id="adminSecret" placeholder="BRIDGE_TOKEN_SECRET (saved in browser)" />
          <button class="btn" id="saveSecretBtn" type="button">Save</button>
        </div>

        <div class="stat-label">Custom Trigger Payload</div>
        <div class="field-row">
          <input type="text" id="customAction" placeholder="e.g. avatar_fish or group_ufo" />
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
    const timeoutSelect = document.getElementById('idleTimeoutSelect');
    const timeoutVal = document.getElementById('idleTimeoutVal');

    secretInput.value = localStorage.getItem('bridge_secret') || '';
    postActionCheck.checked = localStorage.getItem('post_action_chat') === '1';
    postActionCheck.addEventListener('change', () => {
      localStorage.setItem('post_action_chat', postActionCheck.checked ? '1' : '0');
    });

    const savedScale = Number(localStorage.getItem('overlay_avatar_scale') || '1');
    const savedTimeout = Number(localStorage.getItem('overlay_idle_timeout_ms') ?? String(20 * 60 * 1000));
    scaleSlider.value = String(savedScale);
    timeoutSelect.value = String(savedTimeout);

    function formatTimeoutLabel(ms) {
      if (!ms || Number(ms) <= 0) return 'Never';
      const mins = Math.round(Number(ms) / 60000);
      return mins + ' min';
    }

    function syncControlLabels() {
      scaleVal.textContent = Number(scaleSlider.value).toFixed(2) + 'x';
      timeoutVal.textContent = formatTimeoutLabel(timeoutSelect.value);
    }
    syncControlLabels();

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

    async function pushOverlaySettings(quiet) {
      const avatarScale = Number(scaleSlider.value);
      const idleTimeoutMs = Number(timeoutSelect.value);
      localStorage.setItem('overlay_avatar_scale', String(avatarScale));
      localStorage.setItem('overlay_idle_timeout_ms', String(idleTimeoutMs));
      syncControlLabels();

      const secret = secretInput.value.trim();
      try {
        const res = await fetch('/api/settings', {
          method: 'POST',
          headers: Object.assign({ 'Content-Type': 'application/json' }, secret ? { Authorization: 'Bearer ' + secret } : {}),
          body: JSON.stringify({ avatarScale, idleTimeoutMs })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
        if (!quiet) showToast('Overlay settings updated (' + avatarScale.toFixed(2) + 'x · ' + formatTimeoutLabel(idleTimeoutMs) + ')');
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
    timeoutSelect.addEventListener('change', () => pushOverlaySettings(false));
    document.getElementById('resetSettingsBtn').addEventListener('click', () => {
      scaleSlider.value = '1';
      timeoutSelect.value = String(20 * 60 * 1000);
      pushOverlaySettings(false);
    });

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

        if (data.overlaySettings) {
          if (typeof data.overlaySettings.avatarScale === 'number') scaleSlider.value = String(data.overlaySettings.avatarScale);
          if (typeof data.overlaySettings.idleTimeoutMs === 'number') timeoutSelect.value = String(data.overlaySettings.idleTimeoutMs);
          syncControlLabels();
        }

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
          else if (pkt.type === 'trigger') appendMsg({ sys: true, content: '[TRIGGER] ' + pkt.action + (pkt.targetUser ? (' -> ' + pkt.targetUser) : '') });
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
      const targetUser = targetUserInput.value.trim() || undefined;
      const announceChat = postActionCheck.checked;
      try {
        const res = await fetch('/api/trigger', {
          method: 'POST',
          headers: Object.assign({ 'Content-Type': 'application/json' }, secret ? { Authorization: 'Bearer ' + secret } : {}),
          body: JSON.stringify({ action, source: 'dashboard', targetUser, announceChat })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
        showToast('Fired: ' + action + (targetUser ? (' (' + targetUser + ')') : ''));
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

    .spotlight-beam {
      position: absolute; bottom: 0; left: 50%; width: 260px; height: 92%;
      transform: translateX(-50%); opacity: 0;
      background: radial-gradient(ellipse at 50% 88%, rgba(0, 240, 255, 0.36), rgba(255, 42, 133, 0.14) 48%, transparent 74%);
      clip-path: polygon(34% 0%, 66% 0%, 100% 100%, 0% 100%);
      transition: opacity 0.25s ease; z-index: 5;
    }
    .spotlight-beam.active { opacity: 1; }

    .ufo {
      position: absolute; top: 48px; left: -300px; width: 220px; height: 92px;
      transform: translateX(-50%); opacity: 0;
      transition: left 0.9s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.25s ease;
      z-index: 28; filter: drop-shadow(0 0 22px rgba(0, 240, 255, 0.75));
    }
    .ufo.active { opacity: 1; }
    .ufo-dome {
      width: 96px; height: 48px; margin: 0 auto -14px; border-radius: 96px 96px 0 0;
      background: rgba(0, 240, 255, 0.5); border: 2px solid #fff;
    }
    .ufo-hull {
      width: 220px; height: 42px; border-radius: 999px;
      background: linear-gradient(90deg, #ff2a85, #2b2f55, #00f0ff); border: 2px solid #fff;
    }
    .ufo-beam {
      width: 140px; height: 0; margin: -4px auto 0; opacity: 0;
      background: linear-gradient(180deg, rgba(0, 240, 255, 0.5), rgba(0, 240, 255, 0.08));
      clip-path: polygon(22% 0%, 78% 0%, 100% 100%, 0% 100%);
      transition: height 0.35s ease, opacity 0.25s ease;
    }
    .ufo.beaming .ufo-beam { height: 520px; opacity: 1; }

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

    .boss-bar-hud {
      position: absolute; left: 50%;
      bottom: calc(95px + (78px * var(--avatar-scale) * 3));
      transform: translateX(-50%);
      width: 440px; max-width: 85vw; display: none; flex-direction: column;
      align-items: center; gap: 4px; z-index: 30;
      filter: drop-shadow(0 0 16px rgba(255, 42, 133, 0.55));
    }
    .boss-bar-hud.active { display: flex; }
    .boss-title { font-size: 0.88rem; font-weight: 900; letter-spacing: 0.14em; text-transform: uppercase; color: #fff; text-shadow: 0 0 10px #ff2a85; }
    .boss-bar-wrap { width: 100%; height: 14px; border-radius: 999px; background: rgba(8, 10, 20, 0.92); border: 2px solid #fff; overflow: hidden; }
    .boss-bar-fill { height: 100%; width: 100%; background: linear-gradient(90deg, #ff2a85, #00f0ff); transition: width 0.25s ease; }
    .boss-hp-text { font-size: 0.7rem; font-weight: 800; color: #00f0ff; letter-spacing: 0.06em; }

    .lane { position: absolute; left: 0; right: 0; bottom: 0; height: 220px; z-index: 10; overflow: visible; }

    .boss-walker {
      position: absolute; bottom: 8px; left: 60%;
      display: none; flex-direction: column; align-items: center; gap: 4px;
      z-index: 16; will-change: left, bottom, transform;
    }
    .boss-walker.active { display: flex; }
    .boss-walker.dropping { animation: bossDropIn 0.65s cubic-bezier(0.22, 1.25, 0.36, 1) forwards; }
    .boss-walker.attacking .boss-sprite { animation: bossLunge 0.55s ease-out 2; }
    .boss-walker.hit .boss-sprite { animation: bossHitFlash 0.3s ease; }
    .boss-walker.flip .boss-sprite img { transform: scaleX(-1); }

    .boss-bubble {
      padding: 6px 14px; border-radius: 12px;
      background: rgba(24, 9, 26, 0.95); border: 2px solid #ff2a85;
      color: #ffffff; font-weight: 900; font-size: 0.92rem; letter-spacing: 0.04em;
      white-space: nowrap; box-shadow: 0 0 18px rgba(255, 42, 133, 0.6);
    }
    .boss-sprite {
      width: calc(78px * var(--avatar-scale) * 3);
      height: calc(78px * var(--avatar-scale) * 3);
      display: flex; align-items: center; justify-content: center;
      filter: drop-shadow(0 0 14px rgba(255, 42, 133, 0.55));
    }
    .boss-sprite img { width: 100%; height: 100%; object-fit: contain; display: block; }

    @keyframes bossDropIn {
      0% { transform: translateY(-420px) scale(0.8); opacity: 0; }
      75% { transform: translateY(10px) scale(1.06); opacity: 1; }
      100% { transform: translateY(0) scale(1); opacity: 1; }
    }
    @keyframes bossLunge {
      0% { transform: translateX(0) scale(1); }
      50% { transform: translateX(-46px) scale(1.18); }
      100% { transform: translateX(0) scale(1); }
    }
    @keyframes bossHitFlash { 0% { filter: brightness(2.5); } 100% { filter: brightness(1); } }

    .avatar {
      position: absolute; bottom: 10px; left: -140px;
      display: flex; flex-direction: column; align-items: center; gap: 3px;
      will-change: transform, left, bottom;
    }
    .bubble {
      max-width: 260px; padding: 5px 10px; border-radius: 10px;
      background: rgba(10, 13, 26, 0.92); border: 1px solid rgba(0, 240, 255, 0.75);
      color: #eef2ff; font-size: 0.75rem; line-height: 1.25; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .sprite {
      position: relative;
      width: calc(78px * var(--avatar-scale));
      height: calc(78px * var(--avatar-scale));
      display: flex; align-items: center; justify-content: center;
      filter: drop-shadow(0 0 10px rgba(0, 240, 255, 0.45));
      animation: walkBob 0.52s ease-in-out infinite alternate;
    }
    .sprite img { width: 100%; height: 100%; object-fit: contain; display: block; }

    .avatar.char-frank .sprite img,
    .avatar.char-doll .sprite img,
    .avatar.char-cat .sprite img { mix-blend-mode: screen; filter: contrast(1.08); }
    .avatar.flip .sprite img { transform: scaleX(-1); }

    .nameplate {
      padding: 2px 8px; border-radius: 999px; background: rgba(7, 8, 15, 0.9);
      border: 1px solid rgba(255, 42, 133, 0.8); color: #00f0ff; font-size: 0.7rem; font-weight: 800; white-space: nowrap;
    }
    .role-badge { color: #ff2a85; margin-left: 4px; font-size: 0.62rem; text-transform: uppercase; }

    /* Fishing rod + line + bobber + caught fish card */
    .fish-rod {
      position: absolute; top: -18px; right: -26px;
      font-size: calc(34px * var(--avatar-scale));
      transform-origin: bottom left; transform: rotate(22deg);
      transition: transform 0.35s ease; z-index: 20;
      filter: drop-shadow(0 0 8px rgba(0, 240, 255, 0.6));
    }
    .avatar.fishing-cast .fish-rod { transform: rotate(-42deg); }
    .avatar.fishing-reel .fish-rod { animation: rodReel 0.25s ease-in-out infinite alternate; }
    @keyframes rodReel { from { transform: rotate(-10deg); } to { transform: rotate(-56deg); } }

    .fish-bobber {
      position: absolute; bottom: 8px; width: 120px; height: 34px;
      display: flex; align-items: center; gap: 6px; z-index: 14;
      font-size: 22px; pointer-events: none;
    }
    .fish-line {
      height: 2px; flex: 1;
      background: linear-gradient(90deg, rgba(0, 240, 255, 0.9), rgba(255, 255, 255, 0.6));
    }
    .catch-card {
      position: absolute; bottom: calc(112px * var(--avatar-scale)); left: 50%;
      transform: translateX(-50%) scale(0.85);
      padding: 8px 14px; border-radius: 14px;
      background: rgba(10, 14, 28, 0.95); border: 2px solid #00ff9d;
      color: #fff; font-weight: 800; font-size: 0.85rem; white-space: nowrap;
      box-shadow: 0 0 22px rgba(0, 255, 157, 0.45);
      z-index: 32; animation: catchPop 0.45s ease forwards;
    }
    @keyframes catchPop {
      0% { transform: translateX(-50%) translateY(18px) scale(0.7); opacity: 0; }
      100% { transform: translateX(-50%) translateY(0) scale(1); opacity: 1; }
    }

    .poop-pile {
      position: absolute; bottom: 8px; font-size: 26px; z-index: 9;
      filter: drop-shadow(0 0 6px rgba(0, 0, 0, 0.65));
      transition: transform 0.35s ease, opacity 0.35s ease;
    }
    .poop-pile.covered { transform: scale(0.2) translateY(10px); opacity: 0; }

    .avatar.anim-scoot .sprite { animation: floorScootDrag 0.5s ease-in-out 20; }
    @keyframes floorScootDrag {
      0% { transform: translateY(14px) scaleY(0.68) scaleX(1.18) rotate(-6deg); }
      50% { transform: translateY(16px) translateX(28px) scaleY(0.64) scaleX(1.22) rotate(4deg); }
      100% { transform: translateY(14px) scaleY(0.68) scaleX(1.18) rotate(-6deg); }
    }
    .avatar.anim-poop .sprite { animation: poopSquatCover 4.2s ease-in-out 1; }
    @keyframes poopSquatCover {
      0%   { transform: translateY(0) scale(1); }
      18%  { transform: translateY(18px) scaleY(0.62) scaleX(1.22); }
      42%  { transform: translateY(16px) scaleY(0.66) scaleX(1.18); }
      58%  { transform: translateX(-18px) rotate(-14deg); }
      74%  { transform: translateX(18px) rotate(14deg); }
      88%  { transform: translateY(12px) rotate(-6deg); }
      100% { transform: translateY(0) scale(1); }
    }
    .avatar.zoomies .sprite { animation: zoomieSpin 0.22s linear infinite; }
    @keyframes zoomieSpin {
      0% { transform: scale(1.18) rotate(-14deg); }
      50% { transform: scale(1.24) rotate(14deg); }
      100% { transform: scale(1.18) rotate(-14deg); }
    }
    .avatar.anim-ufo-abduct .sprite { animation: ufoPullUp 2.6s ease-in-out 1 forwards; }
    @keyframes ufoPullUp {
      0%   { transform: translateY(0) scale(1); opacity: 1; }
      38%  { transform: translateY(-290px) scale(0.55) rotate(24deg); opacity: 0.9; }
      52%  { transform: translateY(-330px) scale(0.15) rotate(45deg); opacity: 0; }
      68%  { transform: translateY(-290px) scale(0.6) rotate(12deg); opacity: 0.9; }
      100% { transform: translateY(0) scale(1) rotate(0deg); opacity: 1; }
    }
    .avatar.anim-slip .sprite  { animation: slipWipeout 0.7s ease-out 3; }
    .avatar.anim-fart .sprite  { animation: fartRecoil 0.45s ease-out 6; }
    .avatar.anim-faint .sprite { animation: dramaFaint 3.4s ease-in-out 1; }
    .avatar.anim-shame .sprite { animation: shameShuffle 0.6s ease-in-out 8; }
    .avatar.anim-freeze .sprite { animation: none; transform: scale(1.06); }
    .avatar.anim-brawl .sprite { animation: brawlClobber 0.25s ease-in-out 8; }
    .avatar.anim-wave .sprite { animation: waveSpin 0.7s ease-in-out 3; }
    .avatar.anim-dance .sprite { animation: danceHop 0.32s ease-in-out 6; }
    .avatar.anim-jump .sprite { animation: jumpHigh 0.55s ease-out 3; }
    .avatar.anim-spin .sprite { animation: spinWheel 0.75s linear 3; }
    .avatar.anim-hug .sprite { animation: hugSqueeze 0.55s ease-in-out 3; }
    .avatar.anim-hi5 .sprite { animation: hi5Slap 0.4s ease-out 3; }
    .avatar.anim-bonk .sprite { animation: bonkDrop 0.35s ease-in 3; }
    .avatar.anim-yeet .sprite { animation: yeetLaunch 0.65s ease-out 2; }
    .avatar.anim-flex .sprite { animation: flexPump 0.5s ease-in-out 3; }
    .avatar.anim-sleep .sprite { animation: sleepDroop 1.4s ease-in-out 2; }
    .avatar.anim-peek .sprite { animation: peekPop 0.5s ease-out 3; }
    .avatar.anim-rage .sprite { animation: rageShake 0.14s linear 12; }

    @keyframes slipWipeout  { 0% { transform: rotate(0); } 50% { transform: translateY(14px) rotate(-78deg); } 100% { transform: rotate(0); } }
    @keyframes fartRecoil   { 0%, 100% { transform: translateX(0) scale(1); } 50% { transform: translateX(-14px) scale(1.16, 0.88); } }
    @keyframes dramaFaint   { 0% { transform: rotate(0); } 20%, 75% { transform: translateY(22px) rotate(-88deg); opacity: 0.75; } 100% { transform: translateY(0) rotate(0); opacity: 1; } }
    @keyframes shameShuffle { 0%, 100% { transform: translateY(10px) rotate(-6deg); } 50% { transform: translateY(14px) rotate(-10deg); } }
    @keyframes brawlClobber { 0%, 100% { transform: translateX(-18px) rotate(-14deg) scale(1.15); } 50% { transform: translateX(18px) rotate(14deg) scale(1.2); } }
    @keyframes walkBob { from { transform: translateY(0) rotate(-3deg); } to { transform: translateY(-7px) rotate(3deg); } }
    @keyframes waveSpin { 0%, 100% { transform: rotate(0) scale(1); } 50% { transform: rotate(22deg) scale(1.16); } }
    @keyframes danceHop { 0%, 100% { transform: translateY(0) scaleX(1.06); } 50% { transform: translateY(-18px) scaleX(0.94); } }
    @keyframes jumpHigh { 0% { transform: translateY(0); } 45% { transform: translateY(-48px); } 100% { transform: translateY(0); } }
    @keyframes spinWheel { from { transform: rotate(0) scale(1.14); } to { transform: rotate(360deg) scale(1.14); } }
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
  <div class="stage" id="stage">
    <div class="spotlight-beam" id="spotlightBeam"></div>
    <div class="ufo" id="ufo">
      <div class="ufo-dome"></div>
      <div class="ufo-hull"></div>
      <div class="ufo-beam"></div>
    </div>
    <div class="action-banner" id="actionBanner"><span class="tag">ACTION</span><span id="actionLabel">READY</span></div>

    <div class="boss-bar-hud" id="bossBarHud">
      <div class="boss-title">BOSS: RAT KING (3×)</div>
      <div class="boss-bar-wrap"><div class="boss-bar-fill" id="bossBarFill"></div></div>
      <div class="boss-hp-text" id="bossHpText">500 / 500 HP · TYPE !attack</div>
    </div>

    <div class="lane" id="lane">
      <div class="boss-walker" id="bossWalker">
        <div class="boss-bubble" id="bossBubble">We are Cooking</div>
        <div class="boss-sprite" id="bossSprite"></div>
      </div>
    </div>
  </div>

  <script>
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = proto + '//' + location.host;
    const lane = document.getElementById('lane');
    const banner = document.getElementById('actionBanner');
    const actionLabel = document.getElementById('actionLabel');
    const spotlightBeam = document.getElementById('spotlightBeam');
    const ufoEl = document.getElementById('ufo');

    const bossBarHud = document.getElementById('bossBarHud');
    const bossBarFill = document.getElementById('bossBarFill');
    const bossHpText = document.getElementById('bossHpText');
    const bossWalker = document.getElementById('bossWalker');
    const bossBubble = document.getElementById('bossBubble');
    const bossSprite = document.getElementById('bossSprite');

    const CHARACTER_IMAGES = {
      cat:    '/cat.jpg',
      plug:   '/plug.png',
      bat:    '/bat.png',
      frank:  '/frank.jpg',
      doll:   '/doll.jpg',
      reaper: '/reaper.png'
    };
    const RAT_KING_IMAGE = '/ratking.png';
    bossSprite.innerHTML = '<img src="' + RAT_KING_IMAGE + '" alt="Rat King" />';

    const FISH_POOL = [
      { emoji: '🐟', name: 'Neon Carp',        rarity: 'Common' },
      { emoji: '🐠', name: 'Glitter Trout',     rarity: 'Common' },
      { emoji: '🐡', name: 'Swamp Puffer',      rarity: 'Uncommon' },
      { emoji: '🦈', name: 'Pocket Shark',      rarity: 'Rare' },
      { emoji: '🦑', name: 'Cyber Squid',       rarity: 'Rare' },
      { emoji: '🐙', name: 'Disco Octopus',     rarity: 'Epic' },
      { emoji: '🦀', name: 'Radio Crab',        rarity: 'Uncommon' },
      { emoji: '🥾', name: 'Boot of Shame',     rarity: 'Trash' },
      { emoji: '🦆', name: 'Rubber Duckfish',   rarity: 'Mythic' },
      { emoji: '👑', name: 'Rat King Sardine',  rarity: 'Legendary' }
    ];

    const CHARACTER_LIST = ['cat', 'plug', 'bat', 'frank', 'doll', 'reaper'];
    const CHAR_CLASSES = ['char-cat', 'char-plug', 'char-bat', 'char-frank', 'char-doll', 'char-reaper'];
    const ANIM_CLASSES = [
      'anim-wave', 'anim-dance', 'anim-jump', 'anim-spin', 'anim-scoot',
      'anim-poop', 'anim-slip', 'anim-fart', 'anim-faint', 'anim-shame',
      'anim-freeze', 'anim-hug', 'anim-hi5', 'anim-bonk', 'anim-yeet',
      'anim-flex', 'anim-sleep', 'anim-peek', 'anim-rage', 'anim-ufo-abduct', 'anim-brawl'
    ];
    const GROUP_ACTIONS = new Set([
      'group_ufo', 'group_spotlight', 'group_brawl', 'group_mass_dance', 'group_conga', 'group_freeze'
    ]);
    const ACTION_DURATIONS = {
      avatar_scoot: 10000,
      avatar_poop: 4200,
      avatar_zoomies: 6500,
      avatar_faint: 3400,
      avatar_shame: 5000,
      avatar_fart: 3200,
      avatar_slip: 2200
    };

    let overlayConfig = { avatarScale: 1.0, idleTimeoutMs: 20 * 60 * 1000 };

    function applyOverlaySettings(next) {
      if (!next || typeof next !== 'object') return;
      if (typeof next.avatarScale === 'number' && !Number.isNaN(next.avatarScale)) {
        overlayConfig.avatarScale = Math.max(0.6, Math.min(2.2, next.avatarScale));
        document.documentElement.style.setProperty('--avatar-scale', String(overlayConfig.avatarScale));
      }
      if (typeof next.idleTimeoutMs === 'number' && !Number.isNaN(next.idleTimeoutMs)) {
        overlayConfig.idleTimeoutMs = Math.max(0, next.idleTimeoutMs);
      }
    }

    const avatarsByUser = new Map();
    let lastActiveUserKey = null;
    let bannerTimer = null;
    let bossBubbleTimer = null;
    let freezeUntil = 0;
    let spotlightTarget = null;
    let spotlightUntil = 0;
    let ufoBusy = false;

    let bossActive = false;
    let bossHp = 500;
    const BOSS_MAX_HP = 500;
    let bossX = 900;
    let bossDir = -1;
    const BOSS_SPEED = 64;

    function showActionBanner(action, source) {
      actionLabel.textContent = source ? (action + ' · ' + source) : action;
      banner.classList.add('show');
      if (bannerTimer) clearTimeout(bannerTimer);
      bannerTimer = setTimeout(() => banner.classList.remove('show'), 4500);
    }

    function sayBossCatchphrase(line) {
      bossBubble.textContent = line || 'We are Cooking';
      bossBubble.style.display = 'block';
      if (bossBubbleTimer) clearTimeout(bossBubbleTimer);
      bossBubbleTimer = setTimeout(() => { bossBubble.textContent = 'We are Cooking'; }, 4200);
    }

    function updateBossHud() {
      const pct = Math.max(0, Math.min(100, (bossHp / BOSS_MAX_HP) * 100));
      bossBarFill.style.width = pct + '%';
      bossHpText.textContent = bossHp + ' / ' + BOSS_MAX_HP + ' HP · TYPE !attack';
    }

    function dropRatKingBoss() {
      bossActive = true;
      bossHp = BOSS_MAX_HP;
      const width = window.innerWidth || 1920;
      const bossW = 78 * overlayConfig.avatarScale * 3;
      bossX = Math.max(40, Math.min(width - bossW - 40, width * 0.62));
      bossDir = -1;
      updateBossHud();
      bossBarHud.classList.add('active');
      bossWalker.classList.add('active');
      bossWalker.classList.remove('dropping');
      void bossWalker.offsetWidth;
      bossWalker.classList.add('dropping');
      sayBossCatchphrase('We are Cooking');
      showActionBanner('RAT KING (3×) DROPPED · We are Cooking', 'boss');
    }

    function endRatKingBoss(msg) {
      bossActive = false;
      bossBarHud.classList.remove('active');
      bossWalker.classList.remove('active', 'dropping', 'attacking', 'hit');
      showActionBanner(msg || 'BOSS ENDED', 'boss');
    }

    function triggerBossAttack(attacker) {
      if (!bossActive) dropRatKingBoss();
      const dmg = 45 + Math.floor(Math.random() * 45);
      bossHp = Math.max(0, bossHp - dmg);
      updateBossHud();
      sayBossCatchphrase('We are Cooking');
      bossWalker.classList.remove('attacking', 'hit');
      void bossWalker.offsetWidth;
      bossWalker.classList.add('attacking', 'hit');
      showActionBanner('RAT KING: We are Cooking (-' + dmg + ' HP)', attacker || 'boss');
      if (bossHp <= 0) setTimeout(() => endRatKingBoss('RAT KING DEFEATED!'), 1000);
    }

    function pickCharacter(username) {
      let hash = 0;
      const s = String(username || 'viewer');
      for (let i = 0; i < s.length; i++) hash = (hash * 31 + s.charCodeAt(i)) >>> 0;
      return CHARACTER_LIST[hash % CHARACTER_LIST.length];
    }

    function renderSprite(charKey) {
      const src = CHARACTER_IMAGES[charKey] || CHARACTER_IMAGES.cat;
      return '<img src="' + src + '" alt="' + charKey + '" />';
    }

    function spawnOrUpdateAvatar(username, text, forcedChar) {
      const rawName = String(username || 'viewer');
      const key = rawName.toLowerCase();
      let entry = avatarsByUser.get(key);
      const charKey = (forcedChar && CHARACTER_IMAGES[forcedChar]) ? forcedChar : (entry ? entry.charKey : pickCharacter(rawName));

      if (!entry) {
        const el = document.createElement('div');
        el.className = 'avatar char-' + charKey;
        const bubble = document.createElement('div');
        bubble.className = 'bubble';
        const sprite = document.createElement('div');
        sprite.className = 'sprite';
        sprite.innerHTML = renderSprite(charKey);
        const nameplate = document.createElement('div');
        nameplate.className = 'nameplate';
        const nm = document.createElement('span');
        nm.textContent = rawName;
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
        const speed = 42 + Math.random() * 26;
        const startX = direction === 1 ? -110 : ((window.innerWidth || 1920) + 40);
        entry = {
          key, el, bubble, sprite, role, charKey,
          x: startX, y: 10, direction, speed,
          zoomiesUntil: 0, zoomieTargetX: startX, zoomieTargetY: 10, zoomieNextSwitch: 0,
          fishingUntil: 0, bubbleTimer: null, actionTimer: null, lastActive: Date.now()
        };
        avatarsByUser.set(key, entry);

        if (avatarsByUser.size > 24) {
          const oldestKey = avatarsByUser.keys().next().value;
          const oldest = avatarsByUser.get(oldestKey);
          if (oldest) oldest.el.remove();
          avatarsByUser.delete(oldestKey);
        }
      } else if (forcedChar && CHARACTER_IMAGES[forcedChar]) {
        entry.charKey = forcedChar;
        entry.el.classList.remove(...CHAR_CLASSES);
        entry.el.classList.add('char-' + forcedChar);
        entry.sprite.innerHTML = renderSprite(forcedChar);
        entry.role.textContent = forcedChar;
      }

      entry.lastActive = Date.now();
      lastActiveUserKey = key;
      if (text) {
        entry.bubble.textContent = text;
        entry.bubble.style.display = 'block';
        if (entry.bubbleTimer) clearTimeout(entry.bubbleTimer);
        entry.bubbleTimer = setTimeout(() => { entry.bubble.style.display = 'none'; }, 5500);
      }
      return entry;
    }

    function pickRandomAvatar() {
      const entries = Array.from(avatarsByUser.values());
      if (entries.length === 0) return spawnOrUpdateAvatar('voodoogirl', 'Picked!', 'cat');
      return entries[Math.floor(Math.random() * entries.length)];
    }

    function resolveSingleTarget(source, targetUser) {
      if (targetUser) return spawnOrUpdateAvatar(targetUser, null, null);
      if (source && String(source).startsWith('chat:')) return spawnOrUpdateAvatar(String(source).slice(5), null, null);
      if (lastActiveUserKey && avatarsByUser.has(lastActiveUserKey)) return avatarsByUser.get(lastActiveUserKey);
      if (avatarsByUser.size > 0) return avatarsByUser.values().next().value;
      return spawnOrUpdateAvatar('voodoogirl', null, 'cat');
    }

    // 20-second fishing gag: pull rod -> cast -> bite/reel -> show 1 of 10 fish
    function startFishingAction(entry, source, forcedFish) {
      const fish = forcedFish || FISH_POOL[Math.floor(Math.random() * FISH_POOL.length)];
      const angler = entry.el.querySelector('.nameplate span').textContent;
      const now = performance.now();

      if (entry.actionTimer) clearTimeout(entry.actionTimer);
      entry.fishingUntil = now + 20000;
      entry.el.classList.remove(...ANIM_CLASSES, 'fishing-cast', 'fishing-reel');

      const rod = document.createElement('div');
      rod.className = 'fish-rod';
      rod.textContent = '🎣';
      entry.sprite.appendChild(rod);

      const bobber = document.createElement('div');
      bobber.className = 'fish-bobber';
      const line = document.createElement('div');
      line.className = 'fish-line';
      const floatIcon = document.createElement('span');
      floatIcon.textContent = '🔴';
      bobber.appendChild(line);
      bobber.appendChild(floatIcon);

      entry.bubble.textContent = 'Pulling out rod...';
      entry.bubble.style.display = 'block';
      showActionBanner('FISHING (20s): ' + angler, source || 'fish');

      // 4s: Cast line
      const t1 = setTimeout(() => {
        entry.el.classList.add('fishing-cast');
        entry.bubble.textContent = 'Casting line...';
        const dirSign = entry.direction >= 0 ? 1 : -1;
        bobber.style.left = (entry.x + (dirSign === 1 ? 74 : -118)) + 'px';
        lane.appendChild(bobber);
      }, 4000);

      // 12s: Hooked & reeling
      const t2 = setTimeout(() => {
        floatIcon.textContent = '⚡';
        entry.el.classList.remove('fishing-cast');
        entry.el.classList.add('fishing-reel');
        entry.bubble.textContent = 'BITE! Reeling in!!';
      }, 12000);

      // 16s: Land & show 1 of 10 fish
      const t3 = setTimeout(() => {
        floatIcon.textContent = fish.emoji;
        entry.bubble.textContent = 'CAUGHT: ' + fish.emoji + ' ' + fish.name + '!';
        const card = document.createElement('div');
        card.className = 'catch-card';
        card.textContent = fish.emoji + ' ' + fish.name + ' (' + fish.rarity + ')';
        entry.el.appendChild(card);
        showActionBanner(angler + ' caught ' + fish.emoji + ' ' + fish.name, 'fish');
        setTimeout(() => card.remove(), 4000);
      }, 16000);

      // 20s: Clean up
      const t4 = setTimeout(() => {
        rod.remove();
        bobber.remove();
        entry.el.classList.remove('fishing-cast', 'fishing-reel');
        entry.bubble.style.display = 'none';
        entry.fishingUntil = 0;
      }, 20000);

      entry.actionTimer = () => {
        clearTimeout(t1); clearTimeout(t2); clearTimeout(t3); clearTimeout(t4);
        rod.remove(); bobber.remove();
        entry.el.classList.remove('fishing-cast', 'fishing-reel');
      };
    }

    function spawnPoopAndCover(entry) {
      const pile = document.createElement('div');
      pile.className = 'poop-pile';
      pile.textContent = '💩';
      pile.style.left = Math.max(12, entry.x + 24) + 'px';
      lane.appendChild(pile);
      setTimeout(() => pile.classList.add('covered'), 2600);
      setTimeout(() => pile.remove(), 3900);
    }

    function runTimedAction(entry, actionName, animClass, bubbleText) {
      if (typeof entry.actionTimer === 'function') entry.actionTimer();
      else if (entry.actionTimer) clearTimeout(entry.actionTimer);
      entry.el.classList.remove(...ANIM_CLASSES);
      void entry.el.offsetWidth;
      if (animClass) entry.el.classList.add(animClass);

      if (bubbleText) {
        entry.bubble.textContent = bubbleText;
        entry.bubble.style.display = 'block';
      }
      if (actionName === 'avatar_poop') spawnPoopAndCover(entry);

      const duration = ACTION_DURATIONS[actionName] || 2400;
      entry.actionTimer = setTimeout(() => {
        entry.el.classList.remove(...ANIM_CLASSES);
        entry.bubble.style.display = 'none';
      }, duration);
    }

    function triggerGroupAction(action, source) {
      const entries = Array.from(avatarsByUser.values());
      if (entries.length === 0) entries.push(spawnOrUpdateAvatar('voodoogirl', 'Here!', 'cat'));

      if (action === 'group_ufo') {
        if (ufoBusy) return;
        ufoBusy = true;
        const target = pickRandomAvatar();
        const targetName = target.el.querySelector('.nameplate span').textContent;
        const width = window.innerWidth || 1920;
        const abductX = Math.max(120, Math.min(width - 120, target.x + (39 * overlayConfig.avatarScale)));

        target.bubble.textContent = 'WAIT NO—!!';
        target.bubble.style.display = 'block';
        ufoEl.classList.remove('beaming');
        ufoEl.style.left = '-300px';
        ufoEl.classList.add('active');
        void ufoEl.offsetWidth;

        ufoEl.style.left = abductX + 'px';
        showActionBanner('UFO ABDUCTING ' + targetName.toUpperCase(), source || 'ufo');

        setTimeout(() => {
          ufoEl.classList.add('beaming');
          target.el.classList.remove(...ANIM_CLASSES);
          void target.el.offsetWidth;
          target.el.classList.add('anim-ufo-abduct');
        }, 900);

        setTimeout(() => {
          ufoEl.classList.remove('beaming');
          target.el.classList.remove('anim-ufo-abduct');
          target.bubble.textContent = 'What just happened?';
        }, 3550);

        setTimeout(() => { ufoEl.style.left = (width + 360) + 'px'; }, 3800);
        setTimeout(() => {
          ufoEl.classList.remove('active');
          ufoEl.style.left = '-300px';
          ufoBusy = false;
        }, 4800);
        return;
      }

      if (action === 'group_spotlight') {
        spotlightTarget = pickRandomAvatar();
        spotlightUntil = Date.now() + 5500;
        const targetName = spotlightTarget.el.querySelector('.nameplate span').textContent;
        spotlightBeam.classList.add('active');
        runTimedAction(spotlightTarget, 'group_spotlight', 'anim-wave', 'SPOTLIGHT!');
        showActionBanner('SPOTLIGHT: ' + targetName.toUpperCase(), source || 'spotlight');
        return;
      }

      if (action === 'group_brawl') {
        for (const e of entries) runTimedAction(e, action, 'anim-brawl', 'BRAWL!');
        showActionBanner('GROUP: MASS BRAWL', source || 'group');
        return;
      }
      if (action === 'group_mass_dance') {
        for (const e of entries) runTimedAction(e, action, 'anim-dance', 'DANCE!');
        showActionBanner('GROUP: MASS DANCE', source || 'group');
        return;
      }
      if (action === 'group_conga') {
        for (const e of entries) runTimedAction(e, action, 'anim-jump', 'CONGA!');
        showActionBanner('GROUP: CONGA LINE', source || 'group');
        return;
      }
      if (action === 'group_freeze') {
        freezeUntil = Date.now() + 3500;
        for (const e of entries) runTimedAction(e, action, 'anim-freeze', 'FROZEN!');
        showActionBanner('GROUP: FREEZE TAG', source || 'group');
      }
    }

    function triggerAvatarAnim(action, source, targetUser, data) {
      const a = String(action || '').toLowerCase();

      if (a.startsWith('spawn_')) {
        const ch = a.replace('spawn_', '');
        const entry = resolveSingleTarget(source, targetUser);
        spawnOrUpdateAvatar(entry.el.querySelector('.nameplate span').textContent, ch.toUpperCase() + ' joined!', ch);
        showActionBanner(ch.toUpperCase() + ' SPAWNED', source || 'trigger');
        return;
      }
      if (a === 'boss_ratking' || a === 'boss_start') { dropRatKingBoss(); return; }
      if (a === 'boss_attack') { triggerBossAttack(source); return; }
      if (a === 'boss_end') { endRatKingBoss('BOSS ENDED'); return; }

      if (GROUP_ACTIONS.has(a)) { triggerGroupAction(a, source); return; }

      const target = resolveSingleTarget(source, targetUser);
      if (a === 'avatar_fish' || a === 'fish') {
        startFishingAction(target, source, data?.fish || null);
        return;
      }
      if (a.includes('zoomie')) {
        target.zoomiesUntil = performance.now() + ACTION_DURATIONS.avatar_zoomies;
        target.zoomieNextSwitch = 0;
        target.el.classList.add('zoomies');
        target.bubble.textContent = 'ZOOMIES!!';
        target.bubble.style.display = 'block';
        showActionBanner('ZOOMIES', source || 'single');
        return;
      }

      const map = {
        avatar_scoot: { cls: 'anim-scoot', bubble: 'Floor drag!' },
        avatar_poop:  { cls: 'anim-poop',  bubble: 'Uh oh... *covers up*' },
        avatar_slip:  { cls: 'anim-slip',  bubble: 'WHOOPS!' },
        avatar_fart:  { cls: 'anim-fart',  bubble: 'Wasn’t me 👉' },
        avatar_faint: { cls: 'anim-faint', bubble: '*dies dramatically*' },
        avatar_shame: { cls: 'anim-shame', bubble: 'I know what I did.' },
        avatar_bonk:  { cls: 'anim-bonk',  bubble: 'BONK!' },
        avatar_yeet:  { cls: 'anim-yeet',  bubble: 'YEET!' },
        avatar_rage:  { cls: 'anim-rage',  bubble: 'MALDING' },
        avatar_hug:   { cls: 'anim-hug',   bubble: 'Come here!' },
        avatar_hi5:   { cls: 'anim-hi5',   bubble: '✋' },
        avatar_dance: { cls: 'anim-dance', bubble: 'Groovin’' },
        avatar_jump:  { cls: 'anim-jump',  bubble: 'Boing!' },
        avatar_sleep: { cls: 'anim-sleep', bubble: 'zZz...' },
        avatar_peek:  { cls: 'anim-peek',  bubble: '👀' },
        avatar_flex:  { cls: 'anim-flex',  bubble: '💪' },
        avatar_gg:    { cls: 'anim-wave',  bubble: 'GGs!' }
      };
      const cfg = map[a] || { cls: 'anim-wave', bubble: a };
      runTimedAction(target, a, cfg.cls, cfg.bubble);
      showActionBanner(action, source || 'single');
    }

    let lastFrame = performance.now();
    function tick(now) {
      const dt = Math.min(0.1, (now - lastFrame) / 1000);
      lastFrame = now;
      const width = window.innerWidth || 1920;
      const height = window.innerHeight || 1080;
      const wallNow = Date.now();
      const frozen = wallNow < freezeUntil;

      if (bossActive && !frozen) {
        const bossW = 78 * overlayConfig.avatarScale * 3;
        bossX += bossDir * BOSS_SPEED * dt;
        if (bossX < 40) { bossX = 40; bossDir = 1; }
        if (bossX > width - bossW - 40) { bossX = width - bossW - 40; bossDir = -1; }
        bossWalker.style.left = bossX + 'px';
        bossWalker.classList.toggle('flip', bossDir === 1);
      }

      for (const [key, entry] of avatarsByUser.entries()) {
        if (overlayConfig.idleTimeoutMs > 0 && (wallNow - entry.lastActive > overlayConfig.idleTimeoutMs)) {
          entry.el.remove();
          avatarsByUser.delete(key);
          if (lastActiveUserKey === key) lastActiveUserKey = null;
          continue;
        }
        if (frozen || entry.fishingUntil > now) continue;

        if (entry.zoomiesUntil > now) {
          if (now >= entry.zoomieNextSwitch) {
            entry.zoomieTargetX = 40 + Math.random() * Math.max(120, width - 180);
            entry.zoomieTargetY = 10 + Math.random() * Math.max(120, height - 290);
            entry.zoomieNextSwitch = now + 260 + Math.random() * 240;
          }
          const dx = entry.zoomieTargetX - entry.x;
          const dy = entry.zoomieTargetY - entry.y;
          entry.x += dx * Math.min(1, dt * 7.5);
          entry.y += dy * Math.min(1, dt * 7.5);
          entry.el.classList.toggle('flip', dx < 0);
          entry.el.style.left = entry.x + 'px';
          entry.el.style.bottom = entry.y + 'px';
        } else {
          if (entry.el.classList.contains('zoomies')) {
            entry.el.classList.remove('zoomies');
            entry.y = 10;
            entry.el.style.bottom = '10px';
          }
          entry.x += entry.direction * entry.speed * dt;
          if (entry.direction === 1 && entry.x > width + 120) entry.x = -120;
          if (entry.direction === -1 && entry.x < -140) entry.x = width + 120;
          entry.el.style.left = entry.x + 'px';
        }
      }

      if (spotlightTarget && wallNow < spotlightUntil && avatarsByUser.has(spotlightTarget.key)) {
        spotlightBeam.style.left = (spotlightTarget.x + (39 * overlayConfig.avatarScale)) + 'px';
      } else if (spotlightBeam.classList.contains('active')) {
        spotlightBeam.classList.remove('active');
        spotlightTarget = null;
      }

      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);

    function connect() {
      const ws = new WebSocket(wsUrl);
      ws.onmessage = (evt) => {
        try {
          const pkt = JSON.parse(evt.data);
          if (pkt.type === 'settings') applyOverlaySettings(pkt.settings);
          else if (pkt.type === 'chat') spawnOrUpdateAvatar(pkt.username, pkt.content);
          else if (pkt.type === 'trigger') triggerAvatarAnim(pkt.action, pkt.source || 'trigger', pkt.targetUser, pkt.data);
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
      spawnOrUpdateAvatar('Doll', 'Pinned!', 'doll');
      spawnOrUpdateAvatar('Reaper', 'Ready.', 'reaper');
      dropRatKingBoss();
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
// HTTP + WEBSOCKET SERVER + CHAT ACTION MESSAGING
// ─────────────────────────────────────────────────────────────────────────────
const clients = new Set();

function broadcast(payload) {
    const json = JSON.stringify(payload);
    for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) client.send(json);
    }
}

const FISH_NAMES = [
    '🐟 Neon Carp', '🐠 Glitter Trout', '🐡 Swamp Puffer', '🦈 Pocket Shark',
    '🦑 Cyber Squid', '🐙 Disco Octopus', '🦀 Radio Crab', '🥾 Boot of Shame',
    '🦆 Rubber Duckfish', '👑 Rat King Sardine'
];

const CHAT_COMMAND_TRIGGERS = {
    '!cat': 'spawn_cat',
    '!plug': 'spawn_plug',
    '!bat': 'spawn_bat',
    '!frank': 'spawn_frank',
    '!doll': 'spawn_doll',
    '!reaper': 'spawn_reaper',
    '!ratking': 'boss_ratking',
    '!boss': 'boss_ratking',
    '!attack': 'boss_attack',
    '!hit': 'boss_attack',
    '!ufo': 'group_ufo',
    '!spotlight': 'group_spotlight',
    '!brawl': 'group_brawl',
    '!massdance': 'group_mass_dance',
    '!conga': 'group_conga',
    '!freeze': 'group_freeze',
    '!fish': 'avatar_fish',
    '!scoot': 'avatar_scoot',
    '!poop': 'avatar_poop',
    '!zoomies': 'avatar_zoomies',
    '!slip': 'avatar_slip',
    '!fart': 'avatar_fart',
    '!faint': 'avatar_faint',
    '!shame': 'avatar_shame',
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

async function postKickChatMessage(content, type = 'bot') {
    let accessToken = await getValidKickAccessToken();
    if (!accessToken || !broadcasterUserId) return false;
    const payload = { broadcaster_user_id: broadcasterUserId, content: String(content).slice(0, 500), type };
    let res = await fetch('https://api.kick.com/public/v1/chat', {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    });
    if (res.status === 401 && (await refreshKickOAuthToken())) {
        accessToken = oauthState.accessToken;
        res = await fetch('https://api.kick.com/public/v1/chat', {
            method: 'POST',
            headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
    }
    return res.ok;
}

function formatActionChatLine(action, source, targetUser, extra) {
    const actor = targetUser || (source && String(source).startsWith('chat:') ? String(source).slice(5) : 'Someone');
    if (action === 'avatar_fish') {
        const catchLabel = extra?.fishLabel ? ` and reeled in ${extra.fishLabel}!` : ' (20s cast & reel)!';
        return `🎣 ${actor} pulled out a rod, cast their line${catchLabel}`;
    }
    if (action === 'avatar_poop') return `💩 ${actor} dropped a surprise and covered it up!`;
    if (action === 'avatar_scoot') return `🐾 ${actor} started a 10-second floor scoot!`;
    if (action === 'group_ufo') return `🛸 A UFO beamed in to abduct a random viewer!`;
    if (action === 'group_spotlight') return `🔦 Spotlight locked onto a random chatter!`;
    if (action === 'boss_ratking') return `👑 RAT KING (3×) dropped onto the floor — We are Cooking!`;
    if (action === 'boss_attack') return `⚔️ ${actor} hit the Rat King! We are Cooking!`;
    return `⚡ Action triggered: ${action} (${actor})`;
}

function emitChatCommandTrigger(username, content) {
    const firstWord = String(content || '').trim().split(/\s+/)[0].toLowerCase();
    const action = CHAT_COMMAND_TRIGGERS[firstWord];
    if (!action) return;
    const extra = action === 'avatar_fish'
        ? { fishLabel: FISH_NAMES[Math.floor(Math.random() * FISH_NAMES.length)] }
        : null;

    broadcast({
        type: 'trigger',
        action,
        source: `chat:${username}`,
        targetUser: username,
        data: { username, command: firstWord, ...(extra || {}) },
        ts: Date.now()
    });

    if (ACTION_CHAT_MESSAGES) {
        const line = formatActionChatLine(action, `chat:${username}`, username, extra);
        postKickChatMessage(line, 'bot').catch(() => {});
    }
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

    if (req.method === 'GET' && STATIC_IMAGES[urlPath]) {
        const asset = STATIC_IMAGES[urlPath];
        const filePath = path.join(__dirname, asset.file);
        fs.readFile(filePath, (err, data) => {
            if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Image not found: ' + asset.file); return; }
            res.writeHead(200, { 'Content-Type': asset.type, 'Cache-Control': 'public, max-age=86400' });
            res.end(data);
        });
        return;
    }

    if (req.method === 'GET' && urlPath === '/health') {
        const expMs = currentToken ? decodeJwtExpMs(currentToken) : null;
        const st = getBridgeStatus();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
            ok: true, channel: channelName, broadcasterUserId, chatroomId, status: st.text,
            obsClients: clients.size, overlaySettings, actionChatMessages: ACTION_CHAT_MESSAGES,
            oauthConnected: Boolean(oauthState.accessToken || oauthState.refreshToken),
            oauthExpiresAt: oauthState.expiresAtMs ? new Date(oauthState.expiresAtMs).toISOString() : null,
            hasToken: Boolean(currentToken), tokenRejected, tokenExpiresAt: expMs ? new Date(expMs).toISOString() : null
        }));
        return;
    }

    if (req.method === 'POST' && urlPath === '/api/settings') {
        if (BRIDGE_TOKEN_SECRET && !isAuthorized(req)) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Unauthorized' }));
            return;
        }
        try {
            const body = await readJsonBody(req);
            if (typeof body?.avatarScale === 'number' && !Number.isNaN(body.avatarScale)) {
                overlaySettings.avatarScale = Math.max(0.6, Math.min(2.2, body.avatarScale));
            }
            if (typeof body?.idleTimeoutMs === 'number' && !Number.isNaN(body.idleTimeoutMs)) {
                overlaySettings.idleTimeoutMs = Math.max(0, body.idleTimeoutMs);
            }
            broadcast({ type: 'settings', settings: overlaySettings, ts: Date.now() });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true, settings: overlaySettings }));
        } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: err.message }));
        }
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
        const accessToken = await getValidKickAccessToken();
        if (!accessToken) { res.writeHead(503, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'Kick OAuth not connected yet' })); return; }
        try {
            const body = await readJsonBody(req);
            const content = String(body?.content || '').trim().slice(0, 500);
            if (!content) { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'Message content is required' })); return; }
            const ok = await postKickChatMessage(content, body?.type === 'bot' ? 'bot' : 'user');
            if (!ok) { res.writeHead(502, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'Kick chat API rejected message' })); return; }
            const senderName = oauthState.username || channelName;
            broadcast({ type: 'chat', username: senderName, content });
            emitChatCommandTrigger(senderName, content);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true }));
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
            const targetUser = body?.targetUser ? String(body.targetUser).trim() : undefined;
            const source = String(body?.source || 'dashboard');
            const payload = {
                type: 'trigger',
                action,
                source,
                targetUser,
                data: body?.data || null,
                ts: Date.now()
            };
            broadcast(payload);

            let chatAnnounced = false;
            if (body?.announceChat || ACTION_CHAT_MESSAGES) {
                const line = formatActionChatLine(action, source, targetUser, body?.data);
                chatAnnounced = await postKickChatMessage(line, 'bot').catch(() => false);
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true, clients: clients.size, chatAnnounced, payload }));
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
    ws.send(JSON.stringify({ type: 'settings', settings: overlaySettings, ts: Date.now() }));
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