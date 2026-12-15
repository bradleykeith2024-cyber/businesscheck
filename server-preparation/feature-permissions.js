// Proposed feature gates; not connected to production routes.
// Unknown plans and features fail closed. Enterprise requires explicit negotiated grants.
const features={free:['core_basic'],professional:['core_basic','core_full','cloud_storage','insights'],business:['core_basic','core_full','cloud_storage','insights','team','training','team_reporting'],business_plus:['core_basic','core_full','cloud_storage','insights','team','training','team_reporting','workforce_advanced','department_permissions','advanced_analytics','priority_support']};
export function featureAllowed(entitlement,feature,enterpriseGrants=[]){
 if(entitlement?.allowed!==true||typeof feature!=='string')return false;
 const known=features.business_plus.includes(feature);
 if(!known)return false;
 if(entitlement.plan==='enterprise')return Array.isArray(enterpriseGrants)&&enterpriseGrants.includes(feature);
 return Object.hasOwn(features,entitlement.plan)&&features[entitlement.plan].includes(feature);
}
