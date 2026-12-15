import type {
  DownloadFetchResult,
  DownloadMediaOption,
  DownloadPlatform,
} from '../src/shared/types.ts';

const ALLOWED_MEDIA_HOSTS = [
  'tiktok.com',
  'vm.tiktok.com',
  'vt.tiktok.com',
  'm.tiktok.com',
  'youtube.com',
  'youtu.be',
  'm.youtube.com',
  'music.youtube.com',
  'instagram.com',
  'instagr.am',
  'facebook.com',
  'm.facebook.com',
  'fb.watch',
  'fb.com',
  'pinterest.com',
  'pin.it',
  'twitter.com',
  'x.com',
  'vxtwitter.com',
  'fxtwitter.com',
  'reddit.com',
  'redd.it',
  'soundcloud.com',
  'vimeo.com',
  'dailymotion.com',
  'snapchat.com',
  'threads.net',
];

export function isSafePublicMediaUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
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
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      /^\d{1,3}(\.\d{1,3}){3}$/.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function isAllowlistedPlatformUrl(raw: string): boolean {
  if (!isSafePublicMediaUrl(raw)) return false;
  try {
    const host = new URL(raw).hostname.toLowerCase().replace(/^www\./, '');
    return ALLOWED_MEDIA_HOSTS.some((d) => host === d || host.endsWith(`.${d}`));
  } catch {
    return false;
  }
}

export function detectPlatform(rawUrl: string): DownloadPlatform {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '');
    if (host.includes('tiktok.com')) return 'tiktok';
    if (host.includes('youtube.com') || host.includes('youtu.be')) return 'youtube';
    if (host.includes('instagram.com') || host.includes('instagr.am')) return 'instagram';
    if (host.includes('facebook.com') || host.includes('fb.watch') || host === 'fb.com') return 'facebook';
    if (host.includes('pinterest.com') || host === 'pin.it') return 'pinterest';
    if (host === 'x.com' || host.includes('twitter.com')) return 'twitter';
    return 'other';
  } catch {
    return 'other';
  }
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 12_000,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Accept: 'application/json',
        ...(init.headers || {}),
      },
    });
    if (!res.ok) throw new Error(`Upstream HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function formatSeconds(sec: number | undefined): string | undefined {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return undefined;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function extractYouTubeId(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    if (u.hostname.includes('youtu.be')) {
      return u.pathname.replace(/^\//, '').split('/')[0] || null;
    }
    const v = u.searchParams.get('v');
    if (v) return v;
    const match = u.pathname.match(/\/(shorts|embed|live)\/([a-zA-Z0-9_-]{6,})/);
    return match ? match[2] : null;
  } catch {
    return null;
  }
}

async function fetchTikTok(sourceUrl: string, preferredFormat?: 'video' | 'audio'): Promise<DownloadFetchResult> {
  const apiUrl = `https://www.tikwm.com/api/?url=${encodeURIComponent(sourceUrl)}&hd=1`;
  const raw = (await fetchJsonWithTimeout(apiUrl)) as {
    code?: number;
    data?: {
      title?: string;
      author?: { nickname?: string; unique_id?: string };
      duration?: number;
      cover?: string;
      play?: string;
      hdplay?: string;
      music?: string;
      images?: string[];
      size?: number;
      hd_size?: number;
    };
  };

  const d = raw?.data;
  if (!d) {
    throw new Error('TikTok post could not be resolved. Ensure the video is public.');
  }

  const downloads: DownloadMediaOption[] = [];
  if (d.hdplay && isSafePublicMediaUrl(d.hdplay)) {
    downloads.push({
      label: 'HD No Watermark (MP4)',
      quality: 'HD',
      mediaType: 'video',
      url: d.hdplay,
      sizeLabel: d.hd_size ? `${(d.hd_size / 1024 / 1024).toFixed(1)} MB` : undefined,
    });
  }
  if (d.play && isSafePublicMediaUrl(d.play)) {
    downloads.push({
      label: 'Standard No Watermark (MP4)',
      quality: 'SD',
      mediaType: 'video',
      url: d.play,
      sizeLabel: d.size ? `${(d.size / 1024 / 1024).toFixed(1)} MB` : undefined,
    });
  }
  if (d.music && isSafePublicMediaUrl(d.music)) {
    downloads.push({
      label: 'Original Audio Track (MP3)',
      quality: 'Audio',
      mediaType: 'audio',
      url: d.music,
    });
  }
  if (Array.isArray(d.images)) {
    d.images.slice(0, 6).forEach((imgUrl, idx) => {
      if (isSafePublicMediaUrl(imgUrl)) {
        downloads.push({
          label: `Slide Photo ${idx + 1}`,
          quality: 'HD',
          mediaType: 'image',
          url: imgUrl,
        });
      }
    });
  }

  if (preferredFormat === 'audio') {
    downloads.sort((a, b) => (a.mediaType === 'audio' ? -1 : b.mediaType === 'audio' ? 1 : 0));
  }

  return {
    platform: 'tiktok',
    title: (d.title || 'TikTok Media').slice(0, 180),
    author: d.author?.nickname || d.author?.unique_id || 'TikTok Creator',
    duration: formatSeconds(d.duration),
    thumbnail: d.cover && isSafePublicMediaUrl(d.cover) ? d.cover : undefined,
    sourceUrl,
    mediaType: preferredFormat === 'audio' && d.music ? 'audio' : Array.isArray(d.images) && d.images.length > 0 ? 'image' : 'video',
    downloads,
  };
}

async function fetchTwitter(sourceUrl: string): Promise<DownloadFetchResult> {
  const match = sourceUrl.match(/(?:x\.com|twitter\.com)\/([^/]+)\/status\/(\d+)/i);
  if (!match) {
    throw new Error('Provide a direct X/Twitter post URL (e.g. https://x.com/user/status/123456).');
  }
  const [, handle, tweetId] = match;
  const raw = (await fetchJsonWithTimeout(`https://api.fxtwitter.com/${encodeURIComponent(handle)}/status/${encodeURIComponent(tweetId)}`)) as {
    tweet?: {
      text?: string;
      author?: { name?: string; screen_name?: string };
      media?: {
        videos?: Array<{ url?: string; thumbnail_url?: string; duration?: number }>;
        photos?: Array<{ url?: string }>;
      };
    };
  };

  const t = raw?.tweet;
  if (!t) throw new Error('Could not load X/Twitter post metadata.');

  const downloads: DownloadMediaOption[] = [];
  let thumb: string | undefined;
  let duration: string | undefined;

  for (const [idx, v] of (t.media?.videos || []).entries()) {
    if (v.url && isSafePublicMediaUrl(v.url)) {
      downloads.push({
        label: `Video ${idx + 1} (MP4)`,
        quality: 'HD',
        mediaType: 'video',
        url: v.url,
      });
      if (!thumb && v.thumbnail_url && isSafePublicMediaUrl(v.thumbnail_url)) {
        thumb = v.thumbnail_url;
      }
      if (!duration && v.duration) duration = formatSeconds(v.duration);
    }
  }

  for (const [idx, p] of (t.media?.photos || []).entries()) {
    if (p.url && isSafePublicMediaUrl(p.url)) {
      downloads.push({
        label: `Photo ${idx + 1}`,
        quality: 'Original',
        mediaType: 'image',
        url: p.url,
      });
      if (!thumb) thumb = p.url;
    }
  }

  return {
    platform: 'twitter',
    title: (t.text || `Post by @${handle}`).slice(0, 180),
    author: t.author?.name || `@${handle}`,
    duration,
    thumbnail: thumb,
    sourceUrl,
    mediaType: (t.media?.videos?.length || 0) > 0 ? 'video' : 'image',
    downloads,
  };
}

async function fetchViaCobaltCascade(
  sourceUrl: string,
  audioOnly: boolean,
): Promise<DownloadMediaOption[]> {
  const endpoints = [
    'https://api.cobalt.tools/',
    'https://cobalt-api.kwiatekmiki.com/',
  ];

  for (const endpoint of endpoints) {
    try {
      const data = (await fetchJsonWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            url: sourceUrl,
            downloadMode: audioOnly ? 'audio' : 'auto',
            videoQuality: '720',
            audioFormat: 'mp3',
          }),
        },
        9000,
      )) as {
        status?: string;
        url?: string;
        picker?: Array<{ type?: string; url?: string }>;
      };

      const options: DownloadMediaOption[] = [];
      if (data.url && isSafePublicMediaUrl(data.url)) {
        options.push({
          label: audioOnly ? 'Audio Stream (MP3)' : 'Direct Media Stream (HD)',
          quality: audioOnly ? 'MP3' : '720p',
          mediaType: audioOnly ? 'audio' : 'video',
          url: data.url,
        });
      }
      if (Array.isArray(data.picker)) {
        data.picker.slice(0, 6).forEach((item, idx) => {
          if (item.url && isSafePublicMediaUrl(item.url)) {
            const mt = item.type === 'photo' ? 'image' : audioOnly ? 'audio' : 'video';
            options.push({
              label: `Media Item ${idx + 1} (${mt.toUpperCase()})`,
              quality: 'HD',
              mediaType: mt,
              url: item.url,
            });
          }
        });
      }
      if (options.length > 0) return options;
    } catch {
      // Try next public resolver
    }
  }
  return [];
}

async function fetchYouTube(
  sourceUrl: string,
  preferredFormat?: 'video' | 'audio',
): Promise<DownloadFetchResult> {
  const videoId = extractYouTubeId(sourceUrl);
  let title = 'YouTube Media';
  let author = 'YouTube Channel';
  let thumbnail = videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : undefined;
  let duration: string | undefined;

  // Step 1: Official YouTube oEmbed for accurate title & creator
  try {
    const oembed = (await fetchJsonWithTimeout(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(sourceUrl)}&format=json`,
      {},
      6000,
    )) as { title?: string; author_name?: string; thumbnail_url?: string };
    if (oembed.title) title = oembed.title.slice(0, 180);
    if (oembed.author_name) author = oembed.author_name.slice(0, 80);
    if (oembed.thumbnail_url && isSafePublicMediaUrl(oembed.thumbnail_url)) {
      thumbnail = oembed.thumbnail_url;
    }
  } catch {
    // Continue to stream resolvers
  }

  const downloads: DownloadMediaOption[] = [];

  // Step 2: Public Piped API stream resolution
  if (videoId) {
    const pipedHosts = ['https://pipedapi.kavin.rocks', 'https://pipedapi.adminforge.de'];
    for (const host of pipedHosts) {
      try {
        const piped = (await fetchJsonWithTimeout(`${host}/streams/${encodeURIComponent(videoId)}`, {}, 8000)) as {
          title?: string;
          uploader?: string;
          duration?: number;
          videoStreams?: Array<{ url?: string; quality?: string; videoOnly?: boolean; mimeType?: string }>;
          audioStreams?: Array<{ url?: string; quality?: string; mimeType?: string }>;
        };
        if (piped.title) title = piped.title.slice(0, 180);
        if (piped.uploader) author = piped.uploader.slice(0, 80);
        if (piped.duration) duration = formatSeconds(piped.duration);

        const muxedVideo = (piped.videoStreams || []).find((s) => !s.videoOnly && s.url && isSafePublicMediaUrl(s.url));
        if (muxedVideo?.url) {
          downloads.push({
            label: `YouTube Video (${muxedVideo.quality || '720p'})`,
            quality: muxedVideo.quality || '720p',
            mediaType: 'video',
            url: muxedVideo.url,
          });
        }
        const bestAudio = (piped.audioStreams || []).find((s) => s.url && isSafePublicMediaUrl(s.url));
        if (bestAudio?.url) {
          downloads.push({
            label: `YouTube Audio (${bestAudio.quality || '128kbps'})`,
            quality: bestAudio.quality || '128kbps',
            mediaType: 'audio',
            url: bestAudio.url,
          });
        }
        if (downloads.length > 0) break;
      } catch {
        // Try next Piped host
      }
    }
  }

  // Step 3: Cobalt fallback if Piped returned no streams
  if (downloads.length === 0) {
    const cobaltStreams = await fetchViaCobaltCascade(sourceUrl, preferredFormat === 'audio');
    downloads.push(...cobaltStreams);
  }

  if (preferredFormat === 'audio') {
    downloads.sort((a, b) => (a.mediaType === 'audio' ? -1 : b.mediaType === 'audio' ? 1 : 0));
  }

  return {
    platform: 'youtube',
    title,
    author,
    duration,
    thumbnail,
    sourceUrl,
    mediaType: preferredFormat === 'audio' ? 'audio' : 'video',
    downloads,
    note:
      downloads.length === 0
        ? 'Metadata resolved cleanly; upstream YouTube stream relay was rate-limited. Open the verified source link or retry shortly.'
        : undefined,
  };
}

async function fetchOpenGraphFallback(
  sourceUrl: string,
  platform: DownloadPlatform,
  preferredFormat?: 'video' | 'audio',
): Promise<DownloadFetchResult> {
  const downloads = await fetchViaCobaltCascade(sourceUrl, preferredFormat === 'audio');
  let title = `${platform.charAt(0).toUpperCase() + platform.slice(1)} Media`;
  let author = platform.toUpperCase();
  let thumbnail: string | undefined;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(sourceUrl, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; USMODBot/2.0)',
        Accept: 'text/html',
      },
    });
    clearTimeout(timer);

    if (res.ok && isSafePublicMediaUrl(res.url)) {
      const html = (await res.text()).slice(0, 120_000);
      const getMeta = (prop: string) => {
        const re = new RegExp(
          `<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']+)["']`,
          'i',
        );
        return html.match(re)?.[1]?.trim();
      };
      const ogTitle = getMeta('og:title') || html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]?.trim();
      const ogImage = getMeta('og:image');
      const ogVideo = getMeta('og:video:secure_url') || getMeta('og:video');
      const ogSite = getMeta('og:site_name');

      if (ogTitle) title = ogTitle.replace(/&amp;/g, '&').replace(/&#x27;/g, "'").slice(0, 180);
      if (ogSite) author = ogSite.slice(0, 80);
      if (ogImage && isSafePublicMediaUrl(ogImage)) {
        thumbnail = ogImage;
        if (platform === 'pinterest' || downloads.length === 0) {
          downloads.push({
            label: 'High-Resolution Image',
            quality: 'Original',
            mediaType: 'image',
            url: ogImage,
          });
        }
      }
      if (ogVideo && isSafePublicMediaUrl(ogVideo)) {
        downloads.unshift({
          label: 'Direct Video (MP4)',
          quality: 'HD',
          mediaType: 'video',
          url: ogVideo,
        });
      }
    }
  } catch {
    // Non-fatal metadata fallback
  }

  return {
    platform,
    title,
    author,
    thumbnail,
    sourceUrl,
    mediaType: downloads[0]?.mediaType ?? (preferredFormat === 'audio' ? 'audio' : 'video'),
    downloads,
    note:
      downloads.length === 0
        ? 'This post may be private or region-locked by the platform. Try a public TikTok, YouTube, X, Pinterest, Facebook, or Instagram Reel link.'
        : undefined,
  };
}

export async function searchYouTubeSong(query: string): Promise<DownloadFetchResult> {
  const cleanQuery = query.trim().slice(0, 120);
  if (!cleanQuery) {
    throw new Error('Provide a song title or artist name to search.');
  }
  const pipedHosts = ['https://pipedapi.kavin.rocks', 'https://pipedapi.adminforge.de'];
  for (const host of pipedHosts) {
    try {
      const res = (await fetchJsonWithTimeout(
        `${host}/search?q=${encodeURIComponent(cleanQuery)}&filter=videos`,
        {},
        8000,
      )) as {
        items?: Array<{
          url?: string;
          title?: string;
          uploaderName?: string;
          thumbnail?: string;
          duration?: number;
        }>;
      };
      const first = res.items?.find((i) => i.url && i.url.includes('/watch?v='));
      if (first?.url) {
        const ytUrl = `https://www.youtube.com${first.url}`;
        return await fetchYouTube(ytUrl, 'audio');
      }
    } catch {
      // Try next host
    }
  }

  return {
    platform: 'youtube',
    title: cleanQuery,
    author: 'YouTube Music Search',
    sourceUrl: `https://www.youtube.com/results?search_query=${encodeURIComponent(cleanQuery)}`,
    mediaType: 'audio',
    downloads: [],
    note: 'Direct search relay was temporarily busy—paste a direct YouTube/TikTok URL with .ytmp3 or .dl for instant extraction.',
  };
}

export async function fetchAllMedia(
  rawUrl: string,
  preferredFormat?: 'video' | 'audio',
): Promise<DownloadFetchResult> {
  const cleaned = rawUrl.trim();
  if (!isAllowlistedPlatformUrl(cleaned)) {
    throw new Error(
      'Enter a valid public link from TikTok, YouTube, Instagram, Facebook, Pinterest, X/Twitter, Reddit, or SoundCloud.',
    );
  }

  const platform = detectPlatform(cleaned);
  switch (platform) {
    case 'tiktok':
      return fetchTikTok(cleaned, preferredFormat);
    case 'youtube':
      return fetchYouTube(cleaned, preferredFormat);
    case 'twitter':
      return fetchTwitter(cleaned);
    default:
      return fetchOpenGraphFallback(cleaned, platform, preferredFormat);
  }
}

export async function downloadRemoteMediaBuffer(
  mediaUrl: string,
  maxBytes = 22 * 1024 * 1024,
): Promise<{ buffer: Buffer; contentType: string }> {
  if (!isSafePublicMediaUrl(mediaUrl)) {
    throw new Error('Blocked unsafe remote media URL.');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  try {
    const res = await fetch(mediaUrl, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
    });
    if (!res.ok || !isSafePublicMediaUrl(res.url)) {
      throw new Error(`Media download failed (HTTP ${res.status}).`);
    }
    const contentLength = Number(res.headers.get('content-length') || '0');
    if (contentLength > maxBytes) {
      throw new Error(`Media exceeds ${Math.round(maxBytes / 1024 / 1024)} MB WhatsApp transfer limit.`);
    }

    const reader = res.body?.getReader();
    if (!reader) {
      const ab = await res.arrayBuffer();
      if (ab.byteLength > maxBytes) throw new Error('Media exceeds size limit.');
      return {
        buffer: Buffer.from(ab),
        contentType: res.headers.get('content-type') || 'application/octet-stream',
      };
    }

    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          reader.cancel().catch(() => {});
          throw new Error(`Media exceeds ${Math.round(maxBytes / 1024 / 1024)} MB WhatsApp transfer limit.`);
        }
        chunks.push(value);
      }
    }
    return {
      buffer: Buffer.concat(chunks.map((c) => Buffer.from(c))),
      contentType: res.headers.get('content-type') || 'application/octet-stream',
    };
  } finally {
    clearTimeout(timer);
  }
}
