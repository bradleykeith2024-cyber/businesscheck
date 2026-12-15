// Illustrative unit economics, not provider pricing. All monetary inputs in USD cents.
export function planEconomics({price,feeBps,feeFixed,aiCost,searchCost,otherCost,refundReserve}){
 const vals=[price,feeBps,feeFixed,aiCost,searchCost,otherCost,refundReserve];
 if(!vals.every(v=>Number.isSafeInteger(v)&&v>=0&&v<=100000000)||feeBps>10000)throw Error('Invalid inputs');
 const fee=price===0?0:Math.ceil(price*feeBps/10000)+feeFixed;
 const total=fee+aiCost+searchCost+otherCost+refundReserve;
 return {fee,total,contribution:price-total,margin:price?100*(price-total)/price:null};
}
