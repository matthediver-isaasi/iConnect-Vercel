import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { placeCard } from '@/lib/tourPlacement';
import { readLocalSeen, START_TOUR_EVENT, useStandardTours } from '@/hooks/useStandardTours';
import { useSearchParams } from 'react-router-dom';
import { hasSeen, tourMatchesPath } from '@shared/standardTours.js';
import { ICONNECT_BRAND } from '@/lib/iconnectBrand';

const CARD_WIDTH = 360;
const OTHER_DIALOG = '[role="dialog"]:not([data-cky-banner]), [role="alertdialog"]';

const isVisible = (element) => {
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.left < window.innerWidth
    && getComputedStyle(element).visibility !== 'hidden';
};

export function findTarget(step) {
  for (const name of step.targets || []) {
    const match = [...document.querySelectorAll(`[data-tour="${name}"]`)].find(isVisible);
    if (match) return match;
  }
  return null;
}

const autoMatches = (tour, path) => !tour.autoPaths || tourMatchesPath(tour, path);

function TourCard({ tour, steps, theme, onClose }) {
  const [index, setIndex] = useState(0);
  const [layout, setLayout] = useState({ rect: null, spot: null });
  const card = useRef(null);
  const step = steps[index];
  const last = index === steps.length - 1;

  const measure = useCallback(() => {
    const target = findTarget(step);
    const box = target?.getBoundingClientRect();
    const rect = box && { top: box.top, left: box.left, width: box.width, height: box.height };
    const view = { width: window.innerWidth, height: window.innerHeight };
    const size = { width: Math.min(CARD_WIDTH, view.width - 24), height: card.current?.offsetHeight || 220 };
    setLayout({ rect, spot: placeCard(rect, size, view) });
  }, [step]);

  useLayoutEffect(() => {
    findTarget(step)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    measure();
    // Again once the page has settled, and whenever anything moves.
    const timer = setTimeout(measure, 250);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [step, measure]);

  const { rect, spot } = layout;

  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) onClose('dismissed'); }}>
      <Dialog.Portal>
        {/* Blocks the page behind; the dimming is drawn around the highlight. */}
        <Dialog.Overlay className={`fixed inset-0 z-[10000] ${rect ? '' : 'bg-black/50'}`} />
        {rect && (
          <div
            aria-hidden="true"
            className="pointer-events-none fixed z-[10001] rounded-lg ring-2 ring-white"
            style={{ top: rect.top - 4, left: rect.left - 4, width: rect.width + 8, height: rect.height + 8, boxShadow: '0 0 0 9999px rgba(0,0,0,0.5)' }}
          />
        )}
        <Dialog.Content
          ref={card}
          onInteractOutside={(event) => event.preventDefault()}
          onOpenAutoFocus={(event) => { event.preventDefault(); card.current?.focus(); }}
          className="fixed z-[10002] max-h-[calc(100dvh-24px)] overflow-y-auto rounded-xl border bg-white p-5 text-slate-900 shadow-2xl focus:outline-none"
          style={{ ...theme, ...(spot ? { top: spot.top, left: spot.left, width: spot.width } : { visibility: 'hidden' }) }}
          data-testid={`tour-${tour.key}`}
        >
          <div className="flex items-start justify-between gap-3">
            <Dialog.Title className="text-lg font-semibold">{step.title}</Dialog.Title>
            <Dialog.Close asChild>
              <Button variant="ghost" size="icon" className="-mr-2 -mt-2 shrink-0" aria-label="Close tour" data-testid="button-tour-close">
                <X className="h-4 w-4" />
              </Button>
            </Dialog.Close>
          </div>
          <Dialog.Description className="mt-2 text-sm leading-relaxed text-slate-600">{step.body}</Dialog.Description>
          <div className="mt-4 flex items-center justify-between gap-3">
            <span className="text-xs text-slate-500" aria-live="polite">{index + 1} of {steps.length}</span>
            <div className="flex gap-2">
              {index > 0 && (
                <Button variant="outline" size="sm" onClick={() => setIndex(index - 1)} data-testid="button-tour-back">Back</Button>
              )}
              <Button size="sm" onClick={() => (last ? onClose('completed') : setIndex(index + 1))} data-testid="button-tour-next">
                {last ? 'Finish' : 'Next'}
              </Button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * Plays the standard tours for one area: by itself the first time (at most one
 * per page visit), again from Show me around, or when a link asks with ?tour=.
 * Closing one in any way is remembered.
 */
export default function StandardTour({ area, viewer, enabled = true, path }) {
  const { tours, seen, remember } = useStandardTours({ area, viewer, enabled });
  const [playing, setPlaying] = useState(null);
  const offered = useRef(new Set());
  const visited = useRef(null);
  const [search, setSearch] = useSearchParams();
  const asked = search.get('tour');

  const play = useCallback((tour) => {
    // A page tour waits for its page to load.
    if (tour.waitFor && !findTarget({ targets: [tour.waitFor] })) return false;
    const steps = tour.steps.filter((step) => !step.targets || findTarget(step));
    // Nothing to point at (a page without the menu): leave it for another page.
    if (!steps.some((step) => step.targets)) return false;
    setPlaying({ tour, steps });
    return true;
  }, []);

  const requested = tours.find((tour) => tour.key === asked && autoMatches(tour, path));
  const next = requested || (seen && visited.current !== path && tours.find((tour) => autoMatches(tour, path)
    && !offered.current.has(`${viewer}:${tour.key}`) && !hasSeen(tour, seen) && !hasSeen(tour, readLocalSeen(viewer))));

  useEffect(() => {
    if (!next || playing) return undefined;
    // Wait for the page, and never open on top of another pop-up.
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      if (tries >= 10) clearInterval(timer);
      if (document.querySelector(OTHER_DIALOG) || !play(next)) return;
      clearInterval(timer);
      visited.current = path;
      offered.current.add(`${viewer}:${next.key}`);
      if (asked) {
        setSearch((current) => { const rest = new URLSearchParams(current); rest.delete('tour'); return rest; }, { replace: true });
      }
    }, 1200);
    return () => clearInterval(timer);
  }, [next?.key, viewer, path, playing, play, asked, setSearch]);

  useEffect(() => {
    // The tour for this page, otherwise the welcome.
    const replay = (event) => {
      if (event.detail?.area !== area) return;
      const here = tours.find((tour) => tour.autoPaths && tourMatchesPath(tour, path));
      const welcome = tours[0];
      if (!(here && play(here)) && welcome) play(welcome);
    };
    window.addEventListener(START_TOUR_EVENT, replay);
    return () => window.removeEventListener(START_TOUR_EVENT, replay);
  }, [area, tours, path, play]);

  useEffect(() => { if (!enabled) setPlaying(null); }, [enabled]);

  if (!playing) return null;
  return (
    <TourCard
      key={playing.tour.key}
      tour={playing.tour}
      steps={playing.steps}
      // The card is drawn outside the page, so the admin colours are passed in.
      theme={area === 'admin' ? ICONNECT_BRAND : undefined}
      onClose={(status) => { remember(playing.tour, status); setPlaying(null); }}
    />
  );
}
