import test from 'node:test';
import assert from 'node:assert/strict';
import { planImport, compareAndSwapFilters, importSummary } from './lib/bnms-invoice-address-import.mjs';
import { keys, TENANT } from './lib/bnms-invoice-address-preview.mjs';
const id='00000000-0000-0000-0000-000000000001';
const address=(value=null)=>Object.fromEntries(keys.map(k=>[k,value]));
const owner={id,tenant_id:TENANT,role_id:'guest'};
const source=(proposed)=>[{memberId:id,sourceRow:2,proposed,errors:[]}];
const target=(fields)=>[{owner_id:id,owner_type:'member',tenant_id:TENANT,...address(),...fields}];
test('complete source adds address; incomplete source without existing values is excluded',()=>{
  const proposed={...address('new'),invoicing_address_line2:null};
  let rows=planImport(source(proposed),[owner],[]);
  assert.equal(rows[0].selected,true); assert.equal(rows[0].after.invoicing_address_line2,null);
  rows=planImport(source({...proposed,invoicing_city:null}),[owner],[]);
  assert.equal(rows[0].selected,false);
});
test('partials are included and every blank source preserves the exact stored value',()=>{
  for(const blank of [null,'','   ']){
    const proposed={...address(blank),invoicing_address_line1:'Replacement'};
    const rows=planImport(source(proposed),[owner],target(address('Existing')));
    assert.equal(rows[0].selected,true); assert.equal(rows[0].complete,false);
    assert.equal(rows[0].after.invoicing_address_line1,'Replacement');
    for(const k of keys.filter(k=>k!=='invoicing_address_line1')) assert.equal(rows[0].after[k],'Existing');
    assert.equal(importSummary(rows).clearedPopulatedFields,0);
    assert.equal(importSummary(rows).preservedPopulatedFields,5);
  }
});
test('complete and partial selection is a union, not duplicate imports; guests retained',()=>{
  const rows=planImport(source(address('New')),[owner],target({invoicing_city:'Old'}));
  assert.equal(importSummary(rows).selected,1); assert.equal(importSummary(rows).existingPartial,1);
});
test('missing, cross-tenant, ambiguous owners and invalid sources fail closed',()=>{
  const input=source(address('x'));
  assert.throws(()=>planImport(input,[],[]));
  assert.throws(()=>planImport(input,[{...owner,tenant_id:null}],[]));
  assert.throws(()=>planImport(input,[owner,owner],[]));
  assert.throws(()=>planImport(input,[owner],target({tenant_id:'other'})));
  assert.throws(()=>planImport([...input,...input],[owner],[]));
  assert.throws(()=>planImport([{...input[0],errors:['invalid']}],[owner],[]));
});
test('CAS filters preserve null/empty distinction and encode punctuation safely',()=>{
  const rows=planImport(source(address('New')),[owner],target({invoicing_city:'A&B, "Town"',invoicing_region:''}));
  const params=compareAndSwapFilters(rows[0]);
  assert.equal(params.get('invoicing_city'),'eq.A&B, "Town"');
  assert.equal(params.get('invoicing_region'),'eq.');
  assert.equal(params.get('invoicing_country'),'is.null');
  assert.equal(new URLSearchParams(params.toString()).get('invoicing_city'),'eq.A&B, "Town"');
});
