import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'

const directory=mkdtempSync(tmpdir()+'/sa-survey-')
process.env.DATA_DIR=directory
delete process.env.SOCIALAGENT_DATABASE_URL
delete process.env.VERCEL
const {surveyState,submitSurvey,surveyReport}=await import('./surveys.mjs')
const start=Date.parse('2026-01-01T00:00:00Z')
const day=n=>start+(n-1)*86400000
const trial={status:'active',start:new Date(start).toISOString(),end:new Date(day(31)).toISOString()}
const user={id:'trial-user'}
const answers={
  1:{role:'Freelancer',accounts:'2–5',challenge:'<script>test</script>',secret:'must not persist'},
  7:{scheduled:'Yes',rating:'8',issue:'Error',feature:'Editor'},
  15:{pmf:'Very disappointed',saved:'1–3 hours'},
  27:{expected:'22.50',budget:'0'}
}
const submit=(n,who=user,data=answers[n])=>submitSurvey(who,trial,{day:n,answers:data})

test('Trial check-ins follow exact elapsed days, reject future and repeated submissions and exclude identifiers',async t=>{
  t.mock.timers.enable({apis:['Date'],now:start})
  t.after(()=>rmSync(directory,{recursive:true,force:true}))
  assert.equal(await surveyState(user,null),null)
  assert.equal(await surveyState({...user,demo:true},trial),null)
  assert.equal(await surveyState(user,{...trial,status:'cancelled'}),null)
  assert.equal((await surveyState(user,trial)).due,1)
  await assert.rejects(submit(7),{status:409})
  await assert.rejects(submit(1,user,{}),{status:400})
  await assert.rejects(submit(1,user,{...answers[1],tools:'x'.repeat(241)}),{status:400})
  const dupes=await Promise.allSettled([submit(1),submit(1)])
  assert.equal(dupes.filter(v=>v.status==='fulfilled').length,1)
  await assert.rejects(submit(1),{status:409})
  for(const n of [7,15,27]){
    t.mock.timers.setTime(day(n)-1)
    assert.equal((await surveyState(user,trial)).due,null)
    assert.equal(Date.parse((await surveyState(user,trial)).nextAt),day(n))
    t.mock.timers.setTime(day(n))
    assert.equal((await surveyState(user,trial)).due,n)
    if(n===27){
      for(const value of ['-1',{},'1.000','NaN','1e9','']){
        await assert.rejects(submit(27,user,{budget:value}),{status:400})
      }
    }
    await submit(n)
  }
  assert.deepEqual(await surveyState(user,trial),{completed:[1,7,15,27],due:null,nextAt:null})
  const late={id:'trial-late'}
  for(const n of [1,7,15,27]){
    assert.equal((await surveyState(late,trial)).due,n)
    await submit(n,late,n===27?{expected:'17.50',cheap:'2'}:answers[n])
  }
  await assert.rejects(surveyReport('2'),{status:400})
  const report=await surveyReport('27')
  assert.deepEqual(report.stages.map(s=>s.count),[2,2,2,2])
  assert.deepEqual(report.medians.expected,{count:2,value:20})
  assert.deepEqual(report.medians.budget,{count:1,value:0})
  assert.deepEqual(report.medians.bargain,{count:0,value:null})
  assert.doesNotMatch(JSON.stringify(await surveyReport()),/trial-user|trial-late|must not persist/)
  t.mock.timers.setTime(day(31))
  assert.equal(await surveyState(user,trial),null)
  await assert.rejects(submit(1,{id:'expired'}),{status:409})
})
