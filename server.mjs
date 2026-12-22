import {isInternalEmail} from './internal-access.mjs'
import {joinWaitlist,manage,listAccess,redeem,trialFor,enabled,isOpen} from './access.mjs'
import {surveyState,submitSurvey,surveyReport} from './surveys.mjs'
import {isFounder,dashboard,feedback} from './founder.mjs'
import {cloud,sql,transaction} from './store.mjs'
import {throttleCloud,cleanup} from './postgres.mjs'
import {startUpload,finishUpload,deleteMedia,signedMedia,clearUploads} from './storage.mjs'
const clientIp=req=>process.env.VERCEL?req.headers['x-vercel-forwarded-for']||req.headers['x-real-ip']||'unknown':req.socket.remoteAddress
import {beginGoogle,finishGoogle} from './google-login.mjs'
import {userByGoogle} from './store.mjs'
import {blueskyClient} from './more.mjs'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import {pipeline} from 'node:stream/promises'
import {all,base,local,dir,save,need,get,remove,password,log,uid,digest,str,check,now,userByEmail,seal} from './store.mjs'
import {channels,provider,allowAccount,connectSandbox,member,tiktokCreator,checkTikTok,viewAccount,mediaList,decision,agentFor,call,recover,tick,upkeep} from './social.mjs'
import {billing,billingEnabled,webhook} from './billing.mjs'
import {handleMcp} from './mcp.mjs'
const origin=new URL(base)
const rates=new Map()
async function throttle(key,n){
  if(cloud)return throttleCloud(digest(key),n)
  const minute=Math.floor(Date.now()/60000)
  const hit=rates.get(key)
  if(!hit||hit.minute!==minute)rates.set(key,{minute,count:1})
  else check(++hit.count<=n,'Too many requests. Wait one minute.',429)
}
const sessionId=req=>digest(req.headers.cookie?.match(/(?:^|; *)sa=([\w-]+)/)?.[1]||'')
const session=async req=>{
  const s=await get('sessions',sessionId(req))
  check(s?.expires>Date.now(),'Sign in to continue',401)
  return s
}
function cookie(res,value,ttl=604800){
  res.setHeader('Set-Cookie','sa='+value+'; Path=/; HttpOnly; SameSite=Lax; Max-Age='+ttl+(origin.protocol==='https:'?'; Secure':''))
}
function json(res,data={}){
  res.setHeader('Content-Type','application/json')
  res.end(JSON.stringify(data))
}
function redirect(res,url){res.writeHead(303,{Location:url});res.end()}
async function read(req,max=65536){
  const parts=[]
  let bytes=0
  for await(const part of req){bytes+=part.length;check(bytes<=max,'Request too large',413);parts.push(part)}
  return Buffer.concat(parts)
}
async function parse(req){
  check(req.headers['content-type']?.split(';')[0]==='application/json','Expected JSON',415)
  const data=await read(req)
  try{
    const x=JSON.parse(data.toString()||'{}')
    if(x&&typeof x==='object'&&!Array.isArray(x))return x
  }catch{}
  check(false,'Invalid JSON')
}
async function project(user,name){
  check((await all('projects',user.id)).length<30,'Project limit reached')
  const p=await save('projects',{name:str(name,60),scope:user.id,paused:false})
  await log(p.id,'Created '+p.name)
  return p.id
}

async function register(profile,invite){
  const id=uid()
  if(enabled){
    if(isInternalEmail(profile.email))check(profile.googleSub,'Use Google sign-in',403)
    else await redeem(profile.email,invite,id)
  }
  return save('users',{...profile,id,plan:'Free'})
}
async function auth(req,res,action,b){
  let user,projectId
  if(action==='demo'){
    check(local,'Sandbox demo is local only')
    user=await save('users',{name:'Irsyad B.',email:uid()+'@demo.invalid',demo:true,plan:'Free'})
    projectId=await project(user,'Orbit Studio')
    const a=await connectSandbox(projectId)
    const p={...member(projectId),agent:'Codex (sample)'}
    for(const [title,text] of [['Orbit v2.0','Orbit 2.0 ships today. Try the faster editor and share your feedback.'],['A first look at the new editor','Drag a file into Orbit to preview changes side by side.'],['Introducing our public API','You can now list projects and export release notes through our API.']]){
      await call({...p,agent:title.startsWith('A ')?'Claude Code (sample)':p.agent},'create_draft',{accountIds:[a.id],title,text})
    }
    await save('drafts',{scope:projectId,agent:'You',accountIds:[a.id],title:'Orbit preview',text:'Try the Orbit preview.',status:'published',results:[{accountId:a.id,id:'sample-post',status:'published'}]})
  }else{
    const email=str(b.email,254).toLowerCase()
    check(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email),'Enter a valid email')
    user=await userByEmail(email)
    if(action==='signup'){
      const credentials=await password(b.password)
      check(!await userByEmail(email),'Email unavailable',409)
      user=await register({email,name:str(b.name,60),...credentials},b.invite)
      projectId=await project(user,'My workspace')
    }else{
      const ok=await password(b.password,user?.salt,user?.hash)
      check(user?.hash&&ok===true,'Invalid email or password',401)
      projectId=(await all('projects',user.id))[0].id
    }
  }
  await signIn(req,res,user,projectId,action,'password')
  return {projectId}
}
async function signIn(req,res,user,projectId,event,method,identity){
  const token=uid()
  await remove('sessions',sessionId(req))
  await save('sessions',{id:digest(token),scope:user.id,projectId,googleEmail:identity?.email,googleSub:identity?.sub,expires:Date.now()+604800000})
  if(cloud&&!user.demo)await sql()`insert into socialagent.signins(user_id,event,method) values(${user.id},${event},${method})`
  cookie(res,token)
}
async function state(user,p,s,trial){
  const scope=p.id
  return {trial,survey:trial?await surveyState(user,trial):null,earlyAccess:enabled,user:{founder:isFounder(user,s),googleLinked:!!user.googleSub,name:user.name,email:user.email,plan:trial?'Trial':user.plan},projectId:scope,projects:await all('projects',user.id),paused:p.paused,
    lastTick:cloud?(await get('worker','tick'))?.lastTick:null,
    directUpload:cloud,demo:!!user.demo,providers:Object.entries(channels).map(([id,c])=>({id,name:c.name,capabilities:c.capabilities,configured:c.configured&&(!user.demo||id==='sandbox')})),
    accounts:(await all('accounts',scope)).map(viewAccount),drafts:await all('drafts',scope),media:await mediaList(scope),keys:await all('keys',scope),
    activity:await all('activity',scope,100),mcpUrl:base+'/mcp',billingEnabled:billingEnabled&&!user.demo&&!trial}
}
async function connect(user,s,id,upgrade){
  const scope=s.projectId
  const api=provider(id)
  if(id==='sandbox'){await connectSandbox(scope);return {}}
  check(!user.demo&&api.configured,'Configure OAuth credentials for this channel')
  if(upgrade){
    const existing=await need('accounts',upgrade,scope)
    check(id==='tiktok'&&existing.provider===id,'Choose your connected TikTok account')
  }else await allowAccount(user)
  const state=uid(),verifier=uid()+uid(),redirectUri=base+'/oauth/callback/'+id
  await save('oauth',{id:digest(state),scope,provider:id,upgrade,verifier,session:s.id,expires:Date.now()+600000})
  return {url:String(await api.authUrl({state,redirectUri,verifier,direct:!!upgrade}))}
}
async function callback(req,url,id,progress){
  progress.stage='session'
  const s=await session(req),state=await need('oauth',digest(url.searchParams.get('state')||''),s.projectId)
  const trial=await trialFor(s.scope)
  check(!trial||trial.status==='active','Trial ended',403)
  check(s.id===state.session&&state.provider===id&&state.expires>Date.now(),'Invalid OAuth state')
  await remove('oauth',state.id)
  progress.stage='consent'
  check(url.searchParams.get('code'),'Missing authorization code')
  progress.stage='token'
  const result=await provider(id).exchange({iss:url.searchParams.get('iss'),code:str(url.searchParams.get('code'),4096),redirectUri:base+'/oauth/callback/'+id,verifier:state.verifier})
  progress.stage='storage'
  const scope=s.projectId
  await need('sessions',s.id)
  const prior=(await all('accounts',scope)).find(a=>a.provider===id&&a.remoteId===String(result.id))
  if(state.upgrade){
    check(prior?.id===state.upgrade,'Select the same TikTok account')
    if(!result.token.direct)throw Object.assign(Error('Missing scope'),{ttStage:'permissions'})
  }
  if(!prior)await allowAccount(await need('users',s.scope))
  const accountId=prior?.id||uid()
  await save('accounts',{id:accountId,scope,provider:id,remoteId:String(result.id),name:result.name||id,direct:id==='tiktok'&&result.token.direct,box:seal(result.token,accountId)})
  await log(scope,'Connected '+provider(id).name)
}
async function upload(req,scope){
  const mime=req.headers['content-type'],size=Number(req.headers['content-length'])
  check(['image/jpeg','video/mp4'].includes(mime),'Choose a JPEG or MP4')
  check(size>0&&size<=64*1024*1024,'Maximum size is 64 MiB',413)
  check((await all('media',scope)).reduce((n,m)=>n+m.size,0)+size<=256*1024*1024,'Project storage limit reached')
  const stat=fs.statfsSync(dir)
  check(stat.bavail*stat.bsize>size+256*1024*1024,'Storage unavailable',507)
  const id=uid(),file=path.join(dir,id)
  try{
    const name=str(decodeURIComponent(req.headers['x-filename']||'upload'),255)
    await pipeline(req,fs.createWriteStream(file,{flags:'wx'}))
    const header=Buffer.alloc(12)
    const fd=fs.openSync(file,'r')
    try{fs.readSync(fd,header)}finally{fs.closeSync(fd)}
    check(mime==='image/jpeg'?header.readUIntBE(0,3)===0xffd8ff:header.toString('ascii',4,8)==='ftyp','File content does not match media type')
    await save('media',{scope,id,name,mime,size})
    return {id}
  }catch(e){fs.rmSync(file,{force:true});throw e}
}
async function sendFile(req,res,file,mime){
  check(fs.existsSync(file),'Not found',404)
  res.setHeader('Content-Type',mime)
  const size=fs.statSync(file).size
  let start=0,end=size-1
  res.setHeader('Accept-Ranges','bytes')
  if(req.headers.range){
    const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range)
    check(range,'Bad range',416)
    start=Number(range[1]);end=Math.min(end,Number(range[2]||end))
    check(start<=end,'Bad range',416)
    res.statusCode=206
    res.setHeader('Content-Range','bytes '+start+'-'+end+'/'+size)
  }
  res.setHeader('Content-Length',end-start+1)
  if(req.method==='HEAD')return res.end()
  await pipeline(fs.createReadStream(file,{start,end}),res)
}
async function action(req,res,route,s,user,p,b){
  const scope=p.id
  switch(route){
    case 'tiktok-status':return checkTikTok(scope,b)
    case 'feedback':return feedback(user,b)
    case 'logout':await remove('sessions',s.id);cookie(res,'',0);return {}
    case 'project':
    case 'switch':{
      const id=route==='project'?await project(user,b.name):(await need('projects',b.projectId,user.id)).id
      await save('sessions',{...s,projectId:id})
      return {projectId:id}
    }
    case 'pause':
      check(typeof b.paused==='boolean')
      await save('projects',{...p,paused:b.paused});await log(scope,b.paused?'Paused deliveries':'Resumed deliveries');return {}
    case 'connect':return connect(user,s,b.provider,b.upgrade)
    case 'tiktok-creator':return tiktokCreator(scope,b.accountId)
    case 'disconnect':{
      const a=await need('accounts',b.accountId,scope)
      await remove('accounts',a.id)
      for(const key of await all('keys',scope))if(key.accountIds.includes(a.id))await remove('keys',key.id)
      await log(scope,'Disconnected '+a.name+' and revoked associated keys')
      return {}
    }
    case 'deleteMedia':{
      const m=await need('media',b.mediaId,scope)
      check(!(await all('drafts',scope)).some(d=>d.mediaId===m.id&&['scheduled','pending','processing'].includes(d.status)),'Media still in use')
      if(cloud)await deleteMedia(m)
      else fs.rmSync(path.join(dir,m.id),{force:true})
      await remove('media',m.id)
      return {}
    }
    case 'draft':case 'reply':case 'analytics':case 'comments':
      return call(member(scope),{draft:'create_draft',reply:'draft_reply',analytics:'get_analytics',comments:'list_comments'}[route],b)
    case 'retry':case 'edit':case 'approve':case 'reject':case 'cancel':return transaction(()=>decision(scope,route,b))
    case 'key':{
      const name=str(b.name,60)
      check(Array.isArray(b.accountIds)&&b.accountIds.length,'Select a channel')
      for(const id of b.accountIds)await need('accounts',id,scope)
      check(Array.isArray(b.scopes)&&b.scopes.length&&b.scopes.every(v=>['read','draft','comments','analytics'].includes(v)),'Select permissions')
      const token='sa_'+uid()+uid()
      await save('keys',{scope,id:digest(token),accountIds:b.accountIds,scopes:b.scopes,name})
      await log(scope,'Created key for '+name)
      return {token}
    }
    case 'revoke':await remove('keys',(await need('keys',b.keyId,scope)).id);await log(scope,'Revoked agent key');return {}
    case 'billing':return billing(user,b.plan)
    default:check(false,'Unknown action',404)
  }
}
const mimeTypes={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.svg':'image/svg+xml','.png':'image/png','.txt':'text/plain'}
async function route(req,res){
  const storageOrigin=cloud&&process.env.SUPABASE_URL?new URL(process.env.SUPABASE_URL).origin:''
  res.setHeader('Content-Security-Policy',`connect-src 'self' http://127.0.0.1:41991 http://127.0.0.1:41992 http://127.0.0.1:41993 http://127.0.0.1:41994 ${storageOrigin}; default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; img-src 'self' data: blob: ${storageOrigin}; media-src 'self' blob: ${storageOrigin}; style-src 'self' 'unsafe-inline'; form-action 'self'`)
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Referrer-Policy','no-referrer')
  check(req.headers.host===origin.host,'Invalid host',403)
  const url=new URL(req.url,base),pathname=url.pathname
  if(pathname==='/api/cron/tick'||pathname==='/api/cron/maintenance'){
    check(cloud&&req.method==='GET'&&process.env.CRON_SECRET&&req.headers.authorization==='Bearer '+process.env.CRON_SECRET,'Forbidden',403)
    if(pathname.endsWith('/tick'))await tick()
    else {await cleanup();await clearUploads();await upkeep()}
    return json(res,{ok:true})
  }
  await throttle('http'+clientIp(req),1000)
  if(pathname==='/auth/google/callback'&&req.method==='GET'){
    try{
      const identity=await finishGoogle(req,url.searchParams)
      const target=await transaction(async()=>{
        let user=await userByGoogle(identity.sub)
        const event=user?'login':'signup'
        if(identity.session){
          const current=await session(req),owner=await need('users',current.scope)
          check(current.id===identity.session&&!owner.demo&&!owner.googleSub&&!user&&identity.email===owner.email)
          await save('users',{...owner,googleSub:identity.sub})
          return '/#settings'
        }
        if(!user){
          if(await userByEmail(identity.email))return '/?error=Sign+in+with+your+password+once,+then+link+Google+in+Settings.'
          user=await register({name:identity.name,email:identity.email,googleSub:identity.sub},identity.invite)
          await project(user,'My workspace')
        }
        await signIn(req,res,user,(await all('projects',user.id))[0].id,event,'google',identity)
      })
      return redirect(res,target||'/')
    }catch(error){
      res.removeHeader('Set-Cookie')
      if(enabled&&error.status===403)return redirect(res,'/?error=Use+your+invitation+link+and+the+matching+Google+account.')
      return redirect(res,'/?error=Google+sign-in+failed.+Try+again+with+the+correct+Google+account.')
    }
  }
  if(pathname==='/bluesky-client.json'&&req.method==='GET')return json(res,blueskyClient)
  if(pathname==='/mcp'){
    await throttle('mcp'+digest(req.headers.authorization||''),120)
    return handleMcp(req,res,{authenticate:agentFor,call,origin:base})
  }
  if(req.method==='POST'&&pathname==='/stripe/webhook'){
    await webhook(await read(req,1048576),req.headers['stripe-signature'])
    return json(res)
  }
  if(req.method==='GET'&&pathname.startsWith('/oauth/callback/')){
    const id=pathname.split('/').pop()
    const progress={}
    try{await callback(req,url,id,progress);return redirect(res,'/?connected='+encodeURIComponent(id)+(id==='tiktok'?'#channels':''))}
    catch(error){
      if(id==='tiktok'){
        const messages={
          session:'Your connection session is no longer valid. Select Connect again in this workspace.',
          consent:'TikTok did not return authorization. Select Connect and allow both permissions.',
          permissions:'Allow the requested TikTok permissions, including Direct Post if selected.',
          invalid_client:'TikTok rejected the app credentials. Contact SelaSend support.',
          unauthorized_client:'TikTok has not authorized this app. Contact SelaSend support.',
          invalid_grant:'TikTok rejected the authorization code. Select Connect again.',
          invalid_request:'TikTok rejected the sign-in request. Contact SelaSend support.',
          network:'The server could not reach TikTok. Please try again later.',
          expiry:'TikTok did not return a valid access token. Contact SelaSend support.',
          refresh:'TikTok did not return a refresh token. Please reconnect.',
          invalid_scope:'TikTok rejected the requested permissions. Contact SelaSend support.',
          access_denied:'TikTok denied access. Check your account and app permissions.',
          server_error:'TikTok reported a server error. Please try again later.',
          token:'SelaSend could not complete the TikTok token exchange. Try connecting again.',
          profile:'SelaSend could not read your TikTok profile. Check profile access and reconnect.',
          storage:'SelaSend could not finish saving the channel. Check Connected channels before retrying.'
        }
        const reason=error.ttReason||error.ttStage||progress.stage
        console.warn('TikTok connection failed',Object.hasOwn(messages,reason)?reason:'unknown')
        return redirect(res,'/?error='+encodeURIComponent(messages[reason]||messages.token)+'#channels')
      }
      return redirect(res,'/?error=Channel%20connection%20failed.%20Check%20OAuth%20configuration%20and%20permissions.')}
  }
  if(['GET','HEAD'].includes(req.method)&&pathname==='/tiktok-media/tiktokaDQiG4Li8oPmB4AOqG8CcK1H3YsO6Eb7.txt')return sendFile(req,res,path.resolve('public',pathname.slice(1)),'text/plain')
  const videoLink=/^\/tiktok-media\/([A-Za-z0-9_-]{32})\.mp4$/.exec(pathname)
  if(videoLink&&['GET','HEAD'].includes(req.method)){
    const link=await need('links',digest(videoLink[1]))
    check(link.tiktok&&link.expires>Date.now(),'Link expired',410)
    const m=await need('media',link.mediaId,link.scope)
    check(m.mime==='video/mp4','Video required')
    if(!cloud)return sendFile(req,res,path.join(dir,m.id),m.mime)
    const headers={}
    if(req.headers.range){
      check(/^bytes=\d+-\d*$/.test(req.headers.range),'Invalid range',416)
      headers.Range=req.headers.range
    }
    const upstream=await fetch(await signedMedia(m),{method:req.method,headers,redirect:'error'})
    check([200,206].includes(upstream.status),'Video unavailable',404)
    res.statusCode=upstream.status
    res.setHeader('Content-Type','video/mp4')
    res.setHeader('Accept-Ranges','bytes')
    for(const key of ['content-length','content-range'])if(upstream.headers.has(key))res.setHeader(key,upstream.headers.get(key))
    if(req.method==='HEAD')return res.end()
    return pipeline(upstream.body,res)
  }
  if(['GET','HEAD'].includes(req.method)&&pathname.startsWith('/shared/')){
    const link=await need('links',pathname.slice(8).split('.')[0])
    check(!link.tiktok&&link.expires>Date.now(),'Link expired',410)
    const m=await need('media',link.mediaId,link.scope)
    return cloud?redirect(res,await signedMedia(m)):sendFile(req,res,path.join(dir,m.id),m.mime)
  }
  if(pathname.startsWith('/api/')){
    const key=pathname.slice(5)
    if(req.method==='GET'&&key==='enrollment')return json(res,{enabled,open:enabled&&await isOpen()})
    if(req.method==='POST'){
      check(!req.headers.origin||req.headers.origin===base,'Invalid origin',403)
      if(key==='waitlist'){
        check(enabled,'Waitlist unavailable',404)
        await throttle('waitlist'+clientIp(req),10)
        await joinWaitlist(await parse(req))
        return json(res)
      }
      if(key==='google-login'||key==='google-link'){
        await throttle('auth'+clientIp(req),20)
        check(req.headers.origin===base,'Invalid origin',403)
        const {invite}=await parse(req)
        return json(res,await beginGoogle(res,key==='google-link'?(await session(req)).id:null,key==='google-login'?invite:null))
      }
      if(['signup','login','demo'].includes(key)){
        await throttle('auth'+clientIp(req),20)
        const body=await parse(req)
        return json(res,await transaction(()=>auth(req,res,key,body)))
      }
    }
    const s=await session(req),user=await need('users',s.scope),p=await need('projects',s.projectId,user.id)
    if(req.method==='GET'&&key==='founder')return json(res,await dashboard(user,s))
    if(key==='access'||key==='surveys'){
      check(isFounder(user,s),'Access denied',403)
      if(key==='surveys'){
        check(req.method==='GET','GET required',405)
        return json(res,await surveyReport(url.searchParams.get('day')))
      }
      check(enabled,'Early access unavailable',409)
      if(req.method==='GET')return json(res,{...await listAccess(),base})
      check(req.method==='POST','POST required',405)
      return json(res,await manage(await parse(req)))
    }
    const trial=await trialFor(user.id)
    if(req.method==='GET'&&key==='state')return json(res,await state(user,p,s,trial))
    if(trial&&req.method==='POST'){
      if(key==='approve'&&trial.status==='active'){
        const survey=await surveyState(user,trial)
        check(!survey?.due,'Complete your trial check-in before approving a post.',409)
      }
      check(key!=='billing','No billing during early access',403)
      check(trial.status==='active'||['logout','switch','disconnect','revoke','cancel','deleteMedia','feedback'].includes(key),'Trial ended. Your workspace is read-only.',403)
    }
    if(key==='survey'&&req.method==='POST'){
      check(trial?.status==='active','No active trial',403)
      return json(res,await submitSurvey(user,trial,await parse(req)))
    }
    if(['GET','HEAD'].includes(req.method)&&key.startsWith('media/')){
      const m=await need('media',key.slice(6),p.id)
      return cloud?redirect(res,await signedMedia(m)):sendFile(req,res,path.join(dir,m.id),m.mime)
    }
    check(req.method==='POST','POST required',405)
    if(cloud&&key==='upload-start')return json(res,await startUpload(p.id,await parse(req)))
    if(cloud&&key==='upload-finish')return json(res,await finishUpload(p.id,await parse(req)))
    if(cloud&&key==='upload')throw Object.assign(Error('Use direct upload'),{status:400})
    if(key==='upload')return json(res,await upload(req,p.id))
    return json(res,await action(req,res,key,s,user,p,await parse(req)))
  }
  check(['GET','HEAD'].includes(req.method),'Not found',404)
  const landing=enabled&&pathname==='/'&&!url.search&&!req.headers.cookie?.match(/(?:^|; *)sa=/)
  const file=landing?'landing.html':pathname==='/'?'index.html':pathname.slice(1)
  if(pathname==='/')res.setHeader('Vary','Cookie')
  check(/^(?:assets\/)?[a-zA-Z0-9_-]+\.[a-zA-Z0-9]+$/.test(file)&&mimeTypes[path.extname(file)],'Not found',404)
  return sendFile(req,res,path.resolve('public',file),mimeTypes[path.extname(file)])
}
export const handler=(req,res)=>route(req,res).catch(e=>{
  if(res.headersSent)return res.destroy()
  res.removeHeader('Set-Cookie')
  res.statusCode=e.status>=400&&e.status<500?e.status:500
  if(res.statusCode===500)console.error('Request failed:',e.name,e.code||'')
  json(res,{error:res.statusCode===500?'Service unavailable':e.message})
})
async function clean(){
  if(cloud)return cleanup()
  rates.clear()
  for(const kind of ['sessions','oauth','links'])for(const item of await all(kind))if(item.expires<Date.now())await remove(kind,item.id)
}
if(!process.env.VERCEL)http.createServer(handler).listen(Number(process.env.PORT||origin.port||4187),'127.0.0.1',async ()=>{
  console.log('SelaSend '+base)
  if(cloud)return
  await recover()
  await clean()
  setInterval(clean,3600000)
  setInterval(()=>tick().catch(()=>console.error('Worker error')),1200)
  setInterval(()=>upkeep().catch(()=>console.error('Token renewal failed')),86400000)
})
