import {questions} from './public/questions.js'
import {isInternalEmail} from './internal-access.mjs'
import {timingSafeEqual} from 'node:crypto'
import {all,base,check,cloud,db,digest,get,now,save,sql,str,transaction,uid,userByEmail} from './store.mjs'

export const enabled=process.env.SOCIALAGENT_EARLY_ACCESS==='1'
const day=86400000, maximum=1000
const defaults={id:'founding',open:true,limit:maximum}
const settings=()=>get('accessConfig',defaults.id)
const snapshot=()=>[settings(),all('waitlist',undefined,2147483647),all('trials',undefined,maximum)]
const participants=rows=>rows.filter(row=>!isInternalEmail(row.email))
const occupied=rows=>rows.filter(row=>row.status==='invited'||row.userId).length

// Serialize seat reservations and redemptions across instances. Each plan validates
// a locked snapshot before writing. SQLite must never yield inside its transaction.
async function locked(read,plan){
  const writes=[]
  const put=(kind,row)=>writes.push({kind,body:{createdAt:now(),...row}})
  if(!cloud){
    db.exec('BEGIN IMMEDIATE')
    try{
      const result=plan(put,...read())
      for(const {kind,body} of writes)save(kind,body)
      db.exec('COMMIT')
      return result
    }catch(error){db.exec('ROLLBACK');throw error}
  }
  return transaction(async()=>{
    const tx=sql()
    await tx`select pg_advisory_xact_lock(1935766371,1)`
    const result=plan(put,...await Promise.all(read()))
    // Batch approvals take a single round trip even for all 1,000 seats.
    if(writes.length)await tx`insert into socialagent.entries(kind,id,scope,body)
      select item->>'kind',item->'body'->>'id','',item->'body'
      from jsonb_array_elements(${tx.json(writes)}::jsonb) as item
      on conflict(kind,id) do update set body=excluded.body`
    return result
  })
}

export async function isOpen(){return ((await settings())||defaults).open}

export async function joinWaitlist(body){
  const name=str(body?.name,80),email=str(body?.email,254).toLowerCase()
  check(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email),'Enter a valid email')
  const answers={goal:str(body.goal,500)}
  check(answers.goal.length>=10,'Describe your workflow in at least 10 characters')
  for(const [key,[label,,options]] of Object.entries(questions)){
    check(options.includes(body[key]),'Choose a valid option for '+label)
    answers[key]=body[key]
  }
  check(body.feedback===true,'Confirm participation in feedback surveys')
  answers.feedback=true
  const id=digest(email)
  return locked(()=>[settings(),get('waitlist',id),userByEmail(email)],(put,config,row,user)=>{
    check((config||defaults).open,'The waitlist is closed',409)
    if(!row&&!user&&!isInternalEmail(email))put('waitlist',{id,name,email,answers,status:'pending'})
    return {}
  })
}

function trialView(trial){
  if(!trial)return null
  const {start,end,cancelled}=trial
  return {start,end,status:cancelled?'cancelled':Date.parse(end)<=Date.now()?'expired':'active'}
}

export async function trialFor(userId){return trialView(await get('trials',userId))}

export async function redeem(email,code,userId){
  check(typeof email==='string'&&typeof userId==='string'&&userId.length>0)
  const normalized=email.trim().toLowerCase()
  const invalid='Use a valid invitation code for this email'
  check(typeof code==='string'&&code.length<=128,invalid,403)
  return locked(()=>[get('waitlist',digest(normalized)),get('trials',userId)],(put,row,existing)=>{
    check(!existing&&row?.email===normalized&&row.status==='invited'&&
      timingSafeEqual(Buffer.from(row.codeHash),Buffer.from(digest(code.trim()))),invalid,403)
    const start=now()
    const trial={id:userId,start,end:new Date(Date.parse(start)+30*day).toISOString(),cancelled:false}
    delete row.codeHash
    put('waitlist',{...row,status:'redeemed',userId})
    put('trials',trial)
    return trialView(trial)
  })
}

export async function listAccess(){
  return locked(snapshot,(_,config=defaults,waitlist,trials)=>{
    const rows=participants(waitlist)
    const byUser=new Map(trials.map(t=>[t.id,t]))
    return {base,open:config.open,limit:config.limit,used:occupied(rows),
      rows:rows.map(({id,email,name,createdAt,status,userId,answers})=>({
        id,email,name,createdAt,status,answers,...trialView(byUser.get(userId))
      }))}
  })
}

export async function manage(body){
  const {action,ids,days,open,limit}=body||{}
  return locked(snapshot,(put,config=defaults,waitlist,trials)=>{
    const rows=participants(waitlist)
    const used=occupied(rows)
    if(action==='settings'){
      check(typeof open==='boolean'&&Number.isInteger(limit)&&limit>=1&&limit<=maximum,'Choose a limit from 1 to 1,000')
      check(limit>=used,'Limit cannot be lower than reserved and redeemed seats',409)
      put('accessConfig',{...config,open,limit})
      return {}
    }
    check(Array.isArray(ids)&&ids.length&&ids.length<=maximum&&ids.length===new Set(ids).size,'Select unique applicants')
    const byId=new Map(rows.map(row=>[row.id,row]))
    const byUser=new Map(trials.map(t=>[t.id,t]))
    const invitations=[]
    if(action==='approve')check(used+ids.length<=config.limit,'Not enough seats available',409)
    if(action==='extend')check(Number.isInteger(days)&&days>=1&&days<=365,'Choose 1 to 365 days')
    for(const id of ids){
      const row=byId.get(id)
      check(row,'Applicant not found',404)
      const requireStatus=(...allowed)=>check(allowed.includes(row.status),'Applicant status changed. Refresh and try again.',409)
      switch(action){
        case 'approve':
        case 'reissue':{
          if(action==='approve')requireStatus('pending','rejected')
          else requireStatus('invited')
          const code=uid()
          put('waitlist',{...row,status:'invited',codeHash:digest(code)})
          invitations.push({id,email:row.email,code})
          break
        }
        case 'reject':
          requireStatus('pending')
          put('waitlist',{...row,status:'rejected'})
          break
        case 'revoke':
          requireStatus('invited')
          delete row.codeHash
          put('waitlist',{...row,status:'pending'})
          break
        case 'cancel':
        case 'extend':{
          requireStatus('redeemed')
          const trial=byUser.get(row.userId)
          check(trial&&!trial.cancelled,'Trial unavailable',409)
          if(action==='cancel')put('trials',{...trial,cancelled:true})
          else put('trials',{...trial,end:new Date(Math.max(Date.now(),Date.parse(trial.end))+days*day).toISOString()})
          break
        }
        default:check(false,'Unknown access action')
      }
    }
    return invitations.length?{invitations}:{}
  })
}
