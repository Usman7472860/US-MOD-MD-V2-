import React, { useEffect, useState } from 'react';
import {
  Check,
  CloudUpload,
  Copy,
  KeyRound,
  Power,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { BotMode, BotSessionInfo, SessionSettings } from '../shared/types.ts';

interface SessionsManagerProps {
  sessions: BotSessionInfo[];
  onGoToPair: () => void;
  onReconnect: (id: string) => Promise<void>;
  onDisconnect: (id: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onSaveSettings: (id: string, label: string, settings: SessionSettings) => Promise<void>;
  onSyncSnapshot?: (session: BotSessionInfo) => Promise<void>;
}

const TOGGLE_FIELDS: Array<{ key: keyof SessionSettings; label: string; hint: string }> = [
  {
    key: 'autoStatusView',
    label: 'Auto Status View',
    hint: 'Automatically view incoming WhatsApp Status updates (.statusview on|off)',
  },
  {
    key: 'autoStatusReact',
    label: 'Auto Status React',
    hint: 'Automatically react to viewed statuses using your custom emoji pool (.statusreact on|off)',
  },
  {
    key: 'autoStatusSave',
    label: 'Auto Status Save to DM',
    hint: 'Forward incoming Status photos & videos to your Saved Messages (.statussave on|off)',
  },
  {
    key: 'antiDelete',
    label: 'Anti-Delete Recovery',
    hint: 'Recover deleted text & media messages automatically (.antidelete chat | dm)',
  },
  {
    key: 'antiViewOnce',
    label: 'Anti View-Once (.vv Auto)',
    hint: 'Auto-reveal incoming View-Once photos/videos/audio to your DM (plus .vv / .vv2)',
  },
  {
    key: 'autoReconnect',
    label: '24/7 Auto-Reconnect',
    hint: 'Automatically recover Multi-Device sockets after restarts or network drops',
  },
  {
    key: 'autoRead',
    label: 'Auto-Read Messages',
    hint: 'Mark incoming command chats as read automatically',
  },
  {
    key: 'autoTyping',
    label: 'Auto-Typing Presence',
    hint: 'Display typing presence while executing bot commands & downloaders',
  },
  {
    key: 'antiLink',
    label: 'Group Anti-Link Shield',
    hint: 'Automatically delete unauthorized WhatsApp group invite links',
  },
  {
    key: 'welcomeEnabled',
    label: 'Group Welcome Greeting',
    hint: 'Send automatic welcome messages to newly joined group members',
  },
];

const EMOJI_PRESETS = [
  { label: 'Emerald Core', emojis: ['💚', '🔥', '⚡', '👑', '✨', '🚀'] },
  { label: 'Warm Hearts', emojis: ['❤️', '😍', '🥰', '🔥', '🌹', '💫'] },
  { label: 'Vibes Only', emojis: ['😎', '🙌', '💯', '🎉', '⚡', '🤩'] },
  { label: 'Islamic', emojis: ['🤲', '🌙', '✨', '💚', '🕌', '🤍'] },
];

export function SessionsManager({
  sessions,
  onGoToPair,
  onReconnect,
  onDisconnect,
  onDelete,
  onSaveSettings,
  onSyncSnapshot,
}: SessionsManagerProps) {
  const [selectedId, setSelectedId] = useState<string | null>(sessions[0]?.id ?? null);
  const selected = sessions.find((s) => s.id === selectedId) ?? sessions[0] ?? null;

  const [draftLabel, setDraftLabel] = useState('');
  const [draftSettings, setDraftSettings] = useState<SessionSettings | null>(null);
  const [emojiInput, setEmojiInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [syncingCloud, setSyncingCloud] = useState(false);
  const [syncedCloudNotice, setSyncedCloudNotice] = useState(false);
  const [exportedToken, setExportedToken] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);

  useEffect(() => {
    if (selected) {
      setSelectedId(selected.id);
      setDraftLabel(selected.label);
      const nextSettings: SessionSettings = {
        ...selected.settings,
        statusReactEmojis:
          Array.isArray(selected.settings.statusReactEmojis) &&
          selected.settings.statusReactEmojis.length > 0
            ? [...selected.settings.statusReactEmojis]
            : ['💚', '🔥', '⚡', '👑', '❤️', '😍'],
      };
      setDraftSettings(nextSettings);
      setEmojiInput(nextSettings.statusReactEmojis.join(' '));
      setExportedToken(null);
      setExportError(null);
    } else {
      setDraftSettings(null);
      setEmojiInput('');
    }
  }, [selected?.id]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!selected || !draftSettings) return;
    setSaving(true);
    try {
      const parsedEmojis = emojiInput
        .trim()
        .split(/\s+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && s.length <= 8)
        .slice(0, 12);
      const finalSettings: SessionSettings = {
        ...draftSettings,
        statusReactEmojis: parsedEmojis.length > 0 ? parsedEmojis : ['💚', '🔥', '⚡', '👑'],
      };
      await onSaveSettings(selected.id, draftLabel, finalSettings);
      setDraftSettings(finalSettings);
      setEmojiInput(finalSettings.statusReactEmojis.join(' '));
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2000);
    } finally {
      setSaving(false);
    }
  }

  async function handleSyncCloud() {
    if (!selected || !onSyncSnapshot || syncingCloud) return;
    setSyncingCloud(true);
    try {
      await onSyncSnapshot(selected);
      setSyncedCloudNotice(true);
      setTimeout(() => setSyncedCloudNotice(false), 2400);
    } finally {
      setSyncingCloud(false);
    }
  }

  async function handleExportSession() {
    if (!selected) return;
    setExportError(null);
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(selected.id)}/export`);
      const data = (await res.json()) as { sessionIdToken?: string; error?: string };
      if (!res.ok || !data.sessionIdToken) {
        throw new Error(data.error || 'Could not export USMOD~ Session ID.');
      }
      setExportedToken(data.sessionIdToken);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Export failed.');
    }
  }

  async function handleCopyToken() {
    if (!exportedToken) return;
    await navigator.clipboard.writeText(exportedToken).catch(() => {});
    setCopiedToken(true);
    setTimeout(() => setCopiedToken(false), 2000);
  }

  if (sessions.length === 0) {
    return (
      <div className="bg-[#0E151B] border border-[#1D2B36] rounded-xl p-12 text-center space-y-4">
        <h1 className="font-display text-xl font-bold text-[#F1F5F9]">
          No Multi-Session Bots Linked Yet
        </h1>
        <p className="text-sm text-[#8FA3B3] max-w-md mx-auto">
          Connect up to 25 WhatsApp numbers with an 8-digit Pair Code or QR scan. Each number gets independent Status Suite, Anti-Delete, View-Once, and Downloader settings.
        </p>
        <button
          type="button"
          onClick={onGoToPair}
          className="px-5 py-2.5 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#04120C] text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer"
        >
          Pair First WhatsApp Number
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#F1F5F9]">
            Multi-Session Bot Fleet
          </h1>
          <p className="text-sm text-[#8FA3B3] mt-0.5">
            Control Status View/React/Save, Anti-Delete, .vv Anti-View-Once, prefixes, and USMOD~ Session IDs per WhatsApp number.
          </p>
        </div>
        <button
          type="button"
          onClick={onGoToPair}
          className="px-4 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#04120C] text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-auto"
        >
          Add Another Number
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Session Selector Column */}
        <div className="lg:col-span-4 bg-[#0E151B] border border-[#1D2B36] rounded-xl divide-y divide-[#1D2B36]/80 overflow-hidden">
          {sessions.map((s) => {
            const active = selected?.id === s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setSelectedId(s.id)}
                className={`w-full text-left p-4 transition-colors cursor-pointer ${
                  active ? 'bg-[#10B981]/10' : 'hover:bg-[#131D25]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-sm text-[#F1F5F9] truncate">
                    {s.label}
                  </span>
                  <span
                    className={`text-xs font-medium shrink-0 ${
                      s.status === 'connected'
                        ? 'text-[#34D399]'
                        : s.status === 'error' || s.status === 'logged_out'
                          ? 'text-[#F87171]'
                          : 'text-[#FBBF24]'
                    }`}
                  >
                    {s.status.replace(/_/g, ' ')}
                  </span>
                </div>
                <div className="mt-1 flex items-center gap-2 text-xs text-[#8FA3B3] font-mono tabular-nums">
                  <span>{s.phoneNumber ? `+${s.phoneNumber}` : s.id}</span>
                  <span aria-hidden="true">·</span>
                  <span>{s.commandsExecuted} cmds</span>
                </div>
              </button>
            );
          })}
        </div>

        {/* Selected Session Inspector */}
        {selected && draftSettings && (
          <div className="lg:col-span-8 bg-[#0E151B] border border-[#1D2B36] rounded-xl p-6 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-[#1D2B36]">
              <div>
                <h2 className="font-display text-lg font-semibold text-[#F1F5F9]">
                  {selected.label}
                </h2>
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#8FA3B3] mt-1 tabular-nums">
                  <span className="font-mono text-[#CBD5E1]">
                    {selected.phoneNumber ? `+${selected.phoneNumber}` : selected.id}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{selected.messagesHandled.toLocaleString()} messages</span>
                  <span aria-hidden="true">·</span>
                  <span>{selected.commandsExecuted.toLocaleString()} commands</span>
                  <span aria-hidden="true">·</span>
                  <span>{selected.reconnectAttempts} reconnects</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {onSyncSnapshot && (
                  <button
                    type="button"
                    disabled={syncingCloud}
                    onClick={handleSyncCloud}
                    className="px-3 py-2 rounded-lg border border-[#1D2B36] hover:bg-[#131D25] text-xs font-medium text-[#34D399] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60"
                  >
                    {syncedCloudNotice ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <CloudUpload className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {syncedCloudNotice
                        ? 'Synced to Vault'
                        : syncingCloud
                          ? 'Syncing...'
                          : 'Sync Snapshot'}
                    </span>
                  </button>
                )}
                {selected.status === 'connected' ? (
                  <button
                    type="button"
                    onClick={() => onDisconnect(selected.id)}
                    className="px-3 py-2 rounded-lg border border-[#1D2B36] hover:bg-[#131D25] text-xs font-medium text-[#CBD5E1] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Power className="w-3.5 h-3.5" />
                    <span>Pause</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onReconnect(selected.id)}
                    className="px-3 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#04120C] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Reconnect</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onDelete(selected.id)}
                  className="px-3 py-2 rounded-lg border border-[#F87171]/30 hover:bg-[#F87171]/10 text-xs font-medium text-[#F87171] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>
              </div>
            </div>

            {selected.pairingCode && (
              <div className="p-4 rounded-lg bg-[#070B0E] border border-[#10B981]/35 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="text-xs text-[#8FA3B3]">Active 8-Digit Pair Code</p>
                  <p className="font-mono text-2xl font-bold tracking-[0.2em] text-[#34D399] tabular-nums">
                    {selected.pairingCode}
                  </p>
                </div>
                <span className="text-xs text-[#FBBF24] font-medium">
                  Waiting for phone confirmation
                </span>
              </div>
            )}

            <form onSubmit={handleSave} className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[#CBD5E1]">
                    Session Label
                  </label>
                  <input
                    type="text"
                    value={draftLabel}
                    onChange={(e) => setDraftLabel(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-[#070B0E] border border-[#1D2B36] text-sm text-[#F1F5F9] focus:outline-none focus:border-[#10B981]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[#CBD5E1]">
                    Bot Display Name
                  </label>
                  <input
                    type="text"
                    value={draftSettings.botName}
                    onChange={(e) =>
                      setDraftSettings({ ...draftSettings, botName: e.target.value })
                    }
                    className="w-full h-10 px-3 rounded-lg bg-[#070B0E] border border-[#1D2B36] text-sm text-[#F1F5F9] focus:outline-none focus:border-[#10B981]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[#CBD5E1]">
                    Command Prefix
                  </label>
                  <input
                    type="text"
                    maxLength={2}
                    value={draftSettings.prefix}
                    onChange={(e) =>
                      setDraftSettings({ ...draftSettings, prefix: e.target.value })
                    }
                    className="w-full h-10 px-3 rounded-lg bg-[#070B0E] border border-[#1D2B36] font-mono text-sm text-[#34D399] focus:outline-none focus:border-[#10B981]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[#CBD5E1]">
                    Access Mode
                  </label>
                  <select
                    value={draftSettings.mode}
                    onChange={(e) =>
                      setDraftSettings({ ...draftSettings, mode: e.target.value as BotMode })
                    }
                    className="w-full h-10 px-3 rounded-lg bg-[#070B0E] border border-[#1D2B36] text-sm text-[#F1F5F9] focus:outline-none focus:border-[#10B981]"
                  >
                    <option value="public">Public (All chats & groups)</option>
                    <option value="private">Private (Owner only)</option>
                    <option value="groups_only">Groups Only</option>
                  </select>
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <label className="block text-xs font-medium text-[#CBD5E1]">
                    Anti-Delete Recovery Destination
                  </label>
                  <select
                    value={draftSettings.antiDeleteMode || 'chat'}
                    onChange={(e) =>
                      setDraftSettings({
                        ...draftSettings,
                        antiDeleteMode: e.target.value === 'dm' ? 'dm' : 'chat',
                      })
                    }
                    className="w-full h-10 px-3 rounded-lg bg-[#070B0E] border border-[#1D2B36] text-sm text-[#F1F5F9] focus:outline-none focus:border-[#10B981]"
                  >
                    <option value="chat">
                      Same Chat (Recover right where message was deleted)
                    </option>
                    <option value="dm">
                      Owner DM (Forward recovered messages privately to Saved Messages)
                    </option>
                  </select>
                </div>

                {/* Status React Emoji Pool Editor */}
                <div className="space-y-2 sm:col-span-2 pt-2 border-t border-[#1D2B36]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="status-emoji-pool"
                      className="text-xs font-medium text-[#CBD5E1] inline-flex items-center gap-1.5"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-[#34D399]" />
                      <span>Status Auto-React Emoji Pool (space-separated)</span>
                    </label>
                    <span className="text-xs text-[#8FA3B3]">
                      Or run <span className="font-mono text-[#34D399]">.setstatusemoji</span> in WhatsApp
                    </span>
                  </div>
                  <input
                    id="status-emoji-pool"
                    type="text"
                    value={emojiInput}
                    onChange={(e) => setEmojiInput(e.target.value)}
                    placeholder="💚 🔥 ⚡ 👑 ❤️ 😍"
                    className="w-full h-10 px-3 rounded-lg bg-[#070B0E] border border-[#1D2B36] text-base text-[#F1F5F9] focus:outline-none focus:border-[#10B981]"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-[#64748B]">Presets:</span>
                    {EMOJI_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => setEmojiInput(preset.emojis.join(' '))}
                        className="px-2.5 py-1 rounded-md bg-[#070B0E] border border-[#1D2B36] hover:border-[#10B981]/50 text-xs text-[#CBD5E1] transition-colors whitespace-nowrap cursor-pointer"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="divide-y divide-[#1D2B36]/80 border-t border-[#1D2B36]">
                {TOGGLE_FIELDS.map((item) => {
                  const checked = Boolean(draftSettings[item.key]);
                  return (
                    <div key={item.key} className="py-3 flex items-center justify-between gap-4">
                      <div>
                        <p className="text-sm font-medium text-[#F1F5F9]">{item.label}</p>
                        <p className="text-xs text-[#8FA3B3]">{item.hint}</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={checked}
                        onClick={() =>
                          setDraftSettings({
                            ...draftSettings,
                            [item.key]: !checked,
                          })
                        }
                        className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors cursor-pointer ${
                          checked ? 'bg-[#10B981]' : 'bg-[#1D2B36]'
                        }`}
                      >
                        <span
                          className={`inline-block h-5 w-5 transform rounded-full bg-white transition-transform mt-0.5 ${
                            checked ? 'translate-x-5.5' : 'translate-x-0.5'
                          }`}
                        />
                      </button>
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
                <button
                  type="button"
                  onClick={handleExportSession}
                  className="px-3.5 py-2 rounded-lg border border-[#1D2B36] hover:bg-[#131D25] text-xs font-medium text-[#CBD5E1] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5 text-[#34D399]" />
                  <span>Export USMOD~ Session ID</span>
                </button>

                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-60 text-[#04120C] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  {savedNotice ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {savedNotice ? 'Settings Saved' : saving ? 'Saving...' : 'Save Changes'}
                  </span>
                </button>
              </div>
            </form>

            {exportError && <p className="text-xs text-[#FBBF24]">{exportError}</p>}

            {exportedToken && (
              <div className="pt-4 border-t border-[#1D2B36] space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-medium text-[#CBD5E1]">
                    Portable USMOD~ Session ID (keep strictly private)
                  </p>
                  <button
                    type="button"
                    onClick={handleCopyToken}
                    className="text-xs font-medium text-[#34D399] inline-flex items-center gap-1 hover:underline cursor-pointer"
                  >
                    {copiedToken ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedToken ? 'Copied' : 'Copy Session ID'}</span>
                  </button>
                </div>
                <div className="p-3 rounded-lg bg-[#070B0E] border border-[#1D2B36] font-mono text-xs text-[#8FA3B3] break-all max-h-24 overflow-y-auto">
                  {exportedToken}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
