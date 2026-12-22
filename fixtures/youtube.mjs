// Offline-only HTTP fixture for the integration test child process.
import assert from 'node:assert/strict'
const localFetch=globalThis.fetch
let checks=0
globalThis.fetch=async(endpoint,init)=>{
 const url=new URL(endpoint)
 if(url.hostname==='open.tiktokapis.com'){
   if(url.pathname==='/v2/oauth/token/'&&init.body.get('code')==='reject')return Response.json({error:'invalid_client',error_description:'private'},{status:401})
   if(url.pathname==='/v2/oauth/token/')return Response.json({access_token:'fixture',refresh_token:'refresh',expires_in:3600,scope:'user.info.basic,video.upload'+(init.body.get('code')==='direct'?',video.publish':'')})
   assert.equal(init.headers.Authorization,'Bearer fixture')
   if(url.pathname==='/v2/post/publish/creator_info/query/')return Response.json({data:{
     creator_nickname:'Test Creator',creator_username:'tester',privacy_level_options:['SELF_ONLY','PUBLIC_TO_EVERYONE'],
     comment_disabled:false,duet_disabled:true,stitch_disabled:true,max_video_post_duration_sec:60}})
   if(url.pathname==='/v2/post/publish/video/init/'){
     const {post_info,source_info}=JSON.parse(init.body)
     assert.equal(post_info.privacy_level,'SELF_ONLY')
     assert.equal(post_info.title,'Caption')
     assert.equal(post_info.disable_duet,true)
     assert.equal(post_info.disable_comment,false)
     assert.equal(source_info.source,'PULL_FROM_URL')
     assert.ok(source_info.video_url.startsWith(process.env.BASE_URL+'/tiktok-media/'))
     const video=await localFetch(source_info.video_url,{headers:{Range:'bytes=4-7'}})
     assert.equal(video.status,206)
     assert.equal(await video.text(),'ftyp')
     const info=await localFetch(source_info.video_url,{method:'HEAD'})
     assert.equal(info.headers.get('content-type'),'video/mp4')
     assert.equal((await localFetch(source_info.video_url.replace('.mp4','x.mp4'))).status,404)
     return Response.json({data:{publish_id:'v_pub_url~v2.1234'}})
   }
   const publish_id='v_inbox_file~v2.123456789'
   if(url.pathname==='/v2/user/info/')return Response.json({data:{user:{open_id:'creator',display_name:'Test Creator'}}})
   if(url.pathname==='/v2/post/publish/inbox/video/init/')return Response.json({data:{publish_id,upload_url:'https://open-upload.tiktokapis.com/video/'}})
   if(url.pathname==='/v2/post/publish/status/fetch/'){
     assert.deepEqual(JSON.parse(init.body),{publish_id:checks>=2?'v_pub_url~v2.1234':publish_id})
     return Response.json({data:{status:checks++?'PUBLISH_COMPLETE':'SEND_TO_USER_INBOX'}})
   }
 }
 if(url.hostname==='open-upload.tiktokapis.com'&&init.method==='PUT')return new Response(null,{status:201})
 if(url.hostname==='oauth2.googleapis.com'){
   assert.equal(init.body.get('code'),'fixture')
   assert.ok(init.body.get('code_verifier').length>=43)
   return Response.json({access_token:'fake-credential-123',refresh_token:'fake-refresh',expires_in:3600})
 }
 assert.equal(init.headers.Authorization,'Bearer fake-credential-123')
 if(url.pathname==='/youtube/v3/channels')return Response.json({items:[{id:'fixture-channel',snippet:{title:'Test channel'}}]})
 if(url.pathname==='/upload/youtube/v3/videos'){
   assert.equal(JSON.parse(init.body).status.privacyStatus,'private')
   return new Response(null,{headers:{location:'https://upload.googleapis.com/fixture'}})
 }
 if(url.href==='https://upload.googleapis.com/fixture'&&init.method==='PUT')return Response.json({id:'private-video'})
 throw Error('Unknown fixture')
}
