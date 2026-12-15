/**
 * View-once cache (US MOD MD)
 * Nov 2026 se WhatsApp web-class device ko view-once content nahi bhejta (Baileys #2930).
 * Do surteinin:
 *   1) session phone-class ho (browser: Browsers.android) -> content aata hai -> yahan cache hota hai
 *   2) web-class ho -> sirf stub aata hai -> pickVO { stub: true } deta hai, .vv saaf wajah batata hai
 */
const fs = require('fs');
const path = require('path');
const { downloadMediaMessage, normalizeMessageContent } = require('@whiskeysockets/baileys');

const ENABLED = true;
const DIR = path.join(process.cwd(), 'data', 'vocache');
const TTL_MS = 6 * 60 * 60 * 1000;
const MAX_FILE = 40 * 1024 * 1024;
const MAX_TOTAL = 150 * 1024 * 1024;
const TYPES = { imageMessage: 'image', videoMessage: 'video', audioMessage: 'audio' };
const WRAPPERS = ['viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension'];
const DESCEND = ['ephemeralMessage', 'documentWithCaptionMessage', 'editedMessage'];

try { fs.mkdirSync(DIR, { recursive: true }); } catch {}
const safe = (id) => String(id).replace(/[^\w-]/g, '_');
const binPath = (id) => path.join(DIR, safe(id) + '.bin');
const metaPath = (id) => path.join(DIR, safe(id) + '.json');

function isWrappedVO(message) {
    let cur = message;
    for (let i = 0; i < 5 && cur; i++) {
        if (WRAPPERS.some((k) => cur[k])) return true;
        const inner = DESCEND.map((k) => cur[k]?.message).find(Boolean);
        cur = inner;
    }
    return false;
}

/** null = view-once nahi | { stub: true } = view-once hai par content nahi | { type, content } = download karo */
function pickVO(message, id) {
    if (!message) return null;
    const wrapped = isWrappedVO(message);
    let cur;
    try { cur = normalizeMessageContent(message) || message; } catch { cur = message; }
    for (let i = 0; i < 5 && cur; i++) {
        const next = cur.ephemeralMessage?.message ?? cur.documentWithCaptionMessage?.message
            ?? cur.viewOnceMessage?.message ?? cur.viewOnceMessageV2?.message
            ?? cur.viewOnceMessageV2Extension?.message;
        if (!next) break;
        cur = next;
    }
    let type = Object.keys(cur || {}).find((k) => TYPES[k]);
    let content = type ? cur[type] : null;
    if (!content) {
        const ptv = message.ptvMessage || message.ephemeralMessage?.message?.ptvMessage;
        if (ptv) { type = 'videoMessage'; content = ptv; }
    }
    if (!content || !(wrapped || content.viewOnce)) return null;
    if (!content.mediaKey?.length) {
        // WhatsApp ne content hi nahi bheja -> yahi asli masla hai
        if (id) console.log(`[vocache] view-once STUB, content nahi (id ${id}) — web-class session`);
        return { stub: true };
    }
    return { type, content };
}

function isVoStub(message) { return !!pickVO(message)?.stub; }

async function doCapture(msg, sock) {
    if (!ENABLED) return;
    const id = msg?.key?.id;
    if (!id || fs.existsSync(binPath(id))) return;
    const vo = pickVO(msg.message, id);
    if (!vo || vo.stub) return;
    if (Number(vo.content.fileLength || 0) > MAX_FILE) {
        console.log(`[vocache] bahut bari file, skip (id ${id})`);
        return;
    }
    try {
        // downloadMediaMessage wrapper khud kholta hai + 404 pe reuploadRequest maangta hai
        const buf = await downloadMediaMessage(msg, 'buffer', {}, {
            logger: sock?.logger,
            reuploadRequest: sock?.updateMediaMessage,
        });
        if (!buf || buf.length < 100) { console.log(`[vocache] khali/chhota media (id ${id})`); return; }
        fs.writeFileSync(binPath(id), buf);
        fs.writeFileSync(metaPath(id), JSON.stringify({
            mediaType: TYPES[vo.type],
            mimetype: vo.content.mimetype || '',
            caption: vo.content.caption || '',
            ptt: !!vo.content.ptt,
        }));
        console.log(`[vocache] saved ${TYPES[vo.type]} id ${id} (${Math.round(buf.length / 1024)} KB)${msg.key.fromMe ? ' [apna]' : ''}`);
    } catch (e) {
        console.log(`[vocache] download fail (id ${id}): ${e.message}`);
        try { fs.unlinkSync(binPath(id)); } catch {}
    }
}

const inflight = new Map();
function capture(msg, sock) {
    const id = msg?.key?.id;
    if (!id) return Promise.resolve();
    if (inflight.has(id)) return inflight.get(id);
    const p = doCapture(msg, sock).catch(() => {}).finally(() => inflight.delete(id));
    inflight.set(id, p);
    return p;
}

async function ensureVoCache(msg, sock) {
    const id = msg?.key?.id;
    const hit = getVoCache(id);
    if (hit) return hit;
    await capture(msg, sock);
    return getVoCache(id);
}

function captureAll(messages, sock) {
    for (const m of messages || []) capture(m, sock).catch(() => {});
}

function getVoCache(id) {
    try {
        if (!id || !fs.existsSync(binPath(id))) return null;
        return { buffer: fs.readFileSync(binPath(id)), ...JSON.parse(fs.readFileSync(metaPath(id), 'utf8')) };
    } catch { return null; }
}

function cleanup() {
    try {
        const now = Date.now();
        const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.bin')).map((f) => {
            const p = path.join(DIR, f), st = fs.statSync(p);
            return { p, size: st.size, t: st.mtimeMs };
        }).sort((a, b) => a.t - b.t);
        let total = files.reduce((n, x) => n + x.size, 0);
        for (const x of files) {
            if (now - x.t > TTL_MS || total > MAX_TOTAL) {
                total -= x.size;
                try { fs.unlinkSync(x.p); } catch {}
                try { fs.unlinkSync(x.p.replace(/\.bin$/, '.json')); } catch {}
            }
        }
    } catch {}
}
const timer = setInterval(cleanup, 10 * 60 * 1000);
timer.unref?.();

function cacheCount() {
    try { return fs.readdirSync(DIR).filter((f) => f.endsWith('.bin')).length; } catch { return 0; }
}

module.exports = { captureAll, capture, getVoCache, ensureVoCache, cacheCount, pickVO, isVoStub, _pickVO: pickVO };