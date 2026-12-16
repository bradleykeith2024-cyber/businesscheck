// Admission policy for the initial invitation-only pilot.
// Compare only an email verified by the maintained OIDC exchange.
// No email-based account linking or automatic identity trust.
const normalize=v=>typeof v==='string'&&v.length<=254&&/^[^\s@]+@[^\s@]+$/.test(v)?v.toLowerCase():null;
export function pilotEmailList(env){
 let entries;try{entries=JSON.parse(env.CUSTOMER_PILOT_EMAILS||'[]');}catch{return null;}
 if(!Array.isArray(entries)||entries.length<1||entries.length>100||entries.some(e=>!normalize(e)))return null;
 return [...new Set(entries.map(normalize))];
}
export function pilotAllowsIdentity(identity,env){
 if(env.CUSTOMER_PILOT_ENABLED!=='true'||identity?.emailVerified!==true)return false;
 const email=normalize(identity.email);if(!email)return false;
 return pilotEmailList(env)?.includes(email)===true;
}
