import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { handleMcp } from './mcp.mjs'

test('MCP protocol and access boundaries', async t => {
  const calls = []
  const server = createServer((req, res) => handleMcp(req, res, {
    authenticate: key => key === 'test' && { user: 1 },
    call(principal, name, args) {
      assert.equal(principal.user, 1)
      calls.push({ name, args })
      if (name === 'get_status') throw Error('private diagnostics')
      if (name === 'list_comments') throw Object.assign(Error('Scope required'), { status: 403 })
      return { ok: true }
    }
  }))
  t.after(() => server.close())
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const url = 'http://127.0.0.1:' + server.address().port + '/mcp'
  async function rpc(method, params = {}, headers = {}, id = 1) {
    const r = await fetch(url, {
      method: 'POST',
      headers: { authorization: 'Bearer test', 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ jsonrpc:'2.0', method, params, id: id || undefined })
    })
    const text = await r.text()
    return { status:r.status, ...(text && JSON.parse(text)) }
  }
  const call = (name, args) => rpc('tools/call', { name, arguments: args })
  assert.equal((await fetch(url)).status, 405)
  assert.equal((await rpc('ping', {}, { authorization: 'Bearer wrong' })).status, 401)
  assert.equal((await rpc('ping', {}, { origin:'https://example.org' })).status, 403)
  assert.equal((await rpc('ping', {}, { 'content-type':'text/plain' })).status, 415)
  assert.equal((await rpc('ping', { payload:'x'.repeat(140000) })).status, 413)
  const init = await rpc('initialize', { protocolVersion:'2025-03-26' })
  assert.equal(init.result.protocolVersion,'2025-03-26')
  const modern = { 'mcp-method':'server/discover', 'mcp-protocol-version':'2026-07-28' }
  const params = { _meta:{ 'io.modelcontextprotocol/protocolVersion':'2026-07-28' } }
  assert.ok((await rpc('server/discover', params, modern)).result.supportedVersions.includes('2026-07-28'))
  assert.equal((await rpc('ping', params, modern)).error.code, -32020)
  assert.equal((await rpc('tools/list')).result.tools.length, 10)
  const draft = { accountIds:['a'],text:'test', boardId:'12', subreddit:'dev', privacy:'private' }
  assert.equal((await rpc('tools/call',{ name:'create_draft', arguments:draft },{},null)).status, 202)
  for (const invalid of [{ ...draft, privacy:'unknown' }, { ...draft, approve:true }, { ...draft, accountIds:['a','a'] },
    { ...draft, scheduledAt:'2026-12-15' }, { ...draft, mediaPath:'/tmp/file' }]) {
    assert.equal((await call('create_draft', invalid)).error.code, -32602)
  }
  assert.equal((await call('approve',{})).error.code,-32602)
  assert.equal(calls.length,0)
  assert.equal((await call('create_draft',draft)).result.content[0].text,'{"ok":true}')
  assert.equal(calls.length,1)
  assert.doesNotMatch(JSON.stringify(await call('get_status',{ draftId:'d' })), /private diagnostics/)
  assert.equal((await call('list_comments',{ accountId:'a', postId:'p' })).result.content[0].text,'Scope required')
})
