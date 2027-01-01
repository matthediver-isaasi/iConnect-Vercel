const MARGIN = 12;
const GAP = 14;
const NARROW = 640;

const clamp = (value, max) => Math.min(Math.max(value, MARGIN), Math.max(max, MARGIN));

/** Where the card goes, in viewport pixels. `rect` is null for a centred step. */
export function placeCard(rect, card, view) {
  if (view.width < NARROW) {
    // A sheet at whichever end leaves the highlighted element visible.
    const atTop = rect && rect.top + rect.height / 2 > view.height / 2;
    return { left: MARGIN, width: view.width - MARGIN * 2, top: atTop ? MARGIN : clamp(view.height - card.height - MARGIN, view.height) };
  }
  const maxLeft = view.width - card.width - MARGIN;
  const maxTop = view.height - card.height - MARGIN;
  const centred = { left: clamp((view.width - card.width) / 2, maxLeft), top: clamp((view.height - card.height) / 2, maxTop) };
  if (!rect) return { ...centred, width: card.width };
  const right = rect.left + rect.width;
  const bottom = rect.top + rect.height;
  let spot;
  if (right + GAP + card.width <= view.width - MARGIN) spot = { left: right + GAP, top: clamp(rect.top, maxTop) };
  else if (bottom + GAP + card.height <= view.height - MARGIN) spot = { left: clamp(right - card.width, maxLeft), top: bottom + GAP };
  else if (rect.top - GAP - card.height >= MARGIN) spot = { left: clamp(right - card.width, maxLeft), top: rect.top - GAP - card.height };
  else if (rect.left - GAP - card.width >= MARGIN) spot = { left: rect.left - GAP - card.width, top: clamp(rect.top, maxTop) };
  else spot = centred;
  return { ...spot, width: card.width };
}
