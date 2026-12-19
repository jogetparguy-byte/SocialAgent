import {test,after} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'

const dir=mkdtempSync(tmpdir()+'/sa-access-')
process.env.DATA_DIR=dir
process.env.BASE_URL='http://127.0.0.1:4187'
delete process.env.SOCIALAGENT_DATABASE_URL
delete process.env.VERCEL
const {db,save,get,digest}=await import('./store.mjs')
const {joinWaitlist,listAccess,isOpen,manage,redeem,trialFor}=await import('./access.mjs')
after(()=>{db.close();rmSync(dir,{recursive:true})})
const day=86400000
const email='tester@example.org',id=digest(email)
const second='other@example.org',id2=digest(second)
const answers={role:'Creator',channel:'YouTube',frequency:'Daily',agent:'Codex',readiness:'Within 7 days',goal:'Publish release videos',feedback:true}
const apply=(email,name='Tester')=>joinWaitlist({name,email,...answers})
const act=(action,ids=[id],days)=>manage({action,ids,days})
const configure=(open,limit)=>manage({action:'settings',open,limit})

test('Waitlist validates, deduplicates, hides user status and respects closure',async()=>{
  await assert.rejects(apply('invalid'),{status:400})
  save('users',{email:'existing@example.org'})
  assert.deepEqual(await apply('existing@example.org'),{})
  assert.deepEqual(await apply(email),{})
  await apply(email.toUpperCase(),'Changed')
  const {rows,limit,used}=await listAccess()
  assert.equal(limit,1000)
  assert.equal(used,0)
  assert.equal(rows.length,1)
  assert.deepEqual(rows[0].answers,answers)
  assert.equal(rows[0].name,'Tester')
  assert.equal(await trialFor('legacy'),null)
  await assert.rejects(configure(false,1001),{status:400})
  await configure(false,2)
  assert.equal(await isOpen(),false)
  await assert.rejects(apply(second),{status:409})
  await configure(true,2)
  await apply(second)
})

test('Batch validation is atomic. Reissue invalidates old codes, revoke frees a seat',async()=>{
  await assert.rejects(act('reject',[id,'missing']),{status:404})
  await assert.rejects(act('approve',[id,id]),{status:400})
  await act('reject')
  await apply(email)
  assert.equal(get('waitlist',id).status,'rejected')
  const {invitations}=await act('approve',[id,id2])
  assert.equal(invitations.length,2)
  assert.notEqual(invitations[0].code,invitations[1].code)
  assert.equal((await listAccess()).used,2)
  assert(!JSON.stringify(await listAccess()).includes('codeHash'))
  assert(!JSON.stringify(get('waitlist',id)).includes(invitations[0].code))
  await assert.rejects(configure(true,1),{status:409})
  await act('reissue')
  await assert.rejects(redeem(email,invitations[0].code,'user'),{status:403})
  await act('revoke',[id2])
  await assert.rejects(redeem(second,invitations[1].code,'user2'),{status:403})
  assert.equal((await listAccess()).used,1)
  await configure(true,1)
  await assert.rejects(act('approve',[id2]),{status:409})
})

test('Email-bound single redemption and exact 30-day window, extension, expiry and cancellation',async()=>{
  const {invitations:[{code}]}=await act('reissue')
  await configure(false,1)
  await assert.rejects(redeem(second,code,'wrong'),{status:403})
  const trials=await Promise.allSettled(['user','duplicate'].map(u=>redeem(email,code,u)))
  assert.equal(trials.filter(r=>r.status==='fulfilled').length,1)
  const user=trials[0].status==='fulfilled'?'user':'duplicate'
  const trial=await trialFor(user)
  assert.equal(trial.status,'active')
  assert.equal(Date.parse(trial.end)-Date.parse(trial.start),30*day)
  assert(!get('waitlist',id).codeHash)
  await assert.rejects(act('extend',[id],0),{status:400})
  await act('extend',[id],7)
  assert.equal(Date.parse((await trialFor(user)).end)-Date.parse(trial.start),37*day)
  save('trials',{...get('trials',user),end:new Date(Date.now()-day).toISOString()})
  assert.equal((await trialFor(user)).status,'expired')
  await act('extend',[id],3)
  assert.equal((await trialFor(user)).status,'active')
  await act('cancel')
  assert.equal((await trialFor(user)).status,'cancelled')
  await assert.rejects(act('extend',[id],3),{status:409})
  assert.equal((await listAccess()).used,1)
  await assert.rejects(act('approve',[id2]),{status:409})
})

test('Invitation delivery uses the approved code and recipient once, including concurrent clicks',async()=>{
  const {sendInvitation}=await import('./access.mjs')
  const address='invite@example.org',recipient=digest(address)
  await configure(true,10)
  await apply(address,'Casey')
  const {invitations:[{code}]}=await act('approve',[recipient])
  assert(!JSON.stringify(get('waitlist',recipient)).includes(code))
  const messages=[]
  const mailer={async sendMail(message){
    messages.push(message)
    return {accepted:[address]}
  }}
  const send=()=>sendInvitation(recipient,null,mailer)
  const attempts=await Promise.allSettled([send(),send()])
  assert.equal(attempts.filter(r=>r.status==='fulfilled').length,1)
  assert.equal(messages.length,1)
  assert.equal(messages[0].from.address,'socialagentteam@gmail.com')
  assert.deepEqual(messages[0].envelope.to,[address])
  assert(messages[0].text.includes(code))
  assert(messages[0].text.includes('Hi Casey,'))
  assert.equal((await listAccess()).rows.find(r=>r.id===recipient).mail,'sent')
  await assert.rejects(send(),{status:409})
  const {invitations:[replacement]}=await act('reissue',[recipient])
  const row=get('waitlist',recipient)
  delete row.boxed
  save('waitlist',row)
  await assert.rejects(sendInvitation(recipient,code,mailer))
  await sendInvitation(recipient,replacement.code,mailer)
  await act('revoke',[recipient])
  await assert.rejects(send(),{status:409})
})
