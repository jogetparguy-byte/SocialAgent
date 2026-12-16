import {StorageClient} from '@supabase/storage-js'
import {check,uid,save,need,all,remove,str,sql,transaction} from './store.mjs'
const secret=process.env.SUPABASE_SECRET_KEY
const bucket=secret?new StorageClient(process.env.SUPABASE_URL+'/storage/v1',
  {apikey:secret,...(secret.startsWith('eyJ')?{Authorization:'Bearer '+secret}:{})}).from('socialagent-media'):null
function result({data,error}){
  if(error)throw error
  return data
}
const key=m=>m.scope+'/'+m.id
export async function signedMedia(m){
  return result(await bucket.createSignedUrl(key(m),3600)).signedUrl
}
export async function deleteMedia(m){
  result(await bucket.remove([key(m)]))
}
export async function startUpload(scope,b){
  const {mime,size}=b
  check(['image/jpeg','video/mp4'].includes(mime)&&Number.isSafeInteger(size)&&size>0&&size<=67108864,'Choose a JPEG or MP4 up to 64 MiB')
  const m={scope,id:uid(),name:str(b.name,255),mime,size,expires:Date.now()+7300000}
  await transaction(async()=>{
    await sql()`select id from socialagent.entries where kind='projects' and id=${scope} for update`
    const pending=await all('uploads',scope)
    check(pending.length<4&&[...pending,...await all('media',scope)].reduce((n,f)=>n+f.size,0)+size<=268435456,'Project storage limit reached')
    await save('uploads',m)
  })
  return {id:m.id,url:result(await bucket.createSignedUploadUrl(key(m))).signedUrl}
}
export async function finishUpload(scope,{id}){
  const m=await need('uploads',id,scope)
  check(m.expires>Date.now(),'Upload expired')
  const response=await fetch(await signedMedia(m),{headers:{Range:'bytes=0-11'}})
  check(response.status===206&&Number(response.headers.get('content-range')?.split('/')[1])===m.size&&response.headers.get('content-type')?.split(';')[0]===m.mime,'Upload size or type mismatch')
  const h=Buffer.from(await response.arrayBuffer())
  check(h.length>=8&&(m.mime==='image/jpeg'?h.readUIntBE(0,3)===0xffd8ff:h.toString('ascii',4,8)==='ftyp'),'File content does not match media type')
  return transaction(async()=>{
    const claimed=await sql()`delete from socialagent.entries where kind='uploads' and id=${id} and scope=${scope} returning id`
    check(claimed.length,'Upload already processed')
    const {expires,...media}=m
    await save('media',media)
    return {id}
  })
}
export async function clearUploads(){
  for(const {body} of await sql()`select body from socialagent.entries where kind='uploads' and (body->>'expires')::bigint < ${Date.now()} limit 100`){
    if(!await sql()`select id from socialagent.entries where kind='media' and id=${body.id}`.then(rows=>rows.length))await deleteMedia(body)
    await remove('uploads',body.id)
  }
}
