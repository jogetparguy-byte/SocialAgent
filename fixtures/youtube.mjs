// Offline-only HTTP fixture for the integration test child process.
import assert from 'node:assert/strict'
globalThis.fetch=async(endpoint,init)=>{
 const url=new URL(endpoint)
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
