import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  findScrollContainer,
  getStickyHeaderBottom,
  scheduleScrollElementToTop,
  scrollElementToTop,
} from './scrollToFormTop.js';
import { getFormPagination } from './formPagination.js';
import { scrollFormPageTarget } from './formEmbedRuntime.js';

// Minimal DOM: each node has a computed style, a rect and an optional parent.
function makeDom({ headers = [] } = {}) {
  const doc = {};
  const node = ({ parent = null, overflowY = 'visible', position = 'static', rect = {}, scrollHeight = 0, clientHeight = 0, scrollTop = 0 } = {}) => {
    const el = {
      ownerDocument: doc,
      parentElement: parent,
      style: { overflowY, position },
      scrollHeight,
      clientHeight,
      scrollTop,
      scrolls: [],
      rect: { top: 0, bottom: 0, left: 0, right: 1000, ...rect },
      getBoundingClientRect() { return this.rect; },
      scrollTo(options) { this.scrolls.push(options); this.scrollTop = options.top; },
      contains(other) {
        for (let n = other; n; n = n.parentElement) if (n === this) return true;
        return false;
      },
    };
    return el;
  };
  const html = node();
  const body = node({ parent: html });
  doc.documentElement = html;
  doc.body = body;
  doc.scrollingElement = html;
  const headerEls = headers.map(h => node({ parent: body, position: h.position, rect: h }));
  doc.querySelectorAll = () => headerEls;
  const windowScrolls = [];
  const frames = [];
  const win = {
    innerHeight: 800,
    scrollY: 0,
    getComputedStyle: el => el.style,
    scrollTo: options => windowScrolls.push(options),
    requestAnimationFrame: cb => { frames.push(cb); return frames.length; },
    cancelAnimationFrame: () => {},
  };
  const flushFrames = () => {
    while (frames.length) frames.shift()();
  };
  return { doc, html, body, node, win, windowScrolls, flushFrames };
}

// The portal layout: a fixed-height <main> that scrolls (overflow-y:auto),
// with the top bar outside it. The window itself never scrolls.
function portalLayout({ formTop = -900, headers } = {}) {
  const dom = makeDom({ headers });
  const main = dom.node({
    parent: dom.body, overflowY: 'auto', rect: { top: 64, bottom: 800 },
    scrollHeight: 4000, clientHeight: 736, scrollTop: 1500,
  });
  const wrapper = dom.node({ parent: main });
  const form = dom.node({ parent: wrapper, rect: { top: formTop, bottom: formTop + 500 } });
  return { ...dom, main, form };
}

test('finds the nearest scrolling ancestor and ignores non-overflowing ones', () => {
  const { main, form, win, node } = portalLayout();
  assert.equal(findScrollContainer(form, win), main);
  // overflow:auto that does not actually overflow is skipped.
  const idle = node({ parent: form, overflowY: 'auto', scrollHeight: 100, clientHeight: 100 });
  const child = node({ parent: idle });
  assert.equal(findScrollContainer(child, win), main);
});

test('scrolls the nested scroll container, not the window', () => {
  const { main, form, win, windowScrolls } = portalLayout();
  const scrolled = scrollElementToTop(form, { windowObj: win });
  assert.equal(scrolled, main);
  assert.deepEqual(windowScrolls, []);
  // 1500 + (-900) - containerTop(64) - margin(16)
  assert.deepEqual(main.scrolls, [{ top: 520, behavior: 'auto' }]);
});

test('falls back to the window when no ancestor scrolls', () => {
  const dom = makeDom();
  dom.win.scrollY = 1200;
  const form = dom.node({ parent: dom.body, rect: { top: -300, bottom: 200 } });
  assert.equal(findScrollContainer(form, dom.win), null);
  assert.equal(scrollElementToTop(form, { windowObj: dom.win }), dom.win);
  assert.deepEqual(dom.windowScrolls, [{ top: 884, behavior: 'auto' }]);
});

test('leaves room for sticky/fixed headers and ignores side chrome', () => {
  const dom = makeDom({
    headers: [
      { position: 'sticky', top: 0, bottom: 72, left: 0, right: 1000 },
      { position: 'static', top: 0, bottom: 300, left: 0, right: 1000 },
      { position: 'fixed', top: 0, bottom: 800, left: 0, right: 200 }, // sidebar
      { position: 'sticky', top: 1000, bottom: 1100, left: 0, right: 1000 }, // off-screen
    ],
  });
  dom.win.scrollY = 1000;
  const form = dom.node({ parent: dom.body, rect: { top: -200, bottom: 300, left: 240, right: 1000 } });
  assert.equal(getStickyHeaderBottom(form, dom.win), 72);
  scrollElementToTop(form, { windowObj: dom.win });
  assert.deepEqual(dom.windowScrolls, [{ top: 712, behavior: 'auto' }]);
});

test('a sticky header inside the scroll container pushes the boundary down', () => {
  const { main, form, win } = portalLayout({
    headers: [{ position: 'sticky', top: 64, bottom: 120, left: 0, right: 1000 }],
  });
  scrollElementToTop(form, { windowObj: win });
  // 1500 - 900 - max(64, 120) - 16
  assert.deepEqual(main.scrolls, [{ top: 464, behavior: 'auto' }]);
});

test('scheduled scroll waits for two frames and can be cancelled', () => {
  const { main, form, win, flushFrames } = portalLayout();
  scheduleScrollElementToTop(() => form, { windowObj: win });
  assert.deepEqual(main.scrolls, []);
  flushFrames();
  assert.equal(main.scrolls.length, 1);

  const cancel = scheduleScrollElementToTop(() => form, { windowObj: win });
  cancel();
  flushFrames();
  assert.equal(main.scrolls.length, 1);
});

function paginate({ form: formEl, index, setIndex, values = {} }) {
  return getFormPagination({
    form: {
      layout_type: 'standard',
      pages: [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }],
      fields: [
        { id: 'a', page_id: 'p1', required: true, label: 'A', type: 'text' },
        { id: 'b', page_id: 'p2', type: 'text' },
      ],
    },
    formValues: values,
    hiddenPageIds: new Set(),
    currentPageIndex: index,
    setCurrentPageIndex: setIndex,
    filterVisibleFields: fields => fields,
    formContainerRef: { current: formEl },
    toast: { error: () => {} },
  });
}

test('pagination Next and Back scroll the nested container after the page renders', () => {
  const { main, form, win, windowScrolls, flushFrames } = portalLayout();
  const original = globalThis.window;
  globalThis.window = win;
  try {
    let index = 0;
    const setIndex = update => { index = typeof update === 'function' ? update(index) : update; };

    paginate({ form, index, setIndex, values: { a: 'x' } }).goToNextPage();
    assert.equal(index, 1);
    assert.deepEqual(main.scrolls, [], 'scroll must wait for the new page to lay out');
    flushFrames();
    assert.equal(main.scrolls.length, 1);

    main.scrollTop = 1500;
    paginate({ form, index, setIndex }).goToPreviousPage();
    assert.equal(index, 0);
    flushFrames();
    assert.equal(main.scrolls.length, 2);
    assert.deepEqual(main.scrolls[1], { top: 520, behavior: 'auto' });
    assert.deepEqual(windowScrolls, []);
  } finally {
    globalThis.window = original;
  }
});

test('pagination does not scroll when Next fails validation', () => {
  const { main, form, win, windowScrolls, flushFrames } = portalLayout();
  const original = globalThis.window;
  globalThis.window = win;
  try {
    let index = 0;
    paginate({ form, index, setIndex: u => { index = u(index); } }).goToNextPage();
    flushFrames();
    assert.equal(index, 0);
    assert.deepEqual(main.scrolls, []);
    assert.deepEqual(windowScrolls, []);
  } finally {
    globalThis.window = original;
  }
});

test('Canvas iframe page-target scroll uses the portal main scroll container', () => {
  const { main, form: iframe, win, windowScrolls } = portalLayout();
  scrollFormPageTarget(iframe, win);
  assert.deepEqual(windowScrolls, []);
  assert.deepEqual(main.scrolls, [{ top: 520, behavior: 'auto' }]);
});
