// Shared "bring the top of a form into view" scrolling.
//
// The element that actually scrolls differs between hosts: the portal layout
// scrolls its `<main id="main-content">` (the window never moves there), while
// blank/guest layouts, public Canvas pages and iframe hosts scroll the window.
// Page navigation must therefore scroll the target's nearest scrollable
// ancestor, falling back to the window only when there is none.

export const FORM_TOP_SCROLL_MARGIN_PX = 16;

const SCROLLABLE_OVERFLOW = new Set(['auto', 'scroll', 'overlay']);

function asNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function isDocumentScroller(element, doc) {
  return !element
    || element === doc?.body
    || element === doc?.documentElement
    || element === doc?.scrollingElement;
}

/**
 * The nearest ancestor of `target` that scrolls vertically, or null when the
 * document (window) is the scroller.
 */
export function findScrollContainer(target, windowObj = typeof window !== 'undefined' ? window : null) {
  const doc = target?.ownerDocument;
  let element = target?.parentElement ?? null;
  while (element && !isDocumentScroller(element, doc)) {
    const style = windowObj?.getComputedStyle?.(element);
    if (style && SCROLLABLE_OVERFLOW.has(style.overflowY)
      && asNumber(element.scrollHeight) > asNumber(element.clientHeight)) {
      return element;
    }
    element = element.parentElement ?? null;
  }
  return null;
}

/**
 * Bottom edge (viewport coordinates) of the visible sticky/fixed chrome that
 * can cover `target`. Chrome that contains the target, or that sits beside it
 * rather than above it, is ignored.
 */
export function getStickyHeaderBottom(target, windowObj = typeof window !== 'undefined' ? window : null) {
  const doc = target?.ownerDocument;
  if (!doc?.querySelectorAll) return 0;
  const targetRect = target.getBoundingClientRect?.() || {};
  const viewportHeight = asNumber(windowObj?.innerHeight, Infinity);
  let headerBottom = 0;
  for (const header of doc.querySelectorAll('header, nav, [data-canvas-sticky]')) {
    if (header === target || header.contains?.(target)) continue;
    const style = windowObj?.getComputedStyle?.(header);
    if (style?.position !== 'sticky' && style?.position !== 'fixed') continue;
    const rect = header.getBoundingClientRect();
    const bottom = asNumber(rect.bottom);
    const top = asNumber(rect.top);
    if (!(bottom > 0 && top < viewportHeight)) continue;
    // Side chrome (e.g. a fixed sidebar) never covers the form's top edge.
    if (rect.left != null && targetRect.left != null
      && (asNumber(rect.right) <= asNumber(targetRect.left)
        || asNumber(rect.left) >= asNumber(targetRect.right))) continue;
    headerBottom = Math.max(headerBottom, bottom);
  }
  return headerBottom;
}

/**
 * Immediately scroll so the top of `target` sits just below any sticky header
 * in its real scroll container. Returns the element scrolled (or the window).
 */
export function scrollElementToTop(
  target,
  {
    windowObj = typeof window !== 'undefined' ? window : null,
    margin = FORM_TOP_SCROLL_MARGIN_PX,
    behavior = 'auto',
  } = {},
) {
  if (!target?.getBoundingClientRect || !windowObj) return null;
  const targetTop = asNumber(target.getBoundingClientRect().top);
  const headerBottom = getStickyHeaderBottom(target, windowObj);
  const container = findScrollContainer(target, windowObj);

  if (container) {
    // A header outside the container (e.g. the portal top bar) already sits
    // above the container's top edge, so take the larger boundary rather
    // than adding the two together.
    const containerTop = asNumber(container.getBoundingClientRect?.().top);
    const boundary = Math.max(containerTop, headerBottom);
    const top = Math.max(0, asNumber(container.scrollTop) + targetTop - boundary - margin);
    if (container.scrollTo) container.scrollTo({ top, behavior });
    else container.scrollTop = top;
    return container;
  }

  const scrollY = asNumber(windowObj.scrollY ?? windowObj.pageYOffset);
  windowObj.scrollTo({ top: Math.max(0, scrollY + targetTop - headerBottom - margin), behavior });
  return windowObj;
}

/**
 * Scroll once the page change has been committed and laid out (two animation
 * frames), so the new page's height is what gets measured. `getTarget` is read
 * at scroll time so a ref can be passed through. Returns a cancel function.
 */
export function scheduleScrollElementToTop(
  getTarget,
  { windowObj = typeof window !== 'undefined' ? window : null, ...options } = {},
) {
  if (!windowObj) return () => {};
  const raf = windowObj.requestAnimationFrame
    ? callback => windowObj.requestAnimationFrame(callback)
    : callback => setTimeout(callback, 0);
  const caf = windowObj.cancelAnimationFrame
    ? id => windowObj.cancelAnimationFrame(id)
    : id => clearTimeout(id);
  let cancelled = false;
  let frame = raf(() => {
    frame = raf(() => {
      if (cancelled) return;
      const target = typeof getTarget === 'function' ? getTarget() : getTarget;
      if (target) scrollElementToTop(target, { windowObj, ...options });
    });
  });
  return () => {
    cancelled = true;
    caf(frame);
  };
}
