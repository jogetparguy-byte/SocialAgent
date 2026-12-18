import {createRemoteJWKSet,jwtVerify} from 'jose'
import {createHash} from 'node:crypto'
import {readFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {base,dir,local,uid,digest,save,need,remove,check,str,seal,open} from './store.mjs'

function credentials(){
  const file=join(dir,'google-client.json')
  if(local&&existsSync(file)){
    const {web}=JSON.parse(readFileSync(file,'utf8'))
    check(web?.client_id&&web.client_secret&&web.redirect_uris?.includes(redirect_uri),'Check the Google Web client and callback URL in google-client.json.',409)
    return web
  }
  const {GOOGLE_CLIENT_ID:client_id,GOOGLE_CLIENT_SECRET:client_secret}=process.env
  check(client_id&&client_secret,local?'Save the Google Cloud Web client JSON as data/google-client.json. Callback URL: '+redirect_uri:'Google sign-in is unavailable.',409)
  return {client_id,client_secret}
}
const redirect_uri=base+'/auth/google/callback'
const keys=createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'))
export async function beginGoogle(res,session,invite){
  const {client_id}=credentials()
  const state=uid(),nonce=uid(),verifier=uid()+uid(),binding=uid()
  await save('oauth',{id:digest(state),provider:'google-login',invite:invite?seal({code:str(invite,128)},state):undefined,nonce,verifier,binding:digest(binding),session,expires:Date.now()+600000})
  res.setHeader('Set-Cookie','sa_google='+binding+'; Path=/auth/google/callback; HttpOnly; SameSite=Lax; Max-Age=600'+(base.startsWith('https:')?'; Secure':''))
  const params=new URLSearchParams({client_id,redirect_uri,state,nonce,scope:'openid email profile',response_type:'code',
    code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url')})
  return {url:'https://accounts.google.com/o/oauth2/v2/auth?'+params}
}

export async function finishGoogle(req,params){
  const flow=await need('oauth',digest(params.get('state')||''))
  const binding=req.headers.cookie?.match(/(?:^|; *)sa_google=([\w-]+)/)?.[1]
  check(flow.provider==='google-login'&&flow.expires>Date.now()&&binding&&digest(binding)===flow.binding)
  await remove('oauth',flow.id)
  const code=str(params.get('code'),4096)
  const {client_id,client_secret}=credentials()
  const response=await fetch('https://oauth2.googleapis.com/token',{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
    body:new URLSearchParams({client_id,client_secret,redirect_uri,code,code_verifier:flow.verifier,grant_type:'authorization_code'})})
  check(response.ok)
  const {id_token}=await response.json()
  const {payload:p}=await jwtVerify(id_token,keys,{algorithms:['RS256'],issuer:['https://accounts.google.com','accounts.google.com'],
    audience:client_id,requiredClaims:['exp','iat','sub'],maxTokenAge:'10m'})
  check(p.nonce===flow.nonce&&(!p.azp||p.azp===client_id)&&p.email_verified===true)
  const email=str(p.email,254).toLowerCase()
  check(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
  return {sub:str(p.sub,255),email,name:(p.name||email.split('@')[0]).slice(0,60),session:flow.session,invite:flow.invite?open(flow.invite,params.get('state')).code:undefined}
}
