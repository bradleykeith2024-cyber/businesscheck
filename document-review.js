// Heuristic drafting checks only. Never a legal compliance or signature verification.
export function reviewDocument(body){
 if(typeof body!=='string'||body.length>16000)throw Error('Document must be text of up to 16,000 characters.');
 const prompts=[],signatureLines=[],checklistLines=[],seen=new Set();
 const lines=body.replace(/\r\n?/g,'\n').split('\n');
 for(let i=0;i<lines.length;i++){
  const line=lines[i],lineNumber=i+1;
  for(const match of line.matchAll(/\{\{([^{}\n]{1,200})\}\}|\[([^\[\]\n]{1,300})\]/g)){
   const value=(match[1]??match[2]).trim();
   if(!value||/^[xX✓]$/.test(value))continue;
   const key=lineNumber+':'+value;
   if(!seen.has(key)){seen.add(key);prompts.push({line:lineNumber,text:value});}
  }
  if(/_{3,}/.test(line))signatureLines.push(lineNumber);
  if(/^\s*\[\s*\]\s*/.test(line))checklistLines.push(lineNumber);
 }
 return {empty:!body.trim(),prompts,signatureLines,checklistLines,containsDraftLabel:/\bdraft\b/i.test(body)};
}
