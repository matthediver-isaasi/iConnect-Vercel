// Regression guard: ARIA forbids `aria-label` on a <div>/<span> with no role
// (axe: "aria-label attribute cannot be used on a div with no valid role").
//
// 1. Behavioural: the shared block-wrapper rule (resolveBlockWrapperA11yAttrs)
//    used by the editor freeform/flow stages and the public freeform/flow
//    renderers never yields a label without a name-permitting role/element,
//    keeps landmark roles, and never drops an authored label.
// 2. Static: every JSX <div>/<span> in the Canvas components that carries an
//    `aria-label` also carries a `role` (or spreads the shared helper).
//
// Run: node --test client/src/components/canvas/canvasAriaLabelRoles.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from '@babel/parser';

import {
  resolveBlockWrapperA11yAttrs,
  getSectionLandmarkTag,
  BLOCK_TYPES,
} from '../../lib/canvasDesign.js';

const here = dirname(fileURLToPath(import.meta.url));

// Mirrors tagForBlock/tagForNode in the public renderers.
function publicTag(type, role, embedded = false) {
  const landmark = embedded ? null : getSectionLandmarkTag(type, role);
  if (landmark) return landmark;
  if (type === BLOCK_TYPES.SECTION) return 'section';
  return 'div';
}
// <header>/<footer> are generic inside the stage's <main>, so they need an
// explicit role to carry a label, just like <div>/<span>.
function assertValid(tag, attrs, ctx) {
  if (attrs['aria-label'] && ['div', 'span', 'header', 'footer'].includes(tag)) {
    assert.ok(attrs.role, `${ctx}: aria-label on <${tag}> without role`);
    assert.ok(!['presentation', 'none', 'generic'].includes(attrs.role), `${ctx}: role ${attrs.role} prohibits a name`);
  }
}

const ROLES = ['', 'banner', 'navigation', 'main', 'complementary', 'contentinfo', 'region'];
const TYPES = [BLOCK_TYPES.SECTION, BLOCK_TYPES.TEXT, BLOCK_TYPES.IMAGE];

test('block wrappers never emit aria-label on a role-less div (editor + public, freeform + flow)', () => {
  for (const type of TYPES) {
    for (const role of ROLES) {
      for (const ariaLabel of ['', 'Partners']) {
        const a11y = { role, ariaLabel };
        // Editor stages (freeform + flow) and symbol previews always render a <div>.
        const editor = resolveBlockWrapperA11yAttrs(a11y);
        assertValid('div', editor, `editor ${type}/${role}/${ariaLabel}`);
        if (ariaLabel) assert.equal(editor['aria-label'], ariaLabel);
        // Public renderers (freeform + flow share tagFor* logic), normal and embedded.
        for (const embedded of [false, true]) {
          const tag = publicTag(type, role, embedded);
          const pub = resolveBlockWrapperA11yAttrs(a11y, { tag, embedded });
          assertValid(tag, pub, `public ${type}/${role}/${ariaLabel}/embedded=${embedded}`);
          if (ariaLabel) assert.equal(pub['aria-label'], ariaLabel, 'label must not be dropped');
          if (!ariaLabel) assert.equal(pub['aria-label'], undefined);
        }
      }
    }
  }
});

test('landmark roles still render as the matching element or explicit role', () => {
  // Section + banner → <header>; unlabelled needs no role attribute, but a
  // labelled one keeps role="banner" (a <header> inside <main> is generic).
  const tag = publicTag(BLOCK_TYPES.SECTION, 'banner');
  assert.equal(tag, 'header');
  assert.deepEqual(resolveBlockWrapperA11yAttrs({ role: 'banner' }, { tag }), { role: undefined, 'aria-label': undefined });
  assert.deepEqual(resolveBlockWrapperA11yAttrs({ role: 'banner', ariaLabel: 'Top' }, { tag }), { role: 'banner', 'aria-label': 'Top' });
  // Section + region → <section>, no redundant role attribute.
  const regionTag = publicTag(BLOCK_TYPES.SECTION, 'region');
  assert.equal(regionTag, 'section');
  assert.deepEqual(resolveBlockWrapperA11yAttrs({ role: 'region', ariaLabel: 'X' }, { tag: regionTag }), { role: undefined, 'aria-label': 'X' });
  // Section + main → <section role="main"> (block-level <main> is never emitted).
  const mainTag = publicTag(BLOCK_TYPES.SECTION, 'main');
  assert.equal(mainTag, 'section');
  assert.equal(resolveBlockWrapperA11yAttrs({ role: 'main' }, { tag: mainTag }).role, 'main');
  // Non-section with a landmark role keeps it as an attribute.
  assert.equal(resolveBlockWrapperA11yAttrs({ role: 'navigation', ariaLabel: 'Menu' }).role, 'navigation');
  // Editor keeps the authored role on its <div>.
  assert.equal(resolveBlockWrapperA11yAttrs({ role: 'region', ariaLabel: 'X' }).role, 'region');
  // Label without role → neutral group role.
  assert.deepEqual(resolveBlockWrapperA11yAttrs({ ariaLabel: 'Partners' }), { role: 'group', 'aria-label': 'Partners' });
  // No label, no role → nothing.
  assert.deepEqual(resolveBlockWrapperA11yAttrs({}), { role: undefined, 'aria-label': undefined });
  // Embedded renders never emit landmark roles.
  assert.equal(resolveBlockWrapperA11yAttrs({ role: 'banner' }, { embedded: true }).role, undefined);
  assert.equal(resolveBlockWrapperA11yAttrs({ role: 'banner', ariaLabel: 'X' }, { embedded: true }).role, 'group');
});

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.jsx$/.test(name) && !/\.test\.jsx$/.test(name)) out.push(full);
  }
  return out;
}

function visit(node, fn) {
  if (!node || typeof node.type !== 'string') return;
  fn(node);
  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'start' || key === 'end') continue;
    const v = node[key];
    if (Array.isArray(v)) v.forEach((c) => c && typeof c === 'object' && visit(c, fn));
    else if (v && typeof v === 'object') visit(v, fn);
  }
}

test('no Canvas JSX <div>/<span> carries aria-label without a role', () => {
  const offenders = [];
  for (const file of walk(here)) {
    const src = readFileSync(file, 'utf8');
    const ast = parse(src, { sourceType: 'module', plugins: ['jsx'], errorRecovery: true });
    visit(ast.program, (node) => {
      if (node.type !== 'JSXOpeningElement') return;
      const name = node.name?.type === 'JSXIdentifier' ? node.name.name : null;
      if (name !== 'div' && name !== 'span') return;
      const attrs = node.attributes || [];
      const has = (n) => attrs.some((a) => a.type === 'JSXAttribute' && a.name?.name === n);
      if (!has('aria-label')) return;
      if (has('role')) return;
      // Spreads of the shared helper resolve role + label together.
      const spreadsHelper = attrs.some((a) => a.type === 'JSXSpreadAttribute'
        && src.slice(a.start, a.end).includes('resolveBlockWrapperA11yAttrs'));
      if (spreadsHelper) return;
      offenders.push(`${relative(here, file)}:${node.loc.start.line}`);
    });
  }
  assert.deepEqual(offenders, [], `aria-label on role-less div/span:\n${offenders.join('\n')}`);
});
