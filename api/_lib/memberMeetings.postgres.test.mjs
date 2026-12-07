import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';

const uuid = n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const id = n => `'${uuid(n)}'`;
const literal = value => `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`;
test('manual CRM meetings use atomic private persistence and permanent conversion receipts', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'crm-meetings-'));
  const data = join(dir, 'db'), socket = join(dir, 'socket');
  mkdirSync(socket);
  const run = (cmd, args, input) => {
    const result = spawnSync(cmd, args, { input, encoding: 'utf8' });
    if (result.status !== 0) throw new Error(result.stderr || 'Command failed');
    return result.stdout.trim();
  };
  const args = ['-h', socket, '-p', '55479', '-U', 'postgres', '-d', 'postgres', '-XAtq', '-v', 'ON_ERROR_STOP=1'];
  const sql = q => run('psql', args, q);
  const service = q => sql(`SET ROLE service_role; ${q}`);
  const payload = (extra = {}) => ({ memberId: uuid(3), attendeeIds: [uuid(3), uuid(4)], format: 'online',
    location: '', localTime: '2026-07-02T09:30', timezone: 'Europe/London', notes: 'PRIVATE MEETING NOTES',
    actions: ['Send the public action summary', 'Second action'], ...extra });
  const createQuery = (request = 10, extra = {}) =>
    `SELECT record_crm_member_meeting(${id(1)},'member',${id(2)},'Actual Recorder',${id(request)},${literal(payload(extra))})`;
  const convertQuery = (action, board = 40, list = 41) =>
    `SELECT convert_crm_meeting_action(${id(1)},${id(3)},'${action}',${id(5)},${board ? id(board) : 'NULL'},${list ? id(list) : 'NULL'},'Follow-up board','To do')`;
  const count = table => Number(sql(`SELECT count(*) FROM ${table}`));
  let started = false, meeting, actions;
  try {
    run('initdb', ['-D', data, '-A', 'trust', '-U', 'postgres', '--no-locale', '--encoding=UTF8']);
    run('pg_ctl', ['-D', data, '-l', join(dir, 'log'), '-o', `-F -k ${socket} -p 55479 -c listen_addresses=''`, '-w', 'start']);
    started = true;
    sql(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
      CREATE TABLE tenant(id uuid PRIMARY KEY);
      CREATE TABLE member(id uuid PRIMARY KEY,tenant_id uuid NOT NULL REFERENCES tenant(id),first_name text,last_name text,email text);
      INSERT INTO tenant VALUES(${id(1)}),(${id(99)});
      INSERT INTO member VALUES(${id(2)},${id(1)},'Actual','Recorder','recorder@example.invalid'),
        (${id(3)},${id(1)},'First','Attendee','first@example.invalid'),(${id(4)},${id(1)},'Other','Attendee','other@example.invalid'),
        (${id(98)},${id(99)},'Foreign','Person','foreign@example.invalid');`);
    // Use the actual Projects table definitions and ownership trigger, without
    // replaying unrelated historical migrations or contacting any provider.
    const projects = readFileSync('scripts/migrations/add-project-management.sql', 'utf8');
    sql(projects.slice(0, projects.indexOf('-- Card Labels')));
    sql(`CREATE TABLE project_card_activity(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),card_id uuid REFERENCES project_card(id) ON DELETE CASCADE,
      identity_id uuid,action_type text,action_data jsonb);
      INSERT INTO project_board(id,tenant_id,name,created_by) VALUES(${id(40)},${id(1)},'Existing',${id(5)}),
        (${id(42)},${id(99)},'Foreign',${id(6)});
      INSERT INTO project_board_member(board_id,identity_id,role) VALUES(${id(40)},${id(5)},'member'),(${id(42)},${id(5)},'owner');
      INSERT INTO project_list(id,board_id,name) VALUES(${id(41)},${id(40)},'To do'),(${id(43)},${id(42)},'Foreign');`);
    sql(readFileSync('supabase/migrations/202702060001_project_board_ownership.sql', 'utf8'));
    sql(readFileSync('supabase/migrations/202712280001_member_meetings.sql', 'utf8'));

    await t.test('shared record, separate creator and timezone round trip', () => {
      meeting = JSON.parse(service(createQuery())).meetingId;
      assert.equal(count('crm_member_meeting'), 1); assert.equal(count('crm_member_meeting_attendee'), 2);
      const first = JSON.parse(service(`SELECT list_crm_member_meetings(${id(1)},${id(3)})`)).meetings[0];
      const other = JSON.parse(service(`SELECT list_crm_member_meetings(${id(1)},${id(4)})`)).meetings[0];
      assert.equal(first.id, other.id); assert.equal(first.created_by_name, 'Actual Recorder');
      assert.equal(new Date(first.occurred_at).toISOString(), '2026-07-02T08:30:00.000Z');
      assert.equal(first.local_time, '2026-07-02T09:30:00'); assert.equal(first.timezone, 'Europe/London');
      assert.ok(!first.attendees.some(a => a.id === uuid(2)));
      assert.equal(first.created_by_id, undefined); assert.equal(first.request_payload, undefined);
      actions = first.actions;
      assert.equal(JSON.parse(service(`SELECT list_crm_member_meetings(${id(99)},${id(3)})`)).meetings.length, 0);
    });
    await t.test('retry is one meeting; changed payload conflicts; failures roll back all children', () => {
      assert.equal(JSON.parse(service(createQuery())).meetingId, meeting);
      assert.throws(() => service(createQuery(10, { notes: 'Different' })), /different meeting/);
      for (const extra of [{ attendeeIds: [uuid(3), uuid(98)] }, { attendeeIds: [uuid(3), uuid(3)] },
        { format: 'in_person', location: null }, { notes: '' }, { actions: [''] },
        { localTime: '2026-03-29T01:30' }, { timezone: 'Moon/Sea' }, { localTime: '2099-01-01T09:00' }]) {
        assert.throws(() => service(createQuery(11, extra)));
        assert.equal(count('crm_member_meeting'), 1); assert.equal(count('crm_member_meeting_action'), 2);
      }
      service(createQuery(12, { format: 'in_person', location: 'HQ', actions: [] }));
      assert.equal(count('crm_member_meeting'), 2);
    });
    await t.test('stable keyset pages retain shared order for timestamp ties', () => {
      for (let n = 100; n < 124; n++) service(createQuery(n));
      let cursor = null; const seen = [];
      do {
        const page = JSON.parse(service(`SELECT list_crm_member_meetings(${id(1)},${id(3)},${cursor ? literal(cursor) : 'NULL'})`));
        assert.ok(page.meetings.length <= 20); seen.push(...page.meetings.map(m => m.id)); cursor = page.nextCursor;
      } while (cursor);
      assert.equal(seen.length, 26); assert.equal(new Set(seen).size, 26);
      const target = JSON.parse(service(`SELECT list_crm_member_meetings(${id(1)},${id(3)},NULL,'${meeting}')`));
      assert.equal(target.meetings.length, 1); assert.equal(target.meetings[0].id, meeting);
      assert.equal(JSON.parse(service(`SELECT list_crm_member_meetings(${id(99)},${id(3)},NULL,'${meeting}')`)).meetings.length, 0);
    });
    await t.test('concurrent first saves serialize their shared request key', async () => {
      const before = count('crm_member_meeting');
      const execute = promisify(execFile);
      const command = `SET ROLE service_role; ${createQuery(999)};`;
      const results = await Promise.all(Array.from({ length: 4 }, () => execute('psql', [...args, '-c', command])));
      assert.equal(new Set(results.map(r => JSON.parse(r.stdout.trim()).meetingId)).size, 1);
      assert.equal(count('crm_member_meeting'), before + 1);
    });
    await t.test('direct tables and creator fields are not writable; public RPC execution denied', () => {
      for (const role of ['anon', 'authenticated']) {
        assert.throws(() => sql(`SET ROLE ${role}; SELECT * FROM crm_member_meeting`), /permission denied/);
        assert.throws(() => sql(`SET ROLE ${role}; ${createQuery(999)}`), /permission denied/);
        assert.throws(() => sql(`SET ROLE ${role}; SELECT list_crm_member_meetings(${id(1)},${id(3)})`), /permission denied/);
      }
      assert.throws(() => service(`UPDATE crm_member_meeting SET created_by_name='Forged' WHERE id='${meeting}'`), /permission denied/);
      assert.throws(() => sql(`UPDATE crm_member_meeting SET created_by_name='Forged' WHERE id='${meeting}'`), /immutable/);
      assert.throws(() => sql(`UPDATE crm_member_meeting_attendee SET name='Forged' WHERE meeting_id='${meeting}'`), /immutable/);
    });
    await t.test('viewer, foreign board, wrong list and missing source attendee cannot convert', () => {
      sql(`UPDATE project_board_member SET role='viewer' WHERE board_id=${id(40)}`);
      assert.throws(() => service(convertQuery(actions[0].id)), /Writable/);
      sql(`UPDATE project_board_member SET role='member' WHERE board_id=${id(40)}`);
      assert.throws(() => service(convertQuery(actions[0].id, 42, 43)), /Board is unavailable/);
      assert.throws(() => service(convertQuery(actions[0].id, 40, 43)), /List is unavailable/);
      assert.throws(() => service(convertQuery(actions[0].id).replace(`,${id(3)},`, `,${id(2)},`)), /not found/);
      assert.equal(count('project_card'), 0);
    });
    await t.test('concurrent new-board conversion makes exactly one board, owner, list and task', async () => {
      const before = count('project_board');
      const execute = promisify(execFile);
      const command = `SET ROLE service_role; ${convertQuery(actions[0].id, null, null)};`;
      const result = await Promise.all(Array.from({ length: 5 }, () => execute('psql', [...args, '-c', command])));
      const receipts = result.map(r => JSON.parse(r.stdout.trim()));
      assert.equal(new Set(receipts.map(r => r.cardId)).size, 1);
      assert.equal(count('project_board'), before + 1); assert.equal(count('project_card'), 1);
      const created = receipts.find(r => r.card);
      assert.equal(sql(`SELECT role FROM project_board_member WHERE board_id='${created.boardId}' AND identity_id=${id(5)}`), 'owner');
      assert.equal(sql(`SELECT count(*) FROM project_board_member WHERE board_id='${created.boardId}'`), '1');
      assert.equal(sql(`SELECT count(*) FROM project_list WHERE board_id='${created.boardId}'`), '1');
      assert.ok(!created.card.description.includes('PRIVATE'));
      assert.ok(created.card.description.includes(`/members/${uuid(3)}?tab=communications&meeting=${meeting}`));
      assert.equal(created.card.settings.crm_meeting_source.meeting_id, meeting);
      assert.equal(created.card.created_by, uuid(5));
    });
    await t.test('existing list conversion and deleted card/board retain permanent receipt', () => {
      const converted = JSON.parse(service(convertQuery(actions[1].id)));
      assert.equal(converted.boardId, uuid(40)); assert.equal(count('project_card'), 2);
      sql(`DELETE FROM project_card WHERE id='${converted.cardId}'`);
      const retry = JSON.parse(service(convertQuery(actions[1].id, null, null)));
      assert.equal(retry.cardId, converted.cardId); assert.equal(retry.alreadyCreated, true);
      assert.equal(count('project_card'), 1);
      sql(`DELETE FROM project_board WHERE id=${id(40)}`);
      assert.equal(JSON.parse(service(convertQuery(actions[1].id))).cardId, converted.cardId);
      assert.equal(count('project_board'), 2);
    });
    await t.test('failed task insert rolls back new board/list and leaves original action retryable', () => {
      const a = JSON.parse(service(`SELECT list_crm_member_meetings(${id(1)},${id(3)})`)).meetings.find(m => m.actions.length)?.actions[0];
      const before = count('project_board');
      sql(`CREATE FUNCTION reject_test_card() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'Synthetic task failure'; END$$;
        CREATE TRIGGER reject_test_card BEFORE INSERT ON project_card FOR EACH ROW EXECUTE FUNCTION reject_test_card();`);
      assert.throws(() => service(convertQuery(a.id, null, null)), /Synthetic task failure/);
      assert.equal(count('project_board'), before);
      assert.equal(sql(`SELECT task_created_at IS NULL FROM crm_member_meeting_action WHERE id='${a.id}'`), 't');
      sql('DROP TRIGGER reject_test_card ON project_card');
      assert.ok(JSON.parse(service(convertQuery(a.id, null, null))).cardId);
    });
  } finally {
    if (started) run('pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop']);
    rmSync(dir, { recursive: true, force: true });
  }
});
