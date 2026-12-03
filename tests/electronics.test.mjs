import test from 'node:test';
import assert from 'node:assert/strict';
import {isElectronics,isGiftSet,productIdentity,productSpec,selectProducts,orderStockLimit,getOrderSummary} from '../catalog-model.mjs';
const device=(extra={})=>({id:'TX-EL-C6-BLACK',name:'JBL Charge 6 black',brand:'JBL',warehouse:'TX',stock:19,price:59,ml:'',...extra});
test('electronics classify by canonical SKU, product identity or trimmed brand without misclassifying perfume names',()=>{
 for(const p of [device(),device({brand:'Other'}),device({id:'TX-ITEM',brand:' Apple '}),device({id:'TX-ITEM',brand:'DYSON'}),device({id:'TX-ITEM',brand:'Other',product_type:'electronics'})])assert.equal(isElectronics(p),true);
 assert.equal(isElectronics({id:'IL-B001',brand:'Creed',name:'Apple and citrus fragrance'}),false);assert.equal(isGiftSet(device({name:'Dyson gift set'})),false);assert.deepEqual(productIdentity(device()),{product_type:'electronics'});assert.equal(productSpec(device({ml:'128'})),'128');
});
test('electronics use the same strict physical stock threshold and stay outside gender and gift categories',()=>{
 for(const [stock,limit] of [[18,0],[19,19],[20,20],['19',19],['',0],['19abc',0],[undefined,0]]){const p=device({stock,stock_status:'AVAILABLE'});assert.equal(orderStockLimit(p),limit);assert.equal(selectProducts([p],{category:'Electronics'}).length,limit?1:0);}
 for(const category of ['Men','Women','Unisex','GiftSets','Shoes','Combo'])assert.equal(selectProducts([device({target:'Unisex',name:'JBL gift set'})],{category}).length,0);
 assert.equal(selectProducts([device()],{category:'All'}).length,1);
});
test('electronics support warehouse brand and suitable price filters without fragrance-only filters',()=>{
 const rows=[device({brand:'Apple',price:24}),device({id:'TX-EL-2',price:59}),device({id:'TX-EL-3',brand:'Dyson',price:199})];
 assert.equal(selectProducts(rows,{category:'Electronics',season:'Fall / Winter',occasion:'Office'}).length,3);
 for(const priceRange of ['under50','50to100','over100'])assert.equal(selectProducts(rows,{category:'Electronics',priceRange}).length,1);
 assert.equal(selectProducts(rows,{category:'Electronics',brand:'dyson',warehouse:'TX'}).length,1);assert.equal(selectProducts(rows,{category:'Electronics',warehouse:'IL'}).length,0);
});
test('perfumes and electronics share tier quantities and eligible amount while shoes gift sets and combos remain full price',()=>{
 const p=device(),perfume={...device(),id:'IL-B001',brand:'Creed',warehouse:'IL',name:'Perfume',price:40};
 const cart=[{name:p.id,warehouse:'TX',quantity:2,price:59,...productIdentity(p)},{name:perfume.id,warehouse:'IL',quantity:1,price:40},{name:'TX-XZ-01-40',warehouse:'TX',quantity:1,price:100,product_type:'shoe'},{name:'TX-LH-1',warehouse:'TX',quantity:1,price:50,product_type:'set'},{name:'TX-CB-001',warehouse:'TX',quantity:1,price:80,product_type:'combo'}];
 const total=getOrderSummary(cart,[{min:3,max:3,percent:.1}],[p,perfume]);assert.equal(total.discountQty,3);assert.equal(total.discountSubtotal,158);assert.equal(total.discountAmount,15.8);assert.equal(total.fullPriceQty,3);assert.equal(total.fullPriceSubtotal,230);
});
