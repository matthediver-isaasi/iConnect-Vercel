import assert from 'node:assert/strict';
import {deliverFunnelInvoices} from './eventFunnelInvoiceDelivery.js';
import {deliverFunnelInvoiceEmail} from './eventFunnelInvoiceEmail.js';
import {createEventInvoiceRecoveryXero} from './eventInvoiceRecoveryXero.js';

// Disposable database + real delivery/Xero orchestration, with all external
// transport replaced. No credentials, payments, email or live API calls.
export async function exerciseSequentialInvoices({db,uuid,tenant,member,open,prepare,conference,dinner,purchaser}) {
  const session=uuid(9980);
  await open(session);
  const invoices=[],emails=[],writes=[],downloads=[];
  let delay=false;
  const contacts=new Map();
  const adapter={rpc:async(name,args)=>{
    try {
      const values=name==='event_funnel_invoice_operation'?[args.p_action,JSON.stringify(args.p_args)]:
        name==='event_funnel_invoice_evidence'?[args.p_tenant,args.p_order,args.p_work,args.p_token,JSON.stringify(args.p_evidence)]:
        [args.p_tenant,args.p_order,args.p_token];
      if(name==='event_funnel_invoice_capture')values.push(JSON.stringify(args.p_prepared));
      if(name==='event_funnel_invoice_email_operation')values.push(args.p_action,JSON.stringify(args.p_payload));
      assert.ok(['event_funnel_invoice_operation','event_funnel_invoice_input','event_funnel_invoice_capture',
        'event_funnel_invoice_enqueue','event_funnel_invoice_evidence','event_funnel_invoice_email_operation'].includes(name));
      return {data:(await db.query(`SELECT ${name}(${values.map((_,i)=>`$${i+1}`).join(',')}) r`,values)).rows[0].r};
    } catch(error){return {error};}
  },from(table){
    const data=table==='tenant_accounting_settings'?{active_provider:'xero'}:
      table==='tenant_integrations'?{is_enabled:true}:
      table==='xero_token'?{id:uuid(9989),tenant_id:'fixture-company',access_token:'fixture-only',expires_at:'2099-01-01'}:
      assert.fail(`Unexpected table ${table}`);
    const builder={select(){return this;},eq(){return this;},maybeSingle:async()=>({data})};
    return builder;
  }};
  const pdf=async({link})=>{
    assert.ok(invoices.some(invoice=>invoice.InvoiceID===link.invoiceId));
    downloads.push(link.invoiceId);return Buffer.from('%PDF-1.4 isolated invoice');
  };
  const deliverEmail=options=>deliverFunnelInvoiceEmail({...options,loadPdf:pdf,
    send:async message=>{emails.push(message);return {success:true,messageId:`fixture-${emails.length}`};}});
  const providerFactory=options=>createEventInvoiceRecoveryXero({...options,fetchImpl:async(url,init)=>{
    const u=new URL(url),resource=u.pathname.split('/').at(-1),method=init.method||'GET';
    let result;
    if(resource==='Invoices'&&method==='GET'){
      if(delay){delay=false;throw new Error('isolated delayed lookup');}
      result={Invoices:u.searchParams.get('page')==='1'?invoices:[]};
    } else if(resource==='Invoices'&&method==='POST'){
      const original=JSON.parse(init.body).Invoices[0];
      const invoice={...original,InvoiceID:uuid(9990+invoices.length),InvoiceNumber:`INV-${invoices.length+1}`,
        Total:options.row.snapshot.amount,TotalTax:0,AmountPaid:0,AmountDue:options.row.snapshot.amount,
        LineItems:original.LineItems.map((line,i)=>({...line,LineItemID:uuid(9995+i),
          LineAmount:Math.round(line.Quantity*line.UnitAmount*100)/100}))};
      writes.push(structuredClone(original));invoices.push(invoice);result={Invoices:[invoice]};
    } else if(resource==='Contacts'&&method==='GET'){
      // Exact lookup is performed by the production adapter; these fixtures
      // use two distinct contacts and never depend on mutable customer data.
      const where=u.searchParams.get('where')||'';
      result={Contacts:[...contacts.values()].filter(contact=>where.includes(contact.EmailAddress.toLowerCase()))};
    } else if(resource==='Contacts'&&['POST','PUT'].includes(method)){
      const contact=JSON.parse(init.body).Contacts[0];
      const saved={...contacts.get(contact.ContactID),...contact,ContactID:contact.ContactID||uuid(9987+contacts.size),ContactStatus:'ACTIVE'};
      contacts.set(saved.ContactID,saved);result={Contacts:[saved]};
    } else if(resource==='TaxRates')result={TaxRates:[{TaxType:'NONE',Status:'ACTIVE',CanApplyToRevenue:true,EffectiveRate:0}]};
    else if(resource==='Accounts')result={Accounts:[{Code:'200',Status:'ACTIVE',TaxType:'NONE'}]};
    else assert.fail(`Unexpected isolated provider route ${method} ${resource}`);
    return {ok:true,status:200,json:async()=>result};
  }});
  async function purchase({nodeId,eventId,booking,amount,name,stageNodeId}) {
    const price={version:1,unitMinor:amount,currency:'GBP',purchaser,paymentMethods:['account'],
      eventTitle:nodeId,ticketName:'Admission',accountCode:'200',tax:{percentage:0,key:'NONE',lineAmountType:'Inclusive'},
      commercial:{accounting:{name:'xero',connectionId:uuid(9989),company:'fixture-company'},
        accountingSettings:{xero_invoice_status:'AUTHORISED'}}};
    const revision=(await db.query('SELECT revision FROM event_funnel_session WHERE id=$1',[session])).rows[0].revision;
    await db.query('SELECT event_funnel_apply_journey($1,$2,$3,NULL,$4,$5,$6)',[tenant,session,member,revision,
      JSON.stringify([{nodeId,ticketId:'T',quantity:1,priceSnapshot:price}]),{version:1,decisions:{},checkoutNow:false}]);
    const plan={version:1,submissionAccepted:true,purchaser,invoiceMode:'per_event',currency:'GBP',
      paymentMethod:'account',payableMinor:amount,trainingFundMinor:0,voucherMinor:0,invoiceDate:'2026-12-05',
      invoiceCustomer:{name,email:`${name}@example.test`,provenance:{kind:'member',id:member},
        invoicingAddress:{source:'structured',address:{invoicing_address_line1:'12 Fixture Road',invoicing_city:'Leeds',
          invoicing_postal_code:'LS1 1AA',invoicing_country:'United Kingdom'}}},
      ...(stageNodeId?{stageNodeId}:{}),
      lines:[{nodeId,ticketId:'T',eventId,eventKind:'simple',quantity:1,places:1,priceSnapshot:price,
        amountMinor:amount,payableMinor:amount,trainingFundMinor:0,voucherMinor:0,
        registrations:[{id:booking,places:1,grossMinor:amount,payableMinor:amount,trainingFundMinor:0,voucherMinor:0,
          row:{id:booking,tenant_id:tenant,event_id:eventId,member_id:member,ticket_class_id:'T',
            status:'confirmed',payment_method:'invoice',booking_reference:`EF-${name}`}}]}]};
    const order=await prepare(plan,session);
    await db.query(`SELECT event_funnel_finalize_order($1,$2,'{"method":"account"}')`,[tenant,order.id]);
    const token=(await db.query(`UPDATE event_funnel_delivery SET state='running',lease_token=gen_random_uuid(),
      lease_until=now()+interval '10 minutes' WHERE order_id=$1 AND kind='invoices' RETURNING lease_token`,[order.id])).rows[0].lease_token;
    return {tenant_id:tenant,order_id:order.id,lease_token:token};
  }
  const run=async job=>{
    await db.query('SET ROLE service_role');
    try {return await deliverFunnelInvoices({db:adapter,job,providerFactory,deliverEmail,deadlineAt:Date.now()+60000});}
    finally {await db.query('RESET ROLE');}
  };
  const owned=async job=>(await db.query('SELECT event_funnel_owned_invoices($1,$2,$3,NULL,$4) r',
    [tenant,session,member,job.order_id])).rows[0].r;
  const evidence=async job=>(await db.query(`SELECT to_jsonb(o) AS order_row,
    (SELECT jsonb_agg(to_jsonb(b)) FROM event_funnel_order_booking b WHERE b.order_id=o.id) AS bookings,
    (SELECT jsonb_agg(to_jsonb(w)) FROM event_funnel_invoice_work w WHERE w.order_id=o.id) AS invoices,
    (SELECT to_jsonb(m) FROM event_funnel_invoice_email m WHERE m.order_id=o.id) AS email
    FROM event_funnel_order o WHERE o.id=$1`,[job.order_id])).rows[0];
  const first=await purchase({nodeId:'source',eventId:conference,booking:uuid(9981),amount:29600,name:'company',stageNodeId:'pay-company'});
  assert.equal((await run(first)).status,'delivered');
  const before=await evidence(first);
  const final=await purchase({nodeId:'dinner',eventId:dinner,booking:uuid(9982),amount:27000,name:'attendee'});
  delay=true;
  assert.equal((await run(final)).status,'retry');
  assert.equal((await owned(final)).invoices[0].available,false);
  assert.equal(invoices.length,1);assert.equal(emails.length,1);
  await db.query(`UPDATE event_funnel_invoice_work SET next_attempt_at=now() WHERE order_id=$1`,[final.order_id]);
  assert.equal((await run(final)).status,'delivered');
  assert.equal((await run(final)).status,'delivered','replay must not resend or reissue');
  assert.equal(invoices.length,2);assert.equal(emails.length,2);
  assert.deepEqual(writes.map(invoice=>invoice.LineItems.reduce((sum,line)=>sum+line.Quantity*line.UnitAmount,0)),[296,270]);
  assert.deepEqual(emails.map(message=>message.to),['company@example.test','attendee@example.test']);
  assert.ok(emails.every(message=>message.attachments.length===1));
  assert.notEqual(writes[0].Contact.ContactID,writes[1].Contact.ContactID);
  assert.match(writes[1].LineItems[0].Description,/dinner/);
  assert.doesNotMatch(writes[1].LineItems[0].Description,/source/);
  for(const job of [first,final]){
    const status=await owned(job);
    assert.equal(status.invoices.length,1);assert.equal(status.invoices[0].available,true);assert.equal(status.email.state,'sent');
    const link=(await db.query('SELECT event_funnel_owned_invoices($1,$2,$3,NULL,$4,$5) r',
      [tenant,session,member,job.order_id,status.invoices[0].id])).rows[0].r;
    assert.match((await pdf({link})).toString(),/^%PDF/);
  }
  assert.deepEqual(await evidence(first),before,'final checkout leaves all earlier booking, accounting and email evidence unchanged');
  // Reproduce the observed safety boundary without clearing it: an ambiguous
  // started write with no discoverable invoice must not create a replacement.
  await db.query(`DELETE FROM event_funnel_invoice_booking WHERE invoice_work_id IN
    (SELECT id FROM event_funnel_invoice_work WHERE order_id=$1)`,[final.order_id]);
  await db.query(`UPDATE event_funnel_invoice_work SET status='retry',invoice_id=NULL,next_attempt_at=now()
    WHERE order_id=$1`,[final.order_id]);
  invoices.pop();
  assert.equal((await run(final)).status,'needs_review');
  assert.equal(writes.length,2);assert.equal(emails.length,2);
  assert.equal((await owned(final)).invoices[0].status,'needs_review');
  assert.deepEqual(await evidence(first),before);
}
