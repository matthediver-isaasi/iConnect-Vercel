import test from 'node:test';
import assert from 'node:assert/strict';
import {funnelInvoiceProgress,validateFunnelInvoiceProgress} from './eventFunnelInvoiceProgress.mjs';
test('invoice and email progress are separate; ambiguous outcomes stop processing copy',()=>{
  const data={state:'pending',invoices:[],email:{to:'payer@example.test',state:'pending'}};
  assert.equal(funnelInvoiceProgress(validateFunnelInvoiceProgress(data)).preparing,true);
  data.invoices=[{id:'invoice',status:'complete',available:true}];
  assert.deepEqual(funnelInvoiceProgress(data),{review:false,preparing:false,emailPending:true,waiting:true});
  data.email.state='unconfirmed';
  assert.deepEqual(funnelInvoiceProgress(data),{review:true,preparing:false,emailPending:false,waiting:false});
  data.email.state='pending';data.invoices[0]={id:'invoice',status:'needs_review',available:false};
  assert.equal(funnelInvoiceProgress(data).review,true);
});
test('unknown or contradictory invoice responses are unavailable, never proof of issuance',()=>{
  for(const data of [{invoices:[]},{state:'pending',invoices:[{id:'a',status:'complete',available:'yes'}]},
    {state:'delivered',invoices:[{id:'a',status:'pending',available:true}]},
    {state:'delivered',invoices:[],email:{to:'payer',state:'accepted'}}]) {
    assert.throws(()=>validateFunnelInvoiceProgress(data),/could not be verified/);
  }
});
