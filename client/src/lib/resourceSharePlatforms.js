// The one definition of the platforms a resource can be shared to. The Resource
// Settings list and every resource share menu are generated from it.
import { Copy, Mail } from 'lucide-react';
import { FaLinkedin } from 'react-icons/fa6';
import { SiBluesky, SiFacebook, SiReddit, SiTelegram, SiThreads, SiWhatsapp, SiX } from 'react-icons/si';

const enc = encodeURIComponent;
const titleAndUrl = ({ title, url }) => enc(`${title || ''} ${url}`.trim());

// `href` receives raw (unencoded) values. Copy Link has no href.
export const RESOURCE_SHARE_PLATFORMS = [
  {
    id: 'x', label: 'X (Twitter)', menuLabel: 'Share on X', Icon: SiX,
    href: ({ url, title }) => `https://twitter.com/intent/tweet?text=${enc(title || '')}&url=${enc(url)}`,
  },
  {
    id: 'linkedin', label: 'LinkedIn', menuLabel: 'Share on LinkedIn', Icon: FaLinkedin,
    href: ({ url }) => `https://www.linkedin.com/sharing/share-offsite/?url=${enc(url)}`,
  },
  {
    id: 'facebook', label: 'Facebook', menuLabel: 'Share on Facebook', Icon: SiFacebook,
    href: ({ url }) => `https://www.facebook.com/sharer/sharer.php?u=${enc(url)}`,
  },
  {
    id: 'whatsapp', label: 'WhatsApp', menuLabel: 'Share on WhatsApp', Icon: SiWhatsapp,
    href: (share) => `https://wa.me/?text=${titleAndUrl(share)}`,
  },
  {
    id: 'threads', label: 'Threads', menuLabel: 'Share on Threads', Icon: SiThreads,
    href: ({ url, title }) => `https://www.threads.com/intent/post?text=${enc(title || '')}&url=${enc(url)}`,
  },
  {
    id: 'bluesky', label: 'Bluesky', menuLabel: 'Share on Bluesky', Icon: SiBluesky,
    href: (share) => `https://bsky.app/intent/compose?text=${titleAndUrl(share)}`,
  },
  {
    id: 'telegram', label: 'Telegram', menuLabel: 'Share on Telegram', Icon: SiTelegram,
    href: ({ url, title }) => `https://t.me/share/url?url=${enc(url)}&text=${enc(title || '')}`,
  },
  {
    id: 'reddit', label: 'Reddit', menuLabel: 'Share on Reddit', Icon: SiReddit,
    href: ({ url, title }) => `https://www.reddit.com/submit?url=${enc(url)}&title=${enc(title || '')}`,
  },
  {
    id: 'email', label: 'Email', menuLabel: 'Share via Email', Icon: Mail, sameWindow: true,
    href: ({ url, title, description }) =>
      `mailto:?subject=${enc(title || '')}&body=${enc(description || '')}%0A%0A${enc(url)}`,
  },
  { id: 'copy', label: 'Copy Link', menuLabel: 'Copy Link', Icon: Copy },
];

export const DEFAULT_RESOURCE_SHARE_IDS = ['x', 'linkedin', 'email'];

// An unset value means the defaults; an empty list means sharing is off.
export function resolveEnabledShareIds(saved) {
  return saved || DEFAULT_RESOURCE_SHARE_IDS;
}

export function getEnabledSharePlatforms(enabledIds) {
  const ids = resolveEnabledShareIds(enabledIds);
  return RESOURCE_SHARE_PLATFORMS.filter((platform) => ids.includes(platform.id));
}

// Never share a private resource's underlying target. The resource-library URL
// re-runs the resource access/login checks before opening the target (important
// for authenticated cards, which do hold target_url).
export function resolveResourceShareUrl(resource, origin, publicFallbackUrl) {
  const protectedUrl = `${origin}/resources?resourceId=${enc(resource.id)}`;
  if (!resource.is_public) return protectedUrl;
  return resource.target_url || publicFallbackUrl || protectedUrl;
}
