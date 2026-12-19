import {questions} from './questions.js'
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const statuses={pending:'Pending',invited:'Invited',active:'Active',expired:'Expired',cancelled:'Cancelled',rejected:'Rejected'}
const eligible=row=>row.status==='pending'||row.status==='rejected'
const button=(action,label,style='review')=>`<button type="button" class="${style}" data-access="${action}">${label}</button>`
const date=value=>new Date(value).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'})
const pageSize=12

function trialInfo(row){
  if(row.status==='active'){
    const left=Math.max(0,Math.ceil((Date.parse(row.end)-Date.now())/86400000))
    return `${left} day${left===1?'':'s'} left · Ends ${date(row.end)}`
  }
  if(row.status==='expired')return 'Ended '+date(row.end)
  return 'Applied '+date(row.createdAt)
}

function participant(row){
  const delivery={sent:'Sent',sending:'Sending…',unknown:'Check Gmail Sent before issuing another code.'}
  const mail=row.mail?'<strong>'+delivery[row.mail]+'</strong>':button('sendInvitation','Send invitation email','primary')
  const actions={
    pending:button('approve','Approve')+button('reject','Reject','danger'),
    rejected:button('approve','Approve'),
    invited:mail+button('reissue','New code')+button('revoke','Revoke','danger'),
    active:button('extend','Extend')+button('cancel','Cancel trial','danger'),
    expired:button('extend','Extend')+button('cancel','Cancel trial','danger'),
    cancelled:''
  }
  return `<li data-row="${escape(row.id)}">
    <div class="ea-person">${eligible(row)?`<input type="checkbox" aria-label="Select ${escape(row.email)}">`:''}
      <div><strong>${escape(row.name)}</strong><small>${escape(row.email)}</small></div></div>
    <div><strong class="ea-${escape(row.status)}">${statuses[row.status]}</strong><small>${trialInfo(row)}</small></div>
    <div class="ea-actions">${actions[row.status]}</div>
    <div class="ea-answers">${row.answers?
      Object.entries(questions).map(([key,[label]])=>`<span>${label} <b>${escape(row.answers[key])}</b></span>`).join('')+
      `<p>${escape(row.answers.goal)}</p>`:'No questionnaire on file'}</div></li>`
}

export async function mountAccess(target,api){
  target.innerHTML=`<section class="panel ea" aria-label="Early access">
    <h2>Early access ${button('reload','Refresh','text')}</h2>
    <div class="ea-notice" role="status">Loading participants…</div>
    <div class="ea-invites" hidden></div>
    <div class="ea-content" hidden>
      <div class="ea-settings">
        <div><strong class="ea-used"></strong><small>Invitations reserve a spot. Ended trials still count.</small></div>
        <label>Participant limit<input type="number" min="1" max="1000" required></label>
        ${button('limit','Save limit')}
        ${button('toggle','Close waitlist')}
      </div>
      <details class="ea-invites">
        <summary class="ea-mail"></summary>
        <p>Sign in as socialagentteam@gmail.com and <a target="_blank" rel="noopener noreferrer" href="https://myaccount.google.com/apppasswords">create a Google App Password</a> for SelaSend. Requires 2-Step Verification.</p>
        <label>Google App Password<input type="password" autocomplete="off" maxlength="24"></label>
        ${button('connectGmail','Connect Gmail')}
      </details>
      <div class="ea-filters"><label>Find a participant<input type="search" placeholder="Name, email or goal"></label>
        <label>Status<select></select></label>
        ${Object.entries(questions).map(([key,[label,,options]])=>`<label>${label}<select data-field="${key}"><option value="">All</option>${options.map(o=>`<option>${o}</option>`).join('')}</select></label>`).join('')}
        <output></output></div>
      <div class="ea-selection" hidden>
        <label class="check"><input type="checkbox"> Select eligible on this page</label>
        ${button('batch','Approve selected','primary')}
      </div>
      <ul></ul>
      <div class="ea-pages">${button('prev','Previous')}<span></span>${button('next','Next')}</div>
    </div></section>`
  const panel=target.querySelector('.ea'),find=selector=>panel.querySelector(selector)
  const filter=find('select'),search=find('[type=search]'),limit=find('[type=number]')
  const notice=find('[role=status]'),list=find('ul'),all=find('.ea-selection input'),batch=find('[data-access=batch]')
  const codes=find('.ea-invites')
  let data,page=0,busy=false,invitations=[]
  const link=invite=>new URL('/?invite='+encodeURIComponent(invite.code),data.base).href
  const checked=()=>Array.from(list.querySelectorAll('input:checked'),el=>el.closest('li').dataset.row)
  function selection(){
    const count=checked().length,total=list.querySelectorAll('input').length
    find('.ea-selection').hidden=!total
    all.checked=total>0&&count===total
    all.indeterminate=count>0&&count<total
    batch.disabled=!count
    batch.textContent=count?`Approve selected (${count})`:'Approve selected'
  }
  const fields=[...panel.querySelectorAll('[data-field]')]
  function renderList(){
    const query=search.value.trim().toLowerCase()
    const rows=data.rows.filter(r=>(!filter.value||r.status===filter.value)&&
      fields.every(f=>!f.value||r.answers?.[f.dataset.field]===f.value)&&
      (r.name+' '+r.email+' '+(r.answers?.goal||'')).toLowerCase().includes(query))
    find('output').textContent=rows.length+' matches'
    page=Math.max(0,Math.min(page,Math.ceil(rows.length/pageSize)-1))
    const start=page*pageSize
    list.innerHTML=rows.slice(start,start+pageSize).map(participant).join('')||
      `<li>${data.rows.length?'No matching participants.':'No applications yet.'}</li>`
    find('.ea-pages').hidden=rows.length<=pageSize
    find('.ea-pages span').textContent=`${start+1}–${Math.min(rows.length,start+pageSize)} of ${rows.length}`
    find('[data-access=prev]').disabled=!page
    find('[data-access=next]').disabled=start+pageSize>=rows.length
    selection()
  }
  function showCodes(){
    codes.hidden=!invitations.length
    if(!invitations.length){codes.replaceChildren();return}
    codes.innerHTML=`<strong>Save these invitations before leaving</strong>
      <p>Codes appear here once. Send each link privately to its matching email. Use Send invitation email on the participant’s row to send from Gmail.</p>
      ${invitations.map((invite,index)=>`<div data-code="${index}">
        <b>${escape(invite.email)}</b><code>${escape(invite.code)}</code>
        <div class="ea-actions">${button('code','Copy code')}${button('link','Copy link')}</div>
      </div>`).join('')}
      <div class="ea-actions">${invitations.length>1?button('copy','Copy all emails and links'):''}${button('hide','Dismiss')}</div>
      <div role="status"></div>`
    codes.scrollIntoView({block:'nearest'})
  }
  async function reload(){
    data=await api('access')
    find('.ea-mail').textContent=(data.connected?'Gmail connected':'Set up invitation email')+' · socialagentteam@gmail.com'
    const status=filter.value
    filter.innerHTML=`<option value="">All (${data.rows.length})</option>`+
      Object.entries(statuses).map(([key,label])=>`<option value="${key}">${label} (${data.rows.filter(r=>r.status===key).length})</option>`).join('')
    filter.value=status
    limit.value=data.limit
    limit.min=Math.max(1,data.used)
    find('.ea-used').textContent=`${data.used} of ${data.limit} spots used · Waitlist ${data.open?'open':'closed'}`
    find('[data-access=toggle]').textContent=data.open?'Close waitlist':'Open waitlist'
    find('.ea-content').hidden=false
    renderList()
  }
  async function run(fn){
    if(busy)return
    busy=true
    panel.setAttribute('aria-busy','true')
    notice.textContent=''
    try{await fn()}
    catch(e){
      notice.textContent=e.message
      notice.scrollIntoView({block:'nearest'})
    }finally{
      busy=false
      panel.removeAttribute('aria-busy')
    }
  }
  async function handle(action,el){
    if(action==='reload')return reload()
    if(action==='prev'||action==='next'){page+=action==='next'?1:-1;return renderList()}
    if(action==='hide'){
      if(confirm('Dismiss these codes? To get another code you will need to replace the current one.')){
        invitations=[]
        showCodes()
      }
      return
    }
    if(['code','link','copy'].includes(action)){
      const invite=invitations[el.closest('[data-code]')?.dataset.code]
      const text=action==='copy'?invitations.map(i=>i.email+' '+link(i)).join('\n'):action==='link'?link(invite):invite.code
      const result=codes.querySelector('[role=status]')
      try{await navigator.clipboard.writeText(text);result.textContent='Copied to clipboard.'}
      catch{result.textContent='Clipboard unavailable. Select the code above and copy it manually.'}
      return
    }
    if(action==='connectGmail'){
      const input=find('[type=password]')
      const password=input.value
      input.value=''
      await api('access',{action,password})
      await reload()
      find('details').open=false
      notice.textContent='Gmail connected.'
      return
    }
    if(action==='sendInvitation'){
      if(!data.connected){
        find('details').open=true
        find('[type=password]').focus()
        return
      }
      const id=el.closest('li').dataset.row
      const row=data.rows.find(r=>r.id===id)
      let code=invitations.find(i=>i.id===id)?.code
      if(row.needsCode&&!code){
        code=prompt('Paste the original code for '+row.email+' to send it. If lost, cancel and choose New code.')
        if(!code)return
      }
      el.disabled=true
      el.textContent='Sending…'
      try{
        const result=await api('access',{action,id,code})
        row.mail=result.status
        notice.textContent=result.status==='sent'?'Invitation sent to '+row.email:'Check Gmail Sent before issuing another code.'
      }finally{renderList()}
      return
    }
    let body
    if(action==='limit'||action==='toggle'){
      if(action==='limit'&&!limit.reportValidity())return
      const open=action==='toggle'?!data.open:data.open
      const next=action==='limit'?Number(limit.value):data.limit
      if(next===data.limit&&open===data.open)return
      if(!confirm(action==='limit'?`Set the participant limit to ${next}?`:open?'Open the waitlist for applications?':'Close the waitlist? Existing invitation codes will still work.'))return
      body={action:'settings',open,limit:next}
    }else{
      const ids=action==='batch'?checked():[el.closest('li').dataset.row]
      if(action==='batch')action='approve'
      const who=ids.length===1?data.rows.find(r=>r.id===ids[0]).email:ids.length+' participants'
      if(action==='approve'&&data.used+ids.length>data.limit)throw Error('Not enough spots. Select fewer people or raise the participant limit.')
      body={action,ids}
      if(action==='extend'){
        const days=prompt(`Extend the trial for ${who} by how many days (1–365)?`,'7')
        if(days===null)return
        if(!Number.isInteger(+days)||+days<1||+days>365)throw Error('Enter a whole number of days from 1 to 365.')
        body.days=+days
      }else if(!confirm({
        approve:`Create invitations for ${who}? Each 30-day trial starts when the code is used.`,
        reject:`Reject the application from ${who}?`,
        revoke:`Revoke the invitation for ${who}? The code will stop working and the application will return to pending.`,
        reissue:`Replace the code for ${who}? The previous code will stop working.`,
        cancel:`Cancel the trial for ${who}? Access ends immediately. This cannot be undone.`
      }[action]))return
    }
    const result=await api('access',body)
    if(result.invitations?.length||action==='revoke'){
      invitations=invitations.filter(i=>!body.ids.includes(i.id)).concat(result.invitations||[])
      showCodes()
    }
    try{await reload();notice.textContent='Early access updated.'}
    catch{find('.ea-content').hidden=true;throw Error('Saved. Refresh to reload the participant list.')}
  }
  panel.addEventListener('click',event=>{
    const el=event.target.closest('[data-access]')
    if(el)run(()=>handle(el.dataset.access,el))
  })
  all.onchange=()=>{for(const input of list.querySelectorAll('input'))input.checked=all.checked;selection()}
  list.onchange=selection
  search.oninput=filter.onchange=()=>{page=0;renderList()}
  for(const field of fields)field.onchange=filter.onchange
  await run(reload)
}
