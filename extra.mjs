import { createHash, createHmac } from 'node:crypto'

const env = process.env
const graphVersion = env.FACEBOOK_GRAPH_VERSION || 'v27.0'
const graph = 'https://graph.facebook.com/' + graphVersion
const liVersion = env.LINKEDIN_VERSION || '202609'
const xAPI = 'https://api.x.com/2'
const login = (base, params) => base + '?' + new URLSearchParams(params)
const auth = token => ({ Authorization: 'Bearer ' + token.access_token })
const post = body => ({ method: 'POST', body, redirect: 'error' })
const json = body => ({ ...post(JSON.stringify(body)), headers: { 'Content-Type': 'application/json' } })

// Provider bodies can contain credentials, personal data or request diagnostics.
async function request(url, options = {}, token) {
  let r
  try {
    r = await fetch(url, {
      redirect: 'error', signal: AbortSignal.timeout(30000), ...options,
      headers: { ...options.headers, ...(token && auth(token)) }
    })
  } catch {
    throw Error('Network failure. Check the remote account before retrying.')
  }
  if (!r.ok) throw Error('Provider returned HTTP ' + r.status + '. Check access and remote status.')
  return r
}

async function read(url, options, token) {
  const r = await request(url, options, token)
  const data = await r.json().catch(() => null)
  if (!data || data.error) throw Error('Provider response incomplete. Check the remote account before retrying.')
  return data
}

function validate({ text, mediaPath, mediaUrl, mime }) {
  if (mediaPath || mediaUrl || mime) throw Error('This channel supports text posts only.')
  if (!text?.trim()) throw Error('Post text required.')
}

function checked(id) {
  if (typeof id !== 'string' || !id || /[\s/?#]/.test(id)) throw Error('Provider did not return an ID. Check before retrying.')
  return id
}

function credentials(data, previous = {}) {
  if (!data.access_token || !(data.expires_in > 0)) throw Error('Reconnect this channel.')
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token || previous.refresh_token,
    expiresAt: Date.now() + Number(data.expires_in) * 1000
  }
}

async function xToken(fields, previous) {
  const secret = Buffer.from(env.X_CLIENT_ID + ':' + env.X_CLIENT_SECRET).toString('base64')
  return credentials(await read(xAPI + '/oauth2/token', {
    ...post(new URLSearchParams(fields)), headers: { Authorization: 'Basic ' + secret }
  }), previous)
}

function linkedInToken(fields, previous) {
  const form = new URLSearchParams({
    client_id: env.LINKEDIN_CLIENT_ID, client_secret: env.LINKEDIN_CLIENT_SECRET, ...fields
  })
  return read('https://www.linkedin.com/oauth/v2/accessToken', post(form)).then(data => credentials(data, previous))
}

function refreshWith(token, fn) {
  if (!token.refresh_token) throw Error('Authorization expired. Reconnect this channel.')
  return fn({ grant_type: 'refresh_token', refresh_token: token.refresh_token }, token)
}

function fbProof(token) {
  return createHmac('sha256', env.FACEBOOK_APP_SECRET).update(token.access_token).digest('hex')
}

const x = {
  name: 'X', configured: !!(env.X_CLIENT_ID && env.X_CLIENT_SECRET), capabilities: ['post'],
  authUrl({ state, redirectUri, verifier }) {
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier || '')) throw Error('Missing PKCE verifier.')
    return login('https://x.com/i/oauth2/authorize', {
      response_type: 'code', client_id: env.X_CLIENT_ID, redirect_uri: redirectUri, state,
      scope: 'tweet.read tweet.write users.read offline.access', code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url')
    })
  },
  async exchange({ code, redirectUri, verifier }) {
    const token = await xToken({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: verifier })
    const { data } = await read(xAPI + '/users/me', {}, token)
    return { id: checked(data?.id), name: '@' + data.username, token }
  },
  refresh: token => refreshWith(token, xToken),
  async publish(token, payload) {
    validate(payload)
    const { data } = await read(xAPI + '/tweets', json({ text: payload.text }), token)
    const id = checked(data?.id)
    return { id, url: 'https://x.com/i/status/' + encodeURIComponent(id) }
  }
}

const linkedin = {
  name: 'LinkedIn', configured: !!(env.LINKEDIN_CLIENT_ID && env.LINKEDIN_CLIENT_SECRET), capabilities: ['post'],
  authUrl({ state, redirectUri }) {
    return login('https://www.linkedin.com/oauth/v2/authorization', {
      response_type: 'code', client_id: env.LINKEDIN_CLIENT_ID, redirect_uri: redirectUri, state,
      scope: 'openid profile w_member_social'
    })
  },
  async exchange({ code, redirectUri }) {
    const token = await linkedInToken({ grant_type: 'authorization_code', code, redirect_uri: redirectUri })
    const { sub, name } = await read('https://api.linkedin.com/v2/userinfo', {}, token)
    return { id: checked(sub), name: name || sub, token: { ...token, sub } }
  },
  async refresh(token) {
    return { ...await refreshWith(token, linkedInToken), sub: token.sub }
  },
  async publish(token, payload) {
    validate(payload)
    const options = json({
      author: 'urn:li:person:' + checked(token.sub),
      commentary: payload.text.replace(/[\\|{}@[\]()<>#*_~]/g, '\\$&'),
      visibility: 'PUBLIC', distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
      lifecycleState: 'PUBLISHED', isReshareDisabledByAuthor: false
    })
    options.headers['LinkedIn-Version'] = liVersion
    options.headers['X-Restli-Protocol-Version'] = '2.0.0'
    const r = await request('https://api.linkedin.com/rest/posts', options, token)
    const id = checked(r.headers.get('x-restli-id'))
    return { id, url: 'https://www.linkedin.com/feed/update/' + id + '/' }
  }
}

const facebook = {
  name: 'Facebook Pages', configured: !!(env.FACEBOOK_APP_ID && env.FACEBOOK_APP_SECRET), capabilities: ['post'],
  authUrl({ state, redirectUri }) {
    return login('https://www.facebook.com/' + graphVersion + '/dialog/oauth', {
      response_type: 'code', client_id: env.FACEBOOK_APP_ID, redirect_uri: redirectUri, state,
      scope: 'pages_show_list,pages_read_engagement,pages_manage_posts'
    })
  },
  async exchange({ code, redirectUri }) {
    const exchangeToken = fields => read(graph + '/oauth/access_token', post(new URLSearchParams({
      client_id: env.FACEBOOK_APP_ID, client_secret: env.FACEBOOK_APP_SECRET, ...fields
    })))
    const initial = await exchangeToken({ code, redirect_uri: redirectUri })
    if (!initial.access_token) throw Error('Facebook authorization failed.')
    const user = await exchangeToken({ grant_type: 'fb_exchange_token', fb_exchange_token: initial.access_token })
    if (!user.access_token) throw Error('Facebook authorization failed.')
    const pages = await read(login(graph + '/me/accounts', {
      fields: 'id,name,access_token', limit: '2', appsecret_proof: fbProof(user)
    }), {}, user)
    if (pages.data?.length !== 1 || pages.paging?.next || !pages.data[0].access_token) {
      throw Error('Grant access to exactly one Facebook Page and reconnect.')
    }
    const { id, name, access_token } = pages.data[0]
    return {
      id: checked(id), name,
      token: { page: id, access_token, expiresAt: Date.now() + 1000 * (Number(user.expires_in) || 3600) }
    }
  },
  async refresh() { throw Error('Reconnect this Facebook Page to renew access.') },
  async publish(token, payload) {
    validate(payload)
    const params = new URLSearchParams({ message: payload.text, appsecret_proof: fbProof(token) })
    const data = await read(graph + '/' + encodeURIComponent(checked(token.page)) + '/feed', post(params), token)
    const id = checked(data.id)
    return { id, url: 'https://www.facebook.com/' + encodeURIComponent(id) }
  }
}

export const extra = { x, linkedin, facebook }
