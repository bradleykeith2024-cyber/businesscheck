// Proposed policy evaluator only. No automatic refunds or account bans.
export function refundReview({category,initialPaymentAt,requestedAt,priorCompletedSatisfactionRefunds,confirmedFraud}){
 if(confirmedFraud===true)return {review:'fraud',proposedRestriction:'permanent',manualApproval:true};
 if(category!=='satisfaction')return {review:'individual',proposedRestriction:'none',manualApproval:true};
 const start=Date.parse(initialPaymentAt),end=Date.parse(requestedAt);
 if(!Number.isFinite(start)||!Number.isFinite(end)||end<start||!Number.isSafeInteger(priorCompletedSatisfactionRefunds)||priorCompletedSatisfactionRefunds<0)return {review:'invalid',manualApproval:true};
 if(end-start>14*86400000)return {review:'outside_guarantee',manualApproval:true};
 return {review:'within_guarantee',proposedRestriction:priorCompletedSatisfactionRefunds===0?'paid_cooldown_two_months':'permanent',manualApproval:true};
}
