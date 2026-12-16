import {normalizeContactPhone} from '../website-contact-buttons.js';
export const leadStatuses=Object.freeze(['new','contacted','quoted','won','closed']);
export const validLeadSlug=value=>typeof value==='string'&&/^[a-z0-9](?:[a-z0-9-]{1,78})[a-z0-9]$/.test(value);
function field(value,max,required=false){
 if(typeof value!=='string'||value.length>max||(required&&!value.trim()))throw Error('Invalid field');
 return value.trim();
}
function phone(value){return value?normalizeContactPhone(value):'';}
export function validateLeadPage(data){
 if(!data||typeof data!=='object'||Array.isArray(data)||!validLeadSlug(data.slug)||typeof data.enabled!=='boolean')throw Error('Invalid page settings');
 const privacyUrl=field(data.privacyUrl??'',500);
 if(privacyUrl){const url=new URL(privacyUrl);if(url.protocol!=='https:'||url.username||url.password)throw Error('Use an HTTPS privacy policy URL.');}
 if(data.enabled&&!privacyUrl)throw Error('A public privacy policy is required before publishing.');
 return {slug:data.slug,businessName:field(data.businessName,120,true),serviceSummary:field(data.serviceSummary??'',500),serviceArea:field(data.serviceArea??'',160),phone:phone(field(data.phone??'',30)),trustStatement:field(data.trustStatement??'',300),privacyUrl,enabled:data.enabled};
}
export function validateWebsiteLead(data){
 if(!data||typeof data!=='object'||Array.isArray(data)||data.contactConsent!==true||!['phone','email'].includes(data.preferredContact))throw Error('Choose a contact method and agree to contact about this request.');
 const name=field(data.name,120,true),serviceRequest=field(data.serviceRequest,1000,true),number=phone(field(data.phone??'',40)),email=field(data.email??'',254);
 if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw Error('Invalid email.');
 if(data.preferredContact==='phone'&&!number||data.preferredContact==='email'&&!email)throw Error('Enter your preferred contact information.');
 return {name,serviceRequest,phone:number,email,preferredContact:data.preferredContact};
}
