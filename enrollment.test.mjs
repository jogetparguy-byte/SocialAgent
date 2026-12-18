import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'

test('Private cohort: Google invite, survey gate and live session revocation',async t=>{
  const base='http://127.0.0.1:17969'
  const data=mkdtempSync(tmpdir()+'/sa-enrollment-')
  const server=spawn(process.execPath,['--import','./fixtures/google-login.mjs','server.mjs'],{env:{
    BASE_URL:base,DATA_DIR:data,GOOGLE_CLIENT_ID:'fixture',GOOGLE_CLIENT_SECRET:'fixture',
    SOCIALAGENT_ADMIN_EMAIL:'test@example.org',SOCIALAGENT_TEST_EMAILS:' STAFF@example.org ',SOCIALAGENT_EARLY_ACCESS:'1'
  },stdio:['ignore','pipe','inherit']})
  t.after(async()=>{if(server.kill())await once(server,'exit');rmSync(data,{recursive:true})})
  await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('startup')})])
  const api=(path,cookie='',body)=>fetch(base+'/api/'+path,{method:body?'POST':'GET',
    headers:{cookie,origin:base,'content-type':'application/json'},body:JSON.stringify(body)})
  const cookie=r=>r.headers.get('set-cookie')?.split(';')[0]
  async function google(sub,invite){
    const r=await api('google-login','',{invite})
    const params=new URL((await r.json()).url).searchParams
    const code=[params.get('nonce'),params.get('code_challenge'),sub].join('.')
    const result=await fetch(params.get('redirect_uri')+'?state='+params.get('state')+'&code='+code,{headers:{cookie:cookie(r)},redirect:'manual'})
    return cookie(result)
  }
  assert.equal((await api('access')).status,401)
  assert.equal(await google('old'),undefined)
  const admin=await google('first')
  assert.ok(admin)
  const checkCounts=async(used,registered)=>{
    const access=await (await api('access',admin)).json()
    assert.equal(access.limit,1000)
    assert.equal(access.used,used)
    assert.equal((await (await api('founder',admin)).json()).registered,registered)
  }
  const answers={role:'Creator',channel:'YouTube',frequency:'Daily',agent:'Codex',readiness:'Within 7 days',goal:'Publish release videos',feedback:true}
  await api('waitlist','',{...answers,name:'Tester',email:'staff@example.org'})
  const staff=await google('staff')
  assert.ok(staff)
  assert.equal((await api('founder',staff)).status,403)
  assert.equal((await (await api('state',staff)).json()).trial,null)
  await checkCounts(0,0)
  await api('waitlist','',{...answers,name:'Owner',email:'test@example.org'})
  assert.deepEqual((await (await api('access',admin)).json()).rows,[])
  const person={name:'Participant',email:'old@example.org'}
  assert.match(await (await fetch(base)).text(),/Founding 1,000/)
  assert.equal((await api('waitlist','',person)).status,400)
  for(const invalid of [{role:'Unknown'},{feedback:false},{goal:' '}])
    assert.equal((await api('waitlist','',{...answers,...person,...invalid})).status,400)
  assert.equal((await api('waitlist','',{...answers,...person,status:'invited'})).status,200)
  const {rows}=await (await api('access',admin)).json()
  assert.deepEqual(rows[0].answers,answers)
  assert.equal(rows[0].status,'pending')
  const change=action=>api('access',admin,{action,ids:[rows[0].id]})
  const {invitations}=await (await change('approve')).json()
  await checkCounts(1,0)
  const invite=invitations[0].code
  const wrong=await api('signup','',{...person,email:'other@example.org',password:'long-passphrase',invite})
  assert.equal(wrong.status,403)
  const participant=await google('old',invite)
  assert.ok(participant)
  await checkCounts(1,1)
  for(const key of ['founder','access','surveys'])assert.equal((await api(key,participant)).status,403)
  const state=async()=>await (await api('state',participant)).json()
  assert.equal((await state()).survey.due,1)
  assert.equal((await api('approve',participant,{})).status,409)
  const form={day:1,answers:{role:'Freelancer',accounts:'1'}}
  assert.equal((await api('survey',participant,form)).status,200)
  assert.equal((await api('survey',participant,form)).status,409)
  assert.equal((await state()).survey.due,null)
  assert.equal((await (await api('surveys?day=1',admin)).json()).responses.length,1)
  assert.equal((await change('cancel')).status,200)
  assert.equal((await state()).trial.status,'cancelled')
  assert.equal((await api('project',participant,{name:'Blocked'})).status,403)
  assert.equal((await api('logout',participant,{})).status,200)
})
