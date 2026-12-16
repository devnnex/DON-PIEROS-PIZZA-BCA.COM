const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {chromium,webkit}=require('playwright-core');
const root=path.resolve(__dirname,'..'),read=name=>fs.readFileSync(path.join(root,name),'utf8');
const snapshot={window:{}};require('node:vm').runInNewContext(read('catalog-snapshot.js'),snapshot);
const catalog=snapshot.window.DonPierosCatalogSnapshot.catalog;
const types={'.js':'application/javascript','.css':'text/css','.html':'text/html','.png':'image/png','.webmanifest':'application/manifest+json'};
test('domicilio sugiere un barrio desde la dirección y suma la tarifa al seleccionarlo',async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 try{await serverFor(async base=>{
  const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'}),page=await context.newPage();
  page.setDefaultTimeout(8000);
  await context.route('https://script.google.com/**',route=>route.fulfill({json:{...catalog,neighborhoods:[
   {id:'local',name:'Ciudad Bolívar',delivery_fee:6000,available:true},
   {id:'distant',name:'Simón Bolívar',delivery_fee:7000,available:true}
  ]}}));
  await page.goto(base+'/index.html',{waitUntil:'domcontentloaded'});
  await page.locator('#welcome-close').click();
  await page.waitForFunction(()=>document.querySelector('#catalog-connection').hidden);
  const product=catalog.products.find(item=>item.available&&item.category==='Bebidas'&&!(item.modifiers||[]).length);
  await page.locator('[data-add="'+product.id+'"]').click();
  await page.locator('#add-product').click();
  await page.locator('#nav-cart').click();
  await page.locator('#go-checkout').click();
  await page.locator('label:has([name="fulfillment"][value="delivery"])').click();
  await page.locator('[name="address"]').fill('Calle 12 #34-56, Ciudad Bolviar');
  const option=page.locator('#neighborhood-suggestions button').first();
  assert.equal(await option.textContent(),'Ciudad Bolívar');
  await option.click();
  assert.equal(await page.locator('[name="neighborhood"]').inputValue(),'Ciudad Bolívar');
  assert.doesNotMatch(await page.locator('.summary').textContent(),/Domicilio/);
  assert.doesNotMatch(await page.locator('#neighborhood-help').textContent(),/6[.,]000/);
  const amount=id=>page.locator(id).textContent().then(value=>Number(value.replace(/\D/g,'')));
  assert.equal(await amount('#checkout-total'),product.price+6000);
  await page.locator('[name="neighborhood"]').fill('simon boli');
  assert.equal(await page.locator('#neighborhood-suggestions button').first().textContent(),'Simón Bolívar');
  await context.close();
 });}finally{await browser.close();}
});
async function serverFor(run){
 const server=http.createServer((req,res)=>{const name=new URL(req.url,'http://local').pathname.slice(1)||'index.html',file=path.resolve(root,name);if(!file.startsWith(root+path.sep)||!fs.existsSync(file)){res.writeHead(404);return res.end();}res.setHeader('Content-Type',(types[path.extname(file)]||'text/plain')+';charset=utf-8');res.end(fs.readFileSync(file));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));try{await run('http://127.0.0.1:'+server.address().port);}finally{await new Promise(resolve=>server.close(resolve));}
}
for(const engine of ['chromium','webkit'])test(engine+': primera visita muestra carta antes de la red; sigue usable sin almacenamiento, realtime ni APIs opcionales',async()=>{
 const browser=await (engine==='chromium'?chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'}):webkit.launch({headless:true,...(process.env.WEBKIT_PATH?{executablePath:process.env.WEBKIT_PATH}:{})}));
 try{await serverFor(async base=>{
  for(const restricted of [false,true]){
   const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'}),page=await context.newPage(),errors=[],held=[];let reads=0;
   page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(8000);
   if(restricted)await context.addInitScript(()=>{
    Object.defineProperty(window,'localStorage',{get(){throw new DOMException('Blocked','SecurityError');}});
    window.structuredClone=undefined;window.AbortController=undefined;
   });
   await context.route('**/vendor/supabase.js',route=>route.abort());
   await context.route('https://script.google.com/**',route=>{reads++;held.push(route);});
   await page.goto(base+'/index.html',{waitUntil:'domcontentloaded'});
   await page.waitForFunction(()=>document.querySelectorAll('#products .product-card').length>0);
   assert.equal(held.length,1,'Precarga y pantalla comparten la descarga');
   assert.equal(await page.locator('#products .product-card').count(),catalog.products.length,'Carta incluida incluso en primera visita sin caché');
   await page.locator('#welcome-close').click();
   const simple=catalog.products.find(item=>item.available&&!(item.modifiers||[]).length);
   await page.locator('[data-add="'+simple.id+'"]').click();await page.locator('#add-product').click();
   assert.equal(await page.locator('.cart-count').first().textContent(),'1');
   await held.shift().fulfill({json:catalog});
   await page.waitForFunction(()=>document.querySelector('#catalog-connection').hidden);
   await page.evaluate(()=>DonPierosPerformance.loadCatalog());assert.equal(reads,1);
   assert.deepEqual(errors,[]);
   await context.close();
  }
 });}finally{await browser.close();}
});
test('conexión fallida conserva carta; Reintentar actualiza precio y disponibilidad sin recargar',async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 try{await serverFor(async base=>{
  const context=await browser.newContext({serviceWorkers:'block'}),page=await context.newPage();let failing=true,reads=0;
  await context.route('https://script.google.com/**',route=>{reads++;return failing?route.abort():route.fulfill({json:{...catalog,products:catalog.products.map((item,index)=>index?item:{...item,price:12345,available:false})}});});
  await page.goto(base+'/index.html',{waitUntil:'domcontentloaded'});await page.locator('#welcome-close').click();
  await page.locator('#catalog-connection').waitFor();assert.equal(reads,2,'Reintento automático acotado');
  assert.equal(await page.locator('#products .product-card').count(),catalog.products.length);
  failing=false;await page.locator('[data-retry-catalog]').click();
  await page.waitForFunction(()=>document.querySelector('#catalog-connection').hidden);
  assert.equal(await page.locator('[data-add="'+catalog.products[0].id+'"]').isDisabled(),true);
  assert.equal(reads,3);await context.close();
 });}finally{await browser.close();}
});
test('Menú online muestra la copia al abrir; el diseño nuevo afecta solamente Tamaños y opciones',async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 try{await serverFor(async base=>{
  const context=await browser.newContext({serviceWorkers:'block',bypassCSP:true}),page=await context.newPage(),held=[];page.setDefaultTimeout(8000);
  await context.route('**/admin.html',route=>route.fulfill({contentType:'text/html;charset=utf-8',body:read('admin.html').replace(/<script\b[^>]*>[\s\S]*?<\/script>/g,'')}));
  await context.route('https://script.google.com/**',route=>held.push(route));
  await page.goto(base+'/admin.html',{waitUntil:'domcontentloaded'});
  await page.addStyleTag({path:path.join(root,'style.css')});
  const css=read('online-admin.css'),premiumStart=css.indexOf('/* Tarjetas del cat');
  await page.addStyleTag({content:css.slice(0,premiumStart)});
  for(const file of ['config.js','catalog-snapshot.js','performance.js','product-images.js','combined-pizza-pricing.js'])await page.addScriptTag({path:path.join(root,file)});
  await page.evaluate(()=>{
   document.body.classList.add('admin-authenticated');document.body.dataset.userRole='boss';
   window.DonPierosAdmin={getUser:()=>({id:'qa',role:'boss'}),getToken:()=> 'qa',db:{rpc:async()=>({data:false})}};
   window.DonPierosDates={dateTime:String};window.DonPierosLanguage={message:String};
  });
  await page.addScriptTag({content:read('online-admin.js').replace('setInterval(tick,3000);void tick();','window.catalogLoadForQA=loadCatalog;')});
  await page.evaluate(()=>{document.querySelector('#webmenu').classList.add('section-active');void catalogLoadForQA();});
  await page.waitForFunction(()=>document.querySelectorAll('#dp-catalog-list .dp-menu-card').length>0);
  assert.equal(held.length,1,'Una verificacion privada en segundo plano');
  const productStyles=()=>page.locator('#dp-catalog-list .dp-menu-card').first().evaluate(card=>[card,card.querySelector('h3'),card.querySelector('[data-dp-edit]')].map(el=>{const s=getComputedStyle(el);return [s.padding,s.backgroundImage,s.backgroundColor,s.borderColor,s.fontSize,s.color];}));
  const before=await productStyles();await page.addStyleTag({content:css.slice(premiumStart)});assert.deepEqual(await productStyles(),before,'Productos conserva exactamente sus estilos anteriores');
  await page.locator('[data-catalog="toppings"]').click();
  assert.equal(await page.locator('#webmenu').getAttribute('data-catalog-kind'),'toppings');
  assert.equal(await page.locator('#dp-catalog-list [data-dp-edit]').first().evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(247, 242, 230)');
  await held.shift().fulfill({json:{...catalog,deliverySectors:[
   {id:1,fee:6000,version:0},{id:2,fee:6000,version:0}
  ],neighborhoods:[
   {id:'galan',version:0,name:'Galán',delivery_fee:6000,delivery_sector:1,available:true},
   {id:'arenal',name:'Arenal',delivery_fee:6000,delivery_sector:2,available:true}
  ]}});
  await page.waitForFunction(()=>document.querySelector('#dp-menu-status').textContent.startsWith('Menú actualizado'));
  assert.equal(await page.evaluate(()=>DonPierosPerformance.read('admin-catalog:qa',10000,'local').products.length),catalog.products.length);
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('donpieros-open-catalog',{detail:'neighborhoods'})));
  const firstSector=page.locator('.dp-sector').first();
  assert.match(await firstSector.textContent(),/Sector 1.*Galán/s);
  await firstSector.locator('[name="fee"]').fill('6500');
  await firstSector.getByRole('button',{name:'Guardar tarifa'}).click();
  await page.waitForFunction(()=>document.querySelector('#dp-menu-status').textContent==='Guardando tarifa…');
  const save=held.shift();
  assert.deepEqual(save.request().postDataJSON().payload,{id:'galan',version:0,fee:6500});
  await save.fulfill({json:{ok:true,item:{id:'galan',delivery_fee:6500,version:1}}});
  await page.getByText('Tarifa guardada para Galán.').waitFor();
  assert.equal(await firstSector.locator('input').inputValue(),'6500');
  assert.equal(await page.locator('.dp-sector').nth(1).locator('input').inputValue(),'6000');
  await page.locator('#dp-neighborhood-query').fill('galan');
  assert.equal(await page.locator('.dp-sector').count(),1);
  assert.equal(await page.locator('#dp-neighborhood-count').textContent(),'1 barrio');
  await page.locator('#dp-neighborhood-sector').selectOption('2');
  assert.match(await page.locator('#dp-catalog-list').textContent(),/No hay barrios/);
  await page.locator('#dp-neighborhood-query').fill('');
  assert.match(await page.locator('.dp-sector').textContent(),/Arenal/);
  await page.locator('#dp-menu-refresh').click();
  await held.shift().fulfill({json:{...catalog,neighborhoods:[
   {id:'galan',name:'Galán',delivery_fee:6000,sort_order:100,available:true},
   {id:'arenal',name:'Arenal',delivery_fee:6000,sort_order:200,available:true}
  ]}});
  await page.locator('.dp-menu-card').waitFor();
  assert.equal(await page.locator('.dp-menu-card h3').allTextContents().then(names=>names.join()),'Arenal');
  assert.equal(await page.locator('.dp-neighborhood-badge').textContent(),'Sector 2');
  assert.equal(await page.locator('.dp-neighborhood-price').evaluate(el=>getComputedStyle(el).fontWeight),'900');
  const actionColors=await page.locator('.dp-neighborhood-card footer button').evaluateAll(buttons=>buttons.map(button=>getComputedStyle(button).backgroundColor));
  assert.equal(new Set(actionColors).size,2);
  await context.close();
 });}finally{await browser.close();}
});
test('mesa QR: el menú comparte la selección con el chat y conserva el carrito web',async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 try{await serverFor(async base=>{
  const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'}),page=await context.newPage();
  page.setDefaultTimeout(8000);
  await context.route('https://**/*',route=>route.request().url().startsWith('https://script.google.com/')?route.fulfill({json:catalog}):route.abort());
  await page.route('**/app.js?*',route=>route.fulfill({contentType:'application/javascript',body:read('app.js')
    .replace('  return { init };','  return { init, state, bindClient };')
    .replace('document.addEventListener("DOMContentLoaded", App.init);','App.state.currentTable={id:"qr1",table_number:7};App.bindClient();')}));
  await page.goto(base+'/mesa.html?table=7');
  await page.evaluate(()=>localStorage.setItem('don-pieros-cart-v2','[]'));
  await page.locator('#tableMenuButton').click();
  const frame=page.frameLocator('#tableMenu iframe');
  await frame.locator('#welcome-close').click();
  const product=catalog.products.find(item=>item.available&&item.category==='Bebidas'&&!(item.modifiers||[]).length);
  await frame.locator('[data-add="'+product.id+'"]').click();
  await frame.locator('#add-product').click();
  await frame.locator('#nav-cart').click();
  await frame.locator('#go-checkout').click();
  await page.locator('#tableMenu').waitFor({state:'hidden'});
  assert.ok((await page.locator('#assistantInput').inputValue()).includes(product.name));
  assert.equal(await page.evaluate(()=>localStorage.getItem('don-pieros-cart-v2')),'[]');
  assert.equal(new URL(page.url()).search,'?table=7');
 });}finally{await browser.close();}
});
