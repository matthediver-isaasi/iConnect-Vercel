import test from 'node:test';
import assert from 'node:assert/strict';
import {readFunnelInvoiceDownload,addFunnelInvoiceReportStatus,fetchFunnelInvoicePdf} from './eventFunnelInvoiceReaders.js';

const scope={tenantId:'tenant',groupRef:'group',memberId:'original',isAdmin:false};
const link={provider:'quickbooks',invoiceId:'invoice',invoiceNumber:'INV1',connectionId:'connection',companyId:'company',environment:'production'};
test('invoice download sends only server-resolved purchaser and tenant authority',async()=>{
  const result=await readFunnelInvoiceDownload({...scope,db:{rpc:async(name,args)=>{
    assert.equal(name,'event_funnel_invoice_download');
    assert.deepEqual(args,{p_tenant:'tenant',p_group:'group',p_member:'original',p_admin:false});
    return {data:link};
  }}});
  assert.deepEqual(result,link);
});
test('only missing staged RPC or explicit non-funnel result allows legacy download',async()=>{
  for(const code of ['42883','PGRST202']) assert.equal(await readFunnelInvoiceDownload({...scope,
    db:{rpc:async()=>({error:{code}})}}),null);
  assert.equal(await readFunnelInvoiceDownload({...scope,db:{rpc:async()=>({data:null})}}),null);
  for(const [code,status] of [['PT403',403],['PT409',409],['42501',503],['NETWORK',503]]) {
    await assert.rejects(readFunnelInvoiceDownload({...scope,db:{rpc:async()=>({error:{code}})}}),{status});
  }
  await assert.rejects(readFunnelInvoiceDownload({...scope,db:{rpc:async()=>({data:{invoiceId:'unverified'}})}}),{status:503});
});
test('report adds shared invoice references without copying full payment or changing event totals',async()=>{
  const groups=[{bookingSource:'booking',attendees:[{id:'a'},{id:'b'}],
    groupPayment:{totalCost:14,stripePaymentIntentId:null}},{bookingSource:'complex_event_booking',
    attendees:[{id:'a'}],groupPayment:{totalCost:99}}];
  await addFunnelInvoiceReportStatus({rpc:async(_name,args)=>{
    assert.equal(args.p_tenant,'tenant');
    return {data:['a','b'].map(id=>({bookingId:id,bookingSource:'booking',orderId:'order',invoiceMode:'consolidated',
      payableMinor:700,provider:'quickbooks',invoiceId:'invoice',invoiceNumber:'INV1',status:'complete'}))};
  }},'tenant',groups);
  assert.equal(groups[0].groupPayment.accountingInvoiceId,'invoice');
  assert.equal(groups[0].sharedCheckout.eventPayableMinor,1400);
  assert.equal(groups[0].groupPayment.totalCost,14);
  assert.equal(groups[0].groupPayment.stripePaymentIntentId,null);
  assert.deepEqual(groups[1].groupPayment,{totalCost:99});
});
test('report lists every checkout of a multi-checkout journey and flags an unavailable listing',async()=>{
  const stage='11111111-1111-4111-8111-111111111111',final='22222222-2222-4222-8222-222222222222';
  const session='33333333-3333-4333-8333-333333333333';
  const checkouts=[{orderId:final,sessionId:session,position:2,total:2,kind:'final',state:'confirmed',paymentMethod:'card',
    currency:'GBP',payableMinor:5000,registrations:1,cancelledRegistrations:0,openReversals:0},
  {orderId:stage,sessionId:session,position:1,total:2,kind:'stage',stageName:'Company payment',state:'confirmed',
    paymentMethod:'account',currency:'GBP',payableMinor:20000,registrations:1,cancelledRegistrations:1,openReversals:0}];
  const report=[{bookingId:'a',bookingSource:'booking',orderId:stage,invoiceMode:'per_event',payableMinor:20000,status:'complete'}];
  const calls=[];
  const groups=[{bookingSource:'booking',attendees:[{id:'a'}],groupPayment:{}}];
  await addFunnelInvoiceReportStatus({rpc:async(name,args)=>{calls.push(name);
    if(name==='event_funnel_session_orders'){assert.deepEqual(args.p_orders,[stage]);return {data:checkouts};}
    return {data:report};}},'tenant',groups);
  assert.deepEqual(calls,['event_funnel_invoice_report','event_funnel_session_orders']);
  assert.deepEqual(groups[0].sharedCheckout.checkouts.map(c=>[c.position,c.kind,c.stageName]),
    [[1,'stage','Company payment'],[2,'final',null]]);
  const failed=[{bookingSource:'booking',attendees:[{id:'a'}],groupPayment:{}}];
  await addFunnelInvoiceReportStatus({rpc:async name=>name==='event_funnel_session_orders'?{error:{code:'NETWORK'}}:{data:report}},'tenant',failed);
  assert.equal(failed[0].sharedCheckout.checkouts,null);
  assert.equal(failed[0].sharedCheckout.checkoutsUnavailable,true);
  const legacy=[{bookingSource:'booking',attendees:[{id:'a'}],groupPayment:{}}];
  await addFunnelInvoiceReportStatus({rpc:async name=>name==='event_funnel_session_orders'?{error:{code:'PGRST202'}}:{data:report}},'tenant',legacy);
  assert.equal(legacy[0].sharedCheckout.checkouts,null);
  assert.equal(legacy[0].sharedCheckout.checkoutsUnavailable,undefined);
});
test('report errors never impersonate empty accounting authority and batches stay bounded',async()=>{
  const groups=[{bookingSource:'booking',attendees:Array.from({length:1001},(_,id)=>({id:String(id)})),groupPayment:{}}];
  const sizes=[];
  await addFunnelInvoiceReportStatus({rpc:async(_name,args)=>{sizes.push(args.p_bookings.length);return {data:[]};}},'tenant',groups);
  assert.deepEqual(sizes,[1000,1]);
  await assert.rejects(addFunnelInvoiceReportStatus({rpc:async()=>({error:{code:'NETWORK'}})},'tenant',groups),{status:503});
});
test('PDF uses the captured company, connection and environment even after active-provider changes',async()=>{
  for(const provider of ['xero','quickbooks']) {
    const invoice={...link,provider},calls=[];
    const pdf=await fetchFunnelInvoicePdf({tenantId:'tenant',link:invoice},{
      loadBinding:async()=>({...invoice,accessToken:'fixture-token',expiresAt:new Date(Date.now()+60000).toISOString()}),
      fetchImpl:async(url,init)=>{calls.push([url,init]);return new Response('%PDF-1.4 fixture');},
    });
    assert.match(pdf.toString(),/^%PDF/);assert.equal(calls.length,1);
    assert.equal(calls[0][1].redirect,'error');
    if(provider==='xero') assert.equal(calls[0][1].headers['xero-tenant-id'],'company');
    else assert.match(calls[0][0],/\/company\/company\/invoice\/invoice\/pdf$/);
  }
});
test('changed companies, connections and environments fail before invoice requests',async()=>{
  for(const changed of [{companyId:'other'},{connectionId:'other'},{environment:'sandbox'},{expiresAt:'2020-01-01'}]) {
    await assert.rejects(fetchFunnelInvoicePdf({tenantId:'tenant',link},{
      loadBinding:async()=>({...link,accessToken:'fixture',expiresAt:new Date(Date.now()+60000).toISOString(),...changed}),
      fetchImpl:()=>assert.fail('must not fetch wrong invoice'),
    }),{status:503});
  }
});
test('provider failures and non-PDF or oversized documents are not delivered',async()=>{
  for(const response of [new Response('failure',{status:503}),new Response('<html>not an invoice</html>'),
    new Response('%PDF-oversized',{headers:{'content-length':String(21*1024*1024)}})]) {
    await assert.rejects(fetchFunnelInvoicePdf({tenantId:'tenant',link},{
      loadBinding:async()=>({...link,accessToken:'fixture',expiresAt:new Date(Date.now()+60000).toISOString()}),
      fetchImpl:async()=>response,
    }),{status:503});
  }
});
