import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'

test('Google login, binding, replay, existing account and explicit linking',async t=>{
  const base='http://127.0.0.1:17963'
  const data=mkdtempSync(tmpdir()+'/sa-google-')
  const server=spawn(process.execPath,['--import','./fixtures/google-login.mjs','server.mjs'],{env:{BASE_URL:base,DATA_DIR:data},stdio:['ignore','pipe','inherit']})
  t.after(async()=>{if(server.kill())await once(server,'exit');rmSync(data,{recursive:true})})
  await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('startup')})])
  const post=(key,body={},cookie='')=>fetch(base+'/api/'+key,{method:'POST',headers:{origin:base,'content-type':'application/json',cookie},body:JSON.stringify(body)})
  const cookie=r=>r.headers.get('set-cookie').split(';')[0]
  const state=async r=>(await fetch(base+'/api/state',{headers:{cookie:cookie(r)}})).json()
  async function begin(sub,session=''){
    const r=await post(session?'google-link':'google-login',{},session)
    const params=new URL((await r.json()).url).searchParams
    assert.equal(params.get('redirect_uri'),base+'/auth/google/callback')
    const code=[params.get('nonce'),params.get('code_challenge'),sub].join('.')
    return (binding=cookie(r))=>fetch(params.get('redirect_uri')+'?state='+params.get('state')+'&code='+code,{headers:{cookie:binding+'; '+session},redirect:'manual'})
  }
  assert.equal((await post('google-login')).status,409)
  writeFileSync(data+'/google-client.json',JSON.stringify({web:{client_id:'fixture',client_secret:'fixture',redirect_uris:[base+'/auth/google/callback']}}))
  const rejected=r=>assert.match(r.headers.get('location'),/^\/\?error=/)
  rejected(await (await begin('unverified'))())
  const callback=await begin('first')
  rejected(await callback(''))
  const first=await state(await callback())
  assert.equal(first.user.googleLinked,true)
  rejected(await callback())
  assert.equal((await state(await (await begin('first'))())).projectId,first.projectId)
  const existing=await post('signup',{name:'Old',email:'old@example.org',password:'long-test-passphrase'})
  rejected(await (await begin('old'))())
  rejected(await (await begin('first',cookie(existing)))())
  assert.equal((await (await begin('old',cookie(existing)))()).headers.get('location'),'/#settings')
  assert.equal((await state(await (await begin('old'))())).projectId,(await existing.json()).projectId)
})
