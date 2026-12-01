import test from 'node:test';
import assert from 'node:assert/strict';
import {funnelJourneyCheckoutRows,funnelCheckoutPositionLabel} from './eventFunnelJourneyCheckouts.js';

const checkouts=[
  {orderId:'stage',position:1,total:2,kind:'stage',stageName:'Company payment',state:'confirmed',paymentMethod:'account',
    currency:'GBP',payableMinor:25000,registrations:1,cancelledRegistrations:1,openReversals:1},
  {orderId:'final',position:2,total:2,kind:'final',stageName:null,state:'confirmed',paymentMethod:'card',
    currency:'GBP',payableMinor:0,registrations:2,cancelledRegistrations:0,openReversals:0},
];

test('every checkout of a journey is listed with its own payment and cancellation state',()=>{
  const rows=funnelJourneyCheckoutRows({orderId:'final',checkouts});
  assert.deepEqual(rows.map(r=>[r.position,r.current]),[[1,false],[2,true]]);
  assert.equal(rows[0].text,'Checkout 1 of 2: Company payment · Paid · Invoice £250.00 · 1 registration, 1 cancelled · refund in progress');
  assert.equal(rows[1].text,'Checkout 2 of 2: Final checkout · Paid · Card No charge · 2 registrations');
});

test('export labels name the paying checkout and never imply a single checkout when the listing failed',()=>{
  assert.equal(funnelCheckoutPositionLabel({orderId:'stage',checkouts}),'Checkout 1 of 2 (Company payment)');
  assert.equal(funnelCheckoutPositionLabel({orderId:'final',checkouts:[{...checkouts[1],position:1,total:1}]}),'');
  assert.equal(funnelCheckoutPositionLabel({orderId:'final',checkouts:null,checkoutsUnavailable:true}),'Other checkouts unavailable');
});
