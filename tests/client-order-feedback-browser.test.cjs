const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {chromium}=require('playwright-core');
const {harness}=require('./helpers/don-pieros-gas.cjs');
const root=path.resolve(__dirname,'..');

test('index: rechazo visible en el formulario sin aviso flotante; respuesta perdida se recupera sin duplicar',async()=>{
 const server=http.createServer((req,res)=>{
  const file=path.resolve(root,new URL(req.url,'http://local').pathname.slice(1)||'index.html');
  if(!file.startsWith(root+path.sep)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}
  res.setHeader('Content-Type',({'.html':'text/html;charset=utf-8','.js':'text/javascript','.css':'text/css','.png':'image/png','.webp':'image/webp'})[path.extname(file)]||'application/octet-stream');res.end(fs.readFileSync(file));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 try{for(const width of [390,1440]){
  const h=harness({seedMenu:true}),catalog=h.call('dp_get_catalog'),product=catalog.products.find(p=>p.name==='Pizza combinada');
  const [sizeGroup,flavorGroup]=product.modifiers;
  const size=catalog.toppings.find(t=>t.kind===sizeGroup.source&&t.name.startsWith('Mediana'));
  const flavors=['Hawaiana','La Pamplonita'].map(name=>catalog.toppings.find(t=>t.kind===flavorGroup.source&&t.name===name));
  const ctx=await browser.newContext({viewport:{width,height:1000},serviceWorkers:'block'}),page=await ctx.newPage(),errors=[],sent=[];
  page.setDefaultTimeout(10000);page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/vendor/supabase.js',route=>route.abort());
  await page.route('**/*.supabase.co/**',route=>route.abort());
  await page.route('https://script.google.com/**',async route=>{
   const body=route.request().postDataJSON();
   if(body?.action!=='createOrder')return route.fulfill({json:catalog});
   sent.push(body.order);
   if(sent.length===1)return route.fulfill({json:{ok:false,code:'ORDER_VALIDATION',error:'El precio de Pizza combinada cambió. Actualiza la carta antes de confirmar.'}});
   const result=h.call('createOrder',{order:body.order});assert.equal(result.ok,true,result.error);
   if(sent.length===2)return route.abort('failed');
   assert.equal(result.duplicate,true);return route.fulfill({json:result});
  });
  await page.goto('http://127.0.0.1:'+server.address().port+'/index.html');
  await page.locator('#welcome-close').click();await page.waitForFunction(()=>document.querySelector('#catalog-connection').hidden);
  await page.locator(`[data-add="${product.id}"]`).click();
  await page.locator(`#product-detail input[value="${size.id}"]`).check();
  for(const flavor of flavors)await page.locator(`#product-detail input[value="${flavor.id}"]`).check();
  await page.locator('#add-product').click();await page.locator('#nav-cart').click();await page.locator('#go-checkout').click();
  await page.locator('[name="fulfillment"][value="pickup"]').locator('..').click();
  await page.locator('[name="name"]').fill('Laura');await page.locator('[name="phone"]').fill('3001234567');
  await page.locator('[name="payment"][value="efectivo"]').locator('..').click();
  await page.locator('#confirm-order').click();await page.locator('.checkout-order-error').waitFor();
  assert.match(await page.locator('.checkout-order-error').textContent(),/No pudimos enviar tu pedido/);
  assert.doesNotMatch(await page.locator('body').innerText(),/El precio de Pizza combinada cambió|Actualiza la carta antes de confirmar|Confirma el estado de tu pedido/);
  assert.equal(sent[0].items[0].unitPrice,70000,'Conserva la tarifa actual de la web.');
  assert.equal(await page.locator('#toast').isVisible(),false);
  assert.equal(await page.locator('#retry-pending').count(),0);
  assert.equal(await page.locator('[name="name"]').inputValue(),'Laura');
  assert.equal(await page.evaluate(()=>localStorage.getItem('don_pieros_pending_order_v1')),null);
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('don-pieros-cart-v2')).length),1);
  await page.locator('#confirm-order').click();await page.locator('#retry-pending').waitFor();
  assert.equal(await page.locator('#cart-title').textContent(),'Verificar pedido');
  assert.equal(await page.locator('#toast').isVisible(),false);
  const pending=await page.evaluate(()=>JSON.parse(localStorage.getItem('don_pieros_pending_order_v1')));
  assert.equal(pending.order.requestId,sent[1].requestId);
  assert.notEqual(sent[0].requestId,sent[1].requestId);
  await page.reload();await page.locator('#welcome-close').click();await page.locator('#nav-cart').click();
  await page.locator('#retry-pending').click();await page.locator('.success-celebration').waitFor();
  assert.equal(sent[2].requestId,sent[1].requestId);
  assert.equal(h.sheets.get('Ordenes_Web').rows.length,2);
  assert.equal(await page.locator('.checkout-order-error').count(),0);
  assert.equal(await page.locator('#toast').isVisible(),false);
  assert.deepEqual(errors,[]);await ctx.close();
 }}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});
