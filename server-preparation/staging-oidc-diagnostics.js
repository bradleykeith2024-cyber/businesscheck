import {sandboxRequestOrigin,sandboxMarkerVerified} from './sandbox-access.js';

// Temporary diagnostic for controlled staging login only. Never expose raw
// messages, tokens, request/query contents, provider descriptions, subjects,
// emails, client IDs, stack traces, or arbitrary strings.
const stages=new Set(['callback_state','provider_exchange','admission','account_session']);
const oauthErrors=new Set(['invalid_client','invalid_grant','invalid_request','unauthorized_client','unsupported_grant_type','invalid_scope','access_denied','interaction_required','login_required','server_error','temporarily_unavailable']);
const libraryCodes=new Set(['OAUTH_RESPONSE_BODY_ERROR','OAUTH_AUTHORIZATION_RESPONSE_ERROR','OAUTH_WWW_AUTHENTICATE_CHALLENGE','OAUTH_INVALID_RESPONSE','OAUTH_PARSE_ERROR','OAUTH_RESPONSE_IS_NOT_JSON','OAUTH_JWT_CLAIM_COMPARISON_FAILED','OAUTH_JWT_TIMESTAMP_CHECK_FAILED','OAUTH_KEY_SELECTION_FAILED','OAUTH_INVALID_REQUEST','OAUTH_UNSUPPORTED_OPERATION','OAUTH_HTTP_REQUEST_FORBIDDEN','OAUTH_REQUEST_BODY_ERROR','ERR_JWT_EXPIRED','ERR_JWT_CLAIM_VALIDATION_FAILED','ERR_JWS_SIGNATURE_VERIFICATION_FAILED','ERR_JWKS_NO_MATCHING_KEY','ERR_JWKS_TIMEOUT','ERR_NETWORK','ERR_TIMEOUT']);
const localMessages=new Map([['Invalid identity configuration','configuration_invalid'],['Issuer mismatch','issuer_mismatch'],['Authorization endpoint mismatch','authorization_endpoint_mismatch'],['Callback mismatch','callback_mismatch'],['Verified identity required','verified_identity_required'],['Account admission denied','admission_denied'],['Restriction lookup failed','restriction_lookup_failed'],['Session creation failed','session_creation_failed'],['Invalid verified registration','verified_registration_invalid']]);
export function safeStagingAuthCode(phase,error){
 const stage=stages.has(phase)?phase:'unknown';
 // Only recognized static literals, not any arbitrary exception fields.
 const provider=oauthErrors.has(error?.error)?error.error:oauthErrors.has(error?.cause?.error)?error.cause.error:null;
 const lib=libraryCodes.has(error?.code)?error.code:null;
 const local=localMessages.get(error?.message);
 return stage+':'+(provider??lib??local??'unclassified');
}
export async function stagingAuthFailureMessage({request,env,phase,error}){
 const generic='Login failed. Please start again.';
 try{
  if(env.CUSTOMER_STAGING_AUTH_DIAGNOSTICS!=='true'||env.PAYMENT_SANDBOX_ENABLED!=='false'||env.PAYMENT_SANDBOX_ADMIN_ENABLED!=='false'||env.PAYMENT_SANDBOX_TAX_CHECKOUT_ENABLED!=='false'||env.PAYMENT_SANDBOX_TAX_WEBHOOK_ENABLED!=='false')return generic;
  const origin=sandboxRequestOrigin(request,env);
  if(!origin||env.OIDC_REDIRECT_URI!==origin+'/api/auth-callback'||new URL(request.url).pathname!=='/api/auth-callback'||!await sandboxMarkerVerified(env.DB,origin))return generic;
  return generic+' Staging diagnostic: '+safeStagingAuthCode(phase,error)+'.';
 }catch{return generic;}
}
