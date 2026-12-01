import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BLOCK_TYPES, createBlock, normalizeCanvasDesign, validateBlock, validateCanvasDesign,
} from './canvasDesign.js';
import { auditBlock } from './canvasA11y.js';

const authors = [undefined, '', ' \t\n ', 'Existing Author'];
const grid = (items) => ({
  ...createBlock(BLOCK_TYPES.TESTIMONIAL_GRID, { id: 'quotes' }),
  content: { items },
});
const design = (block) => ({
  version: 1, root: { sections: [{ id: 'root', children: [block] }] },
});

for (const author of authors) {
  test(`testimonial grid accepts author ${JSON.stringify(author)} without changing it`, () => {
    const item = { quote: 'A quote worth keeping.', ...(author === undefined ? {} : { author }) };
    const block = grid([item]);
    assert.deepEqual(validateBlock(block), []);
    assert.deepEqual(validateCanvasDesign(design(block)), []);
    const reloaded = normalizeCanvasDesign(JSON.parse(JSON.stringify(design(block))));
    assert.deepEqual(reloaded.root.sections[0].children[0].content.items, [item]);
    assert.deepEqual(auditBlock(block, {}).filter(i => /author|quote|alt/.test(i.rule)), []);
  });
}

test('mixed attributed and unattributed items survive clearing an existing author and serialization', () => {
  const block = grid(authors.map((author, i) => ({
    quote: `Quote ${i}`, ...(author === undefined ? {} : { author }),
  })));
  block.content.items.push({
    quote: 'Quote with images', author: 'Clear this', role: 'Member', company: 'Company',
    avatarUrl: '/avatar.png', avatarAlt: 'Portrait',
    companyLogoUrl: '/logo.png', companyLogoAlt: 'Logo',
  });
  block.content.items.at(-1).author = '';
  const reloaded = normalizeCanvasDesign(JSON.parse(JSON.stringify(design(block))));
  assert.deepEqual(validateCanvasDesign(reloaded), []);
  assert.deepEqual(reloaded.root.sections[0].children[0].content.items, block.content.items);
});

for (const quote of [undefined, '', ' \t\n ']) {
  test(`missing quote ${JSON.stringify(quote)} remains invalid with no author`, () => {
    const block = grid([{ quote }]);
    assert.deepEqual(validateBlock(block), ['Testimonial #1 requires a quote.']);
    assert.deepEqual(validateCanvasDesign(design(block))[0].errors, validateBlock(block));
    assert.ok(auditBlock(block, {}).some(i => i.rule === 'testimonial-missing-quote'));
  });
}

for (const [url, alt, label] of [
  ['avatarUrl', 'avatarAlt', 'avatar'],
  ['companyLogoUrl', 'companyLogoAlt', 'company logo'],
]) {
  for (const value of [undefined, '', ' \t ']) {
    test(`${label} still requires alt text ${JSON.stringify(value)} without an author`, () => {
      const block = grid([{ quote: 'Still valid text', [url]: '/image.png', [alt]: value }]);
      assert.deepEqual(validateBlock(block), [`Testimonial #1 ${label} requires alt text.`]);
      assert.deepEqual(validateCanvasDesign(design(block))[0].errors, validateBlock(block));
      assert.equal(auditBlock(block, {}).filter(i => i.rule === 'image-alt-missing').length, 1);
    });
  }
}

test('mixed grid reports only the existing quote and image errors with correct item numbers', () => {
  const block = grid([
    { quote: 'Unattributed' },
    { author: '', quote: '' },
    { author: 'Named', quote: 'With avatar', avatarUrl: '/avatar.png' },
    { author: ' ', quote: 'With logo', companyLogoUrl: '/logo.png' },
  ]);
  assert.deepEqual(validateBlock(block), [
    'Testimonial #2 requires a quote.',
    'Testimonial #3 avatar requires alt text.',
    'Testimonial #4 company logo requires alt text.',
  ]);
  assert.deepEqual(validateCanvasDesign(design(block))[0].errors, validateBlock(block));
});
