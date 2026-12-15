import React, { useEffect, useState } from 'react';
import { Activity, Check, Copy, RefreshCw, Server, ShieldCheck } from 'lucide-react';
import type { ActivityLogEntry, KeepAliveStatus } from '../shared/types.ts';

interface KeepAlivePanelProps {
  keepAlive: KeepAliveStatus | null;
  logs: ActivityLogEntry[];
  onRefreshKeepAlive: (next: KeepAliveStatus) => void;
}

function formatDuration(totalSec: number): string {
  const d = Math.floor(totalSec / 86400);
  const h = Math.floor((totalSec % 86400) / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${d}d ${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
}

export function KeepAlivePanel({
  keepAlive,
  logs,
  onRefreshKeepAlive,
}: KeepAlivePanelProps) {
  const [liveUptime, setLiveUptime] = useState(keepAlive?.uptimeSeconds ?? 0);
  const [externalUrl, setExternalUrl] = useState(keepAlive?.externalPingUrl ?? '');
  const [pinging, setPinging] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copiedHealth, setCopiedHealth] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [configError, setConfigError] = useState<string | null>(null);

  const botHostingStartCmd = 'npm install && npm run build && NODE_ENV=production npx tsx server.ts';

  useEffect(() => {
    if (keepAlive) {
      setLiveUptime(keepAlive.uptimeSeconds);
      setExternalUrl(keepAlive.externalPingUrl);
    }
  }, [keepAlive?.uptimeSeconds, keepAlive?.externalPingUrl]);

  useEffect(() => {
    const timer = setInterval(() => {
      setLiveUptime((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const resolvedHealthUrl =
    keepAlive?.healthUrl && keepAlive.healthUrl.startsWith('http')
      ? keepAlive.healthUrl
      : `${window.location.origin}/api/health`;

  async function handleCopyHealth() {
    await navigator.clipboard.writeText(resolvedHealthUrl).catch(() => {});
    setCopiedHealth(true);
    setTimeout(() => setCopiedHealth(false), 2000);
  }

  async function handleCopyStartCmd() {
    await navigator.clipboard.writeText(botHostingStartCmd).catch(() => {});
    setCopiedCmd(true);
    setTimeout(() => setCopiedCmd(false), 2000);
  }

  async function handleManualPing() {
    setPinging(true);
    try {
      const res = await fetch('/api/keepalive/ping', { method: 'POST' });
      const data = (await res.json()) as { keepAlive?: KeepAliveStatus };
      if (data.keepAlive) onRefreshKeepAlive(data.keepAlive);
    } finally {
      setPinging(false);
    }
  }

  async function handleSaveConfig(selfPingEnabled: boolean, urlOverride?: string) {
    setConfigError(null);
    setSaving(true);
    try {
      const res = await fetch('/api/keepalive/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          selfPingEnabled,
          externalPingUrl: urlOverride !== undefined ? urlOverride : externalUrl,
        }),
      });
      const data = (await res.json()) as { keepAlive?: KeepAliveStatus; error?: string };
      if (!res.ok || !data.keepAlive) {
        throw new Error(data.error || 'Could not update keep-alive settings.');
      }
      onRefreshKeepAlive(data.keepAlive);
    } catch (err) {
      setConfigError(err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#F1F5F9]">
            24/7 Uptime & Bot-Hosting Engine
          </h1>
          <p className="text-sm text-[#8FA3B3] mt-0.5">
            Monitor continuous US MOD MD V2 uptime, heartbeat watchdog pings, and Bot-Hosting.net deployment readiness.
          </p>
        </div>
        <button
          type="button"
          onClick={handleManualPing}
          disabled={pinging}
          className="px-4 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-60 text-[#04120C] text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${pinging ? 'animate-spin' : ''}`} />
          <span>{pinging ? 'Pinging...' : 'Run Heartbeat Now'}</span>
        </button>
      </div>

      {/* 4-Column Metric Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#0E151B] border border-[#1D2B36] rounded-xl p-4">
          <p className="text-xs text-[#8FA3B3]">Continuous Uptime</p>
          <p className="mt-1.5 font-mono text-lg font-bold text-[#F1F5F9] tabular-nums">
            {formatDuration(liveUptime)}
          </p>
        </div>
        <div className="bg-[#0E151B] border border-[#1D2B36] rounded-xl p-4">
          <p className="text-xs text-[#8FA3B3]">Active Sessions</p>
          <p className="mt-1.5 font-mono text-lg font-bold text-[#34D399] tabular-nums">
            {keepAlive?.activeSessions ?? 0} / {keepAlive?.totalSessions ?? 0}
          </p>
        </div>
        <div className="bg-[#0E151B] border border-[#1D2B36] rounded-xl p-4">
          <p className="text-xs text-[#8FA3B3]">Heartbeat Pings</p>
          <p className="mt-1.5 font-mono text-lg font-bold text-[#F1F5F9] tabular-nums">
            {keepAlive?.totalPings ?? 0}
            {keepAlive?.lastPingOk === true && (
              <span className="ml-2 font-sans text-xs font-medium text-[#34D399]">Healthy</span>
            )}
          </p>
        </div>
        <div className="bg-[#0E151B] border border-[#1D2B36] rounded-xl p-4">
          <p className="text-xs text-[#8FA3B3]">Server Memory</p>
          <p className="mt-1.5 font-mono text-lg font-bold text-[#F1F5F9] tabular-nums">
            {keepAlive?.memoryMb ?? 0} MB
          </p>
        </div>
      </div>

      {/* Keep-Alive & Bot-Hosting.net Deployment Guide */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <section className="lg:col-span-7 bg-[#0E151B] border border-[#1D2B36] rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#34D399]" />
              <h2 className="text-sm font-semibold text-[#F1F5F9]">
                24/7 Keep-Alive & Auto-Recovery
              </h2>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(keepAlive?.selfPingEnabled)}
              onClick={() => handleSaveConfig(!keepAlive?.selfPingEnabled)}
              className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors cursor-pointer ${
                keepAlive?.selfPingEnabled ? 'bg-[#10B981]' : 'bg-[#1D2B36]'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white transition-transform mt-0.5 ${
                  keepAlive?.selfPingEnabled ? 'translate-x-5.5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>

          <p className="text-xs text-[#8FA3B3] leading-relaxed">
            Internal watchdog checks every {Math.round((keepAlive?.selfPingIntervalSec ?? 240) / 60)}{' '}
            minutes, keeps the HTTP server warm, and automatically restores any dropped WhatsApp Multi-Device session.
          </p>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#CBD5E1]">
              Public Health Probe URL (Add to UptimeRobot / Cron-job.org every 5 min)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                readOnly
                value={resolvedHealthUrl}
                className="flex-1 h-10 px-3 rounded-lg bg-[#070B0E] border border-[#1D2B36] font-mono text-xs text-[#CBD5E1]"
              />
              <button
                type="button"
                onClick={handleCopyHealth}
                className="h-10 px-3.5 rounded-lg border border-[#1D2B36] hover:bg-[#131D25] text-xs font-medium text-[#CBD5E1] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                {copiedHealth ? <Check className="w-3.5 h-3.5 text-[#34D399]" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedHealth ? 'Copied' : 'Copy URL'}</span>
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="ext-ping-url" className="block text-xs font-medium text-[#CBD5E1]">
              Optional Custom HTTPS Ping Target
            </label>
            <div className="flex gap-2">
              <input
                id="ext-ping-url"
                type="url"
                value={externalUrl}
                onChange={(e) => setExternalUrl(e.target.value)}
                placeholder="https://your-deployed-app.example.com/api/health"
                className="flex-1 h-10 px-3 rounded-lg bg-[#070B0E] border border-[#1D2B36] text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981]"
              />
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSaveConfig(Boolean(keepAlive?.selfPingEnabled), externalUrl)}
                className="h-10 px-4 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#04120C] text-xs font-semibold whitespace-nowrap cursor-pointer"
              >
                {saving ? 'Saving...' : 'Save'}
              </button>
            </div>
            {configError && <p className="text-xs text-[#F87171]">{configError}</p>}
          </div>
        </section>

        <section className="lg:col-span-5 bg-[#0E151B] border border-[#1D2B36] rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4 text-[#34D399]" />
            <h2 className="text-sm font-semibold text-[#F1F5F9]">
              Bot-Hosting.net & VPS Deployment
            </h2>
          </div>
          <ol className="space-y-3 text-xs text-[#8FA3B3] list-decimal list-inside leading-relaxed">
            <li>
              <strong className="text-[#F1F5F9]">Download Bot ZIP:</strong> Click{' '}
              <span className="font-mono text-[#34D399]">Download ZIP</span> in the top bar and upload{' '}
              <span className="font-mono text-[#CBD5E1]">us-mod-md-v2.zip</span> to your Bot-Hosting.net Files panel, then Unarchive.
            </li>
            <li>
              <strong className="text-[#F1F5F9]">Select Node.js 22+:</strong> In the Startup tab pick Node.js 22+. The server automatically detects Bot-Hosting.net&apos;s{' '}
              <span className="font-mono text-[#CBD5E1]">SERVER_PORT</span> /{' '}
              <span className="font-mono text-[#CBD5E1]">PORT</span>.
            </li>
            <li>
              <strong className="text-[#F1F5F9]">Startup Command:</strong>
              <div className="mt-2 flex items-center gap-2">
                <code className="flex-1 px-2.5 py-2 rounded-md bg-[#070B0E] border border-[#1D2B36] font-mono text-[11px] text-[#34D399] break-all">
                  {botHostingStartCmd}
                </code>
                <button
                  type="button"
                  onClick={handleCopyStartCmd}
                  className="h-8 px-2.5 rounded-md border border-[#1D2B36] hover:bg-[#131D25] text-[#CBD5E1] shrink-0 cursor-pointer"
                  aria-label="Copy startup command"
                >
                  {copiedCmd ? <Check className="w-3.5 h-3.5 text-[#34D399]" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>
            </li>
          </ol>
        </section>
      </div>

      {/* Live Execution Logs */}
      <section className="bg-[#0E151B] border border-[#1D2B36] rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#1D2B36] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#34D399]" />
            <h2 className="text-sm font-semibold text-[#F1F5F9]">
              Live Engine Event Stream
            </h2>
          </div>
          <span className="text-xs text-[#8FA3B3] tabular-nums">{logs.length} recent events</span>
        </div>

        {logs.length === 0 ? (
          <div className="px-6 py-10 text-center text-sm text-[#8FA3B3]">
            No events recorded yet. Send a command in WhatsApp or run one from the Commands tab.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1D2B36] text-xs text-[#8FA3B3]">
                  <th className="py-3 px-5 font-medium">Time</th>
                  <th className="py-3 px-4 font-medium">Category</th>
                  <th className="py-3 px-4 font-medium">Session</th>
                  <th className="py-3 px-4 font-medium">Command</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-5 font-medium">Preview</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1D2B36]/70 text-xs">
                {logs.map((entry) => (
                  <tr key={entry.id} className="hover:bg-[#131D25]">
                    <td className="py-2.5 px-5 font-mono text-[#8FA3B3] whitespace-nowrap tabular-nums">
                      {new Date(entry.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </td>
                    <td className="py-2.5 px-4 text-[#8FA3B3] capitalize whitespace-nowrap">
                      {entry.category || 'command'}
                    </td>
                    <td className="py-2.5 px-4 text-[#CBD5E1] whitespace-nowrap">
                      {entry.sessionLabel}
                    </td>
                    <td className="py-2.5 px-4 font-mono font-semibold text-[#F1F5F9] whitespace-nowrap">
                      {entry.command} {entry.args}
                    </td>
                    <td className="py-2.5 px-4 font-medium whitespace-nowrap">
                      <span
                        className={
                          entry.status === 'ok'
                            ? 'text-[#34D399]'
                            : entry.status === 'blocked'
                              ? 'text-[#FBBF24]'
                              : 'text-[#F87171]'
                        }
                      >
                        {entry.status === 'ok'
                          ? 'Success'
                          : entry.status === 'blocked'
                            ? 'Blocked'
                            : 'Error'}
                      </span>
                    </td>
                    <td className="py-2.5 px-5 text-[#8FA3B3] max-w-md truncate">
                      {entry.preview}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
