import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto'

const env = process.env
const form = fields => ({method:'POST',body:new URLSearchParams(fields)})
const withParams = (endpoint,params) => endpoint+'?'+new URLSearchParams(params)
const json = payload => ({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)})
const auth = token => ({Authorization:'Bearer '+token.accessToken})
async function request(endpoint,options = {}) {
  try {
    return await fetch(endpoint,{...options,signal:AbortSignal.timeout(30000),redirect:'error'})
  } catch {
    throw Error('Social API connection failed. Check delivery before retrying.')
  }
}
async function parse(response) {
  if (!response.ok) throw Error('Social API HTTP '+response.status+'. Check app permissions and delivery before retrying.')
  const data = await response.json().catch(()=>null)
  if (!data || data.error || data.json?.errors?.length) throw Error('Social API rejected the request. Check the destination and posting rules.')
  return data
}
const api = async (...args) => parse(await request(...args))
function grant(response,scopes,previous = {}) {
  if (response.scope != null) {
    const granted = String(response.scope).split(/[\s,]+/)
    if (!scopes.every(scope=>granted.includes(scope))) throw Error('Missing permissions. Reconnect the account.')
  }
  const refreshToken = response.refresh_token || previous.refreshToken
  if (!refreshToken || !response.access_token || !(Number(response.expires_in)>0)) throw Error('Incomplete OAuth grant.')
  return {...previous,accessToken:response.access_token,refreshToken,expiresAt:Date.now()+Number(response.expires_in)*1000}
}
function standardProvider({name,clientId,secret,scopes,authorize,tokenUrl,profile,headers={},parameters={},publish}) {
  async function exchangeGrant(fields,previous) {
    const encoded = Buffer.from(clientId+':'+secret).toString('base64')
    const response = await api(tokenUrl,{...form(fields),headers:{...headers,Authorization:'Basic '+encoded}})
    return grant(response,scopes,previous)
  }
  return {
    name,capabilities:['post'],configured:Boolean(clientId && secret && (name !== 'Reddit' || headers['User-Agent'])),
    authUrl({state,redirectUri}) {
      if (!state || !redirectUri) throw Error('Missing OAuth state or redirect URI.')
      return withParams(authorize,{client_id:clientId,redirect_uri:redirectUri,state,response_type:'code',scope:scopes.join(','),...parameters})
    },
    async exchange({code,redirectUri}) {
      const token = await exchangeGrant({grant_type:'authorization_code',code,redirect_uri:redirectUri})
      const info = await api(profile,{headers:{...headers,...auth(token)}})
      const name = info.username || info.name
      if (!info.id || !name) throw Error('Missing social account ID or username.')
      token.id = String(info.id)
      return {id:token.id,name,token}
    },
    refresh(token) {
      return exchangeGrant({grant_type:'refresh_token',refresh_token:token.refreshToken},token)
    },
    publish
  }
}
const pinterest = standardProvider({
  name:'Pinterest',clientId:env.PINTEREST_APP_ID,secret:env.PINTEREST_APP_SECRET,
  scopes:['user_accounts:read','boards:read','pins:write'],
  authorize:'https://www.pinterest.com/oauth/',tokenUrl:'https://api.pinterest.com/v5/oauth/token',
  profile:'https://api.pinterest.com/v5/user_account',
  async publish(token,{text,title,mediaUrl,mime,boardId}) {
    if (!/^\d{1,32}$/.test(boardId)) throw Error('Choose a Pinterest board ID.')
    if (!['image/jpeg','image/png'].includes(mime) || !/^https:\/\//i.test(mediaUrl)) throw Error('Pinterest requires an externally accessible HTTPS JPEG or PNG.')
    if (title?.length > 100 || text?.length > 800) throw Error('Pinterest allows 100 title characters and 800 description characters.')
    const headers = auth(token)
    const board = await api('https://api.pinterest.com/v5/boards/'+boardId,{headers})
    if (board.id !== String(boardId)) throw Error('Pinterest board unavailable.')
    const options = json({board_id:board.id,title,description:text,media_source:{source_type:'image_url',url:mediaUrl}})
    const pin = await api('https://api.pinterest.com/v5/pins',{...options,headers:{...options.headers,...headers}})
    if (!/^\d+$/.test(pin.id)) throw Error('Check Pinterest before retrying. Pin ID missing.')
    return {id:pin.id,url:'https://www.pinterest.com/pin/'+pin.id+'/'}
  }
})
const userAgent = {'User-Agent':env.REDDIT_USER_AGENT}
const reddit = standardProvider({
  name:'Reddit',clientId:env.REDDIT_CLIENT_ID,secret:env.REDDIT_CLIENT_SECRET,
  headers:userAgent,scopes:['identity','submit'],parameters:{duration:'permanent'},
  authorize:'https://www.reddit.com/api/v1/authorize',tokenUrl:'https://www.reddit.com/api/v1/access_token',
  profile:'https://oauth.reddit.com/api/v1/me',
  async publish(token,{text,title,subreddit,mediaUrl,mediaPath}) {
    const sr = subreddit?.replace(/^\/?r\//i,'')
    if (!/^[a-z0-9_]{2,21}$/i.test(sr || '')) throw Error('Select a valid subreddit.')
    if (mediaUrl || mediaPath) throw Error('Reddit supports text posts only.')
    if (!title?.trim() || title.length>300 || !text?.trim()) throw Error('Set a Reddit title of up to 300 characters and a body.')
    const result = await api('https://oauth.reddit.com/api/submit',{
      ...form({api_type:'json',sr,title,kind:'self',text}),headers:{...userAgent,...auth(token)}
    })
    const id = result.json?.data?.id
    if (!id || !/^[a-z0-9]+$/i.test(id)) throw Error('Check Reddit before retrying. Post ID missing.')
    return {id,url:'https://www.reddit.com/comments/'+id+'/'}
  }
})

// AT Protocol public client restricted to Bluesky-hosted PLC accounts. No arbitrary issuer or PDS requests.
const origin = env.BASE_URL?.replace(/\/$/,'')
const issuer = 'https://bsky.social'
const bskyScopes = ['atproto','repo:app.bsky.feed.post?action=create']
export const blueskyClient = {
  client_id:origin+'/bluesky-client.json',
  client_name:'SocialAgent',client_uri:origin,
  redirect_uris:[origin+'/oauth/callback/bluesky'],
  scope:bskyScopes.join(' '),grant_types:['authorization_code','refresh_token'],
  application_type:'web',response_types:['code'],token_endpoint_auth_method:'none',
  dpop_bound_access_tokens:true
}

const pending = new Map()
const digest = value=>createHash('sha256').update(value).digest('base64url')
const encode = value=>Buffer.from(JSON.stringify(value)).toString('base64url')
async function signedRequest(session,endpoint,options,resource=false) {
  const {d,...jwk} = session.key
  const header = encode({typ:'dpop+jwt',alg:'ES256',jwk})
  const nonceKey = resource ? 'resourceNonce' : 'authNonce'
  for (let attempt=0;attempt<2;attempt++) {
    const claim = encode({jti:randomUUID(),iat:Math.floor(Date.now()/1000),htm:'POST',htu:endpoint,
      nonce:session[nonceKey],ath:resource ? digest(session.accessToken) : undefined})
    const input = header+'.'+claim
    const signature = sign('sha256',Buffer.from(input),{key:session.key,format:'jwk',dsaEncoding:'ieee-p1363'}).toString('base64url')
    const headers = {...options.headers,DPoP:input+'.'+signature}
    if (resource) headers.Authorization = 'DPoP '+session.accessToken
    const result = await request(endpoint,{...options,headers})
    const nonce = result.headers.get('DPoP-Nonce')
    if (nonce) session[nonceKey]=nonce
    if (attempt===0 && nonce && [400,401].includes(result.status)) {
      const reason = await result.json().catch(()=>null)
      if (reason?.error === 'use_dpop_nonce' || result.headers.get('WWW-Authenticate')?.includes('use_dpop_nonce')) continue
      throw Error('Bluesky authorization failed. Reconnect this account.')
    }
    return parse(result)
  }
}
async function bskyToken(session,fields) {
  const info = await signedRequest(session,issuer+'/oauth/token',form({client_id:blueskyClient.client_id,...fields}))
  if (!/^did:plc:[a-z2-7]{24}$/.test(info.sub) || (session.id && info.sub!==session.id) ||
      info.token_type?.toLowerCase()!=='dpop' || !info.scope || !info.refresh_token) throw Error('Bluesky grant rejected.')
  return grant(info,bskyScopes,{...session,id:info.sub})
}
async function verifyPds(token) {
  const doc = await api('https://plc.directory/'+token.id)
  const pds = doc.service?.find(s=>s.id==='#atproto_pds' && s.type==='AtprotoPersonalDataServer')?.serviceEndpoint
  if (doc.id !== token.id || !/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.host\.bsky\.network$/.test(pds))
    throw Error('Only Bluesky-hosted accounts are supported.')
  const meta = await api(pds+'/.well-known/oauth-protected-resource')
  if (meta.resource!==pds || !meta.authorization_servers?.includes(issuer)) throw Error('Bluesky account authority mismatch.')
  return pds
}
const bluesky = {
  name:'Bluesky',configured:env.BLUESKY_ENABLED==='1' && /^https:\/\//.test(origin),capabilities:['post'],
  async authUrl({state,redirectUri,verifier}) {
    if (!state || redirectUri!==blueskyClient.redirect_uris[0] || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) throw Error('Invalid Bluesky OAuth parameters.')
    for (const [challenge,flow] of pending) if (flow.until<Date.now()) pending.delete(challenge)
    if (pending.size>=256) throw Error('Too many pending Bluesky connections.')
    const key = generateKeyPairSync('ec',{namedCurve:'prime256v1'}).privateKey.export({format:'jwk'})
    const session = {key}
    const code_challenge = digest(verifier)
    const {client_id,scope} = blueskyClient
    const {request_uri} = await signedRequest(session,issuer+'/oauth/par',form({
      client_id,scope,state,redirect_uri:redirectUri,response_type:'code',code_challenge,code_challenge_method:'S256'
    }))
    if (!request_uri) throw Error('Bluesky rejected the authorization request.')
    pending.set(code_challenge,{until:Date.now()+600000,session})
    return withParams(issuer+'/oauth/authorize',{client_id,request_uri})
  },
  async exchange({iss,code,redirectUri,verifier}) {
    const challenge = digest(verifier)
    const flow = pending.get(challenge)
    pending.delete(challenge)
    if (iss!==issuer || !flow || flow.until<Date.now() || redirectUri!==blueskyClient.redirect_uris[0]) throw Error('Invalid or expired Bluesky authorization.')
    const token = await bskyToken(flow.session,{grant_type:'authorization_code',code,redirect_uri:redirectUri,code_verifier:verifier})
    // The issuer and DID must agree before credentials leave the OAuth boundary.
    await verifyPds(token)
    const profile = await api('https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor='+encodeURIComponent(token.id))
    if (profile.did!==token.id) throw Error('Bluesky identity mismatch.')
    return {id:token.id,name:profile.handle,token}
  },
  refresh(token) {
    return bskyToken(token,{grant_type:'refresh_token',refresh_token:token.refreshToken})
  },
  async publish(token,{text,mediaPath,mediaUrl}) {
    if (mediaPath || mediaUrl) throw Error('Bluesky supports text only.')
    if (!text?.trim() || Buffer.byteLength(text)>3000 || [...new Intl.Segmenter().segment(text)].length>300) throw Error('Use 1–300 characters for Bluesky.')
    const pds = await verifyPds(token)
    const collection = 'app.bsky.feed.post'
    const {uri} = await signedRequest(token,pds+'/xrpc/com.atproto.repo.createRecord',json({
      repo:token.id,collection,record:{$type:collection,text,createdAt:new Date().toISOString()}
    }),true)
    if (!uri?.startsWith('at://'+token.id+'/'+collection+'/') || !/^[a-z0-9]+$/.test(uri.split('/').at(-1))) throw Error('Check Bluesky before retrying. Post ID missing.')
    const id = uri.split('/').at(-1)
    return {id,url:'https://bsky.app/profile/'+token.id+'/post/'+id}
  }
}
export const more = {reddit,pinterest,bluesky}
