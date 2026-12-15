// Call only after OIDC signature, issuer, audience, nonce and email verification.
// D1 batch is transactional. Existing identities must be resolved before provisioning.
// Email collisions fail closed; never auto-link accounts by email.
export async function provisionAccount(db,identity,ids,name){
 const {issuer,subject,email,emailVerified}=identity;
 if(emailVerified!==true||![issuer,subject,email,ids.account,ids.workspace,name].every(v=>typeof v==='string'&&v.trim()&&v.length<=512)||name.length>120)throw Error('Invalid verified registration');
 const existing=await db.prepare("SELECT account_id FROM account_identities WHERE issuer=? AND subject=?").bind(issuer,subject).first();
 if(existing)return {accountId:existing.account_id,created:false};
 await db.batch([
 db.prepare("INSERT INTO accounts(id,email) VALUES(?,?)").bind(ids.account,email),
 db.prepare("INSERT INTO account_identities(issuer,subject,account_id) VALUES(?,?,?)").bind(issuer,subject,ids.account),
 db.prepare("INSERT INTO workspaces(id,name) VALUES(?,?)").bind(ids.workspace,name),
 db.prepare("INSERT INTO memberships(workspace_id,account_id,role) VALUES(?,?,'owner')").bind(ids.workspace,ids.account)
 ]);
 return {accountId:ids.account,workspaceId:ids.workspace,created:true};
}
