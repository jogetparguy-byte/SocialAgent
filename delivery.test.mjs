import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'

process.env.DATA_DIR=mkdtempSync(tmpdir()+'/sa-delivery-')
delete process.env.SOCIALAGENT_DATABASE_URL
const {save,get,due,uid}=await import('./store.mjs')
const {decision,tick,call,recover}=await import('./social.mjs')
test.after(()=>rmSync(process.env.DATA_DIR,{recursive:true,force:true}))
const scope=save('projects',{paused:false}).id
const channel=()=>save('accounts',{scope,provider:'sandbox',name:'Sandbox'}).id
const a=channel(),b=channel(),c=channel()
const base={scope,version:uid(),text:'Sample',accountIds:[a],scheduledAt:'2020-01-01T00:00:00.000Z',status:'scheduled',results:[]}
test('paused backlog cannot block other projects',async()=>{
  const paused=save('projects',{paused:true})
  for(let i=0;i<12;i++)save('drafts',{...base,scope:paused.id})
  const active=save('drafts',base)
  assert.deepEqual(due().map(d=>d.id),[active.id])
  await tick()
  assert.equal(get('drafts',active.id).status,'published')
})
test('partial recovery excludes published and TikTok inbox and requires reapproval',async()=>{
  const d=save('drafts',{...base,status:'partial',accountIds:[a,b,c],results:[
    {accountId:a,status:'published'},{accountId:b,status:'failed'},{accountId:c,status:'inbox'}]})
  const input={draftId:d.id,version:d.version,checked:true,accountIds:[b]}
  for(const patch of [{accountIds:[a]},{accountIds:[c]},{checked:false},{version:'old'}])
    await assert.rejects(decision(scope,'retry',{...input,...patch}))
  const next=await decision(scope,'retry',input)
  await assert.rejects(decision(scope,'retry',input))
  assert.equal(next.status,'pending')
  assert.deepEqual(get('drafts',next.id).accountIds,[b])
  await assert.rejects(decision(scope,'edit',{draftId:next.id,accountIds:[a,b],text:'changed'}))
  await tick()
  assert.equal(get('drafts',next.id).status,'pending')
  await decision(scope,'approve',{draftId:next.id,version:get('drafts',next.id).version})
  await tick()
  assert.deepEqual(get('drafts',next.id).results.map(r=>r.accountId),[b])
  assert.deepEqual(get('drafts',d.id).results,d.results)
})
test('interrupted delivery keeps known results and never automatically replays',async()=>{
  const d=save('drafts',{...base,status:'processing',accountIds:[a,b],results:[{accountId:a,status:'published'}]})
  await recover()
  await tick()
  assert.equal(get('drafts',d.id).status,'failed')
  const next=await decision(scope,'retry',{draftId:d.id,version:d.version,checked:true,accountIds:[b]})
  assert.equal(next.status,'pending')
})
test('human edits retain original author and snapshot without exposing removed channels to MCP',async()=>{
  const agent={scope,agent:'Writer',id:uid(),accountIds:[a,b],scopes:['draft','read']}
  const {id}=await call(agent,'create_draft',{text:'Initial',accountIds:[a,b]})
  for(const text of ['First','Second'])await decision(scope,'edit',{draftId:id,text,accountIds:[a]})
  const d=get('drafts',id)
  assert.equal(d.author,'Writer')
  assert.equal(d.edits,2)
  assert.equal(d.original.text,'Initial')
  const restricted={...agent,accountIds:[a]}
  assert.equal((await call(restricted,'get_status',{draftId:id})).original,undefined)
  assert.ok((await call(restricted,'list_drafts')).every(d=>!d.original))
})
test('separate recoveries reserve only their own channels until rejection',async()=>{
  const d=save('drafts',{...base,status:'failed',accountIds:[a,b]})
  const retry=id=>decision(scope,'retry',{draftId:d.id,version:d.version,checked:true,accountIds:[id]})
  const first=await retry(a)
  await retry(b)
  await assert.rejects(retry(a))
  await decision(scope,'reject',{draftId:first.id})
  assert.equal((await retry(a)).status,'pending')
  await assert.rejects(retry(b))
})
