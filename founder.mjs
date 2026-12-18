import {check,save,now,founderRows} from './store.mjs'

const owner=process.env.SOCIALAGENT_ADMIN_EMAIL?.trim().toLowerCase()

export function isFounder(user,session){
  return !!owner && !user.demo && !!user.googleSub && session.scope===user.id &&
    session.googleSub===user.googleSub && session.googleEmail===owner && user.email===owner
}

export async function feedback(user,body){
  check(!user.demo,'Unavailable in sandbox',403)
  const rating=Number(body.rating)
  check(Number.isInteger(rating)&&rating>=1&&rating<=10,'Choose a rating from 1 to 10')
  const answer={id:user.id,scope:user.id,rating,createdAt:now()}
  for(const key of ['issue','feature']){
    const text=body[key]??''
    check(typeof text==='string'&&text.length<=600)
    answer[key]=text.trim()
  }
  for(const key of ['expected','budget']){
    const value=body[key]
    if(value==null||value==='')continue
    check(/^\d{1,6}(\.\d{1,2})?$/.test(String(value)),'Enter a valid monthly price')
    answer[key]=Number(value)
  }
  await save('feedback',answer)
  return {}
}

function median(values){
  const sorted=values.filter(Number.isFinite).sort((a,b)=>a-b)
  const n=sorted.length
  return {count:n,value:n?(sorted[Math.floor((n-1)/2)]+sorted[Math.floor(n/2)])/2:null}
}

export async function dashboard(user,session){
  check(isFounder(user,session),'Access denied',403)
  const rows=await founderRows(user.id)
  const answers=rows.filter(r=>r.answer).map(r=>typeof r.answer==='string'?JSON.parse(r.answer):r.answer)
    .sort((a,b)=>b.createdAt.localeCompare(a.createdAt))
  const count=field=>rows.filter(r=>r[field]).length
  return {
    registered:rows.length,connected:count('connected'),published:count('published'),signedIn:count('active'),
    recent:rows.filter(r=>Date.parse(r.joined)>=Date.now()-7*86400000).length,
    responses:answers.length,rating:answers.length?answers.reduce((s,a)=>s+a.rating,0)/answers.length:null,
    expected:median(answers.map(a=>a.expected)),budget:median(answers.map(a=>a.budget)),
    comments:answers.filter(a=>a.issue||a.feature).map(({createdAt,issue,feature})=>({createdAt,issue,feature}))
  }
}
