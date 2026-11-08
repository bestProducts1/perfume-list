import assert from 'node:assert/strict';
import test from 'node:test';
import {parseStock,physicalStock,orderStockLimit,selectProducts,isComingSoon,buildComboProducts,cartProductLimit,groupShoeProducts} from '../catalog-model.mjs';

const perfume=(stock,extra={})=>({id:'IL-B001',sku:'IL-B001',name:'Perfume',warehouse:'IL',price:40,stock,stock_status:'AVAILABLE',...extra});
const gift=(stock,extra={})=>perfume(stock,{id:'IL-LH-001',sku:'IL-LH-001',name:'Gift Set',...extra});
const shoe=(stock,size='40')=>perfume(stock,{id:`TX-XZ-04-${size}`,sku:`TX-XZ-04-${size}`,parent_sku:'TX-XZ-04',warehouse:'TX',size,name:'Shoe'});
const cart=(p,quantity)=>({name:p.id,warehouse:p.warehouse,quantity});
const combo=(parts,items='IL-B001*2+IL-B002*1')=>buildComboProducts([{sku:'IL-CB-001',name:'Duo',items,price_catalog:80,price_perfume_list:90}],parts,'catalog')[0];

test('strict stock parsing accepts complete decimal CSV numbers and rejects coercion or partial text',()=>{
 for(const [value,want] of [[0,0],[18,18],[19,19],[20,20],['19',19],[' 20 ',20],['19.0',19],['+19',19],['1.9e1',19],['1,000',1000],['19.5',19.5]])assert.equal(parseStock(value),want,String(value));
 for(const value of ['', ' ',undefined,null,'AVAILABLE','19abc','19 pcs','1,9','0x13','0b10011','19_000','NaN','Infinity',NaN,Infinity,-Infinity,-1,'-19','1e309',Number.MAX_SAFE_INTEGER+1,true,false,[19],{valueOf:()=>19}])assert.ok(Number.isNaN(parseStock(value)),String(value));
});

for(const [kind,make,category] of [['perfume',perfume,'All'],['gift set',gift,'GiftSets'],['shoe 40',s=>shoe(s,'40'),'Shoes'],['shoe 41',s=>shoe(s,'41'),'Shoes']]){
 test(`${kind}: display and purchase use the same stock threshold without an AVAILABLE bypass`,()=>{
  for(const [value,limit] of [[18,0],[19,19],[20,20],[0,0],['',0],[undefined,0],[null,0],['AVAILABLE',0],['19abc',0],['0x13',0],[NaN,0],[Infinity,0],[-1,0],['19',19],['20.0',20],[' 19 ',19],['1.9e1',19],['19.5',19]]){
   const p=make(value);assert.equal(orderStockLimit(p),limit,`${kind}: ${String(value)}`);
   assert.equal(selectProducts([p],{category}).length,limit?1:0,`${kind} filter: ${String(value)}`);
  }
 });
}

test('an explicit blank or invalid stock cannot fall back to a stale inventory alias',()=>{
 for(const value of ['',undefined,null,'19abc','AVAILABLE',NaN])assert.equal(orderStockLimit(perfume(value,{inventory:999})),0);
 const legacy={...perfume(),inventory:'19'};delete legacy.stock;
 assert.equal(physicalStock(legacy),19);assert.equal(orderStockLimit(legacy),19);
 delete legacy.inventory;assert.equal(orderStockLimit(legacy),0);
});

test('all shoe sizes retain their labels while only stock 19 and 20 sizes are selectable',()=>{
 const variants=[shoe(18,'40'),shoe('19','41'),shoe(20,'42'),shoe(0,'43'),shoe('','44'),shoe('AVAILABLE','45'),shoe('19abc','46')];
 const available=selectProducts(variants,{category:'Shoes'});assert.deepEqual(available.map(p=>p.size),['41','42']);
 const group=groupShoeProducts(available,variants)[0];assert.equal(group.variants.length,7);
 assert.deepEqual(group.variants.map(orderStockLimit),[0,19,20,0,0,0,0]);
});

test('coming-soon handling cannot make low-stock shoe sizes purchasable',()=>{
 assert.equal(isComingSoon({...shoe(18),coming_soon_weight:1}),true);
 assert.equal(orderStockLimit({...shoe(18),coming_soon_weight:1}),0);
 assert.equal(isComingSoon({...shoe(19),coming_soon_weight:1}),false);
 assert.equal(orderStockLimit({...shoe(19),coming_soon_weight:1}),19);
});

test('combo components require valid numeric stock >=19 even with AVAILABLE and a stale inventory value',()=>{
 for(const value of [18,0,'',undefined,null,'AVAILABLE','19abc','0x13',NaN,Infinity,-1]){
  const parts=[perfume(value,{inventory:999}),perfume(40,{id:'IL-B002'})],p=combo(parts);
  assert.equal(orderStockLimit(p),0,String(value));assert.equal(selectProducts([p],{category:'Combo'}).length,0);
 }
 const p=combo([perfume('19'),perfume('20',{id:'IL-B002'})]);
 assert.equal(orderStockLimit(p),9);assert.equal(selectProducts([p],{category:'Combo'}).length,1);
});

test('stock 19 is a sale gate, not a minimum order or a reserve held back from single or combo purchases',()=>{
 const parts=[perfume(19),perfume(19,{id:'IL-B002'})],p=combo(parts),all=[...parts,p];
 assert.equal(cartProductLimit(parts[0],[],all),19);assert.equal(cartProductLimit(p,[],all),9);
 assert.equal(cartProductLimit(parts[0],[cart(p,9)],all),1);
 assert.equal(cartProductLimit(p,[cart(parts[0],1)],all),9);
 assert.equal(cartProductLimit(p,[cart(parts[0],2)],all),8);
 assert.equal(cartProductLimit(p,[cart(parts[0],19)],all),0);
 assert.equal(cartProductLimit(parts[0],[cart(p,9),cart(parts[0],1)],all),1);
});

test('overlapping combos and standalone products share their exact physical component stock',()=>{
 const parts=[perfume(19),perfume(20,{id:'IL-B002'})],p=combo(parts),second={...combo(parts,'IL-B001*1+IL-B002*1'),id:'IL-CB-002',sku:'IL-CB-002'},all=[...parts,p,second];
 assert.equal(cartProductLimit(second,[cart(p,9)],all),1);
 assert.equal(cartProductLimit(second,[cart(p,9),cart(parts[0],1)],all),0);
 assert.equal(cartProductLimit(parts[1],[cart(p,9),cart(second,1)],all),10);
});
