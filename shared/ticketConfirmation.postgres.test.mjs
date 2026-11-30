import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import { ticketConfirmation } from './ticketConfirmation.js';

test('additive complex-ticket migration preserves legacy rows and supports save/reload, duplication and removal', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'ticket-confirmation-pg-'));
  const data = path.join(root, 'data');
  const run = (command, args) => execFileSync(command, args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
  let started = false;
  try {
    run('initdb', ['-D', data, '-U', 'postgres', '-A', 'trust', '--no-locale']);
    run('pg_ctl', ['-D', data, '-l', path.join(root, 'postgres.log'), '-o', `-F -k ${root} -c listen_addresses=''`, '-w', 'start']);
    started = true;
    const sql = input => execFileSync('psql', ['-X', '-h', root, '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'], {
      input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
    }).trim();
    sql(`CREATE TABLE public.complex_event_ticket_class (
      id text PRIMARY KEY, name text, complex_event_id text, tenant_id text, linked_track_ids text[]
    );
    INSERT INTO public.complex_event_ticket_class VALUES ('legacy', 'Legacy ticket', 'event', 'tenant', '{}');`);
    const migration = readFileSync('supabase/migrations/202712040001_ticket_confirmation.sql', 'utf8');
    sql(migration);
    sql(migration);
    const load = id => JSON.parse(sql(`SELECT row_to_json(t) FROM public.complex_event_ticket_class t WHERE id='${id}';`));
    const legacy = load('legacy');
    assert.deepEqual(ticketConfirmation(legacy), ticketConfirmation());
    assert.equal(legacy.name, 'Legacy ticket');
    const explainer = 'Please confirm.\nYou are over 18.';
    sql(`UPDATE public.complex_event_ticket_class SET confirmation_explainer=E'Please confirm.\\nYou are over 18.',
      confirmation_positive_label='I am over 18', confirmation_negative_label='I am not yet 18' WHERE id='legacy';`);
    const saved = load('legacy');
    assert.equal(saved.confirmation_explainer, explainer);
    const source = readFileSync('api/complex-events/[id]/duplicate.js', 'utf8');
    const ast = ts.createSourceFile('duplicate.js', source, ts.ScriptTarget.Latest, true);
    const stripPk = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'stripPk');
    let mapper;
    const visit = node => {
      if (ts.isVariableDeclaration(node) && node.name.getText(ast) === 'tcRows') mapper = node.initializer;
      ts.forEachChild(node, visit);
    };
    visit(ast);
    assert.ok(mapper);
    const duplicate = new Function('ticketClasses', 'trackIdMap', 'newEventId', 'tenantId', 'shiftValidDays',
      `${stripPk.getText(ast)}; return ${mapper.getText(ast)};`);
    const [copy] = duplicate([saved], new Map(), 'new-event', 'tenant', days => days);
    assert.equal(copy.id, undefined);
    assert.equal(copy.complex_event_id, 'new-event');
    assert.deepEqual(ticketConfirmation(copy), ticketConfirmation(saved));
    const quote = value => `'${String(value).replaceAll("'", "''")}'`;
    const fields = ['name', 'complex_event_id', 'tenant_id', ...Object.keys(ticketConfirmation())];
    sql(`INSERT INTO public.complex_event_ticket_class (id,${fields.join(',')}) VALUES ('copy',${fields.map(key => quote(copy[key])).join(',')});`);
    assert.deepEqual(ticketConfirmation(load('copy')), ticketConfirmation(saved));
    sql(`UPDATE public.complex_event_ticket_class SET confirmation_explainer='' WHERE id='copy';`);
    assert.equal(load('copy').confirmation_explainer, '');
    assert.deepEqual(load('legacy'), saved);
  } finally {
    if (started) run('pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop']);
    rmSync(root, { recursive: true, force: true });
  }
});
