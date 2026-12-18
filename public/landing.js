import {questions} from './questions.js'

const find=q=>document.querySelector(q)
const form=find('form'),message=find('#message'),submit=find('form button')
for(const [key,[,prompt,options]] of Object.entries(questions)){
  const label=document.createElement('label'),select=document.createElement('select')
  label.textContent=prompt
  select.name=key
  select.required=true
  select.add(new Option('Choose one',''))
  for(const option of options)select.add(new Option(option))
  label.append(select)
  find('#fields').append(label)
}

const approve=find('#approve')
let scheduled=false
approve.onclick=()=>{
  scheduled=!scheduled
  find('#stage').textContent=scheduled?'✓ Scheduled for Friday · Demo only':'Awaiting your review'
  approve.textContent=scheduled?'Reset preview':'Approve & schedule'
}

const closed='Applications are closed. If you already have an invitation, choose Sign in to redeem it.'
async function init(){
  try{
    const res=await fetch('/api/enrollment')
    if(!res.ok)throw Error()
    const data=await res.json()
    if(!data.enabled||!data.open){message.textContent=closed;return}
    form.hidden=false
    message.hidden=true
  }catch{message.textContent='Couldn’t check availability. Refresh to try again.'}
}
form.onsubmit=async event=>{
  event.preventDefault()
  if(submit.disabled)return
  const error=find('[role=alert]')
  error.textContent=''
  submit.disabled=true
  try{
    const body=Object.fromEntries(new FormData(form))
    body.feedback=form.elements.feedback.checked
    const res=await fetch('/api/waitlist',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
    const data=await res.json()
    if(!res.ok&&res.status!==409){
      error.textContent=res.status===429?'Too many attempts. Try again later.':data.error||'Please try again.'
      return
    }
    message.textContent=res.ok?'Application received. If selected, you’ll receive an invitation by email. Your 30 days start when you create your account.':closed
    form.reset()
    form.hidden=true
    message.hidden=false
    message.focus()
    message.scrollIntoView({block:'center'})
  }catch{error.textContent='Couldn’t confirm submission. Please try again.'}
  finally{submit.disabled=false}
}
init().finally(()=>window.dispatchEvent(new Event('socialagent:ready')))
