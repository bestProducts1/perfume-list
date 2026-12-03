import {parseStock} from './combo-model.mjs?v=20261106-combos';

export function parseSellingPrice(value){
  if(typeof value==='number')return Number.isFinite(value)&&value>=0?value:'';
  const text=String(value??'').trim();
  if(!/^(?:USD\s*)?\$?\s*(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/i.test(text))return '';
  const amount=Number(text.replace(/USD|\$|,|\s/gi,''));
  return Number.isFinite(amount)&&amount>=0?amount:'';
}

// Both storefronts share physical inventory and metadata. Never borrow the
// sibling storefront's price when the selected price is missing or invalid.
export function buildElectronicsProducts(rows,siteId){
  if(!['catalog','perfume-list'].includes(siteId))throw Error('Unknown electronics storefront.');
  const priceField=siteId==='catalog'?'price_catalog':'price_perfume_list',seen=new Set(),products=[];
  for(const row of Array.isArray(rows)?rows:[]){
    const sku=String(row.sku||row.id||'').trim().toUpperCase(),name=String(row.name||'').trim();
    if(!sku||!name)continue;
    if(!/^[A-Z]+-EL-[A-Z0-9]+(?:[-_][A-Z0-9]+)*$/.test(sku))throw Error('Unexpected product in the electronics inventory.');
    const warehouse=sku.split('-')[0];
    if(row.warehouse&&String(row.warehouse).trim().toUpperCase().replace(/\s+WAREHOUSE$/,'')!==warehouse)throw Error('Electronics warehouse does not match its SKU.');
    if(seen.has(sku))throw Error('Duplicate electronics SKU.');seen.add(sku);
    const parsed=parseStock(row.stock),stock=Number.isFinite(parsed)?parsed:'';
    products.push({...row,id:sku,sku,name,brand:String(row.brand||'').trim(),warehouse,product_type:'electronics',price:parseSellingPrice(row[priceField]),stock,inventory:stock,stock_status:'',img:String(row.image_url||row.img||'').trim()});
  }
  return products;
}
