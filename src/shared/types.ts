export type SessionConnectionStatus =
  | 'initializing'
  | 'awaiting_qr'
  | 'awaiting_pair_code'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected'
  | 'logged_out'
  | 'error';

export type PairingMethod = 'pair_code' | 'qr';

export type CompanionDeviceProfile = 'android' | 'web';

export type BotMode = 'public' | 'private' | 'groups_only';

export type LogCategory = 'antidelete' | 'viewonce' | 'status' | 'download' | 'command';

export type DownloadPlatform =
  | 'tiktok'
  | 'youtube'
  | 'instagram'
  | 'facebook'
  | 'pinterest'
  | 'twitter'
  | 'other';

export interface SessionSettings {
  botName: string;
  prefix: string;
  mode: BotMode;
  ownerNumber: string;
  deviceProfile?: CompanionDeviceProfile;
  autoRead: boolean;
  autoTyping: boolean;
  autoStatusView: boolean;
  autoStatusReact: boolean;
  statusReactEmojis: string[];
  autoStatusSave: boolean;
  antiLink: boolean;
  antiDelete: boolean;
  antiDeleteMode: 'chat' | 'dm';
  antiViewOnce: boolean;
  welcomeEnabled: boolean;
  autoReconnect: boolean;
  disabledCommands?: string[];
  safarDuaGroups?: string[];
}

export interface BotSessionInfo {
  id: string;
  label: string;
  phoneNumber: string;
  connectedJid: string | null;
  connectedName: string | null;
  method: PairingMethod;
  status: SessionConnectionStatus;
  pairingCode: string | null;
  qrDataUrl: string | null;
  qrUpdatedAt: number | null;
  createdAt: number;
  connectedAt: number | null;
  lastActivityAt: number | null;
  reconnectAttempts: number;
  messagesHandled: number;
  commandsExecuted: number;
  lastError: string | null;
  settings: SessionSettings;
}

export interface CapturedStatusMeta {
  id: string;
  sessionId: string;
  sessionLabel: string;
  senderName: string;
  senderPhone: string;
  kind: 'image' | 'video' | 'text';
  caption: string;
  reactedEmoji: string | null;
  savedToDm: boolean;
  timestamp: number;
}

export interface DownloadMediaOption {
  label: string;
  quality: string;
  mediaType: 'video' | 'audio' | 'image';
  url: string;
  sizeLabel?: string;
}

export interface DownloadFetchResult {
  platform: DownloadPlatform;
  title: string;
  author: string;
  duration?: string;
  thumbnail?: string;
  sourceUrl: string;
  mediaType: 'video' | 'audio' | 'image';
  downloads: DownloadMediaOption[];
  note?: string;
}

export const BOT_BRAND_NAME = 'US MOD MD V2';
export const BOT_OWNER_NAME = 'M USMAN CHACHAR';
export function formatBotIdentity(botName = BOT_BRAND_NAME): string {
  return `BOT NAME  ~ ${botName}\nOWNER     ~ ${BOT_OWNER_NAME}`;
}

export interface MenuCarouselButton {
  id: string;
  text: string;
}

export interface MenuCarouselCard {
  title: string;
  subtitle?: string;
  body: string;
  footer: string;
  imageVariant: 'hero' | 'emblem';
  buttons: MenuCarouselButton[];
}

export interface MenuCarouselDeck {
  headerTitle: string;
  body: string;
  footer: string;
  cards: MenuCarouselCard[];
}

export type CommandCategory =
  | 'Core & Owner'
  | 'All Downloaders'
  | 'Privacy & Status'
  | 'Group Management'
  | 'Daily Utilities'
  | 'Islamic & Messaging';

export interface CommandDefinition {
  name: string;
  aliases?: string[];
  category: CommandCategory;
  description: string;
  usage: string;
  example: string;
  groupOnly?: boolean;
  ownerOnly?: boolean;
}

export interface ActivityLogEntry {
  id: string;
  timestamp: number;
  category: LogCategory;
  sessionId: string;
  sessionLabel: string;
  sender: string;
  command: string;
  args: string;
  status: 'ok' | 'error' | 'blocked';
  preview: string;
  source: 'whatsapp' | 'tester' | 'web';
}

export interface KeepAliveStatus {
  startedAt: number;
  uptimeSeconds: number;
  selfPingEnabled: boolean;
  selfPingIntervalSec: number;
  lastPingAt: number | null;
  lastPingOk: boolean | null;
  totalPings: number;
  healthUrl: string;
  externalPingUrl: string;
  activeSessions: number;
  totalSessions: number;
  totalCommandsRun: number;
  memoryMb: number;
}
