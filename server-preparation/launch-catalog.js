// Owner-approved flat monthly catalog for NEW subscriptions. Never use these
// amounts to overwrite or reconstruct an existing checkout/payment/refund.
// Historical amounts and price IDs remain on their original durable records.
export const launchSubscriptionPrices=Object.freeze({business:1900,business_plus:4900});
export function isLaunchSubscriptionPrice(plan,amountMinor){
 return typeof plan==='string'&&Object.hasOwn(launchSubscriptionPrices,plan)&&
  amountMinor===launchSubscriptionPrices[plan];
}
