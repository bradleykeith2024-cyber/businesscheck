// Staging acceptance branch only. This is a deliberately dormant rehearsal,
// never a release feature. It permits a post-acceptance failure at one exact
// fictional, provider-verified checkout boundary; no network request here.
const canonical='https://businesscheck-staging.pages.dev';
const local=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const provider=v=>typeof v==='string'&&/^acct_[A-Za-z0-9_]{1,196}$/.test(v);
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));

export const sandboxTaxAmbiguityTestRequested=env=>env?.PAYMENT_SANDBOX_TAX_AMBIGUITY_TEST_ENABLED!==undefined&&env.PAYMENT_SANDBOX_TAX_AMBIGUITY_TEST_ENABLED!=='false';

// false = normal flow; null = invalid rehearsal configuration, fail closed;
// true = one explicitly configured staging-only Business checkout fixture.
export function sandboxTaxAmbiguityTest({env,origin,account,workspace,pairs,expectedAccountId,secret,plan}){
 const flag=env?.PAYMENT_SANDBOX_TAX_AMBIGUITY_TEST_ENABLED;
 if(flag===undefined||flag==='false')return false;
 if(flag!=='true'||origin!==canonical||env.PAYMENT_SANDBOX_ORIGIN!==canonical||
  env.CUSTOMER_AUTH_ENABLED!=='true'||env.PAYMENT_SANDBOX_ENABLED!=='true'||
  env.PAYMENT_SANDBOX_TAX_CHECKOUT_ENABLED!=='true'||env.PAYMENT_SANDBOX_TAX_WEBHOOK_ENABLED!=='true'||
  env.PAYMENT_SANDBOX_TAX_MODE!=='stripe_automatic_exclusive'||plan!=='business'||
  !local(account)||!local(workspace)||!provider(expectedAccountId)||expectedAccountId!==env.STRIPE_TEST_EXPECTED_ACCOUNT_ID||
  !/^sk_test_[A-Za-z0-9_]+$/.test(secret??'')||!Array.isArray(pairs)||pairs.length!==1||
  !exact(pairs[0],['account','workspace'])||pairs[0].account!==account||pairs[0].workspace!==workspace)return null;
 let sealed;try{sealed=JSON.parse(env.PAYMENT_SANDBOX_TAX_AMBIGUITY_TEST_FIXTURE??'null');}catch{return null;}
 if(!exact(sealed,['account','workspace','expectedAccountId'])||
  sealed.account!==account||sealed.workspace!==workspace||sealed.expectedAccountId!==expectedAccountId)return null;
 return true;
}
