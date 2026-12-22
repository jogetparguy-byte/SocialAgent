import {creatorSettings,directInfo} from './tiktok-direct.mjs'
// Server-only provider boundary. Return stable external IDs and never forward upstream error bodies.
import { createHash } from 'node:crypto'
import { openAsBlob } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

const url = (base, params) => base + '?' + new URLSearchParams(params)
const bearer = token => ({ Authorization: 'Bearer ' + token.accessToken })
const form = fields => ({ method:'POST', body:new URLSearchParams(fields) })
const json = fields => ({ method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(fields) })
const safeId = value => {
  if (!value || !/^[\w.-]{1,256}$/.test(value)) throw Error('Missing or invalid provider ID')
  return String(value)
}
function grant(credentials, old = {}, scopes = []) {
  const permissions = credentials.scope ?? credentials.permissions
  if (permissions != null) {
    const granted = new Set(String(permissions).split(/[,\s]+/))
    if (scopes.some(scope => !granted.has(scope))) throw Error('Missing permissions. Reconnect and grant all requested permissions.')
  }
  if (!credentials.access_token || !(Number(credentials.expires_in) > 0)) throw Error('Missing access token or expiry. Reconnect the channel.')
  return {
    ...old, accessToken: credentials.access_token,
    refreshToken: credentials.refresh_token || old.refreshToken,
    expiresAt: Date.now() + Number(credentials.expires_in)*1000
  }
}
function channel(id, name, token) {
  token.id = safeId(id)
  return {id:token.id, name:name || token.id, token}
}
async function request(endpoint, options = {}, token) {
  let response
  try {
    response = await fetch(endpoint, {
      ...options, headers:{...options.headers, ...(token && bearer(token))},
      signal:AbortSignal.timeout(options.method === 'PUT' ? 180000 : 30000), redirect:'error'
    })
  } catch {
    throw Error('Provider connection interrupted. Verify delivery before retrying.')
  }
  const host = new URL(endpoint).hostname
  if (!response.ok) {
    const hint = ({401:'Reconnect the channel.',403:'Check account permissions and quota.',429:'Rate limited. Try again later.'})[response.status] || 'Check settings and delivery before retrying.'
    throw Error(host + ' HTTP ' + response.status + '. ' + hint)
  }
  return response
}
async function api(...args) {
  const response = await request(...args)
  const data = await response.json().catch(() => null)
  if (!data || (data.error && data.error.code !== 'ok')) throw Error('Provider rejected the request or returned an unexpected response.')
  return data
}
function authUrl(endpoint, options, params) {
  const {state,redirectUri} = options
  if (!state || !redirectUri) throw Error('Missing OAuth state or redirect URI')
  return url(endpoint,{state,redirect_uri:redirectUri,response_type:'code',...params})
}
async function video({mediaPath,mime}) {
  if (!mediaPath || mime !== 'video/mp4') throw Error('Attach an MP4 video.')
  const file = mediaPath instanceof Blob ? mediaPath : await openAsBlob(mediaPath, {type:mime})
  if (!file.size) throw Error('Empty video file.')
  return file
}
function uploadHost(location,domain) {
  const endpoint = new URL(location)
  if (endpoint.protocol !== 'https:' || !endpoint.hostname.endsWith('.'+domain) || endpoint.port || endpoint.username || endpoint.password) throw Error('Unexpected upload host.')
  return endpoint
}
const full = ['post','comments','reply','analytics']
const google = { client_id:process.env.GOOGLE_CLIENT_ID, client_secret:process.env.GOOGLE_CLIENT_SECRET }
const youtubeApi = 'https://www.googleapis.com/youtube/v3/'
const googleToken = 'https://oauth2.googleapis.com/token'
const youtubeScopes = ['https://www.googleapis.com/auth/youtube.force-ssl']
async function ownedVideo(token,postId) {
  const response = await api(url(youtubeApi+'videos',{id:safeId(postId),part:'snippet,statistics'}),{},token)
  const video = response.items?.[0]
  if (video?.snippet?.channelId !== safeId(token.id)) throw Error('This video does not belong to the selected channel.')
  return video
}
const youtube = {
  name:'YouTube', configured:Boolean(google.client_id && google.client_secret), capabilities:full,
  authUrl(options) {
    const code_challenge = createHash('sha256').update(options.verifier).digest('base64url')
    return authUrl('https://accounts.google.com/o/oauth2/v2/auth', options, {
      client_id:google.client_id, access_type:'offline', prompt:'consent',
      scope:youtubeScopes.join(' '), code_challenge, code_challenge_method:'S256'
    })
  },
  async exchange({code,redirectUri,verifier}) {
    const data = await api(googleToken,form({...google,code,redirect_uri:redirectUri,code_verifier:verifier,grant_type:'authorization_code'}))
    const token = grant(data, {}, youtubeScopes)
    if (!token.refreshToken) throw Error('Offline access missing. Reconnect YouTube.')
    const profile = (await api(youtubeApi+'channels?part=snippet&mine=true',{},token)).items?.[0]
    if (!profile) throw Error('No YouTube channel found.')
    return channel(profile.id,profile.snippet.title,token)
  },
  async refresh(token) {
    return grant(await api(googleToken,form({...google,refresh_token:token.refreshToken,grant_type:'refresh_token'})),token,youtubeScopes)
  },
  async publish(token, post) {
    const {title,text,privacy='private'} = post
    if (!['public','private','unlisted'].includes(privacy)) throw Error('Choose YouTube visibility.')
    if (!title?.trim() || title.length > 100 || /[<>]/.test(title+text) || Buffer.byteLength(text || '') > 5000) throw Error('Check YouTube title (1–100 characters), description (5,000 bytes) and remove angle brackets.')
    const file = await video(post)
    const options = json({snippet:{title,description:text || '',categoryId:'28'},status:{privacyStatus:privacy}})
    options.headers['X-Upload-Content-Length'] = String(file.size)
    options.headers['X-Upload-Content-Type'] = file.type
    const session = await request('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',options,token)
    const location = uploadHost(session.headers.get('location'),'googleapis.com')
    const data = await api(location,{method:'PUT',body:file},token)
    const id = safeId(data.id)
    return {id,url:'https://youtu.be/'+id}
  },
  async comments(token,postId) {
    await ownedVideo(token,postId)
    const threads = await api(url(youtubeApi+'commentThreads',{videoId:safeId(postId),part:'snippet',textFormat:'plainText',maxResults:100,order:'time'}),{},token)
    return threads.items.map(({snippet:{topLevelComment:c}})=>({id:c.id,text:c.snippet.textDisplay,author:c.snippet.authorDisplayName}))
  },
  async reply(token,commentId,text) {
    const original = await api(url(youtubeApi+'comments',{part:'snippet',id:safeId(commentId)}),{},token)
    await ownedVideo(token,original.items?.[0]?.snippet?.videoId)
    const result = await api(youtubeApi+'comments?part=snippet', json({snippet:{parentId:safeId(commentId),textOriginal:text}}), token)
    return {id:safeId(result.id)}
  },
  async analytics(token,postId) {
    const stats = (await ownedVideo(token,postId)).statistics
    if (!stats) throw Error('No statistics available for this video.')
    return {views:Number(stats.viewCount || 0),likes:Number(stats.likeCount || 0),comments:Number(stats.commentCount || 0)}
  }
}

const tt = {client_key:process.env.TIKTOK_CLIENT_KEY?.trim(), client_secret:process.env.TIKTOK_CLIENT_SECRET?.trim()}
const ttApi = 'https://open.tiktokapis.com/v2/'
const ttScopes = ['user.info.basic','video.upload']
async function ttToken(fields,old) {
  const options=form({...tt,...fields})
  options.headers={'Content-Type':'application/x-www-form-urlencoded'}
  const response=await fetch(ttApi+'oauth/token/',{...options,signal:AbortSignal.timeout(30000),redirect:'error'})
    .catch(()=>{throw Object.assign(Error('TikTok connection interrupted'),{ttReason:'network'})})
  const data=await response.json().catch(()=>null)
  if(!response.ok||!data||(data.error&&data.error.code!=='ok')){
    const code=data?.error?.code||data?.error
    const known=['invalid_client','invalid_grant','invalid_request','unauthorized_client','invalid_scope','access_denied','server_error']
    const ttReason=known.includes(code)?code:'token'
    console.warn('TikTok OAuth response',response.status,ttReason,data?'json':'non-json')
    throw Object.assign(Error('TikTok authorization rejected'),{ttReason})
  }
  const token = grant(data,old,ttScopes)
  token.direct=String(data.scope??'').split(/[,\s]+/).includes('video.publish')
  if (!token.refreshToken || (old && data.open_id && data.open_id !== old.id)) throw Error('Invalid TikTok grant. Reconnect this channel.')
  return token
}
function tikTokPublishId(id) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_.~-]{1,64}$/.test(id)) throw Error('Invalid TikTok upload ID')
  return id
}
const tiktok = {
  name:'TikTok', configured:Boolean(tt.client_key && tt.client_secret), capabilities:['post'],
  authUrl(options) {
    return authUrl('https://www.tiktok.com/v2/auth/authorize/',options,{client_key:tt.client_key,scope:(options.direct?[...ttScopes,'video.publish']:ttScopes).join(',')})
  },
  async exchange({code,redirectUri}) {
    let stage='token'
    try {
      const token = await ttToken({code,redirect_uri:redirectUri,grant_type:'authorization_code'})
      stage='profile'
      const {data:{user}} = await api(ttApi+'user/info/?fields=open_id,display_name',{},token)
      return channel(user.open_id,user.display_name,token)
    } catch(error) {
      if(error.message.startsWith('Missing permissions'))stage='permissions'
      if(error.message.startsWith('Missing access token'))stage='expiry'
      if(error.message.startsWith('Invalid TikTok grant'))stage='refresh'
      error.ttStage=stage
      throw error
    }
  },
  refresh(token) {
    return ttToken({refresh_token:token.refreshToken,grant_type:'refresh_token'},token)
  },
  async creator(token){
    if(!token.direct)throw Error('Connect Direct Post first.')
    const result=await api(ttApi+'post/publish/creator_info/query/',json({}),token)
    return creatorSettings(result.data)
  },
  async status(token,id) {
    const response = await api(ttApi+'post/publish/status/fetch/',json({publish_id:tikTokPublishId(id)}),token)
    switch (response.data.status) {
      case 'SEND_TO_USER_INBOX': return 'inbox'
      case 'PUBLISH_COMPLETE': return 'published'
      case 'FAILED': return 'failed'
      case 'PROCESSING_DOWNLOAD':
      case 'PROCESSING_UPLOAD': return 'transferring'
      default: throw Error('Unexpected TikTok status')
    }
  },
  async publish(token,post) {
    if(post.direct||post.tiktokUrl){
      if(!post.tiktokUrl)throw Error('A verified video URL is required.')
      const body={source_info:{source:'PULL_FROM_URL',video_url:post.tiktokUrl}}
      if(post.direct)body.post_info=directInfo(post.direct,await tiktok.creator(token),post.text)
      const endpoint=post.direct?'video/init/':'inbox/video/init/'
      const init=await api(ttApi+'post/publish/'+endpoint,json(body),token)
      const id=tikTokPublishId(init.data.publish_id)
      await post.onInitialized?.(id)
      return {id,url:null,status:'transferring'}
    }
    const file = await video(post)
    const chunk = Math.min(file.size,16*1024*1024)
    // TikTok requires floor division. The final chunk also contains the remainder.
    const count = Math.floor(file.size/chunk)
    const init = await api(ttApi+'post/publish/inbox/video/init/',json({source_info:{
      source:'FILE_UPLOAD', video_size:file.size, chunk_size:chunk, total_chunk_count:count
    }}),token)
    const id = tikTokPublishId(init.data.publish_id)
    const endpoint = uploadHost(init.data.upload_url,'tiktokapis.com')
    await post.onInitialized?.(id)
    for (let i=0;i<count;i++) {
      const start = i*chunk
      const end = i === count-1 ? file.size : start+chunk
      const result = await request(endpoint,{method:'PUT',body:file.slice(start,end,file.type),
        headers:{'Content-Range':'bytes '+start+'-'+(end-1)+'/'+file.size}})
      await result.body?.cancel()
    }
    return {id,url:null,status:'transferring'}
  }
}

function metaProvider(threads) {
  const name = threads ? 'Threads' : 'Instagram'
  const env = name.toUpperCase()
  const client_id = process.env[env+'_APP_ID']
  const client_secret = process.env[env+'_APP_SECRET']
  const graph = threads ? 'https://graph.threads.net/' : 'https://graph.instagram.com/'
  const version = threads ? 'v1.0' : (process.env.INSTAGRAM_API_VERSION || 'v25.0')
  if (!/^v\d+\.\d+$/.test(version)) throw Error('Invalid Instagram API version')
  const base = graph + version + '/'
  const prefix = threads ? 'th' : 'ig'
  const scopes = threads
    ? ['threads_basic','threads_content_publish','threads_read_replies','threads_manage_replies','threads_manage_insights']
    : ['instagram_business_basic','instagram_business_content_publish','instagram_business_manage_comments']
  const field = threads ? 'status' : 'status_code'

  async function publish(token, post, replyId) {
    const {text,mediaUrl,mime,mediaPath} = post
    const params = threads ? {media_type:'TEXT',text} : {caption:text}
    if (replyId) params.reply_to_id = safeId(replyId)
    if (mediaPath || mediaUrl || !threads) {
      if (!mediaUrl || !/^https:\/\//i.test(mediaUrl)) throw Error(name+' needs a publicly reachable HTTPS media URL.')
      if (mime === 'image/jpeg') {
        if (threads) params.media_type = 'IMAGE'
        params.image_url = mediaUrl
      } else if (mime === 'video/mp4') {
        params.media_type = threads ? 'VIDEO' : 'REELS'
        params.video_url = mediaUrl
      } else throw Error('Attach a JPEG image or MP4 video.')
    }
    const target = base + safeId(token.id) + (threads ? '/threads' : '/media')
    const container = await api(target,form(params),token)
    const creation_id = safeId(container.id)
    // Only poll the staging container. Never repeat the publish call on an ambiguous result.
    for (let i=0;i<25;i++) {
      if (i) await sleep(5000)
      const status = (await api(url(base+creation_id,{fields:field}),{},token))[field]
      if (status === 'FINISHED') {
        const result = await api(target+'_publish',form({creation_id}),token)
        const id = safeId(result.id)
        let link = null
        try {
          const {permalink} = await api(url(base+id,{fields:'permalink'}),{},token)
          if (/^https:\/\/(www\.)?(instagram\.com|threads\.(net|com))\//.test(permalink)) link = permalink
        } catch { /* Optional permalink lookup must never fail a completed post. */ }
        return {id,url:link}
      }
      if (status !== 'IN_PROGRESS') throw Error(name+' media processing failed. Check the file format and public URL.')
    }
    throw Error(name+' did not finish staging the post within two minutes.')
  }
  return {
    name,configured:Boolean(client_id && client_secret),capabilities:full,
    authUrl(options) {
      const endpoint = threads ? 'https://www.threads.net/oauth/authorize' : 'https://www.instagram.com/oauth/authorize'
      return authUrl(endpoint, options, {client_id,scope:scopes.join(',')})
    },
    async exchange({code,redirectUri}) {
      const payload = {client_id,client_secret,grant_type:'authorization_code',redirect_uri:redirectUri,code}
      const endpoint = threads ? graph+'oauth/access_token' : 'https://api.instagram.com/oauth/access_token'
      const body = new FormData()
      for (const [k,v] of Object.entries(payload)) body.set(k,v)
      const short = await api(endpoint, threads ? form(payload) : {method:'POST',body})
      if (!short.access_token) throw Error('Missing '+name+' access token.')
      const long = await api(url(graph+'access_token',{grant_type:prefix+'_exchange_token',client_secret,access_token:short.access_token}))
      const token = grant({...long,permissions:short.permissions ?? long.permissions}, {}, scopes)
      const me = await api(base+'me?fields='+(threads ? 'id,username' : 'user_id,username'),{},token)
      return channel(me.user_id || me.id, me.username, token)
    },
    async refresh(token) {
      const response = await api(url(graph+'refresh_access_token',{grant_type:prefix+'_refresh_token',access_token:token.accessToken}))
      return grant(response,token,scopes)
    },
    publish,
    async comments(token,postId) {
      const {owner} = await api(base+safeId(postId)+'?fields=owner',{},token)
      if (String(owner?.id ?? owner) !== safeId(token.id)) throw Error('This post does not belong to the selected account.')
      const path = threads ? '/replies' : '/comments'
      const result = await api(url(base+safeId(postId)+path,{fields:'id,text,username',limit:50}),{},token)
      return result.data.map(c=>({id:c.id,text:c.text || '',author:c.username || ''}))
    },
    async reply(token,commentId,text) {
      if (threads) return publish(token,{text},commentId)
      const result = await api(base+safeId(commentId)+'/replies',form({message:text}),token)
      return {id:safeId(result.id)}
    },
    async analytics(token,postId) {
      const media = base+safeId(postId)
      if (threads) {
        const {data} = await api(media+'/insights?metric=views,likes,replies',{},token)
        return Object.fromEntries(data.map(m=>[m.name === 'replies' ? 'comments' : m.name, m.values[0].value]))
      }
      const result = await api(media+'?fields=like_count,comments_count',{},token)
      return {likes:result.like_count,comments:result.comments_count}
    }
  }
}
export const providers = {youtube,instagram:metaProvider(false),tiktok,threads:metaProvider(true)}
