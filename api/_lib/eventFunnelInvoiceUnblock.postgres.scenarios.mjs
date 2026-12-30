import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {processEventInvoiceRecovery,EventInvoiceRecoveryError} from './eventInvoiceRecovery.js';
import {funnelInvoiceRecoveryDatabase} from './eventFunnelInvoiceDelivery.js';

export async function exerciseFunnelInvoiceUnblock({db,sql}) {
  // Only the pieces of ordinary invoice recovery that the health check reads.
  await db.query(`CREATE TABLE IF NOT EXISTS event_invoice_recovery(tenant_id uuid,source text,booking_group_reference text,
    connection_id text,status text,next_attempt_at timestamptz,lease_expires_at timestamptz);
    CREATE TABLE IF NOT EXISTS event_invoice_recovery_monitor(singleton boolean,last_success_at timestamptz);
    DELETE FROM event_invoice_recovery_monitor; INSERT INTO event_invoice_recovery_monitor VALUES(true,now());
    CREATE OR REPLACE FUNCTION event_invoice_recovery_eligible(b jsonb) RETURNS boolean LANGUAGE sql AS 'SELECT false';`);
  await db.query(await sql('202802020001_event_funnel_invoice_unblock.sql'));
  const version=(await db.query('SELECT tenant_id,id FROM event_funnel_version LIMIT 1')).rows[0];
  const tenant=version.tenant_id;

  async function makeOrder(method,prepared,verified=null) {
    const session=randomUUID(),order=randomUUID(),intent=verified?.id || null;
    await db.query(`INSERT INTO event_funnel_session(id,tenant_id,version_id,access_expires_at,retain_until,guest_capability_hash)
      VALUES($1,$2,$3,now()+interval '1 day',now()+interval '7 days',$4)`,[session,tenant,version.id,'a'.repeat(64)]);
    await db.query(`INSERT INTO event_funnel_order(id,tenant_id,session_id,session_revision,version_id,state,payment_method,
      currency,payable_minor,snapshot,payment_intent_id,verified_payment,created_at)
      VALUES($1,$2,$3,1,$4,'confirmed',$5,'GBP',5000,$6,$7,$8,now()-interval '2 hours')`,
    [order,tenant,session,version.id,method,{paymentAuthority:{mode:'live'},purchaser:{first_name:'Fixture'}},intent,verified]);
    const key=`event-funnel-invoice:${order}:all`,booking=randomUUID(),event=randomUUID();
    await db.query(`INSERT INTO event_funnel_order_booking(tenant_id,order_id,booking_source,booking_id,event_id,node_id,ticket_id,
      places,gross_minor,payable_minor) VALUES($1,$2,'booking',$3,$4,'n','t',1,5000,5000)`,[tenant,order,booking,event]);
    await db.query('INSERT INTO event_funnel_invoice_preparation VALUES($1,$2,$3)',[tenant,order,JSON.stringify([{
      ...prepared,key,events:[{bookingSource:'booking',bookingIds:[booking]}]}])]);
    await db.query(`INSERT INTO event_funnel_delivery(tenant_id,order_id,kind,evidence) VALUES($1,$2,'invoices','{}')
      ON CONFLICT(tenant_id,order_id,kind) DO UPDATE SET state='pending'`,[tenant,order]);
    return {order,key,booking};
  }
  const lease=async order=>(await db.query(`UPDATE event_funnel_delivery SET state='running',lease_token=gen_random_uuid(),
    lease_until=now()+interval '2 minutes' WHERE tenant_id=$1 AND order_id=$2 AND kind='invoices' RETURNING lease_token`,
  [tenant,order])).rows[0].lease_token;
  const enqueue=async order=>db.query('SELECT event_funnel_invoice_enqueue($1,$2,$3)',[tenant,order,await lease(order)]);
  const release=order=>db.query(`UPDATE event_funnel_delivery SET state='needs_review',lease_token=NULL,lease_until=NULL
    WHERE tenant_id=$1 AND order_id=$2 AND kind='invoices'`,[tenant,order]);
  const work=async order=>(await db.query('SELECT * FROM event_funnel_invoice_work WHERE order_id=$1',[order])).rows[0];
  const issues=async()=>(await db.query('SELECT event_funnel_invoice_issues($1) r',[tenant])).rows[0].r;
  const health=async()=>(await db.query('SELECT event_invoice_recovery_health() r')).rows[0].r;

  const snapshot={version:1,bookingContractVersion:2,contact:{name:'Fixture buyer'},currency:'GBP',amount:50,paymentMethod:'invoice',
    provider:{connectionId:'fixture-unblock',xeroTenantId:'fixture-unblock-company'},
    invoice:{Type:'ACCREC',Status:'AUTHORISED',Contact:{Name:'Fixture buyer'},CurrencyCode:'GBP',Date:'2026-11-23',
      DueDate:'2026-12-23',LineAmountTypes:'Inclusive',
      LineItems:[{Description:'Allocation',Quantity:1,UnitAmount:50,AccountCode:'200',TaxType:'NONE',TaxAmount:0}]}};
  const account=await makeOrder('account',{provider:'xero',status:'pending',snapshot});
  await enqueue(account.order);
  await release(account.order);

  const adapter={rpc:async(name,args)=>{
    assert.equal(name,'event_funnel_invoice_operation');
    try {return {data:(await db.query('SELECT event_funnel_invoice_operation($1,$2) r',[args.p_action,JSON.stringify(args.p_args)])).rows[0].r};}
    catch(error) {return {error};}
  }};
  let behaviour;
  const run=async(options={})=>{
    await db.query(`UPDATE event_funnel_invoice_work SET next_attempt_at=now()-interval '1 second' WHERE order_id=$1`,[account.order]);
    return processEventInvoiceRecovery({db:funnelInvoiceRecoveryDatabase(adapter),tenantId:tenant,source:'event_funnel',
      bookingGroupReference:account.key,providerFactory:async()=>behaviour,...options});
  };
  const provider=overrides=>({findInvoices:async()=>[],findPayments:async()=>[],validateInvoice(){},...overrides});

  // Too little time left: no write is marked at all.
  behaviour=provider({createInvoice:async()=>assert.fail('must not write')});
  assert.equal((await run({deadlineAt:Date.now()+3000})).status,'retry');
  assert.equal((await work(account.order)).invoice_write_started_at,null);
  assert.equal((await work(account.order)).first_reason_code,'time_budget');
  // Marked, but the provider proves nothing was sent: marker released.
  behaviour=provider({writeSent:()=>false,createInvoice:async()=>{throw new EventInvoiceRecoveryError('time_budget',{retry:true});}});
  assert.equal((await run()).status,'retry');
  assert.equal((await work(account.order)).invoice_write_started_at,null);
  // Possibly received: marker kept and never re-created.
  behaviour=provider({writeSent:()=>true,createInvoice:async()=>{throw new EventInvoiceRecoveryError('transport_ambiguous',{retry:true});}});
  assert.equal((await run()).status,'retry');
  assert.ok((await work(account.order)).invoice_write_started_at);
  behaviour=provider({createInvoice:async()=>assert.fail('must never re-create')});
  assert.equal((await run()).status,'needs_review');
  let row=await work(account.order);
  assert.equal(row.reason_code,'invoice_creation_ambiguous');
  assert.equal(row.first_reason_code,'time_budget');
  await release(account.order);

  await db.query('SET ROLE service_role');
  let listed=(await issues()).find(item=>item.orderId===account.order);
  assert.equal(listed.invoices[0].retryable,false);
  assert.equal((await db.query('SELECT event_funnel_invoice_retry($1,$2,$3) r',[tenant,row.id,'admin'])).rows[0].r,false);
  await assert.rejects(db.query('SELECT event_funnel_invoice_reopen($1,$2,$3)',[tenant,account.order,'approved by owner']),{code:'42501'});
  await db.query('RESET ROLE');
  assert.equal((await health()).healthy,false);
  await assert.rejects(db.query('SELECT event_funnel_invoice_reopen($1,$2,$3)',[tenant,account.order,'']),/approval required/);
  assert.equal((await db.query('SELECT event_funnel_invoice_reopen($1,$2,$3) r',[tenant,account.order,'owner approved, Xero checked'])).rows[0].r,1);
  assert.equal((await work(account.order)).invoice_write_started_at,null);

  // Contact conflict: readable detail, then an administrator retry.
  behaviour=provider({prepareInvoice:async()=>{throw new EventInvoiceRecoveryError('invoice_customer_identity_unverified',
    {detail:'Two contacts match.'});},createInvoice:async()=>assert.fail('blocked before write')});
  assert.equal((await run()).status,'needs_review');
  await release(account.order);
  row=await work(account.order);
  assert.equal(row.reason_detail,'Two contacts match.');
  listed=(await issues()).find(item=>item.orderId===account.order);
  assert.equal(listed.invoices[0].retryable,true);
  assert.equal(listed.invoices[0].detail,'Two contacts match.');
  assert.equal((await db.query('SELECT event_funnel_invoice_retry($1,$2,$3) r',[randomUUID(),row.id,'admin'])).rows[0].r,false);
  await db.query('SET ROLE service_role');
  assert.equal((await db.query('SELECT event_funnel_invoice_retry($1,$2,$3) r',[tenant,row.id,'admin'])).rows[0].r,true);
  await db.query('RESET ROLE');
  let writes=0;
  behaviour=provider({createInvoice:async()=>{writes++;return {InvoiceID:'fixture-unblocked',InvoiceNumber:'INV-U'};}});
  assert.equal((await run()).status,'complete');
  assert.equal(writes,1);
  assert.equal((await work(account.order)).reason_detail,null);
  assert.ok(!(await issues()).some(item=>item.orderId===account.order));

  // Card order whose charge was never captured.
  const paid={id:'pi_unblock',status:'succeeded',amount:5000,amountReceived:5000,currency:'GBP',livemode:true};
  const card=await makeOrder('card',{status:'needs_review',snapshot:null,reasonCode:'captured_charge_unverified'},paid);
  await enqueue(card.order);
  await release(card.order);
  assert.equal((await work(card.order)).reason_code,'captured_charge_unverified');
  const charge={id:'ch_unblock',amountMinor:5000,currency:'GBP',livemode:true,paidAt:'2026-11-23T12:00:00.000Z'};
  const add=value=>db.query('SELECT event_funnel_invoice_add_charge_evidence($1,$2,$3,$4) r',
    [tenant,card.order,value,'owner approved, Stripe verified']);
  for(const wrong of [{...charge,amountMinor:1},{...charge,livemode:false},{...charge,currency:'EUR'},{...charge,extra:1}]) {
    await assert.rejects(add(wrong),{code:'PT409'});
  }
  await assert.rejects(db.query('UPDATE event_funnel_order SET verified_payment=$2 WHERE id=$1',
    [card.order,{...paid,capturedCharge:charge}]),{code:'23514'});
  assert.equal((await add(charge)).rows[0].r,true);
  const updated=(await db.query('SELECT verified_payment FROM event_funnel_order WHERE id=$1',[card.order])).rows[0];
  assert.deepEqual(updated.verified_payment,{...paid,capturedCharge:charge});
  assert.equal(await work(card.order),undefined);
  assert.equal((await db.query('SELECT state FROM event_funnel_delivery WHERE order_id=$1 AND kind=\'invoices\'',[card.order])).rows[0].state,'pending');
  await assert.rejects(add(charge),{code:'PT409'});
  // Still unbilled (no invoice work yet), judged from the order's own age.
  assert.ok((await issues()).some(item=>item.orderId===card.order));
  await db.query(`UPDATE event_funnel_delivery SET state='delivered' WHERE order_id=$1 AND kind='invoices'`,[card.order]);
  assert.ok(!(await issues()).some(item=>item.orderId===card.order));
}
