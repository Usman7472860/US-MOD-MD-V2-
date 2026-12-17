import React, { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Activity,
  Cloud,
  Download,
  DownloadCloud,
  Layers,
  Lock,
  LogIn,
  LogOut,
  Menu,
  Plus,
  QrCode,
  ShieldCheck,
  Terminal,
  X,
} from 'lucide-react';
import { COMMAND_CATALOG } from './shared/commandCatalog.ts';
import type {
  ActivityLogEntry,
  BotSessionInfo,
  CapturedStatusMeta,
  DownloadFetchResult,
  KeepAliveStatus,
  SessionSettings,
} from './shared/types.ts';
import {
  auth,
  isFirebaseConfigured,
  saveBotLogToVault,
  saveDownloadToVault,
  signInWithGoogle,
  signOutUser,
  syncSessionSnapshotToVault,
  syncUserProfile,
  verifyIsAdmin,
} from './firebase.ts';
import { PairingPortal } from './components/PairingPortal.tsx';
import { DownloaderStudio } from './components/DownloaderStudio.tsx';
import { CommandsExplorer } from './components/CommandsExplorer.tsx';
import { SessionsManager } from './components/SessionsManager.tsx';
import { SavedLogsVault } from './components/SavedLogsVault.tsx';
import { KeepAlivePanel } from './components/KeepAlivePanel.tsx';

type NavTab = 'pair' | 'downloader' | 'commands' | 'sessions' | 'vault' | 'uptime';

interface NavItem {
  id: NavTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  adminOnly: boolean;
}

const PUBLIC_NAV_ITEMS: NavItem[] = [
  { id: 'pair', label: 'Pair Device', icon: QrCode, adminOnly: false },
  { id: 'downloader', label: 'All Downloader', icon: DownloadCloud, adminOnly: false },
  { id: 'commands', label: `${COMMAND_CATALOG.length} Commands`, icon: Terminal, adminOnly: false },
];

const ADMIN_NAV_ITEMS: NavItem[] = [
  { id: 'sessions', label: 'Multi-Sessions', icon: Layers, adminOnly: true },
  { id: 'vault', label: 'Saved Vault', icon: Cloud, adminOnly: true },
  { id: 'uptime', label: '24/7 Uptime', icon: Activity, adminOnly: true },
];

const ALL_NAV_ITEMS: NavItem[] = [...PUBLIC_NAV_ITEMS, ...ADMIN_NAV_ITEMS];

const AUTO_ARCHIVE_CATEGORIES = new Set(['antidelete', 'viewonce', 'status', 'download']);

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('pair');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Firebase Auth + Admin role state
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Live Baileys engine state
  const [sessions, setSessions] = useState<BotSessionInfo[]>([]);
  const [disabledCommands, setDisabledCommands] = useState<string[]>([]);
  const [logs, setLogs] = useState<ActivityLogEntry[]>([]);
  const [statuses, setStatuses] = useState<CapturedStatusMeta[]>([]);
  const [keepAlive, setKeepAlive] = useState<KeepAliveStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [downloadingZip, setDownloadingZip] = useState(false);

  // Keep refs for SSE auto-archive without re-subscribing EventSource
  const isAdminRef = useRef(false);
  const adminUidRef = useRef<string | null>(null);
  const archivedIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    isAdminRef.current = isAdmin;
    adminUidRef.current = isAdmin && authUser ? authUser.uid : null;
  }, [isAdmin, authUser]);

  // Ensure dark class and dynamic canonical SEO URL are set on document root
  useEffect(() => {
    document.documentElement.classList.add('dark');
    const canonicalUrl = `${window.location.origin}${window.location.pathname}`;
    let link = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!link) {
      link = document.createElement('link');
      link.rel = 'canonical';
      document.head.appendChild(link);
    }
    link.href = canonicalUrl;

    let ogUrl = document.querySelector<HTMLMetaElement>('meta[property="og:url"]');
    if (!ogUrl) {
      ogUrl = document.createElement('meta');
      ogUrl.setAttribute('property', 'og:url');
      document.head.appendChild(ogUrl);
    }
    ogUrl.content = canonicalUrl;
  }, []);

  // Subscribe to Firebase Auth state (or unlock local self-hosted console when standalone)
  useEffect(() => {
    if (!auth || !isFirebaseConfigured) {
      setIsAdmin(true);
      setAuthReady(true);
      return;
    }
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setAuthUser(user);
      if (user) {
        try {
          await syncUserProfile(user);
        } catch {
          // Logged via handleFirestoreError
        }
        const adminOk = await verifyIsAdmin(user);
        setIsAdmin(adminOk);
      } else {
        setIsAdmin(false);
      }
      setAuthReady(true);
    });
    return () => unsubscribe();
  }, []);

  const upsertSession = useCallback((updated: BotSessionInfo) => {
    setSessions((prev) => {
      const idx = prev.findIndex((s) => s.id === updated.id);
      if (idx === -1) return [updated, ...prev];
      const next = [...prev];
      next[idx] = updated;
      return next;
    });
  }, []);

  const fetchSnapshot = useCallback(async () => {
    try {
      const [sessRes, cmdRes, logRes, statusRes] = await Promise.all([
        fetch('/api/sessions'),
        fetch('/api/commands'),
        fetch('/api/logs'),
        fetch('/api/statuses'),
      ]);
      if (sessRes.ok) {
        const d = (await sessRes.json()) as {
          sessions: BotSessionInfo[];
          keepAlive: KeepAliveStatus;
        };
        setSessions(d.sessions);
        setKeepAlive(d.keepAlive);
      }
      if (cmdRes.ok) {
        const d = (await cmdRes.json()) as { disabledCommands: string[] };
        setDisabledCommands(d.disabledCommands);
      }
      if (logRes.ok) {
        const d = (await logRes.json()) as { logs: ActivityLogEntry[] };
        setLogs(d.logs);
      }
      if (statusRes.ok) {
        const d = (await statusRes.json()) as { statuses: CapturedStatusMeta[] };
        setStatuses(d.statuses);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSnapshot();

    const es = new EventSource('/api/events');
    es.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data) as { type: string; data: unknown };
        if (payload.type === 'init') {
          const initData = payload.data as {
            sessions: BotSessionInfo[];
            disabledCommands: string[];
            logs: ActivityLogEntry[];
            statuses?: CapturedStatusMeta[];
            keepAlive: KeepAliveStatus;
          };
          setSessions(initData.sessions);
          setDisabledCommands(initData.disabledCommands);
          setLogs(initData.logs);
          if (Array.isArray(initData.statuses)) {
            setStatuses(initData.statuses);
          }
          setKeepAlive(initData.keepAlive);
          setLoading(false);
        } else if (payload.type === 'session') {
          upsertSession(payload.data as BotSessionInfo);
        } else if (payload.type === 'session_deleted') {
          const { id } = payload.data as { id: string };
          setSessions((prev) => prev.filter((s) => s.id !== id));
        } else if (payload.type === 'commands') {
          const d = payload.data as { disabledCommands: string[] };
          setDisabledCommands(d.disabledCommands);
        } else if (payload.type === 'log') {
          const entry = payload.data as ActivityLogEntry;
          setLogs((prev) => [entry, ...prev].slice(0, 200));

          // Auto-archive high-value bot events to Firestore when Admin is authenticated
          const uid = adminUidRef.current;
          if (
            isAdminRef.current &&
            uid &&
            AUTO_ARCHIVE_CATEGORIES.has(entry.category || 'command') &&
            !archivedIdsRef.current.has(entry.id)
          ) {
            archivedIdsRef.current.add(entry.id);
            if (archivedIdsRef.current.size > 400) {
              archivedIdsRef.current.clear();
            }
            saveBotLogToVault(uid, entry).catch(() => {});
          }
        } else if (payload.type === 'status_captured') {
          const item = payload.data as CapturedStatusMeta;
          setStatuses((prev) => {
            const filtered = prev.filter((s) => s.id !== item.id);
            return [item, ...filtered].slice(0, 60);
          });
        } else if (payload.type === 'keepalive') {
          setKeepAlive(payload.data as KeepAliveStatus);
        }
      } catch {
        // Ignore malformed SSE event
      }
    };

    const pollTimer = setInterval(() => {
      fetch('/api/keepalive')
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { keepAlive?: KeepAliveStatus } | null) => {
          if (d?.keepAlive) setKeepAlive(d.keepAlive);
        })
        .catch(() => {});
    }, 30_000);

    return () => {
      es.close();
      clearInterval(pollTimer);
    };
  }, [fetchSnapshot, upsertSession]);

  async function handleGoogleSignIn() {
    setAuthError(null);
    setAuthBusy(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Google Sign-In was cancelled or blocked.',
      );
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleSignOut() {
    setAuthBusy(true);
    try {
      await signOutUser();
      setIsAdmin(false);
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleReconnect(id: string) {
    const res = await fetch(`/api/sessions/${encodeURIComponent(id)}/reconnect`, {
      method: 'POST',
    });
    if (res.ok) {
      const data = (await res.json()) as { session: BotSessionInfo };
      upsertSession(data.session);
    }
  }

  async function handleDisconnect(id: string) {
    const res = await fetch(`/api/sessions/${encodeURIComponent(id)}/disconnect`, {
      method: 'POST',
    });
    if (res.ok) {
      const data = (await res.json()) as { session: BotSessionInfo };
      upsertSession(data.session);
    }
  }

  async function handleDelete(id: string) {
    const res = await fetch(`/api/sessions/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      setSessions((prev) => prev.filter((s) => s.id !== id));
    }
  }

  async function handleSaveSettings(id: string, label: string, settings: SessionSettings) {
    const res = await fetch(`/api/sessions/${encodeURIComponent(id)}/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label, settings }),
    });
    if (res.ok) {
      const data = (await res.json()) as { session: BotSessionInfo };
      upsertSession(data.session);
    }
  }

  async function handleToggleSessionCommands(
    sessionId: string | null,
    names: string[],
    disabled: boolean,
  ) {
    if (sessionId) {
      const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/commands/toggle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ names, disabled }),
      });
      if (res.ok) {
        const data = (await res.json()) as { session: BotSessionInfo };
        upsertSession(data.session);
      }
      return;
    }

    const res = await fetch('/api/commands/toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ names, disabled }),
    });
    if (res.ok) {
      const data = (await res.json()) as { disabledCommands: string[] };
      setDisabledCommands(data.disabledCommands);
    }
  }

  async function handleDownloadZip() {
    if (downloadingZip) return;
    setDownloadingZip(true);
    try {
      const res = await fetch('/api/download-zip');
      if (!res.ok) throw new Error('ZIP download failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'us-mod-md-v2.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } finally {
      setDownloadingZip(false);
    }
  }

  const handleDownloadResolved = useCallback(
    (result: DownloadFetchResult) => {
      if (isAdmin && authUser) {
        saveDownloadToVault(authUser.uid, result, authUser.email || 'Admin Studio').catch(() => {});
      }
    },
    [isAdmin, authUser],
  );

  const handleSyncSessionSnapshot = useCallback(
    async (session: BotSessionInfo) => {
      if (!isAdmin || !authUser) return;
      await syncSessionSnapshotToVault(authUser.uid, session);
    },
    [isAdmin, authUser],
  );

  const onlineSessions = sessions.filter((s) => s.status === 'connected').length;
  const activeNavItem = ALL_NAV_ITEMS.find((n) => n.id === activeTab) ?? PUBLIC_NAV_ITEMS[0];
  const requiresAdminGate =
    isFirebaseConfigured && activeNavItem.adminOnly && (!authUser || !isAdmin);

  function renderNavButton(item: NavItem, onSelect?: () => void) {
    const Icon = item.icon;
    const active = activeTab === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => {
          setActiveTab(item.id);
          onSelect?.();
        }}
        className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
          active
            ? 'bg-[#10B981] text-[#04120C] font-semibold'
            : 'text-[#8FA3B3] hover:bg-[#131D25] hover:text-[#F1F5F9]'
        }`}
      >
        <span className="flex items-center gap-3">
          <Icon className="w-4 h-4 shrink-0" />
          <span>{item.label}</span>
        </span>
        {item.id === 'sessions' && (
          <span
            className={`font-mono text-xs tabular-nums ${
              active ? 'text-[#04120C]' : 'text-[#64748B]'
            }`}
          >
            {sessions.length}
          </span>
        )}
        {item.adminOnly && !isAdmin && item.id !== 'sessions' && (
          <Lock className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-[#04120C]' : 'text-[#64748B]'}`} />
        )}
      </button>
    );
  }

  return (
    <div className="min-h-screen flex bg-[#070B0E] obsidian-grid-bg text-[#F1F5F9]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-[#0C1217] border-r border-[#1D2B36]">
        <div className="h-16 px-5 flex items-center gap-3 border-b border-[#1D2B36]">
          <img
            src="/assets/us-mod-md-v2-owner-pic.jpg"
            alt="M Usman Chachar"
            className="w-8 h-8 rounded-full object-cover object-[center_20%] border border-[#10B981]/60 shrink-0"
          />
          <span className="font-display text-base font-extrabold tracking-tight text-[#F1F5F9] whitespace-nowrap shrink-0">
            US MOD <span className="text-[#34D399]">MD V2</span>
          </span>
        </div>

        <nav className="flex-1 p-4 space-y-5 overflow-y-auto" aria-label="Main navigation">
          <div className="space-y-1">
            <p className="px-3.5 pb-1 text-[11px] font-medium text-[#64748B] tracking-wide uppercase">
              Public Portal
            </p>
            {PUBLIC_NAV_ITEMS.map((item) => renderNavButton(item))}
          </div>

          <div className="space-y-1">
            <p className="px-3.5 pb-1 text-[11px] font-medium text-[#64748B] tracking-wide uppercase">
              Admin Console
            </p>
            {ADMIN_NAV_ITEMS.map((item) => renderNavButton(item))}
          </div>
        </nav>

        <div className="p-4 border-t border-[#1D2B36] space-y-3 text-xs text-[#8FA3B3]">
          <div className="space-y-1">
            <div className="flex items-center justify-between tabular-nums">
              <span>Connected Bots</span>
              <span className="font-mono font-semibold text-[#34D399]">
                {onlineSessions} / {sessions.length}
              </span>
            </div>
            <div className="flex items-center justify-between tabular-nums">
              <span>Active Commands</span>
              <span className="font-mono font-semibold text-[#F1F5F9]">
                {COMMAND_CATALOG.length - disabledCommands.length}
              </span>
            </div>
          </div>

          <button
            type="button"
            disabled={downloadingZip}
            onClick={handleDownloadZip}
            className="w-full h-9 px-3 rounded-lg border border-[#1D2B36] text-[#CBD5E1] hover:bg-[#131D25] disabled:opacity-60 text-xs font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#34D399]" />
            <span>{downloadingZip ? 'Preparing ZIP...' : 'Download Bot ZIP'}</span>
          </button>
        </div>
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-64 max-w-[82vw] bg-[#0C1217] border-r border-[#1D2B36] flex flex-col">
            <div className="h-16 px-5 flex items-center justify-between border-b border-[#1D2B36]">
              <div className="flex items-center gap-2.5 min-w-0">
                <img
                  src="/assets/us-mod-md-v2-owner-pic.jpg"
                  alt="M Usman Chachar"
                  className="w-8 h-8 rounded-full object-cover object-[center_20%] border border-[#10B981]/60 shrink-0"
                />
                <span className="font-display text-base font-extrabold tracking-tight text-[#F1F5F9] truncate">
                  US MOD <span className="text-[#34D399]">MD V2</span>
                </span>
              </div>
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 text-[#8FA3B3] hover:text-[#F1F5F9] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-4 space-y-5 overflow-y-auto">
              <div className="space-y-1">
                <p className="px-3.5 pb-1 text-[11px] font-medium text-[#64748B] tracking-wide uppercase">
                  Public Portal
                </p>
                {PUBLIC_NAV_ITEMS.map((item) =>
                  renderNavButton(item, () => setMobileMenuOpen(false)),
                )}
              </div>
              <div className="space-y-1">
                <p className="px-3.5 pb-1 text-[11px] font-medium text-[#64748B] tracking-wide uppercase">
                  Admin Console
                </p>
                {ADMIN_NAV_ITEMS.map((item) =>
                  renderNavButton(item, () => setMobileMenuOpen(false)),
                )}
              </div>
            </nav>
            <div className="p-4 border-t border-[#1D2B36]">
              <button
                type="button"
                disabled={downloadingZip}
                onClick={handleDownloadZip}
                className="w-full h-10 px-3 rounded-lg border border-[#1D2B36] text-[#CBD5E1] hover:bg-[#131D25] disabled:opacity-60 text-xs font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#34D399]" />
                <span>{downloadingZip ? 'Preparing ZIP...' : 'Download Bot ZIP'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* 3-Zone Top Header Bar */}
        <header className="h-16 sticky top-0 z-30 bg-[#0C1217]/90 backdrop-blur-md border-b border-[#1D2B36] px-4 sm:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 text-[#8FA3B3] hover:text-[#F1F5F9] cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="font-display font-bold text-[#F1F5F9] lg:hidden whitespace-nowrap">
                US MOD MD V2
              </span>
              <span className="text-[#475569] lg:hidden">/</span>
              <span className="text-[#8FA3B3] hidden lg:inline whitespace-nowrap">
                {activeNavItem.adminOnly ? 'Admin Console' : 'Portal'}
              </span>
              <span className="text-[#475569] hidden lg:inline">/</span>
              <span className="font-medium text-[#F1F5F9] truncate">{activeNavItem.label}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={downloadingZip}
              onClick={handleDownloadZip}
              className="hidden sm:inline-flex h-9 px-3 rounded-lg border border-[#1D2B36] text-[#CBD5E1] hover:bg-[#131D25] disabled:opacity-60 text-xs font-semibold items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#34D399]" />
              <span>{downloadingZip ? 'Preparing...' : 'Download ZIP'}</span>
            </button>

            {isFirebaseConfigured ? (
              authReady && authUser ? (
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={handleSignOut}
                  title={authUser.email || 'Signed in'}
                  className="h-9 px-3 rounded-lg border border-[#1D2B36] text-[#CBD5E1] hover:bg-[#131D25] text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <ShieldCheck className={`w-3.5 h-3.5 ${isAdmin ? 'text-[#34D399]' : 'text-[#8FA3B3]'}`} />
                  <span className="hidden md:inline max-w-[120px] truncate">
                    {isAdmin ? 'Admin' : authUser.displayName || 'Account'}
                  </span>
                  <LogOut className="w-3.5 h-3.5 text-[#8FA3B3]" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={handleGoogleSignIn}
                  className="h-9 px-3 rounded-lg border border-[#1D2B36] text-[#CBD5E1] hover:bg-[#131D25] text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <LogIn className="w-3.5 h-3.5 text-[#34D399]" />
                  <span>Admin Sign In</span>
                </button>
              )
            ) : null}

            <button
              type="button"
              onClick={() => setActiveTab('pair')}
              className="h-9 px-3.5 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#04120C] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Pair</span>
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8 max-w-7xl w-full mx-auto">
          {loading ? (
            <div className="space-y-6 animate-pulse">
              <div className="h-44 bg-[#0E151B] border border-[#1D2B36] rounded-2xl" />
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="h-80 bg-[#0E151B] border border-[#1D2B36] rounded-xl" />
                <div className="h-80 bg-[#0E151B] border border-[#1D2B36] rounded-xl" />
              </div>
            </div>
          ) : requiresAdminGate ? (
            <section className="max-w-lg mx-auto my-8 bg-[#0E151B] border border-[#1D2B36] rounded-2xl p-8 text-center space-y-5">
              <div className="w-12 h-12 rounded-xl bg-[#10B981]/15 border border-[#10B981]/30 flex items-center justify-center mx-auto">
                <Lock className="w-5 h-5 text-[#34D399]" />
              </div>
              <div className="space-y-2">
                <h1 className="font-display text-xl font-bold text-[#F1F5F9]">
                  Admin Access Required
                </h1>
                <p className="text-sm text-[#8FA3B3] leading-relaxed">
                  {authUser
                    ? `Signed in as ${authUser.email}, which does not have Admin permissions for the US MOD MD V2 Cloud Vault and fleet controls.`
                    : 'Sign in with your verified Admin Google account to manage Multi-Sessions, Firestore Saved Vault logs, and 24/7 Uptime settings.'}
                </p>
              </div>
              {authError && <p className="text-xs text-[#F87171]">{authError}</p>}
              <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                {authUser ? (
                  <button
                    type="button"
                    onClick={handleSignOut}
                    className="h-10 px-4 rounded-lg border border-[#1D2B36] hover:bg-[#131D25] text-xs font-semibold text-[#CBD5E1] cursor-pointer"
                  >
                    Switch Account
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={authBusy}
                    onClick={handleGoogleSignIn}
                    className="h-10 px-5 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-60 text-[#04120C] text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
                  >
                    <LogIn className="w-4 h-4" />
                    <span>{authBusy ? 'Signing In...' : 'Sign in with Google'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActiveTab('pair')}
                  className="h-10 px-4 rounded-lg border border-[#1D2B36] hover:bg-[#131D25] text-xs font-medium text-[#8FA3B3] hover:text-[#F1F5F9] cursor-pointer"
                >
                  Back to Public Pairing Portal
                </button>
              </div>
            </section>
          ) : activeTab === 'pair' ? (
            <PairingPortal
              sessions={sessions}
              isAdmin={isAdmin}
              onSessionCreated={upsertSession}
              onReconnect={handleReconnect}
              onDelete={handleDelete}
              onOpenSessions={() => setActiveTab('sessions')}
              onOpenDownloader={() => setActiveTab('downloader')}
            />
          ) : activeTab === 'downloader' ? (
            <DownloaderStudio onDownloadResolved={handleDownloadResolved} />
          ) : activeTab === 'commands' ? (
            <CommandsExplorer
              sessions={sessions}
              disabledCommands={disabledCommands}
              onToggleSessionCommands={handleToggleSessionCommands}
            />
          ) : activeTab === 'sessions' ? (
            <SessionsManager
              sessions={sessions}
              onGoToPair={() => setActiveTab('pair')}
              onReconnect={handleReconnect}
              onDisconnect={handleDisconnect}
              onDelete={handleDelete}
              onSaveSettings={handleSaveSettings}
              onSyncSnapshot={handleSyncSessionSnapshot}
            />
          ) : activeTab === 'vault' && authUser ? (
            <SavedLogsVault
              adminUid={authUser.uid}
              liveLogs={logs}
              recentStatuses={statuses}
            />
          ) : activeTab === 'vault' ? (
            <SavedLogsVault
              adminUid="local_host"
              liveLogs={logs}
              recentStatuses={statuses}
            />
          ) : (
            <KeepAlivePanel
              keepAlive={keepAlive}
              logs={logs}
              onRefreshKeepAlive={setKeepAlive}
            />
          )}
        </main>
      </div>
    </div>
  );
}
