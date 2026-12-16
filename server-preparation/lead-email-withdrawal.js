// Signed, purpose-specific capability for withdrawing consent for one lead.
const encoder=new TextEncoder();
const validId=id=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id);
const hex=bytes=>Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
export function withdrawalConfigured(env){
 return typeof env.LEAD_WITHDRAWAL_SECRET==='string'&&encoder.encode(env.LEAD_WITHDRAWAL_SECRET).length>=32;
}
async function key(env){
 if(!withdrawalConfigured(env))throw Error('Withdrawal signing unavailable');
 return crypto.subtle.importKey('raw',encoder.encode(env.LEAD_WITHDRAWAL_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
}
const message=id=>encoder.encode('businesscheck:lead-followup-withdrawal:v1:'+id);
export async function createWithdrawalToken(env,id){
 if(!validId(id))throw Error('Invalid lead ID');
 return id+'.'+hex(await crypto.subtle.sign('HMAC',await key(env),message(id)));
}
export async function verifyWithdrawalToken(env,token){
 if(typeof token!=='string'||token.length!==101)return null;
 const [id,signature]=token.split('.');
 if(!validId(id)||!/^[0-9a-f]{64}$/.test(signature))return null;
 const bytes=Uint8Array.from(signature.match(/../g),v=>parseInt(v,16));
 return await crypto.subtle.verify('HMAC',await key(env),bytes,message(id))?id:null;
}
export async function leadWithdrawalUrl(env,id){
 const base=new URL(env.LEAD_EMAIL_PUBLIC_ORIGIN);
 if(base.protocol!=='https:'||base.username||base.password||base.pathname!=='/'||base.search||base.hash)throw Error('Invalid public origin');
 return new URL('/lead-email-opt-out/'+await createWithdrawalToken(env,id),base).href;
}
