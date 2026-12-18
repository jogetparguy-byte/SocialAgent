import {internalEmails} from './internal-access.mjs'
import {sql,writeEntry} from './postgres.mjs'
export {sql,transaction} from './postgres.mjs'
import { createHash, randomBytes, createCipheriv, createDecipheriv, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import fs from 'node:fs'
import path from 'node:path'

if(!process.env.VERCEL)process.umask(0o077)
export const cloud=!!sql()
if(process.env.VERCEL && (!cloud || !process.env.BASE_URL?.startsWith('https://') || !process.env.TOKEN_KEY || !process.env.CRON_SECRET || !process.env.SUPABASE_URL || !process.env.SUPABASE_SECRET_KEY))throw Error('Missing Vercel production configuration')
export const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:4187').origin
export const local = ['localhost','127.0.0.1'].includes(new URL(base).hostname)
export const dir = path.resolve(process.env.DATA_DIR || 'data')
if(!cloud)fs.mkdirSync(dir,{recursive:true,mode:0o700})
export const uid = () => randomBytes(24).toString('base64url')
export const digest = s => createHash('sha256').update(s).digest('hex')
export const now = () => new Date().toISOString()
export function check(condition, message='Invalid request', status=400) {
  if (!condition) throw Object.assign(new Error(message),{status})
}
export function str(s,len=200) {
  check(typeof s==='string' && s.trim() && s.length<=len,'Required text missing or too long')
  return s.trim()
}
const keyPath = path.join(dir,'key')
if (((!local||cloud) && !process.env.TOKEN_KEY) || (!local && !base.startsWith('https:'))) throw Error('Set HTTPS BASE_URL and TOKEN_KEY')
if (!process.env.TOKEN_KEY && !fs.existsSync(keyPath)) fs.writeFileSync(keyPath,randomBytes(32),{flag:'wx'})
const key = process.env.TOKEN_KEY ? Buffer.from(process.env.TOKEN_KEY,'base64') : fs.readFileSync(keyPath)
check(key.length===32,'Expected 32 byte key')
export function seal(obj,id) {
  const iv=randomBytes(12), c=createCipheriv('aes-256-gcm',key,iv)
  c.setAAD(Buffer.from(id))
  const body=Buffer.concat([c.update(JSON.stringify(obj)),c.final()])
  return Buffer.concat([iv,c.getAuthTag(),body]).toString('base64')
}
export function open(box,id) {
  const b=Buffer.from(box,'base64'), c=createDecipheriv('aes-256-gcm',key,b.subarray(0,12))
  c.setAAD(Buffer.from(id))
  c.setAuthTag(b.subarray(12,28))
  return JSON.parse(Buffer.concat([c.update(b.subarray(28)),c.final()]))
}
export async function password(input,salt=uid(),hash) {
  check(typeof input==='string' && input.length>=10 && input.length<=256,'Use 10–256 characters for the password')
  const buf=await promisify(scrypt)(input,salt,64,{N:32768,maxmem:64*1024*1024})
  return hash ? timingSafeEqual(buf,Buffer.from(hash,'hex')) : {salt,hash:buf.toString('hex')}
}
export const db=cloud?null:new (await import('node:sqlite')).DatabaseSync(path.join(dir,'store.sqlite'))
db?.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS entries(kind TEXT, id TEXT, scope TEXT, body TEXT, PRIMARY KEY(kind,id));
CREATE INDEX IF NOT EXISTS scoped ON entries(kind,scope);
CREATE UNIQUE INDEX IF NOT EXISTS google_sub ON entries(json_extract(body,'$.googleSub')) WHERE kind='users';
CREATE UNIQUE INDEX IF NOT EXISTS email ON entries(json_extract(body,'$.email')) WHERE kind='users';`)
const write=db?.prepare('INSERT INTO entries VALUES (?,?,?,?) ON CONFLICT(kind,id) DO UPDATE SET body=excluded.body WHERE entries.scope=excluded.scope')
export function save(kind,obj) {
  const row={createdAt:now(),id:uid(),...obj}
  if(cloud)return writeEntry(kind,row)
  check(write.run(kind,row.id,row.scope||'',JSON.stringify(row)).changes,'Invalid scope',403)
  return row
}
export function get(kind,id,scope) {
  if(typeof id!=='string') return
  if(cloud)return sql()`select scope,body from socialagent.entries where kind=${kind} and id=${id}`.then(([r])=>r&&(scope===undefined||r.scope===scope)?r.body:undefined)
  const row=db.prepare('SELECT scope,body FROM entries WHERE kind=? AND id=?').get(kind,id)
  if(row && (scope===undefined||row.scope===scope)) return JSON.parse(row.body)
}
export function need(kind,id,scope) {
  if(cloud)return get(kind,id,scope).then(row=>{check(row,'Record unavailable',404);return row})
  const row=get(kind,id,scope)
  check(row,'Record unavailable',404)
  return row
}
export function all(kind,scope,limit=10000) {
  if(cloud){
    const db=sql()
    return db`select body from socialagent.entries where kind=${kind} ${scope===undefined?db``:db`and scope=${scope}`} order by seq desc limit ${limit}`.then(rows=>rows.map(r=>r.body))
  }
  const q=scope===undefined?['',[]]:[' AND scope=?',[scope]]
  return db.prepare('SELECT body FROM entries WHERE kind=?'+q[0]+' ORDER BY rowid DESC LIMIT ?').all(kind,...q[1],limit).map(r=>JSON.parse(r.body))
}
export function remove(kind,id){
  if(cloud)return sql()`delete from socialagent.entries where kind=${kind} and id=${id}`.then(r=>{
    if(kind==='oauth')check(r.count===1,'Invalid OAuth state')
  })
  db.prepare('DELETE FROM entries WHERE kind=? AND id=?').run(kind,id)}
export function log(scope,text){return save('activity',{scope,text})}
export function userByEmail(email) {
  if(cloud)return sql()`select body from socialagent.entries where kind='users' and lower(body->>'email')=${email}`.then(([r])=>r?.body)
  const row=db.prepare("SELECT body FROM entries WHERE kind='users' AND json_extract(body,'$.email')=?").get(email)
  return row && JSON.parse(row.body)
}
export function due(){
  if(cloud)return sql()`select d.body from socialagent.entries d
    join socialagent.entries p on p.kind='projects' and p.id=d.scope
    where d.kind='drafts' and d.body->>'status'='scheduled' and d.body->>'scheduledAt'<=${now()}
    and coalesce(p.body->>'paused','false')='false'
    and not exists(select 1 from socialagent.entries t where t.kind='trials' and t.id=p.scope
      and (t.body->>'cancelled'='true' or t.body->>'end'<=${now()}))
    order by d.body->>'scheduledAt',d.seq limit 10`.then(rows=>rows.map(r=>r.body))
  return db.prepare(`SELECT d.body FROM entries d JOIN entries p ON p.kind='projects' AND p.id=d.scope
    WHERE d.kind='drafts' AND json_extract(d.body,'$.status')='scheduled'
    AND json_extract(d.body,'$.scheduledAt')<=? AND NOT coalesce(json_extract(p.body,'$.paused'),0)
    AND NOT EXISTS(SELECT 1 FROM entries t WHERE t.kind='trials' AND t.id=p.scope
      AND (json_extract(t.body,'$.cancelled')=1 OR json_extract(t.body,'$.end')<=?))
    ORDER BY json_extract(d.body,'$.scheduledAt'),d.rowid LIMIT 10`).all(now(),now()).map(r=>JSON.parse(r.body))
}

export function userByGoogle(sub) {
  if(cloud)return sql()`select body from socialagent.entries where kind='users' and body->>'googleSub'=${sub}`.then(([r])=>r?.body)
  const row=db.prepare("SELECT body FROM entries WHERE kind='users' AND json_extract(body,'$.googleSub')=?").get(sub)
  return row && JSON.parse(row.body)
}

// One row per participant. Keep account credentials and post content out of the result.
export async function founderRows(ownerId){
  const table=cloud?'socialagent.entries':'entries'
  const excluded=cloud?'select jsonb_array_elements_text(cast(cast($3 as text) as jsonb))':'select value from json_each($3)'
  const emails=JSON.stringify(internalEmails)
  const query=`select u.body->>'createdAt' as joined, f.body as answer,
    exists(select 1 from ${table} s where s.kind='sessions' and s.scope=u.id
      and cast(s.body->>'expires' as bigint)>$2) as active,
    exists(select 1 from ${table} p join ${table} a on a.scope=p.id
      where p.kind='projects' and p.scope=u.id and a.kind='accounts' and a.body->>'provider'<>'sandbox') as connected,
    exists(select 1 from ${table} p join ${table} d on d.scope=p.id
      where p.kind='projects' and p.scope=u.id and d.kind='drafts' and d.body->>'status'='published') as published
    from ${table} u left join ${table} f on f.kind='feedback' and f.id=u.id
    where u.kind='users' and u.id<>$1 and coalesce(cast(u.body->>'demo' as text),'false') not in ('true','1')
      and coalesce(lower(u.body->>'email'),'') not in (${excluded})`
  return cloud?sql().unsafe(query,[ownerId,Date.now(),emails]):db.prepare(query).all({$1:ownerId,$2:Date.now(),$3:emails})
}
