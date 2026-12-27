import {estimateJob,compareCompletedJob} from '../job-intelligence.js';

export function validEstimatePayload(payload){
 if(!payload||typeof payload!=='object'||Array.isArray(payload)||!Array.isArray(payload.estimates)||payload.estimates.length>50)return false;
 const reports=Object.hasOwn(payload,'completedJobs')?payload.completedJobs:[];
 if(!Array.isArray(reports)||reports.length>50)return false;
 const reportIds=new Set();
 for(const report of reports){
  if(!report||typeof report!=='object'||Array.isArray(report)||Object.keys(report).length!==5||!validEstimateRecord(report)||reportIds.has(report.id))return false;
  const actual=report.actual;
  if(!actual||typeof actual!=='object'||Array.isArray(actual)||Object.keys(actual).length!==5)return false;
  try{compareCompletedJob(report.input,actual);}catch{return false;}
  reportIds.add(report.id);
 }
 const ids=new Set();
 for(const record of payload.estimates){
  if(!validEstimateRecord(record)||ids.has(record.id))return false;
  ids.add(record.id);
 }
 return true;
}
function validEstimateRecord(record){
  if(!record||typeof record!=='object'||Array.isArray(record)||typeof record.id!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(record.id)||typeof record.name!=='string'||!record.name.trim()||record.name.length>160||!Number.isSafeInteger(record.updatedAt)||record.updatedAt<0)return false;
  const input=record.input;
  if(!input||!Array.isArray(input.sections)||!Array.isArray(input.materials))return false;
  if(!input.sections.length&&(input.laborBasis!=='fixed'||input.materials.some(m=>m?.basis!=='fixed')))return false;
  try{estimateJob(input);}catch{return false;}
 return true;
}
