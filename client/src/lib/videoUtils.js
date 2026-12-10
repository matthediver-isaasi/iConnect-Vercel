/**
 * Shared client helpers for hosted iConnect videos and external YouTube/Vimeo embeds.
 */

export const VIDEO_STATUS_META = {
  uploading: {
    label: 'Uploading',
    badgeClass: 'bg-blue-100 text-blue-800 border-blue-200',
  },
  processing: {
    label: 'Processing',
    badgeClass: 'bg-amber-100 text-amber-800 border-amber-200',
  },
  ready: {
    label: 'Ready',
    badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  },
  failed: {
    label: 'Failed',
    badgeClass: 'bg-red-100 text-red-800 border-red-200',
  },
};

export function formatVideoDuration(seconds) {
  const num = Number(seconds);
  if (!Number.isFinite(num) || num < 0) return '—';
  const total = Math.round(num);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatVideoMinutes(minutes) {
  const num = Number(minutes);
  if (!Number.isFinite(num) || num <= 0) return '0 min';
  if (num >= 120) {
    const hrs = (num / 60).toFixed(1);
    return `${hrs} hrs (${Math.round(num).toLocaleString()} min)`;
  }
  return `${(Math.round(num * 10) / 10).toLocaleString()} min`;
}

export function formatUsd(amount) {
  const num = Number(amount);
  if (!Number.isFinite(num) || num <= 0) return '$0.00';
  if (num < 0.01) return `$${num.toFixed(4)}`;
  return `$${num.toFixed(2)}`;
}

/**
 * Parse and validate an external YouTube or Vimeo URL (or iframe snippet).
 * Returns null if the input is not a recognised HTTPS YouTube or Vimeo video URL.
 */
export function parseExternalVideoUrl(rawInput) {
  if (!rawInput || typeof rawInput !== 'string') return null;
  let candidate = rawInput.trim();
  if (!candidate) return null;

  // Support pasting an <iframe src="..."> snippet
  if (candidate.startsWith('<')) {
    const match = candidate.match(/src=["']([^"']+)["']/i);
    if (!match?.[1]) return null;
    candidate = match[1].trim();
  }

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.toLowerCase();

  // YouTube
  if (
    host === 'youtube.com' ||
    host === 'www.youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'youtube-nocookie.com' ||
    host === 'www.youtube-nocookie.com' ||
    host === 'youtu.be'
  ) {
    let videoId = null;
    if (host === 'youtu.be') {
      videoId = parsed.pathname.split('/').filter(Boolean)[0] || null;
    } else if (parsed.pathname.startsWith('/watch')) {
      videoId = parsed.searchParams.get('v');
    } else if (parsed.pathname.startsWith('/embed/')) {
      videoId = parsed.pathname.split('/embed/')[1]?.split('/')[0] || null;
    } else if (parsed.pathname.startsWith('/shorts/')) {
      videoId = parsed.pathname.split('/shorts/')[1]?.split('/')[0] || null;
    }

    if (!videoId || !/^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) return null;

    return {
      provider: 'youtube',
      providerLabel: 'YouTube',
      videoId,
      canonicalUrl: `https://www.youtube.com/watch?v=${videoId}`,
      embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}`,
    };
  }

  // Vimeo
  if (host === 'vimeo.com' || host === 'www.vimeo.com' || host === 'player.vimeo.com') {
    const parts = parsed.pathname.split('/').filter(Boolean);
    let videoId = null;
    let hash = parsed.searchParams.get('h') || null;

    if (host === 'player.vimeo.com' && parts[0] === 'video' && parts[1]) {
      videoId = parts[1];
    } else if (parts[0] && /^\d+$/.test(parts[0])) {
      videoId = parts[0];
      if (parts[1] && /^[a-zA-Z0-9]+$/.test(parts[1])) {
        hash = hash || parts[1];
      }
    }

    if (!videoId || !/^\d{4,15}$/.test(videoId)) return null;

    const embedUrl = hash
      ? `https://player.vimeo.com/video/${videoId}?h=${encodeURIComponent(hash)}`
      : `https://player.vimeo.com/video/${videoId}`;

    return {
      provider: 'vimeo',
      providerLabel: 'Vimeo',
      videoId,
      canonicalUrl: `https://vimeo.com/${videoId}`,
      embedUrl,
    };
  }

  return null;
}
