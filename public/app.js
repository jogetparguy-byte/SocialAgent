import {findConnector,connect,installer} from './connect.js'
import {syncChat,openChat} from './chat.js'
import {mountAccess} from './access.js'
import {mountSurvey,mountReport} from './surveys.js'

const $ = s => document.querySelector(s)
const app = $('#app'), modal = $('#modal'), toast = $('#toast')
let state, page, busy=false, toastTimer, loginMode='login', tab='pending', month=new Date()
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const icon = name => `<svg aria-hidden="true" fill="currentColor"><use href="/icons.svg#${name}"></use></svg>`
const img = (name,alt='') => `<img src="/assets/${name}.svg" alt="${esc(alt)}">`
const brand = `<div class="brand">${img('logo')}SelaSend</div>`
const logo = name => /^(youtube|instagram|linkedin|tiktok|x|facebook|threads|bluesky|reddit|pinterest)$/.test(name) ? img(name,name) : icon(name==='sandbox'?'flask':'link')
const agent = name => /claude/i.test(name)?img('claude-color'):/codex/i.test(name)?img('codex-color'):icon('robot')
const account = id => state.accounts.find(a=>a.id===id)
const provider = id => state.providers.find(p=>p.id===id)
const has = (a,f) => provider(a.provider)?.capabilities.includes(f)
const acctName = id => account(id)?.name || 'Disconnected account'
const label = id => `${provider(account(id)?.provider)?.name || ''} ${acctName(id)}`
const draft = id => state.drafts.find(d=>d.id===id)
const byStatus = status => state.drafts.filter(d=>d.status===status)
const date = v => v ? new Date(v).toLocaleString('en',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}) : ''
const local = v => {const d=new Date(v);return new Date(d-d.getTimezoneOffset()*60000).toISOString().slice(0,16)}
const action = (doWhat,text,cls='review',id='',title='') => `<button type="button" data-action="${doWhat}" data-id="${esc(id)}" class="${cls}" ${title?`aria-label="${esc(title)}" title="${esc(title)}"`:''}>${text}</button>`
const link = (to,text,cls='text') => `<a href="#${to}" class="${cls}">${text}</a>`
const more = (to,text='View all') => link(to,`${text}${icon('arrow-right')}`)
const empty = (msg,next='') => `<div class="empty">${msg}${next}</div>`
const panel = (title,content,extra='',cls='') => `<section class="panel ${cls}"><h2>${title}${extra}</h2>${content}</section>`
const submit = (text,cls='primary') => `<button type="submit" class="${cls}">${text}</button>`
const err = '<p class="error" role="alert" hidden></p>'
const input = (key,title,opts='') => `<label>${title}<input name="${key}" ${opts}></label>`
const confirmBtn = (label,kind='primary') => `${err}<div class="buttons">${action('close','Back')}${submit(label,kind)}</div>`
const option = (value,label,active=false) => `<option value="${esc(value)}"${active?' selected':''}>${esc(label)}</option>`

function notify(msg){
  clearTimeout(toastTimer)
  toast.textContent=msg
  toast.hidden=false
  toastTimer=setTimeout(()=>toast.hidden=true,5000)
}
function show(title,content){
  modal.innerHTML=`<div class="title"><h2 id="modal-title">${esc(title)}</h2>${action('close',icon('x'),'tool','','Close')}</div>${content}`
  if(!modal.open)modal.showModal()
  modal.scrollTop=0
}
modal.addEventListener('close',()=>{if(!modal.open)modal.replaceChildren()})
async function api(endpoint,body,upload=false){
  if(upload&&state?.directUpload){
    const {id,url}=await api('upload-start',{name:body.name,size:body.size,mime:body.type})
    const result=await fetch(url,{method:'PUT',headers:{'Content-Type':body.type},body})
    if(!result.ok)throw Error('Upload failed. Check file size and format.')
    return api('upload-finish',{id})
  }
  const response=await fetch(`/api/${endpoint}`,body===undefined?{}:{
    method:'POST', headers:upload?{'Content-Type':body.type,'X-Filename':encodeURIComponent(body.name)}:{'Content-Type':'application/json'},
    body:upload?body:JSON.stringify(body)
  })
  const data=await response.json().catch(()=>null)
  if(response.status===401 && state){state=null; modal.close(); render()}
  if(response.status===403&&state?.trial&&data?.error?.startsWith('Trial ended'))refresh().catch(()=>{})
  if(!response.ok||!data)throw Object.assign(new Error(data?.error||`Request failed (${response.status})`),{status:response.status})
  return data
}
async function refresh(){
  try{state=await api('state')}
  catch(e){if(e.status!==401)throw e; state=null}
  render()
}
let enrollment={enabled:false,open:false}, invitation=''
function auth(){
  const signup=loginMode==='signup', gated=enrollment.enabled
  const frame=content=>`<main class="auth"><section>${brand}
    <div class="auth-art">${img('sky')}</div>
    <form data-form="${loginMode}">${content}</form></section></main>`
  const signIn=action('login','Sign in','text')
  return frame(`<h1>${signup?(gated?'Redeem your invitation':'Create your account'):'Welcome back'}</h1>
    <p>${signup&&gated?'Use the invited email for 30 free days. No card required. Feedback is due on days 1, 7, 15 and 27.':'Review posts from your AI agents and manage your channels.'}</p>
    ${signup&&gated?input('invite','Invitation code',`required autocomplete="off" maxlength="128" value="${esc(invitation)}"`):''}
    ${action('google-login','Continue with Google','review google-signin')}
    <div class="auth-divider">or use email</div>
    ${signup?input('name','Name','required autocomplete="name" maxlength="60"'):''}
    ${input('email','Email','required type="email" autocomplete="email"')}
    ${input('password','Password','required type="password" autocomplete="'+(signup?'new':'current')+'"'+(signup?' minlength="10" placeholder="At least 10 characters"':''))}
    <small>We store your profile, registration date and successful sign-in times and methods for account management and usage analytics.</small>
    ${err}${submit(signup?'Create account':'Sign in')}
    ${['127.0.0.1','localhost','[::1]'].includes(location.hostname)?action('demo',`${icon('flask')}Try sandbox`):''}
    <p class="center">${signup?'Already registered?':'New to SelaSend?'} ${signup?signIn:action('signup',gated?'Use invitation':'Create account','text')}</p>
    ${gated&&!signup?(enrollment.open?action('waitlist','Join the waitlist','review'):'<small>The waitlist is closed. Existing invitations are still valid.</small>'):''}`)
}
function trialBanner(){
  const trial=state.trial
  if(!trial)return ''
  if(trial.status!=='active')return `<div class="warning">Trial ${trial.status}. Your workspace is read-only. No payment will be taken.</div>`
  const remaining=Math.max(0,Math.ceil((Date.parse(trial.end)-Date.now())/86400000))
  return `<div class="trial-banner"><strong>Free trial · ${remaining} day${remaining===1?'':'s'} left</strong><span>Ends ${date(trial.end)} · No automatic charges</span></div><div id="check-in"></div>`
}
function feedbackForm(){
  show('Share feedback',`<form data-form="feedback">
    <p>Only the founder can review your answers. Leave out personal details and passwords. A new submission replaces your previous response.</p>
    ${input('rating','How would you rate SelaSend? (1–10)','type="number" min="1" max="10" required')}
    <label>What went wrong?<textarea name="issue" maxlength="600" rows="2"></textarea></label>
    <label>What feature would you like next?<textarea name="feature" maxlength="600" rows="2"></textarea></label>
    ${input('expected','What monthly price do you expect? (USD)','type="number" min="0" max="999999" step="0.01"')}
    ${input('budget','What would you pay per month? (USD)','type="number" min="0" max="999999" step="0.01"')}
    ${err}${submit('Send feedback')}</form>`)
}
async function loadFounder(){
  const target=$('#founder')
  try{
    const data=await api('founder')
    if(!target.isConnected)return
    const {registered:n,comments}=data
    const metric=(label,value,note)=>`<div><span>${label}</span><strong>${value}</strong><small>${note}</small></div>`
    const price=sample=>sample.count?'$'+sample.value.toFixed(2):'—'
    const progress=(label,value,max)=>`<label>${label}<b>${value} / ${max}</b><progress max="${max||1}" value="${Math.min(value,max)}"></progress></label>`
    target.innerHTML=`<h1>Founding 1,000</h1><p class="hint">All projects · Owner and demo accounts excluded</p>
      <div class="founder-metrics">
      ${metric('Registered',n,'+'+data.recent+' in the last 7 days')}
      ${metric('Signed in',data.signedIn,'Unexpired sessions by user')}
      ${metric('Feedback forms',data.responses,'Latest response per user')}
      ${metric('Average rating',data.rating===null?'—':data.rating.toFixed(1)+' / 10','From feedback forms')}
      </div><div class="founder-columns">
      ${panel('Participation',`<div class="founder-bars">
        ${progress('Registration goal',n,1000)}
        ${progress('Real channel connected',data.connected,n)}
        ${progress('Published (includes sandbox)',data.published,n)}
        ${progress('Gave feedback',data.responses,n)}</div>`)}
      ${panel('Feedback form pricing · USD',`<div class="founder-metrics">
        ${metric('Expected',price(data.expected),data.expected.count+(data.expected.count===1?' answer':' answers'))}
        ${metric('Willing to pay',price(data.budget),data.budget.count+(data.budget.count===1?' answer':' answers'))}</div>
        <p class="hint">Median of each answer group. Blank prices are excluded. Zero counts as an answer.</p>`)}
      </div><div id="early-access"></div><div id="survey-report"></div>${panel('Feedback',`<div class="founder-filter"><label>Show <select><option value="">All comments</option><option value="issue">Problems</option><option value="feature">Feature requests</option></select></label></div><div class="founder-list"></div>`)}`
    const filter=target.querySelector('select'),list=target.querySelector('.founder-list')
    function display(limit=10){
      const items=comments.filter(c=>!filter.value||c[filter.value])
      list.innerHTML=items.slice(0,limit).map(c=>`<article><small>${date(c.createdAt)}</small>
        ${['issue','feature'].filter(k=>c[k]&&(!filter.value||filter.value===k)).map(k=>`<b>${k==='issue'?'Problem':'Feature request'}</b><p>${esc(c[k])}</p>`).join('')}</article>`).join('')||empty('No comments yet. Participants can send feedback from Settings.')
      if(items.length>limit){
        list.insertAdjacentHTML('beforeend','<button class="review">Show more</button>')
        list.querySelector('button').onclick=()=>display(limit+10)
      }
    }
    filter.onchange=()=>display()
    display()
    if(state.earlyAccess)mountAccess(target.querySelector('#early-access'),api)
    mountReport(target.querySelector('#survey-report'),api)
  }catch{
    if(target.isConnected)target.textContent='Could not load the dashboard. Refresh or sign in with Google again.'
  }
}

const routes = {
  founder:['chart-bar','Founder dashboard'],
  overview:['squares-four','Overview'], approvals:['checks','Approvals'],calendar:['calendar-blank','Calendar'],
  inbox:['chat-circle-dots','Inbox'], analytics:['chart-bar','Analytics'],
  agents:['robot','AI agents'],channels:['link','Channels'],mcp:['terminal-window','MCP setup'],
  activity:['pulse','Activity'],guide:['book-open','Documentation'],settings:['gear','Settings']
}
function navigation(){
  const items=Object.entries(routes).filter(([p])=>p!=='founder').map(([p,[i,n]])=>link(p,`${icon(i)}${n}${p==='approvals'&&byStatus('pending').length?`<b>${byStatus('pending').length}</b>`:''}`,`nav ${page===p?'selected':''}`))
  const project=state.projects.find(p=>p.id===state.projectId)
  return `${brand}
    ${action('projects',`<span class="orbit">◒</span><span class="truncate">${esc(project?.name)}</span>${icon('caret-up-down')}`,'workspace')}
    <nav>${items.slice(0,5).join('')}${state.user.founder?link('founder',icon('chart-bar')+'Founder dashboard',page==='founder'?'nav selected':'nav'):''}<h4>Connections</h4>${items.slice(5,9).join('')}</nav>
    <footer>${items.slice(9).join('')}
      ${action('settings',`<span class="avatar">${esc(state.user.name[0]?.toUpperCase())}</span><span class="truncate">${esc(state.user.name)}<small>${state.demo?'Sandbox':esc(state.user.plan)+' plan'}</small></span>${icon('dots-three')}`,'user')}
    </footer>`
}
const zone=Intl.DateTimeFormat().resolvedOptions().timeZone
function deliveryWarning(){
  if(state.paused)return `<div class="warning">Publishing paused ${link('settings','Settings')}</div>`
  const late=state.drafts.filter(d=>d.status==='scheduled'&&Date.parse(d.scheduledAt)<Date.now()-180000).length
  if(late)return `<div class="warning" role="status">${late} overdue · ${link('approvals','Post history')} · ${link('settings','Check scheduler')}</div>`
  return ''
}
function scheduler(){
  if(!state.directUpload)return 'Keep the local server running for scheduled posts.'
  if(!state.lastTick)return 'No scheduler check recorded. Delivery may be delayed.'
  return (Date.now()-Date.parse(state.lastTick)>180000?'Scheduler delayed. ':'')+'Last completed check · '+date(state.lastTick)
}
function render(){
  syncChat(state)
  page=Object.hasOwn(routes,location.hash.slice(1))?location.hash.slice(1):'overview'
  if(page==='founder'&&!state?.user.founder)page='overview'
  document.title=`${state?routes[page][1]:'Sign in'} · SelaSend`
  if(!state){app.innerHTML=auth();return}
  if(location.hash==='#connect-codex'){approval().catch(e=>notify(e.message));return}
  const body={founder:()=>'<div id="founder">Loading dashboard…</div>',overview,approvals,calendar,inbox:()=>report('comments'),analytics:()=>report('analytics'),channels,agents,mcp,activity,guide,settings}
  app.innerHTML=`<aside>${navigation()}</aside>
  <main><header>${action('menu',icon('list'),'mobile tool','','Open menu')}${action('collapse',icon('sidebar-simple'),'desktop tool','','Toggle sidebar')}
  ${routes[page][1]}<span class="preview">${state.demo?'Sandbox':esc(state.user.plan)}</span>
  ${action('chat',img('codex-color')+'<span>Chat</span>','tool chat-launch','','Open agent chat')}
  ${action('refresh',icon('arrow-clockwise'),'tool','','Refresh')}${action('compose',icon('plus')+'New post','primary')}</header>
  <div class="inner">${trialBanner()}${page==='founder'?'':deliveryWarning()}${body[page]()}</div></main>`
  if(page==='founder')loadFounder()
  if(state.survey&&$('#check-in'))mountSurvey($('#check-in'),state,api,refresh)
}
function mediaTag(m){
  const src=`/api/media/${encodeURIComponent(m.id)}`
  return m.mime.startsWith('video/')?`<video src="${src}" controls preload="metadata"></video>`:`<img class="preview-media" src="${src}" alt="${esc(m.name)}">`
}
function post(d){
  const media=state.media.find(m=>m.id===d.mediaId)
  const art=media?.mime?.startsWith('image/')?`<img class="art" src="/api/media/${encodeURIComponent(media.id)}" alt="">`:`<div class="art ${d.commentId?'reply-art':media?'api':'launch'}">${icon(d.commentId?'chat-circle-dots':media?'play':'paper-plane-tilt')}</div>`
  return `<article>${art}<div class="copy">
    <div class="targets">${d.accountIds.map(id=>logo(account(id)?.provider)).join('')} ${d.commentId?'Reply':''}</div>
    <h3 class="truncate">${esc(d.title||d.text)}</h3>
    <small>${agent(d.agent)}${esc(d.agent||'You')} <u>·</u> ${date(d.scheduledAt||d.createdAt)} ${d.status==='pending'?(d.scheduledAt?'· Needs approval':''):'· '+(d.status==='inbox'?'Finish in TikTok':esc(d.status))}</small>
  </div>${action('review',d.status==='pending'?'Review':'Details','review',d.id)}</article>`
}
function channelRow(a,compact){
  return `<div class="channel">${logo(a.provider)}<div class="truncate">${esc(provider(a.provider)?.name||a.provider)}<small>${esc(a.name)}${a.provider==='tiktok'?(a.direct?' · Inbox + private posts':' · Inbox drafts'):''}</small></div>
    ${!compact&&a.provider==='tiktok'&&!a.direct?action('enable-direct','Enable Direct Post','review',a.id):''}
    ${compact?icon('check-circle'):action('disconnect','Disconnect','review',a.id)}</div>`
}
function activity(compact=false){
  const logs=state.activity.slice(0,compact?3:state.activity.length)
  return panel('Activity',logs.map(l=>`<p>${icon('pulse')}<span>${esc(l.text)}<small>${date(l.createdAt)}</small></span></p>`).join('')||empty('Actions in this project will appear here.'),compact?more('activity'):'','activity')
}
function overview(){
  const pending=byStatus('pending'),scheduled=byStatus('scheduled').sort((a,b)=>Date.parse(a.scheduledAt)-Date.parse(b.scheduledAt))
  const hour=new Date().getHours(),greet=hour<12?'morning':hour<17?'afternoon':'evening'
  return `<section class="hero"><img src="/assets/sky.svg" fetchpriority="high" alt=""><div>
    <h1 class="truncate">Good ${greet}, ${esc(state.user.name.split(' ')[0])}</h1>
    <p>${pending.length?`${pending.length} ${pending.length===1?'item needs':'items need'} your approval.`:state.accounts.length?'Your approval queue is clear.':'Connect a channel to start posting.'}</p>
    <div class="agents">${state.keys.length?state.keys.slice(0,2).map(k=>link('agents',`<span>${agent(k.name)}${esc(k.name)}</span>`,'agent-link')).join(''):link(state.accounts.length?'agents':'channels',state.accounts.length?'Set up an agent':'Connect channel','review')}</div>
    </div></section>
    <div class="layout"><div>
    ${panel(`Needs approval <b>${pending.length}</b>`,pending.slice(0,3).map(post).join('')||empty('No pending items.',action('compose','Create a draft','text')),more('approvals'))}
    ${panel('Upcoming posts',scheduled.slice(0,3).map(post).join('')||empty('Scheduled posts will appear here.'),more('calendar','Calendar'))}
    </div><div>
    ${panel(`Channels <b>${state.accounts.length}</b>`,state.accounts.slice(0,5).map(a=>channelRow(a,true)).join('')||empty('No channels connected.',link('channels','Choose a platform')),more('channels','Manage'))}
    ${activity(true)}</div></div>`
}


function approvals(){
  const tabs=['pending','scheduled','processing','transferring','published','inbox','failed','partial','rejected','cancelled','all']
  return panel('Post history',`<div class="tabs">${tabs.map(t=>action('tab',`${t==='inbox'?'TikTok inbox':t} (${t==='all'?state.drafts.length:byStatus(t).length})`,tab===t?'selected':'',t)).join('')}</div>
    <label>Search posts<input type="search" id="post-search" placeholder="Title, text, author or channel"></label>
    <div id="post-list">${(tab==='all'?state.drafts:byStatus(tab)).map(post).join('')||empty('No items in this view.')}</div>`)
}
app.addEventListener('input',event=>{
  if(event.target.id!=='post-search')return
  const query=event.target.value.trim().toLowerCase()
  const rows=tab==='all'?state.drafts:byStatus(tab)
  $('#post-list').innerHTML=rows.filter(d=>[d.title,d.text,d.author,d.agent,...d.accountIds.map(label)].join(' ').toLowerCase().includes(query)).map(post).join('')||empty('No matching posts.')
})
function calendar(){
  const first=new Date(month.getFullYear(),month.getMonth(),1)
  const days=new Date(month.getFullYear(),month.getMonth()+1,0).getDate()
  const entries=state.drafts.filter(d=>d.scheduledAt&&['scheduled','pending','processing','transferring','published','inbox','partial','failed'].includes(d.status))
  const today=local(Date.now()).slice(0,10)
  const grid=Array.from({length:days+first.getDay()},(_,i)=>{
    const n=i-first.getDay()+1
    if(n<1)return '<div></div>'
    const key=local(new Date(first.getFullYear(),first.getMonth(),n)).slice(0,10)
    const list=entries.filter(d=>local(d.scheduledAt).startsWith(key)).sort((a,b)=>Date.parse(a.scheduledAt)-Date.parse(b.scheduledAt))
    return `<div class="${today===key?'today':''}">${n}${list.map(d=>action('review',`${local(d.scheduledAt).slice(-5)} ${d.status==='inbox'?'TikTok inbox · ':''}<span>${esc(d.title||d.text)}</span>`,'event',d.id,`${d.status} · ${d.title||d.text}`)).join('')}</div>`
  }).join('')
  return panel(first.toLocaleDateString('en',{month:'long',year:'numeric'}),`<div class="grid">${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(n=>`<strong>${n}</strong>`).join('')}${grid}</div><p class="hint">Scheduled times in ${esc(Intl.DateTimeFormat().resolvedOptions().timeZone)}. Open a post to check approval.</p>`,
  `<div class="end">${action('month',icon('caret-left'),'tool','-1','Previous month')}${action('month',icon('caret-right'),'tool','1','Next month')}</div>`)
}
function channels(){
  return panel('Connected channels',(channelError?'<p role="alert">'+esc(channelError)+'</p>':'')+state.accounts.map(a=>channelRow(a,false)).join('')||empty('Choose a platform below.'))+
    panel('Add a channel',state.providers.map(p=>{
      const enabled=p.configured&&(!state.demo||p.id==='sandbox')
      return `<div class="channel">${logo(p.id)}<div>${esc(p.name)}
        <small>${p.id==='tiktok'?'Send video drafts to your TikTok inbox':esc(p.capabilities.join(' · '))}</small></div>${enabled?action('connect','Connect','review',p.id):link('guide',state.demo?'Sandbox only':'Setup required')}</div>`
    }).join(''))
}
function compose(d={}){
  const accounts=state.accounts.filter(a=>has(a,'post')&&(!d.retryOf||d.retryTargets.includes(a.id)))
  if(!accounts.length)return show('New post',empty('Connect a publishing channel first.',link('channels','Open channels')))
  show(d.id?'Edit draft':'New post',`<form data-form="${d.id?'edit':'draft'}" data-id="${esc(d.id)}">
    ${accountOptions(accounts,d.accountIds)}
    <div class="hint" id="channel-hint"></div>
    ${input('title','Title','maxlength="100" value="'+esc(d.title)+'"')}
    ${input('boardId','Pinterest board ID','value="'+esc(d.boardId)+'"')}
    ${input('subreddit','Subreddit name (without r/)','value="'+esc(d.subreddit)+'"')}
    <label>Post or description<textarea name="text" rows="4" required>${esc(d.text)}</textarea></label>
    <label>Attachment<select name="mediaId">${option('','No attachment')}${state.media.map(m=>option(m.id,m.name,d.mediaId===m.id)).join('')}</select></label>
    <label>Upload a new JPEG or MP4 (64 MiB max)<input type="file" name="upload" accept="image/jpeg,video/mp4"></label>
    <label id="privacy">YouTube visibility<select name="privacy">${['private','unlisted','public'].map(v=>option(v,v,v===d.privacy)).join('')}</select></label>
    ${input('scheduledAt','Schedule · '+esc(zone)+' (optional)',`type="datetime-local" value="${d.scheduledAt?local(d.scheduledAt):''}"`)}
    <p>Save for review, then approve delivery. ${esc(scheduler())}</p>${confirmBtn(d.id?'Save changes':'Save for review')}</form>`)
  hint()
}
function hint(){
  const form=modal.querySelector('form')
  const providers=new FormData(form).getAll('accountIds').map(id=>account(id)?.provider)
  $('#privacy').hidden=!providers.includes('youtube')
  form.elements.boardId.closest('label').hidden=!providers.includes('pinterest')
  form.elements.subreddit.closest('label').hidden=!providers.includes('reddit')
  $('#channel-hint').textContent=[
    providers.includes('youtube')?'YouTube needs a title and MP4.':'',
    providers.includes('instagram')?'Instagram publishes to your professional account.':'',
    providers.includes('pinterest')?'Pinterest needs a JPEG and board ID.':'',
    providers.includes('reddit')?'Reddit needs a title and subreddit. Text only.':'',
    providers.includes('bluesky')?'Bluesky posts are text only.':'',
    providers.includes('tiktok')?'Choose Inbox or private Direct Post during review. Direct Post requires one TikTok channel.':'',
    providers.some(p=>['x','facebook','linkedin'].includes(p))?'X, Facebook and LinkedIn support text only. Facebook and LinkedIn posts are public.':'',
    providers.includes('sandbox')?'Sandbox saves posts locally.':''
  ].filter(Boolean).join(' ')
}
function accountOptions(accounts,checked=[]){
  return `<fieldset><legend>Channels</legend>${accounts.map(a=>`<label class="check"><input type="checkbox" name="accountIds" value="${esc(a.id)}" ${checked.includes(a.id)?'checked':''}>${logo(a.provider)}${esc(label(a.id))}</label>`).join('')}</fieldset>`
}
function changes(d){
  if(!d.original)return ''
  const fields={title:'Title',text:'Post',accountIds:'Channels',mediaId:'Attachment',scheduledAt:'Schedule',privacy:'Visibility',boardId:'Board',subreddit:'Subreddit'}
  const format=(key,value)=>{
    if(!value)return 'None'
    if(key==='accountIds')return value.map(label).join(', ')
    if(key==='mediaId')return state.media.find(m=>m.id===value)?.name||'Removed file'
    return key==='scheduledAt'?date(value):value
  }
  const diff=Object.keys(fields).filter(k=>JSON.stringify(d.original[k])!==JSON.stringify(d[k])).map(k=>
    `<p><strong>${fields[k]}</strong></p><div class="body-text"><del>${esc(format(k,d.original[k]))}</del></div><div class="body-text"><ins>${esc(format(k,d[k]))}</ins></div>`).join('')
  return `<details><summary>Drafted by ${esc(d.author)} · ${d.edits} ${d.edits===1?"edit":"edits"} · Compare with original</summary>${diff||'<p>No changes remain.</p>'}</details>`
}
function recovery(d){
  if(!d.version||!['partial','failed'].includes(d.status))return ''
  const copies=(d.recoveries||[]).map(draft).filter(Boolean)
  const links=copies.map(copy=>action('review','View recovery · '+esc(copy.status),'review',copy.id)).join('')
  const reserved=new Set(copies.filter(copy=>!['cancelled','rejected'].includes(copy.status))
    .flatMap(copy=>copy.status==='pending'?copy.retryTargets:copy.accountIds))
  const remaining=d.accountIds.filter(id=>!reserved.has(id)&&!d.results.some(r=>r.accountId===id&&r.status!=='failed'))
  if(!remaining.length)return links||'<p>All destinations have delivery records.</p>'
  return links+`<form data-form="retry" data-id="${esc(d.id)}">
    <p class="warning">Check each channel first. An interrupted request may have reached its destination.</p>
    <fieldset><legend>Select channels where the post is missing</legend>${remaining.map(id=>`<label class="check"><input type="checkbox" name="accountIds" value="${esc(id)}" ${account(id)?'':'disabled'}>${esc(label(id))}</label>`).join('')}</fieldset>
    <label class="check"><input type="checkbox" required name="checked">I checked the selected channels for duplicates.</label>
    ${confirmBtn('Create recovery draft')}</form>`
}
async function directReview(d){
  const media=state.media.find(m=>m.id===d.mediaId)
  const creator=await api('tiktok-creator',{accountId:d.accountIds[0]})
  if(!modal.open||modal.dataset.draftId!==d.id)return
  const scheduled=d.scheduledAt&&Date.parse(d.scheduledAt)>Date.now()
  show('Post to TikTok',`<form class="stack" data-form="direct" data-id="${esc(d.id)}">
    <strong>${esc(creator.nickname)} · @${esc(creator.username)}</strong>
    <small>Sandbox · Requires a private TikTok account. Maximum ${creator.max} seconds.</small>
    ${mediaTag(media)}
    <div class="body-text">${esc(d.text)}</div>
    ${action('edit','Edit caption or video','review',d.id)}
    <label>Who can see this post?
      <select name="privacy" required><option value="">Select visibility</option><option value="SELF_ONLY">Only me</option></select>
    </label>
    <div>Allow interactions</div>
    ${['comment','duet','stitch'].map(key=>`<label class="check"><input type="checkbox" name="${key}" ${creator[key]?'':'disabled'}>${({comment:'Comments',duet:'Duet',stitch:'Stitch'})[key]}${creator[key]?'':' · Disabled by TikTok'}</label>`).join('')}
    <label class="check"><input type="checkbox" name="ai">Label as AI-generated</label>
    <label class="check"><input type="checkbox" name="disclose">Promotes a brand, product or service</label>
    <div id="disclosure" hidden>
      <label class="check"><input type="checkbox" name="ownBrand">Your brand · Labeled “Promotional content”</label>
      <label class="check"><input type="checkbox" disabled>Branded content · Paid partnerships cannot be private</label>
    </div>
    <label class="check"><input type="checkbox" name="privateAccount" required>My TikTok account is private.</label>
    <label class="check"><input type="checkbox" name="consent" required>I authorize SelaSend to send this video and caption to TikTok.</label>
    <p>By posting, you agree to TikTok’s <a href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en" target="_blank" rel="noopener">Music Usage Confirmation</a>.</p>
    <small>${scheduled?'Scheduled for '+date(d.scheduledAt):'Queued on approval'}. Processing may take a few minutes. Check Post history for confirmation.</small>
    ${err}<div class="buttons">${action('review','Back','review',d.id)}<button type="submit" class="primary">${scheduled?'Schedule private post':'Post privately'}</button></div>
  </form>`)
  modal.dataset.reviewVersion=d.version
  modal.dataset.max=creator.max
}
function review(d){
  const onlyTT=d.accountIds.length===1&&account(d.accountIds[0])?.provider==='tiktok'&&!d.commentId
  const tt=onlyTT&&account(d.accountIds[0])
  const media=state.media.find(m=>m.id===d.mediaId)
  const pending=d.status==='pending'
  const overdue=d.scheduledAt && Date.parse(d.scheduledAt)<=Date.now()
  const results=(d.results||[]).map(r=>{
    const url=/^https:\/\//.test(r.url)?`<a class="text" target="_blank" rel="noopener noreferrer" href="${esc(r.url)}">Open post</a>`:''
    const canCheck=d.status!=='processing'&&account(r.accountId)?.provider==='tiktok'&&['inbox','transferring'].includes(r.status)
    const status=r.status==='transferring'?'Waiting for TikTok confirmation':r.status==='inbox'?'Open your TikTok inbox to finish posting':esc(r.status)
    const checkButton=canCheck?action('check-tiktok','Check TikTok status','review',r.accountId):''
    return `<p>${esc(acctName(r.accountId))} · ${status} ${checkButton} ${esc(r.error)} ${url}<small>${esc(r.id)}</small></p>`
  }).join('')
  show(d.commentId?'Review reply':'Post details',`<div class="stack">
    <p>${esc(d.agent||'You')} · ${d.status==='inbox'?'Awaiting publication in TikTok inbox':esc(d.status)} · ${date(d.createdAt)}</p>
    ${changes(d)}
    ${d.retryOf?'<p>Recovery draft · Requires fresh approval</p>':''}
    ${d.approvedAt?`<small>Approved by you · ${date(d.approvedAt)}</small>`:''}
    ${d.finishedAt?`<small>Delivery attempt finished · ${date(d.finishedAt)}</small>`:''}
    ${d.commentId?`<blockquote>Reply to ${esc(d.commentText||d.commentId)}</blockquote>`:''}
    ${d.title?`<h3>${esc(d.title)}</h3>`:''}<div class="body-text">${esc(d.text)}</div>
    ${!d.direct&&d.accountIds.some(id=>account(id)?.provider==='tiktok')?action('copy-caption','Copy caption','review',d.id):''}
    ${d.boardId?`<p>Pinterest board · ${esc(d.boardId)}</p>`:''}
    ${d.subreddit?`<p>Reddit · r/${esc(d.subreddit)}</p>`:''}
    ${media?mediaTag(media):d.mediaId?'<p>Attachment unavailable.</p>':''}
    ${d.accountIds.map(id=>{
      const p=account(id)?.provider
      const note=p==='sandbox'?'Local simulation only':d.commentId?'Visible reply':p==='tiktok'?(d.direct?'Direct Post · Only me':pending&&onlyTT?'Choose a delivery method below.':'Open TikTok on your phone, go to Inbox and tap the upload notification to finish posting.'):p==='youtube'?'YouTube visibility · '+d.privacy:['linkedin','facebook'].includes(p)?'Public post':'Normal account audience'
      return `<div class="destination">${logo(p)} ${esc(label(id))} ${esc(note)}</div>`
    }).join('')}
    <strong>${d.scheduledAt?(pending?'Requested time · ':d.status==='scheduled'?'Scheduled for ':'Requested time · ')+date(d.scheduledAt):pending?'Send after approval':''}</strong>
    ${pending&&d.scheduledAt?'<p class="warning">'+(overdue?'This time has passed. Approving queues delivery now. Choose Edit to set a new time.':'Waiting for approval. Approve delivery at the requested time.')+'</p>':''}
    ${state.paused&&(pending||d.status==='scheduled')?'<p>Publishing paused. Resume in Settings to allow delivery.</p>':''}
    ${results}${recovery(d)}${err}
    <div class="buttons">
      ${pending?`${action('reject','Reject','danger',d.id)}
      ${!d.commentId?action('edit','Edit','review',d.id):''}
      ${onlyTT?(tt.direct?action('direct-review','Direct Post · Private','review',d.id):action('enable-direct','Enable Direct Post','review',tt.id)):''}
      ${action('approve',onlyTT?(d.scheduledAt&&!overdue?'Schedule Inbox draft':'Send to TikTok Inbox'):d.scheduledAt&&!overdue?'Approve schedule':'Approve and send','primary',d.id)}`:''}
      ${d.status==='scheduled'?action('cancel','Cancel schedule','danger',d.id):''}
    </div></div>`)
  modal.dataset.draftId=d.id
  modal.dataset.reviewVersion=d.version||''
}
function report(kind){
  const options=state.accounts.filter(a=>has(a,kind))
  if(!options.length)return panel('No compatible channels',empty('Connect a channel with '+kind+' access.',link('channels','Open channels')))
  const posts=state.drafts.flatMap(d=>(d.results||[]).filter(r=>r.id&&options.some(a=>a.id===r.accountId)&&!d.commentId).map(r=>({id:r.id,accountId:r.accountId,label:d.title||d.text})))
  const title=kind==='comments'?'Read comments':'View analytics'
  return panel(title,`<form class="lookup" data-form="${kind}">
    ${posts.length?`<label>Published posts<select name="published">${option('','Enter a post ID manually')}${posts.map(p=>option(JSON.stringify([p.accountId,p.id]),acctName(p.accountId)+' · '+p.label.slice(0,55))).join('')}</select></label>`:''}
    <label>Channel<select name="accountId">${options.map(a=>option(a.id,label(a.id))).join('')}</select></label>
    ${input('postId','Platform post ID','required')}${submit(title)}${err}</form><div id="results"></div>`)
}
function resultView(kind,data,id){
  const target=$('#results')
  if(!target)return
  if(kind==='comments'){
    target.innerHTML=data.comments.map(c=>`<div class="comment"><strong>${esc(c.author||'Comment')}</strong><p>${esc(c.text)}</p>
      <div class="buttons">${action('issue','Draft issue','text')}${has(account(id),'reply')?action('reply','Reply','review',c.id):''}</div></div>`).join('')||empty('No comments on this post.')
  }else target.innerHTML=`<dl>${Object.entries(data.analytics).map(([k,v])=>`<dt>${esc(k)}</dt><dd>${esc(typeof v==='object'?JSON.stringify(v):v)}</dd>`).join('')}</dl>`
  target.dataset.account=id
  target.dataset.post=$('input[name="postId"]').value
}


function agents(){
  return panel('Agent keys',state.keys.map(k=>`<div class="channel">${agent(k.name)}<div>${esc(k.name)}
    <small>${esc(k.scopes.join(' · '))}</small><small>${esc(k.accountIds.map(acctName).join(', '))}</small></div>
    ${action('revoke','Revoke','danger',k.id)}</div>`).join('')||empty('No agents have access to this project.'),
    action('new-key',icon('plus')+'New key','text'))+manualSetup()
}
function newKey(){
  if(!state.accounts.length)return show('New agent key',empty('Connect a channel first.',link('channels','Open channels')))
  show('New agent key',`<form data-form="key">
    ${input('name','Agent name','placeholder="Codex" required maxlength="60"')}
    ${accountOptions(state.accounts)}
    <fieldset><legend>Permissions</legend>
    ${[['read','Read accounts, drafts and media'],['draft','Prepare posts and replies'],['comments','Read comments'],['analytics','Read analytics']].map(([id,label])=>`<label class="check"><input type="checkbox" name="scopes" value="${id}" ${id==='read'?'checked':''}>${label}</label>`).join('')}
    </fieldset>
    <p>Only a person in this dashboard can approve publishing.</p>${confirmBtn('Generate key')}</form>`)
}
function snippet(code){
  return `<div class="snippet"><pre>${esc(code)}</pre>${action('copy',icon('copy'),'tool','','Copy')}</div>`
}
let connectTab
function mcp(){
  return panel('Codex CLI',`<div class="codex-setup">
    ${img('codex-color')}
    <p>Chat with your own Codex account and prepare posts for review.</p>
    ${action('connect-codex','Connect Codex','primary')}
  </div>`)
}

async function approval(){
  const root = document.createElement('main')
  root.className='codex-approval'
  app.replaceChildren(root)
  document.title='Connect Codex · SelaSend'
  const draw = html => {
    root.innerHTML=panel('Connect Codex',`<div class="stack">${html}</div>`)
  }
  if(!state.accounts.length){
    draw(`<p>Connect a channel before giving Codex access.</p>${link('channels','Connect a channel','primary')}`)
    return
  }
  draw('<p role="status">Looking for Codex on this computer…</p>')
  let connector
  try {
    connector=await findConnector()
  } catch {
    draw(`<p>Install the connector once on your Linux computer. It starts automatically when you sign in.</p>
      ${action('install-codex','Download for Linux','primary')}
      <p>Open SelaSend-Linux.sh and choose Run in Terminal. Return here when it finishes.</p>
      <small>Requires systemd, Node.js 24+ and Codex CLI.${location.hostname==='socialagent-irsyad1.vercel.app'?' This private pilot also requires Vercel CLI with project access.':''} Allow local network access if prompted.</small>
      ${action('retry-codex','Check again','text')}${err}`)
    const retryOnFocus=()=>{
      if(root.isConnected && !busy)run(approval)
    }
    window.addEventListener('focus',retryOnFocus,{once:true})
    return
  }
  if(!root.isConnected)return
  const existing=state.keys.find(key=>key.id===connector.keyId)
  if(existing)return finishConnection(existing.id)
  const project=state.projects.find(p=>p.id===state.projectId)
  draw(`<form data-form="pair">
    <p>Allow Codex on this computer to read drafts and media, and prepare posts and replies. You approve publishing.</p>
    <strong>${esc(project?.name)}</strong><small>${esc(state.user.email)}</small>
    ${accountOptions(state.accounts,state.accounts.length===1?[state.accounts[0].id]:[])}
    ${connector.keyId?'<p>This replaces the connection on this computer.</p>':''}
    ${err}<div class="buttons">${action('cancel-codex','Cancel')}${submit('Allow')}</div>
    <small role="status"></small>
  </form>`)
  root.querySelector('form').onsubmit=event=>{
    event.preventDefault()
    event.stopPropagation()
    const form=event.currentTarget
    run(async()=>{
      const accountIds=new FormData(form).getAll('accountIds')
      if(!accountIds.length)throw Error('Choose a channel.')
      const status=form.querySelector('[role=status]')
      status.textContent='Checking Codex and channel access…'
      try {
        const keyId=await connect(connector,accountIds,api)
        await finishConnection(keyId)
      } finally { status.textContent='' }
    })
  }
}

async function finishConnection(keyId){
  if(window.opener && !window.opener.closed){
    window.opener.postMessage({type:'codex-connected',keyId},location.origin)
    window.close()
    return
  }
  history.replaceState(null,'','#mcp')
  await refresh()
  openChat(keyId)
}
window.addEventListener('message',event=>{
  if(!connectTab || event.origin!==location.origin || event.source!==connectTab || event.data?.type!=='codex-connected')return
  connectTab=null
  run(async()=>{
    await refresh()
    if(state?.keys.some(key=>key.id===event.data.keyId))openChat(event.data.keyId)
  })
})

function manualSetup(){
  return panel('Connect an MCP client',`<div class="stack">
    <p>Generate a separate key for each agent in ${link('agents','AI agents')}. Set SELASEND_TOKEN in your client environment. Keep it out of chats and version control.</p>
    <h3>Endpoint</h3>${snippet(state.mcpUrl)}
    <h3>Bash session</h3>${snippet("read -rs -p 'Agent key: ' SELASEND_TOKEN\nexport SELASEND_TOKEN")}
    <h3>Chat with Codex CLI</h3>
    <p>Use Node 24 and sign in with Codex CLI. Save the <a href="/codex-connector.js" download="selasend.mjs">local connector</a> as selasend.mjs in your working folder. Run the Bash session above first.</p>
    ${location.hostname==='socialagent-irsyad1.vercel.app'?'<p>For this private pilot, sign in with Vercel CLI using a project member account.</p>':''}
    ${snippet(`export SELASEND_ORIGIN="${location.origin}"
codex -c 'mcp_servers.selasend_chat.command="node"' \
  -c 'mcp_servers.selasend_chat.args=["selasend.mjs"]' \
  -c 'mcp_servers.selasend_chat.env_vars=["SELASEND_TOKEN","SELASEND_ORIGIN"]' \
  -c 'mcp_servers.selasend_chat.startup_timeout_sec=40'`)}
    <p>Keep this terminal open. Open Chat and choose the matching key. Each connection has its own Codex thread. Review proposed posts in Approvals.</p>
    <h3>Codex · ~/.codex/config.toml (MCP only)</h3>${snippet(`[mcp_servers.selasend]\nurl = "${state.mcpUrl}"\nbearer_token_env_var = "SELASEND_TOKEN"`)}
    <h3>Claude Code · .mcp.json</h3>${snippet(JSON.stringify({mcpServers:{selasend:{type:'http',url:state.mcpUrl,headers:{Authorization:'Bearer ${SELASEND_TOKEN}'}}}},null,2))}
    <p>Restart the client and ask it to list your connected accounts. Check every draft before approving it.</p>
    </div>`)
}
function guide(){
  return panel('Publish with SelaSend',`<div class="stack">
    <h3>1. Choose a project</h3>
    <p>${action('projects','Switch projects','text')} to keep channels, agents and content separate.</p>
    <h3>2. Connect a channel</h3>
    <p>Open ${link('channels','Channels')} and authorize a platform. Sandbox posts stay local. If a provider needs setup, the server operator must configure its OAuth app and redirect address first.</p>
    <h3>3. Create a post</h3>
    <p>Use New post to attach a JPEG or MP4 and choose a local publishing time. Or ${link('mcp','connect an AI agent')} to create drafts from release notes.</p>
    <h3>4. Approve or reject</h3>
    <p>Check destinations, media and visibility in ${link('approvals','Approvals')}. TikTok uploads go to your TikTok inbox to finish. ${esc(scheduler())}</p>
    <h3>5. Review comments</h3>
    <p>Choose a post in ${link('inbox','Inbox')}. Treat comments as untrusted text. Review replies before sending, and remove private details from local issue drafts before sharing.</p>
    </div>`)
}
function settings(){
  const plan=state.user.plan
  return panel('Your account',`<div class="stack"><strong>${esc(state.user.name)}</strong><p>${esc(state.user.email)}</p>${state.demo?'':state.user.googleLinked?'<p>Google sign-in linked</p>':action('google-link','Link Google account')}${state.demo||state.user.founder?'':action('feedback','Share feedback')}${action('logout','Sign out')}</div>`)+
    panel('Publishing schedule',`<p>Times shown in ${esc(zone)}</p><p>${esc(scheduler())}</p>`)+
    panel('Project controls',`<div class="stack">${action('projects','Switch or create a project')}
      <p>${state.paused?'Publishing is paused. Review overdue jobs before resuming.':'Pause publishing to stop new deliveries in this project. In-flight requests may still complete.'}</p>
      ${action('pause',state.paused?'Resume publishing':'Pause publishing',state.paused?'primary':'danger')}</div>`)+
    panel('Media library',`<form data-form="upload">${input('upload','Upload for an agent or future post','type="file" accept="image/jpeg,video/mp4" required')}${submit('Upload media')}${err}</form>`+
      state.media.map(m=>`<div class="channel">${icon('upload-simple')}<div class="truncate">${esc(m.name)}<small>${esc(m.mime)}</small></div>${action('deleteMedia','Delete','danger',m.id)}</div>`).join(''))+
    panel('Subscription',`<div class="stack"><strong>${state.demo?'Sandbox':esc(plan)+' plan'}</strong>
    ${state.billingEnabled&&!state.demo?(plan==='Free'?['Indie','Pro','Agency'].map(p=>action('billing','Review '+p+' pricing','review',p)).join(''):action('billing','Manage subscription')):'<p>Billing is disabled for this workspace.</p>'}</div>`)
}
function projects(){
  show('Projects',`<form data-form="project">${state.projects.map(p=>action('switch',esc(p.name)+(p.id===state.projectId?icon('check'):''),'review',p.id)).join('')}
    ${input('name','New project name','required maxlength="70"')}${err}${submit('Create project')}</form>`)
}
function confirmAction(type,id){
  const prompts={
    disconnect:['Disconnect channel',`Disconnect ${label(id)}? Scheduled posts for this account may fail.`],
    revoke:['Revoke key','The agent will immediately lose access through this key.'],
    deleteMedia:['Delete media','Permanently delete this file? Media still needed by posts cannot be removed.'],
    cancel:['Cancel schedule','Stop this scheduled post from being sent?'],
    reject:['Reject draft','Keep the draft in history without sending it?'],
    pause:[state.paused?'Resume publishing':'Pause publishing',state.paused?'Overdue jobs may run immediately.':'Jobs already in progress may finish.']
  }
  const [title,text]=prompts[type]
  show(title,`<form data-form="${type}" data-id="${esc(id)}"><p>${esc(text)}</p>${confirmBtn(title,'danger')}</form>`)
}
function respond(button,type,id){
  const results=$('#results'), comment=button.closest('.comment').querySelector('p').textContent
  if(type==='reply')show('Reply to comment',`<form data-form="reply"><blockquote>${esc(comment)}</blockquote>
    <input type="hidden" name="accountId" value="${esc(results.dataset.account)}">
    <input type="hidden" name="commentId" value="${esc(id)}">
    <label>Response<textarea name="text" required rows="5"></textarea></label>${confirmBtn('Save for review')}</form>`)
  else show('Draft a GitHub issue',`<div class="stack">
    <p>Check for private details before copying. This draft stays in your browser.</p>
    <textarea rows="9" aria-label="Issue draft">## Feedback\n${esc(comment)}\n\n## Source\n${esc(label(results.dataset.account))} · ${esc(results.dataset.post)}\n\n## Steps to reproduce\n\n## Expected behavior\n</textarea>
    ${action('copy','Copy issue','primary')}</div>`)
}
async function update(operation,body){
  const data=await api(operation,body)
  if(data.url){location.assign(data.url);return}
  if(operation==='key'){
    show('Save your agent key',`<div class="stack"><p>This key is shown once. Store it securely and never paste it into chat.</p>${snippet(data.token)}${action('close','Done','primary')}</div>`)
  }else modal.close()
  if(['demo','login','signup','switch','project','logout'].includes(operation)){
    invitation=''
    toast.hidden=true
    if(location.hash!=='#connect-codex' || operation==='logout')history.replaceState(null,'',location.pathname)
    tab='pending'
  }
  if(['draft','reply','edit','retry'].includes(operation)){
    tab='pending'
    history.replaceState(null,'','#approvals')
  }
  if(operation==='approve')tab='all'
  await refresh()
  if(operation==='retry')return review(draft(data.id))
  if(['draft','edit'].includes(operation)&&body.scheduledAt&&draft(data.id)?.status==='pending')return review(draft(data.id))
  if(['draft','edit','reply'].includes(operation))notify('Saved for review')
  if(operation==='approve'){
    const d=draft(body.draftId)
    notify(state.paused?'Approved. Publishing is paused.':d?.status==='scheduled'&&Date.parse(d.scheduledAt)>Date.now()
      ?'Delivery scheduled for '+date(d.scheduledAt)+'. '+scheduler()
      :'Approved. Check post history for delivery status.')
  }
}
async function click(el){
  const {action:type,id}=el.dataset
  switch(type){
    case 'connect-codex':
      connectTab=window.open('/#connect-codex','_blank')
      if(!connectTab)location.hash='connect-codex'
      return
    case 'cancel-codex':
      if(window.opener)window.close()
      else location.hash='mcp'
      return
    case 'install-codex':return installer()
    case 'retry-codex':return approval()
    case 'chat':return openChat()
    case 'close':return modal.close()
    case 'menu':return show('Menu',`<div class="menu">${navigation()}</div>`)
    case 'collapse':return document.body.classList.toggle('collapsed')
    case 'projects':return projects()
    case 'feedback':return feedbackForm()
    case 'settings':modal.close();location.hash='settings';return
    case 'waitlist':return location.assign('/landing.html#apply')
    case 'login':case 'signup':loginMode=type;return render()
    case 'refresh':return refresh()
    case 'google-login':{
      const code=$('input[name=invite]')
      if(code&&!code.reportValidity())return
      return update(type,code?{invite:code.value}:{})
    }
    case 'google-link':return update(type,{})
    case 'demo':case 'logout':loginMode='login';return update(type,{})
    case 'enable-direct':return update('connect',{provider:'tiktok',upgrade:id})
    case 'direct-review':return directReview(draft(id))
    case 'connect':return update(type,{provider:id})
    case 'billing':return update(type,id?{plan:id}:{})
    case 'switch':return update(type,{projectId:id})
    case 'compose':return compose()
    case 'review':return review(draft(id))
    case 'edit':return compose(draft(id))
    case 'approve':{
      const d=draft(id)
      if(el.textContent.trim()==='Approve schedule'&&Date.parse(d.scheduledAt)<=Date.now())return review(d)
      return update(type,{draftId:id,version:modal.dataset.reviewVersion})
    }
    case 'reply':case 'issue':return respond(el,type,id)
    case 'new-key':return newKey()
    case 'tab':tab=id;return render()
    case 'month':month=new Date(month.getFullYear(),month.getMonth()+Number(id),1);return render()
    case 'check-tiktok':{
      const draftId=modal.dataset.draftId
      await api('tiktok-status',{draftId,accountId:id})
      await refresh()
      return review(draft(draftId))
    }
    case 'copy-caption':
      await navigator.clipboard.writeText(draft(id).text)
      el.textContent='Copied'
      return
    case 'copy':{
      const text=el.parentElement.querySelector('pre')?.textContent||modal.querySelector('textarea').value
      await navigator.clipboard.writeText(text)
      el.textContent='Copied'
      return
    }
    default:return confirmAction(type,id)
  }
}
async function send(form){
  const {form:type,id}=form.dataset
  const data=new FormData(form),body=Object.fromEntries(data)

  if(type==='direct'){
    const duration=form.querySelector('video').duration
    if(!Number.isFinite(duration)||duration<=0)throw Error('Wait for the video preview to load, then try again.')
    if(duration>Number(modal.dataset.max))throw Error('Video exceeds the TikTok duration limit.')
    if(body.disclose&&!body.ownBrand)throw Error('Select Your brand. Paid partnerships cannot be private.')
    const direct={duration,privacy:body.privacy,privateAccount:!!body.privateAccount,consent:!!body.consent,
      ai:!!body.ai,ownBrand:!!(body.disclose&&body.ownBrand),branded:false,
      comment:!!body.comment,duet:!!body.duet,stitch:!!body.stitch}
    return update('approve',{draftId:id,version:modal.dataset.reviewVersion,direct})
  }
  if(type==='feedback'){await api(type,body);modal.close();notify('Thank you for your feedback');return}
  if(type==='upload'){
    await api(type,body.upload,true)
    await refresh()
    notify('Media uploaded')
    return
  }
  if(['comments','analytics'].includes(type)){
    delete body.published
    const result=await api(type,body)
    if(form.isConnected)resultView(type,result,body.accountId)
    return
  }
  if(['draft','edit','key'].includes(type)){
    body.accountIds=data.getAll('accountIds')
    if(!body.accountIds.length)throw Error('Choose a channel.')
  }
  if(type==='key'){
    body.scopes=data.getAll('scopes')
    if(!body.scopes.length)throw Error('Choose permissions.')
  }
  if(['draft','edit'].includes(type)){
    if(!body.accountIds.some(id=>account(id)?.provider==='pinterest'))delete body.boardId
    if(!body.accountIds.some(id=>account(id)?.provider==='reddit'))delete body.subreddit
    const file=body.upload
    delete body.upload
    if(body.scheduledAt)body.scheduledAt=new Date(body.scheduledAt).toISOString()
    else delete body.scheduledAt
    if(file?.size){
      if(!['image/jpeg','video/mp4'].includes(file.type)||file.size>64*1024*1024)throw Error('Choose a JPEG or MP4 up to 64 MiB.')
      body.mediaId=(await api('upload',file,true)).id
      form.elements.upload.value=''
      form.elements.mediaId.add(new Option(file.name,body.mediaId,true,true))
    }
    if(!body.mediaId)delete body.mediaId
  }
  if(type==='retry'){
    body.accountIds=data.getAll('accountIds')
    if(!body.accountIds.length)throw Error('Select at least one missing destination.')
    body.checked=data.has('checked')
    body.draftId=id
    body.version=modal.dataset.reviewVersion
  }
  if(type==='pause')body.paused=!state.paused
  if(type==='disconnect')body.accountId=id
  if(type==='deleteMedia')body.mediaId=id
  if(type==='revoke')body.keyId=id
  if(['reject','edit','cancel'].includes(type)){body.draftId=id;body.version=draft(id).version}
  await update(type,body)
}
async function run(fn){
  if(busy)return
  busy=true
  document.body.classList.add('busy')
  const container=modal.open?modal:app
  const out=container.querySelector('.error')
  if(out)out.hidden=true
  try{await fn()}
  catch(e){
    if(out?.isConnected){out.hidden=false;out.textContent=e.message}
    else if(modal.open){const p=document.createElement('p');p.className='error';p.textContent=e.message;modal.append(p)}
    else notify(e.message)
  }finally{busy=false;document.body.classList.remove('busy')}
}
document.addEventListener('click',e=>{
  const button=e.target.closest('button[data-action]')
  if(button)run(()=>click(button))
  if(e.target.closest('a[href^="#"]'))modal.close()
})
document.addEventListener('submit',e=>{if(e.target.dataset.form){e.preventDefault();run(()=>send(e.target))}})
document.addEventListener('change',e=>{
  const el=e.target
  if(el.name==='disclose')el.form.querySelector('#disclosure').hidden=!el.checked
  if(el.name==='published'){
    const [accountId,postId]=el.value?JSON.parse(el.value):[el.form.elements.accountId.value,'']
    el.form.elements.accountId.value=accountId
    el.form.elements.postId.value=postId
    $('#results').replaceChildren()
  }
  if(['accountId','postId'].includes(el.name)){
    if(el.form.elements.published)el.form.elements.published.value=''
    $('#results').replaceChildren()
  }
  if(el.name==='accountIds'&&$('#channel-hint'))hint()
})
window.addEventListener('hashchange',()=>{modal.close();render();window.scrollTo(0,0)})
modal.addEventListener('cancel',e=>{if(busy)e.preventDefault()})
let channelError=''
async function start(){
  const query=new URLSearchParams(location.search)
  if(location.search)history.replaceState(null,'',location.pathname+location.hash)
  invitation=(query.get('invite')||'').slice(0,128)
  if(invitation)loginMode='signup'
  try{enrollment=await api('enrollment');await refresh()}
  catch(e){app.innerHTML=empty(esc(e.message),action('refresh','Try again'));return}
  if(query.has('error')&&location.hash==='#channels'){
    channelError=query.get('error').slice(0,200)
    render()
  }
  else if(query.has('error'))notify(query.get('error'))
  else if(query.has('connected'))notify(`${query.get('connected')} connected`)
}
start().finally(()=>window.dispatchEvent(new Event('selasend:ready')))
setInterval(()=>{
  if($('.trial-survey[open]')||$('#post-search')?.value||document.activeElement?.id==='post-search'||!state||busy||document.hidden||modal.open||!['overview','calendar','approvals','activity'].includes(page))return
  if(state.trial?.status==='active'&&Date.parse(state.trial.end)<=Date.now())return run(refresh)
  if(state.drafts.some(d=>['scheduled','processing','pending'].includes(d.status))||state.keys.length)run(refresh)
},15000)

