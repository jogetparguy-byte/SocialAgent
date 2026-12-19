export const ports = [41991, 41992, 41993, 41994]
const panel = document.createElement('dialog')
panel.id = 'agent-chat'
panel.setAttribute('aria-label', 'Agent chat')
panel.innerHTML = `
  <div class="chat-top">
    <img src="/assets/codex-color.svg" alt="">
    <select aria-label="Codex agent"></select>
    <button type="button" aria-label="Close chat">×</button>
  </div>
  <div class="chat-status" role="status">Agent Offline</div>
  <div class="chat-feed" role="log" aria-label="Messages"></div>
  <a href="#mcp">Connect Codex CLI</a>
  <form>
    <textarea maxlength="8000" rows="3" required placeholder="Message Codex" aria-label="Message Codex"></textarea>
    <div class="chat-files"></div>
    <div class="chat-actions">
      <label>Attach files<input type="file" multiple></label>
      <button type="submit" class="primary">Send</button>
    </div>
  </form>`
document.body.append(panel)
const find = selector => panel.querySelector(selector)
const select = find('select')
const feed = find('.chat-feed')
const status = find('.chat-status')
const message = find('textarea')
const files = find('input')
const form = find('form')
const submit = find('[type=submit]')
const conversations = new Map()
let project, agent, connection, polling, pending, generation = 0

function controls() {
  status.textContent = !connection ? 'Agent Offline' : pending ? 'Codex is working…' : 'Online'
  status.classList.toggle('online', Boolean(connection))
  find('a').hidden = Boolean(connection)
  message.disabled = files.disabled = !connection || Boolean(pending)
  select.disabled = Boolean(pending) || !agent
  submit.disabled = message.disabled || !message.value.trim()
}

function add(text, role) {
  const entry = document.createElement('p')
  entry.className = role
  entry.textContent = text
  feed.append(entry)
  feed.scrollTop = feed.scrollHeight
}

function reset() {
  generation++
  pending?.abort()
  pending = null
  connection = null
  form.reset()
  find('.chat-files').replaceChildren()
  feed.replaceChildren()
  for (const entry of conversations.get(agent) || []) add(entry.text, entry.role)
  controls()
}

async function probe(port) {
  const url = 'http://127.0.0.1:' + port
  const response = await fetch(url + '/status', {signal:AbortSignal.timeout(1800), cache:'no-store', redirect:'error'})
  const data = await response.json()
  if (data.keyId !== agent || !data.session) throw Error()
  return {url, session:data.session}
}

async function check() {
  if (!agent || !panel.open) return
  const current = generation
  let result
  try {
    result = await Promise.any(ports.map(probe))
  } catch {}
  if (current !== generation) return
  if (connection && result?.session !== connection.session) {
    pending?.abort()
    if (pending) add('Connection lost. Check drafts before retrying.', 'notice')
  }
  connection = result
  controls()
}

export function syncChat(state) {
  const keys = state?.keys || []
  const changed = project !== state?.projectId
  if (changed) {
    panel.close()
    conversations.clear()
    project = state?.projectId
  }
  for (const id of conversations.keys()) {
    if (!keys.some(key => key.id === id)) conversations.delete(id)
  }
  select.replaceChildren(...keys.map(key => new Option('Codex CLI · ' + key.name, key.id)))
  if (!keys.length) select.add(new Option('Codex CLI', ''))
  if (keys.some(key => key.id === agent)) select.value = agent
  if (changed || agent !== select.value) {
    agent = select.value
    reset()
    check()
  }
}

export function openChat(keyId) {
  if (keyId && keyId !== agent) {
    select.value = keyId
    agent = select.value
    reset()
  }
  panel.showModal()
  controls()
  check()
  clearInterval(polling)
  polling = setInterval(check, 3500)
}
panel.onclose = () => {
  clearInterval(polling)
  if (!pending) connection = null
  controls()
}
find('button').onclick = find('a').onclick = () => panel.close()
select.onchange = () => {
  agent = select.value
  reset()
  check()
}
message.oninput = controls
message.onkeydown = event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    if (!submit.disabled) form.requestSubmit()
  }
}
files.onchange = () => {
  const list = [...files.files]
  if (list.length > 4 || list.reduce((n,f) => n + f.size, 0) > 25 * 1024 ** 2) {
    files.value = ''
    find('.chat-files').textContent = 'Choose up to 4 files, 25 MB total.'
    return
  }
  find('.chat-files').textContent = list.map(file => file.name).join(' · ')
}
form.onsubmit = async event => {
  event.preventDefault()
  if (!connection || pending || !message.value.trim()) return
  const controller = new AbortController()
  pending = controller
  const target = connection
  const data = new FormData()
  data.set('message', message.value.trim())
  for (const file of files.files) data.append('file', file)
  const text = [message.value.trim(), find('.chat-files').textContent].filter(Boolean).join('\n')
  controls()
  add(text, 'sent')
  try {
    const response = await fetch(target.url + '/chat', {
      method:'POST', headers:{'X-SocialAgent':target.session}, body:data,
      redirect:'error', signal:controller.signal
    })
    const result = await response.json()
    if (controller.signal.aborted) return
    if (!response.ok || !result.answer) {
      add(result.error || 'Unable to send. Check your connection.', 'notice')
      return
    }
    const history = conversations.get(agent) || []
    history.push({text, role:'sent'}, {text:result.answer, role:'received'})
    conversations.set(agent, history)
    add(result.answer, 'received')
    form.reset()
    find('.chat-files').replaceChildren()
  } catch {
    if (!controller.signal.aborted) {
      connection = null
      add('Connection lost. Check drafts before retrying.', 'notice')
    }
  } finally {
    if (pending === controller) {
      pending = null
      controls()
      if (panel.open) message.focus()
    }
  }
}
