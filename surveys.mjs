import {all,check,cloud,save,sql,transaction} from './store.mjs'

const days=[1,7,15,27]
const dayMs=86400000
const choice=(key,label,options)=>({key,label,options,type:'select'})
const note=(key,label)=>({key,label,type:'text'})
const price=(key,label)=>({key,label,type:'price'})
const surveys={
  1:{title:'Your workflow',questions:[
    choice('role','What best describes your work?',['Content creator','Small business owner','Social media manager','Freelancer','Agency','Other']),
    choice('accounts','How many social accounts do you manage?',['0','1','2–5','6–10','11+']),
    note('tools','Which tools do you use today?'),
    note('challenge','What is the hardest part of managing your channels?')
  ]},
  7:{title:'Your first week',questions:[
    choice('scheduled','Did you schedule a first post?',['Yes','I tried but could not','I have not tried yet']),
    choice('rating','How would you rate your experience from 1 to 10?',Array.from({length:10},(_,i)=>String(i+1))),
    note('issue','What went wrong or felt confusing?'),
    note('feature','What would you like us to add?')
  ]},
  15:{title:'How useful is SocialAgent?',questions:[
    choice('pmf','How would you feel if you could no longer use SocialAgent?',['Very disappointed','Somewhat disappointed','Not disappointed','I already stopped using it']),
    choice('saved','How much time do you save each week?',['None','Under 1 hour','1–3 hours','4–7 hours','8+ hours','Unsure']),
    note('value','What has been most useful?'),
    note('barrier','What stops you from using it more often?')
  ]},
  27:{title:'Subscription pricing',questions:[
    price('expected','What monthly price do you expect us to charge?'),
    price('cheap','At what price would you doubt its quality?'),
    price('bargain','What price would be a bargain?'),
    price('expensive','What price feels high but still worth considering?'),
    price('tooMuch','At what price would you rule it out?'),
    price('budget','How much would you personally pay per month?')
  ]}
}

export async function surveyState(user,trial){
  if(!user?.id||user.demo||trial?.status!=='active')return null
  const start=Date.parse(trial.start),end=Date.parse(trial.end)
  const responses=await all('survey',user.id)
  const now=Date.now()
  if(!(start<=now&&now<end))return null
  const completed=days.filter(d=>responses.some(r=>r.day===d))
  const next=days.find(d=>!completed.includes(d))
  const at=start+(next-1)*dayMs
  const due=at<=now?next:null
  return {completed,due,nextAt:at>now&&at<end?new Date(at).toISOString():null,...(due?surveys[due]:{})}
}

function validate(questions,input){
  check(input&&typeof input==='object'&&!Array.isArray(input),'Missing answers')
  const answers={}
  for(const q of questions){
    const raw=input[q.key]
    if(q.type==='select'){
      check(q.options.includes(raw),'Choose an option for each question')
      answers[q.key]=raw
    }else if(q.type==='text'){
      check(raw===undefined||typeof raw==='string'&&raw.length<=240,'Keep each answer within 240 characters')
      if(raw?.trim())answers[q.key]=raw.trim()
    }else{
      if(raw===undefined||raw==='')continue
      check(['string','number'].includes(typeof raw)&&/^\d{1,6}(\.\d{1,2})?$/.test(String(raw)),'Enter a non-negative USD price with up to two decimals')
      answers[q.key]=Number(raw)
    }
  }
  check(Object.keys(answers).length,'Enter at least one price. Zero is valid.')
  return answers
}

const pending=new Set()
export async function submitSurvey(user,trial,body){
  check(user?.id&&!user.demo,'Trial required',403)
  check(!pending.has(user.id),'A response is already being saved',409)
  pending.add(user.id)
  try{
    return await transaction(async()=>{
      if(cloud)await sql()`select id from socialagent.entries where kind='users' and id=${user.id} for update`
      const state=await surveyState(user,trial)
      check(state?.due&&state.due===body?.day,'This check-in is not due. Refresh to see your current check-in.',409)
      const answers=validate(state.questions,body.answers)
      await save('survey',{id:user.id+'-'+state.due,scope:user.id,day:state.due,answers})
      return {day:state.due}
    })
  }finally{pending.delete(user.id)}
}

function median(rows,key){
  const values=rows.map(r=>r.answers[key]).filter(Number.isFinite).sort((a,b)=>a-b)
  const n=values.length
  return {count:n,value:n?(values[Math.floor((n-1)/2)]+values[Math.floor(n/2)])/2:null}
}

export async function surveyReport(selected){
  const rows=await all('survey')
  const stages=days.map(day=>({day,title:surveys[day].title,count:rows.filter(r=>r.day===day).length}))
  const day=selected==null?stages.find(s=>s.count)?.day||1:Number(selected)
  check(days.includes(day),'Invalid check-in')
  const responses=rows.filter(r=>r.day===day).map(({answers,createdAt})=>({answers,createdAt}))
  const prices=rows.filter(r=>r.day===27)
  const medians=Object.fromEntries(surveys[27].questions.map(q=>[q.key,median(prices,q.key)]))
  return {day,stages,medians,responses,questions:surveys[day].questions}
}
