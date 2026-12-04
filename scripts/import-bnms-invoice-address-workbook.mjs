// Owner-authorized one-off import. No app/provider imports or schema changes.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile, chmod } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { parseSource, digest, SOURCE_HASH, keys, TENANT, pick } from './lib/bnms-invoice-address-preview.mjs';
import { planImport, compareAndSwapFilters, importSummary } from './lib/bnms-invoice-address-import.mjs';

const PROJECT = 'lvmzliemqnieeoruhkik';
const SOURCE = 'attached_assets/BNMS_Missing_Invoice_Address_Import_1796380599469.xlsx';
const [mode, dir] = process.argv.slice(2);
assert.ok(['prepare', 'apply', 'verify'].includes(mode));
assert.match(dir || '', /^generated-artifacts\/bnms-address-import-[a-zA-Z0-9-]+$/);
assert.equal(process.argv.length, 4);
for (const path of [SOURCE, `${dir}/plan.json`]) execFileSync('git', ['check-ignore', '-q', path]);
assert.equal(execFileSync('git', ['ls-files', '--', SOURCE], {encoding:'utf8'}).trim(), '', 'Private source is tracked');
const base = new URL(process.env.DEST_SUPABASE_URL);
assert.equal(base.protocol, 'https:');
assert.equal(base.hostname, `${PROJECT}.supabase.co`, 'Wrong destination');
assert.ok(process.env.DEST_SUPABASE_KEY, 'Destination credential required');
const columns = `tenant_id,owner_type,owner_id,${keys.join(',')}`;
const save = async (name, data) => {
  await writeFile(`${dir}/${name}`, JSON.stringify(data), {mode:0o600, flag:'wx'});
  await chmod(`${dir}/${name}`, 0o400);
};
let serial = 0;
async function request(table, params, method = 'GET', body, extra = '') {
  assert.ok(['tenant', 'member', 'invoicing_address_private'].includes(table));
  if (method !== 'GET') {
    assert.equal(mode, 'apply', 'Writes require explicit apply');
    assert.equal(table, 'invoicing_address_private', 'Only protected addresses writable');
    assert.ok(['POST', 'PATCH'].includes(method), 'Deletes forbidden');
  }
  const url = new URL(`/rest/v1/${table}`, base);
  url.search = params.toString();
  const response = await fetch(url, {method, redirect:'error', signal:AbortSignal.timeout(60000),
    headers:{apikey:process.env.DEST_SUPABASE_KEY, Authorization:`Bearer ${process.env.DEST_SUPABASE_KEY}`,
      'Content-Type':'application/json', Prefer:`count=exact,return=representation${extra}`},
    ...(body ? {body:JSON.stringify(body)} : {})});
  if (!response.ok) throw new Error(`Destination ${method} failed: HTTP ${response.status}`); // Never log provider bodies/PII.
  const result = await response.json();
  assert.ok(Array.isArray(result), 'Unexpected REST response');
  if (method === 'GET') {
    const count = response.headers.get('content-range')?.split('/')[1];
    assert.notEqual(count, '*', 'Exact count missing');
    assert.equal(Number(count), result.length, 'Truncated destination read');
  }
  return result;
}
async function capture(ids) {
  const tenant = await request('tenant', new URLSearchParams({id:`eq.${TENANT}`,select:'id,name,slug'}));
  assert.deepEqual(tenant, [{id:TENANT,name:'BNMS',slug:'bnms'}]);
  const members = [], addresses = [];
  for (let i=0;i<ids.length;i+=200) {
    const batch = ids.slice(i,i+200);
    assert.ok(batch.every(id => /^[0-9a-f-]{36}$/.test(id)));
    const filter = `in.(${batch.join(',')})`;
    members.push(...await request('member',new URLSearchParams({id:filter,select:'id,tenant_id,organization_id,role_id,status',limit:'200'})));
    addresses.push(...await request('invoicing_address_private',new URLSearchParams({owner_id:filter,select:columns,limit:'200'})));
  }
  assert.equal(members.length,ids.length);
  assert.equal(new Set(members.map(m=>m.id)).size,ids.length);
  return {project:PROJECT,tenant:tenant[0],capturedAt:new Date().toISOString(),members,addresses};
}

try {
  const bytes = await readFile(SOURCE), source = await parseSource(bytes);
  assert.equal(digest(bytes),SOURCE_HASH);
  assert.equal(source.length,1979);
  const ids = source.map(r=>r.memberId);
  if (mode === 'prepare') {
    await mkdir(dir,{mode:0o700});
    const snapshot = await capture(ids);
    const rows = planImport(source,snapshot.members,snapshot.addresses);
    const summary = importSummary(rows);
    assert.equal(summary.existingPartial,142,'Existing-address cohort changed: review fresh counts before writing');
    assert.equal(summary.completeSource,1900);
    assert.equal(summary.clearedPopulatedFields,0);
    const plan = {version:1,project:PROJECT,tenant:TENANT,sourceHash:SOURCE_HASH,
      approval:'Start again from spreadsheet; all 142 existing/partials plus complete sources. Never clear stored values.',
      snapshot,rows,summary};
    await save('plan.json',plan);
    await save('pin.json',{sha256:digest(JSON.stringify(plan))});
    console.log(JSON.stringify({mode,project:PROJECT,...summary,noWrites:true}));
  } else {
    const planBytes = await readFile(`${dir}/plan.json`);
    const pin = JSON.parse(await readFile(`${dir}/pin.json`,'utf8'));
    assert.equal(digest(planBytes),pin.sha256);
    const plan = JSON.parse(planBytes);
    assert.equal(plan.project,PROJECT); assert.equal(plan.tenant,TENANT); assert.equal(plan.sourceHash,SOURCE_HASH);
    assert.deepEqual(plan.rows,planImport(source,plan.snapshot.members,plan.snapshot.addresses));
    const selected = plan.rows.filter(r=>r.selected);
    if (mode === 'apply') {
      // Fail before writing anything if any owner or address changed since preparation.
      const fresh = await capture(ids);
      for (const row of plan.rows) {
        assert.deepEqual(fresh.members.find(m=>m.id===row.memberId),row.owner,'Member changed since preparation');
        const saved = fresh.addresses.filter(a=>a.owner_id===row.memberId);
        assert.equal(saved.length,row.targetPresent?1:0,'Target presence changed');
        assert.deepEqual(pick(saved[0]),row.before,'Address changed since preparation');
      }
      await save('apply-start.json',{at:new Date().toISOString(),planHash:pin.sha256});
      // Each REST write is atomic. Existing rows have all six before-values as CAS
      // filters. Inserts ignore conflicts; never overwrite a concurrently created row.
      // The installed owner-validation trigger locks and verifies the BNMS owner.
      const additions = selected.filter(r=>!r.targetPresent);
      for (let i=0;i<additions.length;i+=100) {
        const batch = additions.slice(i,i+100);
        await save(`intent-${++serial}.json`,{memberIds:batch.map(r=>r.memberId),kind:'insert'});
        const returned = await request('invoicing_address_private',
          new URLSearchParams({on_conflict:'tenant_id,owner_type,owner_id',select:columns}), 'POST',
          batch.map(r=>({tenant_id:TENANT,owner_type:'member',owner_id:r.memberId,...r.after})), ',resolution=ignore-duplicates');
        await save(`result-${serial}.json`,returned);
        assert.equal(returned.length,batch.length,'Concurrent creation detected; import stopped');
        for (const row of batch) assert.deepEqual(pick(returned.find(r=>r.owner_id===row.memberId)),row.after);
      }
      for (const row of selected.filter(r=>r.targetPresent && keys.some(k=>r.before[k]!==r.after[k]))) {
        await save(`intent-${++serial}.json`,{memberId:row.memberId,kind:'patch'});
        const params = compareAndSwapFilters(row); params.set('select',columns);
        const returned = await request('invoicing_address_private',params,'PATCH',row.patch);
        await save(`result-${serial}.json`,returned);
        assert.equal(returned.length,1,'Concurrent address edit detected; import stopped');
        assert.deepEqual(pick(returned[0]),row.after);
      }
    }
    const final = await capture(ids);
    let verified = 0;
    for (const row of plan.rows) {
      assert.deepEqual(final.members.find(m=>m.id===row.memberId),row.owner,'Member changed');
      const saved = final.addresses.filter(a=>a.owner_id===row.memberId);
      assert.equal(saved.length,row.selected?1:row.targetPresent?1:0);
      assert.deepEqual(pick(saved[0]),row.selected?row.after:row.before,'Final address mismatch');
      if(row.selected) verified++;
    }
    await save(`${mode}-verification.json`,{at:new Date().toISOString(),project:PROJECT,planHash:pin.sha256,
      summary:plan.summary,verified,excludedUnchanged:plan.rows.length-verified,final,
      noClears:true,noProviders:true,noEmails:true,noSchemaChanges:true});
    console.log(JSON.stringify({mode,project:PROJECT,...plan.summary,verified,excludedUnchanged:plan.rows.length-verified}));
  }
} catch(error) {
  await save(`failure-${mode}-${Date.now()}.json`,{name:error.name,message:error.message}).catch(()=>{});
  console.error(`Import ${mode} stopped. No automatic retries. See restricted evidence; do not blindly rerun apply.`);
  process.exitCode=1;
}
