/**
 * US MOD MD — WhatsApp Bot
 * Developed & Owned by: USMAN KHAN CHACHAR
 * GitHub / Credit must remain intact. Do not remove or alter this header.
 * Unauthorized redistribution without credit is a violation of the license.
 */

/**
 * US MOD MD - Bot (Bot-Hosting) + Pairing API
 */

const { Boom } = require('@hapi/boom');
const fs = require('fs');
const http = require('http');
const path = require('path');
const chalk = require('chalk');
const { rmSync } = require('fs');

const settings = require('./settings');
require('./config.js');
const {
    handleMessages,
    handleGroupParticipantUpdate,
    handleStatus,
    handleIncomingCall,
    restorePendingTempBans,
} = require('./main');
const store = require('./sido/store');

const {
    default: makeWASocket,
    Browsers, // VIEW-ONCE
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
    fetchLatestWaWebVersion,
    makeCacheableSignalKeyStore,
    jidNormalizedUser,
    delay,
} = require('@whiskeysockets/baileys');
const NodeCache = require('node-cache');
const pino = require('pino');

// ════════════════════════════════════════════════════════════
// VIEW-ONCE DEVICE CLASS
// Nov 2026 se WhatsApp view-once content sirf phone-class companion ko
// bhejta hai. Web-class (Ubuntu/Chrome) session ko sirf khali envelope
// milta hai: key.isViewOnce + koi message nahi, ya
// messageStubParameters: ["Message absent from node"] — mediaKey bhi
// nahi hota, is liye download kuch bhi nahi ho sakta. Baileys #2930.
//
// Tuple ka shape [browserName, platform, version] hai — platform INDEX 1 pe.
// Lib andar se browser[1].includes('android') check karti hai, is liye
// literal fallback mein bhi 'Android' index 1 pe hi rakhna hai.
//
// ANDROID IDENTITY + PAIRING CODE REJECT HOTA HAI (PR #2201 comments).
// Is liye panel ka QR button (`/api/qr`) primary hai, code (`/api/pair`)
// secondary — dono maujood hain.
// ════════════════════════════════════════════════════════════
const WA_BROWSER = (Browsers && typeof Browsers.android === 'function')
    ? Browsers.android('13')
    : ['Chrome', 'Android', '13'];

console.log(chalk.cyan(`🌐 WA browser tuple: ${JSON.stringify(WA_BROWSER)} (index 1 = platform)`));
if (String(WA_BROWSER[1] || '').toLowerCase() !== 'android') {
    console.log(chalk.yellow('⚠️ platform ANDROID nahi hai — view-once content nahi aayega'));
}

// ════════════════════════════════════════════════════════════
// IDEMPOTENCY GUARD
// index.js is the bot's entrypoint (npm start runs this file) AND it
// is also require()'d from plugins/owner/pair.js to reuse
// startPairingSession(). Node normally caches modules so a second
// require() just returns the cached exports without re-running this
// file — but if anything ever loads this file under a different path
// (different cwd, symlink, etc.) it would re-run all of the code below
// and try to bind API_PORT a second time -> EADDRINUSE, which is what
// caused the bot-band/restart-loop you saw. This flag makes the whole
// startup block (banner, intervals, HTTP server, loadExistingSessions)
// run at most once per process, no matter how many times the file is
// required.
// ════════════════════════════════════════════════════════════
if (global.__US_MOD_MD_BOOTED__) {
    module.exports = global.__US_MOD_MD_EXPORTS__;
    return;
}
global.__US_MOD_MD_BOOTED__ = true;

// ── Startup credit banner ─────────────────────────────────────
console.log(chalk.cyan(`
╔══════════════════════════════════════════╗
║      US MOD MD - WhatsApp Bot            ║
║ Developed & Owned by: USMAN KHAN CHACHAR ║
║ Unauthorized resale/republish without    ║
║ credit is prohibited.                    ║
╚══════════════════════════════════════════╝
`));

// Init store
store.readFromFile();
setInterval(() => store.writeToFile(), settings.storeWriteInterval || 60_000); // 60s instead of 10s

// ── Graceful shutdown helper ──────────────────────────────────
// Closes the HTTP server (releasing the port) before exiting, so a
// fast restart never hits EADDRINUSE. exitServerThenProcess() is used
// everywhere instead of a bare process.exit(1).
let httpServerRef = null; // assigned once the server below is created
function exitServerThenProcess(code) {
    if (httpServerRef) {
        httpServerRef.close(() => process.exit(code));
        // Safety net: if close() hangs (e.g. open keep-alive sockets),
        // force exit after 2s so the bot doesn't hang forever.
        setTimeout(() => process.exit(code), 2000);
    } else {
        process.exit(code);
    }
}

// ── Auto-restart on uncaught errors ──────────────────────────
process.on('uncaughtException', (err) => {
    console.error('💥 uncaughtException:', err.message);
    console.log('🔄 Restarting in 5s...');
    setTimeout(() => exitServerThenProcess(1), 5000);
});
process.on('unhandledRejection', (reason) => {
    console.error('💥 unhandledRejection:', reason);
    console.log('🔄 Restarting in 5s...');
    setTimeout(() => exitServerThenProcess(1), 5000);
});

// ── RAM + Disk monitor ────────────────────────────────────────
const { execSync } = require('child_process');

function getDiskUsagePercent() {
    try {
        const out = execSync("df . | tail -1 | awk '{print $5}'").toString().trim();
        return parseInt(out.replace('%', '')) || 0;
    } catch { return 0; }
}

function cleanOldFiles(dir, maxAgeMs) {
    try {
        if (!fs.existsSync(dir)) return;
        const files = fs.readdirSync(dir);
        let deleted = 0;
        for (const file of files) {
            const filePath = path.join(dir, file);
            try {
                const stats = fs.statSync(filePath);
                if (stats.isFile() && Date.now() - stats.mtimeMs > maxAgeMs) {
                    fs.unlinkSync(filePath);
                    deleted++;
                }
            } catch {}
        }
        if (deleted > 0) console.log(`🗑️ Cleaned ${deleted} file(s) from ${dir}`);
    } catch {}
}

// ── RAM monitor: run every 15 seconds ────────────────────────
setInterval(() => {
    const ram = process.memoryUsage().rss / 1024 / 1024;
    const heap = process.memoryUsage().heapUsed / 1024 / 1024;

    // ⚠️ 750MB — trigger GC + clear caches before it gets critical
    if (ram > 750) {
        console.log(`⚠️ RAM ${ram.toFixed(0)}MB — clearing caches...`);
        if (global.gc) global.gc();
        if (global.mediaCache) global.mediaCache = {};
        if (global.msgCache) global.msgCache = {};
        if (global.downloadCache) global.downloadCache = {};
        // Clean temp files immediately
        cleanOldFiles(path.join(__dirname, 'temp'), 5 * 60 * 1000);    // 5 min old
        cleanOldFiles(path.join(__dirname, 'tmp'), 5 * 60 * 1000);
        cleanOldFiles(path.join(__dirname, 'downloads'), 5 * 60 * 1000);
    }

    // 🚨 850MB — bot band hone wala hai, restart karo
    if (ram > 850) {
        console.log(`🚨 RAM ${ram.toFixed(0)}MB CRITICAL — restarting now!`);
        exitServerThenProcess(1);
    }
}, 15_000); // check every 15 seconds

// ── Disk check: run every 5 minutes ─────────────────────────
setInterval(() => {
    const diskUsed = getDiskUsagePercent();
    if (diskUsed >= 85) {
        console.log(`⚠️ Disk ${diskUsed}% full — cleaning temp files...`);
        cleanOldFiles(path.join(__dirname, 'temp'), 30 * 60 * 1000);
        cleanOldFiles(path.join(__dirname, 'logs'), 60 * 60 * 1000);
        cleanOldFiles(path.join(__dirname, 'baileys_store'), 2 * 60 * 60 * 1000);
    }
    if (diskUsed >= 95) {
        console.log(`🚨 Disk ${diskUsed}% CRITICAL — force restarting!`);
        exitServerThenProcess(1);
    }
}, 5 * 60 * 1000); // disk check every 5 minutes

// ── Pending pairing requests: phone -> { resolve, reject } ──
const pendingPairings = new Map();

// ── Sessions map: phone -> sock ──
const activeSessions = new Map();

// ── Live QR per phone (QR pairing mode) ──
const latestQR = new Map();
const qrWaiters = new Map();
const QR_TTL_MS = 3 * 60 * 1000;

const qrImg = (data) => `https://api.qrserver.com/v1/create-qr-code/?size=400x400&data=${encodeURIComponent(data)}`;

// POST /api/qr pehle QR ka intezar karta hai — listener isse resolve karta hai
function waitForQR(phone, ms) {
    return new Promise((resolve) => {
        const t = setTimeout(() => { qrWaiters.delete(phone); resolve(null); }, ms);
        qrWaiters.set(phone, (url) => { clearTimeout(t); qrWaiters.delete(phone); resolve(url); });
    });
}

// ─────────────────────────────────────────
// Pairing API Server (for Vercel frontend)
// ─────────────────────────────────────────
const API_PORT = process.env.PORT || process.env.SERVER_PORT || 3000;
const API_SECRET = settings.apiSecret || 'usman-md-secret';

function jsonRes(res, code, data) {
    res.writeHead(code, {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type,x-api-secret',
    });
    res.end(JSON.stringify(data));
}

function parseBody(req) {
    return new Promise(resolve => {
        let b = '';
        req.on('data', c => b += c);
        req.on('end', () => { try { resolve(JSON.parse(b)); } catch { resolve({}); } });
    });
}

const apiServer = http.createServer(async (req, res) => {
    // CORS preflight
    if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type,x-api-secret', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' }); return res.end(); }

    const url = req.url.split('?')[0];

    // Serve static files from web/
    if (req.method === 'GET' && (url === '/' || url === '/index.html')) {
        const htmlPath = path.join(__dirname, 'web', 'index.html');
        if (fs.existsSync(htmlPath)) {
            res.writeHead(200, { 'Content-Type': 'text/html' });
            return res.end(fs.readFileSync(htmlPath, 'utf8'));
        }
        res.writeHead(404); return res.end('Panel not found');
    }

    if (req.method === 'GET' && url === '/owner.jpg') {
        const candidates = [
            path.join(__dirname, 'web', 'owner.jpg'),
            path.join(__dirname, 'Usmods', 'bot_image.jpg'),
            path.join(__dirname, 'assets', 'bot_image.jpg'),
        ];
        const imgPath = candidates.find(p => fs.existsSync(p));
        if (imgPath) {
            res.writeHead(200, { 'Content-Type': 'image/jpeg' });
            return res.end(fs.readFileSync(imgPath));
        }
        res.writeHead(404); return res.end('Not found');
    }

    // Health check (used by railway.toml healthcheckPath)
    if (req.method === 'GET' && url === '/health') {
        return jsonRes(res, 200, { success: true, status: 'ok', uptime: process.uptime() });
    }

    // Standalone QR page (public, khud refresh hota hai) — /qr?phone=92300...
    if (req.method === 'GET' && url === '/qr') {
        const phone = (new URL(req.url, 'http://x').searchParams.get('phone') || '').replace(/[^0-9]/g, '');
        const e = latestQR.get(phone);
        res.writeHead(200, { 'Content-Type': 'text/html' });
        if (!e || Date.now() - e.t > QR_TTL_MS) {
            return res.end('<meta http-equiv="refresh" content="3"><body style="font:16px system-ui;padding:24px">QR ka intezar... (auto refresh)</body>');
        }
        return res.end(`<meta http-equiv="refresh" content="4"><body style="font:16px system-ui;padding:24px;text-align:center">
<h3>WhatsApp → Linked devices → Link a device</h3>
<img src="${qrImg(e.qr)}" width="400" height="400">
<p>${phone}</p></body>`);
    }

    // Auth check for API routes
    const secret = req.headers['x-api-secret'];
    if (secret !== API_SECRET) return jsonRes(res, 401, { success: false, message: 'Unauthorized' });

    // POST /pair — pairing CODE (panel ka "Get Pairing Code")
    if (req.method === 'POST' && (url === '/pair' || url === '/api/pair')) {
        const body = await parseBody(req);
        const phone = (body.phone || '').replace(/[^0-9]/g, '');
        if (!phone || phone.length < 10) return jsonRes(res, 400, { success: false, message: 'Valid phone number dalo' });

        // Panel ke do alag button hain — /api/pair = code, /api/qr = QR
        const mode = String(body.mode || 'code').toLowerCase();
        try {
            console.log(chalk.cyan(`Connecting: ${phone} (mode=${mode})`));
            const code = await startPairingSession(phone, { wantCode: mode === 'code', mode });
            return jsonRes(res, 200, { success: true, mode, code });
        } catch (e) {
            return jsonRes(res, 500, { success: false, message: e.message });
        }
    }

    // POST /api/qr — QR mode start karo, pehla QR image URL return karo
    if (req.method === 'POST' && (url === '/api/qr' || url === '/qr/start')) {
        const body = await parseBody(req);
        const phone = (body.phone || '').replace(/[^0-9]/g, '');
        if (!phone || phone.length < 10) return jsonRes(res, 400, { success: false, message: 'Valid phone number dalo' });
        if (activeSessions.get(phone)?.status === 'connected') {
            return jsonRes(res, 200, { success: false, message: 'Yeh number already connected hai' });
        }
        // Waiter pehle register — QR pehle 3 second mein bhi aa sakta hai
        const wait = waitForQR(phone, 25000);
        try {
            latestQR.delete(phone);
            await startPairingSession(phone, { mode: 'qr' });
            const img = await wait;
            if (!img) return jsonRes(res, 200, { success: false, message: 'QR nahi aaya — dobara try karo' });
            return jsonRes(res, 200, { success: true, qr: img });
        } catch (e) {
            qrWaiters.delete(phone);
            return jsonRes(res, 500, { success: false, message: e.message });
        }
    }

    // GET /api/qr — panel ka poll (status + naya QR)
    if (req.method === 'GET' && url === '/api/qr') {
        const phone = (new URL(req.url, 'http://x').searchParams.get('phone') || '').replace(/[^0-9]/g, '');
        if (!phone) return jsonRes(res, 400, { success: false, status: 'expired' });
        if (activeSessions.get(phone)?.status === 'connected') return jsonRes(res, 200, { status: 'connected' });
        const e = latestQR.get(phone);
        if (e && Date.now() - e.t <= QR_TTL_MS) return jsonRes(res, 200, { status: 'connecting', qr: qrImg(e.qr) });
        return jsonRes(res, 200, { status: 'expired' });
    }

    // GET /sessions — list active sessions
    if (req.method === 'GET' && (url === '/sessions' || url === '/api/sessions')) {
        const sessions = [];
        for (const [phone, data] of activeSessions.entries()) {
            sessions.push({ phone, status: data.status, name: data.name || phone });
        }
        return jsonRes(res, 200, { success: true, sessions });
    }

    // POST /disconnect
    if (req.method === 'POST' && (url === '/disconnect' || url === '/api/disconnect')) {
        const body = await parseBody(req);
        const phone = (body.phone || '').replace(/[^0-9]/g, '');
        if (!phone) return jsonRes(res, 400, { success: false, message: 'Phone required' });
        const s = activeSessions.get(phone);
        if (s?.sock) { try { await s.sock.logout(); } catch {} }
        activeSessions.delete(phone);
        latestQR.delete(phone);
        qrWaiters.delete(phone);
        try { fs.rmSync(`./sessions/session_${phone}`, { recursive: true, force: true }); } catch {}
        return jsonRes(res, 200, { success: true });
    }

    jsonRes(res, 404, { success: false, message: 'Not found' });

}).listen(API_PORT, '0.0.0.0', () => {
    console.log(chalk.cyan(`🔌 Pairing API running on port ${API_PORT}`));
});
httpServerRef = apiServer;

// ─────────────────────────────────────────
// Start a WhatsApp session for a phone
// ─────────────────────────────────────────
const SESSIONS_DIR = './sessions';
if (!fs.existsSync(SESSIONS_DIR)) fs.mkdirSync(SESSIONS_DIR);


// ── WA version: Baileys' bundled/"master" version is OLD (2.3000.1043857760) and WhatsApp
// answers old clients with 405 "Connection Failure". Get the real current WA Web version.
let _waVersionCache = null;
async function getWaVersion() {
    if (_waVersionCache && Date.now() - _waVersionCache.t < 30 * 60 * 1000) return _waVersionCache.v;
    let v = null, src = '';
    try {
        const r = await fetchLatestWaWebVersion({});
        if (r?.version && r.isLatest !== false) { v = r.version; src = 'web.whatsapp.com'; }
    } catch {}
    if (!v) {
        try {
            const res = await fetch('https://raw.githubusercontent.com/wppconnect-team/wa-version/main/versions.json');
            const j = await res.json();
            const m = String(j.currentVersion || '').match(/(\d+)\.(\d+)\.(\d+)/);
            if (m) { v = [+m[1], +m[2], +m[3]]; src = 'wppconnect'; }
        } catch {}
    }
    if (!v) {
        const r = await fetchLatestBaileysVersion();
        v = r.version; src = 'baileys-default';
    }
    console.log(chalk.cyan(`🌐 WA version: ${v.join('.')} (${src})`));
    _waVersionCache = { v, t: Date.now() };
    return v;
}

async function startPairingSession(phone, opts = {}) {
    const wantCode = opts.wantCode === true;
    const wantQR = opts.mode === 'qr';
    const existing = activeSessions.get(phone);
    if (existing?.status === 'connected') throw new Error('Yeh number already connected hai');
    // Naya code maangne se pehle purana half-open socket band karo (warna 2 sockets same creds pe lad ke code invalid kar dete hain)
    if ((wantCode || wantQR) && existing?.sock && existing.status !== 'connected') {
        try { existing.sock.ws?.close(); } catch {}
        activeSessions.delete(phone);
        try { fs.rmSync(`${SESSIONS_DIR}/session_${phone}`, { recursive: true, force: true }); } catch {}
    }

    // Is phone ka naya socket = nayi generation. Purane sockets ke late events ignore honge.
    const myGen = (sessionGen.get(phone) || 0) + 1;
    sessionGen.set(phone, myGen);

    return new Promise(async (resolve, reject) => {
        try {
            const sessionPath = `${SESSIONS_DIR}/session_${phone}`;

            // VIEW-ONCE: android identity sirf FRESH registration pe lagti hai.
            // Purana creds utha liya to bot chup chaap web-class hi ban jata hai
            // (registered=true dekh kar koi naya code bhi nahi maangta) aur
            // view-once wapas band ho jata hai.
            const ENFORCE_ANDROID = true;
            if (ENFORCE_ANDROID && fs.existsSync(`${sessionPath}/creds.json`)) {
                try {
                    const c = JSON.parse(fs.readFileSync(`${sessionPath}/creds.json`, 'utf8'));
                    if (c.platform && c.platform !== 'android') {
                        console.log(chalk.yellow(`[${phone}] session platform="${c.platform}" — android chahiye, folder saaf kiya`));
                        fs.rmSync(sessionPath, { recursive: true, force: true });
                    }
                } catch {}
            }

            const version = await getWaVersion();
            const { state: authState, saveCreds } = await useMultiFileAuthState(sessionPath);
            const msgRetryCounterCache = new NodeCache();

            const sock = makeWASocket({
                version,
                logger: pino({ level: 'silent' }),
                printQRInTerminal: false,
                // VIEW-ONCE: phone-class device — web-class ko WhatsApp view-once content nahi bhejta
                browser: WA_BROWSER,
                auth: {
                    creds: authState.creds,
                    keys: makeCacheableSignalKeyStore(authState.keys, pino({ level: 'fatal' })),
                },
                markOnlineOnConnect: true,
                syncFullHistory: false,
                getMessage: async (key) => {
                    const jid = jidNormalizedUser(key.remoteJid);
                    const msg = await store.loadMessage(jid, key.id);
                    return msg?.message || '';
                },
                msgRetryCounterCache,
                defaultQueryTimeoutMs: 60000,
                connectTimeoutMs: 60000,
                keepAliveIntervalMs: 10000,
            });

            sock._gen = myGen;
            sock._wantQR = wantQR;
            activeSessions.set(phone, { sock, status: wantQR ? 'waiting-qr' : 'connecting', name: phone });
            sock.ev.on('creds.update', saveCreds);
            store.bind(sock.ev);

            setTimeout(async () => {
                try {
                    if (sock.authState.creds.registered || sock.authState.creds.me) {
                        // Already paired — no code needed, connecting silently
                        resolve('already-connected');
                        return;
                    }
                    if (wantQR) {
                        // QR khud connection.update se aata hai — socket khula rakho
                        console.log(chalk.cyan(`[${phone}] QR ka intezar — 3 minute`));
                        setTimeout(() => {
                            if (!sock.authState.creds.me) {
                                console.log(chalk.yellow(`[${phone}] QR timeout — session saaf`));
                                try { sock.ws?.close(); } catch {}
                                activeSessions.delete(phone);
                                latestQR.delete(phone);
                                try { fs.rmSync(sessionPath, { recursive: true, force: true }); } catch {}
                            }
                        }, 180000);
                        resolve('qr');
                        return;
                    }
                    if (!wantCode) {
                        // Boot/reconnect of a half-made session: DON'T request a new code
                        // (it would invalidate the code the user is typing). Drop it.
                        console.log(chalk.yellow(`🧹 [${phone}] unpaired leftover session — skipped, dobara /pair se code lo`));
                        try { sock.ws?.close(); } catch {}
                        activeSessions.delete(phone);
                        try { fs.rmSync(sessionPath, { recursive: true, force: true }); } catch {}
                        resolve('no-code');
                        return;
                    }
                    let code = await sock.requestPairingCode(phone);
                    code = code?.match(/.{1,4}/g)?.join('-') || code;
                    console.log(chalk.bgGreen(`[Pair] ${phone}: ${code}`));
                    resolve(code);
                } catch (e) {
                    reject(e);
                }
            }, 3000);

            registerSocketEvents(sock, phone);

        } catch (e) {
            reject(e);
        }
    });
}

// consecutive failed reconnects per phone (reset on 'open')
const retryCount = new Map();
const sessionGen = new Map();   // phone -> latest socket generation
const MAX_RETRIES = 8;

function registerSocketEvents(sock, phone) {
    // ── Passkey ("Shortcake") notifications: Baileys has no handler, so the
    // server never gets an ACK and the link hangs. ACK them manually.
    for (const type of ['passkey_prologue_request', 'crsc_continuation']) {
        try {
            sock.ws.on(`CB:notification,type:${type}`, async (node) => {
                console.log(chalk.magenta(`🔑 [${phone}] WhatsApp sent "${type}" — passkey flow detected`));
                try {
                    await sock.sendNode({
                        tag: 'ack',
                        attrs: { id: node.attrs.id, class: 'notification', to: node.attrs.from, type: node.attrs.type },
                    });
                } catch (e) { console.log(`[${phone}] ack failed:`, e.message); }
            });
        } catch {}
    }

    // View-once media message aate hi cache karo (.vv ke liye)
    // VIEW-ONCE: sock pass hota hai taake 404 pe reuploadRequest maangi ja sake
    try {
        const vo = require('./lib/vocache');
        sock.ev.on('messages.upsert', ({ messages, type }) => { if (type === 'notify') vo.captureAll(messages, sock); });
    } catch (e) { console.log('[vocache] load nahi hua:', e.message); }

    // QR mode: har naye QR ko log + /api/qr + waiter pe publish karo
    if (sock._wantQR) {
        sock.ev.on('connection.update', ({ qr }) => {
            if (!qr) return;
            latestQR.set(phone, { qr, t: Date.now() });
            const img = qrImg(qr);
            console.log(chalk.bgCyan(`[QR ${phone}] naya QR — browser mein kholo: ${img}`));
            qrWaiters.get(phone)?.(img);
            try { require('qrcode-terminal').generate(qr, { small: true }); } catch {}
        });
    }

    sock.ev.on('connection.update', async ({ connection, lastDisconnect }) => {
        if (sessionGen.get(phone) !== sock._gen) return;   // purana socket, ignore
        if (connection === 'open') {
            retryCount.set(phone, 0);
            latestQR.delete(phone);
            const name = sock.user?.name || phone;
            activeSessions.set(phone, { sock, status: 'connected', name });
            console.log(chalk.green(`✅ Connected: ${name} (${phone})`));
            console.log(chalk.cyan(`   platform: ${JSON.stringify(WA_BROWSER[1])} | session creds platform: ${sock.authState?.creds?.platform || '?'}`));
            try { restorePendingTempBans(sock); } catch {}
        }
        if (connection === 'close') {
            const code = lastDisconnect?.error?.output?.statusCode;
            const reason = lastDisconnect?.error?.message || 'unknown';
            console.log(chalk.yellow(`⚠️ Closed [${phone}] code=${code} reason="${reason}"`));

            try { sock.ws?.close(); } catch {}

            // Pairing poori nahi hui (code time-out / reject): reconnect ki koshish ULTA nuksaan karti hai
            // (WhatsApp 401/428 deta hai aur linking temporarily block ho sakti hai). Saaf karo, naya code lo.
            const paired = !!sock.authState?.creds?.me;
            if (!paired && code !== DisconnectReason.restartRequired && code !== 515) {
                console.log(chalk.red(`🛑 [${phone}] pairing adhoori reh gayi (code=${code}). Session saaf — naya code/QR lo aur 1 minute ke andar dalo.`));
                activeSessions.delete(phone);
                retryCount.delete(phone);
                latestQR.delete(phone);
                try { fs.rmSync(`./sessions/session_${phone}`, { recursive: true, force: true }); } catch {}
                return;
            }

            const loggedOut = code === DisconnectReason.loggedOut || code === 401;
            if (loggedOut) {
                console.log(chalk.red(`❌ Logged out: ${phone} — WhatsApp ne session invalid kar diya, dobara pair karo`));
                activeSessions.delete(phone);
                retryCount.delete(phone);
                try { fs.rmSync(`./sessions/session_${phone}`, { recursive: true, force: true }); } catch {}
                return;
            }

            // 440 = same session open somewhere else (e.g. old panel/Railway still running)
            if (code === DisconnectReason.connectionReplaced || code === 440) {
                console.log(chalk.red(`🛑 [${phone}] connectionReplaced — koi aur server same session chala raha hai. Purana instance band karo.`));
                activeSessions.delete(phone);
                return;
            }

            // 515 = normal restart right after pairing, reconnect immediately
            if (code === DisconnectReason.restartRequired || code === 515) {
                activeSessions.set(phone, { status: 'reconnecting', name: phone });
                await delay(1000);
                startPairingSession(phone).catch(() => {});
                return;
            }

            const n = (retryCount.get(phone) || 0) + 1;
            retryCount.set(phone, n);
            if (n > MAX_RETRIES) {
                console.log(chalk.red(`🛑 [${phone}] ${MAX_RETRIES} baar reconnect fail (last code=${code}). Ruk gaya — loop se ban ka risk hota hai. Logs check karo, phir restart/re-pair karo.`));
                activeSessions.delete(phone);
                return;
            }
            const wait = Math.min(5000 * 2 ** (n - 1), 120000);
            console.log(chalk.yellow(`🔄 Reconnecting [${phone}] try ${n}/${MAX_RETRIES} in ${wait / 1000}s`));
            activeSessions.set(phone, { status: 'reconnecting', name: phone });
            await delay(wait);
            startPairingSession(phone).catch(() => {});
        }
    });

    sock.ev.on('messages.upsert', async (chatUpdate) => {
        try {
            const mek = chatUpdate.messages[0];
            if (!mek?.key) return; // VIEW-ONCE: content-less stub bhi chahiye (key.isViewOnce)

            // VIEW-ONCE: `mek.message` ko mutate nahi karte — vocache listener ko
            // same object milta hai, aur mutation se uska pickVO ganda data dekh sakta hai.
            const inner = (mek.message && Object.keys(mek.message)[0] === 'ephemeralMessage')
                ? mek.message.ephemeralMessage.message
                : mek.message;
            const msg = (inner === mek.message) ? mek : { ...mek, message: inner };

            if (msg.key?.remoteJid === 'status@broadcast') {
                await handleStatus(sock, chatUpdate);
                return;
            }
            if (chatUpdate.type === 'notify') await handleMessages(sock, { ...chatUpdate, messages: [msg] }, true);
        } catch (e) { console.error(`[${phone}] msg error:`, e); }
    });

    sock.ev.on('group-participants.update', async (update) => {
        try { await handleGroupParticipantUpdate(sock, update); } catch (e) { console.error(`[${phone}] group update error:`, e); }
    });

    sock.ev.on('call', async (callEvent) => {
        try { await handleIncomingCall(sock, callEvent); } catch (e) { console.error(`[${phone}] call error:`, e); }
    });

    sock.ev.on('contacts.update', update => {
        for (let contact of update) {
            const id = contact.id;
            if (store && store.contacts) store.contacts[id] = { id, name: contact.notify };
        }
    });
}

// ─────────────────────────────────────────
// Auto-load existing sessions on startup
// ─────────────────────────────────────────
async function loadExistingSessions() {
    if (!fs.existsSync(SESSIONS_DIR)) return;
    const folders = fs.readdirSync(SESSIONS_DIR)
        .filter(f => f.startsWith('session_') && fs.statSync(`${SESSIONS_DIR}/${f}`).isDirectory())
        .map(f => f.replace('session_', ''));

    console.log(chalk.cyan(`📂 Loading ${folders.length} existing session(s)...`));
    for (const phone of folders) {
        // RAM check — agar 180MB se zyada hai toh wait karo
        let ramMB = process.memoryUsage().rss / 1024 / 1024;
        let waited = 0;
        while (ramMB > 700 && waited < 30000) {
            console.log(chalk.yellow(`Waiting... RAM ${ramMB.toFixed(0)}MB high, next session hold...`));
            await delay(5000);
            waited += 5000;
            ramMB = process.memoryUsage().rss / 1024 / 1024;
        }
        try {
            console.log(chalk.cyan(`Connecting: ${phone} (RAM: ${ramMB.toFixed(0)}MB)`));
            await startPairingSession(phone);
        } catch (e) {
            // silent — connection.update will log the result
        }
        await delay(3000);
    }
}

loadExistingSessions();

// (auto-restart handlers are registered above at startup)

module.exports = { startPairingSession, activeSessions };
global.__US_MOD_MD_EXPORTS__ = module.exports;