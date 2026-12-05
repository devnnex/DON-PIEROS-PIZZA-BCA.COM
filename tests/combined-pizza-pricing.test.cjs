const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),http=require('node:http');
const {chromium}=require('playwright-core');
const {harness}=require('./helpers/don-pieros-gas.cjs');
const pricing=require('../combined-pizza-pricing.js'),root=path.resolve(__dirname,'..');
const read=file=>fs.readFileSync(path.join(root,file),'utf8');
const source=read('pedidos.js'),context=vm.createContext({DonPierosCombinedPricing:pricing,option:(id,name,price)=>({id,name,price}),group:(id,name,type,options,settings)=>({id,name,type,options,...settings}),money:String});
vm.runInContext(source.slice(source.indexOf('  function buildModifiers('),source.indexOf('  function applyStoreData('))+source.slice(source.indexOf('  function defaultSelections('),source.indexOf('  function selectedUnitPrice('))+';globalThis.client={buildModifiers,productUnitPrice};',context);
const sizeNames=['Mini','Mediana','Maxi','Super maxi'],simplePrices=[47000,65000,80000,100000],specialPrices=[50000,70000,85000,110000];
function setup(){
 const h=harness({seedMenu:true}),catalog=h.call('dp_get_catalog'),product=catalog.products.find(p=>p.name==='Pizza combinada'),[sizeGroup,flavorGroup]=product.modifiers;
 const size=name=>catalog.toppings.find(t=>t.kind===sizeGroup.source&&t.name.startsWith(name));
 const flavor=name=>catalog.toppings.find(t=>t.kind===flavorGroup.source&&t.name===name);
 return {h,catalog,product,sizeGroup,flavorGroup,size,flavor};
}

test('todas las parejas de sabores coinciden en cliente y servidor con las dos tarifas por tamaño',()=>{
 const {h,catalog,product,sizeGroup,flavorGroup,size}=setup();
 const simpleNames=catalog.products.filter(p=>p.category==='Pizzas sencillas').map(p=>p.name.replace(/^Pizza /,''));
 const flavors=catalog.toppings.filter(t=>t.kind===flavorGroup.source);
 const prepared={...product,modifiers:context.client.buildModifiers(product.modifiers,catalog.toppings,true,catalog.products)};
 for(let a=0;a<flavors.length;a++)for(let b=a+1;b<flavors.length;b++)for(let index=0;index<4;index++){
  const chosen=[flavors[a],flavors[b]],expected=chosen.every(f=>simpleNames.includes(f.name))?simplePrices[index]:specialPrices[index];
  const selectionIds={[sizeGroup.id]:[size(sizeNames[index]).id],[flavorGroup.id]:chosen.map(f=>f.id)};
  assert.equal(context.client.productUnitPrice(prepared,selectionIds),expected,chosen.map(f=>f.name).join(' / '));
  const [line]=h.context.dpPriceOrderItems_([{productId:product.id,quantity:1,unitPrice:expected,selectionIds}],catalog,'pickup',false);
  assert.equal(line.unitPrice,expected);assert.equal(line.packagingUnitFee,index<2?2000:4000);
  assert.ok(line.selections.some(label=>label.includes(String(expected))),'La etiqueta de tamaño conserva el precio cobrado.');
 }
});

test('guarda ambas tarifas, rechaza un precio anterior y edita de sencilla a especial y de vuelta',()=>{
 const {h,product,sizeGroup,flavorGroup,size,flavor}=setup();
 for(let index=0;index<4;index++){
  const selectionIds={[sizeGroup.id]:[size(sizeNames[index]).id],[flavorGroup.id]:['Hawaiana','Napolitana'].map(name=>flavor(name).id)};
  const item={productId:product.id,quantity:2,unitPrice:simplePrices[index],selectionIds};
  const receipt=h.call('createOrder',{order:h.order(product,{items:[item]})});assert.equal(receipt.ok,true,receipt.error);
  let order=h.call('dp_get_order',{id:receipt.orderId}).order;
  assert.equal(order.total,2*(simplePrices[index]+(index<2?2000:4000)));
  const mixed={...item,unitPrice:specialPrices[index],selectionIds:{...selectionIds,[flavorGroup.id]:['Hawaiana','La Pamplonita'].map(name=>flavor(name).id)}};
  const bad=h.call('createOrder',{order:h.order(product,{items:[{...mixed,unitPrice:simplePrices[index]}]})});assert.equal(bad.ok,false);
  for(const edited of [mixed,item]){
   const result=h.call('dp_edit_order_product',{id:order.id,version:order.version,lineIndex:0,operationId:require('node:crypto').randomUUID(),item:edited});
   assert.equal(result.ok,true,result.error);order=result.order;assert.equal(order.items[0].unitPrice,edited.unitPrice);
  }
 }
});

test('el código compartido del servidor coincide y los sabores sencillos propios se reconocen por categoría',()=>{
 const block=file=>read(file).split('// BEGIN COMBINED PIZZA PRICING')[1].split('// END COMBINED PIZZA PRICING')[0];
 assert.equal(block('combined-pizza-pricing.js'),block('appscript/Code.gs'));
 const products=[{name:'Pizza Nueva sencilla',category:'Pizzas sencillas'}];
 assert.equal(pricing.isSpecial('Nueva sencilla',[],products),false);
 assert.equal(pricing.isSpecial('Nueva especial',[],products),true);
 products.push({name:'Pizza Nueva sencilla',category:'Pizzas especiales'});
 assert.equal(pricing.isSpecial('Nueva sencilla',[],products),true);
});

test('Solo pollo se agrega solo si está en el menú, sin duplicar ni reactivar sabores deshabilitados',()=>{
 const {h,catalog}=setup();assert.equal(pricing.withChickenFlavor(catalog),catalog);
 h.save('products',{name:'PORCION SOLO POLLO',category:'Porciones',price:12000,available:true,modifiers:[]});
 let current=h.call('dp_admin_catalog'),chicken=current.toppings.find(t=>t.kind==='Sabor pizza combinada'&&t.name==='Solo pollo');
 assert.ok(chicken);assert.equal(chicken.price,0);assert.equal(pricing.isSpecial(chicken.name,current.toppings,current.products),false);
 h.props.set('DP_SCHEMA_VERSION','old');h.context.ensureSystemReady_();
 assert.equal(h.call('dp_admin_catalog').toppings.filter(t=>t.kind===chicken.kind&&t.name===chicken.name).length,1);
 h.save('toppings',{...chicken,available:false});
 h.props.set('DP_SCHEMA_VERSION','old');h.context.ensureSystemReady_();
 current=h.call('dp_admin_catalog');assert.equal(current.toppings.find(t=>t.id===chicken.id).available,false);
 assert.equal(pricing.withChickenFlavor(current),current);
 const publicCatalog=h.call('dp_get_catalog');assert.equal(publicCatalog.combinedChickenFlavorKnown,true);
 assert.equal(publicCatalog.toppings.some(t=>t.id===chicken.id),false);assert.equal(pricing.withChickenFlavor(publicCatalog),publicCatalog);
});

test('ventas individuales y edición validan la misma clasificación completa del index, incluido Solo pollo',()=>{
 const {h,product,sizeGroup,flavorGroup,size,flavor}=setup();
 h.save('products',{name:'PORCION SOLO POLLO',category:'Porciones',price:12000,available:true,modifiers:[]});
 h.save('products',{name:'Pizza Sencilla de la casa',category:'Pizzas sencillas',price:47000,available:true,modifiers:[]});
 const own=h.save('toppings',{name:'Sencilla de la casa',kind:flavorGroup.source,price:0,available:true});
 const catalog=h.call('dp_get_catalog'),chicken=catalog.toppings.find(t=>t.kind===flavorGroup.source&&t.name==='Solo pollo');
 // A catalog may start with a drink; edits must still load the pizza options.
 const rows=h.sheets.get('Menu_Web').rows,drink=rows.findIndex((row,index)=>index>0&&row[2]==='Bebidas');
 rows.splice(1,0,rows.splice(drink,1)[0]);
 for(let i=0;i<4;i++)for(const [second,prices] of [[flavor('Hawaiana'),simplePrices],[flavor('La Pamplonita'),specialPrices],[own,simplePrices]]){
  const selectionIds={[sizeGroup.id]:[size(sizeNames[i]).id],[flavorGroup.id]:[chicken.id,second.id]};
  const item={productId:product.id,name:product.name,quantity:1,unitPrice:prices[i],selectionIds,notes:'',fulfillment:'dinein'};
  const receipt=h.call('dp_create_staff_order',{order:{requestId:require('node:crypto').randomUUID(),customerName:'Laura',items:[item]}},'waiter');
  assert.equal(receipt.ok,true,receipt.error);assert.equal(receipt.total,prices[i]);
  const order=h.call('dp_get_order',{id:receipt.orderId}).order;
  const edited=h.call('dp_edit_order_product',{id:order.id,version:order.version,lineIndex:0,operationId:require('node:crypto').randomUUID(),item});
  assert.equal(edited.ok,true,edited.error);assert.equal(edited.order.items[0].unitPrice,prices[i]);
 }
});

async function serve(run){
 const server=http.createServer((req,res)=>{
  const file=path.resolve(root,new URL(req.url,'http://local').pathname.slice(1)||'index.html');
  if(!file.startsWith(root+path.sep)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}
  res.setHeader('Content-Type',({'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.png':'image/png','.webp':'image/webp'})[path.extname(file)]||'application/octet-stream');res.end(fs.readFileSync(file));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));try{await run(`http://127.0.0.1:${server.address().port}`);}finally{await new Promise(resolve=>server.close(resolve));}
}

test('móvil y escritorio: cambia tarifas visibles, carrito y reedición; mesero calcula igual con caja y cantidad',async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 try{await serve(async base=>{for(const width of [390,1440]){
  const {catalog,product,sizeGroup,flavorGroup,size,flavor}=setup(),ctx=await browser.newContext({viewport:{width,height:1000},serviceWorkers:'block'}),page=await ctx.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/vendor/supabase.js',route=>route.abort());await page.route('https://script.google.com/**',route=>route.fulfill({json:catalog}));
  await page.goto(base);await page.locator('#welcome-close').click();await page.waitForFunction(()=>document.querySelector('#catalog-connection').hidden);
  await page.locator('[data-category="Pizzas especiales"]').click();await page.locator(`[data-add="${product.id}"]`).click();
  const pick=name=>page.locator(`#product-detail input[value="${flavor(name).id}"]`);
  const sizeInput=name=>page.locator(`#product-detail input[value="${size(name).id}"]`);
  await pick('Hawaiana').check();await pick('Napolitana').check();
  for(let i=0;i<4;i++){
   await sizeInput(sizeNames[i]).check();
   assert.match(await sizeInput(sizeNames[i]).locator('..').locator('..').innerText(),new RegExp(simplePrices[i].toLocaleString('es-CO').replaceAll('.','\\.')));
   assert.ok((await page.locator('#detail-total').innerText()).includes(simplePrices[i].toLocaleString('es-CO')));
  }
  await pick('Napolitana').uncheck();await pick('La Pamplonita').check();
  for(let i=0;i<4;i++){
   await sizeInput(sizeNames[i]).check();assert.ok((await page.locator('#detail-total').innerText()).includes(specialPrices[i].toLocaleString('es-CO')));
   assert.ok((await sizeInput(sizeNames[i]).locator('..').locator('..').innerText()).includes(specialPrices[i].toLocaleString('es-CO')));
  }
  await page.locator('#add-product').click();await page.locator('#nav-cart').click();await page.locator('[data-edit]').click();
  await pick('La Pamplonita').uncheck();await pick('Napolitana').check();await page.locator('#add-product').click();
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('don-pieros-cart-v2'))[0].unitPrice),100000);

  await page.locator('#nav-cart').click();
  assert.equal(await page.locator('.summary-packaging').count(),0);
  await page.locator('.cart-item [data-qty="plus"]').click();await page.locator('#go-checkout').click();
  assert.equal(await page.locator('[name="fulfillment"]:checked').count(),0);
  assert.ok((await page.locator('#checkout-total').innerText()).includes('200.000'));
  await page.locator('#confirm-order').click();
  assert.equal(await page.evaluate(()=>document.activeElement.name),'fulfillment');
  assert.equal(await page.locator('.summary-packaging').count(),0);
  for(const [mode,expected,fee] of [['pickup','208.000','8.000'],['delivery','208.000','8.000'],['dinein','200.000','']]){
   await page.locator(`[name="fulfillment"][value="${mode}"]`).locator('..').click();
   assert.ok((await page.locator('#checkout-total').innerText()).includes(expected));
   if(fee)assert.ok((await page.locator('.summary-packaging').innerText()).includes(fee));
   else assert.equal(await page.locator('.summary-packaging').count(),0);
  }
  await page.locator('[name="fulfillment"][value="pickup"]').locator('..').click();await page.locator('#cart-back').click();
  await page.locator('[data-edit]').click();assert.ok((await page.locator('#detail-total').innerText()).includes('208.000'));
  await page.locator('#product-overlay .sheet-close').click();
  await page.reload();await page.locator('#welcome-close').click();await page.waitForFunction(()=>document.querySelector('#catalog-connection').hidden);
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('don-pieros-cart-v2'))[0].unitPrice),100000);

  // Use the actual waiter picker with an isolated catalog and a local table.
  await page.route('**/picker-fixture',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html><body data-page="admin"><div id="alertsPanel"></div><section id="service"></section></body></html>'}));
  await page.goto(base+'/picker-fixture');
  await page.evaluate(catalog=>{
   window.DonPierosAdmin={getUser:()=>({id:'waiter',role:'waiter'}),getToken:()=> 'test',getOperations:()=>({tables:[{id:'t',table_name:'Mesa 1'}],sessions:[]}),notify:()=>{},db:{rpc:()=>({abortSignal:async()=>({data:{orders:[]}})})}};
   window.DonPierosLanguage={message:error=>error.message};window.DonPierosDates={dateTime:String};window.DonPierosImages={resolve:()=>''};
   window.DonPierosPerformance={read:()=>catalog};window.DON_PIEROS_CONFIG={appsScriptUrl:'/catalog'};window.fetch=async()=>new Response(JSON.stringify(catalog));
  },catalog);
  for(const file of ['order-details.js','packaging.js','order-labels.js','combined-pizza-pricing.js','waiter-orders.js'])await page.addScriptTag({path:path.join(root,file)});
  await page.locator('[data-dw-table="t"]').click();await page.locator(`[data-dw-product="${product.id}"]`).click();
  const staffPick=name=>page.locator(`#dw-product-body input[value="${flavor(name).id}"]`);
  await staffPick('Hawaiana').check();await staffPick('Napolitana').check();
  for(let i=0;i<4;i++){
   await page.locator(`#dw-product-body input[value="${size(sizeNames[i]).id}"]`).check();
   assert.ok((await page.locator('#dw-product-price').innerText()).includes(simplePrices[i].toLocaleString('es-CO')));
  }
  await staffPick('Napolitana').uncheck();await staffPick('La Pamplonita').check();
  for(let i=0;i<4;i++){
   const input=page.locator(`#dw-product-body input[value="${size(sizeNames[i]).id}"]`);await input.check();
   assert.ok((await page.locator('#dw-product-price').innerText()).includes(specialPrices[i].toLocaleString('es-CO')));
   assert.ok((await input.locator('..').innerText()).includes(specialPrices[i].toLocaleString('es-CO')));
  }
  await page.locator('#dw-fulfillment').selectOption('pickup');await page.locator('[data-dw-quantity="1"]').click();
  assert.ok((await page.locator('#dw-product-price').innerText()).includes('228.000'));
  assert.deepEqual(errors,[]);await ctx.close();
 }});}finally{await browser.close();}
});

test('comandas, ventas individuales y agregar consumo usan Solo pollo sencillo y recalculan al cambiar las mitades',async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 try{await serve(async base=>{for(const mode of ['waiter-table','waiter-individual','boss-table','boss-individual'])for(const width of [390,1440]){
  const {h,product,sizeGroup,flavorGroup,size,flavor}=setup();
  h.save('products',{name:'PORCION SOLO POLLO',category:'Porciones',price:12000,available:true,modifiers:[]});
  const catalog=h.call('dp_get_catalog'),chicken=catalog.toppings.find(t=>t.kind===flavorGroup.source&&t.name==='Solo pollo');
  catalog.toppings=catalog.toppings.filter(t=>t.id!==chicken.id).map(t=>t.kind===sizeGroup.source?{...t,price:99999}:t);
  delete catalog.combinedChickenFlavorKnown;
  const ctx=await browser.newContext({viewport:{width,height:1000},serviceWorkers:'block'}),page=await ctx.newPage(),errors=[];page.setDefaultTimeout(10000);page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/staff-fixture',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html><body data-page="admin"><div id="alertsPanel"></div><section id="service"></section></body></html>'}));
  await page.goto(base+'/staff-fixture');
  await page.evaluate(({catalog,mode})=>{
   window.fixture={individual:{customerName:'Laura',phone:'3001234567',address:'',time:'',notes:''},added:null};
   window.DonPierosAdmin={getUser:()=>({id:'tester',role:mode.startsWith('waiter')?'waiter':'boss'}),getToken:()=> 'test',getOperations:()=>({tables:[{id:'t',table_name:'Mesa 1'}],sessions:[]}),notify:()=>{},getIndividualDetails:()=>fixture.individual,updateIndividualDetails:(_id,data)=>Object.assign(fixture.individual,data),addIndividualProduct:(_id,line)=>{fixture.added=line;},db:{rpc:()=>({abortSignal:async()=>({data:{orders:[]}})})}};
   window.DonPierosLanguage={message:error=>error.message};window.DonPierosDates={dateTime:String};window.DonPierosImages={resolve:()=>''};
   window.DonPierosPerformance={read:()=>catalog};window.DON_PIEROS_CONFIG={appsScriptUrl:'/catalog'};window.fetch=async()=>new Response(JSON.stringify(catalog));
  },{catalog,mode});
  for(const file of ['order-details.js','packaging.js','order-labels.js','combined-pizza-pricing.js','waiter-orders.js'])await page.addScriptTag({path:path.join(root,file)});
  if(mode==='waiter-table')await page.locator('[data-dw-table="t"]').click();
  else if(mode==='waiter-individual')await page.locator('[data-dw-individual]').click();
  else if(mode==='boss-table')await page.evaluate(()=>DonPierosWaiter.startTableOrder('t'));
  else await page.evaluate(()=>DonPierosWaiter.chooseIndividualProduct('individual'));
  await page.locator(`[data-dw-product="${product.id}"]:visible`).click();
  const pick=id=>page.locator(`#dw-product-body input[value="${id}"]`);
  await pick(chicken.id).check();await pick(flavor('Hawaiana').id).check();
  for(let i=0;i<4;i++){
   await pick(size(sizeNames[i]).id).check();assert.ok((await page.locator('#dw-product-price').innerText()).includes(simplePrices[i].toLocaleString('es-CO')),mode+' sencilla '+sizeNames[i]);
  }
  if(await page.locator('.qo-product-optional summary').count())await page.locator('.qo-product-optional summary').click();
  await page.locator('#dw-unit-price').fill('12345');await pick(flavor('Hawaiana').id).uncheck();await pick(flavor('La Pamplonita').id).check();
  assert.equal(await page.locator('#dw-unit-price').inputValue(),'');
  for(let i=0;i<4;i++){
   await pick(size(sizeNames[i]).id).check();assert.ok((await page.locator('#dw-product-price').innerText()).includes(specialPrices[i].toLocaleString('es-CO')),mode+' especial '+sizeNames[i]);
  }
  await pick(flavor('La Pamplonita').id).uncheck();await pick(flavor('Hawaiana').id).check();await page.locator('#dw-fulfillment').selectOption('dinein');
  if(await page.locator('#dw-product-customer').count()){await page.locator('#dw-product-customer').fill('Laura');await page.locator('#dw-product-phone').fill('3001234567');}
  await page.locator('#dw-add-product').click();
  const line=await page.evaluate(mode=>mode==='boss-individual'?fixture.added:JSON.parse(localStorage.getItem('dp_waiter_draft_v1:tester:'+(mode==='waiter-individual'?'staff-walk-in':'t'))).items[0],mode);
  assert.equal(line.unit_price,100000);assert.deepEqual(line.options.selectionIds[flavorGroup.id].slice().sort(),[chicken.id,flavor('Hawaiana').id].sort());assert.equal(line.options.manualUnitPrice,undefined);
  assert.deepEqual(errors,[]);await ctx.close();
 }});}finally{await browser.close();}
});
