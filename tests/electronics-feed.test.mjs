import test from 'node:test';
import assert from 'node:assert/strict';
import {buildElectronicsProducts} from '../electronics-model.mjs';
import {orderStockLimit,getOrderSummary} from '../catalog-model.mjs';
const row=(extra={})=>({sku:'TX-EL-C6-BLACK',brand:'JBL',name:'JBL Charge 6 black',price_catalog:'59.00',price_perfume_list:'69.00',stock:'19',image_url:'photo.webp',sku2:'C6 black',...extra});
test('one electronics sheet preserves metadata and shared inventory with independent storefront prices',()=>{
 const a=buildElectronicsProducts([row()],'catalog')[0],b=buildElectronicsProducts([row()],'perfume-list')[0];assert.equal(a.price,59);assert.equal(b.price,69);assert.equal(a.stock,19);assert.equal(b.stock,19);assert.equal(a.warehouse,'TX');assert.equal(a.sku2,'C6 black');assert.equal(a.product_type,'electronics');
});
test('missing zero invalid or currency-formatted electronic prices never fall back across sites',()=>{
 for(const value of ['',undefined,'bad','59abc','0x13']){const a=buildElectronicsProducts([row({price_catalog:value})],'catalog')[0];assert.equal(a.price,'');assert.equal(orderStockLimit(a),0);}
 assert.equal(buildElectronicsProducts([row({price_catalog:'$1,099.50'})],'catalog')[0].price,1099.5);assert.equal(orderStockLimit(buildElectronicsProducts([row({price_catalog:'0'})],'catalog')[0]),0);
});
test('shared electronics inventory retains strict stock 18 19 20 and never trusts AVAILABLE or stale aliases',()=>{
 for(const [stock,limit] of [[18,0],[19,19],[20,20],['19',19],['19abc',0],['',0],[undefined,0],['AVAILABLE',0]])for(const site of ['catalog','perfume-list']){const p=buildElectronicsProducts([row({stock,inventory:999,stock_status:'AVAILABLE'})],site)[0];assert.equal(orderStockLimit(p),limit);}
});
test('electronics sheet rejects duplicate normalized SKUs wrong warehouses and other product types',()=>{
 assert.throws(()=>buildElectronicsProducts([row(),row({sku:'tx-el-c6-black'})],'catalog'),/Duplicate/);assert.throws(()=>buildElectronicsProducts([row({warehouse:'IL'})],'catalog'),/warehouse/);assert.throws(()=>buildElectronicsProducts([row({sku:'TX-A001'})],'catalog'),/Unexpected/);assert.throws(()=>buildElectronicsProducts([row()],'other'),/Unknown/);
});
test('empty and incomplete electronics draft rows stay unpublished',()=>{assert.deepEqual(buildElectronicsProducts([{sku:'TX-EL-NEW',name:''},{}],'catalog'),[]);});
test('electronics from shared feed participate in existing tiers without changing other full-price rules',()=>{const p=buildElectronicsProducts([row({stock:'40'})],'catalog')[0];const summary=getOrderSummary([{name:p.id,warehouse:'TX',price:p.price,quantity:11}],[{min:11,max:20,percent:.035}],[p]);assert.equal(summary.discountQty,11);assert.equal(summary.totalAmount,626.28);});
