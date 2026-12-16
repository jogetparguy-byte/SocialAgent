import Stripe from 'stripe'
import {base,check,get,save,need} from './store.mjs'
const env=process.env
const stripe=env.STRIPE_SECRET_KEY?new Stripe(env.STRIPE_SECRET_KEY):null
const prices={Indie:env.PRICE_INDIE,Pro:env.PRICE_PRO,Agency:env.PRICE_AGENCY}
export const billingEnabled=Boolean(stripe&&env.STRIPE_WEBHOOK_SECRET&&Object.values(prices).every(Boolean))
export async function billing(user,plan){
  check(!user.demo&&billingEnabled,'Billing is disabled')
  if(!user.customer){
    const customer=await stripe.customers.create({metadata:{user:user.id}},{idempotencyKey:'customer-'+user.id})
    user=await save('users',{...await need('users',user.id),customer:customer.id})
    await save('customers',{id:customer.id,userId:user.id})
  }
  if(user.plan!=='Free'||!plan){
    const portal=await stripe.billingPortal.sessions.create({customer:user.customer,return_url:base})
    return {url:portal.url}
  }
  check(Object.hasOwn(prices,plan),'Choose a paid plan')
  const checkout=await stripe.checkout.sessions.create({customer:user.customer,mode:'subscription',line_items:[{price:prices[plan],quantity:1}],success_url:base+'/?billing=success',cancel_url:base+'/?billing=cancelled'},
    {idempotencyKey:'checkout-'+user.id+'-'+plan+'-'+Math.floor(Date.now()/900000)})
  return {url:checkout.url}
}
export async function webhook(body,sig){
  check(billingEnabled,'Billing disabled',404)
  let event
  try{event=stripe.webhooks.constructEvent(body,sig,env.STRIPE_WEBHOOK_SECRET)}catch{check(false,'Signature rejected')}
  if(!event.type.startsWith('customer.subscription.'))return
  const customer=event.data.object.customer
  const mapping=await get('customers',customer)
  if(!mapping)return
  const subscriptions=await stripe.subscriptions.list({customer,status:'all',limit:100})
  const active=subscriptions.data.filter(s=>['active','trialing'].includes(s.status))
  const plan=Object.keys(prices).reverse().find(p=>active.some(s=>s.items.data.some(i=>i.price.id===prices[p])))
  await save('users',{...await need('users',mapping.userId),plan:plan||'Free'})
}
