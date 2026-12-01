import test from 'node:test';
import assert from 'node:assert/strict';
import {addFunnelCancellationCheckouts,readFunnelSessionOrders} from './eventFunnelSessionOrders.js';

const stage='11111111-1111-4111-8111-111111111111',final='22222222-2222-4222-8222-222222222222';
const session='33333333-3333-4333-8333-333333333333',b1='44444444-4444-4444-8444-444444444444',b2='55555555-5555-4555-8555-555555555555';
const listing=[
  {orderId:stage,sessionId:session,position:1,total:2,kind:'stage',stageName:' Company payment ',state:'confirmed',paymentMethod:'account',
    currency:'GBP',payableMinor:20000,registrations:1,cancelledRegistrations:0,openReversals:0},
  {orderId:final,sessionId:session,position:2,total:2,kind:'final',state:'confirmed',paymentMethod:'card',
    currency:'GBP',payableMinor:5000,registrations:1,cancelledRegistrations:0,openReversals:0},
];

test('cancellation review marks each request with its own checkout and every checkout of the journey',async()=>{
  const requests=[{id:'r1',booking_id:b1},{id:'r2',booking_id:b2,booking_source:'booking'},{id:'r3',booking_id:'standalone'}];
  const calls=[];
  const ok=await addFunnelCancellationCheckouts({rpc:async(name,args)=>{
    calls.push([name,args]);
    if(name==='event_funnel_invoice_report')return {data:[{bookingSource:'booking',bookingId:b1,orderId:stage},
      {bookingSource:'booking',bookingId:b2,orderId:final}]};
    return {data:listing};
  }},'tenant',requests);
  assert.equal(ok,true);
  assert.deepEqual(calls[1][1],{p_tenant:'tenant',p_orders:[stage,final]});
  assert.equal(requests[0].funnelCheckout.orderId,stage);
  assert.equal(requests[1].funnelCheckout.orderId,final);
  assert.equal(requests[0].funnelCheckout.checkouts,requests[1].funnelCheckout.checkouts,'one journey, one list');
  assert.equal(requests[0].funnelCheckout.checkouts[0].stageName,'Company payment');
  assert.equal(requests[2].funnelCheckout,undefined);
});

test('ownership or listing failures are explicit; a missing migration keeps the legacy view',async()=>{
  const requests=[{id:'r1',booking_id:b1}];
  assert.equal(await addFunnelCancellationCheckouts({rpc:async()=>({error:{code:'NETWORK'}})},'tenant',requests),false);
  assert.equal(await addFunnelCancellationCheckouts({rpc:async()=>({error:{code:'PGRST202'}})},'tenant',requests),true);
  assert.equal(requests[0].funnelCheckout,undefined);
  await addFunnelCancellationCheckouts({rpc:async name=>name==='event_funnel_invoice_report'
    ?{data:[{bookingSource:'booking',bookingId:b1,orderId:stage}]}:{error:{code:'NETWORK'}}},'tenant',requests);
  assert.deepEqual(requests[0].funnelCheckout,{orderId:stage,checkouts:null,checkoutsUnavailable:true});
  assert.deepEqual(await readFunnelSessionOrders({rpc:async()=>({data:[{orderId:'not-a-uuid'}]})},'tenant',[stage]),{status:'unavailable'});
  assert.deepEqual(await readFunnelSessionOrders({rpc:async()=>{throw new Error('down');}},'tenant',[stage]),{status:'unavailable'});
});
