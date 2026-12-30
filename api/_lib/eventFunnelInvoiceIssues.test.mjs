import test from 'node:test';
import assert from 'node:assert/strict';
import {createEventFunnelInvoiceIssuesHandler} from '../_routes/admin/event-funnel-invoice-issues.js';

const work='00000000-0000-4000-8000-000000000001';
async function call({method='GET',body,admin=true,rpc}) {
  const res={statusCode:200,setHeader(){},status(code){this.statusCode=code;return this;},json(value){this.body=value;return this;}};
  await createEventFunnelInvoiceIssuesHandler({db:{rpc},checkAdmin:async()=>admin,
    getContext:async()=>({isAuthenticated:true,tenantId:'workspace',memberId:'member'})})({method,body},res);
  return res;
}
test('only administrators can list or retry checkout invoices',async()=>{
  for(const method of ['GET','POST']) {
    assert.equal((await call({method,admin:false,body:{workId:work},rpc:()=>assert.fail('no database')})).statusCode,403);
  }
});
test('the list is workspace scoped, readable and hides completed invoices',async()=>{
  const res=await call({rpc:async(name,args)=>{
    assert.equal(name,'event_funnel_invoice_issues');assert.equal(args.p_tenant,'workspace');
    return {data:[{orderId:'order',payableMinor:6750,cancelled:false,purchaser:{first_name:'Sam'},invoices:[
      {id:work,status:'needs_review',reasonCode:'invoice_creation_ambiguous',firstReasonCode:'time_budget',retryable:false},
      {id:'done',status:'complete'}]}]};
  }});
  assert.equal(res.body.orders[0].amount,67.5);
  assert.equal(res.body.orders[0].invoices.length,1);
  assert.match(res.body.orders[0].invoices[0].firstReason,/ran out of time/);
});
test('the panel stays hidden until the database change is installed',async()=>{
  const res=await call({rpc:async()=>({error:{code:'PGRST202'}})});
  assert.deepEqual(res.body,{available:false,orders:[]});
});
test('retry queues eligible work only',async()=>{
  const retry=data=>call({method:'POST',body:{workId:work},rpc:async(name,args)=>{
    assert.equal(args.p_tenant,'workspace');assert.equal(args.p_work,work);return {data};
  }});
  assert.equal((await retry(true)).statusCode,202);
  assert.equal((await retry(false)).statusCode,409);
  assert.equal((await call({method:'POST',body:{workId:'x'},rpc:()=>assert.fail('invalid')})).statusCode,400);
});
