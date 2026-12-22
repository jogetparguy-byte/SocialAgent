import {test} from 'node:test'
import assert from 'node:assert/strict'
import {providers} from './providers.mjs'

const opts = {redirectUri:'https://test.example/callback',verifier:'x'.repeat(48),state:'a9kdsiu',code:'code'}
const args = {title:'New release',text:'Details',mime:'video/mp4',mediaPath:import.meta.filename,mediaUrl:'https://test.example/media.mp4'}
const tokens = {access_token:'token',refresh_token:'refresh',expires_in:3600}
function mock(t, ...queue) {
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    const next = queue.shift()
    if (!next) throw Error('Unexpected request')
    const [path,result] = next
    assert.ok(String(url).includes(path),String(url))
    const value = typeof result === 'function' ? result(opts,url) : result
    return value instanceof Response ? value : Response.json(value)
  })
  t.after(()=>assert.equal(queue.length,0))
}
for (const [key,provider] of Object.entries(providers)) {
  test(key+' authorization binds state and callback without a secret',()=>{
    const url = new URL(provider.authUrl(opts))
    assert.equal(url.searchParams.get('state'),opts.state)
    assert.equal(url.searchParams.get('redirect_uri'),opts.redirectUri)
    assert.equal(url.searchParams.has('client_secret'),false)
  })
}
test('YouTube grant, refresh, upload, comments, replies and statistics',async t=>{
  const yt = providers.youtube
  const owned = ['videos?',{items:[{snippet:{channelId:'mine'},statistics:{viewCount:'24'}}]}]
  mock(t,['oauth2.',tokens],['channels?',{items:[{id:'mine',snippet:{title:'Test'}}]}],
    ['oauth2.',{access_token:'new',expires_in:3600}],
    ['uploadType=resumable',({body})=>{
      assert.equal(JSON.parse(body).status.privacyStatus,'private')
      return new Response('',{headers:{location:'https://www.googleapis.com/session'}})
    }],['/session',({headers,body,method})=>{
      assert.equal(headers.Authorization,'Bearer new')
      assert.equal(method,'PUT')
      assert.ok(body.size)
      return {id:'abc'}
    }],owned,['commentThreads?',{items:[{snippet:{topLevelComment:{id:'c',snippet:{textDisplay:'Hi'}}}}]}],
    ['comments?',{items:[{snippet:{videoId:'abc'}}]}],owned,['comments?part=snippet',{id:'r'}],owned)
  const account = await yt.exchange(opts)
  const token = await yt.refresh(account.token)
  assert.equal(token.refreshToken,'refresh')
  const post = await yt.publish(token,args)
  assert.equal(post.url,'https://youtu.be/abc')
  assert.equal((await yt.comments(token,post.id))[0].text,'Hi')
  assert.equal((await yt.reply(token,'c','ok')).id,'r')
  assert.equal((await yt.analytics(token,post.id)).views,24)
})
test('credential safety and permissions',async t=>{
  mock(t,['oauth2.',{...tokens,scope:'bad'}],['oauth2.',new Response('SUPERSECRET',{status:400})],
    ['resumable',new Response('',{headers:{location:'https://example.org/evil'}})])
  await assert.rejects(providers.youtube.exchange(opts),/permissions/)
  await assert.rejects(providers.youtube.exchange(opts),e=>!e.message.includes('SUPERSECRET'))
  await assert.rejects(providers.youtube.publish({},args),/Unexpected upload host/)
  await assert.rejects(providers.instagram.comments({},'../x'),/provider ID/)
})
test('TikTok rotates refresh token and uploads only to inbox',async t=>{
  mock(t,['/oauth/token/',tokens],['user/info/',{data:{user:{open_id:'mine',display_name:'Demo'}}}],
    ['/oauth/token/',{...tokens,refresh_token:'next'}],
    ['inbox/video/init/',{error:{code:'ok'},data:{publish_id:'v_inbox_file~v2.123456789',upload_url:'https://open-upload.tiktokapis.com/video/'}}],
    ['open-upload.',({headers,method,body})=>{
      assert.equal(method,'PUT')
      assert.equal(headers.Authorization,undefined)
      assert.equal(headers['Content-Range'],'bytes 0-'+(body.size-1)+'/'+body.size)
      return new Response('',{status:201})
    }])
  const {token} = await providers.tiktok.exchange(opts)
  const next = await providers.tiktok.refresh(token)
  assert.equal(next.refreshToken,'next')
  const result=await providers.tiktok.publish(next,args)
  assert.equal(result.id,'v_inbox_file~v2.123456789')
  assert.equal(result.status,'transferring')
})
for(const key of ['instagram','threads']) {
  test(key+' grant, refresh, stage media, check status and publish once',async t=>{
    const p = providers[key]
    const threads = key === 'threads'
    const edge = threads ? 'threads' : 'media'
    mock(t,['oauth/access_token',tokens],['/access_token?',tokens],['me?',{id:'me',username:'Test'}],
      ['refresh_access_token?',tokens],['me/'+edge,({body})=>{
        assert.equal(body.get('video_url'),args.mediaUrl)
        assert.equal(body.get('media_type'),threads?'VIDEO':'REELS')
        return {id:'pending'}
      }],['pending?',{[threads?'status':'status_code']:'FINISHED'}],[edge+'_publish',{id:'post'}],
      ['post?',new Response('',{status:503})],['post?fields=owner',{owner:{id:'me'}}],['post/',{data:[{id:'a',text:'Hi'}]}])
    const {token} = await p.exchange(opts)
    const next = await p.refresh(token)
    assert.equal((await p.publish(next,args)).id,'post')
    assert.equal((await p.comments(next,'post'))[0].text,'Hi')
    await assert.rejects(p.publish(next,{...args,mediaUrl:'http://127.0.0.1/test'}),/HTTPS/)
  })
}
test('foreign media cannot be synced or used for YouTube replies',async t=>{
  const token = {id:'my-account'}
  const foreign = ['videos?',{items:[{snippet:{channelId:'other-account'}}]}]
  mock(t,foreign,['comments?',{items:[{snippet:{videoId:'abc'}}]}],foreign,['fields=owner',{owner:{id:'other-account'}}])
  await assert.rejects(providers.youtube.comments(token,'abc'),/belong/)
  await assert.rejects(providers.youtube.reply(token,'c','Hi'),/belong/)
  await assert.rejects(providers.instagram.comments(token,'abc'),/belong/)
})

test('TikTok Inbox via verified URL does not request Direct Post',async t=>{
  const tiktokUrl='https://test.example/tiktok-media/clip.mp4'
  mock(t,['inbox/video/init/',({body})=>{
    assert.deepEqual(JSON.parse(body),{source_info:{source:'PULL_FROM_URL',video_url:tiktokUrl}})
    return {data:{publish_id:'v_inbox_url~v2.123'}}
  }])
  const result=await providers.tiktok.publish({accessToken:'demo',direct:true},{tiktokUrl})
  assert.equal(result.status,'transferring')
})

test('Direct Post fails closed when creator settings change or permission is missing',async t=>{
  const post={tiktokUrl:'https://test.example/tiktok-media/clip.mp4',direct:{privacy:'SELF_ONLY'}}
  await assert.rejects(providers.tiktok.publish({},post),/Connect Direct Post/)
  mock(t,['creator_info/query/',{data:{privacy_level_options:['PUBLIC_TO_EVERYONE'],creator_nickname:'Test',max_video_post_duration_sec:60}}])
  await assert.rejects(providers.tiktok.publish({direct:true},post),/not accepting private/)
})
