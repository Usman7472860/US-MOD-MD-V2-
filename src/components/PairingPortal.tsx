import React, { useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  QrCode,
  RefreshCw,
  Smartphone,
  Trash2,
  Wifi,
} from 'lucide-react';
import type { BotSessionInfo, CompanionDeviceProfile, PairingMethod } from '../shared/types.ts';
import { COMMAND_CATALOG } from '../shared/commandCatalog.ts';

interface PairingPortalProps {
  sessions: BotSessionInfo[];
  isAdmin: boolean;
  onSessionCreated: (session: BotSessionInfo) => void;
  onReconnect: (sessionId: string) => Promise<void>;
  onDelete: (sessionId: string) => Promise<void>;
  onOpenSessions: () => void;
  onOpenDownloader: () => void;
}

const COUNTRY_PRESETS = [
  { label: 'PK +92', code: '92' },
  { label: 'IN +91', code: '91' },
  { label: 'UAE +971', code: '971' },
  { label: 'KSA +966', code: '966' },
  { label: 'UK +44', code: '44' },
  { label: 'US +1', code: '1' },
];

function statusLabel(status: BotSessionInfo['status']): { text: string; tone: string } {
  switch (status) {
    case 'connected':
      return { text: 'Connected', tone: 'text-emerald-400' };
    case 'awaiting_pair_code':
      return { text: 'Code Ready', tone: 'text-amber-400' };
    case 'awaiting_qr':
      return { text: 'QR Ready', tone: 'text-amber-400' };
    case 'reconnecting':
    case 'connecting':
    case 'initializing':
      return { text: 'Connecting', tone: 'text-slate-300' };
    case 'logged_out':
    case 'error':
      return { text: 'Attention Needed', tone: 'text-red-400' };
    default:
      return { text: 'Paused', tone: 'text-slate-400' };
  }
}

export function PairingPortal({
  sessions,
  isAdmin,
  onSessionCreated,
  onReconnect,
  onDelete,
  onOpenSessions,
  onOpenDownloader,
}: PairingPortalProps) {
  const [method, setMethod] = useState<PairingMethod>('pair_code');
  const [deviceProfile, setDeviceProfile] = useState<CompanionDeviceProfile>('web');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [label, setLabel] = useState('');
  const [botName, setBotName] = useState('US MOD MD V2');
  const [prefix, setPrefix] = useState('.');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activePairId, setActivePairId] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [exportedToken, setExportedToken] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  const activeSession =
    sessions.find((s) => s.id === activePairId) ||
    sessions.find((s) => s.status === 'awaiting_pair_code' || s.status === 'awaiting_qr' || s.status === 'initializing') ||
    null;

  async function handleStartPairing(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setExportedToken(null);

    if (method === 'pair_code') {
      const digits = phoneNumber.replace(/\D/g, '');
      if (digits.length < 7 || digits.length > 15) {
        setError('Enter your full WhatsApp number with country code (e.g. 923001234567).');
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/sessions/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method,
          deviceProfile,
          phoneNumber: method === 'pair_code' ? phoneNumber.replace(/\D/g, '') : '',
          label: label.trim() || undefined,
          botName: botName.trim() || 'US MOD MD V2',
          prefix: prefix.trim() || '.',
        }),
      });
      const data = (await res.json()) as { session?: BotSessionInfo; error?: string };
      if (!res.ok || !data.session) {
        throw new Error(data.error || 'Could not start WhatsApp pairing session.');
      }
      setActivePairId(data.session.id);
      onSessionCreated(data.session);
      setPhoneNumber('');
      setLabel('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Pairing failed.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopyCode(code: string) {
    try {
      await navigator.clipboard.writeText(code.replace(/-/g, ''));
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  }

  async function handleExportQuickToken(sessionId: string) {
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/export`);
      const data = (await res.json()) as { sessionIdToken?: string; error?: string };
      if (res.ok && data.sessionIdToken) {
        setExportedToken(data.sessionIdToken);
      }
    } catch {
      // Ignored
    }
  }

  async function handleCopyToken() {
    if (!exportedToken) return;
    await navigator.clipboard.writeText(exportedToken).catch(() => {});
    setCopiedToken(true);
    setTimeout(() => setCopiedToken(false), 2000);
  }

  const connectedCount = sessions.filter((s) => s.status === 'connected').length;

  return (
    <div className="space-y-8">
      {/* Obsidian Emerald Hero Banner */}
      <section className="relative overflow-hidden rounded-xl border border-[#1D2B36] bg-[#0E151B]">
        <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
          <div className="lg:col-span-7 p-6 sm:p-8 flex flex-col justify-between gap-6">
            <div className="space-y-3">
              <div className="space-y-0.5 font-mono text-xs leading-snug">
                <div className="text-emerald-400 font-semibold">
                  BOT NAME&nbsp;&nbsp;~ US MOD MD V2
                </div>
                <div className="text-slate-300 font-medium">
                  OWNER&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;~ M USMAN CHACHAR
                </div>
              </div>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-50 text-balance leading-tight">
                Connect your WhatsApp to US MOD MD V2 in seconds
              </h1>
              <p className="text-sm text-slate-400 leading-relaxed max-w-xl">
                Link multiple WhatsApp devices simultaneously using an 8-digit Pairing Code or live QR scan. Instant access to{' '}
                <span className="font-mono text-slate-200">.vv</span> View-Once unlock, Anti-Delete recovery, Auto Status View / React / Save, and the All-in-One Media Downloader.
              </p>
            </div>

            <div className="pt-4 border-t border-[#1D2B36] flex flex-wrap items-center justify-between gap-4 text-xs">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-400 tabular-nums">
                <span className="text-emerald-400 font-semibold">{connectedCount} Online</span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span>{sessions.length} / 25 Multi-Session Slots</span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span>Bot-Hosting.net Ready</span>
              </div>
              <button
                type="button"
                onClick={onOpenDownloader}
                className="text-emerald-400 hover:text-emerald-300 font-medium hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                Open All-in-One Downloader →
              </button>
            </div>
          </div>

          <div className="lg:col-span-5 relative min-h-[240px] lg:min-h-full bg-[#070B0E] border-t lg:border-t-0 lg:border-l border-[#1D2B36]">
            {!heroImgFailed ? (
              <img
                src="/assets/us-mod-md-v2-owner-pic.jpg"
                alt="US MOD MD V2 — Owner M Usman Chachar"
                referrerPolicy="no-referrer"
                onError={() => setHeroImgFailed(true)}
                className="w-full h-full object-cover object-[center_20%] block"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#0B1418] via-[#070B0E] to-emerald-950/30 p-6">
                <span className="font-display text-lg font-bold tracking-tight text-emerald-400">
                  US MOD MD V2
                </span>
              </div>
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-[#070B0E]/95 via-[#070B0E]/20 to-transparent pointer-events-none" />
            <div className="absolute bottom-3 left-4 right-4 flex items-end justify-between gap-2 text-[11px] font-mono">
              <div className="leading-tight text-slate-200 min-w-0">
                <div className="text-emerald-400 font-semibold truncate">
                  BOT NAME&nbsp;&nbsp;~ US MOD MD V2
                </div>
                <div className="text-slate-300 truncate">
                  OWNER&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;~ M USMAN CHACHAR
                </div>
              </div>
              <a
                href="/assets/us-mod-md-v2-owner-pic.jpg"
                download="us-mod-md-v2-owner-pic.jpg"
                className="px-2.5 py-1 rounded-md bg-[#0E151B]/90 border border-[#1D2B36] hover:border-emerald-500/60 font-mono text-[11px] text-emerald-400 whitespace-nowrap shrink-0 transition-colors"
              >
                Save Owner Pic
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* Main 2-Column Balanced Pairing Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left: Pair New Device Form */}
        <section className="lg:col-span-6 bg-[#0E151B] border border-[#1D2B36] rounded-xl p-6 flex flex-col justify-between">
          <div className="space-y-6">
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                Link a WhatsApp Number
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Public multi-session portal — choose 8-Digit Pair Code for mobile setup or QR Code for camera scan.
              </p>
            </div>

            {/* Segmented Mode Control */}
            <div
              role="tablist"
              aria-label="Pairing method"
              className="grid grid-cols-2 gap-1 p-1 bg-[#070B0E] border border-[#1D2B36] rounded-lg"
            >
              <button
                type="button"
                role="tab"
                aria-selected={method === 'pair_code'}
                onClick={() => {
                  setMethod('pair_code');
                  setDeviceProfile('web');
                  setError(null);
                }}
                className={`flex items-center justify-center gap-2 py-2.5 px-3 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  method === 'pair_code'
                    ? 'bg-[#131D25] text-emerald-400 border border-[#1D2B36]'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <KeyRound className="w-4 h-4" />
                <span>8-Digit Pair Code</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={method === 'qr'}
                onClick={() => {
                  setMethod('qr');
                  setError(null);
                }}
                className={`flex items-center justify-center gap-2 py-2.5 px-3 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  method === 'qr'
                    ? 'bg-[#131D25] text-emerald-400 border border-[#1D2B36]'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <QrCode className="w-4 h-4" />
                <span>QR Code</span>
              </button>
            </div>

            {/* Companion Device Profile Selector */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-300">Device Profile</span>
                <span className="text-slate-400">
                  {deviceProfile === 'android'
                    ? 'QR Only · Full .vv (Standard WhatsApp)'
                    : 'Pair Code & QR · WhatsApp & Business'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setDeviceProfile('web');
                    setError(null);
                  }}
                  className={`py-2 px-3 rounded-lg text-xs font-medium text-left border transition-colors cursor-pointer ${
                    deviceProfile === 'web'
                      ? 'bg-emerald-500/10 border-emerald-500/45 text-emerald-300'
                      : 'bg-[#070B0E] border-[#1D2B36] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <div className="font-semibold">Chrome Web</div>
                  <div className="text-[11px] opacity-80">8-Digit Code & QR</div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDeviceProfile('android');
                    setMethod('qr');
                    setError(null);
                  }}
                  className={`py-2 px-3 rounded-lg text-xs font-medium text-left border transition-colors cursor-pointer ${
                    deviceProfile === 'android'
                      ? 'bg-emerald-500/10 border-emerald-500/45 text-emerald-300'
                      : 'bg-[#070B0E] border-[#1D2B36] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <div className="font-semibold">Android Companion</div>
                  <div className="text-[11px] opacity-80">QR Only · Full .vv</div>
                </button>
              </div>
            </div>

            <form onSubmit={handleStartPairing} className="space-y-4">
              {method === 'pair_code' && (
                <div className="space-y-2">
                  <label
                    htmlFor="wa-phone"
                    className="block text-xs font-medium text-slate-300"
                  >
                    WhatsApp Phone Number (country code, no + or spaces)
                  </label>
                  <input
                    id="wa-phone"
                    type="tel"
                    inputMode="numeric"
                    value={phoneNumber}
                    onChange={(e) => setPhoneNumber(e.target.value)}
                    placeholder="923001234567"
                    className="w-full h-11 px-3.5 rounded-lg bg-[#070B0E] border border-[#1D2B36] text-slate-100 font-mono text-sm placeholder:text-slate-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500"
                  />
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {COUNTRY_PRESETS.map((c) => (
                      <button
                        key={c.code}
                        type="button"
                        onClick={() => {
                          if (!phoneNumber.startsWith(c.code)) {
                            setPhoneNumber(c.code);
                          }
                        }}
                        className="px-2.5 py-1 text-xs font-medium rounded-md bg-[#131D25] border border-[#1D2B36] text-slate-300 hover:border-emerald-500/50 hover:text-emerald-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {c.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="wa-label"
                    className="block text-xs font-medium text-slate-300"
                  >
                    Session Label (optional)
                  </label>
                  <input
                    id="wa-label"
                    type="text"
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    placeholder="Main Device / Group Bot"
                    maxLength={36}
                    className="w-full h-10 px-3 rounded-lg bg-[#070B0E] border border-[#1D2B36] text-slate-100 text-sm placeholder:text-slate-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500"
                  />
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2 space-y-1.5">
                    <label
                      htmlFor="wa-botname"
                      className="block text-xs font-medium text-slate-300"
                    >
                      Bot Name
                    </label>
                    <input
                      id="wa-botname"
                      type="text"
                      value={botName}
                      onChange={(e) => setBotName(e.target.value)}
                      maxLength={32}
                      className="w-full h-10 px-3 rounded-lg bg-[#070B0E] border border-[#1D2B36] text-slate-100 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="wa-prefix"
                      className="block text-xs font-medium text-slate-300"
                    >
                      Prefix
                    </label>
                    <input
                      id="wa-prefix"
                      type="text"
                      value={prefix}
                      onChange={(e) => setPrefix(e.target.value.slice(0, 2))}
                      maxLength={2}
                      className="w-full h-10 px-3 rounded-lg bg-[#070B0E] border border-[#1D2B36] text-emerald-400 font-mono font-semibold text-center text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500"
                    />
                  </div>
                </div>
              </div>

              {error && (
                <p
                  role="alert"
                  className="text-xs text-red-400 bg-red-950/40 border border-red-900/60 rounded-lg px-3.5 py-2.5"
                >
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-11 px-4 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-[#04140D] text-sm font-bold transition-colors flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
              >
                {submitting ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>Connecting to WhatsApp...</span>
                  </>
                ) : method === 'pair_code' ? (
                  <>
                    <KeyRound className="w-4 h-4" />
                    <span>Generate 8-Digit Pair Code</span>
                  </>
                ) : (
                  <>
                    <QrCode className="w-4 h-4" />
                    <span>Generate Live QR Code</span>
                  </>
                )}
              </button>
            </form>
          </div>

          <div className="mt-6 pt-5 border-t border-[#1D2B36] space-y-2">
            <p className="text-xs font-semibold text-slate-200">
              {method === 'pair_code' ? 'How to link with 8-Digit Pair Code' : 'How to link with QR Code'}
            </p>
            <ol className="text-xs text-slate-400 space-y-1 list-decimal list-inside">
              <li>Open WhatsApp on your phone → Settings → Linked Devices.</li>
              <li>Tap Link a Device and unlock with fingerprint, Face ID, or PIN.</li>
              {method === 'pair_code' ? (
                <li>Tap “Link with phone number instead” and enter the 8-digit code shown on the right.</li>
              ) : (
                <li>Scan the live high-contrast QR code displayed on the right.</li>
              )}
            </ol>
          </div>
        </section>

        {/* Right: Live Pairing Output Stage */}
        <section className="lg:col-span-6 bg-[#0E151B] border border-[#1D2B36] rounded-xl p-6 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-4 pb-4 border-b border-[#1D2B36]">
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                Live Pairing Stage
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {activeSession
                  ? `${activeSession.label}${activeSession.phoneNumber ? ` · +${activeSession.phoneNumber}` : ''}`
                  : 'Real-time 8-digit Pair Code and QR image appear here'}
              </p>
            </div>
            {activeSession && (
              <span className={`text-xs font-semibold ${statusLabel(activeSession.status).tone}`}>
                {statusLabel(activeSession.status).text}
              </span>
            )}
          </div>

          <div className="flex-1 flex flex-col items-center justify-center py-8 text-center">
            {!activeSession ? (
              <div className="max-w-sm space-y-3">
                <div className="w-14 h-14 mx-auto rounded-xl bg-[#131D25] border border-[#1D2B36] flex items-center justify-center text-emerald-400">
                  <Smartphone className="w-7 h-7" />
                </div>
                <h3 className="text-sm font-semibold text-slate-100">
                  Ready to connect US MOD MD V2
                </h3>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Submit a WhatsApp number on the left to request a live 8-digit Pairing Code, or switch to QR Code. Auto Status View, Auto Status React, Anti-Delete, and .vv activate automatically on link.
                </p>
              </div>
            ) : activeSession.status === 'connected' ? (
              <div className="w-full max-w-md space-y-4">
                <div className="w-14 h-14 mx-auto rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                  <Wifi className="w-7 h-7" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-base font-semibold text-slate-50">
                    {activeSession.connectedName || activeSession.label} is Connected
                  </h3>
                  <p className="text-xs text-slate-400">
                    Linked to +{activeSession.phoneNumber}. Try{' '}
                    <span className="font-mono text-emerald-400">{activeSession.settings.prefix}menu</span>,{' '}
                    <span className="font-mono text-emerald-400">{activeSession.settings.prefix}alive</span>,{' '}
                    <span className="font-mono text-emerald-400">{activeSession.settings.prefix}ping</span>, or{' '}
                    <span className="font-mono text-emerald-400">{activeSession.settings.prefix}vv</span> in WhatsApp.
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => handleExportQuickToken(activeSession.id)}
                    className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#04140D] transition-colors whitespace-nowrap cursor-pointer"
                  >
                    Export USMOD~ Session ID
                  </button>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={onOpenSessions}
                      className="px-3.5 py-2 text-xs font-medium rounded-lg border border-[#1D2B36] text-slate-200 hover:bg-[#131D25] transition-colors whitespace-nowrap cursor-pointer"
                    >
                      Session Settings
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setActivePairId(null);
                      setExportedToken(null);
                    }}
                    className="px-3.5 py-2 text-xs font-medium rounded-lg border border-[#1D2B36] text-slate-300 hover:bg-[#131D25] transition-colors whitespace-nowrap cursor-pointer"
                  >
                    Pair Another
                  </button>
                </div>

                {exportedToken && (
                  <div className="text-left space-y-1.5 pt-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-400">Portable Session ID (keep private)</span>
                      <button
                        type="button"
                        onClick={handleCopyToken}
                        className="text-emerald-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        {copiedToken ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedToken ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                    <div className="p-2.5 rounded-lg bg-[#070B0E] border border-[#1D2B36] font-mono text-[11px] text-slate-400 break-all max-h-20 overflow-y-auto">
                      {exportedToken}
                    </div>
                  </div>
                )}
              </div>
            ) : activeSession.pairingCode ? (
              <div className="w-full max-w-md space-y-4">
                <p className="text-xs text-slate-400">
                  Enter this 8-digit code in WhatsApp / WhatsApp Business → Linked Devices → Link with phone number instead
                </p>
                <div className="py-5 px-6 rounded-xl bg-[#070B0E] border border-emerald-500/35">
                  <div className="font-mono text-3xl sm:text-4xl font-bold tracking-[0.22em] text-emerald-400 tabular-nums select-all">
                    {activeSession.pairingCode}
                  </div>
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Type the code within 60 seconds while keeping this tab open. If WhatsApp shows &ldquo;Couldn&apos;t link device&rdquo;, tap <span className="text-slate-200 font-medium">Refresh Code</span> or use the <span className="text-emerald-400 font-medium">QR Code</span> tab.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => handleCopyCode(activeSession.pairingCode!)}
                    className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#04140D] text-xs font-bold flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedCode ? 'Copied Code' : 'Copy Code'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onReconnect(activeSession.id)}
                    className="px-4 py-2 rounded-lg border border-[#1D2B36] text-slate-300 hover:bg-[#131D25] text-xs font-medium flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Refresh Code</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMethod('qr');
                      setActivePairId(null);
                    }}
                    className="px-3.5 py-2 rounded-lg border border-[#1D2B36] text-slate-300 hover:bg-[#131D25] text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <QrCode className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Use QR</span>
                  </button>
                </div>
              </div>
            ) : activeSession.qrDataUrl ? (
              <div className="space-y-4">
                <div className="p-3 bg-white rounded-xl inline-block">
                  <img
                    src={activeSession.qrDataUrl}
                    alt="US MOD MD V2 WhatsApp QR Code"
                    className="w-56 h-56 block"
                    referrerPolicy="no-referrer"
                  />
                </div>
                <p className="text-xs text-slate-400">
                  Scan with WhatsApp → Linked Devices → Link a Device. QR refreshes automatically until linked.
                </p>
                <button
                  type="button"
                  onClick={() => onReconnect(activeSession.id)}
                  className="px-3.5 py-2 rounded-lg border border-[#1D2B36] text-slate-300 hover:bg-[#131D25] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Regenerate QR</span>
                </button>
              </div>
            ) : (
              <div className="space-y-3 max-w-sm">
                {activeSession.status === 'error' ||
                activeSession.status === 'disconnected' ||
                activeSession.status === 'logged_out' ? (
                  <div className="w-12 h-12 mx-auto rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
                    <RefreshCw className="w-5 h-5" />
                  </div>
                ) : (
                  <RefreshCw className="w-7 h-7 mx-auto text-emerald-400 animate-spin" />
                )}
                <p className="text-sm font-medium text-slate-200">
                  {activeSession.status === 'error'
                    ? 'WhatsApp handshake encountered an error'
                    : activeSession.status === 'disconnected' || activeSession.status === 'logged_out'
                      ? 'Pairing session closed or expired'
                      : 'Waiting for WhatsApp server handshake...'}
                </p>
                {activeSession.lastError && (
                  <p className="text-xs text-amber-300/90 leading-relaxed">
                    {activeSession.lastError}
                  </p>
                )}
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => onReconnect(activeSession.id)}
                    className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#04140D] text-xs font-semibold cursor-pointer"
                  >
                    Generate Fresh Code
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMethod('qr');
                      setActivePairId(null);
                    }}
                    className="px-4 py-2 rounded-lg border border-[#1D2B36] text-xs font-medium text-slate-200 hover:bg-[#131D25] cursor-pointer"
                  >
                    Switch to QR Code
                  </button>
                </div>
              </div>
            )}
          </div>

          {activeSession && (
            <div className="pt-4 border-t border-[#1D2B36] flex items-center justify-between text-xs text-slate-400">
              <span className="font-mono truncate max-w-[220px]">{activeSession.id}</span>
              <button
                type="button"
                onClick={() => {
                  onDelete(activeSession.id);
                  setActivePairId(null);
                  setExportedToken(null);
                }}
                className="text-red-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Cancel & Remove</span>
              </button>
            </div>
          )}
        </section>
      </div>

      {/* Multi-Session Live Queue Table */}
      <section className="bg-[#0E151B] border border-[#1D2B36] rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#1D2B36] flex items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Active Multi-Sessions
            </h2>
            <p className="text-xs text-slate-400">
              Select any session to inspect its live QR, Pairing Code, or status.
            </p>
          </div>
          {sessions.length > 0 && isAdmin && (
            <button
              type="button"
              onClick={onOpenSessions}
              className="text-xs font-medium text-emerald-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              Configure All Sessions →
            </button>
          )}
        </div>

        {sessions.length === 0 ? (
          <div className="px-6 py-10 text-center text-sm text-slate-400">
            No WhatsApp devices linked yet. Enter your phone number or generate a QR code above to connect your first US MOD MD V2 bot.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1D2B36] text-xs text-slate-400">
                  <th className="py-3 px-6 font-medium">Session</th>
                  <th className="py-3 px-4 font-medium">Method</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium">Protection</th>
                  <th className="py-3 px-4 font-medium text-right">Commands Run</th>
                  <th className="py-3 px-6 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1D2B36]/70 text-sm">
                {sessions.map((s) => {
                  const st = statusLabel(s.status);
                  const maskedPhone = s.phoneNumber
                    ? isAdmin
                      ? `+${s.phoneNumber}`
                      : `+${s.phoneNumber.slice(0, 3)}••••${s.phoneNumber.slice(-3)}`
                    : s.id;
                  return (
                    <tr
                      key={s.id}
                      onClick={() => setActivePairId(s.id)}
                      className={`hover:bg-[#131D25] transition-colors cursor-pointer ${
                        activeSession?.id === s.id ? 'bg-[#131D25]/80' : ''
                      }`}
                    >
                      <td className="py-3 px-6">
                        <div className="font-medium text-slate-100">{s.label}</div>
                        <div className="text-xs text-slate-400 font-mono">{maskedPhone}</div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-300 whitespace-nowrap">
                        {s.method === 'pair_code' ? 'Pair Code' : 'QR Scan'}
                      </td>
                      <td className="py-3 px-4 text-xs font-medium whitespace-nowrap">
                        <span className={st.tone}>{st.text}</span>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-400 whitespace-nowrap">
                        {[
                          s.settings.antiDelete ? 'Anti-Del' : null,
                          s.settings.antiViewOnce ? '.vv' : null,
                          s.settings.autoStatusReact ? 'Status React' : s.settings.autoStatusView ? 'Status View' : null,
                        ]
                          .filter(Boolean)
                          .join(' · ') || 'Standard'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-300">
                        {s.commandsExecuted.toLocaleString()}
                      </td>
                      <td className="py-3 px-6 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setActivePairId(s.id);
                          }}
                          className="text-xs font-medium text-emerald-400 hover:underline cursor-pointer"
                        >
                          Inspect
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
