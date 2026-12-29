import React, { useState } from 'react';
import { Check } from 'lucide-react';
import { toast } from 'sonner';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { getEnabledSharePlatforms, resolveResourceShareUrl } from '@/lib/resourceSharePlatforms';

// `children` is the trigger button. Renders nothing (no button, no empty menu)
// for non-public resources or when every platform is switched off.
export default function ResourceShareMenu({ resource, enabledSocialIcons, publicFallbackUrl, children }) {
  const [copied, setCopied] = useState(false);
  const platforms = getEnabledSharePlatforms(enabledSocialIcons);
  if (!resource.is_public || platforms.length === 0) return null;

  const handleShare = async (platform) => {
    const url = resolveResourceShareUrl(resource, window.location.origin, publicFallbackUrl);
    if (!platform.href) {
      try {
        await navigator.clipboard.writeText(url);
        setCopied(true);
        toast.success('Link copied to clipboard');
        setTimeout(() => setCopied(false), 2000);
      } catch {
        toast.error('Failed to copy link');
      }
      return;
    }
    const href = platform.href({ url, title: resource.title, description: resource.description });
    if (platform.sameWindow) {
      window.location.href = href;
    } else {
      window.open(href, '_blank', 'noopener,noreferrer');
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {platforms.map((platform) => {
          const showCopied = !platform.href && copied;
          const Icon = showCopied ? Check : platform.Icon;
          return (
            <DropdownMenuItem
              key={platform.id}
              onClick={() => handleShare(platform)}
              className="cursor-pointer"
              data-testid={`menu-share-${platform.id}`}
            >
              <Icon className={`w-4 h-4 mr-2${showCopied ? ' text-green-600' : ''}`} />
              {showCopied ? 'Copied!' : platform.menuLabel}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
