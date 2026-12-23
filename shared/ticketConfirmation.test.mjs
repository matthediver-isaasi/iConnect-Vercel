import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { ticketConfirmation, requiresTicketConfirmation, serializeTicketConfirmation, validateTicketConfirmations } from './ticketConfirmation.js';
import { duplicateTicketClass } from '../client/src/lib/duplicateTicketClass.js';

test('legacy data is optional, labels have safe defaults and text is preserved', () => {
  for (const ticket of [{}, { confirmation_explainer: null }, { confirmation_explainer: ' \n ' }]) {
    assert.equal(requiresTicketConfirmation(ticket), false);
    assert.deepEqual(ticketConfirmation(ticket), {
      confirmation_explainer: '', confirmation_positive_label: 'Confirm', confirmation_negative_label: 'Cancel',
    });
  }
  assert.equal(ticketConfirmation({ confirmation_explainer: 'First\n<img src=x onerror=alert(1)>' }).confirmation_explainer,
    'First\n<img src=x onerror=alert(1)>');
});

test('save/reload, disable and duplication retain the configured responses', () => {
  const original = { name: 'Adult', id: 'a', _confirmationEnabled: true,
    confirmation_explainer: 'Please confirm\nYou are over 18.',
    confirmation_positive_label: 'I am over 18', confirmation_negative_label: 'I am not yet 18' };
  const saved = JSON.parse(JSON.stringify(serializeTicketConfirmation(original)));
  assert.equal(requiresTicketConfirmation(saved), true);
  assert.equal(saved.confirmation_positive_label, original.confirmation_positive_label);
  const copy = duplicateTicketClass({ ...original, ...saved }, { idKey: '_localId', newId: 'b' });
  assert.deepEqual(ticketConfirmation(copy), saved);
  assert.equal(copy.id, undefined);
  assert.equal(requiresTicketConfirmation(serializeTicketConfirmation({ ...saved, _confirmationEnabled: false })), false);
  assert.equal(validateTicketConfirmations([{ _confirmationEnabled: true }]).length, 1);
  assert.equal(validateTicketConfirmations([{ ...original, confirmation_positive_label: '  ' }]).length, 1);
  assert.throws(() => serializeTicketConfirmation({ ...original, confirmation_explainer: '' }), /explanation/);
});

test('all public event projections explicitly carry confirmation configuration', () => {
  for (const path of ['api/_routes/public/event.js', 'api/_routes/public/events.js', 'api/_routes/public/complex-event.js', 'api/_routes/public/complex-events.js']) {
    const source = fs.readFileSync(path, 'utf8');
    assert.match(source, /\.\.\.ticketConfirmation\(tc\)/, path);
    // Execute the actual object projection, not a duplicate fixture projection.
    const ast = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    let projection;
    const visit = node => {
      if (ts.isObjectLiteralExpression(node) && node.properties.some(property =>
        ts.isSpreadAssignment(property) && property.expression.getText(ast) === 'ticketConfirmation(tc)')) projection = node;
      ts.forEachChild(node, visit);
    };
    visit(ast);
    assert.ok(projection, path);
    const tc = { id: 'ticket', confirmation_explainer: 'Explanation', confirmation_positive_label: 'Yes please',
      confirmation_negative_label: 'No thanks' };
    // Supply only non-financial projection dependencies; no provider or database access.
    const project = new Function('tc', 'ticketConfirmation', 'publicTicketMemberPolicy', 'normalizeValidDays',
      'max', 'soldCount', 'remaining', 'allocationCapacity', 'isUnlimited', `return (${projection.getText(ast)})`);
    assert.deepEqual(ticketConfirmation(project(tc, ticketConfirmation, () => ({}), () => [], null, 0, null, {}, true)), ticketConfirmation(tc), path);
  }
  const funnel = fs.readFileSync('api/_lib/eventFunnelPublic.js', 'utf8');
  for (const key of Object.keys(ticketConfirmation())) assert.ok(funnel.includes(key));
});

test('both schema formats and the additive migration expose matching fields', () => {
  const complex = JSON.parse(fs.readFileSync('schema/ComplexEventTicketClass.json'));
  const standard = JSON.parse(fs.readFileSync('schema/Event.json'));
  const migration = fs.readFileSync('supabase/migrations/202712040001_ticket_confirmation.sql', 'utf8');
  for (const key of Object.keys(ticketConfirmation())) {
    assert.ok(complex.properties[key]);
    assert.ok(JSON.stringify(standard).includes(`"${key}"`));
    assert.ok(migration.includes(`ADD COLUMN IF NOT EXISTS ${key} text NOT NULL DEFAULT`));
  }
  assert.doesNotMatch(migration, /\b(?:UPDATE|DELETE|DROP)\b/i);
});

test('standard event duplication copies the settings while assigning new ticket identities', () => {
  const source = fs.readFileSync('api/_routes/events/[id]/duplicate.js', 'utf8');
  const ast = ts.createSourceFile('duplicate.js', source, ts.ScriptTarget.Latest, true);
  const fn = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'rewriteTicketClasses');
  const duplicate = new Function('randomUUID', `${fn.getText(ast)}; return rewriteTicketClasses;`)(() => 'new-ticket-id');
  const ticket = { id: 'old', ...ticketConfirmation({ confirmation_explainer: 'Confirm your declaration',
    confirmation_positive_label: 'I confirm', confirmation_negative_label: 'No' }) };
  const copy = duplicate(JSON.parse(JSON.stringify({ ticket_classes: [ticket] })));
  assert.equal(copy.ticket_classes[0].id, 'new-ticket-id');
  assert.deepEqual(ticketConfirmation(copy.ticket_classes[0]), ticketConfirmation(ticket));
  assert.equal(ticket.id, 'old');
});
