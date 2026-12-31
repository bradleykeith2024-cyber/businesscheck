const digest=/^[a-f0-9]{64}$/;
export async function authorized(request,expected,digests){
 const input=request.headers.get('Authorization')??'';
 if(request.headers.has('Cookie')||!digest.test(expected??'')||digests.some(d=>!digest.test(d??''))||new Set(digests).size!==digests.length||!/^Bearer [a-f0-9]{64}$/.test(input))return false;
 const raw=new TextEncoder().encode(input.slice(7));
 const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',raw));
 const actual=Array.from(hash,v=>v.toString(16).padStart(2,'0')).join('');
 let difference=0;for(let i=0;i<64;i++)difference|=actual.charCodeAt(i)^expected.charCodeAt(i);
 return difference===0;
}
