import postgres from 'postgres'
import {AsyncLocalStorage} from 'node:async_hooks'

const url=process.env.SOCIALAGENT_DATABASE_URL
const tls=process.env.SUPABASE_DB_CA?.replaceAll('\\n','\n')
const pool=url?postgres(url,{prepare:false,max:3,idle_timeout:15,connect_timeout:10,
  ssl:process.env.VERCEL||!['localhost','127.0.0.1'].includes(new URL(url).hostname)
    ?{rejectUnauthorized:true,...(tls?{ca:tls}:{})}:false}):null
const context=new AsyncLocalStorage()
export const sql=()=>context.getStore()||pool
export const transaction=fn=>pool&&!context.getStore()?pool.begin(tx=>context.run(tx,fn)):fn()
export async function writeEntry(kind,row){
  const db=sql()
  try{
    const result=await db`insert into socialagent.entries(kind,id,scope,body)
      values(${kind},${row.id},${row.scope||''},${db.json(row)})
      on conflict(kind,id) do update set body=excluded.body
      where entries.scope=excluded.scope returning id`
    if(!result.length)throw Object.assign(Error('Invalid scope'),{status:403})
    return row
  }catch(e){
    if(e.code==='23505')throw Object.assign(Error('Record already exists'),{status:409})
    throw e
  }
}
export async function throttleCloud(hash,limit){
  const db=sql(),minute=Math.floor(Date.now()/60000)
  const [r]=await db`insert into socialagent.rate_limits as r values(${hash},${minute},1)
    on conflict(key_hash) do update set minute=excluded.minute,
    hits=case when r.minute=excluded.minute then r.hits+1 else 1 end returning hits`
  if(r.hits>limit)throw Object.assign(Error('Too many requests. Wait one minute.'),{status:429})
}
export async function cleanup(){
  const db=sql()
  await db`delete from socialagent.entries where kind in ('sessions','oauth','links') and (body->>'expires')::bigint < ${Date.now()}`
  await db`delete from socialagent.rate_limits where minute < ${Math.floor(Date.now()/60000)-1}`
}
