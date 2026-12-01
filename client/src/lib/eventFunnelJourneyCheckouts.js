// Presentation for the checkouts (orders) of a funnel booking. Kept free of
// React so the registration report export and tests share the same wording.
const methods={card:'Card',account:'Invoice',public_invoice_po:'Invoice / PO',free:'No payment'};
const states={confirmed:'Paid',payable:'Awaiting payment',payment_uncertain:'Payment being checked',confirming:'Payment being confirmed'};

export function funnelCheckoutName(checkout){
  if(checkout.kind==='stage')return checkout.stageName||'Checkout step';
  return 'Final checkout';
}

function money(minor,currency){
  try{return new Intl.NumberFormat('en-GB',{style:'currency',currency}).format(Number(minor)/100);}
  catch{return `${(Number(minor)/100).toFixed(2)} ${currency||''}`.trim();}
}

export function funnelJourneyCheckoutRows(summary){
  const list=Array.isArray(summary?.checkouts)?summary.checkouts:[];
  return list.map(checkout=>{
    const registrations=`${checkout.registrations} registration${checkout.registrations===1?'':'s'}`;
    const cancelled=checkout.cancelledRegistrations?`, ${checkout.cancelledRegistrations} cancelled`:'';
    const refunding=checkout.openReversals?' · refund in progress':'';
    const amount=checkout.state==='confirmed'&&Number(checkout.payableMinor)===0?'No charge':money(checkout.payableMinor,checkout.currency);
    return {orderId:checkout.orderId,position:checkout.position,current:checkout.orderId===summary.orderId,
      text:`Checkout ${checkout.position} of ${checkout.total}: ${funnelCheckoutName(checkout)} · ${states[checkout.state]||'Status unavailable'} · `
        +`${methods[checkout.paymentMethod]||'Payment'} ${amount} · ${registrations}${cancelled}${refunding}`};
  });
}

/** Short label for exports: which checkout of the journey paid for this row. */
export function funnelCheckoutPositionLabel(summary){
  if(summary?.checkoutsUnavailable)return 'Other checkouts unavailable';
  const current=(summary?.checkouts||[]).find(checkout=>checkout.orderId===summary.orderId);
  if(!current||current.total<2)return '';
  return `Checkout ${current.position} of ${current.total} (${funnelCheckoutName(current)})`;
}
