import {generateKeyPair,exportJWK,SignJWT} from 'jose'
import {createHash} from 'node:crypto'
const {publicKey,privateKey}=await generateKeyPair('RS256')
const jwk={...await exportJWK(publicKey),kid:'test'}
globalThis.fetch=async(url,options)=>{
  if(String(url)==='https://www.googleapis.com/oauth2/v3/certs')return Response.json({keys:[jwk]})
  if(String(url)!=='https://oauth2.googleapis.com/token')throw Error('Unexpected request')
  const body=options.body
  const [nonce,challenge,sub]=body.get('code').split('.')
  if(createHash('sha256').update(body.get('code_verifier')).digest('base64url')!==challenge)throw Error('PKCE')
  const id_token=await new SignJWT({nonce,email:sub==='old'?'old@example.org':sub==='staff'?'staff@example.org':'test@example.org',email_verified:sub!=='unverified'})
    .setProtectedHeader({alg:'RS256',kid:'test'}).setIssuer('https://accounts.google.com').setSubject(sub)
    .setAudience('fixture').setIssuedAt().setExpirationTime('5m').sign(privateKey)
  return Response.json({id_token})
}
