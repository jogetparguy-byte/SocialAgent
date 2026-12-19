import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {createServer} from 'node:net'
import {once} from 'node:events'
import {mkdtemp,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {setTimeout as wait} from 'node:timers/promises'

const live = process.env.SA_CHAT_LIVE === '1'
test('Codex chat handshake, attachment, resume, revocation and shutdown',{timeout:live?420000:20000},async t=>{
  const probe=createServer().listen(0,'127.0.0.1')
  await once(probe,'listening')
  const origin='http://127.0.0.1:'+probe.address().port
  await new Promise(resolve=>probe.close(resolve))
  const dir=await mkdtemp(tmpdir()+'/sa-test-')
  const server=spawn(process.execPath,['server.mjs'],{env:{PATH:process.env.PATH,BASE_URL:origin,DATA_DIR:dir},stdio:['ignore','pipe','inherit']})
  t.after(async()=>{
    if(server.kill()) await once(server,'exit')
    await rm(dir,{recursive:true,force:true})
  })
  const [ready]=await once(server.stdout,'data')
  assert.ok(ready.toString().includes(origin))
  let cookie=''
  async function api(route,body){
    const r=await fetch(origin+'/api/'+route,{method:body?'POST':'GET',headers:{cookie,'content-type':'application/json'},body:JSON.stringify(body)})
    if(r.headers.has('set-cookie')) cookie=r.headers.get('set-cookie').split(';')[0]
    assert.equal(r.status,200,route)
    return r.json()
  }
  await api('signup',{name:'Test',email:'chat@example.org',password:'test-passphrase'})
  await api('connect',{provider:'sandbox'})
  const {accounts}=await api('state')
  const {token}=await api('key',{name:'Chat',accountIds:[accounts[0].id],scopes:['read','draft']})
  const keyId=(await api('state')).keys[0].id
  if(!live) await writeFile(dir+'/codex',`#!/usr/bin/env node
const fs=require('node:fs')
const prompt=fs.readFileSync(0,'utf8')
const resume=process.argv.includes('resume')
if(resume ? !process.argv.includes('test-thread') : fs.readFileSync(prompt.split('\\n')[2],'utf8')!=='mint-17')process.exit(1)
for(const event of [{type:'thread.started',thread_id:'test-thread'},{type:'item.completed',item:{type:'agent_message',text:resume?'mint-17':'Local sandbox mint-17'}},{type:'turn.completed'}])console.log(JSON.stringify(event))
`,{mode:0o700})
  const bridge=spawn(process.execPath,['public/codex-connector.js'],{env:{...(live?process.env:{PATH:dir+':'+process.env.PATH}),SOCIALAGENT_TOKEN:token,SOCIALAGENT_ORIGIN:origin},stdio:['pipe','pipe','inherit']})
  t.after(()=>bridge.kill())
  bridge.stdin.write(JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-06-18'}})+'\n')
  assert.ok(JSON.parse((await once(bridge.stdout,'data'))[0]).result)
  let url,session
  for(let i=0;i<20&&!url;i++){
    await wait(50)
    for(let port=41991;port<=41994;port++){
      const base='http://127.0.0.1:'+port
      const status=await fetch(base+'/status',{headers:{origin}}).then(r=>r.json()).catch(()=>null)
      if(status?.keyId===keyId){url=base; session=status.session;break}
    }
  }
  assert.ok(session)
  assert.equal((await fetch(url+'/status',{headers:{origin:'https://example.org'}})).status,403)
  const send=(message,attach=false,id=session)=>{
    const body=new FormData()
    body.set('message',message)
    if(attach)body.append('file',new Blob(['mint-17']),'note.txt')
    return fetch(url+'/chat',{method:'POST',headers:{origin,'X-SocialAgent':id},body})
  }
  assert.equal((await send('x',false,'wrong')).status,403)
  assert.equal((await send(' ')).status,400)
  const first=await (await send('Use list_accounts and read the attached text. Reply only with channel name and the code in the file.',true)).json()
  assert.match(first.answer,/sandbox/i)
  assert.match(first.answer,/mint-17/)
  const second=await (await send('Repeat the previous code only.')).json()
  assert.match(second.answer,/mint-17/)
  await api('revoke',{keyId})
  assert.equal((await send('x')).status,503)
  bridge.stdin.end()
  await once(bridge,'exit')
  await assert.rejects(fetch(url+'/status',{headers:{origin}}))
})
