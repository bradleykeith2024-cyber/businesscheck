import {documentTemplates} from '../document-templates.js';
const templateIds=new Set(documentTemplates.map(t=>t.id));
export function validContractPayload(payload){
 if(!payload||typeof payload!=='object'||Array.isArray(payload)||!Array.isArray(payload.documents)||payload.documents.length>50)return false;
 const ids=new Set();
 for(const record of payload.documents){
  if(!record||typeof record!=='object'||Array.isArray(record)||typeof record.id!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(record.id)||ids.has(record.id)||typeof record.name!=='string'||!record.name.trim()||record.name.length>160||!templateIds.has(record.templateId)||typeof record.body!=='string'||!record.body.trim()||record.body.length>16000||!Number.isSafeInteger(record.updatedAt)||record.updatedAt<0)return false;
  ids.add(record.id);
 }
 return true;
}
