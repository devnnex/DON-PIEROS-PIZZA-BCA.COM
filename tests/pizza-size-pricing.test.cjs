const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),http=require('node:http');
const {chromium}=require('playwright-core');
const {harness}=require('./helpers/don-pieros-gas.cjs');
const root=path.resolve(__dirname,'..'),read=file=>fs.readFileSync(path.join(root,file),'utf8'),source=read('pedidos.js');
const combined=require('../combined-pizza-pricing.js');
const context=vm.createContext({DonPierosCombinedPricing:combined,option:(id,name,price)=>({id,name,price}),group:(id,name,type,options,settings)=>({id,name,type,options,...settings}),money:value=>String(value)});
vm.runInContext(source.slice(source.indexOf('  function buildModifiers('),source.indexOf('  function applyStoreData('))+source.slice(source.indexOf('  function defaultSelections('),source.indexOf('  function selectedUnitPrice('))+';globalThis.pricing={buildModifiers,productUnitPrice,productPriceLabel};',context);
const pricing=context.pricing;

test('sencilla y especial usan el precio del admin; combinada aplica su tarifa sin sumar el Desde',()=>{
 const h=harness({seedMenu:true}),catalog=h.call('dp_get_catalog');
 for(const name of ['Pizza Hawaiana','Pizza La Pamplonita','Pizza combinada']){
  const original=catalog.products.find(product=>product.name===name);
  const product={...original,price:98765,modifiers:original.modifiers.map(group=>({...group,usePrice:!group.usePrice}))};
  const sizes=product.modifiers.find(group=>group.source.startsWith('Tamaño pizza'));
  for(const [index,size] of catalog.toppings.filter(option=>option.kind===sizes.source).entries()){
   const price=index===0?0:47000+index*1000;
   const toppings=catalog.toppings.map(option=>({...option,price:option.id===size.id?price:option.kind.startsWith('Sabor pizza')?9999:option.price}));
   const selected=Object.fromEntries(product.modifiers.map(group=>[group.id,group.id===sizes.id?[size.id]:toppings.filter(option=>option.kind===group.source).slice(0,group.min||1).map(option=>option.id)]));
   const prepared={...product,modifiers:pricing.buildModifiers(product.modifiers,toppings)};
   const expected=combined.price(sizes,{...size,price},product.modifiers,selected,toppings,catalog.products);
   assert.equal(pricing.productUnitPrice(prepared,selected),expected,name+' '+size.name);
   const line={productId:product.id,quantity:2,unitPrice:expected,selectionIds:selected};
   const result=h.context.dpPriceOrderItems_([line],{products:[product],toppings},'dinein',false)[0];
   assert.equal(result.unitPrice,expected);assert.equal(result.packagingUnitFee,0);
   assert.ok(result.selections.filter(label=>/Sabor/i.test(label)).every(label=>!label.includes('$')));
   assert.throws(()=>h.context.dpPriceOrderItems_([{...line,unitPrice:price+product.price}],{products:[product],toppings},'dinein',false),/precio/i,'Rechaza sumar otra vez el precio Desde.');
  }
 }
});

test('conserva precio fijo y adicionales reales; sabores se guardan sin costo y los tamaños existentes no se reescriben',()=>{
 const h=harness(),extra=h.save('toppings',{name:'Queso extra',kind:'Adicional',price:3500,available:true});
 const flavor=h.save('toppings',{name:'Hawaiana',kind:'Sabor pizza sencilla',price:9000,available:true});assert.equal(flavor.price,0);
 const product=h.save('products',{name:'Producto fijo',category:'Carta',price:18000,available:true,modifiers:[{id:'extras',source:extra.kind,max:1,usePrice:true}]});
 const catalog=h.call('dp_get_catalog'),prepared={...product,modifiers:pricing.buildModifiers(product.modifiers,catalog.toppings)},selection={extras:[extra.id]};
 assert.equal(pricing.productUnitPrice(prepared,selection),21500);
 assert.equal(h.call('createOrder',{order:h.order(product,{items:[{productId:product.id,quantity:1,unitPrice:21500,selectionIds:selection}]})}).ok,true);
 const size=h.save('toppings',{name:'Mini',kind:'Tamaño pizza sencilla',price:47000,available:true}),before=JSON.stringify(h.sheets.get('Adicionales_Web').rows);
 const pizza={...product,modifiers:[...product.modifiers,{id:'size',source:size.kind,max:1,required:true,min:1,usePrice:true}]};
 const options={products:[pizza],toppings:[size,extra]},selected={...selection,size:[size.id]};
 assert.equal(pricing.productUnitPrice({...pizza,modifiers:pricing.buildModifiers(pizza.modifiers,options.toppings)},selected),50500);
 assert.equal(h.context.dpPriceOrderItems_([{productId:pizza.id,quantity:1,unitPrice:50500,selectionIds:selected}],options,'dinein',false)[0].unitPrice,50500);
 h.props.set('DP_SCHEMA_VERSION','old');h.context.ensureSystemReady_();
 assert.equal(JSON.stringify(h.sheets.get('Adicionales_Web').rows),before);assert.equal(h.call('dp_admin_catalog').toppings.find(option=>option.id===size.id).price,47000);
});

test('la actualización web mantiene compatibilidad hasta publicar Apps Script; el catálogo activa el cálculo nuevo',()=>{
 const h=harness({seedMenu:true}),catalog=h.call('dp_get_catalog'),product=catalog.products.find(item=>item.name==='Pizza La Pamplonita'),group=product.modifiers[0],size=catalog.toppings.find(item=>item.kind===group.source);
 assert.equal(catalog.pricingMode,'size-total-v1');
 const selections={[group.id]:[size.id]};
 const old={...product,modifiers:pricing.buildModifiers(product.modifiers,catalog.toppings,false)};
 assert.equal(pricing.productUnitPrice(old,selections),product.price+size.price);
 const current={...product,modifiers:pricing.buildModifiers(product.modifiers,catalog.toppings,true)};
 assert.equal(pricing.productUnitPrice(current,selections),size.price);
});

async function serve(run){
 const server=http.createServer((req,res)=>{
  const name=new URL(req.url,'http://local').pathname.slice(1)||'index.html',file=path.resolve(root,name);
  if(!file.startsWith(root+path.sep)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}
  res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.webp':'image/webp'})[path.extname(file)]||'application/octet-stream');res.end(fs.readFileSync(file));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));try{await run(`http://127.0.0.1:${server.address().port}`);}finally{await new Promise(resolve=>server.close(resolve));}
}

test('cliente móvil y escritorio: precio exacto, sabores sin precio, carrito, reedición y confirmación coinciden con el servidor',async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 try{await serve(async base=>{for(const width of [1440,390]){
  const h=harness({seedMenu:true}),catalog=h.call('dp_get_catalog'),simple=catalog.products.find(product=>product.name==='Pizza Hawaiana'),sizeGroup=simple.modifiers[0];
  let mini=h.save('toppings',{...catalog.toppings.find(option=>option.kind===sizeGroup.source&&option.name.startsWith('Mini')),price:47000});
  const ctx=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'}),page=await ctx.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/vendor/supabase.js',route=>route.abort());
  await page.route('https://script.google.com/**',route=>route.fulfill({json:h.call('dp_get_catalog')}));
  await page.goto(base+'/index.html',{waitUntil:'domcontentloaded'});await page.locator('#welcome-close').click();await page.waitForFunction(()=>document.querySelector('#catalog-connection').hidden);
  await page.locator('[data-category="Pizzas sencillas"]').click();await page.locator(`[data-add="${simple.id}"]`).click();
  const option=page.locator(`input[value="${mini.id}"]`).locator('..').locator('..');
  assert.match(await option.innerText(),/47\.000/);assert.doesNotMatch(await option.innerText(),/90\.000/);
  await option.click();assert.match(await page.locator('#detail-total').innerText(),/47\.000/,'No suma caja antes de elegir la entrega.');
  await page.locator('#add-product').click();
  mini=h.save('toppings',{...mini,price:48000});
  await page.evaluate(()=>{DonPierosPerformance.remove('catalog','local');DonPierosPerformance.remove('staff-public-catalog','local');});
  await page.reload({waitUntil:'domcontentloaded'});await page.locator('#welcome-close').click();await page.waitForFunction(()=>document.querySelector('#catalog-connection').hidden);
  const item=await page.evaluate(()=>JSON.parse(localStorage.getItem('don-pieros-cart-v2'))[0]);
  assert.equal(item.unitPrice,48000);assert.deepEqual(item.selections[sizeGroup.id],[mini.id]);
  const receipt=h.call('createOrder',{order:h.order(simple,{items:[{productId:item.productId,quantity:item.quantity,unitPrice:item.unitPrice,selectionIds:item.selections}]})});
  assert.equal(receipt.ok,true,receipt.error);assert.equal(receipt.total,50000);
  await page.locator('#nav-cart').click();await page.locator('[data-edit]').click();
  assert.equal(await page.locator(`input[value="${mini.id}"]`).isChecked(),true);assert.match(await page.locator('#detail-total').innerText(),/48\.000/);
  fs.mkdirSync(path.join(root,'artifacts'),{recursive:true});await page.locator('#product-overlay .sheet').screenshot({animations:'disabled',path:path.join(root,`artifacts/precio-tamano-${width}.png`)});
  await page.locator('#product-overlay .sheet-close').click();await page.locator('[data-category="Pizzas especiales"]').click();
  const combined=catalog.products.find(product=>product.name==='Pizza combinada');await page.locator(`[data-add="${combined.id}"]`).click();
  const flavorOptions=page.locator(`[data-modifier="${combined.modifiers[1].id}"] .option em`);
  assert.ok(await flavorOptions.count()>0);assert.ok((await flavorOptions.allTextContents()).every(text=>text==='Incluido'));
  assert.equal(await page.locator(`[data-modifier="${combined.modifiers[0].id}"]`).count(),1);assert.equal(await page.locator('#product-detail').evaluate(node=>node.scrollWidth<=node.clientWidth+1),true);
  assert.deepEqual(errors,[]);await ctx.close();
 }});}finally{await browser.close();}
});

test('administrador móvil y escritorio: grupos separados y formularios que distinguen precio de tamaño y sabor incluido',async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 try{await serve(async base=>{for(const width of [1440,390]){
  const catalog=harness({seedMenu:true}).call('dp_get_catalog'),ctx=await browser.newContext({viewport:{width,height:1000},serviceWorkers:'block',bypassCSP:true}),page=await ctx.newPage();
  await page.route('**/admin.html',route=>route.fulfill({contentType:'text/html;charset=utf-8',body:read('admin.html').replace(/<script\b[^>]*>[\s\S]*?<\/script>/g,'')}));
  await page.route('https://script.google.com/**',route=>route.fulfill({json:catalog}));
  await page.goto(base+'/admin.html',{waitUntil:'domcontentloaded'});await page.addStyleTag({path:path.join(root,'style.css')});
  for(const file of ['config.js','catalog-snapshot.js','performance.js','product-images.js','combined-pizza-pricing.js'])await page.addScriptTag({path:path.join(root,file)});
  await page.evaluate(()=>{document.body.classList.add('admin-authenticated');document.body.dataset.userRole='boss';window.DonPierosAdmin={getUser:()=>({id:'qa',role:'boss'}),getToken:()=> 'qa',db:{rpc:async()=>({data:false})}};window.DonPierosDates={dateTime:String};window.DonPierosLanguage={message:String};});
  await page.addScriptTag({content:read('online-admin.js').replace(/  mount\(\);[^\n]+void tick\(\);/,'  mount();window.loadCatalogForTest=loadCatalog;')});
  await page.evaluate(async()=>{document.querySelector('#webmenu').classList.add('section-active');await loadCatalogForTest();});
  await page.locator('[data-catalog="toppings"]').click();
  assert.equal(await page.locator('[data-option-role]').count(),3);assert.match(await page.locator('[data-option-role="extra"]').innerText(),/No hay adicionales configurados/);
  assert.doesNotMatch(await page.locator('[data-option-role="flavor"]').innerText(),/\$\s*0/);
  await page.locator('[data-option-role="size"] [data-dp-edit]').first().click();
  assert.match(await page.locator('#dp-option-price-field').innerText(),/Precio completo/);assert.equal(await page.locator('#dp-option-price-field input').getAttribute('readonly'),null);
  await page.locator('#dp-item-dialog').evaluate(dialog=>dialog.close());
  await page.locator('[data-option-role="flavor"] [data-dp-edit]').first().click();
  assert.equal(await page.locator('#dp-option-price-field input').inputValue(),'0');assert.notEqual(await page.locator('#dp-option-price-field input').getAttribute('readonly'),null);
  await page.locator('#dp-item-dialog').evaluate(dialog=>dialog.close());
  const combinedMini=catalog.toppings.find(option=>option.kind==='Tamaño pizza combinada'&&option.name.startsWith('Mini'));
  const combinedCard=page.locator(`[data-dp-edit="${combinedMini.id}"]`).locator('..').locator('..');
  assert.match(await combinedCard.innerText(),/47\.000[\s\S]*solo sencillos[\s\S]*50\.000[\s\S]*con especial/);
  await combinedCard.locator('[data-dp-edit]').click();
  assert.equal(await page.locator('#dp-option-price-field input').inputValue(),'47000');
  assert.notEqual(await page.locator('#dp-option-price-field input').getAttribute('readonly'),null);
  assert.match(await page.locator('#dp-option-price-field').innerText(),/50\.000/);
  await page.locator('#dp-item-dialog').evaluate(dialog=>dialog.close());
  assert.equal(await page.locator('#dp-catalog-list').evaluate(node=>node.scrollWidth<=node.clientWidth+1),true);
  await page.locator('[data-option-role="size"]').screenshot({path:path.join(root,`artifacts/admin-tamanos-${width}.png`)});
  await ctx.close();
 }});}finally{await browser.close();}
});
