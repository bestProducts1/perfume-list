import {isBag,buildBagProducts,buildElectronicsProducts,parseSellingPrice,parseStock,isElectronics,isCombo,buildComboProducts,cartProductLimit,selectProducts,isGiftSet,productIdentity,productSpec,orderStockLimit,shoeFamily,groupShoeProducts,isShoe,seasonLabel,productOccasions,isComingSoon,formatSize,getOrderSummary,normalizeText,validateOrderQuantity,getWarehouseSummaries} from './catalog-model.mjs?v=20261217-bags3';

window.CatalogProductPolicy={isBag,bags:buildBagProducts,price:parseSellingPrice,electronics:buildElectronicsProducts,parseStock,isElectronics,isCombo,combos:buildComboProducts,cartLimit:cartProductLimit,summary:getOrderSummary,stockLimit:orderStockLimit,identity:productIdentity,spec:productSpec};

const $ = (id) => document.getElementById(id);
const cents = (value) => Math.round((Number(value || 0) + Number.EPSILON) * 100);
const money = (value) => `$${(cents(value) / 100).toFixed(2)}`;
const esc = (value) => String(value ?? '').replace(/[&<>"']/g,(char)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const icon = (name) => `<i class="ti ti-${name}" aria-hidden="true"></i>`;
const normalizeWarehouse = (value) => String(value || '').toUpperCase().trim().replace(/\s+WAREHOUSE$/,'').trim();
const stockKey = (product) => window.cartStockKey(product.id,product.warehouse);
const tierSchedule = CATALOG_DISCOUNT_TIERS;
const storefront = window.STOREFRONT_CONFIG;
const shippingNote = storefront.freeShipping ? 'Free shipping on every order.' : 'Product total excludes shipping.';
const layoutKey = `bestProducts1${storefront.siteId}LayoutV1`;
const categoryNames = {All:'All',Men:'Men',Women:'Women',Unisex:'Unisex',GiftSets:'Gift sets',HotSelling:'Best sellers',NewArrival:'New arrivals',ComingSoon:'Coming soon',Shoes:'Shoes',Combo:'Combo',Electronics:'Electronics',Bags:'Bags'};
const defaults = {category:'All',warehouse:'all',brand:'all',priceRange:'any',sort:'popular',query:'',stockOnly:true,season:'all',occasion:'all'};
const state = {filters:{...defaults},view:'grid',limit:24,detailId:null,shoeSelected:null,checking:false,confirm:null,loaded:false};
try {state.view=localStorage.getItem(layoutKey)==='list'?'list':'grid';} catch {}
let cartEntryHandled=false;
let skuInquiryEntryHandled=false;
let toastTimer;
let queryTimer;
let loadTimer;
let renderedCartSignature;
const returnFocus=new WeakMap();
const dialogStack=[];
const feedbackTimers=new WeakMap();
const feedbackAnimations=new WeakMap();
const quantityDrafts=new WeakMap();

function captureFocus(root){
  const element=document.activeElement;
  if(!root.contains(element)||!element.dataset.action)return null;
  const marker={action:element.dataset.action,id:element.dataset.id,index:element.dataset.index};
  if(element.dataset.action==='set-quantity'){
    marker.selectionStart=element.selectionStart;marker.selectionEnd=element.selectionEnd;
    const draft=quantityDrafts.get(element);
    if(draft?.editing){marker.draft={...draft};marker.value=element.value;}
  }
  return marker;
}

function restoreFocus(root,marker){
  if(!marker)return;
  const controls=[...root.querySelectorAll('[data-action]')];
  const sameItem=el=>el.dataset.id===marker.id&&el.dataset.index===marker.index;
  const quantityActions=['add','product-plus','product-minus'];
  const replacement=controls.find(el=>sameItem(el)&&el.dataset.action===marker.action&&!el.disabled)
    ||controls.find(el=>sameItem(el)&&quantityActions.includes(marker.action)&&el.dataset.action==='product-plus'&&!el.disabled)
    ||controls.find(el=>sameItem(el)&&quantityActions.includes(marker.action)&&quantityActions.includes(el.dataset.action)&&!el.disabled)
    ||controls.find(el=>sameItem(el)&&!el.disabled)
    ||controls.find(el=>!el.disabled);
  if(!replacement)return;
  if(replacement.dataset.action==='set-quantity'&&marker.draft){
    replacement.value=marker.value;quantityDrafts.set(replacement,{...marker.draft,selectOnClick:false});
  }
  if(document.activeElement!==replacement)replacement.focus({preventScroll:true});
  if(replacement.dataset.action==='set-quantity'&&Number.isInteger(marker.selectionStart))replacement.setSelectionRange?.(marker.selectionStart,marker.selectionEnd);
}

function readCart(){return window.readStoredCart();}
function saveCart(cart){window.writeStoredCart(cart);updateOrderUI();}
function products(){return window.perfumeDB || [];}
function getProduct(reference){return products().find(p=>stockKey(p)===reference)||products().find(p=>String(p.id)===String(reference));}
function quantityInCart(product){const keys=new Set((product.variants||[product]).map(stockKey));return readCart().filter(item=>keys.has(window.cartStockKey(item.name,item.warehouse))).reduce((sum,item)=>sum+(Number(item.quantity)||0),0);}
function quantityForReference(reference,cart=readCart()){return cart.filter(item=>window.cartStockKey(item.name,item.warehouse)===reference).reduce((sum,item)=>sum+(Number(item.quantity)||0),0);}
function remainingStock(product){return Math.max(0,cartProductLimit(product,readCart(),products())-quantityInCart(product));}

function importPendingSkuInquiry(){
  // SKU hands off quantities or an explicit clear once per page load. Renders and storage
  // notifications must never restore items that the user edited or cleared.
  if(skuInquiryEntryHandled)return;
  skuInquiryEntryHandled=true;
  if(state.checking||!window.SkuInquirySync)return;
  let payload,receiptKey,previousReceipt,previousCart;
  try{
    payload=window.SkuInquirySync.read();
    if(!payload)return;
    receiptKey=window.SkuInquirySync.receiptKey(storefront.siteId);
    previousReceipt=localStorage.getItem(receiptKey);
    if(previousReceipt===payload.revision)return;
    previousCart=localStorage.getItem(CART_STORAGE_KEY);
  }catch{
    showToast('The SKU list could not be read. Your order was not changed.');
    return;
  }
  const clearRequested=payload.action==='clear';
  const ownProducts=new Map(products().map(product=>[stockKey(product),product]));
  const imported=[],notices=[];
  for(const requested of payload.items){
    const product=ownProducts.get(window.cartStockKey(requested.sku,requested.warehouse));
    if(!product){notices.push(`${requested.sku} (${requested.warehouse}): not listed in this warehouse.`);continue;}
    if(isComingSoon(product)){notices.push(`${requested.sku} (${requested.warehouse}): arriving soon, not added.`);continue;}
    if(!Number.isFinite(Number(product.price))||Number(product.price)<=0){notices.push(`${requested.sku} (${requested.warehouse}): price pending, not added.`);continue;}
    const limit=cartProductLimit(product,readCart(),products());
    if(limit<=0){notices.push(`${requested.sku} (${requested.warehouse}): unavailable, not added.`);continue;}
    const quantity=Math.min(requested.quantity,limit);
    if(quantity<requested.quantity)notices.push(`${requested.sku} (${requested.warehouse}): ${requested.quantity} requested, ${quantity} added (available stock).`);
    // Import no commercial data from SKU: every quote and product detail belongs
    // to this storefront's own table and its selected warehouse.
    imported.push({...productIdentity(product),name:product.id,caption:`${product.id} - ${product.name}`,warehouse:product.warehouse,brand:product.brand,price:Number(product.price),ml:String(product.ml||''),img:product.img,quantity});
  }
  const reconciled=window.reconcileCart(imported,products());
  imported.splice(0,imported.length,...reconciled.items);notices.push(...reconciled.changes);
  const serialized=JSON.stringify(imported);
  let cartWritten=false;
  try{
    // An explicit SKU clear can empty this scoped order. A wholly unmatched
    // handoff must not destroy an existing order. Remember
    // its revision so the same warning does not repeat on each refresh.
    if(clearRequested||imported.length){localStorage.setItem(CART_STORAGE_KEY,serialized);cartWritten=true;}
    localStorage.setItem(receiptKey,payload.revision);
  }catch{
    // localStorage has no transaction. Restore the original raw cart if writing
    // the receipt fails, without overwriting a newer change from another tab.
    let restored=!cartWritten;
    if(cartWritten){
      try{
        if(localStorage.getItem(CART_STORAGE_KEY)===serialized){
          if(previousCart===null)localStorage.removeItem(CART_STORAGE_KEY);
          else localStorage.setItem(CART_STORAGE_KEY,previousCart);
          restored=true;
        }
      }catch{}
    }
    try{
      if(localStorage.getItem(receiptKey)===payload.revision){
        if(previousReceipt===null)localStorage.removeItem(receiptKey);
        else localStorage.setItem(receiptKey,previousReceipt);
      }
    }catch{}
    const message=restored?'The SKU list could not be saved. Your previous order was kept. Refresh to retry.':'The SKU list could not be saved completely. Review your order before checkout, then refresh to retry.';
    setValidation(message,'error');showToast(message);return;
  }
  const quantity=imported.reduce((sum,item)=>sum+item.quantity,0);
  const message=clearRequested?'Order cleared to match SKU.':imported.length?`Imported ${quantity} ${quantity===1?'pc':'pcs'} from SKU into this site’s order.`:'No SKU products could be added. Your existing order was kept.';
  setValidation([message,...notices].join('\n'),notices.length?'error':'ready');
  showToast(notices.length&&imported.length?`${message} Review the skipped items or quantity adjustments in your order.`:message);
}

function syncToastHost(){
  const host=dialogStack.filter(dialog=>dialog.open).at(-1)||document.body;
  const toast=$('toast');if(toast.parentElement!==host)host.append(toast);
  if(host===document.body){toast.style.left='';toast.style.bottom='';toast.style.maxWidth='';}
  else{
    const box=host.getBoundingClientRect();
    const actions=host.id==='product-dialog'&&window.matchMedia?.('(max-width:650px),(max-height:500px)').matches?host.querySelector('.detail-order-actions'):null;
    const bottom=Math.max(12,innerHeight-box.bottom+14,actions?innerHeight-actions.getBoundingClientRect().top+8:0);
    toast.style.left=(box.left+box.width/2)+'px';toast.style.bottom=bottom+'px';toast.style.maxWidth=Math.max(0,box.width-32)+'px';
  }
}

window.showToast = function(message){clearTimeout(toastTimer);syncToastHost();$('toast').textContent=message;$('toast').hidden=false;toastTimer=setTimeout(()=>$('toast').hidden=true,2600);};

function emphasizeOrderControl(element,badge=false){
  if(!element||element.hidden)return;
  clearTimeout(feedbackTimers.get(element));element.classList.add('has-order-feedback');
  feedbackTimers.set(element,setTimeout(()=>element.classList.remove('has-order-feedback'),550));
  feedbackAnimations.get(element)?.cancel();
  if(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches)return;
  const animation=element.animate?.([{transform:'scale(1)'},{transform:badge?'scale(1.3)':'scale(1.025)'},{transform:'scale(1)'}],{duration:280,easing:'ease-out'});
  if(animation)feedbackAnimations.set(element,animation);
}

function showQuantityFeedback(product,delta,quantity,{direct=false}={}){
  if(delta>0){
    showToast(direct?`Quantity set · ${product.id} now ${quantity} in your order`:`Added ${delta} · ${product.id} now ${quantity} in your order`);
    const reference=stockKey(product);
    document.querySelectorAll('.quantity-stepper[data-stock-key]').forEach(element=>{if(element.dataset.stockKey===reference)emphasizeOrderControl(element);});
    emphasizeOrderControl($('cart-count'),true);
  }else showToast(quantity>0?`${direct?'Quantity set':'Updated'} · ${product.id} now ${quantity} in your order`:`${product.id} removed from your order`);
}

function quantityInputHtml(reference,label,amount){
  return `<input class="quantity-input" type="text" inputmode="numeric" autocomplete="off" data-action="set-quantity" data-id="${esc(reference)}" value="${esc(amount)}" aria-label="Quantity in your order for ${esc(label)}" title="Click to enter total quantity" ${state.checking?'disabled':''}>`;
}

function stepper(product){
  const amount=quantityInCart(product);
  return `<div class="quantity-stepper" data-stock-key="${esc(stockKey(product))}" aria-label="Order quantity for ${esc(product.name)}"><button type="button" data-action="product-minus" data-id="${esc(stockKey(product))}" aria-label="Decrease ${esc(product.name)} quantity in your order" ${state.checking?'disabled':''}>−</button>${quantityInputHtml(stockKey(product),product.name,amount)}<button type="button" data-action="product-plus" data-id="${esc(stockKey(product))}" aria-label="Increase ${esc(product.name)} quantity in your order" ${state.checking||amount>=cartProductLimit(product,readCart(),products())?'disabled':''}>+</button></div>`;
}

function hasActiveQuantityDraft(root){
  const input=document.activeElement;
  return input?.dataset?.action==='set-quantity'&&root.contains(input)&&quantityDrafts.get(input)?.editing;
}

function syncQuantityInput(input,amount){
  if(!input)return;
  const draft=quantityDrafts.get(input);
  if(!(document.activeElement===input&&draft?.editing))input.value=String(amount);
  input.disabled=state.checking;
}

function imageHtml(product,className=''){
  if(isCombo(product)&&!product.img)return `<span class="combo-mosaic">${(product.components||[]).slice(0,4).map(p=>p.img?`<img src="${esc(p.img)}" alt="${esc(p.name)}" loading="lazy" decoding="async">`:'').join('')}</span>`;
  if(!product.img) return `<span class="missing-image">Product photo unavailable</span>`;
  return `<img class="${className}" src="${esc(product.img)}" alt="${esc(product.name)}" loading="lazy" decoding="async">`;
}

function withShoeVariants(product){return isShoe(product)?groupShoeProducts([product],products())[0]:product;}
function selectedDetailProduct(product){return isShoe(product)&&state.shoeSelected?getProduct(state.shoeSelected)||product:product;}
function productActionsHtml(product){
  if(isShoe(product))return `<button type="button" class="add-button" data-action="open-product" data-id="${esc(stockKey(product))}">${(product.variants||[product]).some(p=>String(p.size||'').trim())?'Choose size':'Sizes pending'}</button>`;
  if(isComingSoon(product))return `<span class="soon-note">${icon('clock')}Arriving soon</span>`;
  if(quantityInCart(product))return stepper(product);
  return `<button type="button" class="add-button" data-action="add" data-id="${esc(stockKey(product))}" aria-label="Add ${esc(product.name)} to order" ${remainingStock(product)<=0||state.checking?'disabled':''}>${state.view==='list'?icon('shopping-cart'):'Add'}</button>`;
}

function syncQuantityStepper(element,product){
  const amount=quantityInCart(product);
  syncQuantityInput(element.querySelector('.quantity-input'),amount);
  element.querySelector('[data-action="product-minus"]').disabled=state.checking;
  element.querySelector('[data-action="product-plus"]').disabled=state.checking||amount>=cartProductLimit(product,readCart(),products());
}

function updateProductCards(){
  const root=$('products');
  const focus=captureFocus(root);
  const byKey=new Map(products().map(product=>[stockKey(product),product]));
  root.querySelectorAll('.product-card').forEach(card=>{
    const raw=byKey.get(card.dataset.stockKey);if(!raw)return;const product=withShoeVariants(raw);
    const actions=card.querySelector('.product-actions');
    const added=quantityInCart(product);
    const soon=isComingSoon(product);
    // Keep photos, titles and existing quantity buttons mounted during cart updates.
    if(isShoe(product)){card.querySelector('.in-order').textContent=added?`${added} in your order`:'';return;}
    const matches=soon?actions.querySelector('.soon-note'):added||hasActiveQuantityDraft(actions)?actions.querySelector('.quantity-stepper'):actions.querySelector('[data-action="add"]');
    if(!matches)actions.innerHTML=productActionsHtml(product);
    const quantity=actions.querySelector('.quantity-stepper');
    if(quantity)syncQuantityStepper(quantity,product);
    const add=actions.querySelector('[data-action="add"]');
    if(add)add.disabled=state.checking||remainingStock(product)<=0;
    card.querySelector('.in-order').textContent=added?`${added} in your order`:'';
  });
  restoreFocus(root,focus);
}

function scentCardHtml(product){
  const profile=String(product.scent_profile||'').trim();
  return !isShoe(product)&&!isBag(product)&&!isElectronics(product)&&profile?`<p class="product-scent" title="${esc(profile)}">${esc(profile)}</p>`:'';
}
function fragranceDetailHtml(product){
  if(isShoe(product)||isCombo(product)||isBag(product)||isElectronics(product))return '';
  const profile=String(product.scent_profile||'').trim(),season=seasonLabel(product.season),occasions=productOccasions(product);
  if(!profile&&!season&&!occasions.length)return '';
  return `<section class="fragrance-details" aria-label="Fragrance profile">${profile?`<div><h3>Scent profile</h3><p>${esc(profile)}</p></div>`:''}${season?`<div><h3>Season</h3><span class="fragrance-chip">${esc(season)}</span></div>`:''}${occasions.length?`<div><h3>Occasions</h3><div class="fragrance-chips">${occasions.map(value=>`<span class="fragrance-chip">${esc(value)}</span>`).join('')}</div></div>`:''}</section>`;
}
function productCard(product){
  const soon=isComingSoon(product);
  const added=quantityInCart(product);
  let label=soon?'Coming soon':Number(product.new_arrival_weight)>0?'New arrival':Number(product.hot_selling_weight)>0?'Best seller':'';
  return `<article class="product-card" data-product-id="${esc(product.id)}" data-stock-key="${esc(stockKey(product))}"><button class="product-photo" type="button" data-action="open-product" data-id="${esc(stockKey(product))}" aria-label="View ${esc(product.name)}">${imageHtml(product)}${label?`<span class="product-image-label ${soon?'soon':''}">${label}</span>`:''}</button><div class="product-info"><button class="product-title" type="button" data-action="open-product" data-id="${esc(stockKey(product))}"><span>${esc(product.name)}</span></button>${scentCardHtml(product)}<p class="product-size">${isCombo(product)?esc(productSpec(product)):isShoe(product)?'Shoes':isBag(product)?'Bags':isElectronics(product)?'Electronics':esc(formatSize(product.ml))}</p><div class="product-meta"><span class="sku">${esc(isShoe(product)?product.parent_sku||product.id:product.id)}</span><strong class="product-price">${Number(product.price)>0?money(product.price):'Price pending'}</strong></div><div class="product-actions">${productActionsHtml(product)}</div><p class="in-order">${added?`${added} in your order`:''}</p></div></article>`;
}

function renderProducts(){
  if(!state.loaded)return;
  document.body.classList.toggle('catalog-list-view',state.view==='list');
  const focus=captureFocus($('products'));
  const all=groupShoeProducts(selectProducts(products(),state.filters),products());
  const visible=all.slice(0,state.limit);
  $('products').className=`product-grid${state.view==='list'?' list-view':''}`;
  $('products').setAttribute('aria-busy','false');
  const noBags=state.filters.category==='Bags'&&!products().some(p=>isBag(p)&&orderStockLimit(p)>0);
  $('products').innerHTML=visible.length?visible.map(productCard).join(''):noBags?
    `<div class="empty-state">${icon('shopping-bag')}<h3>Bags coming soon</h3><button class="secondary-button" type="button" data-action="reset-filters">Shop all</button></div>`:
    `<div class="empty-state">${icon('search')}<h3>No products found</h3><p>Try another brand, warehouse or search.</p><button class="secondary-button" type="button" data-action="reset-filters">Clear filters</button></div>`;
  const noun=state.filters.category==='Combo'?'combos':state.filters.category==='Shoes'?'shoes':state.filters.category==='Bags'?'bags':'products';
  $('collection-title').textContent=state.filters.category==='Combo'?'Find your perfect combo':state.filters.category==='Shoes'?'Find your next pair':state.filters.category==='Bags'?'Explore bags':state.filters.category==='Electronics'?'Explore electronics':'Find your next favorite';
  $('fragrance-filters').hidden=['Shoes','Combo','Electronics','Bags'].includes(state.filters.category);
  $('results-count').textContent=`${all.length} ${noun}`;
  $('showing-count').textContent=all.length?`Showing ${visible.length} of ${all.length} ${noun}`:'';
  $('load-more').hidden=visible.length>=all.length;
  $('clear-search').hidden=!state.filters.query;
  document.querySelectorAll('[data-view]').forEach(el=>{const active=el.dataset.view===state.view;el.classList.toggle('active',active);el.setAttribute('aria-pressed',String(active));});
  document.querySelectorAll('#category-tabs [data-category]').forEach(el=>{const active=el.dataset.category===state.filters.category;el.classList.toggle('active',active);el.setAttribute('aria-pressed',String(active));});
  const active=[];
  if(state.filters.category!=='All')active.push(categoryNames[state.filters.category]);
  if(state.filters.warehouse!=='all')active.push(`${state.filters.warehouse} Warehouse`);
  if(state.filters.brand!=='all')active.push(state.filters.brand);
  if(state.filters.priceRange!=='any')active.push($('price-filter').selectedOptions[0].textContent);
  if(state.filters.season!=='all')active.push(state.filters.season);
  if(state.filters.occasion!=='all')active.push(state.filters.occasion);
  if(state.filters.query)active.push(`“${state.filters.query}”`);
  $('active-filters').hidden=!active.length;
  $('active-filter-text').textContent=active.join(' · ');
  restoreFocus($('products'),focus);
}

function populateFilters(){
  const available=selectProducts(products(),{...defaults,stockOnly:false});
  const warehouses=[...new Set(available.map(p=>normalizeWarehouse(p.warehouse)).filter(code=>code&&code!=="BAG"))].sort();
  $('warehouse-filter').innerHTML='<option value="all">All warehouses</option>'+warehouses.map(code=>`<option value="${esc(code)}">${esc(code)} Warehouse</option>`).join('');
  $('warehouse-filter').value=warehouses.includes(state.filters.warehouse)?state.filters.warehouse:'all';
  state.filters.warehouse=$('warehouse-filter').value;
  populateBrands();
  populateFragranceFilters();
  $('hero-count').textContent=`${products().length}+`;
}

function populateFragranceFilters(){
  const seasons=['Spring / Summer','Fall / Winter','Year-round'];
  const occasions=[...new Set(products().filter(p=>!isShoe(p)&&!isBag(p)&&!isElectronics(p)).flatMap(productOccasions))].sort((a,b)=>a.localeCompare(b));
  for(const [id,values] of [['season',seasons],['occasion',occasions]]){
    $(id+'-filter').innerHTML=`<option value="all">All ${id==='season'?'seasons':'occasions'}</option>`+values.map(value=>`<option value="${esc(value)}">${esc(value)}</option>`).join('');
    if(!values.includes(state.filters[id]))state.filters[id]='all';
    $(id+'-filter').value=state.filters[id];
  }
}
function populateBrands(){
  const all=selectProducts(products(),{...defaults,category:['Shoes','Combo','Electronics','Bags'].includes(state.filters.category)?state.filters.category:'All',warehouse:state.filters.warehouse,stockOnly:false});
  const brandNames=new Map();
  all.forEach(product=>[product.brand,...(product.components||[]).map(p=>p.brand)].forEach(value=>{const name=String(value||'').trim(),key=normalizeText(name);if(key&&!brandNames.has(key))brandNames.set(key,name);}));
  const brands=[...brandNames.values()].sort((a,b)=>a.localeCompare(b,'en',{sensitivity:'base'}));
  $('brand-filter').innerHTML='<option value="all">All brands</option>'+brands.map(brand=>`<option value="${esc(brand)}">${esc(brand)}</option>`).join('');
  if(!brands.includes(state.filters.brand))state.filters.brand='all';
  $('brand-filter').value=state.filters.brand;
}

window.renderHome=function(){
  if(!products().length)return;
  clearTimeout(loadTimer);state.loaded=true;importPendingSkuInquiry();populateFilters();renderProducts();updateOrderUI();
  if($('product-dialog').open){const product=getProduct(state.detailId);if(product)renderDetail(product);}
  if(!cartEntryHandled&&new URLSearchParams(window.location.search).get('cart')==='1'){cartEntryHandled=true;openCart();}
};

function showLoadError(){
  if(state.loaded)return;
  $('products').setAttribute('aria-busy','false');
  $('products').innerHTML=`<div class="empty-state">${icon('wifi-off')}<h3>The collection couldn’t load</h3><p>Please check your connection and try again.</p><button class="secondary-button" type="button" data-action="retry-data">Try again</button></div>`;
}

function resetFilters(){
  state.filters={...defaults};state.limit=24;
  $('search-input').value='';$('warehouse-filter').value='all';$('price-filter').value='any';$('sort-select').value='popular';$('stock-filter').checked=true;
  populateBrands();populateFragranceFilters();renderProducts();
  chooseCategory('All',false);
  document.dispatchEvent(new Event('catalog-filters-sync'));
}

function chooseCategory(category,scroll=true){
  if(!categoryNames[category])return;
  const type=value=>['Shoes','Electronics','Bags'].includes(value)?value:'fragrance';
  const switchType=type(state.filters.category)!==type(category);
  state.filters.category=category;state.limit=24;
  if(category==='Bags'){state.filters.warehouse='all';$('warehouse-filter').value='all';}
  if(switchType){state.filters.brand='all';state.filters.priceRange='any';$('price-filter').value='any';}
  if(['Shoes','Combo','Electronics','Bags'].includes(category)){state.filters.season='all';state.filters.occasion='all';state.filters.brand='all';}
  const priceOptions=['Electronics','Bags'].includes(category)?[['any','Any price'],['under50','Under $50'],['50to100','$50–$100'],['over100','Over $100']]:category==='Shoes'?[['any','Any price'],['under150','Under $150'],['150to200','$150–$200'],['over200','Over $200']]:[['any','Any price'],['under30','Under $30'],['30to40','$30–$40'],['over40','Over $40']];
  $('price-filter').innerHTML=priceOptions.map(([value,label])=>`<option value="${value}">${label}</option>`).join('');
  $('price-filter').value=state.filters.priceRange;
  populateBrands();populateFragranceFilters();
  document.dispatchEvent(new Event('catalog-filters-sync'));
  state.filters.stockOnly=category!=='ComingSoon';$('stock-filter').checked=state.filters.stockOnly;
  if($('menu-dialog').open)$('menu-dialog').close();
  renderProducts();
  if(scroll)$('catalog').scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
}

function updateProductQuantity(reference,delta){
  if(state.checking)return;
  const cart=readCart();const matches=item=>window.cartStockKey(item.name,item.warehouse)===reference;
  const existing=cart.find(matches);if(!existing)return;
  const quantity=cart.filter(matches).reduce((sum,item)=>sum+(Number(item.quantity)||0),0)+delta;
  const product=getProduct(reference);
  if(delta>0&&(!product||isComingSoon(product)||quantity>cartProductLimit(product,readCart(),products()))){showToast('You’ve reached the available stock for this warehouse.');return;}
  const next=cart.filter(item=>!matches(item)||item===existing);
  // Keep the saved price and size; quantity changes must not bypass checkout approval.
  if(quantity>0)existing.quantity=quantity;
  saveCart(quantity>0?next:next.filter(item=>!matches(item)));setValidation('');
  showQuantityFeedback(product||{id:existing.name,warehouse:existing.warehouse},delta,Math.max(0,quantity));
}

function setProductQuantity(reference,value){
  const cart=readCart();
  const matches=item=>window.cartStockKey(item.name,item.warehouse)===reference;
  const existing=cart.find(matches);
  const current=quantityForReference(reference,cart);
  const product=getProduct(reference);
  if(state.checking){showToast('Please wait while your order is being checked.');return false;}
  const result=validateOrderQuantity(value,cartProductLimit(product,readCart(),products()));
  if(!result.ok){
    showToast(result.reason==='stock'?`This warehouse allows up to ${result.limit} pcs. Your saved quantity was not changed.`:'Enter a whole number of 0 or more. Your saved quantity was not changed.');
    return false;
  }
  const quantity=result.quantity;
  if(quantity===current)return true;
  if(quantity===0){
    if(!existing)return true;
    const snapshot=JSON.stringify(cart.filter(matches));
    confirmAction('Remove this product?',`${existing.name} will be removed from your order.`, 'Remove item',()=>{
      if(state.checking){showToast('Please wait while your order is being checked.');return;}
      const latest=readCart();
      if(JSON.stringify(latest.filter(matches))!==snapshot){showToast('This item changed in another window. Review its quantity before removing it.');updateOrderUI();return;}
      saveCart(latest.filter(item=>!matches(item)));setValidation('');
      showQuantityFeedback(product||{id:existing.name,warehouse:existing.warehouse},-current,0);
    });
    return true;
  }
  if(!product||isComingSoon(product)){showToast('This product is not available to order yet.');return false;}
  // Preserve the latest saved commercial data. Editing a total is not approval
  // to replace its price, size or selected warehouse with the current feed.
  const next=cart.filter(item=>!matches(item)||item===existing);
  if(existing)existing.quantity=quantity;
  else next.push({...productIdentity(product),name:product.id,caption:`${product.id} - ${product.name}`,warehouse:product.warehouse,brand:product.brand,price:Number(product.price),ml:String(product.ml||''),img:product.img,quantity});
  saveCart(next);setValidation('');
  showQuantityFeedback(product,quantity-current,quantity,{direct:true});
  return true;
}

function resetQuantityDraft(input){
  const draft=quantityDrafts.get(input)||{};
  draft.dirty=false;draft.wasPresent=quantityForReference(input.dataset.id)>0;
  quantityDrafts.set(input,draft);
  input.value=String(quantityForReference(input.dataset.id));
}

function commitQuantityInput(input,{blur=false}={}){
  const draft=quantityDrafts.get(input)||{editing:document.activeElement===input,dirty:true,wasPresent:false};
  if(blur)draft.editing=false;
  quantityDrafts.set(input,draft);
  if(!draft.dirty){
    resetQuantityDraft(input);updateOrderUI();
    return;
  }
  const value=input.value;
  const current=quantityForReference(input.dataset.id);
  draft.dirty=false;
  if(draft.wasPresent&&current===0){
    draft.editing=false;resetQuantityDraft(input);updateOrderUI();
    showToast('This item was removed in another window. Add it again before setting a quantity.');return;
  }
  const product=getProduct(input.dataset.id);
  const validated=validateOrderQuantity(value,cartProductLimit(product,readCart(),products()));
  // A zero draft must not remain visible after cancelling the removal dialog.
  input.value=validated.ok&&validated.quantity>0?String(validated.quantity):String(current);
  if(validated.ok&&validated.quantity===0&&current>0){
    draft.editing=false;
    const parent=input.closest?.('.quantity-stepper')||input.parentElement;
    const minus=parent?.querySelector('[data-action="product-minus"]')||parent?.querySelector('[data-action="cart-minus"]');
    if(minus&&!minus.disabled)minus.focus({preventScroll:true});
    else input.blur?.();
  }
  const committed=setProductQuantity(input.dataset.id,value);
  if(!committed){resetQuantityDraft(input);updateOrderUI();}
}

function addToOrder(id){
  if(state.checking)return;
  const product=getProduct(id);if(!product)return;
  if(isComingSoon(product)){showToast('This product is arriving soon.');return;}
  if(quantityInCart(product)>0)return;
  if(!remainingStock(product)){showToast('Please check the available stock in this warehouse.');return;}
  const cart=readCart();const key=stockKey(product);const existing=cart.find(item=>window.cartStockKey(item.name,item.warehouse)===key);
  if(existing)return;
  cart.push({...productIdentity(product),name:product.id,caption:`${product.id} - ${product.name}`,warehouse:product.warehouse,brand:product.brand,price:Number(product.price),ml:String(product.ml||''),img:product.img,quantity:1});
  saveCart(cart);showQuantityFeedback(product,1,1);
}

function updateOrderUI(){
  const summary=getOrderSummary(readCart(),tierSchedule,products());
  $('cart-count').textContent=summary.qty;$('cart-count').hidden=!summary.qty;
  $('mobile-order-bar').hidden=!summary.qty;
  $('mobile-order-total').textContent=money(summary.totalAmount);
  $('mobile-order-quantity').textContent=`${summary.qty} ${summary.qty===1?'item':'items'} · ${storefront.freeShipping?'free shipping':'excl. shipping'}`;
  $('mobile-order-savings').hidden=summary.discountPercent<=0;
  $('mobile-order-savings').textContent=summary.discountPercent>0?`${window.formatDiscountPercent(summary.discountPercent)}% off${summary.fullPriceQty?' eligible items':''} · Saved ${money(summary.discountAmount)}`:'';
  document.body.classList.toggle('has-order',summary.qty>0);
  updateProductCards();
  if($('cart-dialog').open)renderCart();
  if($('product-dialog').open){const product=getProduct(state.detailId);if(product)updateDetailOrderActions(product);}
}

function detailOrderActionsHtml(product){
  if(isShoe(product)&&!state.shoeSelected){
    const sizes=withShoeVariants(product).variants.some(p=>String(p.size||'').trim());
    return `<button type="button" class="primary-button detail-add" disabled>${isComingSoon(product)?'Arriving soon':sizes?'Choose a size to add':'Sizes pending'}</button><p class="detail-note">Shoes are full price. ${sizes?'Select an available size above.':'Ordering will open when sizes are confirmed.'}</p>`;
  }
  const soon=isComingSoon(product);
  const added=quantityInCart(product);
  return `${soon?`<button type="button" class="primary-button detail-add" disabled>Arriving soon</button>`:added?`<div class="detail-quantity"><span>Quantity in order</span>${stepper(product)}</div><button type="button" class="primary-button detail-continue" data-action="close-product">Continue shopping ${icon('arrow-right')}</button>`:`<button type="button" class="primary-button detail-add" data-action="add" data-id="${esc(stockKey(product))}" ${remainingStock(product)<=0||state.checking?'disabled':''}>${icon('shopping-cart')}Add to order</button>`}<p class="detail-note">${soon?'This item will be available to order after it arrives.':`${isCombo(product)||isShoe(product)||isBag(product)||isGiftSet(product)?'Full price · No volume discount.':'Volume discounts apply to eligible perfumes and electronics.'} Shipping: ${esc(storefront.shippingLabel)}.`}</p>${added?`<p class="in-order">${added} in your order</p>`:''}`;
}

function updateDetailOrderActions(product){
  product=selectedDetailProduct(product);
  const root=$('product-detail');
  const actions=root.querySelector('.detail-order-actions');
  if(!actions){renderDetail(product);return;}
  const focus=captureFocus(root);
  const soon=isComingSoon(product);
  const added=quantityInCart(product);
  const add=actions.querySelector('.detail-add');
  const matches=soon?add&&!add.dataset.action:added||hasActiveQuantityDraft(actions)?actions.querySelector('.quantity-stepper'):add?.dataset.action==='add';
  if(!matches)actions.innerHTML=detailOrderActionsHtml(product);
  const quantity=actions.querySelector('.quantity-stepper');
  if(quantity)syncQuantityStepper(quantity,product);
  const addButton=actions.querySelector('[data-action="add"]');
  if(addButton)addButton.disabled=state.checking||remainingStock(product)<=0;
  const inOrder=actions.querySelector('.in-order');
  if(inOrder)inOrder.textContent=`${added} in your order`;
  restoreFocus(root,focus);
  syncToastHost();
}

function detailGenderHtml(product){
  if(isBag(product)||isElectronics(product))return '';
  const gender=normalizeText(product.gender||product.target);
  const label=['Men','Women','Unisex'].find(value=>normalizeText(value)===gender);
  if(!label)return '';
  const symbol={Men:'gender-male',Women:'gender-female',Unisex:'circles-relation'}[label];
  return `<span class="detail-gender" aria-label="For ${label}">${icon(symbol)}${label}</span>`;
}

function comboContentsHtml(product){
  if(!isCombo(product))return '';
  return `<section class="combo-contents" aria-label="Included in this combo"><h3>Included in this combo</h3>${product.components.map(p=>`<div class="combo-component"><img src="${esc(p.img)}" alt="" loading="lazy"><div><strong>${esc(p.name)}</strong><small>${esc(p.sku)} · ${esc(formatSize(p.ml))}</small></div><span>× ${p.quantity}</span></div>`).join('')}</section>`;
}
function shoeSizesHtml(product){
  if(!isShoe(product))return '';
  const variants=withShoeVariants(product).variants.filter(p=>String(p.size||'').trim());
  return `<section class="shoe-sizes" aria-label="Choose shoe size"><div class="shoe-size-heading"><h3>Choose size</h3><span>Supplier sizing</span></div>${variants.length?`<div class="shoe-size-options">${variants.map(p=>`<button type="button" class="shoe-size-button" data-action="choose-shoe-size" data-id="${esc(stockKey(p))}" aria-pressed="${state.shoeSelected===stockKey(p)}" aria-label="Size ${esc(p.size)} · ${orderStockLimit(p)>0?'Available':'Unavailable'}" ${orderStockLimit(p)<=0?'disabled':''}>${esc(p.size)}<small>${orderStockLimit(p)>0?'Available':'Unavailable'}</small></button>`).join('')}</div>`:'<p class="size-pending">Size details are being updated. Ordering will be available once sizes are confirmed.</p>'}</section>`;
}
function renderDetail(product,{resetScroll=false}={}){
  product=selectedDetailProduct(product);
  const focus=captureFocus($('product-detail'));
  const scrollTop=resetScroll?0:($('product-detail').querySelector('.detail-body')?.scrollTop||0);
  const soon=isComingSoon(product);
  const warehouse=normalizeWarehouse(product.warehouse);
  const available=orderStockLimit(product)>0;
  $('product-detail').innerHTML=`<div class="detail-layout"><div class="detail-body" tabindex="0" role="region" aria-label="Product details"><div class="detail-media"><div class="detail-photo">${imageHtml(product)}</div><p class="image-caption">Product photo</p></div><div class="detail-copy"><span class="eyebrow">${esc(product.brand)}</span><h2 id="detail-title">${esc(product.name)}</h2><p class="product-size">${isShoe(product)?(state.shoeSelected?esc(productSpec(product)):'Select your size'):esc(productSpec(product))+detailGenderHtml(product)}</p><span class="sku">${esc(isShoe(product)&&!state.shoeSelected?product.parent_sku||product.id:product.id)}</span><p class="detail-price">${Number(product.price)>0?money(product.price):'Price pending'}</p><span class="stock-status ${soon||!available?'coming-soon':''}">${icon(soon?'clock':available?'circle-check-filled':'circle-x')}${soon?'Arriving soon':`${available?'In stock':'Unavailable'}${warehouse==='BAG'?'':' ('+esc(warehouse)+' Warehouse)'}`}</span>${fragranceDetailHtml(product)}${comboContentsHtml(product)}${shoeSizesHtml(product)}</div></div><div class="detail-order-actions">${detailOrderActionsHtml(product)}</div></div>`;
  const body=$('product-detail').querySelector('.detail-body');
  if(body)body.scrollTop=scrollTop;
  restoreFocus($('product-detail'),focus);
}

function openDialog(dialog){
  returnFocus.set(dialog,document.activeElement);
  if(!dialog.open){dialog.showModal();if(!dialogStack.includes(dialog))dialogStack.push(dialog);}
  document.body.style.overflow='hidden';
  syncToastHost();
}

function closeDialog(dialog){dialog.close();}

function openProduct(id){
  const product=getProduct(id);if(!product)return;
  state.shoeSelected=null;state.detailId=stockKey(product);renderDetail(product,{resetScroll:true});$('product-dialog').scrollTop=0;openDialog($('product-dialog'));
}

function cartLine(item,index){
  const product=window.getCartProduct(item,products());
  const allocated=product?quantityInCart(product):0;
  const max=cartProductLimit(product,readCart(),products());
  const title=String(item.caption||item.name).replace(new RegExp(`^${String(item.name).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}\\s*-\\s*`),'');
  const reference=window.cartStockKey(item.name,item.warehouse);
  return `<article class="cart-line">${isCombo(item)&&!item.img?`<div class="cart-line-image">${imageHtml(item)}</div>`:`<img class="cart-line-image" src="${esc(item.img)}" alt="${esc(title)}" loading="lazy">`}<div class="cart-line-info"><h3>${esc(title)}</h3><span class="cart-line-size">${esc(productSpec(item))}</span><span class="sku">${esc(item.name)}</span><div class="cart-line-price">${money(item.price)}</div></div><div class="cart-line-controls"><div class="quantity-stepper" data-stock-key="${esc(reference)}"><button type="button" aria-label="Decrease ${esc(title)} quantity" data-action="cart-minus" data-index="${index}" ${state.checking?'disabled':''}>−</button>${quantityInputHtml(reference,title,quantityForReference(reference))}<button type="button" aria-label="Increase ${esc(title)} quantity" data-action="cart-plus" data-index="${index}" ${state.checking||allocated>=max?'disabled':''}>+</button></div><button type="button" class="remove-line" aria-label="Remove ${esc(title)}" data-action="remove-line" data-index="${index}" ${state.checking?'disabled':''}>${icon('trash')}</button></div></article>`;
}

function warehouseSummaryText(summary){return `${summary.qty} ${summary.qty===1?'pc':'pcs'} · ${money(summary.subtotal)} before discount`;}

function updateWarehouseHeadings(cart){
  const summaries=new Map(getWarehouseSummaries(cart).map(summary=>[summary.warehouse,summary]));
  $('cart-body').querySelectorAll('.warehouse-section-title').forEach(heading=>{
    const summary=summaries.get(heading.dataset.warehouse)||{qty:0,subtotal:0};
    heading.querySelector('.warehouse-section-summary').textContent=warehouseSummaryText(summary);
  });
}

function cartSummaryHtml(summary){
  const percent=window.formatDiscountPercent(summary.discountPercent);
  const next=tierSchedule.find(tier=>tier.min>summary.discountQty);
  return `<h3>Order summary</h3><div class="summary-line"><span>Items (${summary.qty})</span><span>${money(summary.subtotal)}</span></div>${summary.fullPriceQty?`<div class="summary-line"><span>Eligible items (${summary.discountQty})</span><span>${money(summary.discountSubtotal)}</span></div><div class="summary-line"><span>Full-price items (${summary.fullPriceQty})</span><span>${money(summary.fullPriceSubtotal)}</span></div>`:''}<div class="summary-line"><span>Volume discount (${percent}%)</span><span class="discount-value">−${money(summary.discountAmount)}</span></div><div class="summary-line total"><span>${storefront.freeShipping?'Total amount':'Product total'}</span><span>${money(summary.totalAmount)}</span></div><div class="summary-line shipping"><span>Shipping</span><span>${esc(storefront.shippingLabel)}</span></div><div class="discount-note">${next?`Add ${next.min-summary.discountQty} more ${next.min-summary.discountQty===1?'item':'items'} for ${window.formatDiscountPercent(next.percent)}% off eligible items.`:'Your maximum eligible item discount is applied.'}<br>Shoes, bags, gift sets and combos stay full price and do not count toward discount tiers.<br>${shippingNote}</div>`;
}

function renderCart(){
  const focus=captureFocus($('cart-body'));
  const cart=readCart();const summary=getOrderSummary(cart,tierSchedule,products());
  $('drawer-cart-count').textContent=`(${summary.qty})`;
  $('cart-actions').hidden=!cart.length;
  $('checkout-button').disabled=state.checking||!cart.length;
  $('checkout-button').innerHTML=state.checking?`Checking your order…`:`Proceed to checkout ${icon('arrow-right')}`;
  if(!cart.length){renderedCartSignature=undefined;$('cart-body').innerHTML=`<div class="empty-state">${icon('shopping-bag')}<h3>Your order starts here</h3><p>Find a fragrance you love and add it to your order.</p><button type="button" class="primary-button" data-action="close-cart">Explore fragrances ${icon('arrow-right')}</button></div>`;restoreFocus($('cart-body'),focus);return;}
  const signature=JSON.stringify(cart.map(({quantity,...item})=>item));
  const lines=[...$('cart-body').querySelectorAll('.cart-line')];
  const orderSummary=$('cart-body').querySelector('.order-summary');
  if(signature===renderedCartSignature&&lines.length===cart.length&&orderSummary){
    lines.forEach(line=>{
      const minus=line.querySelector('[data-action="cart-minus"]');
      const item=cart[Number(minus.dataset.index)];
      const product=window.getCartProduct(item,products());
      const allocated=product?quantityInCart(product):0;
      syncQuantityInput(line.querySelector('.quantity-input'),quantityForReference(window.cartStockKey(item.name,item.warehouse),cart));
      minus.disabled=state.checking;
      line.querySelector('[data-action="cart-plus"]').disabled=state.checking||allocated>=cartProductLimit(product,readCart(),products());
      line.querySelector('[data-action="remove-line"]').disabled=state.checking;
    });
    updateWarehouseHeadings(cart);
    orderSummary.innerHTML=cartSummaryHtml(summary);
    restoreFocus($('cart-body'),focus);return;
  }
  const groups=new Map();cart.forEach((item,index)=>{const code=normalizeWarehouse(item.warehouse);if(!groups.has(code))groups.set(code,[]);groups.get(code).push({item,index});});
  const warehouseSummaries=new Map(getWarehouseSummaries(cart).map(summary=>[summary.warehouse,summary]));
  let rows='';groups.forEach((items,code)=>{rows+=`<h3 class="warehouse-section-title" data-warehouse="${esc(code)}"><span class="warehouse-section-name">${code==='BAG'?'Bags':esc(code)+' Warehouse'}</span><span class="warehouse-section-summary">${warehouseSummaryText(warehouseSummaries.get(code)||{qty:0,subtotal:0})}</span></h3>`+items.map(({item,index})=>cartLine(item,index)).join('');});
  $('cart-body').innerHTML=`${rows}<section class="order-summary" aria-label="Order summary">${cartSummaryHtml(summary)}</section>`;
  renderedCartSignature=signature;
  restoreFocus($('cart-body'),focus);
}

function setValidation(message,stateName='ready'){
  $('cart-validation').textContent=message;$('cart-validation').dataset.state=stateName;$('cart-validation').hidden=!message;
}

function openCart(){
  if($('menu-dialog').open)$('menu-dialog').close();
  if($('product-dialog').open)$('product-dialog').close();
  renderCart();openDialog($('cart-dialog'));
}

function updateCartQuantity(index,delta){
  const item=readCart()[index];if(!item)return;
  updateProductQuantity(window.cartStockKey(item.name,item.warehouse),delta);
}

function confirmAction(title,message,label,action){
  $('confirm-title').textContent=title;$('confirm-message').textContent=message;$('confirm-submit').textContent=label;state.confirm=action;openDialog($('confirm-dialog'));
}

function composeOrder(cart){
  const summary=getOrderSummary(cart,tierSchedule,products());
  const groups=new Map();cart.forEach(item=>{const label=normalizeWarehouse(item.warehouse)==='BAG'?'Bags':`${normalizeWarehouse(item.warehouse)} Warehouse`;if(!groups.has(label))groups.set(label,[]);groups.get(label).push(item);});
  let text='*New Order Request* 📦\n----------------------------\n';
  groups.forEach((items,warehouse)=>{
    text+=`*${warehouse}*\n`;
    items.forEach(item=>{
      const size=productSpec(item);
      const caption=String(item.caption||item.name);
      const prefix=`${item.name} - `;
      const title=caption.startsWith(prefix)?caption.slice(prefix.length):caption===item.name?'':caption;
      const suffix=size&&!caption.replace(/\s/g,'').toLowerCase().includes(size.replace(/\s/g,'').toLowerCase())?` · ${size}`:'';
      // Put the ordered quantity before gift-set names/specs containing x4/x6.
      text+=`• ${item.name} × ${item.quantity}${title?` - ${title}`:''}${suffix}\n  Unit ${money(item.price)} = Line subtotal *${money(cents(item.price)*Number(item.quantity)/100)}*\n`;
      if(isCombo(item))text+=`  Includes: ${(item.components||[]).map(p=>`${p.sku} (${p.quantity} per combo)`).join(', ')}\n`;
    });
    text+='\n';
  });
  text+=`----------------------------\nLV Quantity: ${summary.lvQty}\nOther Quantity: ${summary.otherQty}\n*Total Quantity: ${summary.qty} pcs*\n----------------------------\nDiscount-eligible items: ${summary.discountQty} pcs\nFull-price items: ${summary.fullPriceQty} pcs\nSubtotal: ${money(summary.subtotal)}\nDiscount (${window.formatDiscountPercent(summary.discountPercent)}%): -${money(summary.discountAmount)}\nShoes, bags, gift sets and combos are excluded from volume discounts.\nShipping: ${storefront.shippingLabel}\n*${storefront.freeShipping?'Total Amount':'Total Amount (excl. shipping)'}:* ${money(summary.totalAmount)}`;
  return text;
}

async function checkout(){
  if(state.checking||!readCart().length)return;
  let dataChanged=false;
  state.checking=true;setValidation('Checking the latest prices and warehouse inventory…');updateOrderUI();
  try{
    const previousData=JSON.stringify(products());
    const latest=await window.fetchLatestProductData();
    dataChanged=previousData!==JSON.stringify(latest);
    const cart=readCart();const snapshot=JSON.stringify(cart);
    const result=window.reconcileCart(cart,latest);
    if(result.changes.length){
      setValidation('Review your order changes before checkout.','error');
      confirmAction('Review order changes',result.changes.join('\n\n')+'\n\nYour selected warehouses stay the same. Update the order, review the new total, then check out again.','Update order',()=>{
        if(JSON.stringify(readCart())!==snapshot){setValidation('Your order changed in another window. Please check out again to review the latest version.','error');return;}
        saveCart(result.items);setValidation(result.items.length?'Order updated. Review the total, then proceed to checkout.':'These items are no longer available. Please choose other fragrances.');
      });return;
    }
    if(!result.items.length){setValidation('Your order is empty.');return;}
    saveCart(result.items);
    const text=composeOrder(result.items);
    window.location.href=`https://wa.me/${storefront.whatsappNumber}?text=${encodeURIComponent(text)}`;
  }catch(error){setValidation('We couldn’t verify current prices and inventory. Nothing has been sent. Please check your connection and try again.','error');}
  finally{state.checking=false;if(dataChanged)window.renderHome();else updateOrderUI();}
}

document.addEventListener('click',(event)=>{
  const category=event.target.closest('[data-category]');
  if(category){event.preventDefault();chooseCategory(category.dataset.category);return;}
  const view=event.target.closest('[data-view]');
  if(view){state.view=view.dataset.view;try{localStorage.setItem(layoutKey,state.view);}catch{}renderProducts();return;}
  const target=event.target.closest('[data-action]');if(!target)return;
  const id=target.dataset.id;const index=Number(target.dataset.index);
  switch(target.dataset.action){
    case 'set-quantity':{
      const draft=quantityDrafts.get(target);
      if(draft?.selectOnClick){target.select?.();draft.selectOnClick=false;}
      break;
    }
    case 'open-menu':openDialog($('menu-dialog'));break;
    case 'close-menu':closeDialog($('menu-dialog'));break;
    case 'focus-search':$('catalog').scrollIntoView();$('search-input').focus({preventScroll:true});break;
    case 'clear-search':state.filters.query='';$('search-input').value='';state.limit=24;renderProducts();$('search-input').focus({preventScroll:true});break;
    case 'reset-filters':resetFilters();break;
    case 'retry-data':$('products').innerHTML='<div class="loading-state"><span class="loader"></span><p>Loading the collection…</p></div>';loadTimer=setTimeout(showLoadError,14000);window.initProductData();break;
    case 'load-more':state.limit+=24;renderProducts();break;
    case 'open-product':openProduct(id);break;
    case 'choose-shoe-size':{
      const base=getProduct(state.detailId),variant=getProduct(id);
      if(!base||!variant||shoeFamily(base)!==shoeFamily(variant)||orderStockLimit(variant)<=0||state.checking)break;
      state.shoeSelected=stockKey(variant);renderDetail(base);break;
    }
    case 'close-product':closeDialog($('product-dialog'));break;
    case 'product-minus':updateProductQuantity(id,-1);break;
    case 'product-plus':updateProductQuantity(id,1);break;
    case 'add':addToOrder(id);break;
    case 'open-cart':openCart();break;
    case 'close-cart':closeDialog($('cart-dialog'));break;
    case 'cart-minus':updateCartQuantity(index,-1);break;
    case 'cart-plus':updateCartQuantity(index,1);break;
    case 'remove-line':{if(state.checking)break;const item=readCart()[index];if(!item)break;const key=window.cartStockKey(item.name,item.warehouse);confirmAction('Remove this product?','It will be removed from your order.','Remove item',()=>{saveCart(readCart().filter(item=>window.cartStockKey(item.name,item.warehouse)!==key));});break;}
    case 'clear-cart':if(!state.checking)confirmAction('Clear your order?','All items will be removed. You can start a new order any time.','Clear order',()=>{saveCart([]);setValidation('');});break;
    case 'checkout':checkout();break;
  }
});

document.addEventListener('focusin',event=>{
  const input=event.target;if(input?.dataset?.action!=='set-quantity')return;
  const previous=quantityDrafts.get(input);
  if(previous?.editing)return;
  quantityDrafts.set(input,{editing:true,dirty:false,wasPresent:quantityForReference(input.dataset.id)>0,selectOnClick:true});
});
document.addEventListener('input',event=>{
  const input=event.target;if(input?.dataset?.action!=='set-quantity')return;
  const draft=quantityDrafts.get(input)||{editing:true,wasPresent:quantityForReference(input.dataset.id)>0,selectOnClick:false};
  draft.dirty=true;quantityDrafts.set(input,draft);
});
document.addEventListener('focusout',event=>{
  const input=event.target;if(input?.dataset?.action==='set-quantity')commitQuantityInput(input,{blur:true});
});
document.addEventListener('keydown',event=>{
  const input=event.target;if(input?.dataset?.action!=='set-quantity')return;
  if(event.key==='Enter'){
    event.preventDefault();event.stopPropagation?.();commitQuantityInput(input);
    if(document.activeElement===input)input.blur();
  }else if(event.key==='Escape'){
    event.preventDefault();event.stopPropagation?.();resetQuantityDraft(input);updateOrderUI();
    if(document.activeElement===input)input.blur();
  }
});

$('search-input').addEventListener('input',(event)=>{clearTimeout(queryTimer);state.filters.query=event.target.value;state.limit=24;queryTimer=setTimeout(renderProducts,120);});
for(const [id,field] of [['warehouse-filter','warehouse'],['brand-filter','brand'],['price-filter','priceRange'],['sort-select','sort'],['season-filter','season'],['occasion-filter','occasion']]){
  $(id).addEventListener('change',(event)=>{state.filters[field]=event.target.value;state.limit=24;if(field==='warehouse')populateBrands();renderProducts();});
}
$('stock-filter').addEventListener('change',(event)=>{state.filters.stockOnly=event.target.checked;if(event.target.checked&&state.filters.category==='ComingSoon')state.filters.category='All';state.limit=24;renderProducts();});
$('confirm-cancel').addEventListener('click',()=>{state.confirm=null;$('confirm-dialog').close();});
$('confirm-submit').addEventListener('click',()=>{const action=state.confirm;state.confirm=null;$('confirm-dialog').close();if(action)action();});
document.addEventListener('keydown',event=>{
  if(event.key!=='Tab')return;
  const top=dialogStack.filter(dialog=>dialog.open&&dialog.isConnected).at(-1);
  if(!top)return;
  const controls=[...top.querySelectorAll('a[href],button,input,select,textarea,[tabindex]')].filter(el=>!el.matches(':disabled')&&el.tabIndex>=0&&el.getClientRects().length);
  const first=controls[0],last=controls.at(-1);
  if(!first)return;
  const focus=document.activeElement;
  if(!top.contains(focus)||(!event.shiftKey&&focus===last)||(event.shiftKey&&focus===first)){
    event.preventDefault();(event.shiftKey?last:first).focus({preventScroll:true});
  }
});
document.querySelectorAll('dialog').forEach(dialog=>{
  dialog.addEventListener('click',event=>{if(event.target===dialog){const box=dialog.getBoundingClientRect();if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom)dialog.close();}});
  dialog.addEventListener('close',()=>{
    // Native close events are queued; an earlier close must not dismiss a newly reopened dialog.
    if(dialog.open)return;
    const index=dialogStack.indexOf(dialog);if(index>=0)dialogStack.splice(index,1);
    const stillOpen=dialogStack.filter(el=>el.open);
    if(!stillOpen.length)document.body.style.overflow='';
    syncToastHost();
    const opener=returnFocus.get(dialog);
    if(opener?.isConnected&&opener.getClientRects().length&&(!stillOpen.length||stillOpen.at(-1).contains(opener)))opener.focus({preventScroll:true});
    else if(stillOpen.length)stillOpen.at(-1).querySelector('button:not(:disabled)')?.focus({preventScroll:true});
    else if(dialog.id==='cart-dialog')document.querySelector('.header-actions [data-action="open-cart"]')?.focus({preventScroll:true});
    else if(dialog.id==='product-dialog'){
      const productOpener=[...$('products').querySelectorAll('[data-action="open-product"]')].find(el=>el.dataset.id===state.detailId);
      (productOpener||$('search-input')).focus({preventScroll:true});
    }
    if(dialog.id==='confirm-dialog')state.confirm=null;
  });
});
document.addEventListener('error',(event)=>{if(event.target.tagName==='IMG'){event.target.style.visibility='hidden';event.target.setAttribute('aria-hidden','true');}},true);
window.addEventListener('storage',event=>{
  if(event.storageArea&&event.storageArea!==localStorage)return;
  if(event.key!=null&&event.key!==CART_STORAGE_KEY)return;
  updateOrderUI();
});
window.addEventListener('pageshow',()=>{updateOrderUI();});
window.addEventListener('resize',syncToastHost);
function applyStorefrontCopy(){
  document.querySelectorAll('[data-whatsapp]').forEach(link=>link.href=`https://wa.me/${storefront.whatsappNumber}`);
  $('service-shipping-title').textContent=storefront.freeShipping?'Free shipping':'Shipping';
  $('service-shipping-label').textContent=storefront.freeShipping?'Free shipping on every order.':storefront.shippingLabel;
  $('menu-shipping-label').textContent=`Shipping: ${storefront.shippingLabel}`;
  $('menu-discount-tiers').innerHTML=tierSchedule.filter(tier=>tier.percent>0).map(tier=>`${tier.max===Infinity?`${tier.min}+`:tier.min===tier.max?tier.min:`${tier.min}–${tier.max}`} pcs: ${window.formatDiscountPercent(tier.percent)}% off`).join('<br>');
}
applyStorefrontCopy();
updateOrderUI();
if(products().length)window.renderHome();
loadTimer=setTimeout(showLoadError,14000);
