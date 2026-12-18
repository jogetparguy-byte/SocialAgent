// Only run against a fresh, disposable local database.
import postgres from 'postgres'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {randomBytes} from 'node:crypto'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
const url=process.env.TEST_DATABASE_URL
assert.equal(new URL(url).hostname,'127.0.0.1')
const db=postgres(url),base='http://127.0.0.1:49381',port='49381'
const env={SOCIALAGENT_ADMIN_EMAIL:'test@example.org',DATA_DIR:'/tmp/socialagent-nonexistent-fixture',GOOGLE_CLIENT_ID:'fixture',GOOGLE_CLIENT_SECRET:'fixture',PATH:process.env.PATH,SOCIALAGENT_DATABASE_URL:url,BASE_URL:base,PORT:port,TOKEN_KEY:randomBytes(32).toString('base64'),CRON_SECRET:randomBytes(24).toString('hex')}
let server,cookie=''
async function start(){
  server=spawn(process.execPath,['--import','./fixtures/google-login.mjs','server.mjs'],{env,stdio:['ignore','pipe','inherit']})
  await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('Startup failed')})])
}
async function stop(){if(server?.kill())await once(server,'exit')}
async function api(path,body,status=200,headers={}){
  const r=await fetch('http://127.0.0.1:'+port+'/api/'+path,{method:body?'POST':'GET',headers:{cookie,'Content-Type':'application/json',...headers},body:JSON.stringify(body)})
  assert.equal(r.status,status,path)
  if(r.headers.has('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0]
  return r.json()
}
try{
  await db.unsafe("create role anon;create role authenticated;create role service_role;create schema storage;create table storage.buckets(id text,name text,public boolean,file_size_limit int,allowed_mime_types text[]);")
  await db.unsafe(readFileSync('supabase/migrations/202612160001_socialagent.sql','utf8'))
  await start()
  const credentials={email:'fixture@example.org',name:'Fixture',password:'random-strong-test-1'}
  await api('signup',credentials)
  await api('signup',credentials,409)
  await stop()
  await start()
  assert.equal((await api('state')).user.email,credentials.email)
  await api('logout',{})
  await api('state',undefined,401)
  await api('login',{...credentials,password:'incorrect-pass'},401)
  await api('login',credentials)
  await api('founder',undefined,403)
  await api('feedback',{rating:9,expected:17,budget:0,feature:'More filters'})
  await api('cron/tick',undefined,403)
  await api('cron/tick',undefined,200,{authorization:'Bearer '+env.CRON_SECRET})
  await api('connect',{provider:'sandbox'})
  const accountIds=(await api('state')).accounts.map(a=>a.id)
  await api('draft',{text:'Local scheduled fixture',accountIds})
  const [draft]=(await api('state')).drafts
  await api('approve',{draftId:draft.id,version:draft.version})
  await db`insert into socialagent.entries(kind,id,body) values ('projects','paused','{"id":"paused","paused":true}')`
  await db`insert into socialagent.entries(kind,id,scope,body)
    select 'drafts','old'||n,'paused',jsonb_build_object('id','old'||n,'scope','paused','status','scheduled','scheduledAt','2000-01-01')
    from generate_series(1,12) n`
  await db`insert into socialagent.entries(kind,id,scope,body) values
    ('drafts','stalled','paused','{"id":"stalled","scope":"paused","status":"processing","startedAt":"2000-01-01"}'),
    ('drafts','running','paused','{"id":"running","scope":"paused","status":"processing","startedAt":"2099-01-01"}')`
  await api('cron/tick',undefined,200,{authorization:'Bearer '+env.CRON_SECRET})
  const [published]=(await api('state')).drafts
  assert.equal(published.status,'published')
  assert.equal(published.results.length,1)
  assert.ok((await api('state')).lastTick)
  const statuses=await db`select id,body->>'status' as status from socialagent.entries where id in ('stalled','running','old1') order by id`
  assert.deepEqual(statuses.map(d=>d.status),['scheduled','processing','failed'])
  console.log('PASS paused backlog, stale recovery, active dispatch protection and worker heartbeat')
  const [stats]=await db`select * from socialagent.daily`
  assert.deepEqual([stats.registrations,stats.returning_logins,stats.active_users,stats.password_sessions].map(Number),[1,1,1,2])
  const [user]=await db`select * from socialagent.users`
  assert.equal(Number(user.successful_sessions),2)
  assert(!('hash' in user))
  for(let i=0;i<2;i++){
    const {url}=await api('google-login',{},200,{origin:base})
    const q=new URL(url).searchParams
    const code=[q.get('nonce'),q.get('code_challenge'),'first'].join('.')
    const callback=q.get('redirect_uri')+'?state='+q.get('state')+'&code='+code
    const r=await fetch(callback,{headers:{cookie},redirect:'manual'})
    assert.equal(r.headers.get('location'),'/')
    cookie=r.headers.get('set-cookie').split(';')[0]
    const stats=await api('founder')
    assert.equal(stats.registered,1)
    assert.equal(stats.rating,9)
    assert.equal(stats.budget.value,0)
    assert.equal(stats.comments[0].feature,'More filters')
    const replay=await fetch(callback,{headers:{cookie},redirect:'manual'})
    assert.match(replay.headers.get('location'),/^\/\?error=/)
  }
  const [daily]=await db`select * from socialagent.daily`
  assert.deepEqual([daily.registrations,daily.returning_logins,daily.active_users,daily.google_sessions].map(Number),[2,2,2,2])
  console.log('PASS Google signup, returning user, replay protection, scheduled sandbox delivery')
  console.log('PASS PostgreSQL signup, duplicate, restart, session, logout, failed and successful login, cron auth, analytics')
}finally{await stop();await db.end()}
