// Release the page even if the application module fails to load.
const splash=document.getElementById('sa-loading')
const fallback=setTimeout(()=>{
  finishLoading()
  const placeholder=document.querySelector('#app > .loading, #message:not([hidden])')
  if(placeholder)placeholder.textContent='Still waiting for SocialAgent. Refresh to try again.'
},15000)

function finishLoading(){
  clearTimeout(fallback)
  splash.classList.add('ready')
  splash.setAttribute('aria-hidden','true')
  setTimeout(()=>splash.remove(),250)
}
window.addEventListener('socialagent:ready',finishLoading,{once:true})
