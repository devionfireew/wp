#!/usr/bin/env node
"use strict";

/**
 * ╔══════════════════════════════════════════════════════════════════════════╗
 * ║           DEI ENGINE PREMIUM v3.0.0 — AUTO PAIRING PROTOCOL             ║
 * ║  Automatic Pairing Code → Session Save → View Once Decryption → Web UI  ║
 * ╚══════════════════════════════════════════════════════════════════════════╝
 */

/* ───────────────────────── IMPORTS ───────────────────────── */
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  downloadContentFromMessage,
  delay,
  jidNormalizedUser,
  Browsers,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore
} = require("@whiskeysockets/baileys");

const fs = require("fs");
const path = require("path");
const http = require("http");
const readline = require("readline");
const pino = require("pino");
const chalk = require("chalk");

/* ───────────────────────── CONFIG ───────────────────────── */
const SESSION_DIR = path.join(process.cwd(), "sessions", "dei_session");
const PORT = process.env.PORT || 7860;
const LOG_DIR = path.join(process.cwd(), "logs");

/* ───────────────────────── DIRS ───────────────────────── */
[SESSION_DIR, LOG_DIR].forEach((dir) => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

/* ───────────────────────── LOGGER ───────────────────────── */
const logger = pino({ level: "silent" });

/* ───────────────────────── STATE ───────────────────────── */
let sock = null;
let botState = "WAITING FOR AUTH";
let vaultTransfers = 0;
let stopRequested = false;
let httpServer = null;
let eventClients = [];
let processedMessages = new Set();
const logs = [];
let bootTime = Date.now();

/* ───────────────────────── CHALK COLORS ───────────────────────── */
const { green, red, yellow, cyan, magenta, blue, white, bold, bgGreen, bgRed, bgBlack, bgCyan } = chalk;

/* ───────────────────────── UTILS ───────────────────────── */
function banner() {
  console.log(yellow(`
    ╔══════════════════════════════════════════════════════════════════════╗
    ║                                                                      ║
    ║     ██████╗ ███████╗██╗     ███████╗███╗   ██╗ ██████╗ ██╗███╗   ██╗║
    ║     ██╔══██╗██╔════╝██║     ██╔════╝████╗  ██║██╔════╝ ██║████╗  ██║║
    ║     ██║  ██║█████╗  ██║     █████╗  ██╔██╗ ██║██║  ███╗██║██╔██╗ ██║║
    ║     ██║  ██║██╔══╝  ██║     ██╔══╝  ██║╚██╗██║██║   ██║██║██║╚██╗██║║
    ║     ██████╔╝███████╗███████╗███████╗██║ ╚████║╚██████╔╝██║██║ ╚████║║
    ║     ╚═════╝ ╚══════╝╚══════╝╚══════╝╚═╝  ╚═══╝ ╚═════╝ ╚═╝╚═╝  ╚═══╝║
    ║                                                                      ║
    ║              ██████╗ ███████╗███╗   ███╗██╗██╗   ██╗███╗   ███╗      ║
    ║              ██╔══██╗██╔════╝████╗ ████║██║██║   ██║████╗ ████║      ║
    ║              ██████╔╝█████╗  ██╔████╔██║██║██║   ██║██╔████╔██║      ║
    ║              ██╔══██╗██╔══╝  ██║╚██╔╝██║██║██║   ██║██║╚██╔╝██║      ║
    ║              ██║  ██║███████╗██║ ╚═╝ ██║██║╚██████╔╝██║ ╚═╝ ██║      ║
    ║              ╚═╝  ╚═╝╚══════╝╚═╝     ╚═╝╚═╝ ╚═════╝ ╚═╝     ╚═╝      ║
    ║                                                                      ║
    ║         🔐  WHATSAPP AUTO-PAIRING + VIEW ONCE DECRYPTION ENGINE     ║
    ║                    DEVELOPED BY: DEVI                               ║
    ╚══════════════════════════════════════════════════════════════════════╝
  `));
}

function addLog(message) {
  const ts = new Date().toLocaleTimeString("en-US", { hour12: false });
  const entry = `[${ts}] ${message}`;
  logs.push(entry);
  if (logs.length > 200) logs.shift();
  console.log(cyan("[DEI]") + " " + white(message));
  broadcast({ log: entry, logs: logs.slice(-30), vaultTransfers, status: botState });
}

function broadcast(payload) {
  const data = `data: ${JSON.stringify(payload)}\n\n`;
  eventClients = eventClients.filter((c) => {
    try {
      c.res.write(data);
      return true;
    } catch (e) {
      return false;
    }
  });
}

function formatUptime(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

/* ───────────────────────── MESSAGE HANDLER ───────────────────────── */
async function handleMessages({ messages, type }) {
  if (type !== "notify" || !sock) return;

  for (const msg of messages) {
    try {
      if (processedMessages.has(msg.key.id)) continue;
      processedMessages.add(msg.key.id);
      if (processedMessages.size > 2000) {
        const it = processedMessages.values();
        processedMessages.delete(it.next().value);
      }

      if (!msg.key.fromMe) continue;

      const text =
        msg.message?.conversation ||
        msg.message?.extendedTextMessage?.text ||
        "";

      if (text.trim() !== ".vv") continue;

      const contextInfo = msg.message?.extendedTextMessage?.contextInfo;
      if (!contextInfo || !contextInfo.quotedMessage) {
        addLog("Trigger .vv ignored: not a reply to a message.");
        continue;
      }

      const quoted = contextInfo.quotedMessage;
      let viewOnce = null;
      if (quoted.viewOnceMessage) viewOnce = quoted.viewOnceMessage;
      else if (quoted.viewOnceMessageV2) viewOnce = quoted.viewOnceMessageV2;
      else if (quoted.viewOnceMessageV2Extension)
        viewOnce = quoted.viewOnceMessageV2Extension;

      if (!viewOnce) {
        addLog("Trigger .vv ignored: quoted message is not View Once.");
        continue;
      }

      /* ── INSTANT REACTION ── */
      try {
        await sock.sendMessage(msg.key.remoteJid, {
          react: { text: "🔓", key: msg.key }
        });
      } catch (reactErr) {
        addLog(`Reaction dispatch failed: ${reactErr.message}`);
      }

      /* ── EXTRACT MEDIA ── */
      const inner = viewOnce.message || viewOnce;
      let mediaMsg = null;
      let mediaType = null;

      if (inner.imageMessage) {
        mediaMsg = inner.imageMessage;
        mediaType = "image";
      } else if (inner.videoMessage) {
        mediaMsg = inner.videoMessage;
        mediaType = "video";
      } else if (inner.audioMessage) {
        mediaMsg = inner.audioMessage;
        mediaType = "audio";
      }

      if (!mediaMsg) {
        addLog("Trigger .vv failed: unsupported media type inside View Once.");
        continue;
      }

      /* ── DECRYPT / DOWNLOAD ── */
      addLog("Decrypting View Once media payload...");
      const stream = await downloadContentFromMessage(mediaMsg, mediaType);
      const chunks = [];
      for await (const chunk of stream) chunks.push(chunk);
      const buffer = Buffer.concat(chunks);

      /* ── ROUTE TO SELF-CHAT ── */
      const selfJid = sock.user?.id || sock.user?.jid;
      if (!selfJid) {
        addLog("Self-routing failed: unable to resolve owner JID.");
        continue;
      }

      const sendOptions = { [mediaType]: buffer };

      if (mediaType !== "audio") {
        sendOptions.caption =
          "*⚡ DEVI PREMIUM ON-DEMAND VAULT ⚡*\n\n" +
          "🔓 *Status:* Target Media Decrypted via Remote Trigger.";
      } else {
        sendOptions.ptt = mediaMsg.ptt || false;
        sendOptions.mimetype = mediaMsg.mimetype || "audio/ogg; codecs=opus";
      }

      if (mediaMsg.mimetype && mediaType !== "audio") {
        sendOptions.mimetype = mediaMsg.mimetype;
      }

      await sock.sendMessage(selfJid, sendOptions);

      vaultTransfers += 1;
      addLog(
        `Vault transfer #${vaultTransfers} completed. Media routed to self-chat.`
      );
      broadcast({ status: botState, vaultTransfers });
    } catch (err) {
      addLog(`Handler exception: ${err.message}`);
    }
  }
}

/* ───────────────────────── SOCKET LIFECYCLE ───────────────────────── */
async function startBot() {
  if (sock) {
    addLog("Start requested but socket is already active.");
    return { success: false, message: "Bot is already running" };
  }

  stopRequested = false;
  botState = "CONNECTING...";
  broadcast({ status: botState, vaultTransfers });
  addLog("Booting socket runtime...");

  try {
    const { state, saveCreds } = await useMultiFileAuthState(SESSION_DIR);

    const { version } = await fetchLatestBaileysVersion();

    sock = makeWASocket({
      version,
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, pino({ level: "fatal" })),
      },
      printQRInTerminal: false,
      logger,
      browser: Browsers.macOS("Chrome"),
      syncFullHistory: false,
      markOnlineOnConnect: true,
      keepAliveIntervalMs: 30000,
      connectTimeoutMs: 60000,
      defaultQueryTimeoutMs: 60000,
      emitOwnEvents: true
    });

    sock.ev.on("creds.update", saveCreds);

    sock.ev.on("connection.update", async (update) => {
      const { connection, lastDisconnect } = update;

      if (connection === "close") {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const wasLoggedOut = statusCode === DisconnectReason.loggedOut;

        if (stopRequested) {
          botState = "STOPPED / IDLE";
          sock = null;
          addLog("Socket gracefully terminated by operator.");
        } else if (!wasLoggedOut) {
          botState = "RECONNECTING...";
          addLog("Connection lost. Reconnecting in 3s...");
          broadcast({ status: botState, vaultTransfers });
          await delay(3000);
          if (!stopRequested) await startBot();
        } else {
          botState = "WAITING FOR AUTH";
          sock = null;
          addLog("Session logged out. Authentication required.");
          try {
            fs.rmSync(SESSION_DIR, { recursive: true, force: true });
            fs.mkdirSync(SESSION_DIR, { recursive: true });
          } catch (e) {}
        }
        broadcast({ status: botState, vaultTransfers });
      } else if (connection === "open") {
        botState = "CONNECTED / LIVE";
        addLog(`Socket LIVE — authenticated as ${sock.user?.id || "unknown"}`);
        broadcast({ status: botState, vaultTransfers });
      }
    });

    sock.ev.on("messages.upsert", handleMessages);

    return { success: true, message: "Bot socket bootstrap initiated" };
  } catch (err) {
    botState = "STOPPED / IDLE";
    sock = null;
    addLog(`Bootstrap failure: ${err.message}`);
    broadcast({ status: botState, vaultTransfers });
    return { success: false, message: err.message };
  }
}

async function stopBot() {
  if (!sock) {
    return { success: false, message: "Bot is not currently running" };
  }

  stopRequested = true;
  addLog("Stop requested. Closing socket listeners...");

  try {
    sock.ev.removeAllListeners();
    if (typeof sock.end === "function") {
      await sock.end();
    } else if (typeof sock.ws?.terminate === "function") {
      sock.ws.terminate();
    }
  } catch (e) {
    addLog(`Non-fatal error during shutdown: ${e.message}`);
  }

  sock = null;
  botState = "STOPPED / IDLE";
  addLog("Engine stopped. Status: STOPPED / IDLE");
  broadcast({ status: botState, vaultTransfers });

  return { success: true, message: "Bot stopped gracefully" };
}

/* ───────────────────────── AUTO PAIRING ENGINE ───────────────────────── */
async function autoPairingEngine() {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });

  console.log(bgBlack(greenBright("\n[DEI] Enter WhatsApp number with country code (e.g., 923001234567): ")));

  const phoneInput = await new Promise((resolve) => {
    rl.question(green("Number: "), (ans) => resolve(ans.trim()));
  });
  rl.close();

  const cleanPhone = phoneInput.replace(/[^0-9]/g, "");
  if (!cleanPhone || cleanPhone.length < 10) {
    console.log(bgBlack(redBright("\n[DEI] Invalid number format. Please restart and try again.\n")));
    process.exit(1);
  }

  botState = "CONNECTING...";
  broadcast({ status: botState, vaultTransfers });
  addLog("Initializing auto-pairing protocol...");

  try {
    const { state, saveCreds } = await useMultiFileAuthState(SESSION_DIR);
    const { version } = await fetchLatestBaileysVersion();

    sock = makeWASocket({
      version,
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, pino({ level: "fatal" })),
      },
      printQRInTerminal: false,
      logger,
      browser: Browsers.macOS("Chrome"),
      markOnlineOnConnect: true
    });

    sock.ev.on("creds.update", saveCreds);

    sock.ev.on("connection.update", async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr && !sock.authState.creds.registered) {
        /* ── GENERATE PAIRING CODE ── */
        try {
          await delay(2000);
          const code = await sock.requestPairingCode(cleanPhone);
          const formattedCode = code?.match(/.{1,4}/g)?.join("-") || code;

          console.log("\n");
          console.log(yellow("╔══════════════════════════════════════════════════════════════╗"));
          console.log(yellow("║                                                              ║"));
          console.log(yellow("║           🔐  DEI PREMIUM PAIRING CODE  🔐                    ║"));
          console.log(yellow("║                                                              ║"));
          console.log(yellow("╠══════════════════════════════════════════════════════════════╣"));
          console.log(yellow("║                                                              ║"));
          console.log(cyan(`║              ${formattedCode}                                ║`));
          console.log(yellow("║                                                              ║"));
          console.log(yellow("╠══════════════════════════════════════════════════════════════╣"));
          console.log(yellow("║  STEP 1: Open WhatsApp on your phone                        ║"));
          console.log(yellow("║  STEP 2: Go to Settings → Linked Devices                     ║"));
          console.log(yellow("║  STEP 3: Tap 'Link a Device'                                  ║"));
          console.log(yellow("║  STEP 4: Choose 'Link with phone number instead'              ║"));
          console.log(yellow("║  STEP 5: Enter the code above                               ║"));
          console.log(yellow("║                                                              ║"));
          console.log(yellow("║  ⚡ Session will auto-save once linked!                      ║"));
          console.log(yellow("╚══════════════════════════════════════════════════════════════╝"));
          console.log("\n");

          addLog(`Pairing code generated: ${formattedCode}`);
          addLog("Waiting for device link confirmation...");
        } catch (pairErr) {
          addLog(`Pairing code generation failed: ${pairErr.message}`);
        }
      }

      if (connection === "open") {
        botState = "CONNECTED / LIVE";
        addLog(`✅ AUTHENTICATED & LIVE as ${sock.user?.id}`);
        addLog("Session credentials saved to disk. Auto-reconnect enabled.");
        broadcast({ status: botState, vaultTransfers });
      } else if (connection === "close") {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        if (statusCode === DisconnectReason.loggedOut) {
          botState = "WAITING FOR AUTH";
          sock = null;
          addLog("Pairing rejected or logged out.");
        } else {
          botState = "RECONNECTING...";
          addLog("Connection dropped. Reconnecting...");
          await delay(3000);
          await autoPairingEngine();
        }
        broadcast({ status: botState, vaultTransfers });
      }
    });

    sock.ev.on("messages.upsert", handleMessages);

  } catch (err) {
    console.error(red("[DEI] Pairing initialization failed:"), err.message);
    botState = "WAITING FOR AUTH";
    broadcast({ status: botState, vaultTransfers });
  }
}

/* ───────────────────────── HTTP DASHBOARD ───────────────────────── */
const dashboardHtml = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>DEI ENGINE PREMIUM v3</title>
<style>
*{margin:0;padding:0;box-sizing:border-box}
body{background:#030305;color:#e2e8f0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;min-height:100vh;overflow-x:hidden}
.blob{position:fixed;border-radius:50%;filter:blur(120px);opacity:.3;z-index:0;animation:float 25s infinite ease-in-out}
.blob-1{width:600px;height:600px;background:radial-gradient(circle,#4f46e5,transparent);top:-15%;left:-15%;animation-delay:0s}
.blob-2{width:500px;height:500px;background:radial-gradient(circle,#06b6d4,transparent);bottom:-15%;right:-15%;animation-delay:-8s}
.blob-3{width:400px;height:400px;background:radial-gradient(circle,#ec4899,transparent);top:45%;left:55%;animation-delay:-16s}
@keyframes float{0%,100%{transform:translate(0,0) scale(1)}33%{transform:translate(40px,-40px) scale(1.15)}66%{transform:translate(-30px,30px) scale(.9)}}
.container{position:relative;z-index:1;max-width:1200px;margin:0 auto;padding:48px 24px}
header{text-align:center;margin-bottom:56px}
.logo{font-size:3rem;font-weight:900;letter-spacing:-.03em;background:linear-gradient(135deg,#06b6d4,#8b5cf6,#ec4899);-webkit-background-clip:text;-webkit-text-fill-color:transparent;margin-bottom:10px;filter:drop-shadow(0 0 30px rgba(139,92,246,.3))}
.subtitle{color:#64748b;font-size:.9rem;letter-spacing:.15em;text-transform:uppercase}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:24px;margin-bottom:32px}
.glass-card{background:rgba(255,255,255,.02);backdrop-filter:blur(24px);-webkit-backdrop-filter:blur(24px);border:1px solid rgba(255,255,255,.06);border-radius:28px;padding:32px;box-shadow:0 8px 32px rgba(0,0,0,.4),inset 0 1px 0 rgba(255,255,255,.05);transition:transform .4s cubic-bezier(.4,0,.2,1),box-shadow .4s}
.glass-card:hover{transform:translateY(-6px);box-shadow:0 16px 48px rgba(0,0,0,.5),inset 0 1px 0 rgba(255,255,255,.08)}
.card-header{display:flex;align-items:center;justify-content:space-between;margin-bottom:24px}
.card-title{font-size:.8rem;text-transform:uppercase;letter-spacing:.12em;color:#94a3b8;font-weight:700}
.status-badge{display:inline-flex;align-items:center;gap:12px;padding:12px 24px;border-radius:999px;font-weight:800;font-size:.95rem;letter-spacing:.03em;border:1px solid;box-shadow:0 0 40px rgba(0,0,0,.2)}
.status-badge.connected{background:rgba(34,197,94,.08);color:#4ade80;border-color:rgba(34,197,94,.2);box-shadow:0 0 40px rgba(34,197,94,.12)}
.status-badge.stopped{background:rgba(239,68,68,.08);color:#f87171;border-color:rgba(239,68,68,.2);box-shadow:0 0 40px rgba(239,68,68,.12)}
.status-badge.waiting{background:rgba(245,158,11,.08);color:#fbbf24;border-color:rgba(245,158,11,.2);box-shadow:0 0 40px rgba(245,158,11,.12)}
.status-badge.connecting{background:rgba(59,130,246,.08);color:#60a5fa;border-color:rgba(59,130,246,.2);box-shadow:0 0 40px rgba(59,130,246,.12)}
.pulse-dot{width:12px;height:12px;border-radius:50%;background:currentColor;position:relative}
.pulse-dot::after{content:'';position:absolute;inset:-5px;border-radius:50%;border:2px solid currentColor;opacity:0;animation:pulse-ring 2.5s infinite}
@keyframes pulse-ring{0%{transform:scale(.7);opacity:.8}100%{transform:scale(3);opacity:0}}
.stat-value{font-size:4rem;font-weight:900;background:linear-gradient(135deg,#06b6d4,#8b5cf6);-webkit-background-clip:text;-webkit-text-fill-color:transparent;line-height:1;letter-spacing:-.02em}
.stat-label{color:#64748b;font-size:.9rem;margin-top:10px;font-weight:500}
.controls{display:flex;gap:20px;flex-wrap:wrap}
.btn{flex:1;min-width:160px;padding:18px 36px;border:none;border-radius:18px;font-size:1.05rem;font-weight:800;cursor:pointer;transition:all .35s cubic-bezier(.4,0,.2,1);position:relative;overflow:hidden;text-transform:uppercase;letter-spacing:.08em;display:flex;align-items:center;justify-content:center;gap:10px}
.btn::before{content:'';position:absolute;inset:0;background:linear-gradient(135deg,rgba(255,255,255,.25),transparent);opacity:0;transition:opacity .35s}
.btn:hover::before{opacity:1}
.btn:hover{transform:translateY(-4px)}
.btn:active{transform:translateY(-1px)}
.btn-start{background:linear-gradient(135deg,#059669,#10b981);color:#fff;box-shadow:0 10px 40px rgba(5,150,105,.25)}
.btn-start:hover{box-shadow:0 14px 50px rgba(5,150,105,.45)}
.btn-stop{background:linear-gradient(135deg,#dc2626,#f43f5e);color:#fff;box-shadow:0 10px 40px rgba(220,38,38,.25)}
.btn-stop:hover{box-shadow:0 14px 50px rgba(220,38,38,.45)}
.btn:disabled{opacity:.4;cursor:not-allowed;transform:none!important}
.terminal{background:rgba(0,0,0,.55);border:1px solid rgba(255,255,255,.08);border-radius:24px;padding:28px;font-family:'SF Mono','Consolas','Monaco',monospace;font-size:.82rem;line-height:1.8;color:#4ade80;height:340px;overflow-y:auto;position:relative;box-shadow:inset 0 2px 12px rgba(0,0,0,.4)}
.terminal::before{content:'DEI ENGINE v3 TERMINAL — LIVE';position:absolute;top:14px;right:24px;font-size:.65rem;color:#475569;letter-spacing:.15em;font-weight:700}
.terminal-line{opacity:0;animation:fadeIn .4s forwards;margin-bottom:2px}
@keyframes fadeIn{to{opacity:1}}
.terminal::-webkit-scrollbar{width:6px}
.terminal::-webkit-scrollbar-track{background:transparent}
.terminal::-webkit-scrollbar-thumb{background:rgba(255,255,255,.08);border-radius:3px}
.footer{text-align:center;margin-top:56px;color:#475569;font-size:.75rem;letter-spacing:.08em;font-weight:500}
.divider{height:1px;background:linear-gradient(90deg,transparent,rgba(255,255,255,.08),transparent);margin:36px 0}
.version-pill{display:inline-block;padding:6px 16px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08);border-radius:999px;font-size:.75rem;color:#64748b;margin-top:16px;font-weight:600;letter-spacing:.05em}
@media(max-width:768px){.logo{font-size:2rem}.stat-value{font-size:2.8rem}.grid{grid-template-columns:1fr}.container{padding:24px 16px}}
</style>
</head>
<body>
<div class="blob blob-1"></div>
<div class="blob blob-2"></div>
<div class="blob blob-3"></div>
<div class="container">
<header>
<div class="logo">DEI ENGINE PREMIUM</div>
<div class="subtitle">v3.0.0 — Auto-Pairing + Secure View Once Decryption Protocol</div>
<div class="version-pill">Node.js Backend + WhatsApp Automation Framework</div>
</header>
<div class="grid">
<div class="glass-card">
<div class="card-header"><div class="card-title">System Status</div></div>
<div id="statusBadge" class="status-badge waiting"><div class="pulse-dot"></div><span id="statusText">WAITING FOR AUTH</span></div>
</div>
<div class="glass-card">
<div class="card-header"><div class="card-title">Vault Transfers</div></div>
<div class="stat-value" id="vaultCount">0</div>
<div class="stat-label">On-Demand Decryptions</div>
</div>
<div class="glass-card">
<div class="card-header"><div class="card-title">Engine Uptime</div></div>
<div class="stat-value" id="uptimeVal">0s</div>
<div class="stat-label">Runtime Since Boot</div>
</div>
</div>
<div class="glass-card" style="margin-bottom:32px">
<div class="card-header"><div class="card-title">Control Center</div></div>
<div class="controls">
<button class="btn btn-start" id="btnStart" onclick="startBot()">&#9654; Start Bot</button>
<button class="btn btn-stop" id="btnStop" onclick="stopBot()">&#9632; Stop Bot</button>
</div>
</div>
<div class="glass-card">
<div class="card-header"><div class="card-title">Live Terminal Stream</div></div>
<div class="terminal" id="terminal">
<div class="terminal-line">> DEI Engine Premium v3 boot sequence initialized...</div>
<div class="terminal-line">> Auto-pairing protocol loaded.</div>
<div class="terminal-line">> Awaiting operator commands...</div>
</div>
</div>
<div class="footer">DEI ENGINE PREMIUM v3 — Auto-Pairing WhatsApp Automation &copy; 2026</div>
</div>
<script>
const terminal=document.getElementById('terminal');
const statusBadge=document.getElementById('statusBadge');
const statusText=document.getElementById('statusText');
const vaultCount=document.getElementById('vaultCount');
const btnStart=document.getElementById('btnStart');
const btnStop=document.getElementById('btnStop');
const uptimeVal=document.getElementById('uptimeVal');

function addLog(msg){const line=document.createElement('div');line.className='terminal-line';line.textContent='> '+msg;terminal.appendChild(line);terminal.scrollTop=terminal.scrollHeight;}
function updateStatus(status,count){statusText.textContent=status;statusBadge.className='status-badge';if(status==='CONNECTED / LIVE')statusBadge.classList.add('connected');else if(status==='STOPPED / IDLE')statusBadge.classList.add('stopped');else if(status==='WAITING FOR AUTH')statusBadge.classList.add('waiting');else statusBadge.classList.add('connecting');if(count!==undefined)vaultCount.textContent=count;}
async function startBot(){btnStart.disabled=true;addLog('Control: START BOT requested by operator...');try{const res=await fetch('/api/start',{method:'POST'});const data=await res.json();addLog('Control: '+data.message);}catch(e){addLog('Control Error: '+e.message);}finally{setTimeout(()=>btnStart.disabled=false,2500);}}
async function stopBot(){btnStop.disabled=true;addLog('Control: STOP BOT requested by operator...');try{const res=await fetch('/api/stop',{method:'POST'});const data=await res.json();addLog('Control: '+data.message);}catch(e){addLog('Control Error: '+e.message);}finally{setTimeout(()=>btnStop.disabled=false,2500);}}
let evtSource;
function connectSSE(){evtSource=new EventSource('/api/events');evtSource.onmessage=(e)=>{const data=JSON.parse(e.data);if(data.status)updateStatus(data.status,data.vaultTransfers);if(data.log)addLog(data.log);};evtSource.onerror=()=>{addLog('Telemetry stream interrupted. Reconnecting...');setTimeout(connectSSE,3000);};}
fetch('/api/status').then(r=>r.json()).then(data=>{updateStatus(data.status,data.vaultTransfers);addLog('Telemetry sync: status='+data.status+' | vaults='+data.vaultTransfers);}).catch(()=>addLog('Telemetry sync failed.'));
connectSSE();
let uptimeSec=0;setInterval(()=>{uptimeSec++;const h=Math.floor(uptimeSec/3600);const m=Math.floor((uptimeSec%3600)/60);const s=uptimeSec%60;uptimeVal.textContent=h>0?h+'h '+m+'m '+s+'s':m>0?m+'m '+s+'s':s+'s';},1000);
</script>
</body>
</html>`;

function startHttpServer() {
  httpServer = http.createServer((req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");

    if (req.method === "OPTIONS") {
      res.writeHead(200);
      res.end();
      return;
    }

    if (req.url === "/" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(dashboardHtml.replace('${PORT}', String(PORT)));
    } else if (req.url === "/api/status" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          status: botState,
          vaultTransfers,
          uptime: formatUptime(Math.floor((Date.now() - bootTime) / 1000))
        })
      );
    } else if (req.url === "/api/start" && req.method === "POST") {
      startBot().then((result) => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(result));
      });
    } else if (req.url === "/api/stop" && req.method === "POST") {
      stopBot().then((result) => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(result));
      });
    } else if (req.url === "/api/events" && req.method === "GET") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive"
      });

      const clientId = Date.now() + Math.random();
      const client = { id: clientId, res };
      eventClients.push(client);

      res.write(
        `data: ${JSON.stringify({
          status: botState,
          vaultTransfers,
          logs: logs.slice(-20)
        })}\n\n`
      );

      req.on("close", () => {
        eventClients = eventClients.filter((c) => c.id !== clientId);
      });
    } else {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Not Found" }));
    }
  });

  httpServer.listen(PORT, () => {
    console.log(cyan(`[DEI] Dashboard live at http://localhost:${PORT}`));
    addLog(`HTTP dashboard server bound to port ${PORT}`);
  });
}

/* ───────────────────────── MAIN ENTRY ───────────────────────── */
async function main() {
  banner();

  /* Boot HTTP server immediately */
  startHttpServer();

  /* Check for existing session */
  const credsPath = path.join(SESSION_DIR, "creds.json");
  const hasSession = fs.existsSync(credsPath);

  if (hasSession) {
    console.log(green("\n[DEI] ✅ Previous session detected. Auto-restoring connection...\n"));
    addLog("Previous session detected. Auto-restoring connection...");
    await startBot();
  } else {
    console.log(yellow("\n[DEI] ⚠ No session credentials found. Terminal authentication required.\n"));
    addLog("No session credentials found. Terminal authentication required.");
    await autoPairingEngine();
  }
}

main().catch((err) => {
  console.error(red("[DEI] Fatal initialization error:"), err);
  process.exit(1);
});
