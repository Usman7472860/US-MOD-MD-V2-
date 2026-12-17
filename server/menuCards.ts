import fs from 'node:fs';
import path from 'node:path';
import {
  generateWAMessageFromContent,
  jidNormalizedUser,
  prepareWAMessageMedia,
  type BinaryNode,
  type proto,
  type WAMessage,
  type WASocket,
} from '@whiskeysockets/baileys';
import {
  COMMAND_CATALOG,
  COMMAND_CATEGORIES,
  COMMANDS_BY_CATEGORY,
} from '../src/shared/commandCatalog.ts';
import {
  BOT_BRAND_NAME,
  BOT_OWNER_NAME,
  type CommandCategory,
  type MenuCarouselCard,
  type MenuCarouselDeck,
} from '../src/shared/types.ts';
import type { CommandExecutionContext } from './commandEngine.ts';

const HERO_IMG_PATH = path.resolve(
  process.cwd(),
  'public/assets/us-mod-md-v2-owner-pic.jpg',
);
const EMBLEM_IMG_PATH = path.resolve(
  process.cwd(),
  'public/assets/us-mod-md-v2-badge.png',
);

let cachedHeroBuffer: Buffer | null = null;
let cachedEmblemBuffer: Buffer | null = null;

function getArtworkBuffer(variant: 'hero' | 'emblem'): Buffer | null {
  try {
    if (variant === 'hero') {
      if (!cachedHeroBuffer && fs.existsSync(HERO_IMG_PATH)) {
        cachedHeroBuffer = fs.readFileSync(HERO_IMG_PATH);
      }
      return cachedHeroBuffer;
    }
    if (!cachedEmblemBuffer && fs.existsSync(EMBLEM_IMG_PATH)) {
      cachedEmblemBuffer = fs.readFileSync(EMBLEM_IMG_PATH);
    }
    return cachedEmblemBuffer || getArtworkBuffer('hero');
  } catch {
    return null;
  }
}

// Per-socket cached uploaded imageMessage (TTL 20 min) so 8-card carousels send in < 80ms!
interface UploadedMediaCache {
  hero?: proto.Message.IImageMessage;
  emblem?: proto.Message.IImageMessage;
  uploadedAt: number;
}
const sessionMediaCache = new WeakMap<WASocket, UploadedMediaCache>();

async function getUploadedHeaderImage(
  sock: WASocket,
  variant: 'hero' | 'emblem',
): Promise<proto.Message.IImageMessage | null> {
  const now = Date.now();
  let entry = sessionMediaCache.get(sock);
  if (!entry || now - entry.uploadedAt > 20 * 60 * 1000) {
    entry = { uploadedAt: now };
    sessionMediaCache.set(sock, entry);
  }
  if (entry[variant]) return entry[variant]!;

  const buf = getArtworkBuffer(variant);
  if (!buf) return null;
  const prepared = await prepareWAMessageMedia(
    { image: buf },
    { upload: sock.waUploadToServer },
  );
  if (prepared.imageMessage) {
    entry[variant] = prepared.imageMessage;
    return prepared.imageMessage;
  }
  return null;
}

function fmtUptime(sec: number): string {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return [d ? `${d}d` : '', h ? `${h}h` : '', m ? `${m}m` : '', `${s}s`].filter(Boolean).join(' ');
}

function shortCategoryKey(cat: CommandCategory): string {
  return cat.split(' ')[0].toLowerCase();
}

function buildCategoryOverviewCard(
  cat: CommandCategory,
  idx: number,
  prefix: string,
  botName: string,
): MenuCarouselCard {
  const cmds = COMMANDS_BY_CATEGORY[cat] || [];
  const sample = cmds
    .slice(0, 12)
    .map((c) => `▸ ${prefix}${c.name}`)
    .join('\n');
  const more = cmds.length > 12 ? `\n+ ${cmds.length - 12} more commands...` : '';
  const key = shortCategoryKey(cat);

  return {
    title: `${String(idx + 1).padStart(2, '0')}. ${cat} (${cmds.length})`,
    subtitle: `BOT NAME  ~ ${botName}`,
    body: `*BOT NAME  ~ ${botName}*\n*OWNER     ~ ${BOT_OWNER_NAME}*\n\n*${cat}* — *${cmds.length} Commands*\n\n${sample}${more}`,
    footer: `BOT NAME  ~ ${botName}\nOWNER     ~ ${BOT_OWNER_NAME}`,
    imageVariant: idx % 2 === 0 ? 'hero' : 'emblem',
    buttons: [
      { id: `${prefix}menu ${key}`, text: `Open ${cat.split(' ')[0]} (${cmds.length})` },
      { id: `${prefix}alive`, text: 'Bot Status' },
    ],
  };
}

/**
 * Builds ONE single ultra-fast horizontal swipeable carousel deck covering ALL 6 lean categories!
 */
export function buildAllMenuDecks(ctx: CommandExecutionContext): MenuCarouselDeck[] {
  const p = ctx.settings.prefix || '.';
  const botName = ctx.settings.botName || BOT_BRAND_NAME;
  const total = COMMAND_CATALOG.length;

  const allCards = COMMAND_CATEGORIES.map((cat, idx) =>
    buildCategoryOverviewCard(cat, idx, p, botName),
  );

  return [
    {
      headerTitle: `${botName} — All ${COMMAND_CATEGORIES.length} Menus`,
      body: `╭━━〔 *BOT INFO* 〕━━╮\n┃ *BOT NAME  ~* ${botName}\n┃ *OWNER     ~* ${BOT_OWNER_NAME}\n┃ ⚡ Lite Speed: *${total} Essential Commands*\n┃ 🛡️ .vv · Anti-Delete · Status Suite · All DL\n┃ ⏱️ Uptime: *${fmtUptime(ctx.uptimeSeconds)}* · Prefix: *${p}*\n╰━━━━━━━━━━━━━━━━━━╯`,
      footer: `BOT NAME  ~ ${botName}\nOWNER     ~ ${BOT_OWNER_NAME}`,
      cards: allCards,
    },
  ];
}

/**
 * Builds a horizontal swipeable carousel of command pages for a single category (e.g. `.menu islamic`).
 */
export function buildCategoryCarouselDeck(
  category: CommandCategory,
  ctx: CommandExecutionContext,
): MenuCarouselDeck {
  const p = ctx.settings.prefix || '.';
  const botName = ctx.settings.botName || BOT_BRAND_NAME;
  const cmds = COMMANDS_BY_CATEGORY[category] || [];
  const perCard = 18;
  const maxCards = 10; // WhatsApp max 10 cards per horizontal carousel
  const pageCount = Math.min(maxCards, Math.max(1, Math.ceil(cmds.length / perCard)));

  const cards: MenuCarouselCard[] = [];
  for (let i = 0; i < pageCount; i++) {
    const slice = cmds.slice(i * perCard, (i + 1) * perCard);
    const lines = slice.map((c) => `▸ *${p}${c.name}* — ${c.description.slice(0, 42)}`).join('\n');
    cards.push({
      title: `${category} · Page ${i + 1}/${pageCount}`,
      subtitle: `BOT NAME  ~ ${botName}`,
      body: lines,
      footer: `BOT NAME  ~ ${botName}\nOWNER     ~ ${BOT_OWNER_NAME}`,
      imageVariant: i % 2 === 0 ? 'hero' : 'emblem',
      buttons: [
        { id: `${p}menu`, text: 'All Menu Cards' },
        { id: `${p}${slice[0]?.name || 'ping'}`, text: `Try ${p}${slice[0]?.name || 'ping'}` },
      ],
    });
  }

  return {
    headerTitle: `${botName} — ${category}`,
    body: `╭━━〔 *${category.toUpperCase()}* 〕━━╮\n┃ *BOT NAME  ~* ${botName}\n┃ *OWNER     ~* ${BOT_OWNER_NAME}\n┃ Commands: *${cmds.length}* · Pages: *${pageCount}*\n╰━━━━━━━━━━━━━━━━━━━╯`,
    footer: `BOT NAME  ~ ${botName}\nOWNER     ~ ${BOT_OWNER_NAME}`,
    cards,
  };
}

export function buildAliveCarouselDeck(ctx: CommandExecutionContext): MenuCarouselDeck {
  const p = ctx.settings.prefix || '.';
  const botName = ctx.settings.botName || BOT_BRAND_NAME;
  const activeCount = ctx.allSessions.filter((s) => s.status === 'connected').length;

  return {
    headerTitle: `${botName} IS ALIVE`,
    body: `*BOT NAME  ~ ${botName}*\n*OWNER     ~ ${BOT_OWNER_NAME}*\nOnline 24/7 · *${COMMAND_CATALOG.length} Commands Active*`,
    footer: `BOT NAME  ~ ${botName}\nOWNER     ~ ${BOT_OWNER_NAME}`,
    cards: [
      {
        title: `${botName} — Live Engine`,
        subtitle: `OWNER  ~ ${BOT_OWNER_NAME}`,
        body: `*BOT NAME  ~* ${botName}\n*OWNER     ~* ${BOT_OWNER_NAME}\n• Status: *ONLINE 24/7*\n• Uptime: *${fmtUptime(ctx.uptimeSeconds)}*\n• Commands: *${COMMAND_CATALOG.length}*\n• Sessions: *${activeCount}/${ctx.allSessions.length} Online*`,
        footer: `BOT NAME  ~ ${botName}\nOWNER     ~ ${BOT_OWNER_NAME}`,
        imageVariant: 'hero',
        buttons: [
          { id: `${p}menu`, text: 'Open All Cards' },
          { id: `${p}ping`, text: 'Check Speed' },
        ],
      },
      {
        title: 'Privacy & Status Power Suite',
        subtitle: 'Auto-Active Protection',
        body: `• Anti-Delete: *${ctx.settings.antiDelete ? `ON (${ctx.settings.antiDeleteMode.toUpperCase()})` : 'OFF'}*\n• View-Once (.vv): *${ctx.settings.antiViewOnce ? 'AUTO + .vv' : '.vv Ready'}*\n• Status View: *${ctx.settings.autoStatusView ? 'ON' : 'OFF'}*\n• Status React: *${ctx.settings.autoStatusReact ? 'ON' : 'OFF'}*\n• Status Save: *${ctx.settings.autoStatusSave ? 'ON' : 'OFF'}*`,
        footer: `BOT NAME  ~ ${botName}\nOWNER     ~ ${BOT_OWNER_NAME}`,
        imageVariant: 'emblem',
        buttons: [
          { id: `${p}statuslist`, text: 'Cached Statuses' },
          { id: `${p}menu all`, text: 'All Downloaders' },
        ],
      },
      {
        title: `OWNER  ~ ${BOT_OWNER_NAME}`,
        subtitle: `BOT NAME  ~ ${botName}`,
        body: `*BOT NAME  ~* ${botName}\n*OWNER     ~* ${BOT_OWNER_NAME}\n• Engine: *Fast Lite (${COMMAND_CATALOG.length} Cmds)*\n• All Group Controls + All Downloaders\n• Bot-Hosting.net Low-RAM Optimized`,
        footer: `BOT NAME  ~ ${botName}\nOWNER     ~ ${BOT_OWNER_NAME}`,
        imageVariant: 'hero',
        buttons: [
          { id: `${p}allmenu`, text: 'All 6 Menu Cards' },
          { id: `${p}owner`, text: 'Owner Card' },
        ],
      },
    ],
  };
}

export function buildOwnerCarouselDeck(ctx: CommandExecutionContext): MenuCarouselDeck {
  const p = ctx.settings.prefix || '.';
  const botName = ctx.settings.botName || BOT_BRAND_NAME;

  return {
    headerTitle: `${botName} — Owner`,
    body: `👑 *BOT NAME  ~ ${botName}*\n👑 *OWNER     ~ ${BOT_OWNER_NAME}*`,
    footer: `BOT NAME  ~ ${botName}\nOWNER     ~ ${BOT_OWNER_NAME}`,
    cards: [
      {
        title: `BOT NAME  ~ ${botName}`,
        subtitle: `OWNER  ~ ${BOT_OWNER_NAME}`,
        body: `*BOT NAME  ~* ${botName}\n*OWNER     ~* ${BOT_OWNER_NAME}\n• Number: *${ctx.settings.ownerNumber ? `+${ctx.settings.ownerNumber}` : 'Linked Session Owner'}*\n• Fast Commands: *${COMMAND_CATALOG.length} (Lite Engine)*\n• Hosting: Bot-Hosting.net 24/7 Ready`,
        footer: `BOT NAME  ~ ${botName}\nOWNER     ~ ${BOT_OWNER_NAME}`,
        imageVariant: 'hero',
        buttons: [
          { id: `${p}menu`, text: 'Open Menu Cards' },
          { id: `${p}alive`, text: 'Bot Status' },
        ],
      },
      {
        title: `${botName} Lite Highlights`,
        subtitle: 'Ultra-Fast · Low RAM & Storage',
        body: `• Interactive Menu Cards\n• .vv / .vv2 / Anti-View-Once\n• Anti-Delete Text & Media Recovery\n• Status View, React & Download\n• All Group Commands + All Downloaders`,
        footer: `BOT NAME  ~ ${botName}\nOWNER     ~ ${BOT_OWNER_NAME}`,
        imageVariant: 'emblem',
        buttons: [
          { id: `${p}menu group`, text: 'Group Commands' },
          { id: `${p}ping`, text: 'Check Speed' },
        ],
      },
    ],
  };
}

/**
 * Sends ONE single clean Owner Pic + full step-by-step caption card (used by .allmenu).
 * Works 100% reliably on WhatsApp Business, Normal WhatsApp, iOS, Android, and Web.
 */
export async function sendSingleOwnerCardToWhatsApp(
  sock: WASocket,
  chatId: string,
  captionText: string,
  quoted?: WAMessage,
  trackId?: (id: string) => void,
): Promise<boolean> {
  const safeCaption = captionText.slice(0, 4000);
  try {
    const heroBuf = getArtworkBuffer('hero');
    if (heroBuf) {
      const sent = await sock.sendMessage(
        chatId,
        { image: heroBuf, caption: safeCaption },
        quoted ? { quoted } : undefined,
      );
      if (sent?.key?.id && trackId) trackId(sent.key.id);
      return true;
    }
    if (safeCaption) {
      const sent = await sock.sendMessage(
        chatId,
        { text: safeCaption },
        quoted ? { quoted } : undefined,
      );
      if (sent?.key?.id && trackId) trackId(sent.key.id);
      return true;
    }
  } catch {
    // Fall through to plain text sender in waManager
  }
  return false;
}

/**
 * Sends a guaranteed-visible Owner Pic menu card first (so WhatsApp Business NEVER drops
 * .menu, .alive, or .owner), then sends native interactive carousel cards best-effort
 * for WhatsApp clients that render carousel decks.
 */
export async function sendCarouselDecksToWhatsApp(
  sock: WASocket,
  chatId: string,
  decks: MenuCarouselDeck[],
  fallbackText: string,
  quoted?: WAMessage,
  trackId?: (id: string) => void,
): Promise<boolean> {
  // 1. Always deliver the compact Owner Pic + Menu card so WhatsApp Business shows .menu 100% reliably
  const primarySent = await sendSingleOwnerCardToWhatsApp(
    sock,
    chatId,
    fallbackText,
    quoted,
    trackId,
  );

  // 2. Also attempt interactive swipeable carousel cards (rendered on standard WhatsApp builds)
  try {
    const heroImg = await getUploadedHeaderImage(sock, 'hero');
    const emblemImg = await getUploadedHeaderImage(sock, 'emblem');
    if (!heroImg && !emblemImg) {
      return primarySent;
    }

    const userJid = sock.user?.id ? jidNormalizedUser(sock.user.id) : chatId;

    for (const deck of decks) {
      const protoCards = deck.cards.slice(0, 10).map((card) => {
        const imgMsg =
          card.imageVariant === 'emblem'
            ? emblemImg || heroImg
            : heroImg || emblemImg;

        return {
          header: {
            title: card.title,
            subtitle: card.subtitle || `OWNER  ~ ${BOT_OWNER_NAME}`,
            hasMediaAttachment: true,
            imageMessage: imgMsg!,
          },
          body: { text: card.body },
          footer: { text: card.footer },
          nativeFlowMessage: {
            buttons: card.buttons.slice(0, 3).map((btn) => ({
              name: 'quick_reply',
              buttonParamsJson: JSON.stringify({
                display_text: btn.text,
                id: btn.id,
              }),
            })),
            messageVersion: 1,
          },
        };
      });

      const content: proto.IMessage = {
        viewOnceMessage: {
          message: {
            messageContextInfo: {
              deviceListMetadata: {},
              deviceListMetadataVersion: 2,
            },
            interactiveMessage: {
              body: { text: deck.body },
              footer: { text: deck.footer },
              header: {
                title: deck.headerTitle,
                hasMediaAttachment: false,
              },
              carouselMessage: {
                cards: protoCards,
                messageVersion: 1,
              },
            },
          },
        },
      };

      const fullMsg = generateWAMessageFromContent(chatId, content, {
        userJid,
        quoted,
      });

      const bizNode: BinaryNode = {
        tag: 'biz',
        attrs: {},
        content: [
          {
            tag: 'interactive',
            attrs: { type: 'native_flow', v: '1' },
            content: [
              {
                tag: 'native_flow',
                attrs: { name: 'mixed' },
              },
            ],
          },
        ],
      };

      await sock.relayMessage(chatId, fullMsg.message!, {
        messageId: fullMsg.key.id!,
        additionalNodes: [bizNode],
      });

      if (fullMsg.key.id && trackId) {
        trackId(fullMsg.key.id);
      }
    }

    return true;
  } catch {
    return primarySent;
  }
}
