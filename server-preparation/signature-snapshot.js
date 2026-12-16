export const signatureConsentVersion='bc-sign-v1';
export async function signatureDigest(name,body){
 if(typeof name!=='string'||!name.trim()||name.length>160||typeof body!=='string'||!body.trim()||body.length>16000)throw Error('Invalid document snapshot');
 const bytes=new TextEncoder().encode(JSON.stringify(['businesscheck-signature-v1',name,body]));
 const digest=await crypto.subtle.digest('SHA-256',bytes);
 return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
}
export function signatureStatus(request,now=Math.floor(Date.now()/1000)){
 if(request.signed_at!==null&&request.signed_at!==undefined)return 'signed';
 if(request.revoked_at!==null&&request.revoked_at!==undefined)return 'revoked';
 return request.expires_at<=now?'expired':'pending';
}
