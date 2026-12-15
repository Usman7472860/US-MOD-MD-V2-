/**
 * US MOD MD — WhatsApp Bot
 * Developed & Owned by: USMAN KHAN CHACHAR
 * GitHub / Credit must remain intact. Do not remove or alter this header.
 * Unauthorized redistribution without credit is a violation of the license.
 */

const { downloadMediaMessage } = require('@whiskeysockets/baileys');

// vocache ka shape version ke saath badal sakta hai — missing export pe crash na ho
const voLib = require('../../lib/vocache');
const getVoCache = voLib.getVoCache;
const ensureVoCache = typeof voLib.ensureVoCache === 'function' ? voLib.ensureVoCache : async () => null;
const pickVO = typeof voLib.pickVO === 'function' ? voLib.pickVO : () => null;
const cacheCount = typeof voLib.cacheCount === 'function' ? voLib.cacheCount : () => -1;

console.log('[ViewOnce] vocache exports:', Object.keys(voLib).join(','));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ─── Helper: wrappers kholo (ephemeral + view-once + document-caption) ────────
function unwrap(node) {
    let m = node, guard = 0;
    while (m && guard++ < 6) {
        const next = m.ephemeralMessage?.message ?? m.viewOnceMessage?.message
            ?? m.viewOnceMessageV2?.message ?? m.viewOnceMessageV2Extension?.message
            ?? m.documentWithCaptionMessage?.message;
        if (!next) break;
        m = next;
    }
    return m;
}

// ─── Helper: media nikalo ────────────────────────────────────────────────────
function extractMedia(msgNode) {
    if (!msgNode) return null;
    const inner = unwrap(msgNode);
    if (inner.imageMessage) {
        return { mediaMsg: inner.imageMessage, type: 'image', caption: inner.imageMessage.caption || '' };
    }
    if (inner.videoMessage) {
        return { mediaMsg: inner.videoMessage, type: 'video', caption: inner.videoMessage.caption || '' };
    }
    if (inner.audioMessage) {
        return {
            mediaMsg: inner.audioMessage,
            type: 'audio',
            caption: '',
            mimetype: inner.audioMessage.mimetype || 'audio/ogg; codecs=opus',
            ptt: inner.audioMessage.ptt !== undefined ? inner.audioMessage.ptt : true
        };
    }
    return null;
}

// ─── Helper: participant mera hi hai? (PN ya LID, dono) ──────────────────────
function senderIsMe(sock, ctx) {
    const mePN = String(sock.user?.id || '').split(':')[0].split('@')[0];
    const meLID = String(sock.user?.lid || '').split(':')[0].split('@')[0];
    const part = String(ctx?.participant || '').split(':')[0].split('@')[0];
    return !!part && (part === mePN || part === meLID);
}

// ─── Helper: owner ki self chat. PN pehle, LID fallback (LID pe send fail ho sakta hai) ──
async function selfJidOf(sock) {
    const id = sock.user?.id || '';
    if (id && !id.includes('@lid')) return id.split(':')[0].split('@')[0] + '@s.whatsapp.net';
    const lidJid = (id || sock.user?.lid || '').split(':')[0].split('@')[0];
    if (!lidJid) return null;
    try {
        const pn = await sock.signalRepository?.lidMapping?.getPNForLID?.(lidJid + '@lid');
        if (pn) return pn;
    } catch { }
    return lidJid + '@lid';
}

// ─── Helper: kahan se aaya (group naam 10 min cache, warna har view-once pe call) ──
const _gName = new Map();
async function whereLabel(sock, jid) {
    if (!String(jid).endsWith('@g.us')) return 'Private chat';
    const hit = _gName.get(jid);
    if (hit && Date.now() - hit.t < 600000) return `Group: ${hit.n}`;
    try {
        const meta = await sock.groupMetadata(jid);
        const n = meta.subject || String(jid).split('@')[0];
        _gName.set(jid, { n, t: Date.now() });
        return `Group: ${n}`;
    } catch { return 'Group'; }
}

const NOT_AVAILABLE =
    '⚠️ Ye view-once yahan nahi khul sakta.\n\n' +
    'Wajah: November 2026 se WhatsApp view-once media *web-class* (linked/bot) device ko bhejta hi nahi — ' +
    'sirf khali envelope aata hai, mediaKey bhi nahi hota. Is liye download kuch bhi nahi ho sakta.\n\n' +
    'Hal: session ko Android (phone-class) device bana kar *re-pair* karo — phir content asal mein aata hai aur ' +
    'auto-cache + .vv dono chal jate hain.\n\n' +
    'Filhaal: naya view-once normal photo ki tarah bhej do.';

// ─── Manual .vv — reveal owner ki self chat mein jata hai ─────────────────────
async function viewonceCommand(sock, chatId, message) {
    const ctx = message.message?.extendedTextMessage?.contextInfo || {};
    const quoted = ctx.quotedMessage;
    const quotedId = ctx.stanzaId;

    console.log('[ViewOnce] quoted keys:', quoted ? Object.keys(quoted) : 'NO QUOTED');

    // Message aate hi cache hua media — server se hatne ke baad bhi chalta hai
    let cached = getVoCache(quotedId);
    console.log(`[ViewOnce] cache ${cached ? 'HIT' : 'MISS'} for ${quotedId} (cache mein ${cacheCount()} file)`);

    // PDO view-once ke liye kaam nahi karta (lib is type ko exclude karta hai) — sirf best-effort, short wait
    if (!cached && quotedId && typeof sock.requestPlaceholderResend === 'function') {
        const probe = extractMedia(quoted);
        if (!probe?.mediaMsg?.mediaKey) {
            const isGroup = String(chatId).endsWith('@g.us');
            try {
                await sock.requestPlaceholderResend({
                    remoteJid: chatId,
                    id: quotedId,
                    fromMe: senderIsMe(sock, ctx),
                    participant: isGroup ? ctx.participant : undefined
                });
            } catch (e) { console.log('[ViewOnce] resend fail:', e.message); }
            for (let i = 0; i < 3 && !cached; i++) { await sleep(1500); cached = getVoCache(quotedId); }
            console.log(`[ViewOnce] resend ke baad cache ${cached ? 'HIT' : 'MISS'}`);
        }
    }

    if (!quoted && !cached) {
        return sock.sendMessage(chatId, {
            text: '❌ Kisi view-once image, video ya audio ko reply karo.'
        }, { quoted: message });
    }

    const info = cached
        ? {
            type: cached.mediaType, caption: cached.caption,
            mimetype: cached.mimetype || 'audio/ogg; codecs=opus', ptt: cached.ptt
        }
        : extractMedia(quoted);

    // Media hi nahi, ya media hai magar mediaKey khali (content WhatsApp ne withhold kiya)
    const m = info?.mediaMsg || {};
    const emptyKey = !cached && !m.mediaKey?.length;
    if (!info || emptyKey) {
        return sock.sendMessage(chatId, { text: NOT_AVAILABLE }, { quoted: message });
    }

    try {
        const pseudo = {
            key: {
                remoteJid: chatId,
                id: quotedId,
                fromMe: senderIsMe(sock, ctx),
                participant: String(chatId).endsWith('@g.us') ? ctx.participant : undefined
            },
            message: quoted
        };

        const buffer = cached
            ? cached.buffer
            : await downloadMediaMessage(pseudo, 'buffer', {}, {
                logger: sock.logger,
                reuploadRequest: sock.updateMediaMessage
            });

        // Reveal hamesha owner ki self chat mein — jahan se .vv aaya wahan nahi
        const selfJid = (await selfJidOf(sock)) || chatId;
        const requester = message.key.participant || message.key.remoteJid || '';
        const reqNum = requester.split('@')[0];
        const where = await whereLabel(sock, chatId);
        const head = `👁️ *View Once (.vv)*\n👤 ${message.pushName || reqNum} (${reqNum})\n💬 ${where}`;
        const cap = `${head}${info.caption ? `\n📝 ${info.caption}` : ''}`;

        console.log('[ViewOnce] Reveal owner ko:', selfJid);

        if (info.type === 'image') {
            await sock.sendMessage(selfJid, { image: buffer, caption: cap });
        } else if (info.type === 'video') {
            await sock.sendMessage(selfJid, { video: buffer, caption: cap });
        } else {
            // Audio pe caption nahi lagta — header alag text mein
            await sock.sendMessage(selfJid, { text: head });
            await sock.sendMessage(selfJid, {
                audio: buffer, mimetype: info.mimetype, ptt: info.ptt
            });
        }

        // Requester ko chhota ack (owner ki self chat mein .vv kiya to ack nahi)
        if (chatId !== selfJid) {
            try {
                const ack = await sock.sendMessage(chatId, { text: '👁️ Owner ko bhej diya.' }, { quoted: message });
                setTimeout(() => { sock.sendMessage(chatId, { delete: ack.key }).catch(() => { }); }, 5000);
            } catch { }
        }

        // .vv message delete karo (5 sec baad)
        setTimeout(() => {
            sock.sendMessage(chatId, { delete: message.key }).catch(() => { });
        }, 5000);

    } catch (e) {
        console.error('[ViewOnce] .vv error:', e.message);
        await sock.sendMessage(chatId, { text: NOT_AVAILABLE }, { quoted: message });
    }
}

// ─── Auto: aate hi view-once media owner ki self chat mein ────────────────────
// main.js har incoming message pe handleAutoViewOnce(sock, message) bulata hai.
// Group ho ya private — dono owner ki chat mein jate hain, sender + jagah ke saath.
const AUTO_FORWARD = true;   // band karna ho to false

async function handleAutoViewOnce(sock, message) {
    if (!AUTO_FORWARD || !message?.key || message.key.fromMe) return;

    const vo = pickVO(message.message);
    const stub = message.key.isViewOnce ||
        (message.messageStubParameters || []).includes('Message absent from node');
    if (!vo && !stub) return;                            // view-once hai hi nahi

    const selfJid = await selfJidOf(sock);
    if (!selfJid) return;

    const cached = await ensureVoCache(message, sock);   // download + disk cache (.vv ke liye bhi)
    if (!cached) {
        if (vo?.stub || stub) console.log(`[ViewOnce] auto: ${message.key.id} — content nahi mila`);
        return;
    }

    const from = (message.key.participant || message.key.remoteJid || '').split('@')[0];
    const where = await whereLabel(sock, message.key.remoteJid);
    const head = `👁️ *View Once (auto)*\n👤 ${message.pushName || from} (${from})\n💬 ${where}`;
    const cap = `${head}${cached.caption ? `\n📝 ${cached.caption}` : ''}`;

    if (cached.mediaType === 'image') {
        await sock.sendMessage(selfJid, { image: cached.buffer, caption: cap });
    } else if (cached.mediaType === 'video') {
        await sock.sendMessage(selfJid, { video: cached.buffer, caption: cap });
    } else if (cached.mediaType === 'audio') {
        await sock.sendMessage(selfJid, { text: head });
        await sock.sendMessage(selfJid, {
            audio: cached.buffer, mimetype: cached.mimetype || 'audio/ogg; codecs=opus', ptt: !!cached.ptt
        });
    }
}

// Dono import style chalte hain: require(...) ya { viewonceCommand, handleAutoViewOnce }
module.exports = viewonceCommand;
module.exports.viewonceCommand = viewonceCommand;
module.exports.handleAutoViewOnce = handleAutoViewOnce;