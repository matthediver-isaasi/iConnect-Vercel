const missing = error => ['42883','PGRST202'].includes(error?.code);
const uuid = value => typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

/** Every checkout (order) of the funnel journeys that own the given orders.
 * A journey with mid-journey Checkout steps has several paid orders; refunds
 * and cancellations stay per order, so admin views list all of them.
 *
 * Returns { status:'ready', byOrder } where byOrder maps each requested order
 * to its journey's checkouts, { status:'not_installed' } before the reader's
 * migration, or { status:'unavailable' } on any other failure. Callers must
 * surface 'unavailable' rather than implying the booking had one checkout.
 */
export async function readFunnelSessionOrders(db,tenantId,orderIds){
  const ids=[...new Set((orderIds||[]).filter(uuid))];
  if(!ids.length)return {status:'ready',byOrder:new Map()};
  const rows=[];
  try{
    for(let offset=0;offset<ids.length;offset+=1000){
      const result=await db.rpc('event_funnel_session_orders',{p_tenant:tenantId,p_orders:ids.slice(offset,offset+1000)});
      if(missing(result.error))return {status:'not_installed'};
      if(result.error||!Array.isArray(result.data))return {status:'unavailable'};
      rows.push(...result.data);
    }
  }catch{return {status:'unavailable'};}
  const bySession=new Map();
  for(const row of rows){
    if(!uuid(row?.orderId)||!uuid(row.sessionId))return {status:'unavailable'};
    const list=bySession.get(row.sessionId)||[];
    if(!list.some(item=>item.orderId===row.orderId))list.push(presentCheckout(row));
    bySession.set(row.sessionId,list);
  }
  const byOrder=new Map();
  for(const list of bySession.values()){
    list.sort((a,b)=>a.position-b.position);
    for(const item of list)byOrder.set(item.orderId,list);
  }
  return {status:'ready',byOrder};
}

/** Admin cancellation review: mark each request whose registration was bought
 * in a funnel checkout with that order and every checkout of its journey.
 * Returns false when the ownership read failed (callers must say so). */
export async function addFunnelCancellationCheckouts(db,tenantId,requests){
  const entries=[],seen=new Set();
  for(const request of requests||[]){
    const source=request.booking_source||'booking';
    if(!request.booking_id||!['booking','complex_event_booking'].includes(source))continue;
    const key=`${source}:${request.booking_id}`;
    if(!seen.has(key)){seen.add(key);entries.push({id:request.booking_id,source});}
  }
  if(!entries.length)return true;
  const owners=new Map();
  try{
    for(let offset=0;offset<entries.length;offset+=1000){
      const result=await db.rpc('event_funnel_invoice_report',{p_tenant:tenantId,p_bookings:entries.slice(offset,offset+1000)});
      if(missing(result.error))return true;
      if(result.error||!Array.isArray(result.data))return false;
      for(const row of result.data)owners.set(`${row.bookingSource}:${row.bookingId}`,row.orderId);
    }
  }catch{return false;}
  if(!owners.size)return true;
  const sessionOrders=await readFunnelSessionOrders(db,tenantId,[...owners.values()]);
  for(const request of requests){
    const orderId=owners.get(`${request.booking_source||'booking'}:${request.booking_id}`);
    if(orderId)request.funnelCheckout=funnelCheckoutSummary(orderId,sessionOrders);
  }
  return true;
}

function presentCheckout(row){
  return {orderId:row.orderId,position:Number(row.position),total:Number(row.total),
    kind:row.kind==='stage'?'stage':'final',stageName:typeof row.stageName==='string'&&row.stageName.trim()?row.stageName.trim():null,
    state:row.state,paymentMethod:row.paymentMethod,currency:row.currency,payableMinor:Number(row.payableMinor),
    createdAt:row.createdAt||null,registrations:Number(row.registrations)||0,
    cancelledRegistrations:Number(row.cancelledRegistrations)||0,openReversals:Number(row.openReversals)||0};
}

/** Attach the journey's checkouts to a per-order summary object. */
export function funnelCheckoutSummary(orderId,sessionOrders){
  if(!orderId)return null;
  if(sessionOrders.status==='unavailable')return {orderId,checkouts:null,checkoutsUnavailable:true};
  return {orderId,checkouts:sessionOrders.byOrder?.get(orderId)||null};
}
