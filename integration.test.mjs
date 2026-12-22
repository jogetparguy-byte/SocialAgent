import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {once} from 'node:events'
import {setTimeout as wait} from 'node:timers/promises'
const base='http://127.0.0.1:17948'
const data=mkdtempSync(tmpdir()+'/sa-')
let server
async function start(){
 server=spawn(process.execPath,['--import','./fixtures/youtube.mjs','server.mjs'],{env:{PATH:process.env.PATH,TIKTOK_CLIENT_KEY:'test',TIKTOK_CLIENT_SECRET:'test-secret',GOOGLE_CLIENT_ID:'fixture',GOOGLE_CLIENT_SECRET:'fixture-secret',DATA_DIR:data,BASE_URL:base},stdio:['ignore','pipe','inherit']})
 await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('Server failed')})])
}
async function stop(){if(server.exitCode==null&&server.kill())await once(server,'exit')}
function client(){
 let cookie=''
 const request=async (route,data,status=200,headers={})=>{
  const r=await fetch(base+'/api/'+route,{method:data===undefined?'GET':'POST',headers:{cookie,'Content-Type':'application/json',...headers},body:Buffer.isBuffer(data)?data:JSON.stringify(data)})
  if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0]
  assert.equal(r.status,status,route+' '+r.status)
  return r.json()
 }
 request.follow=async url=>(await fetch(url,{headers:{cookie},redirect:'manual'})).headers.get('location')
 return request
}
async function rpc(token,name,args={},status=200){
 const r=await fetch(base+'/mcp',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token,Accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})})
 assert.equal(r.status,status)
 if(status===200)return r.json()
}
test('end to end with isolated server, no external network',async t=>{
 t.after(async()=>{await stop();rmSync(data,{recursive:true,force:true})})
 await start()
 const a=client(),b=client(),credentials={name:'Test',email:'a@example.org',password:'test-passphrase'}
 await t.test('sessions, origin, paid features disabled',async()=>{
  await a('state',undefined,401)
  await a('signup',credentials,403,{origin:'https://example.com'})
  await a('signup',credentials)
  await a('billing',{plan:'Pro'},400)
  await a('connect',{provider:'instagram'},400)
  await a('connect',{provider:'sandbox'})
  await b('demo',{})
 })
 const {accounts:[{id}],projectId}=await a('state')
 const accountIds=[id]
 const {token}=await a('key',{name:'Codex',accountIds,scopes:['read','draft']})
 let draft
 await t.test('agent can draft but cannot approve or read comments',async()=>{
  assert.equal((await rpc(token,'create_draft',{accountIds,text:'hello'})).result.isError??false,false)
  draft=(await a('state')).drafts[0]
  assert.equal(draft.agent,'Codex')
  assert.equal(draft.status,'pending')
  assert.ok((await rpc(token,'approve',{draftId:draft.id})).error)
  assert.ok((await rpc(token,'list_comments',{accountId:id,postId:'x'})).result.isError)
 })
 const draftId=draft.id
 await t.test('other user and project cannot access drafts',async()=>{
  await b('reject',{draftId},404)
  await b('switch',{projectId},404)
  await a('project',{name:'Separate'})
  await a('approve',{draftId,version:draft.version},404)
  await a('switch',{projectId})
 })
 await t.test('upload validation, edit invalidates approval, pause survives restart',async()=>{
  await a('upload',Buffer.from('bad'),400,{'Content-Type':'image/jpeg'})
  const {id:mediaId}=await a('upload',Buffer.from([255,216,255,217]),200,{'Content-Type':'image/jpeg'})
  await a('edit',{draftId,text:'edited',accountIds,mediaId})
  await a('deleteMedia',{mediaId},400)
  await a('approve',{draftId,version:draft.version},409)
  const {version}=(await a('state')).drafts[0]
  await a('pause',{paused:true})
  await a('approve',{draftId,version})
  await a('approve',{draftId,version},409)
  await stop();await start();await wait(1400)
  assert.equal((await a('state')).drafts[0].status,'scheduled')
  await a('pause',{paused:false})
  await wait(1400)
  const done=(await a('state')).drafts[0]
  assert.equal(done.status,'published')
  assert.equal(done.results.length,1)
 })
 await t.test('read comments, reply review, analytics, cancellation',async()=>{
  const postId=(await a('state')).drafts[0].results[0].id
  const input={accountId:id,postId}
  const {comments}=await a('comments',input)
  assert.equal((await a('analytics',input)).analytics.comments,2)
  await a('reply',{...input,commentId:'other',text:'ok'},404)
  const reply=await a('reply',{...input,commentId:comments[0].id,text:'Thanks!'})
  await a('reject',{draftId:reply.id})
  await a('draft',{accountIds,text:'Later',scheduledAt:'2099-01-01T00:00:00Z'})
  const d=(await a('state')).drafts[0]
  await a('approve',{draftId:d.id,version:d.version})
  await a('cancel',{draftId:d.id})
  assert.equal((await a('state')).drafts[0].status,'cancelled')
 })
 await t.test('OAuth callback bound to session, one-time state and private delivery',async(t)=>{
  const {url}=await a('connect',{provider:'youtube'})
  const params=new URL(url).searchParams
  const callback=params.get('redirect_uri')+'?code=fixture&state='+params.get('state')
  assert.ok((await b.follow(callback)).includes('error'))
  assert.equal(await a.follow(callback),'/?connected=youtube')
  assert.ok((await a.follow(callback)).includes('error'))
  const state=await a('state')
  assert.ok(!JSON.stringify(state).includes('fake-credential'))
  const yt=state.accounts.find(c=>c.provider==='youtube')
  const {id:mediaId}=await a('upload',Buffer.from('0000ftypisom'),200,{'Content-Type':'video/mp4'})
  const payload={accountIds:[yt.id],title:'Test upload',text:'Video',mediaId}
  assert.ok((await rpc(token,'create_draft',payload)).result.isError)
  await a('draft',payload)
  const d=(await a('state')).drafts[0]
  await a('approve',{draftId:d.id,version:d.version})
  await wait(1600)
  assert.equal((await a('state')).drafts[0].results[0].id,'private-video')
  await t.test('only approved videos auto-post when due, without a browser',async()=>{
   const scheduledAt=new Date(Date.now()+3000).toISOString()
   const pending=await a('draft',{...payload,scheduledAt})
   const approved=await a('draft',{...payload,scheduledAt})
   const read=async id=>(await a('state')).drafts.find(d=>d.id===id)
   await a('approve',{draftId:approved.id,version:(await read(approved.id)).version})
   await wait(1450)
   assert.equal((await read(approved.id)).status,'scheduled')
   await wait(3300)
   const sent=await read(approved.id)
   assert.equal(sent.status,'published')
   assert.deepEqual(sent.results.map(r=>r.id),['private-video'])
   assert.equal((await read(pending.id)).status,'pending')
   await a('reject',{draftId:pending.id})
  })
  await a('disconnect',{accountId:yt.id})
 })
 await t.test('TikTok Connect, approved upload and status checks',async()=>{
  const denied=new URL((await a('connect',{provider:'tiktok'})).url).searchParams
  const rejected=await a.follow(denied.get('redirect_uri')+'?code=reject&state='+denied.get('state'))
  assert.match(decodeURIComponent(rejected),/rejected the app credentials/)
  assert.doesNotMatch(rejected,/private/)
  const {url}=await a('connect',{provider:'tiktok'})
  const params=new URL(url).searchParams
  assert.equal(params.get('scope'),'user.info.basic,video.upload')
  const callback=params.get('redirect_uri')+'?code=fixture&state='+params.get('state')
  assert.equal(await a.follow(callback),'/?connected=tiktok#channels')
  assert.match(await a.follow(callback),/error=/)
  const state=await a('state')
  const creator=state.accounts.find(c=>c.provider==='tiktok')
  assert.equal(creator.name,'Test Creator')
  const media=state.media.find(m=>m.mime==='video/mp4')
  const {id:draftId}=await a('draft',{accountIds:[creator.id],text:'Caption',mediaId:media.id})
  const read=async()=>(await a('state')).drafts.find(d=>d.id===draftId)
  await a('approve',{draftId,version:(await read()).version})
  await wait(1700)
  assert.equal((await read()).status,'transferring')
  const body={draftId,accountId:creator.id}
  await b('tiktok-status',body,404)
  await a('tiktok-status',body)
  assert.equal((await read()).status,'inbox')
  await a('tiktok-status',body)
  assert.equal((await read()).status,'published')
  assert.equal((await read()).results.length,1)
  await a('tiktok-creator',{accountId:creator.id},400)
  await b('connect',{provider:'tiktok',upgrade:creator.id},400)
  await b('tiktok-creator',{accountId:creator.id},404)
  const upgrade=new URL((await a('connect',{provider:'tiktok',upgrade:creator.id})).url).searchParams
  assert.equal(upgrade.get('scope'),'user.info.basic,video.upload,video.publish')
  assert.equal(await a.follow(upgrade.get('redirect_uri')+'?code=direct&state='+upgrade.get('state')),'/?connected=tiktok#channels')
  assert.equal((await a('tiktok-creator',{accountId:creator.id})).max,60)
  const fresh=await a('draft',{accountIds:[creator.id],text:'Caption',mediaId:media.id})
  const latest=async()=>(await a('state')).drafts.find(d=>d.id===fresh.id)
  const approval={draftId:fresh.id,version:(await latest()).version}
  const direct={privacy:'SELF_ONLY',duration:7,privateAccount:true,branded:false,comment:true,consent:true}
  for(const change of [{consent:false},{privateAccount:false},{branded:true},{duet:true},{duration:61},{privacy:'PUBLIC_TO_EVERYONE'}]){
    await a('approve',{...approval,direct:{...direct,...change}},400)
  }
  await a('approve',{...approval,direct})
  await a('approve',{...approval,direct},409)
  await wait(1800)
  assert.equal((await latest()).results[0]?.id,'v_pub_url~v2.1234')
  await a('tiktok-status',{accountId:creator.id,draftId:fresh.id})
  assert.equal((await latest()).status,'published')
  await a('disconnect',{accountId:creator.id})
 })
 await t.test('key revocation, log out and log in',async()=>{
  await a('revoke',{keyId:(await a('state')).keys[0].id})
  await rpc(token,'list_accounts',{},401)
  await a('logout',{})
  await a('state',undefined,401)
  await a('login',credentials)
 })
})
