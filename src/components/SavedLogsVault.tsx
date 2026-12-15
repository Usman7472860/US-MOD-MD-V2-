import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Cloud,
  Download,
  Eye,
  RefreshCw,
  Search,
  Shield,
  Trash2,
} from 'lucide-react';
import {
  deleteCloudDownload,
  deleteCloudLog,
  fetchCloudDownloads,
  fetchCloudLogs,
  saveBotLogToVault,
  type CloudBotLogRecord,
  type CloudDownloadRecord,
} from '../firebase.ts';
import type { ActivityLogEntry, CapturedStatusMeta, LogCategory } from '../shared/types.ts';

interface SavedLogsVaultProps {
  adminUid: string;
  liveLogs: ActivityLogEntry[];
  recentStatuses: CapturedStatusMeta[];
}

type VaultSubTab = 'logs' | 'statuses' | 'downloads';

const CATEGORY_TABS: Array<{ id: 'all' | LogCategory; label: string }> = [
  { id: 'all', label: 'All Events' },
  { id: 'antidelete', label: 'Anti-Delete' },
  { id: 'viewonce', label: 'View-Once (.vv)' },
  { id: 'status', label: 'Status Suite' },
  { id: 'download', label: 'Downloads' },
  { id: 'command', label: 'Commands' },
];

export function SavedLogsVault({
  adminUid,
  liveLogs,
  recentStatuses,
}: SavedLogsVaultProps) {
  const [subTab, setSubTab] = useState<VaultSubTab>('logs');
  const [category, setCategory] = useState<'all' | LogCategory>('all');
  const [search, setSearch] = useState('');
  const [cloudLogs, setCloudLogs] = useState<CloudBotLogRecord[]>([]);
  const [cloudDownloads, setCloudDownloads] = useState<CloudDownloadRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shieldFailed, setShieldFailed] = useState(false);

  const loadVaultData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [logsData, downloadsData] = await Promise.all([
        fetchCloudLogs(category, 80),
        fetchCloudDownloads(50),
      ]);
      setCloudLogs(logsData);
      setCloudDownloads(downloadsData);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load cloud vault.');
    } finally {
      setLoading(false);
    }
  }, [category]);

  useEffect(() => {
    loadVaultData();
  }, [loadVaultData]);

  async function handleSyncLiveToCloud() {
    if (syncing || liveLogs.length === 0) return;
    setSyncing(true);
    setError(null);
    try {
      const existingIds = new Set(cloudLogs.map((c) => c.id));
      const toSync = liveLogs
        .filter((l) => !existingIds.has(`log_${l.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`))
        .slice(0, 15);
      for (const entry of toSync) {
        await saveBotLogToVault(adminUid, entry);
      }
      await loadVaultData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cloud sync failed.');
    } finally {
      setSyncing(false);
    }
  }

  async function handleDeleteLog(id: string) {
    await deleteCloudLog(id);
    setCloudLogs((prev) => prev.filter((item) => item.id !== id));
  }

  async function handleDeleteDownload(id: string) {
    await deleteCloudDownload(id);
    setCloudDownloads((prev) => prev.filter((item) => item.id !== id));
  }

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return cloudLogs;
    return cloudLogs.filter(
      (item) =>
        item.command.toLowerCase().includes(q) ||
        item.sender.toLowerCase().includes(q) ||
        item.preview.toLowerCase().includes(q) ||
        item.sessionLabel.toLowerCase().includes(q),
    );
  }, [cloudLogs, search]);

  return (
    <div className="space-y-6">
      {/* Vault Header with Obsidian Emerald Emblem */}
      <section className="bg-[#0E151B] border border-[#1D2B36] rounded-xl p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-5">
        <div className="flex items-center gap-4">
          <div className="w-14 h-14 rounded-xl overflow-hidden border border-[#1D2B36] bg-[#070B0E] shrink-0 flex items-center justify-center">
            {!shieldFailed ? (
              <img
                src="/assets/us-mod-md-v2-badge.png"
                alt="US MOD MD V2 Owner Badge Emblem"
                referrerPolicy="no-referrer"
                onError={() => setShieldFailed(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <Shield className="w-6 h-6 text-emerald-400" />
            )}
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-50">
              Admin Cloud Vault & Saved Logs
            </h1>
            <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
              Persistent Firestore archive for Anti-Delete recoveries, .vv unlocks, Status View/React/Save activity, and Media Downloads.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={syncing || liveLogs.length === 0}
            onClick={handleSyncLiveToCloud}
            className="h-9 px-3.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#04140D] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Cloud className="w-3.5 h-3.5" />
            <span>{syncing ? 'Syncing...' : 'Sync Live Events'}</span>
          </button>
          <button
            type="button"
            onClick={loadVaultData}
            className="h-9 px-3 rounded-lg border border-[#1D2B36] text-slate-300 hover:bg-[#131D25] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </section>

      {/* Vault Section Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div
          role="tablist"
          aria-label="Vault views"
          className="inline-flex items-center gap-1 p-1 bg-[#0E151B] border border-[#1D2B36] rounded-lg"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'logs'}
            onClick={() => setSubTab('logs')}
            className={`px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              subTab === 'logs' ? 'bg-[#131D25] text-emerald-400 border border-[#1D2B36]' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Saved Logs ({cloudLogs.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'statuses'}
            onClick={() => setSubTab('statuses')}
            className={`px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              subTab === 'statuses' ? 'bg-[#131D25] text-emerald-400 border border-[#1D2B36]' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Captured Statuses ({recentStatuses.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'downloads'}
            onClick={() => setSubTab('downloads')}
            className={`px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              subTab === 'downloads' ? 'bg-[#131D25] text-emerald-400 border border-[#1D2B36]' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Saved Downloads ({cloudDownloads.length})
          </button>
        </div>

        {subTab === 'logs' && (
          <div className="relative w-full sm:w-72">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter logs by sender, command, text..."
              className="w-full h-9 pl-9 pr-3 rounded-lg bg-[#0E151B] border border-[#1D2B36] text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
            />
          </div>
        )}
      </div>

      {error && (
        <p role="alert" className="text-xs text-red-400 bg-red-950/40 border border-red-900/60 rounded-lg px-4 py-3">
          {error}
        </p>
      )}

      {/* TAB 1: SAVED CLOUD LOGS */}
      {subTab === 'logs' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {CATEGORY_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setCategory(t.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  category === t.id
                    ? 'bg-emerald-500 text-[#04140D] font-semibold'
                    : 'bg-[#0E151B] border border-[#1D2B36] text-slate-400 hover:text-slate-200'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <section className="bg-[#0E151B] border border-[#1D2B36] rounded-xl overflow-hidden">
            {loading ? (
              <div className="p-6 space-y-3 animate-pulse">
                {[1, 2, 3, 4].map((n) => (
                  <div key={n} className="h-9 bg-[#131D25] rounded-md" />
                ))}
              </div>
            ) : filteredLogs.length === 0 ? (
              <div className="p-10 text-center space-y-3">
                <p className="text-sm font-medium text-slate-200">No cloud logs archived yet</p>
                <p className="text-xs text-slate-400 max-w-md mx-auto">
                  Live Anti-Delete recoveries, .vv unlocks, Status actions, and downloads automatically sync here while you are signed in as Admin, or click “Sync Live Events” above.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#1D2B36] text-xs text-slate-400">
                      <th className="py-3 px-5 font-medium">Saved At</th>
                      <th className="py-3 px-4 font-medium">Type</th>
                      <th className="py-3 px-4 font-medium">Sender / Session</th>
                      <th className="py-3 px-4 font-medium">Command</th>
                      <th className="py-3 px-4 font-medium">Preview</th>
                      <th className="py-3 px-5 font-medium text-right">Remove</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1D2B36]/70 text-xs">
                    {filteredLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-[#131D25]">
                        <td className="py-2.5 px-5 font-mono text-slate-400 whitespace-nowrap tabular-nums">
                          {new Date(log.createdAtMs).toLocaleString([], {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </td>
                        <td className="py-2.5 px-4 whitespace-nowrap font-medium text-emerald-400 uppercase">
                          {log.category}
                        </td>
                        <td className="py-2.5 px-4 whitespace-nowrap text-slate-200">
                          {log.sender} <span className="text-slate-500">· {log.sessionLabel}</span>
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-200 whitespace-nowrap">
                          {log.command}
                        </td>
                        <td className="py-2.5 px-4 text-slate-400 max-w-md truncate">
                          {log.preview}
                        </td>
                        <td className="py-2.5 px-5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            aria-label="Delete saved log"
                            onClick={() => handleDeleteLog(log.id)}
                            className="text-slate-500 hover:text-red-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: CAPTURED WHATSAPP STATUSES */}
      {subTab === 'statuses' && (
        <section className="bg-[#0E151B] border border-[#1D2B36] rounded-xl overflow-hidden">
          {recentStatuses.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <Eye className="w-6 h-6 mx-auto text-emerald-400" />
              <p className="text-sm font-medium text-slate-200">No WhatsApp Statuses Captured Yet</p>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Once a linked US MOD MD V2 session receives contact statuses, Auto Status View, Auto Status React, and Status Download cache entries will appear here in real time.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#1D2B36] text-xs text-slate-400">
                    <th className="py-3 px-5 font-medium">Time</th>
                    <th className="py-3 px-4 font-medium">Contact</th>
                    <th className="py-3 px-4 font-medium">Media</th>
                    <th className="py-3 px-4 font-medium">Auto Actions</th>
                    <th className="py-3 px-5 font-medium">Caption / Text</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1D2B36]/70 text-xs">
                  {recentStatuses.map((st) => (
                    <tr key={st.id} className="hover:bg-[#131D25]">
                      <td className="py-2.5 px-5 font-mono text-slate-400 whitespace-nowrap tabular-nums">
                        {new Date(st.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap text-slate-100">
                        {st.senderName}{' '}
                        <span className="font-mono text-slate-500">+{st.senderPhone}</span>
                      </td>
                      <td className="py-2.5 px-4 font-mono uppercase text-emerald-400 whitespace-nowrap">
                        {st.kind}
                      </td>
                      <td className="py-2.5 px-4 text-slate-300 whitespace-nowrap">
                        {[
                          'Viewed',
                          st.reactedEmoji ? `Reacted ${st.reactedEmoji}` : null,
                          st.savedToDm ? 'Saved to DM' : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </td>
                      <td className="py-2.5 px-5 text-slate-400 max-w-md truncate">
                        {st.caption || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* TAB 3: SAVED DOWNLOADS */}
      {subTab === 'downloads' && (
        <section className="bg-[#0E151B] border border-[#1D2B36] rounded-xl overflow-hidden">
          {loading ? (
            <div className="p-6 space-y-3 animate-pulse">
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-9 bg-[#131D25] rounded-md" />
              ))}
            </div>
          ) : cloudDownloads.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <Download className="w-6 h-6 mx-auto text-emerald-400" />
              <p className="text-sm font-medium text-slate-200">No Saved Download History</p>
              <p className="text-xs text-slate-400">
                Media fetched through the All-in-One Downloader Studio while signed in as Admin is archived automatically here.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#1D2B36] text-xs text-slate-400">
                    <th className="py-3 px-5 font-medium">Date</th>
                    <th className="py-3 px-4 font-medium">Platform</th>
                    <th className="py-3 px-4 font-medium">Title & Creator</th>
                    <th className="py-3 px-4 font-medium">Type</th>
                    <th className="py-3 px-5 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1D2B36]/70 text-xs">
                  {cloudDownloads.map((item) => (
                    <tr key={item.id} className="hover:bg-[#131D25]">
                      <td className="py-2.5 px-5 font-mono text-slate-400 whitespace-nowrap tabular-nums">
                        {new Date(item.createdAtMs).toLocaleDateString()}
                      </td>
                      <td className="py-2.5 px-4 uppercase font-semibold text-emerald-400 whitespace-nowrap">
                        {item.platform}
                      </td>
                      <td className="py-2.5 px-4 max-w-md">
                        <div className="text-slate-100 font-medium truncate">{item.title}</div>
                        <div className="text-slate-500 truncate">{item.author}</div>
                      </td>
                      <td className="py-2.5 px-4 font-mono uppercase text-slate-300 whitespace-nowrap">
                        {item.mediaType}
                      </td>
                      <td className="py-2.5 px-5 text-right whitespace-nowrap space-x-3">
                        <a
                          href={item.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-emerald-400 hover:underline"
                        >
                          Source
                        </a>
                        <button
                          type="button"
                          onClick={() => handleDeleteDownload(item.id)}
                          className="text-slate-500 hover:text-red-400 cursor-pointer"
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
