import {publicCustomerAccessAvailable} from '../../server-preparation/public-registration.js';
export async function onRequestGet({request,env}){
 const customerAccess=await publicCustomerAccessAvailable(env,request);
 return Response.json({registrationOpen:customerAccess&&env.PUBLIC_REGISTRATION_ENABLED==='true',customerAccess},{headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
