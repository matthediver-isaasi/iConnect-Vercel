/** Small pictures in the content list, so wrong or missing ones stand out. */
import { useEffect, useRef, useState } from 'react';
import { withOrganisationLogo } from '@shared/industryContent.js';
import { assetFields } from '@shared/industryGeneration.js';
import { postLibrary } from './industryLibraryApi';

/** Signed links by file id, fetched once each, 100 at a time. */
export function useThumbnailUrls(assets) {
  const [urls, setUrls] = useState({});
  const asked = useRef(new Set());
  useEffect(() => {
    const ids = (assets || []).filter((a) => a.kind === 'image' && !asked.current.has(a.id)).map((a) => a.id);
    ids.forEach((id) => asked.current.add(id));
    for (let from = 0; from < ids.length; from += 100) {
      const batch = ids.slice(from, from + 100);
      postLibrary({ action: 'asset_urls', ids: batch })
        .then((json) => setUrls((current) => ({ ...current, ...json.urls })))
        // Asked for again the next time the content reloads.
        .catch(() => batch.forEach((id) => asked.current.delete(id)));
    }
  }, [assets]);
  return urls;
}

const SHAPE = { photo: 'h-16 w-16 object-cover', logo: 'h-16 w-16 object-contain bg-white' };

export function Thumbnails({ item, items, urls, onOpen }) {
  const shown = withOrganisationLogo(item, items);
  return assetFields(item.type, 'image').map((field) => {
    const id = shown.content?.[field.key];
    const url = id && urls[id];
    const shape = SHAPE[field.key] || 'h-16 w-24 object-cover';
    return (
      <button key={field.key} type="button" onClick={onOpen} aria-label={`Preview ${item.title}`} className="shrink-0" data-testid={`thumbnail-${item.id}`}>
        {url ? <img src={url} alt="" loading="lazy" className={`${shape} rounded-md border`} />
          : (
            <span className={`${shape} flex items-center justify-center rounded-md border border-dashed text-center text-[11px] ${id && urls[id] === undefined ? 'text-muted-foreground' : 'text-destructive'}`}>
              {!id ? 'No image' : urls[id] === undefined ? 'Loading' : 'File missing'}
            </span>
          )}
      </button>
    );
  });
}
