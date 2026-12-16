import {estimateJob} from '../job-intelligence.js';

export function validEstimatePayload(payload){
 if(!payload||typeof payload!=='object'||Array.isArray(payload)||!Array.isArray(payload.estimates)||payload.estimates.length>50)return false;
 const ids=new Set();
 for(const record of payload.estimates){
  if(!record||typeof record!=='object'||Array.isArray(record)||typeof record.id!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(record.id)||ids.has(record.id)||typeof record.name!=='string'||!record.name.trim()||record.name.length>160||!Number.isSafeInteger(record.updatedAt)||record.updatedAt<0)return false;
  ids.add(record.id);
  const input=record.input;
  if(!input||!Array.isArray(input.sections)||!Array.isArray(input.materials))return false;
  if(!input.sections.length&&(input.laborBasis!=='fixed'||input.materials.some(m=>m?.basis!=='fixed')))return false;
  try{estimateJob(input);}catch{return false;}
 }
 return true;
}
