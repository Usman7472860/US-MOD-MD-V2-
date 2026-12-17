import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  S_WHATSAPP_NET,
  downloadContentFromMessage,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  getBinaryNodeChild,
  getInteractiveResponse,
  jidNormalizedUser,
  makeCacheableSignalKeyStore,
  useMultiFileAuthState,
  type DownloadableMessage,
  type MediaType,
  type proto,
  type WASocket,
  type WAMessage,
} from '@whiskeysockets/baileys';
import { Boom } from '@hapi/boom';
import pino from 'pino';
import QRCode from 'qrcode';
import { COMMAND_CATALOG } from '../src/shared/commandCatalog.ts';
import {
  BOT_BRAND_NAME,
  BOT_OWNER_NAME,
  type ActivityLogEntry,
  type BotSessionInfo,
  type CapturedStatusMeta,
  type KeepAliveStatus,
  type LogCategory,
  type PairingMethod,
  type SessionSettings,
} from '../src/shared/types.ts';
import { executeBotCommand, formatSafarKiDuaMessage } from './commandEngine.ts';
import { downloadRemoteMediaBuffer } from './downloader.ts';
import { sendCarouselDecksToWhatsApp, sendSingleOwnerCardToWhatsApp } from './menuCards.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const SESSIONS_DIR = path.resolve(DATA_DIR, 'sessions');
const STATE_FILE = path.resolve(DATA_DIR, 'state.json');

fs.mkdirSync(SESSIONS_DIR, { recursive: true });

const silentLogger = pino({ level: 'silent' });

export const DEFAULT_SESSION_SETTINGS: SessionSettings = {
  botName: 'US MOD MD V2',
  prefix: '.',
  mode: 'public',
  ownerNumber: '',
  deviceProfile: 'web',
  autoRead: true,
  autoTyping: true,
  autoStatusView: true,
  autoStatusReact: true,
  statusReactEmojis: ['💚'],
  autoStatusSave: false,
  antiLink: false,
  antiDelete: true,
  antiDeleteMode: 'dm',
  antiViewOnce: true,
  welcomeEnabled: false,
  autoReconnect: true,
  disabledCommands: [],
  safarDuaGroups: [],
};

// Tuned for low RAM & tiny disk storage on Bot-Hosting.net (256MB-512MB containers)
const MAX_CACHED_MESSAGES = 150;
const MAX_CACHED_STATUSES = 20;
const MAX_MEDIA_BYTES = 12 * 1024 * 1024;
const PRECACHE_MEDIA_BYTES = 4 * 1024 * 1024;
const MAX_DISK_VO_ENTRIES = 12;

type SupportedMediaKind = 'image' | 'video' | 'audio' | 'sticker' | 'document';

interface ExtractedMediaInfo {
  kind: SupportedMediaKind;
  media: DownloadableMessage;
  caption: string;
  mimetype?: string;
  ptt?: boolean;
  fileName?: string;
  isViewOnce: boolean;
  fileLength: number;
}

interface DiskViewOnceMeta {
  id: string;
  chatId: string;
  chatAltId: string;
  senderJid: string;
  senderName: string;
  kind: SupportedMediaKind;
  caption: string;
  mimetype?: string;
  ptt?: boolean;
  fileName?: string;
  timestamp: number;
}

interface CachedMessageEntry {
  id: string;
  chatId: string;
  chatAltId: string;
  senderJid: string;
  senderName: string;
  fromMe: boolean;
  timestamp: number;
  text: string;
  fullMsg: WAMessage;
  rawMessage: proto.IMessage;
  mediaInfo: ExtractedMediaInfo | null;
  mediaBuffer: Buffer | null;
}

interface PersistedState {
  sessions: Array<{
    id: string;
    label: string;
    phoneNumber: string;
    method: PairingMethod;
    createdAt: number;
    messagesHandled: number;
    commandsExecuted: number;
    settings: SessionSettings;
  }>;
  disabledCommands: string[];
  selfPingEnabled: boolean;
  externalPingUrl: string;
}

interface CachedStatusEntry {
  meta: CapturedStatusMeta;
  rawMessage: proto.IMessage;
  mediaInfo: ExtractedMediaInfo | null;
  mediaBuffer: Buffer | null;
  textContent: string;
}

interface ManagedSession {
  info: BotSessionInfo;
  socket: WASocket | null;
  reconnectTimer: NodeJS.Timeout | null;
  pairCodeRequested: boolean;
  stopping: boolean;
  messageCache: Map<string, CachedMessageEntry>;
  pendingViewOnceKeys: Map<string, WAMessage['key']>;
  statusCache: CachedStatusEntry[];
  sentBotMessageIds: Set<string>;
  recoveredDeletedIds: Set<string>;
  knownNewsletters: Map<string, { jid: string; name: string }>;
}

export function sanitizeSessionId(raw: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (cleaned.length < 3 || cleaned.length > 40) {
    throw new Error('Session ID must be 3 to 40 alphanumeric characters.');
  }
  return cleaned;
}

export function sanitizePhoneNumber(raw: string): string {
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  // Normalize accidental leading 0 right after common country codes (e.g. 9203... -> 923...)
  const ccZeroFix: Array<[string, number]> = [
    ['920', 2],
    ['910', 2],
    ['9710', 3],
    ['9660', 3],
    ['440', 2],
    ['620', 2],
    ['8800', 3],
  ];
  for (const [prefix, ccLen] of ccZeroFix) {
    if (digits.startsWith(prefix) && digits.length >= ccLen + 9) {
      digits = digits.slice(0, ccLen) + digits.slice(ccLen + 1);
      break;
    }
  }
  if (digits.startsWith('0')) {
    throw new Error(
      'Include your country code without leading 0 (e.g. 923161407016 instead of 03161407016).',
    );
  }
  if (digits.length < 8 || digits.length > 15) {
    throw new Error(
      'Enter a valid WhatsApp phone number with country code (8–15 digits, e.g. 923161407016).',
    );
  }
  return digits;
}

function getSafeSessionDir(sessionId: string): string {
  const safeId = sanitizeSessionId(sessionId);
  const resolved = path.resolve(SESSIONS_DIR, safeId);
  if (!resolved.startsWith(SESSIONS_DIR + path.sep)) {
    throw new Error('Invalid session storage path.');
  }
  return resolved;
}

function isSessionRegisteredOnDisk(sessionDir: string): boolean {
  const credsPath = path.join(sessionDir, 'creds.json');
  if (!fs.existsSync(credsPath)) return false;
  try {
    const parsed = JSON.parse(fs.readFileSync(credsPath, 'utf8')) as {
      registered?: boolean;
      account?: unknown;
    };
    return Boolean(parsed.registered || parsed.account);
  } catch {
    return false;
  }
}

function clearSessionAuthDir(sessionDir: string) {
  if (!sessionDir.startsWith(SESSIONS_DIR + path.sep)) return;
  try {
    fs.rmSync(sessionDir, { recursive: true, force: true });
  } catch {
    // Non-fatal cleanup error
  }
  fs.mkdirSync(sessionDir, { recursive: true });
}

function getSafeVoCacheDir(sessionId: string): string {
  const dir = path.resolve(getSafeSessionDir(sessionId), 'vo_cache');
  if (!dir.startsWith(SESSIONS_DIR + path.sep)) {
    throw new Error('Invalid vo_cache path.');
  }
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function sanitizeMessageIdForFile(msgId: string): string {
  return msgId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
}

function saveViewOnceToDisk(sessionId: string, meta: DiskViewOnceMeta, buffer: Buffer) {
  try {
    const dir = getSafeVoCacheDir(sessionId);
    const base = sanitizeMessageIdForFile(meta.id);
    if (!base) return;
    fs.writeFileSync(path.join(dir, `${base}.bin`), buffer);
    fs.writeFileSync(path.join(dir, `${base}.json`), JSON.stringify(meta), 'utf8');

    // Prune oldest disk entries beyond MAX_DISK_VO_ENTRIES
    const jsonFiles = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => ({
        name: f,
        mtime: fs.statSync(path.join(dir, f)).mtimeMs,
      }))
      .sort((a, b) => b.mtime - a.mtime);

    for (const stale of jsonFiles.slice(MAX_DISK_VO_ENTRIES)) {
      const stem = stale.name.slice(0, -5);
      try {
        fs.unlinkSync(path.join(dir, `${stem}.json`));
      } catch {
        // Ignore
      }
      try {
        fs.unlinkSync(path.join(dir, `${stem}.bin`));
      } catch {
        // Ignore
      }
    }
  } catch {
    // Non-fatal disk cache failure
  }
}

function loadViewOnceFromDiskById(
  sessionId: string,
  msgId: string,
): { meta: DiskViewOnceMeta; buffer: Buffer } | null {
  try {
    const dir = getSafeVoCacheDir(sessionId);
    const base = sanitizeMessageIdForFile(msgId);
    if (!base) return null;
    const metaPath = path.join(dir, `${base}.json`);
    const binPath = path.join(dir, `${base}.bin`);
    if (!fs.existsSync(metaPath) || !fs.existsSync(binPath)) return null;
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as DiskViewOnceMeta;
    const buffer = fs.readFileSync(binPath);
    if (!buffer.length) return null;
    return { meta, buffer };
  } catch {
    return null;
  }
}

function loadRecentViewOnceFromDiskForChat(
  sessionId: string,
  chatIds: Set<string>,
  preferredKind?: SupportedMediaKind,
): { meta: DiskViewOnceMeta; buffer: Buffer } | null {
  try {
    const dir = getSafeVoCacheDir(sessionId);
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => ({
        name: f,
        mtime: fs.statSync(path.join(dir, f)).mtimeMs,
      }))
      .sort((a, b) => b.mtime - a.mtime);

    let fallbackMatch: { meta: DiskViewOnceMeta; buffer: Buffer } | null = null;
    for (const f of files) {
      const stem = f.name.slice(0, -5);
      const metaPath = path.join(dir, f.name);
      const binPath = path.join(dir, `${stem}.bin`);
      if (!fs.existsSync(binPath)) continue;
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as DiskViewOnceMeta;
      const matchesChat =
        chatIds.has(meta.chatId) ||
        (meta.chatAltId && chatIds.has(meta.chatAltId)) ||
        (meta.senderJid && chatIds.has(meta.senderJid));
      if (!matchesChat) continue;
      const buffer = fs.readFileSync(binPath);
      if (!buffer.length) continue;
      if (!preferredKind || meta.kind === preferredKind) {
        return { meta, buffer };
      }
      if (!fallbackMatch) {
        fallbackMatch = { meta, buffer };
      }
    }
    return fallbackMatch;
  } catch {
    return null;
  }
}

function isSafeExternalUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host.includes(':') ||
      host === 'metadata.google.internal' ||
      host.endsWith('.internal') ||
      host.endsWith('.local') ||
      host.startsWith('10.') ||
      host.startsWith('127.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function formatPairCode(code: string): string {
  const clean = code.replace(/[^A-Z0-9]/gi, '').toUpperCase();
  if (clean.length === 8) return `${clean.slice(0, 4)}-${clean.slice(4)}`;
  return clean;
}

function unwrapMessageContent(
  input: proto.IMessage | null | undefined,
): { message: proto.IMessage | null; isViewOnce: boolean } {
  let current: proto.IMessage | null | undefined = input;
  let isViewOnce = false;

  for (let depth = 0; depth < 8 && current; depth++) {
    const anyMsg = current as Record<string, { message?: proto.IMessage | null } | undefined>;
    if (current.deviceSentMessage?.message) {
      current = current.deviceSentMessage.message;
      continue;
    }
    if (current.ephemeralMessage?.message) {
      current = current.ephemeralMessage.message;
      continue;
    }
    if (current.viewOnceMessage?.message) {
      isViewOnce = true;
      current = current.viewOnceMessage.message;
      continue;
    }
    if (current.viewOnceMessageV2?.message) {
      isViewOnce = true;
      current = current.viewOnceMessageV2.message;
      continue;
    }
    if (current.viewOnceMessageV2Extension?.message) {
      isViewOnce = true;
      current = current.viewOnceMessageV2Extension.message;
      continue;
    }
    if (current.documentWithCaptionMessage?.message) {
      current = current.documentWithCaptionMessage.message;
      continue;
    }
    if (current.editedMessage?.message) {
      current = current.editedMessage.message;
      continue;
    }
    if (anyMsg.associatedChildMessage?.message) {
      current = anyMsg.associatedChildMessage.message;
      continue;
    }
    if (anyMsg.groupStatusMessage?.message) {
      current = anyMsg.groupStatusMessage.message;
      continue;
    }
    if (anyMsg.groupStatusMessageV2?.message) {
      current = anyMsg.groupStatusMessageV2.message;
      continue;
    }
    if (anyMsg.audioStickerMessage?.message) {
      current = anyMsg.audioStickerMessage.message;
      continue;
    }
    break;
  }

  return { message: current ?? null, isViewOnce };
}

function getNumericFileLength(val: unknown): number {
  if (typeof val === 'number') return val;
  if (typeof val === 'bigint') return Number(val);
  if (val && typeof val === 'object' && 'toNumber' in val && typeof (val as { toNumber: () => number }).toNumber === 'function') {
    return (val as { toNumber: () => number }).toNumber();
  }
  return 0;
}

function hasValidMediaKey(mk: unknown): boolean {
  if (!mk) return false;
  if (Buffer.isBuffer(mk) || mk instanceof Uint8Array) return mk.length > 0;
  if (typeof mk === 'string') return mk.length > 0;
  if (typeof mk === 'object') return Object.keys(mk as Record<string, unknown>).length > 0;
  return false;
}

function extractMediaInfo(input: proto.IMessage | null | undefined): ExtractedMediaInfo | null {
  const { message: m, isViewOnce: wrappedViewOnce } = unwrapMessageContent(input);
  if (!m) return null;

  if (m.imageMessage) {
    return {
      kind: 'image',
      media: m.imageMessage,
      caption: m.imageMessage.caption || '',
      mimetype: m.imageMessage.mimetype || 'image/jpeg',
      isViewOnce: wrappedViewOnce || Boolean(m.imageMessage.viewOnce),
      fileLength: getNumericFileLength(m.imageMessage.fileLength),
    };
  }
  if (m.videoMessage) {
    return {
      kind: 'video',
      media: m.videoMessage,
      caption: m.videoMessage.caption || '',
      mimetype: m.videoMessage.mimetype || 'video/mp4',
      isViewOnce: wrappedViewOnce || Boolean(m.videoMessage.viewOnce),
      fileLength: getNumericFileLength(m.videoMessage.fileLength),
    };
  }
  if (m.ptvMessage) {
    return {
      kind: 'video',
      media: m.ptvMessage,
      caption: m.ptvMessage.caption || '',
      mimetype: m.ptvMessage.mimetype || 'video/mp4',
      isViewOnce: wrappedViewOnce || Boolean(m.ptvMessage.viewOnce),
      fileLength: getNumericFileLength(m.ptvMessage.fileLength),
    };
  }
  if (m.audioMessage) {
    return {
      kind: 'audio',
      media: m.audioMessage,
      caption: '',
      mimetype: m.audioMessage.mimetype || 'audio/ogg; codecs=opus',
      ptt: Boolean(m.audioMessage.ptt),
      isViewOnce: wrappedViewOnce || Boolean(m.audioMessage.viewOnce),
      fileLength: getNumericFileLength(m.audioMessage.fileLength),
    };
  }
  if (m.stickerMessage) {
    return {
      kind: 'sticker',
      media: m.stickerMessage,
      caption: '',
      mimetype: m.stickerMessage.mimetype || 'image/webp',
      isViewOnce: wrappedViewOnce,
      fileLength: getNumericFileLength(m.stickerMessage.fileLength),
    };
  }
  if (m.documentMessage) {
    return {
      kind: 'document',
      media: m.documentMessage,
      caption: m.documentMessage.caption || '',
      mimetype: m.documentMessage.mimetype || 'application/octet-stream',
      fileName: m.documentMessage.fileName || 'document',
      isViewOnce: wrappedViewOnce,
      fileLength: getNumericFileLength(m.documentMessage.fileLength),
    };
  }
  return null;
}

function hasDownloadableMedia(info: ExtractedMediaInfo | null | undefined): info is ExtractedMediaInfo {
  if (!info?.media) return false;
  const m = info.media as { mediaKey?: unknown; directPath?: string | null; url?: string | null };
  return hasValidMediaKey(m.mediaKey) && Boolean(m.directPath || m.url);
}

async function downloadBaileysMedia(
  info: ExtractedMediaInfo,
  maxBytes = MAX_MEDIA_BYTES,
  reuploadCtx?: { sock: WASocket; fullMsg: WAMessage },
): Promise<Buffer> {
  if (!hasDownloadableMedia(info)) {
    throw new Error('No valid media URL or directPath present in message');
  }
  if (info.fileLength > maxBytes) {
    throw new Error(`Media exceeds ${Math.round(maxBytes / 1024 / 1024)} MB safety limit.`);
  }
  try {
    const stream = await downloadContentFromMessage(info.media, info.kind as MediaType);
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of stream) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) {
        throw new Error(`Media exceeds ${Math.round(maxBytes / 1024 / 1024)} MB safety limit.`);
      }
      chunks.push(buf);
    }
    if (chunks.length > 0) {
      return Buffer.concat(chunks);
    }
    throw new Error('WhatsApp returned empty media payload.');
  } catch (primaryErr) {
    // Fallback: ask WhatsApp to re-upload expired CDN media via Baileys downloadMediaMessage
    if (reuploadCtx?.fullMsg?.message) {
      const buf = await downloadMediaMessage(
        reuploadCtx.fullMsg,
        'buffer',
        {},
        {
          logger: silentLogger,
          reuploadRequest: reuploadCtx.sock.updateMediaMessage,
        },
      );
      if (buf && buf.length > 0 && buf.length <= maxBytes) {
        return buf;
      }
    }
    throw primaryErr;
  }
}

function extractMessageText(msg: WAMessage): string {
  // Handle taps on horizontal carousel card quick-reply buttons / native flow buttons!
  const interactiveRes = getInteractiveResponse(msg);
  if (interactiveRes) {
    if ('id' in interactiveRes && interactiveRes.id) return interactiveRes.id;
    if ('text' in interactiveRes && interactiveRes.text) return interactiveRes.text;
  }

  const { message: m } = unwrapMessageContent(msg.message);
  if (!m) return '';
  if (m.conversation) return m.conversation;
  if (m.extendedTextMessage?.text) return m.extendedTextMessage.text;
  if (m.imageMessage?.caption) return m.imageMessage.caption;
  if (m.videoMessage?.caption) return m.videoMessage.caption;
  if (m.documentMessage?.caption) return m.documentMessage.caption;
  if (m.buttonsResponseMessage?.selectedButtonId) return m.buttonsResponseMessage.selectedButtonId;
  if (m.templateButtonReplyMessage?.selectedId) return m.templateButtonReplyMessage.selectedId;
  if (m.listResponseMessage?.singleSelectReply?.selectedRowId) {
    return m.listResponseMessage.singleSelectReply.selectedRowId;
  }
  return '';
}

function getQuotedContext(msg: WAMessage): proto.IContextInfo | null {
  const { message: m } = unwrapMessageContent(msg.message);
  if (!m) return null;
  return (
    m.extendedTextMessage?.contextInfo ||
    m.imageMessage?.contextInfo ||
    m.videoMessage?.contextInfo ||
    m.audioMessage?.contextInfo ||
    m.documentMessage?.contextInfo ||
    null
  );
}

class WhatsAppBotManager extends EventEmitter {
  private sessions = new Map<string, ManagedSession>();
  private disabledCommands = new Set<string>();
  private logs: ActivityLogEntry[] = [];
  private startedAt = Date.now();
  private selfPingEnabled = true;
  private selfPingIntervalSec = 240;
  private lastPingAt: number | null = null;
  private lastPingOk: boolean | null = null;
  private totalPings = 0;
  private externalPingUrl = '';
  private keepAliveTimer: NodeJS.Timeout | null = null;
  private safarDuaTimer: NodeJS.Timeout | null = null;
  private lastSafarDuaPkDate = '';
  private cachedBaileysVersion: [number, number, number] | null = null;
  private cachedBaileysVersionAt = 0;

  constructor() {
    super();
    this.loadPersistedState();
    this.startKeepAliveLoop();
    this.startSafarDuaScheduler();
  }

  private getPakistanClock(): { dateKey: string; hour: number; minute: number } {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Karachi',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date());
    const map: Record<string, string> = {};
    for (const part of parts) {
      map[part.type] = part.value;
    }
    const rawHour = Number(map.hour || '0');
    const hour = rawHour === 24 ? 0 : rawHour;
    const minute = Number(map.minute || '0');
    return {
      dateKey: `${map.year}-${map.month}-${map.day}`,
      hour,
      minute,
    };
  }

  private startSafarDuaScheduler() {
    if (this.safarDuaTimer) clearInterval(this.safarDuaTimer);
    // Check every 30s for 12:00 AM Pakistan Standard Time (Asia/Karachi)
    this.safarDuaTimer = setInterval(() => {
      this.checkAndDispatchSafarDua().catch(() => {});
    }, 30_000);
    this.safarDuaTimer.unref?.();
  }

  private async checkAndDispatchSafarDua() {
    const pk = this.getPakistanClock();
    // Fire right at 00:00–00:02 AM PKT once per Pakistan date
    if (pk.hour !== 0 || pk.minute > 2) return;
    if (this.lastSafarDuaPkDate === pk.dateKey) return;
    this.lastSafarDuaPkDate = pk.dateKey;

    const duaText = formatSafarKiDuaMessage();
    for (const managed of this.sessions.values()) {
      const sock = managed.socket;
      if (!sock || managed.info.status !== 'connected') continue;
      const groups = managed.info.settings.safarDuaGroups || [];
      if (groups.length === 0) continue;

      for (const groupJid of groups) {
        if (!groupJid.endsWith('@g.us')) continue;
        try {
          await this.sendTrackedMessage(managed, sock, groupJid, { text: duaText });
          this.pushLog({
            category: 'command',
            sessionId: managed.info.id,
            sessionLabel: managed.info.label,
            sender: 'Auto 12:00 AM PKT',
            command: '.sdua (auto)',
            args: groupJid,
            status: 'ok',
            preview: 'Daily Safar Ki Dua (Arabic + Urdu) auto-sent to group',
            source: 'whatsapp',
          });
        } catch {
          // Skip groups where bot was removed or temporarily muted
        }
      }
    }
  }

  private loadPersistedState() {
    if (!fs.existsSync(STATE_FILE)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) as Partial<PersistedState>;
      if (Array.isArray(raw.disabledCommands)) {
        for (const cmd of raw.disabledCommands) {
          this.disabledCommands.add(cmd);
        }
      }
      if (typeof raw.selfPingEnabled === 'boolean') {
        this.selfPingEnabled = raw.selfPingEnabled;
      }
      if (typeof raw.externalPingUrl === 'string' && isSafeExternalUrl(raw.externalPingUrl)) {
        this.externalPingUrl = raw.externalPingUrl;
      }
      if (Array.isArray(raw.sessions)) {
        for (const saved of raw.sessions) {
          try {
            const safeId = sanitizeSessionId(saved.id);
            const info: BotSessionInfo = {
              id: safeId,
              label: saved.label || `Bot ${safeId}`,
              phoneNumber: saved.phoneNumber || '',
              connectedJid: null,
              connectedName: null,
              method: saved.method || 'pair_code',
              status: 'disconnected',
              pairingCode: null,
              qrDataUrl: null,
              qrUpdatedAt: null,
              createdAt: saved.createdAt || Date.now(),
              connectedAt: null,
              lastActivityAt: null,
              reconnectAttempts: 0,
              messagesHandled: saved.messagesHandled || 0,
              commandsExecuted: saved.commandsExecuted || 0,
              lastError: null,
              settings: (() => {
                const merged: SessionSettings = {
                  ...DEFAULT_SESSION_SETTINGS,
                  ...(saved.settings || {}),
                };
                // Upgrade legacy multi-emoji default to 💚 (official WhatsApp Status Like shown in "Viewed by")
                if (
                  Array.isArray(merged.statusReactEmojis) &&
                  merged.statusReactEmojis.length === 5 &&
                  merged.statusReactEmojis.join(',') === '💚,🔥,⚡,👑,❤️'
                ) {
                  merged.statusReactEmojis = ['💚'];
                }
                return merged;
              })(),
            };
            this.sessions.set(safeId, {
              info,
              socket: null,
              reconnectTimer: null,
              pairCodeRequested: false,
              stopping: false,
              messageCache: new Map(),
              pendingViewOnceKeys: new Map(),
              statusCache: [],
              sentBotMessageIds: new Set(),
              recoveredDeletedIds: new Set(),
              knownNewsletters: new Map(),
            });
          } catch {
            // Skip invalid saved session entry
          }
        }
      }
    } catch {
      // Ignore corrupt state file and start clean
    }
  }

  private savePersistedState() {
    const payload: PersistedState = {
      sessions: [...this.sessions.values()].map((m) => ({
        id: m.info.id,
        label: m.info.label,
        phoneNumber: m.info.phoneNumber,
        method: m.info.method,
        createdAt: m.info.createdAt,
        messagesHandled: m.info.messagesHandled,
        commandsExecuted: m.info.commandsExecuted,
        settings: m.info.settings,
      })),
      disabledCommands: [...this.disabledCommands],
      selfPingEnabled: this.selfPingEnabled,
      externalPingUrl: this.externalPingUrl,
    };
    try {
      fs.writeFileSync(STATE_FILE, JSON.stringify(payload, null, 2), 'utf8');
    } catch {
      // Non-fatal write error
    }
  }

  private broadcast(type: string, data: unknown) {
    this.emit('update', { type, data, ts: Date.now() });
  }

  private pushLog(entry: Omit<ActivityLogEntry, 'id' | 'timestamp'>) {
    const full: ActivityLogEntry = {
      ...entry,
      id: crypto.randomUUID(),
      timestamp: Date.now(),
    };
    this.logs.unshift(full);
    if (this.logs.length > 200) this.logs.length = 200;
    this.broadcast('log', full);
  }

  public async autoRestoreSavedSessions() {
    for (const [id, managed] of this.sessions.entries()) {
      const dir = getSafeSessionDir(id);
      if (isSessionRegisteredOnDisk(dir) && managed.info.settings.autoReconnect) {
        this.connectSession(id, false).catch(() => {
          // Handled per-session
        });
      }
    }
  }

  public listSessions(): BotSessionInfo[] {
    return [...this.sessions.values()]
      .map((m) => ({ ...m.info }))
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  public getSession(sessionId: string): BotSessionInfo | null {
    const safeId = sanitizeSessionId(sessionId);
    const m = this.sessions.get(safeId);
    return m ? { ...m.info } : null;
  }

  public getDisabledCommands(): string[] {
    return [...this.disabledCommands];
  }

  public setCommandDisabled(commandName: string, disabled: boolean) {
    this.setCommandsBulk([commandName], disabled);
  }

  public setCommandsBulk(commandNames: string[], disabled: boolean) {
    for (const raw of commandNames) {
      const normalized = raw.toLowerCase().trim();
      if (!normalized) continue;
      if (disabled) {
        this.disabledCommands.add(normalized);
      } else {
        this.disabledCommands.delete(normalized);
      }
    }
    this.savePersistedState();
    this.broadcast('commands', { disabledCommands: this.getDisabledCommands() });
  }

  public setSessionCommandsBulk(
    sessionId: string,
    commandNames: string[],
    disabled: boolean,
  ): BotSessionInfo {
    const safeId = sanitizeSessionId(sessionId);
    const managed = this.sessions.get(safeId);
    if (!managed) throw new Error('Session not found.');

    const current = new Set<string>(
      (managed.info.settings.disabledCommands || []).map((c) => c.toLowerCase().trim()),
    );
    for (const raw of commandNames) {
      const normalized = raw.toLowerCase().trim();
      if (!normalized) continue;
      if (disabled) {
        current.add(normalized);
      } else {
        current.delete(normalized);
      }
    }

    managed.info.settings = {
      ...managed.info.settings,
      disabledCommands: [...current],
    };
    this.savePersistedState();
    this.broadcast('session', { ...managed.info });
    return { ...managed.info };
  }

  public getLogs(): ActivityLogEntry[] {
    return [...this.logs];
  }

  public getRecentStatuses(): CapturedStatusMeta[] {
    const all: CapturedStatusMeta[] = [];
    for (const m of this.sessions.values()) {
      for (const entry of m.statusCache) {
        all.push(entry.meta);
      }
    }
    return all.sort((a, b) => b.timestamp - a.timestamp).slice(0, 60);
  }

  public recordExternalLog(entry: Omit<ActivityLogEntry, 'id' | 'timestamp'>) {
    this.pushLog(entry);
  }

  public getKeepAliveStatus(): KeepAliveStatus {
    const appUrl = (process.env.APP_URL || '').replace(/\/$/, '');
    const healthUrl = appUrl ? `${appUrl}/api/health` : '/api/health';
    const all = this.listSessions();
    return {
      startedAt: this.startedAt,
      uptimeSeconds: Math.floor((Date.now() - this.startedAt) / 1000),
      selfPingEnabled: this.selfPingEnabled,
      selfPingIntervalSec: this.selfPingIntervalSec,
      lastPingAt: this.lastPingAt,
      lastPingOk: this.lastPingOk,
      totalPings: this.totalPings,
      healthUrl,
      externalPingUrl: this.externalPingUrl,
      activeSessions: all.filter((s) => s.status === 'connected').length,
      totalSessions: all.length,
      totalCommandsRun: all.reduce((sum, s) => sum + s.commandsExecuted, 0),
      memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
    };
  }

  public updateKeepAliveConfig(opts: { selfPingEnabled?: boolean; externalPingUrl?: string }) {
    if (typeof opts.selfPingEnabled === 'boolean') {
      this.selfPingEnabled = opts.selfPingEnabled;
    }
    if (typeof opts.externalPingUrl === 'string') {
      const trimmed = opts.externalPingUrl.trim();
      if (trimmed === '') {
        this.externalPingUrl = '';
      } else if (isSafeExternalUrl(trimmed)) {
        this.externalPingUrl = trimmed;
      } else {
        throw new Error('External keep-alive URL must be a valid public HTTPS URL.');
      }
    }
    this.savePersistedState();
    this.broadcast('keepalive', this.getKeepAliveStatus());
    return this.getKeepAliveStatus();
  }

  public async triggerKeepAlivePing(): Promise<KeepAliveStatus> {
    this.lastPingAt = Date.now();
    this.totalPings += 1;
    const target =
      this.externalPingUrl && isSafeExternalUrl(this.externalPingUrl)
        ? this.externalPingUrl
        : process.env.APP_URL && isSafeExternalUrl(process.env.APP_URL)
          ? `${process.env.APP_URL.replace(/\/$/, '')}/api/health`
          : null;

    if (target) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 8000);
        const res = await fetch(target, { method: 'GET', signal: controller.signal });
        clearTimeout(timeout);
        this.lastPingOk = res.ok;
      } catch {
        this.lastPingOk = false;
      }
    } else {
      // Local heartbeat verification
      this.lastPingOk = true;
    }

    // Also verify every registered autoReconnect session stays connected
    for (const [id, managed] of this.sessions.entries()) {
      if (
        managed.info.settings.autoReconnect &&
        !managed.stopping &&
        managed.info.status === 'disconnected'
      ) {
        const dir = getSafeSessionDir(id);
        if (isSessionRegisteredOnDisk(dir)) {
          this.connectSession(id, false).catch(() => {});
        }
      }
    }

    const status = this.getKeepAliveStatus();
    this.broadcast('keepalive', status);
    return status;
  }

  private startKeepAliveLoop() {
    if (this.keepAliveTimer) clearInterval(this.keepAliveTimer);
    this.keepAliveTimer = setInterval(() => {
      if (this.selfPingEnabled) {
        this.triggerKeepAlivePing().catch(() => {});
      }
    }, this.selfPingIntervalSec * 1000);
    this.keepAliveTimer.unref?.();
  }

  private async getBaileysVersion(): Promise<[number, number, number]> {
    const now = Date.now();
    if (this.cachedBaileysVersion && now - this.cachedBaileysVersionAt < 30 * 60 * 1000) {
      return this.cachedBaileysVersion;
    }
    try {
      const waWeb = await fetchLatestWaWebVersion();
      if (waWeb.version && waWeb.isLatest) {
        this.cachedBaileysVersion = waWeb.version;
        this.cachedBaileysVersionAt = now;
        return waWeb.version;
      }
    } catch {
      // Fall back to Baileys repo version
    }
    try {
      const { version } = await fetchLatestBaileysVersion();
      this.cachedBaileysVersion = version;
      this.cachedBaileysVersionAt = now;
      return version;
    } catch {
      return [2, 3000, 1058888057];
    }
  }

  public async createAndPairSession(params: {
    label?: string;
    phoneNumber?: string;
    method: PairingMethod;
    deviceProfile?: 'android' | 'web';
    prefix?: string;
    botName?: string;
  }): Promise<BotSessionInfo> {
    if (this.sessions.size >= 25) {
      throw new Error('Maximum 25 simultaneous paired sessions per server reached.');
    }
    const cleanPhone =
      params.method === 'pair_code'
        ? sanitizePhoneNumber(params.phoneNumber || '')
        : params.phoneNumber
          ? params.phoneNumber.replace(/\D/g, '').slice(0, 15)
          : '';

    const shortRand = crypto.randomBytes(3).toString('hex');
    const id = sanitizeSessionId(`wa_${cleanPhone ? cleanPhone.slice(-4) : 'qr'}_${shortRand}`);
    const label = (params.label || (cleanPhone ? `WA +${cleanPhone}` : `QR Session ${shortRand.toUpperCase()}`)).slice(0, 36);

    const effectiveDeviceProfile: 'android' | 'web' =
      params.method === 'pair_code'
        ? 'web'
        : params.deviceProfile === 'android'
          ? 'android'
          : 'web';

    const info: BotSessionInfo = {
      id,
      label,
      phoneNumber: cleanPhone,
      connectedJid: null,
      connectedName: null,
      method: params.method,
      status: 'initializing',
      pairingCode: null,
      qrDataUrl: null,
      qrUpdatedAt: null,
      createdAt: Date.now(),
      connectedAt: null,
      lastActivityAt: null,
      reconnectAttempts: 0,
      messagesHandled: 0,
      commandsExecuted: 0,
      lastError: null,
      settings: {
        ...DEFAULT_SESSION_SETTINGS,
        deviceProfile: effectiveDeviceProfile,
        prefix: (params.prefix || '.').slice(0, 2),
        botName: (params.botName || 'US MOD MD V2').slice(0, 32),
        ownerNumber: cleanPhone,
      },
    };

    const managed: ManagedSession = {
      info,
      socket: null,
      reconnectTimer: null,
      pairCodeRequested: false,
      stopping: false,
      messageCache: new Map(),
      pendingViewOnceKeys: new Map(),
      statusCache: [],
      sentBotMessageIds: new Set(),
      recoveredDeletedIds: new Set(),
      knownNewsletters: new Map(),
    };

    this.sessions.set(id, managed);
    this.savePersistedState();
    this.broadcast('session', { ...info });

    // Start real Baileys connection asynchronously and await initial pair code / QR briefly
    await this.connectSession(id, true);
    return { ...managed.info };
  }

  public async connectSession(sessionId: string, waitForInitialCode = false): Promise<BotSessionInfo> {
    const safeId = sanitizeSessionId(sessionId);
    const managed = this.sessions.get(safeId);
    if (!managed) throw new Error('Session not found.');

    if (managed.reconnectTimer) {
      clearTimeout(managed.reconnectTimer);
      managed.reconnectTimer = null;
    }

    if (managed.socket) {
      try {
        managed.socket.end(undefined);
      } catch {
        // Ignore cleanup error
      }
      managed.socket = null;
    }

    managed.stopping = false;
    managed.pairCodeRequested = false;
    managed.info.status = 'initializing';
    managed.info.lastError = null;
    managed.info.qrDataUrl = null;
    managed.info.pairingCode = null;
    this.broadcast('session', { ...managed.info });

    const sessionDir = getSafeSessionDir(safeId);
    fs.mkdirSync(sessionDir, { recursive: true });

    // Critical Baileys v7 fix: if a previous pairing attempt left an unregistered creds.json
    // (where creds.me was written by requestPairingCode but pairing never completed),
    // wipe it so Baileys performs a clean registration instead of a rejected login!
    const registeredOnDisk = isSessionRegisteredOnDisk(sessionDir);
    if (!registeredOnDisk) {
      clearSessionAuthDir(sessionDir);
      // WhatsApp's companion_hello (8-digit pair code) rejects Android platform with 400 bad-request.
      // Auto-correct any unregistered pair_code session to Chrome Web so pairing always succeeds.
      if (managed.info.method === 'pair_code' && managed.info.settings.deviceProfile === 'android') {
        managed.info.settings.deviceProfile = 'web';
        this.savePersistedState();
      }
    }

    const { state, saveCreds } = await useMultiFileAuthState(sessionDir);
    const version = await this.getBaileysVersion();

    const useAndroidProfile =
      managed.info.settings.deviceProfile === 'android' &&
      (registeredOnDisk || managed.info.method === 'qr');
    const sock = makeWASocket({
      version,
      logger: silentLogger,
      browser: useAndroidProfile ? ['Android', 'Android', '14'] : Browsers.macOS('Chrome'),
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, silentLogger),
      },
      markOnlineOnConnect: true,
      syncFullHistory: false,
      generateHighQualityLinkPreview: false,
      qrTimeout: 120_000,
      connectTimeoutMs: 45_000,
      defaultQueryTimeoutMs: 45_000,
      keepAliveIntervalMs: 25_000,
    });

    managed.socket = sock;

    // Serialize creds writes so 515 restartRequired never reconnects before creds.json is flushed
    let saveQueue: Promise<void> = Promise.resolve();
    sock.ev.on('creds.update', () => {
      saveQueue = saveQueue.then(() => saveCreds()).catch(() => {});
    });

    let resolveInitial: (() => void) | null = null;
    const initialPromise = waitForInitialCode
      ? new Promise<void>((resolve) => {
          resolveInitial = resolve;
          setTimeout(() => resolve(), 12_000);
        })
      : Promise.resolve();

    let didPairSuccess = false;

    const triggerPairCodeRequest = async () => {
      if (
        managed.stopping ||
        managed.pairCodeRequested ||
        managed.socket !== sock ||
        state.creds.registered ||
        !managed.info.phoneNumber
      ) {
        return;
      }
      managed.pairCodeRequested = true;
      // Short settle delay so the pair-device IQ ack flushes before companion_hello
      await new Promise((r) => setTimeout(r, 350));
      if (managed.stopping || managed.socket !== sock || state.creds.registered) return;

      try {
        const cleanNumber = sanitizePhoneNumber(managed.info.phoneNumber);
        const rawCode = await sock.requestPairingCode(cleanNumber);
        managed.info.pairingCode = formatPairCode(rawCode);
        managed.info.status = 'awaiting_pair_code';
        managed.info.lastError = null;
        this.broadcast('session', { ...managed.info });
        resolveInitial?.();
      } catch (err) {
        managed.info.status = 'error';
        managed.info.pairingCode = null;
        managed.info.lastError =
          err instanceof Error
            ? `Could not request pairing code: ${err.message}`
            : 'Could not request pairing code from WhatsApp.';
        this.broadcast('session', { ...managed.info });
        resolveInitial?.();
      }
    };

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr, isNewLogin } = update;

      if (isNewLogin) {
        didPairSuccess = true;
        managed.info.status = 'connecting';
        managed.info.lastError = 'Device verified! Finalizing WhatsApp session...';
        this.broadcast('session', { ...managed.info });
      }

      if (qr) {
        if (managed.info.method === 'pair_code' && !state.creds.registered) {
          // WhatsApp just sent pair-device: Noise handshake is 100% live and ready for companion_hello!
          if (!managed.pairCodeRequested) {
            void triggerPairCodeRequest();
          }
        } else if (managed.info.method === 'qr') {
          try {
            const dataUrl = await QRCode.toDataURL(qr, {
              width: 320,
              margin: 2,
              color: { dark: '#0F172A', light: '#FFFFFF' },
            });
            managed.info.qrDataUrl = dataUrl;
            managed.info.qrUpdatedAt = Date.now();
            managed.info.status = 'awaiting_qr';
            managed.info.lastError = null;
            this.broadcast('session', { ...managed.info });
            resolveInitial?.();
          } catch {
            // Ignore QR conversion glitch
          }
        }
      }

      if (connection === 'connecting') {
        if (managed.info.status !== 'awaiting_pair_code' && managed.info.status !== 'awaiting_qr') {
          managed.info.status = 'connecting';
          this.broadcast('session', { ...managed.info });
        }
      }

      if (connection === 'open') {
        didPairSuccess = true;
        managed.info.status = 'connected';
        managed.info.connectedAt = Date.now();
        managed.info.lastActivityAt = Date.now();
        managed.info.reconnectAttempts = 0;
        managed.info.qrDataUrl = null;
        managed.info.pairingCode = null;
        managed.info.lastError = null;
        managed.info.connectedJid = sock.user?.id || null;
        managed.info.connectedName = sock.user?.name || managed.info.label;
        if (!managed.info.phoneNumber && sock.user?.id) {
          managed.info.phoneNumber = sock.user.id.split(':')[0].split('@')[0];
        }
        if (!managed.info.settings.ownerNumber && managed.info.phoneNumber) {
          managed.info.settings.ownerNumber = managed.info.phoneNumber;
        }
        this.savePersistedState();
        this.broadcast('session', { ...managed.info });
        resolveInitial?.();

        // Send a crisp US MOD MD V2 welcome confirmation to the user's own WhatsApp Saved Messages
        if (sock.user?.id) {
          const selfJid = sock.user.id.split(':')[0] + '@s.whatsapp.net';
          sock
            .sendMessage(selfJid, {
              text: `╭━━〔 *BOT CONNECTED* 〕━━╮\n┃ *BOT NAME  ~* ${managed.info.settings.botName}\n┃ *OWNER     ~* ${BOT_OWNER_NAME}\n┃ Session: *${managed.info.label}*\n┃ Commands Ready: *${COMMAND_CATALOG.length} Lite Fast*\n┃ Prefix: *${managed.info.settings.prefix}* | Menu Cards: *ON*\n┃ Anti-Delete: *${managed.info.settings.antiDelete ? 'ON' : 'OFF'}* | .vv: *READY*\n┃ Status View / React: *${managed.info.settings.autoStatusView ? 'ON' : 'OFF'} / ${managed.info.settings.autoStatusReact ? 'ON' : 'OFF'}*\n┃ All Downloader: *TikTok · YT · IG · FB · Pin · X*\n╰━━━━━━━━━━━━━━━━━━━━━━╯\n\nSend *${managed.info.settings.prefix}menu* or *${managed.info.settings.prefix}allmenu* to open all menu cards.`,
            })
            .catch(() => {});
        }
      }

      if (connection === 'close') {
        // Ensure any pending creds.update flush completes before inspecting registration state
        await saveQueue;

        const boom = lastDisconnect?.error as Boom | undefined;
        const statusCode = boom?.output?.statusCode;
        const loggedOut = statusCode === DisconnectReason.loggedOut;
        const isRegistered =
          didPairSuccess || Boolean(state.creds.registered) || isSessionRegisteredOnDisk(sessionDir);

        if (managed.stopping || managed.socket !== sock) {
          if (managed.stopping) {
            managed.info.status = 'disconnected';
            this.broadcast('session', { ...managed.info });
          }
          return;
        }

        if (loggedOut) {
          clearSessionAuthDir(sessionDir);
          managed.info.status = 'logged_out';
          managed.info.lastError =
            'Device was logged out or rejected by WhatsApp. Click Refresh Code or use QR Code to link again.';
          managed.info.qrDataUrl = null;
          managed.info.pairingCode = null;
          this.broadcast('session', { ...managed.info });
          resolveInitial?.();
          return;
        }

        // Handle 515 restartRequired after successful pairing, or transient drops on registered sessions
        const isPostPairingRestart =
          statusCode === DisconnectReason.restartRequired && isRegistered;
        const shouldReconnect =
          isPostPairingRestart ||
          (isRegistered &&
            managed.info.settings.autoReconnect &&
            managed.info.reconnectAttempts < 50);

        if (shouldReconnect) {
          managed.info.reconnectAttempts += 1;
          managed.info.status = 'reconnecting';
          managed.info.lastError = isPostPairingRestart
            ? 'Finishing WhatsApp pairing handshake...'
            : `Connection interrupted (code ${statusCode ?? 'network'}). Auto-reconnecting...`;
          this.broadcast('session', { ...managed.info });

          const delay = isPostPairingRestart
            ? 1000
            : Math.min(30_000, 3000 * Math.pow(1.6, Math.min(managed.info.reconnectAttempts, 6)));

          managed.reconnectTimer = setTimeout(() => {
            if (!managed.stopping && this.sessions.has(safeId)) {
              this.connectSession(safeId, false).catch(() => {});
            }
          }, delay);
        } else {
          // Pairing expired or closed before completing — clear dead code & stale auth files
          if (!isRegistered) {
            clearSessionAuthDir(sessionDir);
          }
          managed.info.status = 'disconnected';
          managed.info.pairingCode = null;
          managed.info.qrDataUrl = null;
          managed.info.lastError =
            statusCode === DisconnectReason.timedOut
              ? 'Pairing code expired before confirmation. Click Refresh Code for a fresh code, or switch to QR Code.'
              : boom?.message
                ? `Pairing socket closed (${boom.message}). Click Refresh Code to get a fresh code.`
                : 'Pairing session closed. Click Refresh Code for a fresh code.';
          this.broadcast('session', { ...managed.info });
          resolveInitial?.();
        }
      }
    });

    // Index recent synced messages & followed WhatsApp Channels on connect
    sock.ev.on('messaging-history.set', ({ messages, chats }) => {
      for (const chat of chats || []) {
        if (chat?.id && chat.id.endsWith('@newsletter')) {
          managed.knownNewsletters.set(chat.id, {
            jid: chat.id,
            name: chat.name || chat.id.split('@')[0],
          });
        }
      }
      for (const msg of messages.slice(-120)) {
        try {
          if (msg.key.remoteJid?.endsWith('@newsletter')) {
            managed.knownNewsletters.set(msg.key.remoteJid, {
              jid: msg.key.remoteJid,
              name: msg.pushName || managed.knownNewsletters.get(msg.key.remoteJid)?.name || msg.key.remoteJid.split('@')[0],
            });
            continue;
          }
          if (msg.key.remoteJid && msg.key.remoteJid !== 'status@broadcast') {
            this.cacheMessageForRecovery(managed, msg, sock);
          }
        } catch {
          // Ignore malformed history item
        }
      }
    });

    sock.ev.on('chats.upsert', (chats) => {
      for (const chat of chats || []) {
        if (chat?.id && chat.id.endsWith('@newsletter')) {
          managed.knownNewsletters.set(chat.id, {
            jid: chat.id,
            name: chat.name || managed.knownNewsletters.get(chat.id)?.name || chat.id.split('@')[0],
          });
        }
      }
    });

    // Listen for live incoming WhatsApp messages & revoke protocol messages
    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      for (const msg of messages) {
        try {
          // Detect WhatsApp's <unavailable type="view_once"/> placeholder stub and request PDO resend from phone
          const keyFlags = msg.key as unknown as { isViewOnce?: boolean };
          if (keyFlags.isViewOnce && !msg.message && msg.key.id) {
            managed.pendingViewOnceKeys.set(msg.key.id, msg.key);
            if (managed.pendingViewOnceKeys.size > 100) {
              const oldest = managed.pendingViewOnceKeys.keys().next().value;
              if (oldest) managed.pendingViewOnceKeys.delete(oldest);
            }
            sock.requestPlaceholderResend(msg.key, msg).catch(() => {});
            continue;
          }

          // Protocol REVOKE events can arrive on 'notify' or 'append'
          const { message: unwrapped } = unwrapMessageContent(msg.message);
          const protocolMsg = unwrapped?.protocolMessage;
          if (protocolMsg && Number(protocolMsg.type) === 0 && protocolMsg.key?.id) {
            await this.handleRevokeEvent(
              managed,
              sock,
              protocolMsg.key.id,
              msg.key.remoteJid || protocolMsg.key.remoteJid || '',
              msg.key.participant || protocolMsg.key.participant || msg.key.remoteJid || '',
              msg.pushName || '',
            );
            continue;
          }

          // Cache messages on BOTH 'notify' and 'append' (so self-sent & linked-device messages work with .vv and antidelete)
          if (msg.key.remoteJid && msg.key.remoteJid !== 'status@broadcast') {
            this.cacheMessageForRecovery(managed, msg, sock);
          }

          if (type !== 'notify') continue;
          await this.handleIncomingMessage(managed, sock, msg);
        } catch {
          // Isolate per-message failures
        }
      }
    });

    // Also detect deletions delivered via messages.update (messageStubType === 1 REVOKE)
    sock.ev.on('messages.update', async (updates) => {
      for (const upd of updates) {
        try {
          const stubType = upd.update?.messageStubType;
          const isRevoked = stubType === 1 || upd.update?.message === null;
          if (isRevoked && upd.key?.id) {
            await this.handleRevokeEvent(
              managed,
              sock,
              upd.key.id,
              upd.key.remoteJid || '',
              upd.key.participant || upd.key.remoteJid || '',
              '',
            );
          }
        } catch {
          // Isolate per-update failures
        }
      }
    });

    await initialPromise;
    return { ...managed.info };
  }

  private getOwnerSelfJid(managed: ManagedSession, sock: WASocket): string | null {
    if (sock.user?.id) {
      return `${sock.user.id.split(':')[0].split('@')[0]}@s.whatsapp.net`;
    }
    if (managed.info.settings.ownerNumber) {
      return `${managed.info.settings.ownerNumber}@s.whatsapp.net`;
    }
    return null;
  }

  private logLiveConsole(
    direction: 'IN' | 'OUT' | 'CMD' | 'DEL' | 'STS',
    botName: string,
    senderName: string,
    jid: string,
    preview: string,
    scopeLabel?: string,
  ) {
    const ts = new Date()
      .toLocaleTimeString('en-US', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      })
      .toLowerCase();
    const cleanMsg = preview.replace(/\s+/g, ' ').trim().slice(0, 80) || '(empty)';
    const cleanName = (senderName || 'User').replace(/\s+/g, ' ').trim().slice(0, 40);
    const cleanJid = (jid || 'unknown').trim().slice(0, 48);
    const headerBrand = (botName || BOT_BRAND_NAME).toUpperCase();
    const C = {
      reset: '\x1b[0m',
      dim: '\x1b[2m',
      green: '\x1b[32m',
      brightGreen: '\x1b[92m',
      cyan: '\x1b[36m',
      yellow: '\x1b[33m',
      magenta: '\x1b[35m',
      blue: '\x1b[34m',
      white: '\x1b[97m',
      bold: '\x1b[1m',
    };
    const tagPlainMap = {
      IN: scopeLabel ? `IN • ${scopeLabel}` : 'IN',
      OUT: scopeLabel ? `OUT • ${scopeLabel}` : 'OUT',
      CMD: scopeLabel ? `CMD • ${scopeLabel}` : 'CMD',
      DEL: 'ANTI-DELETE • OWNER DM',
      STS: scopeLabel ? `STATUS • ${scopeLabel}` : 'STATUS',
    };
    const tagColorMap = {
      IN: C.cyan,
      OUT: C.brightGreen,
      CMD: C.yellow,
      DEL: C.magenta,
      STS: C.blue,
    };

    const tagText = tagPlainMap[direction];
    const tagColor = tagColorMap[direction];
    const titlePlain = `${headerBrand} • ${tagText}`;
    const barLen = Math.max(22, titlePlain.length + 6);
    const bottomBar = '━'.repeat(barLen);

    const lines = [
      `${C.green}╭━━〔 ${C.bold}${C.brightGreen}${headerBrand}${C.reset} ${C.dim}•${C.reset} ${C.bold}${tagColor}${tagText}${C.reset} ${C.green}〕━━╮${C.reset}`,
      `${C.green}┃${C.reset} ${C.bold}${C.white}NAME${C.reset}   ${C.green}~${C.reset} ${C.bold}${C.white}${cleanName}${C.reset}`,
      `${C.green}┃${C.reset} ${C.bold}${C.white}JID${C.reset}    ${C.green}~${C.reset} ${C.cyan}${cleanJid}${C.reset}`,
      `${C.green}┃${C.reset} ${C.bold}${C.white}MSG${C.reset}    ${C.green}~${C.reset} ${C.white}${cleanMsg}${C.reset}`,
      `${C.green}┃${C.reset} ${C.bold}${C.white}TIME${C.reset}   ${C.green}~${C.reset} ${C.yellow}${ts}${C.reset}`,
      `${C.green}╰${bottomBar}╯${C.reset}`,
    ];
    console.log(`${lines.join('\n')}\n\n\n`);
  }

  private summarizeOutgoingContent(content: Parameters<WASocket['sendMessage']>[1]): string {
    const c = content as Record<string, unknown> | undefined;
    if (!c) return '[Message]';
    if (typeof c.text === 'string') return c.text;
    if ('image' in c) return `[Photo] ${typeof c.caption === 'string' ? c.caption : ''}`.trim();
    if ('video' in c) return `[Video] ${typeof c.caption === 'string' ? c.caption : ''}`.trim();
    if ('audio' in c) return c.ptt ? '[Voice Note]' : '[Audio]';
    if ('sticker' in c) return '[Sticker]';
    if ('document' in c) return `[Document] ${typeof c.fileName === 'string' ? c.fileName : ''}`.trim();
    if ('contacts' in c) return '[Contact Card]';
    if ('react' in c) return '';
    return '[Media]';
  }

  private async sendTrackedMessage(
    managed: ManagedSession,
    sock: WASocket,
    jid: string,
    content: Parameters<WASocket['sendMessage']>[1],
    options?: Parameters<WASocket['sendMessage']>[2],
  ) {
    const sent = await sock.sendMessage(jid, content, options);
    const sentId = sent?.key?.id;
    if (sentId) {
      managed.sentBotMessageIds.add(sentId);
      if (managed.sentBotMessageIds.size > 500) {
        const first = managed.sentBotMessageIds.values().next().value;
        if (first) managed.sentBotMessageIds.delete(first);
      }
    }
    const outPreview = this.summarizeOutgoingContent(content);
    if (outPreview) {
      const chatScope = jid.endsWith('@g.us') ? 'GROUP' : 'DM';
      this.logLiveConsole(
        'OUT',
        managed.info.settings.botName || BOT_BRAND_NAME,
        managed.info.label,
        jid,
        outPreview,
        chatScope,
      );
    }
    return sent;
  }

  private async sendMediaByKind(
    managed: ManagedSession,
    sock: WASocket,
    targetJid: string,
    mediaInfo: ExtractedMediaInfo,
    buffer: Buffer,
    captionText: string,
    quoted?: WAMessage,
  ) {
    const opts = quoted ? { quoted } : undefined;
    switch (mediaInfo.kind) {
      case 'image':
        await this.sendTrackedMessage(
          managed,
          sock,
          targetJid,
          { image: buffer, caption: captionText, mimetype: mediaInfo.mimetype },
          opts,
        );
        break;
      case 'video':
        await this.sendTrackedMessage(
          managed,
          sock,
          targetJid,
          { video: buffer, caption: captionText, mimetype: mediaInfo.mimetype },
          opts,
        );
        break;
      case 'audio':
        if (captionText) {
          await this.sendTrackedMessage(managed, sock, targetJid, { text: captionText }, opts);
        }
        await this.sendTrackedMessage(
          managed,
          sock,
          targetJid,
          { audio: buffer, mimetype: mediaInfo.mimetype || 'audio/ogg; codecs=opus', ptt: Boolean(mediaInfo.ptt) },
          opts,
        );
        break;
      case 'sticker':
        if (captionText) {
          await this.sendTrackedMessage(managed, sock, targetJid, { text: captionText }, opts);
        }
        await this.sendTrackedMessage(managed, sock, targetJid, { sticker: buffer }, opts);
        break;
      case 'document':
        await this.sendTrackedMessage(
          managed,
          sock,
          targetJid,
          {
            document: buffer,
            mimetype: mediaInfo.mimetype || 'application/octet-stream',
            fileName: mediaInfo.fileName || 'recovered-file',
            caption: captionText,
          },
          opts,
        );
        break;
    }
  }

  private cacheMessageForRecovery(managed: ManagedSession, msg: WAMessage, sock?: WASocket) {
    const id = msg.key.id;
    const chatId = msg.key.remoteJid;
    if (!id || !chatId || !msg.message) return;
    if (managed.sentBotMessageIds.has(id)) return;

    const { message: unwrapped } = unwrapMessageContent(msg.message);
    if (!unwrapped || unwrapped.protocolMessage || unwrapped.reactionMessage) return;

    const keyAny = msg.key as unknown as { remoteJidAlt?: string; participantAlt?: string };
    const chatAltId = keyAny.remoteJidAlt || '';
    const senderJid = msg.key.participant || keyAny.participantAlt || chatId;
    const senderPhone = senderJid.split(':')[0].split('@')[0];
    const mediaInfo = extractMediaInfo(msg.message);
    const text = extractMessageText(msg).trim();

    if (!text && !mediaInfo) return;

    const existing = managed.messageCache.get(id);
    if (existing && (existing.mediaBuffer || hasDownloadableMedia(existing.mediaInfo)) && !hasDownloadableMedia(mediaInfo)) {
      return;
    }

    const entry: CachedMessageEntry = {
      id,
      chatId,
      chatAltId: chatAltId || existing?.chatAltId || '',
      senderJid,
      senderName: msg.pushName || senderPhone || 'Unknown',
      fromMe: Boolean(msg.key.fromMe),
      timestamp: existing?.timestamp ?? Date.now(),
      text: text || existing?.text || '',
      fullMsg: msg,
      rawMessage: msg.message,
      mediaInfo: hasDownloadableMedia(mediaInfo) ? mediaInfo : existing?.mediaInfo ?? mediaInfo,
      mediaBuffer: existing?.mediaBuffer ?? null,
    };

    managed.messageCache.set(id, entry);
    if (managed.messageCache.size > MAX_CACHED_MESSAGES) {
      const oldestKey = managed.messageCache.keys().next().value;
      if (oldestKey) managed.messageCache.delete(oldestKey);
    }

    // Pre-cache decrypted media buffer immediately so View-Once & deleted media ALWAYS remain recoverable
    const downloadable = entry.mediaInfo;
    const maxBudget = downloadable?.isViewOnce ? MAX_MEDIA_BYTES : PRECACHE_MEDIA_BYTES;
    if (!entry.mediaBuffer && hasDownloadableMedia(downloadable) && downloadable.fileLength <= maxBudget) {
      downloadBaileysMedia(
        downloadable,
        maxBudget,
        sock ? { sock, fullMsg: msg } : undefined,
      )
        .then((buf) => {
          const latest = managed.messageCache.get(id);
          if (latest) latest.mediaBuffer = buf;
          // Persist View-Once media on disk (latest 25) so .vv survives server restarts too
          if (downloadable.isViewOnce) {
            saveViewOnceToDisk(
              managed.info.id,
              {
                id,
                chatId,
                chatAltId: entry.chatAltId,
                senderJid,
                senderName: entry.senderName,
                kind: downloadable.kind,
                caption: downloadable.caption,
                mimetype: downloadable.mimetype,
                ptt: downloadable.ptt,
                fileName: downloadable.fileName,
                timestamp: entry.timestamp,
              },
              buf,
            );
          }
        })
        .catch(() => {
          // Fallback to on-demand download if pre-cache fails
        });
    }
  }

  private async handleAutoViewOnce(managed: ManagedSession, sock: WASocket, msg: WAMessage) {
    if (!managed.info.settings.antiViewOnce) return;
    const mediaInfo = extractMediaInfo(msg.message);
    if (!mediaInfo || !mediaInfo.isViewOnce) return;

    const ownerJid = this.getOwnerSelfJid(managed, sock);
    if (!ownerJid) return;

    const chatId = msg.key.remoteJid || '';
    const senderJid = msg.key.participant || chatId;
    const senderPhone = senderJid.split(':')[0].split('@')[0];
    const senderName = msg.pushName || senderPhone;

    try {
      const cached = msg.key.id ? managed.messageCache.get(msg.key.id) : undefined;
      const buffer = cached?.mediaBuffer ?? (await downloadBaileysMedia(mediaInfo));
      const caption = [
        `*[Anti View-Once Unlocked]*`,
        `• From: ${senderName} (+${senderPhone})`,
        chatId.endsWith('@g.us') ? `• Chat: Group (${chatId})` : `• Chat: Direct Message`,
        mediaInfo.caption ? `• Caption: ${mediaInfo.caption}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      await this.sendMediaByKind(managed, sock, ownerJid, mediaInfo, buffer, caption);

      this.pushLog({
        category: 'viewonce',
        sessionId: managed.info.id,
        sessionLabel: managed.info.label,
        sender: senderName,
        command: 'antiviewonce',
        args: mediaInfo.kind,
        status: 'ok',
        preview: `Auto-unlocked view-once ${mediaInfo.kind} from ${senderName}`,
        source: 'whatsapp',
      });
    } catch {
      // Non-fatal view-once download error
    }
  }

  private async handleRevokeEvent(
    managed: ManagedSession,
    sock: WASocket,
    deletedId: string,
    fallbackChatId: string,
    deleterJid: string,
    deleterPushName: string,
  ) {
    if (!managed.info.settings.antiDelete) return;
    if (managed.sentBotMessageIds.has(deletedId)) return;
    if (managed.recoveredDeletedIds.has(deletedId)) return;

    const cached = managed.messageCache.get(deletedId);
    if (!cached) return;

    managed.recoveredDeletedIds.add(deletedId);
    if (managed.recoveredDeletedIds.size > 500) {
      const first = managed.recoveredDeletedIds.values().next().value;
      if (first) managed.recoveredDeletedIds.delete(first);
    }

    const ownerJid = this.getOwnerSelfJid(managed, sock);
    // Deliver Anti-Delete privately to Bot Owner's personal chat by default
    const targetJid = ownerJid || cached.chatId || fallbackChatId;
    if (!targetJid) return;

    const senderPhone = cached.senderJid.split(':')[0].split('@')[0];
    const deleterPhone = (deleterJid || cached.senderJid).split(':')[0].split('@')[0];
    const displayName = deleterPushName || cached.senderName || `+${senderPhone}`;
    const timeStr = new Date(cached.timestamp).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
    const sourceLabel = cached.chatId.endsWith('@g.us')
      ? `Group (${cached.chatId.split('@')[0]})`
      : `Private Chat (+${senderPhone})`;

    const headerLines = [
      `╭━━〔 *ANTI-DELETE RECOVERED* 〕━━╮`,
      `┃ *BOT NAME  ~* ${managed.info.settings.botName || BOT_BRAND_NAME}`,
      `┃ *OWNER     ~* ${BOT_OWNER_NAME}`,
      `┃ 👤 *Sender:* ${displayName} (+${deleterPhone})`,
      `┃ 💬 *From:* ${sourceLabel}`,
      `┃ 🕒 *Sent at:* ${timeStr}`,
      `╰━━━━━━━━━━━━━━━━━━━━━━╯`,
    ];

    try {
      if (cached.mediaInfo) {
        const buffer = cached.mediaBuffer ?? (await downloadBaileysMedia(cached.mediaInfo).catch(() => null));
        const caption = [
          ...headerLines,
          cached.text ? `\n*Caption:* ${cached.text}` : '',
        ]
          .filter(Boolean)
          .join('\n');

        if (buffer) {
          await this.sendMediaByKind(managed, sock, targetJid, cached.mediaInfo, buffer, caption);
        } else {
          await this.sendTrackedMessage(managed, sock, targetJid, {
            text: `${caption}\n\n• Media (${cached.mediaInfo.kind}) could not be re-downloaded after deletion.`,
          });
        }
      } else {
        await this.sendTrackedMessage(managed, sock, targetJid, {
          text: `${headerLines.join('\n')}\n\n*Deleted Message:*\n${cached.text}`,
        });
      }

      const delPreview = cached.text
        ? cached.text.slice(0, 140)
        : `Recovered deleted ${cached.mediaInfo?.kind || 'message'}`;

      this.logLiveConsole(
        'DEL',
        managed.info.settings.botName || BOT_BRAND_NAME,
        displayName,
        cached.senderJid || cached.chatId,
        delPreview,
      );

      this.pushLog({
        category: 'antidelete',
        sessionId: managed.info.id,
        sessionLabel: managed.info.label,
        sender: displayName,
        command: 'antidelete',
        args: 'owner_dm',
        status: 'ok',
        preview: delPreview,
        source: 'whatsapp',
      });
    } catch {
      // Isolate recovery delivery failure
    }
  }

  private async handleViewOnceCommand(
    managed: ManagedSession,
    sock: WASocket,
    msg: WAMessage,
    chatId: string,
    toDm: boolean,
  ): Promise<string> {
    const quotedCtx = getQuotedContext(msg);
    const keyAny = msg.key as unknown as { remoteJidAlt?: string; participantAlt?: string };
    const chatIds = new Set<string>([chatId]);
    if (keyAny.remoteJidAlt) chatIds.add(keyAny.remoteJidAlt);
    if (quotedCtx?.participant) chatIds.add(quotedCtx.participant);
    if (msg.key.participant) chatIds.add(msg.key.participant);

    const cached = quotedCtx?.stanzaId ? managed.messageCache.get(quotedCtx.stanzaId) : undefined;
    const diskExact = quotedCtx?.stanzaId
      ? loadViewOnceFromDiskById(managed.info.id, quotedCtx.stanzaId)
      : null;
    const quotedMedia = extractMediaInfo(quotedCtx?.quotedMessage);
    const cachedRawMedia = extractMediaInfo(cached?.rawMessage);

    // Strategy 1: Exact cached message (RAM or disk vo_cache) or direct quoted media
    let selectedMedia: ExtractedMediaInfo | null =
      (hasDownloadableMedia(cached?.mediaInfo) ? cached!.mediaInfo : null) ||
      (hasDownloadableMedia(cachedRawMedia) ? cachedRawMedia : null) ||
      (hasDownloadableMedia(quotedMedia) ? quotedMedia : null);

    let preCachedBuffer: Buffer | null = cached?.mediaBuffer ?? diskExact?.buffer ?? null;
    let syntheticFullMsg: WAMessage | null = cached?.fullMsg ?? null;

    if (!selectedMedia && diskExact) {
      selectedMedia = {
        kind: diskExact.meta.kind,
        media: {} as DownloadableMessage,
        caption: diskExact.meta.caption,
        mimetype: diskExact.meta.mimetype,
        ptt: diskExact.meta.ptt,
        fileName: diskExact.meta.fileName,
        isViewOnce: true,
        fileLength: diskExact.buffer.length,
      };
    }

    if (!syntheticFullMsg && quotedCtx?.quotedMessage && quotedCtx.stanzaId) {
      syntheticFullMsg = {
        key: {
          remoteJid: chatId,
          id: quotedCtx.stanzaId,
          participant: quotedCtx.participant || undefined,
          fromMe: false,
        },
        message: quotedCtx.quotedMessage,
      } as WAMessage;
    }

    // Strategy 2: Smart chat match across RAM cache (matching chatId, remoteJidAlt, or participant)
    if (!preCachedBuffer && !selectedMedia) {
      const chatEntries = [...managed.messageCache.values()].reverse();
      const matchesEntryChat = (e: CachedMessageEntry) =>
        chatIds.has(e.chatId) || (e.chatAltId && chatIds.has(e.chatAltId)) || chatIds.has(e.senderJid);

      const recentVo =
        chatEntries.find(
          (e) =>
            matchesEntryChat(e) &&
            e.mediaInfo &&
            e.mediaInfo.isViewOnce &&
            (!quotedMedia || e.mediaInfo.kind === quotedMedia.kind) &&
            (e.mediaBuffer || hasDownloadableMedia(e.mediaInfo)),
        ) ||
        (quotedMedia
          ? chatEntries.find(
              (e) =>
                matchesEntryChat(e) &&
                e.mediaInfo &&
                e.mediaInfo.kind === quotedMedia.kind &&
                (e.mediaBuffer || hasDownloadableMedia(e.mediaInfo)),
            )
          : undefined);

      if (recentVo?.mediaInfo) {
        selectedMedia = recentVo.mediaInfo;
        preCachedBuffer = recentVo.mediaBuffer;
        syntheticFullMsg = recentVo.fullMsg;
      }
    }

    // Strategy 3: Persistent disk vo_cache match for this chat (survives server restarts!)
    if (!preCachedBuffer && !selectedMedia) {
      const diskRecent = loadRecentViewOnceFromDiskForChat(
        managed.info.id,
        chatIds,
        quotedMedia?.kind,
      );
      if (diskRecent) {
        preCachedBuffer = diskRecent.buffer;
        selectedMedia = {
          kind: diskRecent.meta.kind,
          media: {} as DownloadableMessage,
          caption: diskRecent.meta.caption,
          mimetype: diskRecent.meta.mimetype,
          ptt: diskRecent.meta.ptt,
          fileName: diskRecent.meta.fileName,
          isViewOnce: true,
          fileLength: diskRecent.buffer.length,
        };
      }
    }

    // Strategy 4: On-demand PDO placeholder resend (asks primary phone to resend stripped View-Once)
    if (!preCachedBuffer && !selectedMedia && quotedCtx?.stanzaId) {
      const targetId = quotedCtx.stanzaId;
      const resendKey = managed.pendingViewOnceKeys.get(targetId) || {
        remoteJid: chatId,
        id: targetId,
        fromMe: false,
        participant: quotedCtx.participant || undefined,
      };
      try {
        await sock.requestPlaceholderResend(resendKey);
        for (let attempt = 0; attempt < 12; attempt++) {
          await new Promise((r) => setTimeout(r, 400));
          const fresh = managed.messageCache.get(targetId);
          if (fresh && (fresh.mediaBuffer || hasDownloadableMedia(fresh.mediaInfo))) {
            selectedMedia = fresh.mediaInfo;
            preCachedBuffer = fresh.mediaBuffer;
            syntheticFullMsg = fresh.fullMsg;
            break;
          }
        }
      } catch {
        // Ignore PDO resend failure if phone did not return media
      }
    }

    if (!selectedMedia && !preCachedBuffer) {
      if (!quotedCtx || (!quotedCtx.quotedMessage && !quotedCtx.stanzaId)) {
        return `Reply to a View-Once photo, video, or voice note with *${managed.info.settings.prefix}vv* (same chat) or *${managed.info.settings.prefix}vv2* (your DM).`;
      }
      if (quotedMedia) {
        if (managed.info.settings.deviceProfile !== 'android') {
          return 'WhatsApp blocked View-Once delivery on this *Chrome Web* session (Meta strips View-Once media keys on Web clients). To unlock *.vv* on standard WhatsApp, link a session using *Android Companion (.vv Full)* mode on the US MOD MD V2 website (note: WhatsApp Business only allows Chrome Web linking).';
        }
        return 'WhatsApp did not deliver the media key for this older View-Once. Send or receive a fresh View-Once while online and reply with *.vv*.';
      }
      return 'No photo, video, or voice note found in the replied message. Reply directly to a View-Once media message.';
    }

    const mediaToSend = selectedMedia || cached?.mediaInfo || quotedMedia!;
    const ownerJid = this.getOwnerSelfJid(managed, sock);
    const targetJid = toDm && ownerJid ? ownerJid : chatId;

    try {
      const buffer =
        preCachedBuffer ??
        (await downloadBaileysMedia(
          mediaToSend,
          MAX_MEDIA_BYTES,
          syntheticFullMsg ? { sock, fullMsg: syntheticFullMsg } : undefined,
        ));
      const caption = [
        `*[${managed.info.settings.botName} · View-Once Unlocked]*`,
        mediaToSend.caption ? mediaToSend.caption : '',
      ]
        .filter(Boolean)
        .join('\n');

      await this.sendMediaByKind(
        managed,
        sock,
        targetJid,
        mediaToSend,
        buffer,
        caption,
        toDm ? undefined : msg,
      );

      this.pushLog({
        category: 'viewonce',
        sessionId: managed.info.id,
        sessionLabel: managed.info.label,
        sender: msg.pushName || chatId.split('@')[0],
        command: toDm ? '.vv2' : '.vv',
        args: mediaToSend.kind,
        status: 'ok',
        preview: `Unlocked View-Once ${mediaToSend.kind}${toDm ? ' → Owner DM' : ''}`,
        source: 'whatsapp',
      });

      if (toDm && targetJid !== chatId) {
        await sock.sendMessage(chatId, { react: { text: '✅', key: msg.key } }).catch(() => {});
        return '';
      }
      return '';
    } catch (err) {
      return `Could not unlock View-Once media: ${err instanceof Error ? err.message : 'media expired or unavailable.'}`;
    }
  }

  private async handleIncomingStatus(managed: ManagedSession, sock: WASocket, msg: WAMessage) {
    if (!msg.message || !msg.key.id) return;
    const { message: unwrapped } = unwrapMessageContent(msg.message);
    if (!unwrapped || unwrapped.protocolMessage || unwrapped.reactionMessage) return;

    const rawKey = msg.key as typeof msg.key & { participantAlt?: string; addressingMode?: string };
    const participantJid = msg.key.participant || '';
    if (!participantJid) return;

    // Resolve PN JID when WhatsApp delivers status via @lid so reactions route to both LID & PN devices
    let resolvedPn = rawKey.participantAlt ? jidNormalizedUser(rawKey.participantAlt) : '';
    if (!resolvedPn && participantJid.endsWith('@lid')) {
      try {
        const lidMapper = (
          sock.signalRepository as {
            lidMapping?: { getPNForLID?: (lid: string) => Promise<string | undefined> | string | undefined };
          } | undefined
        )?.lidMapping;
        const mappedPn = await lidMapper?.getPNForLID?.(participantJid);
        if (mappedPn) resolvedPn = jidNormalizedUser(mappedPn);
      } catch {
        // Ignore LID lookup miss
      }
    }

    const normalizedParticipant = jidNormalizedUser(participantJid);
    const senderPhone = (resolvedPn || normalizedParticipant).split(':')[0].split('@')[0];
    const senderName = msg.pushName || `+${senderPhone}`;
    const ownerSelfJid = this.getOwnerSelfJid(managed, sock);
    const mePn = sock.user?.id ? jidNormalizedUser(sock.user.id) : ownerSelfJid;
    const meLid = (sock.user as { lid?: string } | undefined)?.lid
      ? jidNormalizedUser((sock.user as { lid?: string }).lid!)
      : '';

    // 1. Auto Status View
    if (managed.info.settings.autoStatusView) {
      await sock.readMessages([msg.key]).catch(() => {});
    }

    // 2. Auto Status React (LID + PN aware, verified delivery — only logs Reacted if send succeeds)
    let reactedEmoji: string | null = null;
    let reactFailedReason = '';
    if (managed.info.settings.autoStatusReact && !msg.key.fromMe) {
      // Brief pause after readMessages so WhatsApp registers the view before the like/reaction
      await new Promise((r) => setTimeout(r, 700));
      const pool =
        managed.info.settings.statusReactEmojis?.length > 0
          ? managed.info.settings.statusReactEmojis
          : ['💚'];
      const targetEmoji = pool[crypto.randomInt(0, pool.length)];

      const statusJidList = Array.from(
        new Set(
          [normalizedParticipant, resolvedPn, meLid, mePn].filter((j): j is string => Boolean(j)),
        ),
      );
      const primaryKey: proto.IMessageKey = {
        remoteJid: 'status@broadcast',
        id: msg.key.id,
        fromMe: false,
        participant: participantJid,
      };

      try {
        await sock.sendMessage(
          'status@broadcast',
          { react: { key: primaryKey, text: targetEmoji } },
          { statusJidList },
        );
        reactedEmoji = targetEmoji;
      } catch (err1) {
        // Fallback: retry with PN JID if status arrived as @lid and PN mapping is available
        if (resolvedPn && resolvedPn !== normalizedParticipant) {
          try {
            const pnList = Array.from(new Set([resolvedPn, mePn].filter((j): j is string => Boolean(j))));
            await sock.sendMessage(
              'status@broadcast',
              {
                react: {
                  key: {
                    remoteJid: 'status@broadcast',
                    id: msg.key.id,
                    fromMe: false,
                    participant: resolvedPn,
                  },
                  text: targetEmoji,
                },
              },
              { statusJidList: pnList },
            );
            reactedEmoji = targetEmoji;
          } catch (err2) {
            reactFailedReason = err2 instanceof Error ? err2.message : String(err2);
          }
        } else {
          reactFailedReason = err1 instanceof Error ? err1.message : String(err1);
        }
      }
    }

    // 3. Cache Status for .statusdl / .savestatus and optional Auto Status Save
    const mediaInfo = extractMediaInfo(msg.message);
    const textContent = extractMessageText(msg).trim();
    const kind: 'image' | 'video' | 'text' =
      mediaInfo?.kind === 'video' ? 'video' : mediaInfo?.kind === 'image' ? 'image' : 'text';

    if (kind === 'text' && !textContent) return;

    let preBuffer: Buffer | null = null;
    if (hasDownloadableMedia(mediaInfo) && mediaInfo.fileLength <= PRECACHE_MEDIA_BYTES) {
      preBuffer = await downloadBaileysMedia(mediaInfo, PRECACHE_MEDIA_BYTES).catch(() => null);
    }

    let savedToDm = false;
    if (managed.info.settings.autoStatusSave && ownerSelfJid && !msg.key.fromMe) {
      const header = `*[${managed.info.settings.botName} Status Saved]*\n• From: *${senderName}* (+${senderPhone})${textContent ? `\n• Caption: ${textContent}` : ''}`;
      try {
        if (mediaInfo && (kind === 'image' || kind === 'video')) {
          const buf = preBuffer ?? (await downloadBaileysMedia(mediaInfo));
          await this.sendMediaByKind(managed, sock, ownerSelfJid, mediaInfo, buf, header);
          savedToDm = true;
        } else if (textContent) {
          await this.sendTrackedMessage(managed, sock, ownerSelfJid, { text: header });
          savedToDm = true;
        }
      } catch {
        // Non-fatal auto-save failure
      }
    }

    const meta: CapturedStatusMeta = {
      id: msg.key.id,
      sessionId: managed.info.id,
      sessionLabel: managed.info.label,
      senderName,
      senderPhone,
      kind,
      caption: textContent.slice(0, 180),
      reactedEmoji,
      savedToDm,
      timestamp: Date.now(),
    };

    managed.statusCache.unshift({
      meta,
      rawMessage: msg.message,
      mediaInfo,
      mediaBuffer: preBuffer,
      textContent,
    });
    if (managed.statusCache.length > MAX_CACHED_STATUSES) {
      managed.statusCache.length = MAX_CACHED_STATUSES;
    }

    this.broadcast('status_captured', meta);

    if (managed.info.settings.autoStatusView || reactedEmoji || reactFailedReason || savedToDm) {
      const actions = [
        managed.info.settings.autoStatusView ? 'Viewed' : null,
        reactedEmoji ? `Reacted ${reactedEmoji}` : reactFailedReason ? `React Err` : null,
        savedToDm ? 'Saved to DM' : null,
      ]
        .filter(Boolean)
        .join(' · ');

      this.logLiveConsole(
        'STS',
        managed.info.settings.botName || BOT_BRAND_NAME,
        senderName,
        msg.key.participant || senderPhone,
        `${kind}${textContent ? `: ${textContent.slice(0, 70)}` : ''}`,
        actions,
      );

      this.pushLog({
        category: 'status',
        sessionId: managed.info.id,
        sessionLabel: managed.info.label,
        sender: senderName,
        command: 'status',
        args: kind,
        status: 'ok',
        preview: `${actions} — ${senderName} (${kind}${textContent ? `: ${textContent.slice(0, 70)}` : ''})`,
        source: 'whatsapp',
      });
    }
  }

  private async handleStatusDownloadCommand(
    managed: ManagedSession,
    sock: WASocket,
    msg: WAMessage,
    chatId: string,
    argStr: string,
  ): Promise<string> {
    const quotedCtx = getQuotedContext(msg);

    // Case 1: Replied directly to a WhatsApp Status message
    if (quotedCtx?.quotedMessage) {
      const quotedMedia = extractMediaInfo(quotedCtx.quotedMessage);
      const quotedText =
        quotedCtx.quotedMessage.conversation ||
        quotedCtx.quotedMessage.extendedTextMessage?.text ||
        quotedMedia?.caption ||
        '';
      if (quotedMedia && hasDownloadableMedia(quotedMedia)) {
        try {
          const buf = await downloadBaileysMedia(quotedMedia);
          const cap = `*[${managed.info.settings.botName} Status Downloaded]*${quotedText ? `\n${quotedText}` : ''}`;
          await this.sendMediaByKind(managed, sock, chatId, quotedMedia, buf, cap, msg);
          return '';
        } catch (err) {
          return `Could not download replied status: ${err instanceof Error ? err.message : 'media unavailable.'}`;
        }
      }
      if (quotedText) {
        await this.sendTrackedMessage(
          managed,
          sock,
          chatId,
          { text: `*[${managed.info.settings.botName} Text Status Saved]*\n\n${quotedText}` },
          { quoted: msg },
        );
        return '';
      }
    }

    // Case 2: Fetch from rolling statusCache by 1-based index (defaults to latest)
    if (managed.statusCache.length === 0) {
      return `No recent contact statuses cached yet. Reply directly to any WhatsApp Status with *${managed.info.settings.prefix}statusdl*, or wait for new statuses while the bot is online.`;
    }

    const idxNum = argStr ? Math.max(1, parseInt(argStr, 10) || 1) : 1;
    const entry = managed.statusCache[idxNum - 1] ?? managed.statusCache[0];
    const header = `*[${managed.info.settings.botName} Status Downloaded]*\n• From: *${entry.meta.senderName}* (+${entry.meta.senderPhone})${entry.textContent ? `\n• Caption: ${entry.textContent}` : ''}`;

    try {
      if (entry.mediaInfo && (entry.mediaInfo.kind === 'image' || entry.mediaInfo.kind === 'video')) {
        const buf = entry.mediaBuffer ?? (await downloadBaileysMedia(entry.mediaInfo));
        await this.sendMediaByKind(managed, sock, chatId, entry.mediaInfo, buf, header, msg);
        return '';
      }
      await this.sendTrackedMessage(managed, sock, chatId, { text: header }, { quoted: msg });
      return '';
    } catch (err) {
      return `Could not save status media: ${err instanceof Error ? err.message : 'status expired.'}`;
    }
  }

  private async fetchSubscribedNewsletters(
    managed: ManagedSession,
    sock: WASocket,
  ): Promise<Array<{ jid: string; name: string; role?: string }>> {
    const merged = new Map<string, { jid: string; name: string; role?: string }>();
    for (const entry of managed.knownNewsletters.values()) {
      merged.set(entry.jid, { jid: entry.jid, name: entry.name });
    }

    // Query WhatsApp WMEX GraphQL endpoint for all subscribed channels on this account
    const queryIds = ['6388546374527196', '25010018158607708'];
    for (const queryId of queryIds) {
      try {
        const res = await sock.query({
          tag: 'iq',
          attrs: {
            id: sock.generateMessageTag(),
            type: 'get',
            to: S_WHATSAPP_NET,
            xmlns: 'w:mex',
          },
          content: [
            {
              tag: 'query',
              attrs: { query_id: queryId },
              content: Buffer.from(JSON.stringify({ variables: {} }), 'utf-8'),
            },
          ],
        });
        const resultNode = getBinaryNodeChild(res, 'result');
        if (!resultNode?.content) continue;
        const parsed = JSON.parse(resultNode.content.toString()) as {
          data?: {
            xwa2_newsletter_subscribed?: Array<{
              id?: string;
              thread_metadata?: { name?: { text?: string } };
              viewer_metadata?: { role?: string };
            }>;
          };
        };
        const items = parsed?.data?.xwa2_newsletter_subscribed;
        if (Array.isArray(items) && items.length > 0) {
          for (const item of items) {
            if (!item?.id) continue;
            const jid = item.id.endsWith('@newsletter') ? item.id : `${item.id}@newsletter`;
            const name = item.thread_metadata?.name?.text?.trim() || merged.get(jid)?.name || jid.split('@')[0];
            const role = item.viewer_metadata?.role;
            merged.set(jid, { jid, name, role });
            managed.knownNewsletters.set(jid, { jid, name });
          }
          break;
        }
      } catch {
        // Try fallback query ID or use locally tracked channels
      }
    }

    return [...merged.values()];
  }

  private async handleChannelsCommand(
    managed: ManagedSession,
    sock: WASocket,
    rawArg: string,
  ): Promise<string> {
    const p = managed.info.settings.prefix || '.';
    const mode = rawArg.trim().toLowerCase();
    const channels = await this.fetchSubscribedNewsletters(managed, sock);

    if (channels.length === 0) {
      return [
        `╭━━〔 *WHATSAPP CHANNELS* 〕━━╮`,
        `┃ ℹ️ Koi joined channel nahi mila.`,
        `┃ Agar koi channel naya update bheje to`,
        `┃ bot usay auto-track kar lega, phir`,
        `┃ *${p}clearchannels all* bhejein.`,
        `╰━━━━━━━━━━━━━━━━━━━━━━╯`,
      ].join('\n');
    }

    if (mode === 'list') {
      const rows = channels
        .slice(0, 35)
        .map((c, idx) => `┃ ${idx + 1}. ${c.name}${c.role === 'OWNER' ? ' (Owner)' : ''}`);
      return [
        `╭━━〔 *JOINED CHANNELS (${channels.length})* 〕━━╮`,
        ...rows,
        `┃`,
        `┃ 🧹 Sab hatane ke liye: *${p}clearchannels all*`,
        `┃ 🔇 Sab mute karne ke liye: *${p}clearchannels mute*`,
        `┃ 🎯 Ek hatane ke liye: *${p}clearchannels 1*`,
        `╰━━━━━━━━━━━━━━━━━━━━━━╯`,
      ].join('\n');
    }

    if (mode === 'mute') {
      let muted = 0;
      let failed = 0;
      for (const ch of channels) {
        try {
          await sock.newsletterMute(ch.jid);
          muted += 1;
        } catch {
          failed += 1;
        }
        await new Promise((r) => setTimeout(r, 350));
      }
      return [
        `╭━━〔 *CHANNELS MUTED* 〕━━╮`,
        `┃ 🔇 *Muted*  ~ ${muted}/${channels.length}`,
        failed > 0 ? `┃ ⚠️ *Skipped* ~ ${failed}` : `┃ ✅ Sab channels mute ho gaye!`,
        `╰━━━━━━━━━━━━━━━━━━━━━━╯`,
      ].join('\n');
    }

    // Determine targets: "all" (excludes own OWNER channels) or specific index/keyword
    let targets = channels;
    if (mode === 'all' || mode === '') {
      targets = channels.filter((c) => c.role !== 'OWNER');
    } else if (/^\d+$/.test(mode)) {
      const idx = parseInt(mode, 10) - 1;
      targets = channels[idx] ? [channels[idx]] : [];
    } else {
      targets = channels.filter(
        (c) => c.name.toLowerCase().includes(mode) || c.jid.toLowerCase().includes(mode),
      );
    }

    if (targets.length === 0) {
      return `Koi matching channel nahi mila ("${rawArg}"). Pehle *${p}channels* bhej kar list check karein.`;
    }

    const removedNames: string[] = [];
    let failed = 0;
    for (const ch of targets) {
      try {
        await sock.newsletterUnfollow(ch.jid);
        managed.knownNewsletters.delete(ch.jid);
        removedNames.push(ch.name);
      } catch {
        failed += 1;
      }
      await new Promise((r) => setTimeout(r, 450));
    }

    const preview = removedNames
      .slice(0, 15)
      .map((n, i) => `┃ ${i + 1}. ${n}`);
    if (removedNames.length > 15) {
      preview.push(`┃ ... aur ${removedNames.length - 15} aur channels`);
    }

    return [
      `╭━━〔 *CHANNELS REMOVED* 〕━━╮`,
      `┃ ✅ *Unfollowed* ~ ${removedNames.length}/${targets.length}`,
      ...(failed > 0 ? [`┃ ⚠️ *Failed*     ~ ${failed}`] : []),
      ...(preview.length > 0 ? [`┃`, ...preview] : []),
      `╰━━━━━━━━━━━━━━━━━━━━━━╯`,
    ].join('\n');
  }

  private async handleIncomingMessage(managed: ManagedSession, sock: WASocket, msg: WAMessage) {
    if (!msg.message) return;
    const chatId = msg.key.remoteJid;
    if (!chatId) return;

    // Track joined WhatsApp Channels silently & ignore channel broadcast spam in chat/console
    if (chatId.endsWith('@newsletter')) {
      managed.knownNewsletters.set(chatId, {
        jid: chatId,
        name: msg.pushName || managed.knownNewsletters.get(chatId)?.name || chatId.split('@')[0],
      });
      return;
    }

    // Status Automation Suite: Auto View, Auto React, Cache & Auto Save
    if (chatId === 'status@broadcast') {
      await this.handleIncomingStatus(managed, sock, msg);
      return;
    }

    managed.info.messagesHandled += 1;
    managed.info.lastActivityAt = Date.now();

    // Always cache incoming messages BEFORE checking prefix so Anti-Delete & .vv work on every chat
    this.cacheMessageForRecovery(managed, msg, sock);

    // Auto-decrypt incoming View-Once media when antiViewOnce is enabled
    const incomingMedia = extractMediaInfo(msg.message);
    if (incomingMedia?.isViewOnce && !msg.key.fromMe) {
      this.handleAutoViewOnce(managed, sock, msg).catch(() => {});
    }

    const text = extractMessageText(msg).trim();
    const isGroup = chatId.endsWith('@g.us');
    const senderJid = msg.key.participant || chatId;
    const senderPhone = senderJid.split(':')[0].split('@')[0];
    const botPhone = (sock.user?.id || '').split(':')[0].split('@')[0];
    const isOwner =
      Boolean(msg.key.fromMe) ||
      senderPhone === botPhone ||
      (Boolean(managed.info.settings.ownerNumber) && senderPhone === managed.info.settings.ownerNumber);

    // Live console boxed card for incoming messages (skip bot's own echoed replies)
    const msgId = msg.key.id || '';
    if (!msgId || !managed.sentBotMessageIds.has(msgId)) {
      const chatScope = isGroup ? 'GROUP' : 'DM';
      const senderDisplay = msg.pushName || (msg.key.fromMe ? 'Owner' : senderPhone || 'User');
      const mediaTag = incomingMedia
        ? `[${incomingMedia.isViewOnce ? 'View-Once ' : ''}${incomingMedia.kind.toUpperCase()}]`
        : '';
      const liveSummary = [mediaTag, text].filter(Boolean).join(' ');
      if (liveSummary) {
        this.logLiveConsole(
          'IN',
          managed.info.settings.botName || BOT_BRAND_NAME,
          senderDisplay,
          senderJid,
          liveSummary,
          chatScope,
        );
      }
    }

    if (!text) return;

    // Mode checks
    if (managed.info.settings.mode === 'private' && !isOwner) return;
    if (managed.info.settings.mode === 'groups_only' && !isGroup && !isOwner) return;

    // Anti-link enforcement in groups
    if (isGroup && managed.info.settings.antiLink && !isOwner && /chat\.whatsapp\.com\/[A-Za-z0-9]{10,}/i.test(text)) {
      await sock.sendMessage(chatId, { delete: msg.key }).catch(() => {});
      await sock.sendMessage(chatId, { text: `Invite links are blocked in this group by *${managed.info.settings.botName}*.` }).catch(() => {});
      return;
    }

    const prefix = managed.info.settings.prefix || '.';
    if (!text.startsWith(prefix)) return;

    if (managed.info.settings.autoRead) {
      await sock.readMessages([msg.key]).catch(() => {});
    }
    if (managed.info.settings.autoTyping) {
      await sock.sendPresenceUpdate('composing', chatId).catch(() => {});
    }

    const effectiveDisabled = new Set<string>([
      ...this.disabledCommands,
      ...(managed.info.settings.disabledCommands || []),
    ]);

    const result = await executeBotCommand(text, {
      sessionId: managed.info.id,
      sessionLabel: managed.info.label,
      senderId: senderJid,
      senderName: msg.pushName || senderPhone || 'User',
      chatId,
      isGroup,
      isOwner,
      settings: managed.info.settings,
      disabledCommands: effectiveDisabled,
      uptimeSeconds: Math.floor((Date.now() - this.startedAt) / 1000),
      allSessions: this.listSessions(),
      recentStatuses: managed.statusCache.map((e) => e.meta),
      source: 'whatsapp',
      updateSettings: (patch) => {
        managed.info.settings = { ...managed.info.settings, ...patch };
        this.savePersistedState();
        this.broadcast('session', { ...managed.info });
      },
      toggleCommand: (cmdName, disabled) =>
        this.setSessionCommandsBulk(managed.info.id, [cmdName], disabled),
      scheduleReminder: (delayMs, message) => {
        setTimeout(() => {
          sock
            .sendMessage(chatId, { text: `*Reminder:* ${message}` })
            .catch(() => {});
        }, delayMs);
      },
      groupAction: async (action, payload) => {
        if (!isGroup) return 'This command can only be used inside a WhatsApp group.';
        const mentioned = msg.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
        const repliedParticipant = msg.message?.extendedTextMessage?.contextInfo?.participant;
        const targetJids =
          mentioned.length > 0
            ? mentioned
            : repliedParticipant
              ? [repliedParticipant]
              : payload
                ? [`${payload.replace(/\D/g, '')}@s.whatsapp.net`]
                : [];

        switch (action) {
          case 'kick':
            if (targetJids.length === 0) return 'Mention or reply to a member to remove.';
            await sock.groupParticipantsUpdate(chatId, targetJids, 'remove');
            return 'Member removed from the group.';
          case 'add':
            if (targetJids.length === 0) return 'Provide a valid phone number with country code.';
            await sock.groupParticipantsUpdate(chatId, targetJids, 'add');
            return 'Member added to the group.';
          case 'promote':
            if (targetJids.length === 0) return 'Mention a member to promote.';
            await sock.groupParticipantsUpdate(chatId, targetJids, 'promote');
            return 'Member promoted to group admin.';
          case 'demote':
            if (targetJids.length === 0) return 'Mention an admin to demote.';
            await sock.groupParticipantsUpdate(chatId, targetJids, 'demote');
            return 'Admin demoted to regular member.';
          case 'mute':
            await sock.groupSettingUpdate(chatId, 'announcement');
            return 'Group muted: only admins can send messages.';
          case 'unmute':
            await sock.groupSettingUpdate(chatId, 'not_announcement');
            return 'Group opened: all members can chat.';
          case 'lock':
            await sock.groupSettingUpdate(chatId, 'locked');
            return 'Group settings locked for admins only.';
          case 'unlock':
            await sock.groupSettingUpdate(chatId, 'unlocked');
            return 'Group settings unlocked.';
          case 'setname':
            if (!payload) return 'Provide a new group name.';
            await sock.groupUpdateSubject(chatId, payload);
            return `Group name updated to *${payload}*.`;
          case 'setdesc':
            if (!payload) return 'Provide a group description.';
            await sock.groupUpdateDescription(chatId, payload);
            return 'Group description updated.';
          case 'link': {
            const code = await sock.groupInviteCode(chatId);
            return `https://chat.whatsapp.com/${code}`;
          }
          case 'revoke': {
            const code = await sock.groupRevokeInvite(chatId);
            return `Invite link reset:\nhttps://chat.whatsapp.com/${code}`;
          }
          case 'groupinfo': {
            const meta = await sock.groupMetadata(chatId);
            const admins = meta.participants.filter((p) => p.admin).length;
            return `*${meta.subject}*\n• Members: ${meta.participants.length}\n• Admins: ${admins}\n• Description: ${meta.desc || 'None'}`;
          }
          case 'admins': {
            const meta = await sock.groupMetadata(chatId);
            const admins = meta.participants.filter((p) => p.admin).map((p) => `• @${p.id.split('@')[0]}`);
            return `*Group Admins (${admins.length})*\n${admins.join('\n')}`;
          }
          case 'tagall':
          case 'hidetag':
          case 'everyone': {
            const meta = await sock.groupMetadata(chatId);
            const mentions = meta.participants.map((p) => p.id);
            const header = payload || 'Group Announcement';
            const body =
              action === 'hidetag'
                ? header
                : `*${header}*\n\n${mentions.map((j) => `@${j.split('@')[0]}`).join(' ')}`;
            await sock.sendMessage(chatId, { text: body, mentions });
            return '';
          }
          case 'leave':
            await sock.sendMessage(chatId, { text: 'Leaving group as requested by owner.' });
            await sock.groupLeave(chatId);
            return '';
          default:
            return 'Group action completed.';
        }
      },
      privacyAction: async (action, payload) => {
        if (action === 'clearchannels') {
          return this.handleChannelsCommand(managed, sock, payload || 'all');
        }
        if (!payload) return 'Missing argument.';
        if (action === 'block' || action === 'unblock') {
          const jid = `${payload.replace(/\D/g, '')}@s.whatsapp.net`;
          await sock.updateBlockStatus(jid, action);
          return `${action === 'block' ? 'Blocked' : 'Unblocked'} +${payload.replace(/\D/g, '')}.`;
        }
        if (action === 'setbio') {
          await sock.updateProfileStatus(payload);
          return `WhatsApp bio updated to: "${payload}"`;
        }
        return 'Done.';
      },
      mediaAction: async (action, payload) => {
        if (action === 'vv_chat') {
          return this.handleViewOnceCommand(managed, sock, msg, chatId, false);
        }
        if (action === 'vv_dm') {
          return this.handleViewOnceCommand(managed, sock, msg, chatId, true);
        }
        if (action === 'status_dl') {
          return this.handleStatusDownloadCommand(managed, sock, msg, chatId, payload || '');
        }
        return 'Done.';
      },
    });

    if (!result) return;

    managed.info.commandsExecuted += 1;
    const cmdName = text.slice(prefix.length).trim().split(/\s+/)[0] || '';
    const argsStr = text.slice(prefix.length + cmdName.length).trim();

    const lowerCmd = cmdName.toLowerCase();
    const category: LogCategory =
      lowerCmd === 'vv' || lowerCmd === 'vv2' || lowerCmd === 'antiviewonce'
        ? 'viewonce'
        : lowerCmd === 'antidelete'
          ? 'antidelete'
          : lowerCmd.includes('status')
            ? 'status'
            : ['dl', 'download', 'alldl', 'tiktok', 'tt', 'ttdl', 'ttmp3', 'ytmp4', 'yt', 'ytv', 'ytmp3', 'yta', 'play', 'song', 'instagram', 'ig', 'insta', 'facebook', 'fb', 'pinterest', 'pin', 'twitter', 'x'].includes(lowerCmd)
              ? 'download'
              : 'command';

    this.logLiveConsole(
      'CMD',
      managed.info.settings.botName || BOT_BRAND_NAME,
      msg.pushName || senderPhone || 'User',
      senderJid,
      `${prefix}${cmdName}${argsStr ? ` ${argsStr}` : ''} → [${result.status}]`,
      isGroup ? 'GROUP' : 'DM',
    );

    this.pushLog({
      category,
      sessionId: managed.info.id,
      sessionLabel: managed.info.label,
      sender: msg.pushName || senderPhone,
      command: `${prefix}${cmdName}`,
      args: argsStr,
      status: result.status,
      preview: result.text.slice(0, 140),
      source: 'whatsapp',
    });

    this.broadcast('session', { ...managed.info });
    this.savePersistedState();

    if (result.reactEmoji) {
      await sock.sendMessage(chatId, { react: { text: result.reactEmoji, key: msg.key } }).catch(() => {});
    }

    // Deliver real media streams directly in WhatsApp for All-in-One Downloaders
    if (result.mediaUrl && result.mediaKind) {
      try {
        const { buffer, contentType } = await downloadRemoteMediaBuffer(result.mediaUrl);
        const cap = result.mediaCaption || result.text.slice(0, 900);
        if (result.mediaKind === 'video') {
          await this.sendTrackedMessage(
            managed,
            sock,
            chatId,
            { video: buffer, caption: cap, mimetype: contentType.includes('video') ? contentType : 'video/mp4' },
            { quoted: msg },
          );
          return;
        }
        if (result.mediaKind === 'audio') {
          await this.sendTrackedMessage(managed, sock, chatId, { text: cap }, { quoted: msg });
          await this.sendTrackedMessage(
            managed,
            sock,
            chatId,
            { audio: buffer, mimetype: contentType.includes('audio') ? contentType : 'audio/mpeg', ptt: false },
            { quoted: msg },
          );
          return;
        }
        if (result.mediaKind === 'image') {
          await this.sendTrackedMessage(
            managed,
            sock,
            chatId,
            { image: buffer, caption: cap },
            { quoted: msg },
          );
          return;
        }
      } catch {
        // Fallback gracefully to sending text + direct download links below
      }
    }

    if (result.localImagePath) {
      const imgAbs = path.resolve(process.cwd(), result.localImagePath);
      if (imgAbs.startsWith(process.cwd() + path.sep) && fs.existsSync(imgAbs)) {
        await this.sendTrackedMessage(
          managed,
          sock,
          chatId,
          { image: fs.readFileSync(imgAbs), caption: result.text },
          { quoted: msg },
        ).catch(() => {});
        return;
      }
    }

    if (result.imageDataUrl && result.imageDataUrl.startsWith('data:image/')) {
      const base64 = result.imageDataUrl.replace(/^data:image\/\w+;base64,/, '');
      await this.sendTrackedMessage(
        managed,
        sock,
        chatId,
        { image: Buffer.from(base64, 'base64'), caption: result.text },
        { quoted: msg },
      ).catch(() => {});
      return;
    }

    if (result.vcard) {
      const vcardStr = [
        'BEGIN:VCARD',
        'VERSION:3.0',
        `FN:${result.vcard.displayName}`,
        `TEL;type=CELL;type=VOICE;waid=${result.vcard.phone}:+${result.vcard.phone}`,
        'END:VCARD',
      ].join('\n');
      await this.sendTrackedMessage(
        managed,
        sock,
        chatId,
        {
          contacts: {
            displayName: result.vcard.displayName,
            contacts: [{ vcard: vcardStr }],
          },
        },
        { quoted: msg },
      ).catch(() => {});
      return;
    }

    if (result.sendSingleOwnerCard) {
      const sentOk = await sendSingleOwnerCardToWhatsApp(
        sock,
        chatId,
        result.text,
        msg,
        (sentId) => {
          managed.sentBotMessageIds.add(sentId);
          if (managed.sentBotMessageIds.size > 500) {
            const first = managed.sentBotMessageIds.values().next().value;
            if (first) managed.sentBotMessageIds.delete(first);
          }
        },
      );
      if (sentOk) {
        const chatScope = chatId.endsWith('@g.us') ? 'GROUP' : 'DM';
        this.logLiveConsole(
          'OUT',
          managed.info.settings.botName || BOT_BRAND_NAME,
          managed.info.label,
          chatId,
          `[Single All-Menu Card] ${prefix}${cmdName}`,
          chatScope,
        );
        return;
      }
    }

    if (result.carouselDecks && result.carouselDecks.length > 0) {
      const sentOk = await sendCarouselDecksToWhatsApp(
        sock,
        chatId,
        result.carouselDecks,
        result.text,
        msg,
        (sentId) => {
          managed.sentBotMessageIds.add(sentId);
          if (managed.sentBotMessageIds.size > 500) {
            const first = managed.sentBotMessageIds.values().next().value;
            if (first) managed.sentBotMessageIds.delete(first);
          }
        },
      );
      if (sentOk) {
        const chatScope = chatId.endsWith('@g.us') ? 'GROUP' : 'DM';
        this.logLiveConsole(
          'OUT',
          managed.info.settings.botName || BOT_BRAND_NAME,
          managed.info.label,
          chatId,
          `[Owner Pic + Menu Cards] ${prefix}${cmdName}`,
          chatScope,
        );
        return;
      }
    }

    if (result.text) {
      await this.sendTrackedMessage(managed, sock, chatId, { text: result.text }, { quoted: msg }).catch(() => {});
    }
  }

  public async testCommand(sessionId: string | undefined, commandInput: string) {
    const targetSession = sessionId ? this.sessions.get(sanitizeSessionId(sessionId)) : [...this.sessions.values()][0];
    const settings: SessionSettings = targetSession?.info.settings ?? DEFAULT_SESSION_SETTINGS;
    const label = targetSession?.info.label ?? 'Web Sandbox';
    const id = targetSession?.info.id ?? 'sandbox';

    const effectiveDisabled = new Set<string>([
      ...this.disabledCommands,
      ...(settings.disabledCommands || []),
    ]);

    const result = await executeBotCommand(commandInput, {
      sessionId: id,
      sessionLabel: label,
      senderId: 'web-owner',
      senderName: 'Dashboard Owner',
      chatId: 'web-tester@s.whatsapp.net',
      isGroup: true,
      isOwner: true,
      settings,
      disabledCommands: effectiveDisabled,
      uptimeSeconds: Math.floor((Date.now() - this.startedAt) / 1000),
      allSessions: this.listSessions(),
      recentStatuses: targetSession ? targetSession.statusCache.map((e) => e.meta) : this.getRecentStatuses(),
      source: 'tester',
      updateSettings: (patch) => {
        if (targetSession) {
          targetSession.info.settings = { ...targetSession.info.settings, ...patch };
          this.savePersistedState();
          this.broadcast('session', { ...targetSession.info });
        }
      },
      toggleCommand: (cmdName, disabled) =>
        targetSession
          ? this.setSessionCommandsBulk(targetSession.info.id, [cmdName], disabled)
          : this.setCommandDisabled(cmdName, disabled),
    });

    const out = result ?? {
      status: 'error' as const,
      text: `Commands must start with prefix "${settings.prefix}". Example: ${settings.prefix}menu`,
    };

    if (targetSession && result) {
      targetSession.info.commandsExecuted += 1;
      targetSession.info.lastActivityAt = Date.now();
      this.savePersistedState();
      this.broadcast('session', { ...targetSession.info });
    }

    const parts = commandInput.trim().split(/\s+/);
    const bareCmd = (parts[0] || '').replace(/^[.!#/$]+/, '').toLowerCase();
    const category: LogCategory =
      bareCmd === 'vv' || bareCmd === 'vv2' || bareCmd === 'antiviewonce'
        ? 'viewonce'
        : bareCmd === 'antidelete'
          ? 'antidelete'
          : bareCmd.includes('status')
            ? 'status'
            : ['dl', 'tiktok', 'tt', 'ttmp3', 'ytmp4', 'yt', 'ytmp3', 'play', 'instagram', 'ig', 'facebook', 'fb', 'pinterest', 'pin', 'twitter', 'x'].includes(bareCmd)
              ? 'download'
              : 'command';

    this.pushLog({
      category,
      sessionId: id,
      sessionLabel: label,
      sender: 'Web Tester',
      command: parts[0] || commandInput,
      args: parts.slice(1).join(' '),
      status: out.status,
      preview: out.text.slice(0, 140),
      source: 'tester',
    });

    return out;
  }

  public updateSessionSettings(sessionId: string, patch: Partial<SessionSettings>, label?: string): BotSessionInfo {
    const safeId = sanitizeSessionId(sessionId);
    const managed = this.sessions.get(safeId);
    if (!managed) throw new Error('Session not found.');

    if (typeof label === 'string' && label.trim()) {
      managed.info.label = label.trim().slice(0, 36);
    }

    const cleanPatch: Partial<SessionSettings> = {};
    if (typeof patch.botName === 'string' && patch.botName.trim()) cleanPatch.botName = patch.botName.trim().slice(0, 32);
    if (typeof patch.prefix === 'string' && patch.prefix.trim()) cleanPatch.prefix = patch.prefix.trim().slice(0, 2);
    if (patch.mode === 'public' || patch.mode === 'private' || patch.mode === 'groups_only') cleanPatch.mode = patch.mode;
    if (typeof patch.ownerNumber === 'string') cleanPatch.ownerNumber = patch.ownerNumber.replace(/\D/g, '').slice(0, 15);
    if (typeof patch.autoRead === 'boolean') cleanPatch.autoRead = patch.autoRead;
    if (typeof patch.autoTyping === 'boolean') cleanPatch.autoTyping = patch.autoTyping;
    if (typeof patch.autoStatusView === 'boolean') cleanPatch.autoStatusView = patch.autoStatusView;
    if (typeof patch.autoStatusReact === 'boolean') cleanPatch.autoStatusReact = patch.autoStatusReact;
    if (Array.isArray(patch.statusReactEmojis)) {
      const cleanedEmojis = patch.statusReactEmojis
        .filter((e): e is string => typeof e === 'string' && e.trim().length > 0 && e.trim().length <= 8)
        .map((e) => e.trim())
        .slice(0, 12);
      if (cleanedEmojis.length > 0) cleanPatch.statusReactEmojis = cleanedEmojis;
    }
    if (typeof patch.autoStatusSave === 'boolean') cleanPatch.autoStatusSave = patch.autoStatusSave;
    if (typeof patch.antiLink === 'boolean') cleanPatch.antiLink = patch.antiLink;
    if (typeof patch.antiDelete === 'boolean') cleanPatch.antiDelete = patch.antiDelete;
    if (patch.antiDeleteMode === 'chat' || patch.antiDeleteMode === 'dm') cleanPatch.antiDeleteMode = patch.antiDeleteMode;
    if (typeof patch.antiViewOnce === 'boolean') cleanPatch.antiViewOnce = patch.antiViewOnce;
    if (typeof patch.welcomeEnabled === 'boolean') cleanPatch.welcomeEnabled = patch.welcomeEnabled;
    if (typeof patch.autoReconnect === 'boolean') cleanPatch.autoReconnect = patch.autoReconnect;
    if (Array.isArray(patch.disabledCommands)) {
      cleanPatch.disabledCommands = patch.disabledCommands
        .filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
        .map((c) => c.toLowerCase().trim());
    }
    if (Array.isArray(patch.safarDuaGroups)) {
      cleanPatch.safarDuaGroups = patch.safarDuaGroups
        .filter((g): g is string => typeof g === 'string' && g.endsWith('@g.us'))
        .slice(0, 100);
    }

    managed.info.settings = { ...managed.info.settings, ...cleanPatch };
    this.savePersistedState();
    this.broadcast('session', { ...managed.info });
    return { ...managed.info };
  }

  public async disconnectSession(sessionId: string): Promise<BotSessionInfo> {
    const safeId = sanitizeSessionId(sessionId);
    const managed = this.sessions.get(safeId);
    if (!managed) throw new Error('Session not found.');

    managed.stopping = true;
    managed.messageCache.clear();
    managed.statusCache.length = 0;
    managed.sentBotMessageIds.clear();
    managed.recoveredDeletedIds.clear();
    if (managed.reconnectTimer) {
      clearTimeout(managed.reconnectTimer);
      managed.reconnectTimer = null;
    }
    if (managed.socket) {
      try {
        managed.socket.end(undefined);
      } catch {
        // Ignore
      }
      managed.socket = null;
    }
    managed.info.status = 'disconnected';
    managed.info.qrDataUrl = null;
    managed.info.pairingCode = null;
    this.broadcast('session', { ...managed.info });
    return { ...managed.info };
  }

  public async deleteSession(sessionId: string): Promise<void> {
    const safeId = sanitizeSessionId(sessionId);
    const managed = this.sessions.get(safeId);
    if (managed) {
      managed.stopping = true;
      managed.messageCache.clear();
      managed.statusCache.length = 0;
      managed.sentBotMessageIds.clear();
      managed.recoveredDeletedIds.clear();
      if (managed.reconnectTimer) clearTimeout(managed.reconnectTimer);
      if (managed.socket) {
        try {
          await managed.socket.logout().catch(() => {});
          managed.socket.end(undefined);
        } catch {
          // Ignore
        }
      }
      this.sessions.delete(safeId);
    }
    const dir = getSafeSessionDir(safeId);
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    this.savePersistedState();
    this.broadcast('session_deleted', { id: safeId });
  }

  public exportSessionId(sessionId: string): string {
    const safeId = sanitizeSessionId(sessionId);
    const credsPath = path.join(getSafeSessionDir(safeId), 'creds.json');
    if (!fs.existsSync(credsPath)) {
      throw new Error('Session is not authenticated yet. Finish pairing first to export Session ID.');
    }
    const creds = fs.readFileSync(credsPath, 'utf8');
    return `USMOD~${Buffer.from(creds, 'utf8').toString('base64')}`;
  }
}

export const waManager = new WhatsAppBotManager();
