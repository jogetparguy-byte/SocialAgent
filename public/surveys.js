const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const money=value=>value==null?'—':'$'+value.toFixed(2)
let nextCheck

function field(q){
  const key=esc(q.key)
  let control
  if(q.type==='select'){
    control=`<select required name="${key}"><option value="">Choose one</option>${q.options.map(v=>`<option>${esc(v)}</option>`).join('')}</select>`
  }else if(q.type==='price'){
    control=`<input type="number" name="${key}" min="0" max="999999.99" step="0.01" inputmode="decimal" placeholder="USD">`
  }else control=`<textarea rows="2" name="${key}" maxlength="240" placeholder="Optional"></textarea>`
  return `<label>${esc(q.label)}${control}</label>`
}

export function mountSurvey(target,state,api,refresh){
  clearTimeout(nextCheck)
  target.replaceChildren()
  const survey=state.survey
  if(!survey)return
  if(!survey.due){
    if(survey.nextAt){
      const check=()=>{
        if(!target.isConnected)return
        if(document.hidden||document.querySelector('dialog[open],form:focus-within')||document.body.classList.contains('busy')){
          nextCheck=setTimeout(check,15000)
        }else refresh().catch(()=>{nextCheck=setTimeout(check,60000)})
      }
      nextCheck=setTimeout(check,Math.max(2000,Date.parse(survey.nextAt)-Date.now()+1000))
    }
    return
  }
  const {due,completed,title,questions}=survey
  target.innerHTML=`<details class="trial-survey" open>
    <summary>Day ${due} · ${esc(title)} <span>Check-in ${completed.length+1} of 4</span></summary>
    <form>
      <p>Complete this check-in to approve new posts. Only the founder can review these answers. Leave out private details.
      ${due===27?'Use monthly prices in USD. Enter at least one estimate. Zero is valid. No payment is taken.':''}</p>
      ${questions.map(field).join('')}
      <p role="alert" hidden></p><button class="primary" type="submit">Submit check-in</button>
    </form></details>`
  const form=target.querySelector('form')
  form.onsubmit=async e=>{
    e.preventDefault()
    e.stopPropagation()
    const button=form.querySelector('button')
    if(button.disabled)return
    const error=form.querySelector('[role="alert"]')
    error.hidden=true
    button.disabled=true
    try{
      await api('survey',{day:due,answers:Object.fromEntries(new FormData(form))})
    }catch(err){
      error.textContent=err.message
      error.hidden=false
      button.disabled=false
      return
    }
    if(!target.isConnected)return
    target.innerHTML='<p role="status">Check-in saved. Thank you!</p>'
    try{await refresh()}
    catch{target.textContent='Check-in saved. Refresh to update your progress.'}
  }
}

function breakdown({day,questions,responses,medians}){
  const price=(key,label)=>`<div>${label}<strong>${money(medians[key].value)}</strong><small>${medians[key].count} responses</small></div>`
  const selected=questions.filter(q=>q.type==='select'||q.type==='price'&&!['expected','budget'].includes(q.key))
  return `<div class="checkin-prices">${price('expected','Median expected · USD/mo')}${price('budget','Median willing to pay · USD/mo')}</div>
  ${responses.length?`<details class="checkin-results"><summary>Day ${day} breakdown</summary>${selected.map(q=>{
    if(q.type==='price')return `<p>${esc(q.label)} <b>${money(medians[q.key].value)} (${medians[q.key].count})</b></p>`
    return `<p>${esc(q.label)}</p>${q.options.map(o=>{
      const count=responses.filter(r=>r.answers[q.key]===o).length
      return `<div><span>${esc(o)}</span><progress value="${count}" max="${responses.length}"></progress><b>${count}</b></div>`
    }).join('')}`
  }).join('')}</details>`:''}`
}

export function mountReport(target,api){
  target.innerHTML='<section class="panel checkin-report"><h2>Trial check-ins</h2><div class="stack"><p role="status">Loading responses…</p></div></section>'
  const root=target.querySelector('.stack')
  async function show(day){
    root.setAttribute('aria-busy','true')
    root.querySelectorAll('button').forEach(b=>b.disabled=true)
    let report
    try{
      report=await api(day?'surveys?day='+day:'surveys')
    }catch{
      root.innerHTML='<p role="alert">Could not load check-ins.</p><button class="review" type="button">Try again</button>'
      root.querySelector('button').onclick=()=>show(day)
      return
    }finally{root.removeAttribute('aria-busy')}
    const {stages,responses,questions}=report
    root.innerHTML=`<div class="checkin-days">${stages.map(s=>`<button type="button" aria-pressed="${s.day===report.day}" data-day="${s.day}">Day ${s.day} · ${s.count}</button>`).join('')}</div>
      ${breakdown(report)}
      <h3>${esc(stages.find(s=>s.day===report.day).title)}</h3>
      <div class="checkin-answers"></div>`
    root.querySelectorAll('[data-day]').forEach(b=>b.onclick=()=>show(Number(b.dataset.day)))
    const list=root.querySelector('.checkin-answers')
    if(!responses.length){
      list.innerHTML='<p>No responses for this check-in yet.</p>'
      return
    }
    function more(start){
      list.querySelector('button')?.remove()
      const html=responses.slice(start,start+10).map((r,i)=>`<details>
        <summary>Response ${start+i+1} · ${esc(new Date(r.createdAt).toLocaleString())}</summary>
        <dl>${questions.map(q=>{
          const answer=r.answers[q.key]
          return `<dt>${esc(q.label)}</dt><dd>${q.type==='price'?money(answer):esc(answer??'—')}</dd>`
        }).join('')}</dl></details>`).join('')
      list.insertAdjacentHTML('beforeend',html)
      if(start+10<responses.length){
        list.insertAdjacentHTML('beforeend','<button type="button" class="review">Show more</button>')
        list.querySelector('button').onclick=()=>more(start+10)
      }
    }
    more(0)
  }
  return show()
}
