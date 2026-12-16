import {StorageClient} from '@supabase/storage-js'
const env=process.env
const required=['BASE_URL','SOCIALAGENT_DATABASE_URL','TOKEN_KEY','CRON_SECRET','SUPABASE_URL','SUPABASE_SECRET_KEY','GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET']
const problems=required.filter(k=>!env[k]).map(k=>'Missing '+k)
const ref='wwmbxhmwbawpfgdbxlim'
if(env.BASE_URL){
  try{const u=new URL(env.BASE_URL);if(u.protocol!=='https:'||u.origin!==env.BASE_URL)throw Error()}
  catch{problems.push('BASE_URL must be the exact HTTPS origin without trailing slash')}
}
if(env.SUPABASE_URL&&env.SUPABASE_URL!=='https://'+ref+'.supabase.co')problems.push('Unexpected Supabase project')
if(env.SOCIALAGENT_DATABASE_URL){
  try{
    const u=new URL(env.SOCIALAGENT_DATABASE_URL)
    if(!['postgres:','postgresql:'].includes(u.protocol)||!u.username.endsWith('.'+ref)||!u.password||!u.hostname.endsWith('.pooler.supabase.com')||u.port!=='6543'||u.search)throw Error()
  }catch{problems.push('Use the project transaction pooler URI on 6543 without query options')}
}
if(env.TOKEN_KEY&&Buffer.from(env.TOKEN_KEY,'base64').length!==32)problems.push('Invalid TOKEN_KEY')
if(env.CRON_SECRET&&env.CRON_SECRET.length<32)problems.push('CRON_SECRET too short')
if(problems.length){console.error(problems.join('\n'));process.exit(1)}
const {sql}=await import('../postgres.mjs')
const db=sql()
try{
  await db`select id from socialagent.entries limit 0`
  await db`select id from socialagent.signins limit 0`
  await db`select hits from socialagent.rate_limits limit 0`
  const secret=env.SUPABASE_SECRET_KEY
  const client=new StorageClient(env.SUPABASE_URL+'/storage/v1',{apikey:secret,...(secret.startsWith('eyJ')?{Authorization:'Bearer '+secret}:{})})
  const {data,error}=await client.getBucket('socialagent-media')
  if(error||data?.public!==false)throw Error('Private media bucket check failed')
  console.log('Production settings, database connection and private bucket verified')
}catch(e){console.error('Connection check failed',e.code||e.name);process.exitCode=1}
finally{await db.end()}
