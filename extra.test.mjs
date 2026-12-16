import test from 'node:test'
import assert from 'node:assert/strict'

test('Text channel OAuth exchanges, destinations, publication and failures', async t => {
  for (const key of ['X_CLIENT_ID','X_CLIENT_SECRET','LINKEDIN_CLIENT_ID','LINKEDIN_CLIENT_SECRET','FACEBOOK_APP_ID','FACEBOOK_APP_SECRET']) {
    process.env[key] = 'fixture'
  }
  const { extra } = await import('./extra.mjs')
  const args = { state:'state', redirectUri:'https://example.org/oauth', verifier:'a'.repeat(64), code:'sample' }
  const queue = [], calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, ...options })
    return queue.shift()
  })
  for (const adapter of Object.values(extra)) {
    assert.equal(adapter.configured, true)
    const params = new URL(adapter.authUrl(args)).searchParams
    assert.equal(params.get('state'), args.state)
    assert.equal(params.get('redirect_uri'), args.redirectUri)
    await assert.rejects(adapter.publish({}, { text:'sample', mediaPath:'file' }), /text posts only/)
  }
  assert.equal(calls.length, 0)
  const token = () => Response.json({ access_token:'token', refresh_token:'refresh', expires_in:3600 })
  const { x, linkedin, facebook } = extra
  assert.equal(new URL(x.authUrl(args)).searchParams.get('code_challenge_method'),'S256')
  queue.push(token(), Response.json({data:{id:'user',username:'sample'}}), token(), Response.json({data:{id:'123'}}))
  const acct = await x.exchange(args)
  assert.equal(acct.name,'@sample')
  assert.equal(calls[0].body.get('code_verifier'),args.verifier)
  assert.equal((await x.refresh(acct.token)).access_token,'token')
  assert.equal((await x.publish(acct.token,{text:'hello'})).id,'123')
  assert.equal(calls.at(-1).headers.Authorization,'Bearer token')
  assert.equal(calls.at(-1).url,'https://api.x.com/2/tweets')
  queue.push(token(), Response.json({sub:'me',name:'test'}), new Response('', { status:201, headers:{'x-restli-id':'urn:li:share:1'} }))
  const li = await linkedin.exchange(args)
  assert.equal((await linkedin.publish(li.token,{text:'hello #world'})).id,'urn:li:share:1')
  const sent = JSON.parse(calls.at(-1).body)
  assert.equal(sent.commentary,'hello \\#world')
  assert.equal(sent.author,'urn:li:person:me')
  assert.equal(sent.visibility,'PUBLIC')
  await assert.rejects(linkedin.refresh({}), /Reconnect/)
  queue.push(token(), token(), Response.json({data:[{},{}]}))
  await assert.rejects(facebook.exchange(args), /exactly one/)
  queue.push(token(), token(), Response.json({data:[{id:'123',name:'Page',access_token:'page-token'}]}), Response.json({id:'123_99'}))
  const page = await facebook.exchange(args)
  assert.equal(page.token.access_token,'page-token')
  assert.equal((await facebook.publish(page.token,{text:'hello'})).id,'123_99')
  assert.equal(calls.at(-1).headers.Authorization,'Bearer page-token')
  assert.match(calls.at(-1).url,/\/123\/feed$/)
  queue.push(new Response('private diagnostics',{status:429}))
  await assert.rejects(x.publish(acct.token, {text:'sample'}), err => err.message.includes('429') && !err.message.includes('diagnostics'))
  assert.equal(queue.length,0)
})
