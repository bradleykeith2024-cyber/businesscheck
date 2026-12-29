// Temporary defensive guard for the currently supported no-collection checkout.
// This is NOT tax calculation or evidence that a sale is exempt. A tax-aware
// flow needs its own reviewed pricing, invoice, ledger and refund contracts.
// The pinned Stripe versions expose these fields; legacy fixtures/responses
// without optional fields still have to pass every existing amount check.
const isObject=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const automaticTaxOff=v=>v===undefined||(isObject(v)&&v.enabled===false);
const noRates=v=>v==null||(Array.isArray(v)&&v.length===0);

export function noTaxOnCheckout(s){
 return isObject(s)&&automaticTaxOff(s.automatic_tax)&&
  (s.total_details==null||(isObject(s.total_details)&&s.total_details.amount_tax===0));
}

export function noTaxOnSubscriptionInvoice(sub,inv){
 return isObject(sub)&&isObject(inv)&&automaticTaxOff(sub.automatic_tax)&&
  automaticTaxOff(inv.automatic_tax)&&noRates(sub.default_tax_rates)&&
  noRates(inv.default_tax_rates)&&noRates(inv.total_taxes)&&
  (inv.total_excluding_tax==null||inv.total_excluding_tax===inv.total);
}
