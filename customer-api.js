// Browser client. No automatic upload or localStorage migration.
export async function customerRequest(path,{method='GET',body}={}){
 const url=new URL('/api/'+path,location.origin);
 if(url.origin!==location.origin||!url.pathname.startsWith('/api/'))throw Error('Invalid API path');
 const response=await fetch(url,{method,credentials:'same-origin',cache:'no-store',redirect:'error',headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
 if(!response.ok){const error=new Error('Customer request failed');error.status=response.status;throw error;}
 return response.json();
}
export const customerSession=()=>customerRequest('session');
export const customerWorkspaces=()=>customerRequest('workspaces');
export const customerDocument=(workspace,key)=>customerRequest('documents?'+new URLSearchParams({workspace,key}));
export const saveCustomerDocument=(workspace,key,payload,revision)=>customerRequest('documents?'+new URLSearchParams({workspace,key}),{method:revision===0?'POST':'PUT',body:{payload,revision}});

export const customerLogout=()=>customerRequest('logout',{method:'POST'});
