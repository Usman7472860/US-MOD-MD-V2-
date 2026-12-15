import React, { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Film,
  Image as ImageIcon,
  Music,
  RefreshCw,
  Search,
} from 'lucide-react';
import type { DownloadFetchResult } from '../shared/types.ts';

interface DownloaderStudioProps {
  onDownloadResolved?: (result: DownloadFetchResult) => void;
}

type StudioMode = 'video' | 'audio' | 'search';

const SUPPORTED_PLATFORMS = [
  { name: 'TikTok', cmd: '.tt <url>', detail: 'HD No-Watermark MP4 & MP3 audio' },
  { name: 'YouTube', cmd: '.ytmp4 / .ytmp3', detail: 'Video, Shorts, audio & .play search' },
  { name: 'Instagram', cmd: '.ig <url>', detail: 'Reels, public posts & carousel media' },
  { name: 'Facebook', cmd: '.fb <url>', detail: 'Public videos & Facebook Reels' },
  { name: 'Pinterest', cmd: '.pin <url>', detail: 'High-resolution pins & video clips' },
  { name: 'X / Twitter', cmd: '.x <url>', detail: 'Direct HD video & photo extraction' },
];

export function DownloaderStudio({ onDownloadResolved }: DownloaderStudioProps) {
  const [mode, setMode] = useState<StudioMode>('video');
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DownloadFetchResult | null>(null);
  const [recentItems, setRecentItems] = useState<DownloadFetchResult[]>([]);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [thumbFailed, setThumbFailed] = useState(false);

  async function handleFetch(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = input.trim();
    if (!cleaned) {
      setError(
        mode === 'search'
          ? 'Enter a song name or artist to search.'
          : 'Paste a public TikTok, YouTube, Instagram, Facebook, Pinterest, or X link.',
      );
      return;
    }

    setError(null);
    setLoading(true);
    setThumbFailed(false);
    try {
      const res = await fetch('/api/downloader/fetch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          input: cleaned,
          format: mode === 'audio' ? 'audio' : 'video',
          mode: mode === 'search' ? 'search' : 'url',
        }),
      });
      const data = (await res.json()) as { result?: DownloadFetchResult; error?: string };
      if (!res.ok || !data.result) {
        throw new Error(data.error || 'Could not resolve media link.');
      }
      setResult(data.result);
      setRecentItems((prev) => [data.result!, ...prev.filter((i) => i.sourceUrl !== data.result!.sourceUrl)].slice(0, 8));
      onDownloadResolved?.(data.result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Download lookup failed.');
    } finally {
      setLoading(false);
    }
  }

  function buildBotCommand(resItem: DownloadFetchResult): string {
    if (mode === 'search') return `.play ${resItem.title}`;
    if (resItem.platform === 'tiktok') return mode === 'audio' ? `.ttmp3 ${resItem.sourceUrl}` : `.tt ${resItem.sourceUrl}`;
    if (resItem.platform === 'youtube') return mode === 'audio' ? `.ytmp3 ${resItem.sourceUrl}` : `.ytmp4 ${resItem.sourceUrl}`;
    return `.dl ${resItem.sourceUrl}`;
  }

  async function handleCopyCommand(cmd: string) {
    await navigator.clipboard.writeText(cmd).catch(() => {});
    setCopiedCmd(true);
    setTimeout(() => setCopiedCmd(false), 2000);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-50">
            All-in-One Media Downloader
          </h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Extract HD video, audio MP3, and photos from major platforms directly here or inside WhatsApp with{' '}
            <span className="font-mono text-emerald-400">.dl</span>, <span className="font-mono text-emerald-400">.tt</span>,{' '}
            <span className="font-mono text-emerald-400">.ytmp4</span>, <span className="font-mono text-emerald-400">.ig</span>, and{' '}
            <span className="font-mono text-emerald-400">.play</span>.
          </p>
        </div>
        <div className="text-xs text-slate-400 whitespace-nowrap shrink-0">
          TikTok · YouTube · Instagram · Facebook · Pinterest · X
        </div>
      </div>

      {/* Fetch Bar */}
      <section className="bg-[#0E151B] border border-[#1D2B36] rounded-xl p-6 space-y-5">
        <div
          role="tablist"
          aria-label="Downloader mode"
          className="inline-grid grid-cols-3 gap-1 p-1 bg-[#070B0E] border border-[#1D2B36] rounded-lg"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'video'}
            onClick={() => {
              setMode('video');
              setError(null);
            }}
            className={`px-3.5 py-2 text-xs font-medium rounded-md inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'video' ? 'bg-[#131D25] text-emerald-400 border border-[#1D2B36]' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Film className="w-3.5 h-3.5" />
            <span>Auto / Video</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'audio'}
            onClick={() => {
              setMode('audio');
              setError(null);
            }}
            className={`px-3.5 py-2 text-xs font-medium rounded-md inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'audio' ? 'bg-[#131D25] text-emerald-400 border border-[#1D2B36]' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Music className="w-3.5 h-3.5" />
            <span>Audio MP3</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'search'}
            onClick={() => {
              setMode('search');
              setError(null);
            }}
            className={`px-3.5 py-2 text-xs font-medium rounded-md inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'search' ? 'bg-[#131D25] text-emerald-400 border border-[#1D2B36]' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Search className="w-3.5 h-3.5" />
            <span>Song Search</span>
          </button>
        </div>

        <form onSubmit={handleFetch} className="flex flex-col sm:flex-row gap-3">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              mode === 'search'
                ? 'Type song title or artist (e.g. Alan Walker Faded)...'
                : 'Paste a public TikTok, YouTube, Instagram, Facebook, Pinterest, or X URL...'
            }
            className="flex-1 h-11 px-4 rounded-lg bg-[#070B0E] border border-[#1D2B36] text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500"
          />
          <button
            type="submit"
            disabled={loading}
            className="h-11 px-5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-[#04140D] text-xs font-bold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {loading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            <span>{loading ? 'Extracting...' : mode === 'search' ? 'Find Track' : 'Extract Media'}</span>
          </button>
        </form>

        {error && (
          <p role="alert" className="text-xs text-red-400 bg-red-950/40 border border-red-900/60 rounded-lg px-3.5 py-2.5">
            {error}
          </p>
        )}

        {/* Active Extraction Result */}
        {result && (
          <div className="pt-5 border-t border-[#1D2B36] grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-4 rounded-lg overflow-hidden border border-[#1D2B36] bg-[#070B0E] aspect-video flex items-center justify-center">
              {result.thumbnail && !thumbFailed ? (
                <img
                  src={result.thumbnail}
                  alt={result.title}
                  referrerPolicy="no-referrer"
                  onError={() => setThumbFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="text-center p-4 space-y-1.5 text-slate-500">
                  {result.mediaType === 'audio' ? (
                    <Music className="w-8 h-8 mx-auto text-emerald-400" />
                  ) : result.mediaType === 'image' ? (
                    <ImageIcon className="w-8 h-8 mx-auto text-emerald-400" />
                  ) : (
                    <Film className="w-8 h-8 mx-auto text-emerald-400" />
                  )}
                  <p className="text-xs font-mono uppercase">{result.platform}</p>
                </div>
              )}
            </div>

            <div className="lg:col-span-8 space-y-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                  <span className="text-emerald-400 font-semibold uppercase">{result.platform}</span>
                  <span aria-hidden="true">·</span>
                  <span>{result.author}</span>
                  {result.duration && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{result.duration}</span>
                    </>
                  )}
                </div>
                <h2 className="text-base font-semibold text-slate-50 leading-snug">
                  {result.title}
                </h2>
              </div>

              {result.downloads.length > 0 ? (
                <div className="space-y-2">
                  {result.downloads.map((opt, idx) => (
                    <div
                      key={`${opt.url}-${idx}`}
                      className="flex flex-wrap items-center justify-between gap-3 py-2.5 px-3.5 rounded-lg bg-[#070B0E] border border-[#1D2B36]"
                    >
                      <div className="text-xs">
                        <span className="font-semibold text-slate-100">{opt.label}</span>
                        <span className="text-slate-500 ml-2 font-mono">
                          {opt.quality}
                          {opt.sizeLabel ? ` · ${opt.sizeLabel}` : ''}
                        </span>
                      </div>
                      <a
                        href={opt.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3 py-1.5 rounded-md bg-emerald-500 hover:bg-emerald-400 text-[#04140D] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download</span>
                      </a>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-3.5 rounded-lg bg-[#070B0E] border border-[#1D2B36] text-xs text-slate-400 flex flex-wrap items-center justify-between gap-3">
                  <span>{result.note || 'No direct media stream returned.'}</span>
                  <a
                    href={result.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-emerald-400 hover:underline inline-flex items-center gap-1 font-medium whitespace-nowrap"
                  >
                    <span>Open Source</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#1D2B36] text-xs">
                <span className="text-slate-400 font-mono truncate max-w-md">
                  WhatsApp Command: <span className="text-slate-200">{buildBotCommand(result)}</span>
                </span>
                <button
                  type="button"
                  onClick={() => handleCopyCommand(buildBotCommand(result))}
                  className="text-emerald-400 hover:underline inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                >
                  {copiedCmd ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedCmd ? 'Copied Command' : 'Copy WA Command'}</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Supported Platforms Directory */}
      <section className="bg-[#0E151B] border border-[#1D2B36] rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#1D2B36]">
          <h2 className="text-sm font-semibold text-slate-100">
            Supported WhatsApp & Web Downloader Modules
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Send any command below in a linked US MOD MD V2 chat to receive media directly in WhatsApp.
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 divide-y sm:divide-y-0 sm:grid-flow-row border-collapse">
          {SUPPORTED_PLATFORMS.map((plat) => (
            <div
              key={plat.name}
              className="p-5 border-b border-r border-[#1D2B36]/70 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-100">{plat.name}</span>
                <span className="font-mono text-xs text-emerald-400">{plat.cmd}</span>
              </div>
              <p className="text-xs text-slate-400">{plat.detail}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Recent Session Downloads */}
      {recentItems.length > 0 && (
        <section className="bg-[#0E151B] border border-[#1D2B36] rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-[#1D2B36] flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-100">Recent Extractions</h2>
            <span className="text-xs text-slate-400 tabular-nums">{recentItems.length} items</span>
          </div>
          <div className="divide-y divide-[#1D2B36]/70">
            {recentItems.map((item, idx) => (
              <button
                key={`${item.sourceUrl}-${idx}`}
                type="button"
                onClick={() => setResult(item)}
                className="w-full text-left px-6 py-3 hover:bg-[#131D25] flex items-center justify-between gap-4 transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-100 truncate">{item.title}</p>
                  <p className="text-xs text-slate-400 truncate">
                    {item.platform.toUpperCase()} · {item.author} · {item.downloads.length} format(s)
                  </p>
                </div>
                <span className="text-xs text-emerald-400 whitespace-nowrap shrink-0">View</span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
