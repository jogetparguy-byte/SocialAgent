import {directInfo} from './tiktok-direct.mjs'
import {trialFor} from './access.mjs'
async function available(scope){
  const project=await get('projects',scope)
  if(!project)return false
  const trial=project.scope&&await trialFor(project.scope)
  return !trial||trial.status==='active'
}
import {cloud,sql,transaction} from './store.mjs'
import {signedMedia} from './storage.mjs'
import {more} from './more.mjs'
import {providers} from './providers.mjs'
import {extra} from './extra.mjs'
import {all,base,dir,get,need,save,remove,seal,open,check,log,str,uid,now,due,digest} from './store.mjs'

const sandbox={
  name:'Sandbox',configured:true,capabilities:['post','comments','reply','analytics'],
  async publish(){return {id:uid(),status:'published'}},
  async comments(_,postId){return [{id:postId+'-1',author:'Sam (sample)',text:'Can I import projects from GitHub?'},{id:postId+'-2',author:'Lee (sample)',text:'Does the editor support keyboard shortcuts?'}]},
  async reply(){return {id:uid()}},
  async analytics(){return {sample:true,views:482,likes:31,comments:2}}
}
export const channels={sandbox,...providers,...extra,...more}
export function provider(id){
  check(Object.hasOwn(channels,id),'Unknown provider')
  return channels[id]
}
export const limits={Free:2,Indie:10,Pro:30,Agency:100}
export async function allowAccount(user) {
  let n=0
  for(const p of await all('projects',user.id))n+=(await all('accounts',p.id)).filter(a=>a.provider!=='sandbox').length
  const trial=await trialFor(user.id)
  check(n<(trial?3:limits[user.plan]),'Channel limit reached for your plan')
}
export async function connectSandbox(scope){
  const existing=(await all('accounts',scope)).find(a=>a.provider==='sandbox')
  if(existing)return existing
  const a=await save('accounts',{scope,provider:'sandbox',name:'Local sandbox'})
  await log(scope,'Connected local sandbox')
  return a
}
export function viewAccount({id,name,provider,direct}){return {id,name,provider,...(direct?{direct:true}:{})}}
export async function tiktokCreator(scope,id){
  const a=await need('accounts',id,scope)
  check(a.provider==='tiktok'&&a.direct,'Enable Direct Post on this TikTok channel first.')
  try{return await providers.tiktok.creator(await tokenFor(a))}
  catch{check(false,'TikTok creator settings unavailable. Check account access or try again later.',424)}
}
export async function agentFor(raw) {
  if(!raw)return null
  const k=await get('keys',digest(raw))
  if(!k || !await available(k.scope))return null
  return {...k,agent:k.name}
}
export function member(scope){return {scope,agent:'You',human:true}}
async function account(p,id,cap) {
  check(p.human||p.accountIds.includes(id),'Channel outside key permissions',403)
  const a=await need('accounts',id,p.scope)
  if(cap) check(provider(a.provider).capabilities.includes(cap),'Action unavailable on this channel')
  return a
}
const refreshing=new Map()
async function tokenFor(a) {
  if(a.provider==='sandbox')return {}
  const token=open(a.box,a.id)
  const lead=['instagram','threads'].includes(a.provider)?7*86400000:120000
  if(!token.expiresAt||token.expiresAt>Date.now()+lead)return token
  if(!refreshing.has(a.id)){
    const job=Promise.resolve().then(async()=>{
      const next=await provider(a.provider).refresh(token)
      await need('accounts',a.id,a.scope)
      await save('accounts',{...a,box:seal(next,a.id)})
      return next
    }).finally(()=>refreshing.delete(a.id))
    refreshing.set(a.id,job)
  }
  return refreshing.get(a.id)
}
export async function upkeep(){
  for(const a of await all('accounts')){
    if(['threads','instagram'].includes(a.provider)&&await available(a.scope))try{await tokenFor(a)}catch{await log(a.scope,'Reconnect '+a.provider+' to renew access')}
  }
}
function accessible(p,d){return p.human||d.accountIds.every(id=>p.accountIds.includes(id))}
function mediaView({id,name,mime}){return {id,name,mime}}
export async function mediaList(scope){return (await all('media',scope)).map(mediaView)}
async function validateTargets(p,input,reply){
  const ids=reply?[input.accountId]:input.accountIds
  check(Array.isArray(ids)&&ids.length&&ids.length<=100&&new Set(ids).size===ids.length,'Choose distinct channels')
  const targets=await Promise.all(ids.map(async id=>await account(p,id,reply?'reply':'post')))
  const media=input.mediaId&&!reply?await need('media',input.mediaId,p.scope):null
  for(const a of targets){
    if(reply)continue
    if(['youtube','tiktok'].includes(a.provider))check(media?.mime==='video/mp4','Select an MP4 video')
    if(a.provider==='youtube')str(input.title,100)
    if(a.provider==='reddit'){
      str(input.title,300)
      check(/^[a-zA-Z0-9_]{2,21}$/.test(str(input.subreddit,21)),'Enter subreddit name without r/')
    }
    if(a.provider==='pinterest'){
      check(/^\d+$/.test(str(input.boardId,32)),'Enter numeric board ID')
      check(media?.mime==='image/jpeg','Select a JPEG for Pinterest')
    }
    if(a.provider==='pinterest'||a.provider==='instagram'||(a.provider==='threads'&&media)){
      check(media,'Select a JPEG or MP4')
      check(base.startsWith('https://'),'This channel needs a public HTTPS media URL')
    }
    if(['x','linkedin','facebook','reddit','bluesky'].includes(a.provider))check(!media,'Select text only for this channel')
  }
  return ids
}
function revision(d){
  const {title,text,accountIds,mediaId,scheduledAt,privacy,boardId,subreddit}=d
  return {title,text,accountIds,mediaId,scheduledAt,privacy,boardId,subreddit}
}
function visibleDraft(p,d){
  if(p.human)return d
  // A previous version may contain destinations outside this key's scope.
  const {original,recoveries,retryOf,retryTargets,...current}=d
  return current
}
async function draft(p,input,old,retryOf){
  const reply=Boolean(input.commentId)
  const accountIds=await validateTargets(p,input,reply)
  if(old?.retryOf)check(accountIds.every(id=>old.retryTargets.includes(id)),'Choose only failed destinations')
  const scheduledAt=input.scheduledAt?Date.parse(input.scheduledAt):null
  check(!input.scheduledAt||Number.isFinite(scheduledAt),'Invalid schedule')
  const privacy=input.privacy||'private'
  check(['private','public','unlisted'].includes(privacy),'Invalid privacy')
  const commentId=reply?str(input.commentId,500):null
  const comment=reply?await need('comments',digest(JSON.stringify([accountIds[0],commentId])),p.scope):null
  const d=await save('drafts',{scope:p.scope,...(old?{id:old.id,createdAt:old.createdAt,
      original:old.original||revision(old),author:old.author||old.agent,editedAt:now(),edits:(old.edits||0)+1,
      retryOf:old.retryOf,retryTargets:old.retryTargets}:{}),
    ...(retryOf?{retryOf,retryTargets:accountIds}:{}),
    boardId:input.boardId?str(input.boardId,32):null,subreddit:input.subreddit?str(input.subreddit,21):null,version:uid(),text:str(input.text,5000),title:input.title?str(input.title,150):'',mediaId:reply?null:input.mediaId||null,
    accountIds,commentId,commentText:comment?.text,agent:p.agent,keyId:p.human?null:p.id,
    scheduledAt:scheduledAt?new Date(scheduledAt).toISOString():null,privacy,status:'pending',results:[]})
  await log(p.scope,p.agent+(old?' edited ':' drafted ')+(reply?'a reply':'a post'))
  return {id:d.id,status:d.status}
}
export async function call(p,tool,input={}) {
  const permission=({create_draft:'draft',draft_reply:'draft',request_approval:'draft',list_comments:'comments',get_analytics:'analytics'})[tool]||'read'
  check(p.human||p.scopes.includes(permission),'Missing '+permission+' permission',403)
  const visible=async ()=>(await all('accounts',p.scope)).filter(a=>p.human||p.accountIds.includes(a.id))
  switch(tool){
    case 'list_accounts':return (await visible()).map(viewAccount)
    case 'get_capabilities':return (input.accountId?[await account(p,input.accountId)]:await visible()).map(a=>({...viewAccount(a),capabilities:provider(a.provider).capabilities}))
    case 'list_media':return await mediaList(p.scope)
    case 'list_drafts':return (await all('drafts',p.scope)).filter(d=>accessible(p,d)).map(d=>visibleDraft(p,d))
    case 'create_draft':return await draft(p,{...input,commentId:null})
    case 'draft_reply':str(input.commentId,500);return await draft(p,input)
    case 'get_status':
    case 'request_approval':{
      const d=await need('drafts',input.draftId,p.scope)
      check(accessible(p,d),'Channel outside key permissions',403)
      if(tool==='request_approval'){
        check(d.status==='pending'&&d.keyId===p.id,'Only your pending drafts can request review')
        await log(p.scope,p.agent+' requested approval')
        return {id:d.id,status:d.status}
      }
      return visibleDraft(p,d)
    }
    case 'list_comments':
    case 'get_analytics':{
      const comments=tool==='list_comments'
      const a=await account(p,input.accountId,comments?'comments':'analytics')
      const postId=str(input.postId,300)
      check(/^[a-zA-Z0-9_:.=-]+$/.test(postId),'Invalid post ID')
      try{
        const t=await tokenFor(a)
        if(!comments)return {analytics:await provider(a.provider).analytics(t,postId)}
        const rows=await provider(a.provider).comments(t,postId)
        for(const r of rows)await save('comments',{scope:p.scope,id:digest(JSON.stringify([a.id,String(r.id)])),text:r.text,postId})
        return {comments:rows}
      }catch{check(false,'Unable to read this post. Check its ID and your channel permissions.',424)}
    }
    default:check(false,'Unsupported tool')
  }
}
export async function decision(scope,action,input){
  if(cloud)await sql()`select id from socialagent.entries where kind='drafts' and id=${input.draftId} and scope=${scope} for update`
  const d=await need('drafts',input.draftId,scope)
  if(action==='retry'){
    check(['partial','failed'].includes(d.status)&&d.version&&input.version===d.version,'Review the latest delivery first',409)
    check(input.checked===true,'Check the destination for duplicates first')
    const reserved=new Set()
    for(const recovery of d.recoveries||[]){
      const copy=await need('drafts',recovery,scope)
      if(!['cancelled','rejected'].includes(copy.status)){
        for(const id of copy.status==='pending'?copy.retryTargets:copy.accountIds)reserved.add(id)
      }
    }
    const eligible=d.accountIds.filter(id=>!reserved.has(id)&&!d.results.some(r=>r.accountId===id&&r.status!=='failed'))
    const ids=input.accountIds
    check(Array.isArray(ids)&&ids.length&&ids.every(id=>eligible.includes(id)),'Select only undelivered channels',409)
    const next=await draft(member(scope),{...d,accountIds:ids,accountId:ids[0],scheduledAt:null},null,d.id)
    await save('drafts',{...d,recoveries:[...(d.recoveries||[]),next.id]})
    return next
  }
  check(d.status===(action==='cancel'?'scheduled':'pending'),'Action no longer available',409)
  if(input.version)check(input.version===d.version,'Draft changed. Reload and review again.',409)
  if(action==='edit'){
    check(!d.commentId,'Reject and recreate a reply to change it')
    return await draft(member(scope),{...input,commentId:null},d)
  }
  if(action==='approve'){
    check(d.version===input.version,'Draft changed. Reload and review again.',409)
    for(const id of d.accountIds)await need('accounts',id,scope)
    if(input.direct!==undefined){
      check(d.accountIds.length===1&&d.mediaId&&!d.commentId,'Select one TikTok video only')
      const creator=await tiktokCreator(scope,d.accountIds[0])
      try{directInfo(input.direct,creator,d.text)}catch(e){check(false,e.message)}
      const {privacy,duration,comment,duet,stitch,ownBrand,ai,consent,privateAccount,branded}=input.direct
      d.direct={privacy,duration,comment,duet,stitch,ownBrand,ai,consent,privateAccount,branded}
    }
    d.scheduledAt=d.scheduledAt||now()
    d.approvedAt=now()
    d.status='scheduled'
  }else d.status=action==='cancel'?'cancelled':'rejected'
  await save('drafts',d)
  await log(scope,'You '+({approve:'approved',cancel:'cancelled',reject:'rejected'})[action]+' a '+(d.commentId?'reply':'post'))
  return {status:d.status}
}
function deliveryStatus(d){
  const failed=d.results.filter(result=>result.status==='failed').length
  if(failed)return failed===d.accountIds.length?'failed':'partial'
  if(d.results.some(result=>result.status==='transferring'))return 'transferring'
  return d.results.some(result=>result.status==='inbox')?'inbox':'published'
}

export async function checkTikTok(scope,{draftId,accountId}){
  const draft=await need('drafts',draftId,scope)
  const result=draft.results.find(row=>row.accountId===accountId)
  const pending=row=>['inbox','transferring'].includes(row?.status)
  check(draft.status!=='processing'&&pending(result),'Refresh post history first',409)
  const account=await need('accounts',accountId,scope)
  check(account.provider==='tiktok')
  let status
  try{
    status=await providers.tiktok.status(await tokenFor(account),result.id)
  }catch{
    check(false,'Could not check TikTok. Try again later or reconnect the account.',424)
  }
  return transaction(async()=>{
    if(cloud)await sql()`select id from socialagent.entries where kind='drafts' and id=${draftId} and scope=${scope} for update`
    const current=await need('drafts',draftId,scope)
    const row=current.results.find(item=>item.accountId===accountId&&item.id===result.id)
    if(!pending(row)||row.status==='inbox'&&status==='transferring')return {}
    row.status=status
    if(status==='failed')row.error='TikTok reported a failed upload. Check the destination before retrying.'
    if(!current.interrupted)current.status=deliveryStatus(current)
    await save('drafts',current)
    return {}
  })
}

async function dispatch(d,id){
  const a=await need('accounts',id,d.scope), api=provider(a.provider)
  const token=await tokenFor(a)
  check(await available(d.scope),'Trial ended',403)
  check(!(await need('projects',d.scope)).paused,'Paused')
  await need('accounts',id,d.scope)
  let payload={boardId:d.boardId,subreddit:d.subreddit,title:d.title,text:d.text,privacy:d.privacy}
  if(d.mediaId){
    const m=await need('media',d.mediaId,d.scope)
    payload={...payload,mime:m.mime,mediaPath:dir+'/'+m.id}
    if(a.provider==='tiktok'&&(cloud||d.direct)){
      const key=uid()
      await save('links',{id:digest(key),scope:d.scope,mediaId:m.id,tiktok:true,expires:Date.now()+3600000})
      payload.tiktokUrl=base+'/tiktok-media/'+key+'.mp4'
      payload.direct=d.direct
    }else if(cloud){
      const url=await signedMedia(m)
      if(a.provider==='youtube'){
        const response=await fetch(url)
        check(response.ok,'Media unavailable')
        payload.mediaPath=await response.blob()
      }else payload.mediaUrl=url
    }else if(['instagram','threads','pinterest'].includes(a.provider)){
      const link=await save('links',{scope:d.scope,mediaId:m.id,expires:Date.now()+3600000})
      payload.mediaUrl=base+'/shared/'+link.id+(m.mime==='video/mp4'?'.mp4':'.jpg')
    }
  }
  if(a.provider==='tiktok'){
    payload.onInitialized=async publishId=>{
      const result={accountId:id,id:publishId,status:'transferring'}
      await save('drafts',{...d,results:[...d.results,result]})
      d.results.push(result)
    }
  }
  const result=d.commentId?await api.reply(token,d.commentId,d.text):await api.publish(token,payload)
  return {accountId:id,id:result?.id,url:result?.url,status:result?.status||'published'}
}
let busy=false
export async function tick(){
  if(busy)return
  busy=true
  try{
    if(cloud){
      // Vercel stops this function after 300s. Never replay an uncertain dispatch.
      const cutoff=new Date(Date.now()-600000).toISOString()
      await sql()`update socialagent.entries set body=body || '{"status":"failed","interrupted":true}'::jsonb
        where kind='drafts' and body->>'status'='processing' and body->>'startedAt'<${cutoff}`
    }
    for(const row of await due()){
      const d=await get('drafts',row.id)
      if(d?.status!=='scheduled'||(await need('projects',d.scope)).paused)continue
      d.status='processing'
      d.startedAt=now()
      if(cloud){
        const db=sql()
        const claim=await db`update socialagent.entries set body=${db.json(d)}
          where kind='drafts' and id=${d.id} and body->>'status'='scheduled'
          and body->>'version'=${d.version} and body->>'scheduledAt'=${d.scheduledAt} returning id`
        if(!claim.length)continue
      }else await save('drafts',d)
      for(const id of d.accountIds){
        const index=d.results.length
        try{d.results[index]=await dispatch(d,id)}
        catch{
          // A TikTok transfer may have reached the provider before a timeout.
          if(!d.results[index])d.results.push({accountId:id,status:'failed',error:'Check channel access and remote status before submitting again.'})
        }
        await save('drafts',d)
      }
      d.finishedAt=now()
      d.status=deliveryStatus(d)
      await save('drafts',d)
      await log(d.scope,d.results.some(r=>r.status==='inbox')?'Check TikTok inbox to finish publishing':'Delivery '+d.status)
    }
    if(cloud)await save('worker',{id:'tick',lastTick:now()})
  }finally{busy=false}
}
export async function recover(){
  for(const d of (await all('drafts')).filter(d=>d.status==='processing')){
    await save('drafts',{...d,status:'failed',interrupted:true})
    await log(d.scope,'Delivery interrupted. Check remote status before resubmitting.')
  }
}
