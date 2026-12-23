import http from 'node:http';
import https from 'node:https';
import dgram from 'node:dgram';
import { X509Certificate } from 'node:crypto';
import { spawn } from 'node:child_process';
import { writeFileSync, unlinkSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8765);
const HOST = process.env.HOST || '0.0.0.0';
const HTTPS_PORT = Number(process.env.HTTPS_PORT || 8766);

// ---------- PowerShell SMTC bridge (persistent) ----------
let ps = null;
let ready = false;
let buffer = '';
let bridgeCmdId = 0;
const waiters = new Map();

function startBridge() {
  ready = false;
  buffer = '';
  const script = path.join(__dirname, 'smtc-bridge.ps1');
  ps = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });

  ps.stdout.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    let idx;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).replace(/\r$/, '').trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg && msg.ready) {
        ready = true;
        console.log('[bridge] ready');
        continue;
      }
      let waiter = null;
      if (msg && msg.id != null) {
        const id = String(msg.id);
        waiter = waiters.get(id) || null;
        if (waiter) waiters.delete(id);
      }
      if (!waiter && waiters.size) {
        const firstId = waiters.keys().next().value;
        waiter = waiters.get(firstId) || null;
        if (waiter) waiters.delete(firstId);
      }
      if (waiter) waiter.resolve(msg);
    }
  });

  ps.stderr.on('data', (chunk) => {
    const t = chunk.toString('utf8').trim();
    if (t) console.error('[bridge:err]', t);
  });

  ps.on('exit', (code) => {
    console.error('[bridge] exited with code', code);
    ready = false;
    ps = null;
    for (const w of waiters.values()) w.reject(new Error('bridge_exited'));
    waiters.clear();
    setTimeout(startBridge, 1500);
  });
}

function sendCommand(cmd) {
  return new Promise((resolve, reject) => {
    if (!ps || !ps.stdin.writable) return reject(new Error('bridge_not_running'));
    const id = String(++bridgeCmdId);
    let timer = null;
    const waiter = {
      resolve: (v) => { clearTimeout(timer); resolve(v); },
      reject: (e) => { clearTimeout(timer); reject(e); },
    };
    timer = setTimeout(() => {
      if (waiters.get(id) === waiter) waiters.delete(id);
      reject(new Error('timeout'));
    }, 15000);
    waiters.set(id, waiter);
    try {
      ps.stdin.write(JSON.stringify(Object.assign({}, cmd, { id })) + '\n');
    } catch (e) {
      if (waiters.get(id) === waiter) waiters.delete(id);
      clearTimeout(timer);
      reject(e);
    }
  });
}

startBridge();

// ---------- Helpers ----------
function getLanIPs() {
  const nets = os.networkInterfaces();
  const res = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) res.push({ name, address: net.address });
    }
  }
  return res;
}

function json(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

const INDEX_HTML = `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
  <meta name="theme-color" content="#111318" />
  <link rel="manifest" href="/manifest.webmanifest" />
  <link rel="icon" type="image/png" sizes="192x192" href="/icons/icon-192.png" />
  <link rel="apple-touch-icon" href="/icons/icon-192.png" />
  <meta name="mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
  <title>YM Remote</title>
  <style>
    :root {
      --bg: #0f1115;
      --surface: #181b22;
      --surface2: #20242e;
      --text: #eef1f6;
      --muted: #9aa3b2;
      --accent: #ffcc00;
      --danger: #ff6b6b;
      --ok: #7ee081;
      --radius: 18px;
    }
    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    html, body { margin: 0; min-height: 100%; background: var(--bg); color: var(--text); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
    body { display: flex; justify-content: center; }
    .app { width: 100%; max-width: 560px; min-height: 100%; padding: 18px 16px 28px; display: flex; flex-direction: column; gap: 16px; }
    .header { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 4px 2px; }
    .brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 18px; }
    .dot { width: 10px; height: 10px; border-radius: 50%; background: #666; box-shadow: 0 0 0 4px rgba(255,255,255,0.04); flex-shrink: 0; }
    .dot.ok { background: var(--ok); box-shadow: 0 0 0 4px rgba(126,224,129,0.12); }
    .dot.bad { background: var(--danger); box-shadow: 0 0 0 4px rgba(255,107,107,0.12); }
    .status-pill { font-size: 12px; color: var(--muted); background: var(--surface); padding: 6px 10px; border-radius: 999px; white-space: nowrap; max-width: 55%; overflow: hidden; text-overflow: ellipsis; }
    .card { background: linear-gradient(180deg, #1b1f29 0%, #151821 100%); border: 1px solid rgba(255,255,255,0.06); border-radius: 28px; padding: 24px 20px 22px; box-shadow: 0 10px 30px rgba(0,0,0,0.25); display: flex; flex-direction: column; gap: 18px; margin-top: 4px; }
    .art-wrap { display: flex; justify-content: center; padding: 6px 0 2px; }
    .art { width: min(62vw, 250px); aspect-ratio: 1 / 1; border-radius: 28px; background: radial-gradient(circle at 30% 30%, #3a2a12, transparent 45%), radial-gradient(circle at 70% 70%, #3a1620, transparent 45%), linear-gradient(135deg, #2a2f3a, #161922); border: 1px solid rgba(255,255,255,0.08); display: flex; align-items: center; justify-content: center; position: relative; overflow: hidden; }
    .art svg { width: 38%; height: 38%; opacity: 0.9; filter: drop-shadow(0 8px 18px rgba(0,0,0,0.35)); }
    .eq { position: absolute; bottom: 18px; left: 50%; transform: translateX(-50%); display: flex; gap: 5px; align-items: flex-end; height: 26px; opacity: 0.35; transition: opacity .2s ease; }
    .eq span { width: 5px; border-radius: 3px; background: var(--accent); height: 8px; animation: bounce 0.9s ease infinite; animation-play-state: paused; }
    .art.playing .eq { opacity: 1; }
    .art.playing .eq span { animation-play-state: running; }
    .eq span:nth-child(2){ animation-delay:.15s; height:14px; } .eq span:nth-child(3){ animation-delay:.3s; height:10px; } .eq span:nth-child(4){ animation-delay:.45s; height:18px; } .eq span:nth-child(5){ animation-delay:.6s; height:9px; }
    @keyframes bounce { 0%,100%{ transform: scaleY(0.35);} 50%{ transform: scaleY(1);} }
    .meta { text-align: center; min-height: 68px; padding: 0 6px; }
    .title { font-size: 22px; line-height: 1.2; font-weight: 750; letter-spacing: -0.2px; margin: 0 0 8px; word-break: break-word; }
    .artist { margin: 0; font-size: 15px; color: var(--muted); line-height: 1.35; word-break: break-word; min-height: 20px; }
    .source { margin-top: 8px; font-size: 12px; color: #7f8898; min-height: 16px; }
    .progress { padding: 2px 4px 0; }
    .time-row { display: flex; justify-content: space-between; align-items: center; font-variant-numeric: tabular-nums; color: var(--muted); font-size: 13px; margin-bottom: 10px; }
    input[type="range"] { -webkit-appearance: none; appearance: none; width: 100%; height: 28px; background: transparent; margin: 0; display: block; cursor: pointer; }
    input[type="range"]::-webkit-slider-runnable-track { height: 6px; border-radius: 999px; background: linear-gradient(90deg, var(--accent) 0%, var(--accent) var(--p,0%), #3a3f4a var(--p,0%), #3a3f4a 100%); }
    input[type="range"]::-webkit-slider-thumb { -webkit-appearance: none; appearance: none; width: 18px; height: 18px; border-radius: 50%; background: #fff; margin-top: -6px; box-shadow: 0 2px 6px rgba(0,0,0,0.35); border: 2px solid #fff; }
    input[type="range"]::-moz-range-track { height: 6px; border-radius: 999px; background: #3a3f4a; }
    input[type="range"]::-moz-range-progress { height: 6px; border-radius: 999px; background: var(--accent); }
    input[type="range"]::-moz-range-thumb { width: 18px; height: 18px; border-radius: 50%; background: #fff; border: 2px solid #fff; box-shadow: 0 2px 6px rgba(0,0,0,0.35); }

    .controls { display: grid; grid-template-columns: 52px 62px 82px 62px 52px; align-items: center; justify-content: center; gap: 16px; padding: 4px 0 0; }
    .btn { appearance: none; border: 0; color: var(--text); background: var(--surface2); width: 62px; height: 62px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; transition: transform .06s ease, background .15s ease, opacity .15s ease; box-shadow: 0 4px 14px rgba(0,0,0,0.2); touch-action: manipulation; padding: 0; line-height: 0; }
    .btn:active { transform: scale(0.96); }
    .btn:disabled { opacity: 0.38; cursor: default; }
    .btn svg { width: 28px; height: 28px; fill: currentColor; display: block; }
    .btn-primary { width: 82px; height: 82px; background: var(--accent); color: #1a1400; box-shadow: 0 10px 24px rgba(255, 204, 0, 0.25); }
    .btn-primary svg { width: 34px; height: 34px; display: block; }
    .btn-primary .play-icon { transform: translateX(2px); }
    .btn-small { width: 52px; height: 52px; background: transparent; box-shadow: none; color: var(--muted); }
    .btn-small svg { width: 24px; height: 24px; }

    .actions { display: flex; align-items: center; justify-content: center; gap: 14px; padding-top: 2px; }
    .action-btn { appearance: none; border: 1px solid rgba(255,255,255,0.08); background: #1a1e27; color: #d9deea; min-width: 96px; height: 48px; border-radius: 14px; padding: 0 14px; font-size: 14px; font-weight: 600; display: inline-flex; align-items: center; justify-content: center; gap: 8px; cursor: pointer; touch-action: manipulation; }
    .action-btn:active { transform: scale(0.98); }
    .action-btn.like { color: #ffe7a1; }
    .action-btn.dislike { color: #d3d8e2; }
    .action-btn svg { width: 20px; height: 20px; fill: currentColor; flex-shrink: 0; }
    .action-btn.is-on-like { background: var(--accent); color: #1a1400; border-color: rgba(255,204,0,.75); box-shadow: 0 6px 18px rgba(255,204,0,.28); }
    .action-btn.is-on-dislike { background: #ff6b6b; color: #260606; border-color: rgba(255,107,107,.75); box-shadow: 0 6px 18px rgba(255,107,107,.25); }
    .action-btn.pop-like { animation: likePop .5s ease; }
    .action-btn.pop-dislike { animation: dislikePop .5s ease; }
    @keyframes likePop { 0%{transform:scale(1)} 35%{transform:scale(1.18) rotate(-5deg)} 65%{transform:scale(.94)} 100%{transform:scale(1)} }
    @keyframes dislikePop { 0%{transform:scale(1)} 25%{transform:scale(1.12) translateX(-3px)} 50%{transform:scale(1.05) translateX(3px)} 75%{transform:scale(1.08) translateX(-2px)} 100%{transform:scale(1)} }
    .action-note { text-align: center; font-size: 11px; color: #7f8898; margin-top: -6px; }

    .vol-toggle-row { display: flex; justify-content: center; padding-top: 2px; }
    .vol-toggle-btn { appearance: none; border: 1px solid rgba(255,255,255,0.08); background: #1a1e27; color: #aeb6c4; min-width: 168px; height: 44px; border-radius: 999px; padding: 0 16px; font-size: 13px; font-weight: 600; display: inline-flex; align-items: center; justify-content: center; gap: 8px; cursor: pointer; touch-action: manipulation; }
    .vol-toggle-btn:active { transform: scale(0.98); }
    .vol-toggle-btn svg { width: 19px; height: 19px; fill: currentColor; flex-shrink: 0; }
    .vol-chevron { display: inline-block; transition: transform .2s ease; font-size: 12px; line-height: 1; }
    .vol-toggle-btn[aria-expanded="true"] .vol-chevron { transform: rotate(180deg); }
    .volume { display: none; padding: 6px 4px 0; }
    .volume.open { display: block; animation: volIn .2s ease; }
    @keyframes volIn { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: translateY(0); } }
    .mode-row { display: flex; align-items: center; justify-content: center; gap: 12px; padding-top: 2px; }
    .mode-btn { appearance: none; border: 1px solid rgba(255,255,255,0.08); background: #1a1e27; color: #aeb6c4; min-width: 118px; height: 44px; border-radius: 999px; padding: 0 14px; font-size: 13px; font-weight: 600; display: inline-flex; align-items: center; justify-content: center; gap: 8px; cursor: pointer; touch-action: manipulation; }
    .mode-btn:active { transform: scale(0.98); }
    .mode-btn svg { width: 19px; height: 19px; fill: currentColor; flex-shrink: 0; }
    .mode-btn.is-on { background: var(--accent); color: #1a1400; border-color: rgba(255,204,0,.7); }
    .repeat-badge { background: #1a1400; color: var(--accent); font-size: 11px; font-weight: 800; min-width: 18px; height: 18px; border-radius: 999px; display: inline-flex; align-items: center; justify-content: center; padding: 0 4px; }
    .toast { display: none; position: fixed; left: 50%; bottom: 22px; transform: translate(-50%, 16px); width: min(92vw, 520px); background: #232833; color: var(--text); border: 1px solid rgba(255,255,255,0.1); border-radius: 16px; padding: 12px 16px; font-size: 14px; line-height: 1.4; box-shadow: 0 12px 32px rgba(0,0,0,.45); opacity: 0; pointer-events: none; transition: opacity .25s ease, transform .25s ease; z-index: 50; text-align: center; }
    .toast.show { opacity: 1; transform: translate(-50%, 0); }
    .toast .t-artist { color: var(--muted); font-size: 12px; display: block; margin-top: 2px; }
    .volume-row { display: flex; align-items: center; gap: 10px; }
    .vol-label { font-size: 13px; color: var(--muted); min-width: 42px; text-align: right; font-variant-numeric: tabular-nums; }
    .vol-btn { appearance: none; border: 0; background: transparent; color: var(--muted); width: 40px; height: 40px; border-radius: 10px; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; padding: 0; flex-shrink: 0; }
    .vol-btn:active { transform: scale(0.96); }
    .vol-btn svg { width: 22px; height: 22px; fill: currentColor; }

    .banner { background: #241a12; color: #ffdca8; border: 1px solid rgba(255, 204, 0, 0.18); padding: 12px 14px; border-radius: 14px; font-size: 13px; line-height: 1.45; display: none; }
    .banner.show { display: block; }
    .footer { margin-top: auto; text-align: center; color: #6f7888; font-size: 12px; padding-top: 8px; line-height: 1.5; }
    .footer code { background: #1c2029; padding: 2px 6px; border-radius: 6px; color: #c9d2e0; font-size: 11px; }
    @media (max-width: 400px) {
      .title { font-size: 20px; }
      .controls { grid-template-columns: 44px 56px 76px 56px 44px; gap: 10px; }
      .btn { width: 56px; height: 56px; }
      .btn-primary { width: 76px; height: 76px; }
      .btn-small { width: 44px; height: 44px; }
      .card { padding: 20px 14px 18px; }
      .action-btn { min-width: 84px; padding: 0 10px; }
    }
  </style>
</head>
<body>
  <div class="app">
    <div class="header">
      <div class="brand">
        <span class="dot" id="dot"></span>
        <span>Яндекс Музыка</span>
      </div>
      <div class="status-pill" id="statusPill">подключение…</div>
    </div>

    <div class="banner" id="banner"></div>

    <div class="card">
      <div class="art-wrap">
        <div class="art" id="art">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path fill="#FFCC00" d="M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6z"/>
          </svg>
          <div class="eq" aria-hidden="true"><span></span><span></span><span></span><span></span><span></span></div>
        </div>
      </div>

      <div class="meta">
        <h1 class="title" id="title">Ничего не играет</h1>
        <p class="artist" id="artist">Запусти трек в приложении Яндекс Музыка на ПК</p>
        <div class="source" id="source"></div>
      </div>

      <div class="progress">
        <div class="time-row">
          <span id="pos">0:00</span>
          <span id="dur">0:00</span>
        </div>
        <input type="range" id="seek" min="0" max="1000" value="0" step="0.1" />
      </div>

      <div class="controls">
        <button class="btn btn-small" id="btnRefresh" title="Обновить" aria-label="Обновить">
          <svg viewBox="0 0 24 24"><path d="M17.65 6.35A7.96 7.96 0 0 0 12 4a8 8 0 1 0 7.75 10h-2.1A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/></svg>
        </button>
        <button class="btn" id="btnPrev" title="Предыдущий" aria-label="Предыдущий трек">
          <svg viewBox="0 0 24 24"><path d="M6 6h2v12H6zm3.5 6 8.5 6V6z"/></svg>
        </button>
        <button class="btn btn-primary" id="btnToggle" title="Плей/Пауза" aria-label="Плей или пауза">
          <svg viewBox="0 0 24 24" id="toggleIcon" class="play-icon"><path d="M8 5v14l11-7z"/></svg>
        </button>
        <button class="btn" id="btnNext" title="Следующий" aria-label="Следующий трек">
          <svg viewBox="0 0 24 24"><path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z"/></svg>
        </button>
        <div style="width:52px;height:52px;"></div>
      </div>

      <div class="actions">
        <button class="action-btn dislike" id="btnDislike" title="Не нравится">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 3H6c-.83 0-1.54.5-1.84 1.22l-3.02 7.05c-.09.23-.14.47-.14.73v2c0 1.1.9 2 2 2h6.31l-.95 4.57-.03.32c0 .41.17.79.44 1.06L9.83 23l6.59-6.59c.36-.36.58-.86.58-1.41V5c0-1.1-.9-2-2-2zm4 0v12h4V3h-4z"/></svg>
          <span>Дизлайк</span>
        </button>
        <button class="action-btn like" id="btnLike" title="Нравится">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M1 21h4V9H1v12zm22-11c0-1.1-.9-2-2-2h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L14.17 1 7.59 7.59C7.22 7.95 7 8.45 7 9v10c0 1.1.9 2 2 2h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2z"/></svg>
          <span>Лайк</span>
        </button>
      </div>
      <div class="action-note">Лайк/дизлайк: пульт сам нажимает кнопки в приложении на ПК (работает и в «Моей волне», и на обычных страницах).</div>

      <div class="mode-row">
        <button class="mode-btn" id="btnShuffle" title="Перемешать" aria-label="Перемешать" aria-pressed="false">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10.59 9.17 5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13z"/></svg>
          <span>Перемешать</span>
        </button>
        <button class="mode-btn" id="btnRepeat" title="Повтор: выкл / все / трек" aria-label="Режим повтора" aria-pressed="false">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z"/></svg>
          <span>Повтор</span>
          <span class="repeat-badge" id="repeatBadge" hidden>1</span>
        </button>
      </div>

      <div class="vol-toggle-row">
        <button class="vol-toggle-btn" id="btnVolToggle" aria-expanded="false" aria-controls="volumeBlock" title="Показать громкость">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 8.97v6.02c1.48-.73 2.5-2.25 2.5-4.02z"/></svg>
          <span id="volToggleLabel">Громкость</span>
          <span class="vol-chevron" aria-hidden="true">&#9662;</span>
        </button>
      </div>

      <div class="volume" id="volumeBlock">
        <div class="volume-row">
          <button class="vol-btn" id="btnMute" title="Звук вкл/выкл" aria-label="Выключить/включить звук">
            <svg viewBox="0 0 24 24" id="volIcon"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 8.97v6.02c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg>
          </button>
          <input type="range" id="vol" min="0" max="100" value="50" step="1" />
          <div class="vol-label" id="volLabel">50%</div>
        </div>
      </div>
    </div>

    <div class="toast" id="trackToast" role="status" aria-live="polite"></div>

    <div class="footer">
      Телефон и ПК должны быть в одной Wi‑Fi сети.<br/>
      Адрес этой страницы: <code id="addr"></code>
    </div>
  </div>

  <script>
    const $ = (id) => document.getElementById(id);
    const dot = $('dot');
    const statusPill = $('statusPill');
    const titleEl = $('title');
    const artistEl = $('artist');
    const sourceEl = $('source');
    const posEl = $('pos');
    const durEl = $('dur');
    const seek = $('seek');
    const art = $('art');
    const banner = $('banner');
    const btnPrev = $('btnPrev');
    const btnNext = $('btnNext');
    const btnToggle = $('btnToggle');
    const btnRefresh = $('btnRefresh');
    const toggleIcon = $('toggleIcon');
    const btnLike = $('btnLike');
    const btnDislike = $('btnDislike');
    const vol = $('vol');
    const volLabel = $('volLabel');
    const btnMute = $('btnMute');
    const btnVolToggle = $('btnVolToggle');
    const volToggleLabel = $('volToggleLabel');
    const volumeBlock = $('volumeBlock');
    const btnShuffle = $('btnShuffle');
    const btnRepeat = $('btnRepeat');
    const repeatBadge = $('repeatBadge');
    const trackToast = $('trackToast');
    const volIcon = $('volIcon');
    $('addr').textContent = location.href;

    let seeking = false;
    let seekPointerDown = false;
    let seekingVol = false;
    let localPos = 0;
    let localDur = 0;
    let localPlaying = false;
    let anchorPos = 0;
    let anchorAt = Date.now();
    let lastServerRawPos = null;
    let lastServerRawAt = 0;
    let lastRenderedPos = -1;
    let lastRenderedDur = -1;
    let rafId = 0;
    let pollTimer = null;
    let pollInFlight = false;
    let requestSeq = 0;
    let appliedSeq = 0;

    function clampPos(v, dur) {
      v = Number(v) || 0;
      if (v < 0) v = 0;
      if (dur > 0 && v > dur) v = dur;
      return v;
    }

    function setAnchor(pos, at) {
      anchorAt = (typeof at === 'number') ? at : Date.now();
      anchorPos = clampPos(pos, localDur);
      localPos = anchorPos;
    }

    function currentPos(now) {
      if (!localPlaying) return anchorPos;
      const elapsed = Math.max(0, (now - anchorAt) / 1000);
      return clampPos(anchorPos + elapsed, localDur);
    }

    function renderProgress(force, now) {
      if (seeking) return;
      now = (typeof now === 'number') ? now : Date.now();
      const pos = currentPos(now);
      localPos = pos;
      const max = localDur > 0 ? localDur : 1000;
      if (!force && localDur === lastRenderedDur && Math.abs(pos - lastRenderedPos) < 0.04) return;
      lastRenderedPos = pos;
      lastRenderedDur = localDur;
      seek.max = String(max);
      seek.value = String(Math.round(pos * 10) / 10);
      seek.style.setProperty('--p', (max > 0 ? (pos / max) * 100 : 0) + '%');
      posEl.textContent = fmt(pos);
      durEl.textContent = fmt(localDur);
    }

    function scheduleFrame() {
      if (!rafId && !document.hidden && localPlaying && !seeking) {
        rafId = requestAnimationFrame(frame);
      }
    }

    function frame() {
      rafId = 0;
      if (document.hidden || !localPlaying || seeking) return;
      renderProgress(false, Date.now());
      scheduleFrame();
    }

    function fmt(sec) {
      sec = Math.max(0, Math.floor(Number(sec) || 0));
      const h = Math.floor(sec / 3600);
      const m = Math.floor((sec % 3600) / 60);
      const s = sec % 60;
      if (h > 0) return h + ':' + String(m).padStart(2,'0') + ':' + String(s).padStart(2,'0');
      return m + ':' + String(s).padStart(2,'0');
    }

    function setToggleIcon(playing) {
      toggleIcon.innerHTML = playing
        ? '<path d="M6 5h4v14H6zm8 0h4v14h-4z"/>'
        : '<path d="M8 5v14l11-7z"/>';
      toggleIcon.classList.toggle('play-icon', !playing);
      btnToggle.title = playing ? 'Пауза' : 'Воспроизвести';
    }

    function setVolIcon(value, muted) {
      if (muted || value <= 0) {
        volIcon.innerHTML = '<path d="M16.5 12 19 14.5 21.5 12 23 13.5 20.5 16 23 18.5 21.5 20 19 17.5 16.5 20 15 18.5 17.5 16 15 13.5 16.5 12zM3 9v6h4l5 5V4L7 9H3z"/>';
      } else if (value < 50) {
        volIcon.innerHTML = '<path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 8.97v6.02c1.48-.73 2.5-2.25 2.5-4.02z"/>';
      } else {
        volIcon.innerHTML = '<path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 8.97v6.02c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/>';
      }
    }

    function showBanner(msg) {
      if (!msg) { banner.classList.remove('show'); banner.textContent = ''; return; }
      banner.textContent = msg;
      banner.classList.add('show');
    }

    let lastTrackKey = '';
    let uiLiked = null;
    let uiDisliked = null;

    function popButton(btn, cls) {
      btn.classList.remove(cls);
      void btn.offsetWidth;
      btn.classList.add(cls);
    }

    let toastTimer = null;
    function showTrackToast(title, artist) {
      trackToast.innerHTML = '';
      const main = document.createElement('span');
      main.textContent = title || 'Сейчас играет';
      const sub = document.createElement('span');
      sub.className = 't-artist';
      sub.textContent = artist || '';
      trackToast.append(main, sub);
      trackToast.classList.add('show');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => trackToast.classList.remove('show'), 3500);
    }

    let wakeLock = null;
    async function requestWakeLock() {
      try {
        if (wakeLock || !('wakeLock' in navigator)) return;
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      } catch (e) {}
    }

    function applyState(s, opts) {
      const forceSync = !!(opts && opts.forceSync);
      const keepPos = (opts && typeof opts.keepPos === 'number') ? opts.keepPos : null;
      if (!s || !s.ok) {
        dot.className = 'dot bad';
        statusPill.textContent = 'ошибка связи';
        showBanner('Не удалось связаться с сервером на ПК.');
        return;
      }
      dot.className = 'dot ok';
      showBanner('');

      if (typeof s.volume === 'number' && !seekingVol) {
        vol.value = String(Math.round(s.volume));
        volLabel.textContent = Math.round(s.volume) + '%';
        volToggleLabel.textContent = 'Громкость · ' + Math.round(s.volume) + '%';
        vol.style.setProperty('--p', Math.round(s.volume) + '%');
        setVolIcon(s.volume, !!s.muted);
      }

      const now = Date.now();
      if (!s.found) {
        statusPill.textContent = 'нет сессии';
        titleEl.textContent = 'Ничего не играет';
        artistEl.textContent = 'Запусти трек в приложении Яндекс Музыка на ПК';
        sourceEl.textContent = '';
        localPlaying = false;
        localDur = 0;
        anchorPos = 0; anchorAt = now; localPos = 0;
        lastTrackKey = '';
        lastServerRawPos = null;
        lastServerRawAt = 0;
        lastRenderedPos = -1;
        lastRenderedDur = -1;
        uiLiked = null; uiDisliked = null;
        btnLike.classList.remove('is-on-like');
        btnDislike.classList.remove('is-on-dislike');
        setToggleIcon(false);
        art.classList.remove('playing');
        btnPrev.disabled = true;
        btnNext.disabled = true;
        if (!seeking) {
          seek.max = 1000; seek.value = 0; seek.style.setProperty('--p', '0%');
          posEl.textContent = '0:00'; durEl.textContent = '0:00';
        }
        return;
      }

      const trackKey = (s.artist || '') + '|' + (s.title || '') + '|' + (s.duration || '');
      const trackChanged = trackKey !== lastTrackKey;
      const wasPlaying = localPlaying;
      const curLocal = wasPlaying ? currentPos(now) : anchorPos;
      const playing = !!s.playing;
      const serverDur = Math.max(0, Number(s.duration) || 0);
      let rawPos = Number(s.position);
      if (!Number.isFinite(rawPos) || rawPos < 0) rawPos = 0;
      const serverPos = serverDur > 0 ? Math.min(rawPos, serverDur) : rawPos;

      statusPill.textContent = playing ? 'играет' : 'пауза';
      titleEl.textContent = s.title || 'Без названия';
      artistEl.textContent = s.artist || 'Неизвестный исполнитель';
      sourceEl.textContent = s.app ? ('Источник: ' + s.app) : '';
      const wasDur = localDur;
      localPlaying = playing;
      if (trackChanged) localDur = serverDur;
      else if (serverDur > 0) localDur = serverDur;
      const durChanged = Math.abs(localDur - wasDur) > 0.01;

      lastTrackKey = trackKey;
      setToggleIcon(localPlaying);
      art.classList.toggle('playing', localPlaying);
      btnPrev.disabled = !s.canPrev;
      btnNext.disabled = !s.canNext;

      // Like/dislike visual state + pop animation when newly set
      const newLiked = (typeof s.liked === 'boolean') ? s.liked : null;
      const newDisliked = (typeof s.disliked === 'boolean') ? s.disliked : null;
      if (!trackChanged && newLiked === true && uiLiked === false) popButton(btnLike, 'pop-like');
      if (!trackChanged && newDisliked === true && uiDisliked === false) popButton(btnDislike, 'pop-dislike');
      uiLiked = newLiked;
      uiDisliked = newDisliked;
      btnLike.classList.toggle('is-on-like', newLiked === true);
      btnDislike.classList.toggle('is-on-dislike', newDisliked === true);
      btnLike.setAttribute('aria-pressed', String(newLiked === true));
      btnDislike.setAttribute('aria-pressed', String(newDisliked === true));

      const shuffleOn = (typeof s.shuffle === 'boolean') ? s.shuffle : false;
      btnShuffle.classList.toggle('is-on', shuffleOn);
      btnShuffle.setAttribute('aria-pressed', String(shuffleOn));
      const rep = (typeof s.repeatMode === 'string') ? s.repeatMode : 'None';
      btnRepeat.classList.toggle('is-on', rep !== 'None');
      btnRepeat.setAttribute('aria-pressed', String(rep !== 'None'));
      repeatBadge.hidden = rep !== 'Track';

      // Smooth clock-based progress: trust the local wall clock while playing and
      // only accept server position corrections that are not stale SMTC lag.
      let nextPos = null;
      if (keepPos !== null) {
        nextPos = keepPos;
      } else if (trackChanged || forceSync || lastServerRawPos === null) {
        nextPos = serverPos;
      } else if (playing !== wasPlaying) {
        if (wasPlaying && !playing) {
          // Pausing: keep current position if SMTC reports a stale (behind) value.
          nextPos = (serverPos < curLocal - 2.5) ? curLocal : serverPos;
        } else {
          nextPos = serverPos;
        }
      } else {
        const rawChanged = Math.abs(serverPos - lastServerRawPos) >= 0.05;
        const elapsed = lastServerRawAt ? Math.max(0, (now - lastServerRawAt) / 1000) : 0;
        if (!playing) {
          if (rawChanged) nextPos = serverPos;
        } else if (rawChanged) {
          const rawDelta = serverPos - lastServerRawPos;
          if (rawDelta < -1.5) nextPos = serverPos;
          else if (rawDelta > elapsed + 2.5) nextPos = serverPos;
          else if (serverPos > curLocal + 2) nextPos = serverPos;
        } else if (serverPos > curLocal + 2) {
          nextPos = serverPos;
        }
      }

      if (nextPos !== null) setAnchor(nextPos, now);
      else if (durChanged) { anchorPos = clampPos(anchorPos, localDur); localPos = anchorPos; }

      lastServerRawPos = serverPos;
      lastServerRawAt = now;

      if (!seeking) renderProgress(true, now);
      if (localPlaying && !seeking) scheduleFrame();
    }

    async function api(action, params) {
      const url = new URL('/api/' + action, location.origin);
      if (params) {
        for (const [k,v] of Object.entries(params)) url.searchParams.set(k, v);
      }
      const r = await fetch(url.toString(), { cache: 'no-store' });
      const data = await r.json().catch(() => ({ ok: false, error: 'bad_json' }));
      if (!r.ok && !data.error) data.error = 'http_' + r.status;
      return data;
    }

    async function doAction(action, params, opts) {
      const seq = ++requestSeq;
      try {
        const s = await api(action, params);
        if (seq >= appliedSeq) {
          appliedSeq = seq;
          applyState(s, opts);
        }
        return s;
      } catch (e) {
        showBanner('Ошибка: ' + (e && e.message ? e.message : e));
        dot.className = 'dot bad';
      }
    }

    function schedulePoll() {
      if (pollTimer) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
      if (document.hidden) return;
      pollTimer = setTimeout(() => {
        pollTimer = null;
        poll(false);
      }, 2000);
    }

    async function poll(forceSync) {
      if (pollInFlight) return;
      pollInFlight = true;
      const seq = ++requestSeq;
      try {
        const s = await api('status');
        if (seq >= appliedSeq) {
          appliedSeq = seq;
          applyState(s, { forceSync: !!forceSync });
        }
      } catch (e) {
        dot.className = 'dot bad';
        statusPill.textContent = 'нет связи';
      } finally {
        pollInFlight = false;
        schedulePoll();
      }
    }

    btnPrev.addEventListener('click', () => doAction('prev', null, { forceSync: true }));
    btnNext.addEventListener('click', () => doAction('next', null, { forceSync: true }));
    btnToggle.addEventListener('click', () => doAction('toggle', null));
    btnRefresh.addEventListener('click', () => doAction('status', null, { forceSync: true }));
    btnLike.addEventListener('click', async () => {
      popButton(btnLike, 'pop-like');
      const r = await doAction('like');
      if (r && r.likeAction && r.likeAction.ok === false) showBanner('Не удалось отправить лайк: ' + (r.likeAction.error || 'ошибка'));
    });
    btnDislike.addEventListener('click', async () => {
      popButton(btnDislike, 'pop-dislike');
      const r = await doAction('dislike');
      if (r && r.dislikeAction && r.dislikeAction.ok === false) showBanner('Не удалось отправить дизлайк: ' + (r.dislikeAction.error || 'ошибка'));
    });
    btnMute.addEventListener('click', () => doAction('muteToggle'));
    btnVolToggle.addEventListener('click', () => {
      const open = volumeBlock.classList.toggle('open');
      btnVolToggle.setAttribute('aria-expanded', String(open));
      btnVolToggle.title = open ? 'Скрыть громкость' : 'Показать громкость';
    });
    btnShuffle.addEventListener('click', () => doAction('shuffleToggle'));
    btnRepeat.addEventListener('click', () => doAction('repeatCycle'));

    seek.addEventListener('input', () => {
      seeking = true;
      const v = Number(seek.value) || 0;
      const max = Number(seek.max) || 1;
      seek.style.setProperty('--p', ((v / max) * 100) + '%');
      posEl.textContent = fmt(v);
    });
    async function commitSeek() {
      if (!seeking && !seekPointerDown) return;
      seekPointerDown = false;
      const v = clampPos(Number(seek.value) || 0, localDur);
      seeking = false;
      lastRenderedPos = -1;
      setAnchor(v, Date.now());
      renderProgress(true, Date.now());
      if (localPlaying) scheduleFrame();
      await doAction('seek', { position: v }, { keepPos: v });
    }
    seek.addEventListener('change', () => { commitSeek(); });
    seek.addEventListener('pointerdown', () => { seekPointerDown = true; seeking = true; });
    seek.addEventListener('pointerup', () => { if (seekPointerDown) commitSeek(); });
    seek.addEventListener('pointercancel', () => { if (seekPointerDown) commitSeek(); });
    window.addEventListener('pointerup', () => { if (seekPointerDown) commitSeek(); }, true);

    vol.addEventListener('input', () => {
      seekingVol = true;
      const v = Number(vol.value) || 0;
      volLabel.textContent = v + '%';
      volToggleLabel.textContent = 'Громкость · ' + v + '%';
      vol.style.setProperty('--p', v + '%');
      setVolIcon(v, false);
    });
    vol.addEventListener('change', async () => {
      const v = Number(vol.value) || 0;
      seekingVol = false;
      await doAction('setVolume', { value: v });
    });
    vol.addEventListener('pointerdown', () => { seekingVol = true; });

    window.addEventListener('blur', () => { if (seekPointerDown) commitSeek(); });

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
    document.addEventListener('pointerdown', () => requestWakeLock());
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        requestWakeLock();
        if (!pollInFlight) poll(false);
        else schedulePoll();
        if (localPlaying && !seeking) {
          renderProgress(true, Date.now());
          scheduleFrame();
        }
      } else if (pollTimer) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
    });
    requestWakeLock();

    poll(false);
  </script>
</body>
</html>`;

// ---------- HTTP server ----------
async function handleRequest(req, res) {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const p = url.pathname;

    if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': Buffer.byteLength(INDEX_HTML),
        'Cache-Control': 'no-store',
      });
      res.end(INDEX_HTML);
      return;
    }

    if (req.method === 'GET' && p === '/ca.crt') {
      try {
        const data = readFileSync(path.join(__dirname, 'certs', 'ca.crt'));
        res.writeHead(200, { 'Content-Type': 'application/x-x509-ca-cert', 'Content-Length': data.length, 'Cache-Control': 'no-store' });
        res.end(data);
      } catch {
        json(res, 404, { ok: false, error: 'ca_not_found' });
      }
      return;
    }
    if (req.method === 'GET' && p === '/manifest.webmanifest') {
      const manifest = JSON.stringify({
        name: 'YM Remote — Яндекс Музыка',
        short_name: 'YM Remote',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#0f1115',
        theme_color: '#111318',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
        ]
      });
      res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(manifest);
      return;
    }
    if (req.method === 'GET' && p === '/sw.js') {
      const sw = [
        "self.addEventListener('install', (e) => { self.skipWaiting(); });",
        "self.addEventListener('activate', (e) => { e.waitUntil(self.clients.claim()); });",
        "self.addEventListener('fetch', (e) => {",
        "  const u = new URL(e.request.url);",
        "  if (u.pathname.startsWith('/api/')) { e.respondWith(fetch(e.request)); return; }",
        "  e.respondWith(fetch(e.request).catch(() => caches.match(e.request)));",
        "});",
        ""
      ].join('\n');
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(sw);
      return;
    }
    if (req.method === 'GET' && (p === '/icons/icon-192.png' || p === '/icons/icon-512.png')) {
      try {
        const file = path.join(__dirname, 'icons', p === '/icons/icon-192.png' ? 'icon-192.png' : 'icon-512.png');
        const data = readFileSync(file);
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': data.length, 'Cache-Control': 'public, max-age=86400' });
        res.end(data);
      } catch {
        json(res, 404, { ok: false, error: 'icon_not_found' });
      }
      return;
    }

    const simple = {
      '/api/status': { action: 'status' },
      '/api/next': { action: 'next' },
      '/api/prev': { action: 'prev' },
      '/api/toggle': { action: 'toggle' },
      '/api/play': { action: 'play' },
      '/api/pause': { action: 'pause' },
      '/api/volume': { action: 'volume' },
      '/api/volumeUp': { action: 'volumeUp' },
      '/api/volumeDown': { action: 'volumeDown' },
      '/api/muteToggle': { action: 'muteToggle' },
      '/api/like': { action: 'like' },
      '/api/shuffleToggle': { action: 'shuffleToggle' },
      '/api/appVolume': { action: 'appVolume' },
      '/api/appMuteToggle': { action: 'appMuteToggle' },
      '/api/repeatCycle': { action: 'repeatCycle' },
      '/api/dislike': { action: 'dislike' },
    };

    if (req.method === 'GET' && simple[p]) {
      const r = await sendCommand(simple[p]);
      return json(res, 200, r);
    }
    if (p === '/api/seek' && req.method === 'GET') {
      const position = Number(url.searchParams.get('position') || '0');
      const r = await sendCommand({ action: 'seek', position });
      return json(res, 200, r);
    }
    if (p === '/api/setAppVolume' && req.method === 'GET') {
      const value = Number(url.searchParams.get('value') || '0');
      const r = await sendCommand({ action: 'setAppVolume', value });
      return json(res, 200, r);
    }
    if (p === '/api/setVolume' && req.method === 'GET') {
      const value = Number(url.searchParams.get('value') || '0');
      const r = await sendCommand({ action: 'setVolume', value });
      return json(res, 200, r);
    }
    if (p === '/api/health' && req.method === 'GET') {
      return json(res, 200, { ok: true, ready, pending: waiters.length });
    }

    json(res, 404, { ok: false, error: 'not_found' });
  } catch (e) {
    json(res, 500, { ok: false, error: e && e.message ? e.message : String(e) });
  }
}

const server = http.createServer(handleRequest);

// HTTPS server (needed for PWA install + Wake Lock on Android). Certs are generated
// locally in ./certs (CA + server cert for this PC's LAN IP). If missing, HTTPS is skipped.
try {
  const httpsKey = readFileSync(path.join(__dirname, 'certs', 'server.key'));
  const httpsCert = readFileSync(path.join(__dirname, 'certs', 'server.crt'));
  const httpsServer = https.createServer({ key: httpsKey, cert: httpsCert }, handleRequest);
  httpsServer.listen(HTTPS_PORT, HOST, () => {
    console.log(`[https] listening on https://0.0.0.0:${HTTPS_PORT}`);
  });
  httpsServer.on('error', (e) => console.error('[https] error:', e.message));
  // Warn if the generated certificate no longer matches this PC's current IP(s)
  // (e.g. after DHCP address change). The cert SAN list is fixed at generation time.
  try {
    const certObj = new X509Certificate(httpsCert);
    const san = certObj.subjectAltName || '';
    const sanIps = san.split(',').map(x => x.trim().replace(/^IP Address:/i, '')).filter(Boolean);
    const myIps = getLanIPs().map(i => i.address);
    if (myIps.length && !myIps.some(ip => sanIps.includes(ip))) {
      console.log('[https] WARNING: certificate SAN (' + sanIps.join(', ') + ') does not include current IP(s): ' + myIps.join(', '));
      console.log('[https] Re-run generate-certs.ps1 and reinstall the CA on the phone, or fix this PC IP (DHCP reservation).');
    }
  } catch (e) { console.log('[https] cert check failed:', e.message); }
} catch (e) {
  console.log('[https] disabled (no certs in ./certs):', e.message);
}


// ---- mDNS responder (best effort): advertise http://ym-remote.local:<PORT> ----
// Lets the phone open the remote by name instead of typing the PC IP, where the
// OS/browser resolves .local (support varies). Failure here never blocks the server.
function startMdns() {
  const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  socket.on('error', (e) => {
    console.log('[mdns] disabled:', e.message);
    try { socket.close(); } catch {}
  });
  socket.bind(5353, '0.0.0.0', () => {
    try { socket.addMembership('224.0.0.251'); } catch (e) { console.log('[mdns] membership failed:', e.message); }
    console.log(`[mdns] http://ym-remote.local:${PORT}`);
  });
  socket.on('message', (msg, rinfo) => {
    try {
      const labels = 'ym-remote.local'.split('.').map(x => Buffer.from(x, 'utf8'));
      const needle = Buffer.concat(labels.map(l => Buffer.concat([Buffer.from([l.length]), l])));
      const idx = msg.indexOf(needle);
      if (idx < 0 || msg.length < idx + needle.length + 4) return;
      const qtype = msg.readUInt16BE(idx + needle.length + 1);
      if (qtype !== 1 && qtype !== 255 && qtype !== 28) return; // A / ANY / AAAA
      const ips = getLanIPs().map(i => i.address).filter(a => !a.startsWith('169.254.'));
      if (!ips.length) return;
      const qend = idx + needle.length + 4;
      const question = msg.subarray(12, qend);
      const answers = [];
      for (const ip of ips) {
        const parts = ip.split('.').map(Number);
        const hdr = Buffer.alloc(16);
        hdr.writeUInt16BE(0xc00c, 0); // name pointer
        hdr.writeUInt16BE(1, 2);      // type A
        hdr.writeUInt16BE(0x8001, 4); // cache-flush bit + IN
        hdr.writeUInt32BE(120, 6);    // TTL
        hdr.writeUInt16BE(4, 10);     // RDLENGTH
        Buffer.from(parts).copy(hdr, 12);
        answers.push(hdr);
      }
      const head = Buffer.alloc(12);
      msg.copy(head, 0, 0, 2);            // transaction id
      head.writeUInt16BE(0x8400, 2);      // QR + AA
      head.writeUInt16BE(1, 4);           // QDCOUNT
      head.writeUInt16BE(answers.length, 6); // ANCOUNT
      const packet = Buffer.concat([head, question, ...answers]);
      socket.send(packet, rinfo.port, rinfo.address, () => {});
    } catch {}
  });
}
try { startMdns(); } catch (e) { console.log('[mdns] disabled:', e.message); }

server.listen(PORT, HOST, () => {
  const ips = getLanIPs();
  const lines = [];
  lines.push('');
  lines.push('==============================================');
  lines.push('  YM Remote (Яндекс Музыка) — запущен');
  lines.push('==============================================');
  lines.push(`  Локально:  http://127.0.0.1:${PORT}`);
  const primaryLog = ips.find(i => i.address.startsWith('192.168.') || i.address.startsWith('10.') || i.address.startsWith('172.')) || ips[0];
  if (primaryLog) lines.push(`  HTTPS (PWA): https://${primaryLog.address}:${HTTPS_PORT}  (CA: http://${primaryLog.address}:${PORT}/ca.crt)`);
  if (ips.length) {
    lines.push('  С телефона (в той же Wi‑Fi сети):');
    for (const ip of ips) {
      lines.push(`    -> http://${ip.address}:${PORT}  (${ip.name})`);
    }
  } else {
    lines.push('  Не удалось определить LAN IP. Проверь подключение к сети.');
  }
  lines.push('');
  lines.push('  Оставь это окно открытым. Чтобы остановить — Ctrl+C.');
  lines.push('  Подсказка: чтобы IP не менялся после перезагрузки роутера,');
  lines.push('  запусти set-static-ip.bat от имени администратора (один раз).');
  lines.push('==============================================');
  lines.push('');
  console.log(lines.join('\n'));

  // Save current address for convenience
  try {
    const primary = ips.find(i => i.address.startsWith('192.168.') || i.address.startsWith('10.') || i.address.startsWith('172.')) || ips[0];
    const url = primary ? `http://${primary.address}:${PORT}` : `http://127.0.0.1:${PORT}`;
    writeFileSync(path.join(__dirname, 'current-address.txt'), url + '\r\n', 'utf8');
  } catch {}
  try { writeFileSync(path.join(__dirname, 'server.pid'), String(process.pid), 'utf8'); } catch {}
});

function cleanup() {
  try { unlinkSync(path.join(__dirname, 'server.pid')); } catch {}
  try { if (ps && !ps.killed) ps.kill(); } catch {}
  process.exit(0);
}
process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);
process.on('exit', () => { try { unlinkSync(path.join(__dirname, 'server.pid')); } catch {} });
