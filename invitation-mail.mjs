import nodemailer from 'nodemailer'
import {base,check,get,open,save,seal} from './store.mjs'

const sender='socialagentteam@gmail.com'
const key='founder-gmail'
const transport=pass=>nodemailer.createTransport({
  host:'smtp.gmail.com',port:465,secure:true,auth:{user:sender,pass},
  connectionTimeout:10000,greetingTimeout:10000,socketTimeout:20000
})

export async function connectGmail(value){
  const password=typeof value==='string'?value.replaceAll(' ',''):''
  check(/^[a-zA-Z0-9]{16}$/.test(password),'Enter the 16-character Google App Password.')
  try{await transport(password).verify()}
  catch{check(false,'Gmail connection failed. Check the App Password for '+sender,502)}
  await save('mailSettings',{id:key,password:seal(password,key)})
  return {}
}

export async function gmail(){
  const config=await get('mailSettings',key)
  return config?transport(open(config.password,key)):null
}

export function invitationMessage({name,email},code){
  check(/^[a-zA-Z0-9._%+'-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(email),'Check the recipient address.')
  return {
    from:{name:'SelaSend',address:sender},to:{address:email,name:''},
    envelope:{from:sender,to:[email]},
    subject:'Your invitation to try SelaSend',
    text:`Hi ${name.replace(/\s+/g,' ').trim()},

Thanks for joining the SelaSend waitlist. I’d like to invite you to try SelaSend free for 30 days. Your AI agents can draft social posts, and you decide what gets published.

Your invitation code
${code}

1. Open SelaSend at ${new URL('/index.html',base).href}
2. Select “Use invitation” and enter your code.
3. Sign up using ${email}, the same email address you used to join the waitlist.

Your code is tied to that email address and can be used once. Your 30-day trial starts when you create your account.

If you get stuck at the Vercel sign-in screen or have trouble redeeming your code, reply to this email and I’ll help you get set up.

Thanks,
The SelaSend Team`
  }
}
