import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import Stripe from 'stripe'
const folder=mkdtempSync(tmpdir()+'/sa-billing-')
Object.assign(process.env,{DATA_DIR:folder,BASE_URL:'http://127.0.0.1:4187',STRIPE_SECRET_KEY:'sk_test_local',STRIPE_WEBHOOK_SECRET:'local_fixture',PRICE_INDIE:'price_one',PRICE_PRO:'price_two',PRICE_AGENCY:'price_three'})
const {webhook,billing,billingEnabled}=await import('./billing.mjs')
const {save,need,seal,open}=await import('./store.mjs')
test('billing requires signed event and current subscription from Stripe',async t=>{
 t.after(()=>rmSync(folder,{force:true,recursive:true}))
 assert.ok(billingEnabled)
 await assert.rejects(billing({demo:true},'Pro'))
 const user=save('users',{plan:'Free',email:'fixture@example.org'})
 save('customers',{id:'cus_test',userId:user.id})
 const body=JSON.stringify({id:'evt_1',object:'event',type:'customer.subscription.updated',data:{object:{customer:'cus_test'}}})
 await assert.rejects(webhook(Buffer.from(body),'invalid'))
 const sig=Stripe.webhooks.generateTestHeaderString({payload:body,secret:'local_fixture'})
 let status='active'
 t.mock.method(Stripe.resources.Subscriptions.prototype,'list',async()=>({data:[{status,items:{data:[{price:{id:'price_two'}}]}}]}))
 await webhook(Buffer.from(body),sig)
 assert.equal(need('users',user.id).plan,'Pro')
 status='canceled'
 await webhook(Buffer.from(body),sig)
 assert.equal(need('users',user.id).plan,'Free')
})
test('stored credentials use authenticated encryption bound to account',()=>{
 const token={accessToken:'fake-test-value'}
 const box=seal(token,'account-one')
 assert.deepEqual(open(box,'account-one'),token)
 assert.throws(()=>open(box,'account-two'))
})
