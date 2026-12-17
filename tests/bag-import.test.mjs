import test from 'node:test';
import assert from 'node:assert/strict';
import {buildBagProducts} from '../electronics-model.mjs';

test('incomplete bag codes cannot interrupt other inventory feeds',()=>{
 const rows=['not valid','TX-BAG-001','BBYD-082'].map(sku=>({sku,name:'Tote',stock:'19',price_catalog:'99'}));
 assert.deepEqual(buildBagProducts(rows,'catalog').map(p=>p.id),['TX-BAG-001','BAG-BBYD-082']);
});
