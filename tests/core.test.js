import test from 'node:test';
import assert from 'node:assert/strict';
import {calculate,csv,plan} from '../src/core.js';
for(const n of [2,3,5,10,14,20]){
 test(n+'人・均等／一部負担・送金後の増減',()=>{
  const ids=Array.from({length:n},(_,i)=>'p'+i), names=Object.fromEntries(ids.map(x=>[x,x]));
  const expense=(payer,amount,targets)=>({payer,amount,targets,category:'食費'});
  const expenses=[expense(ids[0],50001,ids),expense(ids[1],3000,[ids[0]]),expense(ids[1],12001,ids.slice(1,4))];
  const first=calculate(names,expenses,[]);
  const partial=first.plan.slice(0,1);
  for(const changes of [expenses,[...expenses,expense(ids[1],19,ids)],expenses.slice(1),[{...expenses[0],amount:53000},...expenses.slice(1)]]){
   const r=calculate(names,changes,partial), balances=Object.values(r.rows);
   assert.equal(balances.reduce((s,x)=>s+x.share,0),r.total);
   assert.equal(balances.reduce((s,x)=>s+x.balance,0),0);
   assert.ok(Object.values(calculate(names,changes,[...partial,...r.plan]).rows).every(x=>!x.balance));
  }
  assert.deepEqual(calculate({...names,new:'新規'},expenses.map(e=>({...e,targets:[...e.targets].reverse()})),[]).rows.p0,first.rows.p0);
 });
}
test('相殺グループが二つある場合の最小回数',()=>{
 const rows=Object.fromEntries([8,7,-5,-3,-7].map((balance,i)=>[i,{balance}]));
 assert.equal(plan(rows).length,3);
});
test('Excel CSV',()=>assert.equal(csv([['=1','あ,"い',-3]]),'\uFEFF"\'=1","あ,""い","-3"'));
