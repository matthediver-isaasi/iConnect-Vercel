import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });
Object.assign(globalThis, {
  window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
  Node: dom.window.Node, Event: dom.window.Event, MouseEvent: dom.window.MouseEvent,
  MutationObserver: dom.window.MutationObserver, getComputedStyle: dom.window.getComputedStyle,
  IS_REACT_ACT_ENVIRONMENT: true,
});
const React = (await import('react')).default;
globalThis.React = React;
const { act } = React;
const { createRoot } = await import('react-dom/client');
const { default: Fields } = await import('./TicketConfirmationFields.jsx');
const { serializeTicketConfirmation, validateTicketConfirmations } = await import('../../../../shared/ticketConfirmation.js');
after(() => dom.window.close());

test('organiser can enable, validate, save, reload and remove a confirmation prompt', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  let current, load;
  const root = createRoot(container);
  function Harness() {
    const [ticket, setTicket] = React.useState({});
    current = ticket; load = setTicket;
    return <Fields ticket={ticket} onChange={patch => setTicket(previous => ({ ...previous, ...patch }))} />;
  }
  try {
    await act(async () => root.render(<Harness />));
    assert.equal(container.querySelector('textarea'), null);
    await act(async () => container.querySelector('[role="switch"]').click());
    assert.equal(current._confirmationEnabled, true);
    assert.equal(validateTicketConfirmations([current]).length, 1);
    async function change(input, value) {
      const prototype = input.tagName === 'TEXTAREA' ? dom.window.HTMLTextAreaElement.prototype : dom.window.HTMLInputElement.prototype;
      await act(async () => {
        Object.getOwnPropertyDescriptor(prototype, 'value').set.call(input, value);
        input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      });
    }
    await change(container.querySelector('textarea'), 'Please confirm.\nThis is a declaration.');
    await change(container.querySelectorAll('input')[0], 'I am over 18');
    await change(container.querySelectorAll('input')[1], 'I am not yet 18');
    assert.equal(validateTicketConfirmations([current]).length, 0);
    const saved = serializeTicketConfirmation(current);
    await act(async () => load(JSON.parse(JSON.stringify(saved))));
    assert.equal(container.querySelector('textarea').value, saved.confirmation_explainer);
    assert.equal(container.querySelectorAll('input')[0].value, 'I am over 18');
    await act(async () => container.querySelector('[role="switch"]').click());
    assert.equal(serializeTicketConfirmation(current).confirmation_explainer, '');
    assert.equal(container.querySelector('textarea'), null);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
