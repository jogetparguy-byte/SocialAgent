import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createPublicKey,verify} from 'node:crypto'
import {more,blueskyClient} from './more.mjs'

function queue(t,...responses) {
  const calls = []
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    calls.push({url,opts})
    const item = responses.shift()
    return item instanceof Response ? item : Response.json(item)
  })
  t.after(()=>assert.equal(responses.length,0))
  return calls
}
const grant = {access_token:'token',refresh_token:'refresh',expires_in:3600}
const args = {state:'safe-state',redirectUri:'https://example.com/callback',code:'code',verifier:'a'.repeat(50)}
test('Reddit self posts use explicit destinations and detect application errors',async t=>{
  const r = more.reddit
  assert.equal(new URL(r.authUrl(args)).searchParams.get('duration'),'permanent')
  const calls = queue(t,grant,{id:'me',name:'test'},grant,{json:{errors:[],data:{id:'abc'}}},{json:{errors:[['MISSING_FLAIR']]}})
  const me = await r.exchange(args)
  const token = await r.refresh(me.token)
  const post={text:'ok',title:'A title',subreddit:'r/testing'}
  assert.equal((await r.publish(token,post)).id,'abc')
  assert.equal(calls[3].opts.body.get('sr'),'testing')
  await assert.rejects(r.publish(token,post),/rejected/)
  await assert.rejects(r.publish(token,{...post,subreddit:'../test'}),/valid subreddit/)
})
test('Pinterest board selection and validation',async t=>{
  const p=more.pinterest
  const calls = queue(t,grant,{id:'1',username:'test'},{id:'2'},{id:'3'})
  const {token} = await p.exchange(args)
  const post={text:'test',mediaUrl:'https://example.com/test.jpg',boardId:'2',mime:'image/jpeg'}
  assert.equal((await p.publish(token,post)).id,'3')
  assert.equal(JSON.parse(calls[3].opts.body).board_id,'2')
  await assert.rejects(p.publish(token,{...post,mediaUrl:'http://localhost/'}),/HTTPS/)
})
const iss='https://bsky.social'
const bArgs={...args,iss,redirectUri:blueskyClient.redirect_uris[0]}
const id='did:plc:abcdefghijklmnopqrstuvwx'
const pds='https://test.us-east.host.bsky.network'
const doc={id,service:[{id:'#atproto_pds',type:'AtprotoPersonalDataServer',serviceEndpoint:pds}]}
const meta={resource:pds,authorization_servers:[iss]}
const session={...grant,token_type:'DPoP',sub:id,scope:blueskyClient.scope}
const b=more.bluesky
test('Bluesky signs PAR, rotates DPoP-bound tokens and verifies PDS before posting',async t=>{
  const calls = queue(t,Response.json({error:'use_dpop_nonce'},{status:400,headers:{'DPoP-Nonce':'nonce'}}),
    {request_uri:'urn:test'},session,doc,meta,{did:id,handle:'tester.bsky.social'},{...session,refresh_token:'next'},doc,meta,
    {uri:'at://'+id+'/app.bsky.feed.post/abc'})
  assert.equal(new URL(await b.authUrl(bArgs)).searchParams.get('request_uri'),'urn:test')
  const acc=await b.exchange(bArgs)
  assert.equal(acc.id,id)
  const token=await b.refresh(acc.token)
  assert.equal(token.refreshToken,'next')
  assert.equal((await b.publish(token,{text:'Hello'})).id,'abc')
  for(const {url,opts} of calls.filter(c=>c.opts.headers?.DPoP)){
    const [header,payload,sig]=opts.headers.DPoP.split('.')
    const {jwk}=JSON.parse(Buffer.from(header,'base64url'))
    const claims=JSON.parse(Buffer.from(payload,'base64url'))
    assert.equal(claims.htu,url)
    assert.equal(jwk.d,undefined)
    assert.ok(verify('sha256',Buffer.from(header+'.'+payload),{key:createPublicKey({key:jwk,format:'jwk'}),dsaEncoding:'ieee-p1363'},Buffer.from(sig,'base64url')))
  }
  assert.equal(calls.at(-1).opts.headers.Authorization,'DPoP token')
  await assert.rejects(b.exchange(bArgs),/expired/)
})
test('Bluesky refuses foreign authorities and arbitrary PDS URLs',async t=>{
  queue(t,{request_uri:'urn:test'},{...doc,service:[{...doc.service[0],serviceEndpoint:'https://example.org'}]})
  await b.authUrl(bArgs)
  await assert.rejects(b.exchange({...bArgs,iss:'https://example.org'}),/Invalid/)
  await assert.rejects(b.publish({id},{text:'hi'}),/hosted/)
})
