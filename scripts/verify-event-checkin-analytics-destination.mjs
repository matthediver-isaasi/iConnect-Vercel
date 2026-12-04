// Catalog-only preflight. Never installs migrations or reads attendee records.
import { connectDestination } from './lib/member-index-destination.mjs';

const db = await connectDestination();
try {
  await db.query('BEGIN READ ONLY');
  await db.query("SET LOCAL statement_timeout='10s'");
  const columns = await db.query(`SELECT table_name,column_name,data_type
    FROM information_schema.columns WHERE table_schema='public'
    AND table_name=ANY($1::text[])
    AND column_name=ANY($2::text[]) ORDER BY table_name,ordinal_position`, [
    ['event','booking','complex_event','complex_event_booking','complex_event_session',
      'complex_event_session_checkin','tenant_user','tenant_identity','tenant_membership','member'],
    ['id','tenant_id','event_id','complex_event_id','booking_id','session_id','status',
      'is_online','is_complex','checked_in_at','checked_in_by','check_in_reversed_at',
      'first_name','last_name','identity_id'],
  ]);
  const rpc = await db.query(`SELECT p.oid::regprocedure::text AS signature
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname='event_checkin_analytics'`);
  await db.query('ROLLBACK');
  console.log(JSON.stringify({ database: 'DEST lvmzliemqnieeoruhkik', mode: 'catalog-only read-only',
    columns: columns.rows, analyticsFunctions: rpc.rows }, null, 2));
} finally {
  await db.end();
}
