import test from 'node:test';
import assert from 'node:assert/strict';
import {computeTax,formatInvoiceNumber,dueDate,dunningAction} from '../packages/domain/invoicing.ts';
test('tax is exact half-up integer arithmetic',()=>{
 assert.equal(computeTax(1000n,2000),200n);assert.equal(computeTax(1n,5000),1n);assert.equal(computeTax(1n,4999),0n);assert.equal(computeTax(333n,2000),67n);assert.equal(computeTax(0n,2000),0n);assert.equal(computeTax(999999999999n,0),0n);
 assert.throws(()=>computeTax(1n,-1),/invalid_tax/);assert.throws(()=>computeTax(1n,10001),/invalid_tax/);assert.throws(()=>computeTax(-1n,1),/invalid_tax/);
});
test('invoice numbers and due dates',()=>{
 assert.equal(formatInvoiceNumber('PF',42n,new Date('2026-03-01T00:00:00Z')),'PF-2026-000042');assert.throws(()=>formatInvoiceNumber('pf',1n,new Date()),/invalid_invoice_number/);assert.throws(()=>formatInvoiceNumber('PF',0n,new Date()),/invalid_invoice_number/);
 assert.equal(dueDate(new Date('2026-01-01T00:00:00Z'),14).toISOString(),'2026-01-15T00:00:00.000Z');assert.throws(()=>dueDate(new Date(),121),/invalid_terms/);
});
test('dunning decisions',()=>{
 const due=new Date('2026-01-10T00:00:00Z'),day=86400000;
 assert.equal(dunningAction(new Date(due.getTime()-day),due,'issued',{graceDays:7,autoSuspend:true}),'none');
 assert.equal(dunningAction(new Date(due.getTime()+day),due,'issued',{graceDays:7,autoSuspend:true}),'mark_past_due');
 assert.equal(dunningAction(new Date(due.getTime()+day),due,'past_due',{graceDays:7,autoSuspend:true}),'none');
 assert.equal(dunningAction(new Date(due.getTime()+8*day),due,'past_due',{graceDays:7,autoSuspend:true}),'suspend');
 assert.equal(dunningAction(new Date(due.getTime()+8*day),due,'past_due',{graceDays:7,autoSuspend:false}),'none');
 assert.equal(dunningAction(new Date(due.getTime()+99*day),due,'paid',{graceDays:0,autoSuspend:true}),'none');
});
