const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {chromium}=require('playwright-core');
const {harness}=require('./helpers/don-pieros-gas.cjs');
const root=path.resolve(__dirname,'..');
const instrument=source=>source.replace('  return { init };','  return { init, state, createWalkInSale, openConsumptionDialog, openScannedTable };').replace('document.addEventListener("DOMContentLoaded", App.init);','window.saleTest=App;');
async function fixture(width=1440,role='boss',{photos=false}={}){
  const backend=harness({seedMenu:true}),catalog=backend.call('dp_get_catalog');
  const server=http.createServer((req,res)=>{
    const name=new URL(req.url,'http://local').pathname.slice(1);
    if(name==='admin.html'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(fs.readFileSync(path.join(root,name),'utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/g,'').replace('<head>','<head><link rel="stylesheet" href="/style.css">'));}
    else if(name.endsWith('.css')||name.startsWith('images/')){try{res.end(fs.readFileSync(path.join(root,name)));}catch{res.writeHead(404);res.end();}}
    else{res.writeHead(404);res.end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  if(photos){
    catalog.products.find(product=>product.name==='Porción hawaiana').image_url=base+'/images/ejemplos/pizza-hawaiana.webp';
    catalog.products.find(product=>product.name==='Porción mexicana').image_path='products/porcion-guardada.webp';
  }
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  const context=await browser.newContext({viewport:{width,height:950},bypassCSP:true}),page=await context.newPage(),errors=[];
  if(photos)await context.route('https://fixture.supabase.co/storage/v1/object/public/product-images/**',route=>route.fulfill({contentType:'image/webp',body:fs.readFileSync(path.join(root,'images/ejemplos/pizza-porcion.webp'))}));
  page.setDefaultTimeout(10000);page.on('pageerror',error=>errors.push(error.message));
  await page.exposeFunction('backendCall',(action,payload)=>backend.call(action,payload));
  await page.goto(`http://127.0.0.1:${server.address().port}/admin.html`);
  for(const file of ['admin-customer-inputs.js','individual-sales-sync.js','sales-shift.js','order-labels.js','order-details.js','packaging.js','thermal-print.js','vendor/jspdf.umd.min.js'])await page.addScriptTag({path:path.join(root,file)});
  await page.addScriptTag({content:instrument(fs.readFileSync(path.join(root,'app.js'),'utf8'))});
  await page.evaluate(({catalog,role})=>{
    document.body.classList.add('admin-authenticated');
    Object.assign(saleTest.state,{page:'admin',currentUser:{id:'qa-'+role,role,full_name:'Caja QA'},authToken:'test',business:{business_name:'Don Pieros',tips_enabled:false},sessions:[],tables:[{id:'table-a',table_number:1,table_name:'Mesa 1',is_active:true},{id:'table-b',table_number:2,table_name:'Mesa 2',is_active:true}],activeAdminSection:'dashboard'});
    if(role==='waiter')document.querySelector('#service').classList.add('section-active');
    window.testCatalog=catalog;window.sent=[];window.failSend=false;
    DonPierosAdmin.db={rpc:(name,payload)=>({abortSignal:async()=>{
      if(name==='dp_save_waiter_comanda'){
        sent.push(payload);if(failSend)throw Error('Sin conexión de prueba');
        const comanda={id:payload.p_comanda_id,table_id:payload.p_table_id,session_id:'session-a',version:1,items:payload.p_items,notes:payload.p_notes,updated_at:new Date().toISOString()};
        const session={id:'session-a',table_id:payload.p_table_id,status:'open',session_items:payload.p_items.map(line=>({id:line.id,item_name:line.name,quantity:line.quantity,unit_price:line.unit_price,waiter_comanda_id:comanda.id,waiter_options:line.options,waiter_line_notes:line.notes,status:'served'}))};
        return {data:{comanda,session}};
      }
      return {data:{orders:[]}};
    }})};
    DonPierosAdmin.refreshOperations=async()=>{};
    window.DonPierosPerformance={read:key=>key==='catalog'?testCatalog:null,write(){}};
    window.DonPierosImages={resolve:()=> 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'};
    window.DonPierosLanguage={message:error=>error?.message||String(error)};
    window.DonPierosDates={dateTime:value=>String(value)};
    window.DON_PIEROS_CONFIG={supabaseUrl:'https://fixture.supabase.co',appsScriptUrl:'https://script.google.com/macros/s/fixture/exec'};
    window.fetch=async(_url,options={})=>{
      const {action='',payload={}}=options.body?JSON.parse(options.body):{};
      if(action==='dp_save_individual_sale')return new Response(JSON.stringify(await backendCall(action,payload)),{status:200});
      return new Response(JSON.stringify(action.includes('catalog')?{ok:true,...testCatalog}:{ok:true,items:[],orders:[],shifts:[],everInitialized:true}),{status:200});
    };
    window.DonPierosThermal.print=async popup=>{window.printHtml=popup.document.body.innerHTML;return {};};
  },{catalog,role});
  if(photos){
    await page.evaluate(()=>{window.preloadImageCalls=0;window.Image=new Proxy(Image,{construct(target,args,newTarget){window.preloadImageCalls++;return Reflect.construct(target,args,newTarget);}});});
    await page.addScriptTag({path:path.join(root,'product-images.js')});
  }
  for(const file of ['combined-pizza-pricing.js','pos-additions.js','waiter-orders.js'])await page.addScriptTag({path:path.join(root,file)});
  return {page,catalog,errors,backend,browser,async close(){await browser.close();await new Promise(resolve=>server.close(resolve));}};
}
test('Quick Order: productos primero, adicionales por porción, edición estable y datos al final en móvil y escritorio',async()=>{
  for(const width of [1440,768,390,360]){
    const f=await fixture(width),{page,catalog}=f;
    try{
      await page.evaluate(()=>saleTest.createWalkInSale());
      if(width===1440){
        const initial=await page.locator('[data-dw-product]').evaluateAll(nodes=>nodes.map(node=>testCatalog.products.find(product=>product.id===node.dataset.dwProduct).category));
        assert.equal(new Set(initial).size,1,'Al abrir se muestra una sola categoría.');
        await page.locator('#dw-manager-search').fill('pollo');
        const results=await page.locator('[data-dw-product]').evaluateAll(nodes=>nodes.map(node=>testCatalog.products.find(product=>product.id===node.dataset.dwProduct).category));
        assert.ok(new Set(results).size>1,'El buscador consulta toda la carta.');
        assert.equal(await page.locator('.qo-category-heading').count(),new Set(results).size,'Los resultados se agrupan por categoría.');
      }
      await page.locator('[data-dw-manager-category="Porciones"]').click();
      const portion=catalog.products.find(p=>p.name==='Porción hawaiana');
      await page.locator(`[data-dw-product="${portion.id}"]`).click();
      assert.equal(await page.locator('#dw-product-dialog').evaluate(dialog=>dialog.open),false,'Un producto simple se agrega en un toque.');
      await page.locator(`[data-dw-product="${portion.id}"]`).click();
      assert.equal(await page.evaluate(()=>saleTest.state.sessions[0].session_items.filter(row=>row.status!=='cancelled').length),1);
      assert.equal(await page.evaluate(()=>saleTest.state.sessions[0].session_items[0].quantity),2);
      if(width<761)await page.locator('.qo-mobile-bar [data-qo-toggle]').click();
      await page.locator('[data-qo-edit]').click();
      assert.equal(await page.locator('#dw-product-customer').count(),0,'El producto no exige datos de cliente.');
      await page.locator('.qo-additions summary').click();
      await page.locator('[data-qo-extra="Pollo"]').fill('1');
      await page.locator('[data-qo-extra="Pollo"]').dispatchEvent('change');
      await page.locator('#dw-add-product').click();
      const line=await page.evaluate(()=>saleTest.state.sessions[0].session_items[0]);
      assert.equal(line.unit_price,portion.price+1000);assert.equal((line.notes.match(/Adicionales:/g)||[]).length,1);
      await page.locator('[data-qo-edit]').click();
      await page.locator('#dw-add-product').click();
      assert.equal(await page.evaluate(()=>saleTest.state.sessions[0].session_items[0].unit_price),portion.price+1000,'Editar no acumula otra vez el adicional.');
      assert.equal(await page.locator('#dw-catalog-dialog').evaluate(node=>node.scrollWidth<=node.clientWidth+1),true,'El catálogo no desborda la pantalla.');
      fs.mkdirSync(path.join(root,'artifacts'),{recursive:true});
      await page.locator('#dw-catalog-dialog').screenshot({path:path.join(root,`artifacts/quick-order-${width}.png`)});
      await page.locator('#dw-manager-search').fill('no existe');
      assert.equal(await page.locator('[data-dw-product]').count(),0);assert.match(await page.locator('#qo-manager-cart').innerText(),/hawaiana/i);
      await page.locator('#dw-manager-search').fill('');
      if(width<761)await page.locator('.qo-cart-close').click();
      await page.locator(width<761?'.qo-mobile-bar [data-qo-checkout]':'#qo-manager-cart [data-qo-checkout]').click();
      await page.locator('#qo-customer-form [type=submit]').click();
      assert.equal(await page.locator('#dw-review-dialog').evaluate(dialog=>dialog.open),true);
      await page.locator('#qo-customer-form [name=customer]').fill('Laura');
      await page.locator('#qo-customer-form [name=phone]').fill('3001234567');
      await page.locator('#qo-customer-form [name=fulfillment]').selectOption('delivery');
      await page.locator('#qo-customer-form [name=address]').fill('Calle 10 # 20-30');
      await page.locator('#qo-customer-form [name=notes]').fill('Salsa aparte');
      assert.match(await page.locator('#qo-final-total').innerText(),new RegExp(((portion.price+1500)*2).toLocaleString('es-CO').replace(/\./g,'\\.')));
      assert.equal(await page.locator('#dw-review-dialog').evaluate(node=>node.scrollWidth<=node.clientWidth+1),true);
      await page.locator('#qo-customer-form [data-dw-close]').first().click();
      await page.locator(width<761?'.qo-mobile-bar [data-qo-checkout]':'#qo-manager-cart [data-qo-checkout]').click();
      assert.equal(await page.locator('#qo-customer-form [name=customer]').inputValue(),'LAURA');
      await page.locator('#qo-customer-form [type=submit]').click();
      await page.waitForFunction(()=>!document.querySelector('#dw-review-dialog').open).catch(async error=>{throw Error(error.message+' · '+await page.locator('#qo-checkout-error').innerText()+' · '+JSON.stringify(f.errors));});
      const saved=await page.evaluate(()=>saleTest.state.sessions[0]);
      assert.equal(saved.session_items[0].unit_price,portion.price+1500);assert.equal(saved.customer_phone,'3001234567');
      assert.equal((saved.session_items[0].notes.match(/Adicionales:/g)||[]).length,1);
      assert.equal(await page.evaluate(()=>(printHtml.match(/Adicionales:/gi)||[]).length),1,'La comanda imprime los adicionales una sola vez.');
      assert.ok(f.backend.sheets.get('Ventas_Individuales')||f.backend.sheets.size>0);
      assert.deepEqual(f.errors,[]);
    }finally{await f.close();}
  }
});
test('Quick Order: mesa, variantes y adicional de $5.000 conservan la selección al fallar el envío',async()=>{
  const f=await fixture(),{page,catalog}=f;
  try{
    await page.evaluate(()=>saleTest.openConsumptionDialog('',{pendingTableId:'table-a'}));
    assert.equal(await page.locator('#dw-catalog-dialog').evaluate(dialog=>dialog.open),true,'Abrir la mesa entra directamente al catálogo.');
    const pizza=catalog.products.find(p=>p.name==='Pizza La Pamplonita');
    await page.locator(`[data-dw-product="${pizza.id}"]`).click();
    await page.locator('#dw-add-product').click();
    assert.match(await page.locator('#dw-product-error').innerText(),/obligatorias/);
    const option=catalog.toppings.find(row=>row.kind===pizza.modifiers[0].source&&row.name.startsWith('Mini'));
    await page.locator(`#dw-product-body input[value="${option.id}"]`).check();
    await page.locator('.qo-additions summary').click();await page.locator('[data-qo-extra="Salami"]').fill('1');await page.locator('[data-qo-extra="Salami"]').dispatchEvent('change');
    await page.locator('#dw-add-product').click();
    assert.equal(await page.locator('#dw-catalog-dialog').evaluate(dialog=>dialog.open),true);
    assert.match(await page.locator('#qo-manager-cart').innerText(),/Adicionales: Salami/);
    await page.locator('#qo-manager-cart [data-qo-review]').click();
    await page.evaluate(()=>failSend=true);await page.locator('#dw-send-order').click();
    await page.waitForFunction(()=>document.querySelector('#dw-send-error').textContent.includes('Sin conexión'));
    const payload=await page.evaluate(()=>sent[0]);
    assert.equal(payload.p_items[0].unit_price,5000+Number(option.price));
    assert.match(payload.p_items[0].notes,/Adicionales: Salami · \$5\.000 c\/u/);
    assert.equal(await page.locator('.dw-review-lines article').count(),1);assert.deepEqual(f.errors,[]);
  }finally{await f.close();}
});
test('mesero móvil: pedido individual sin datos iniciales y dirección exigida al enviar',async()=>{
  const f=await fixture(390,'waiter'),{page,catalog}=f;
  try{
    await page.evaluate(()=>{DonPierosAdmin.createStaffOrder=async order=>{sent.push(order);return {orderId:'QA-1',total:order.items.reduce((sum,item)=>sum+item.unitPrice*item.quantity,0)};};});
    await page.locator('[data-dw-individual]').click();
    await page.locator('[data-dw-category="Porciones"]').click();
    const portion=catalog.products.find(p=>p.name==='Porción hawaiana');
    await page.locator(`[data-dw-product="${portion.id}"]`).click();
    await page.locator('[data-dw-review]').click();
    await page.locator('#dw-send-order').click();assert.match(await page.locator('#dw-send-error').innerText(),/entrega/);
    await page.locator('#dw-individual-customer').fill('Carlos');
    await page.locator('#dw-individual-phone').fill('3001234567');
    await page.locator('#qo-staff-delivery').selectOption('delivery');
    await page.locator('#dw-send-order').click();assert.match(await page.locator('#dw-send-error').innerText(),/dirección/);
    await page.locator('#qo-staff-address').fill('Carrera 10 # 5-20');
    await page.locator('#dw-send-order').click();
    await page.waitForFunction(()=>!document.querySelector('#dw-review-dialog').open);
    const sent=await page.evaluate(()=>window.sent);assert.equal(sent.length,1);assert.equal(sent[0].address,'CARRERA 10 # 5-20');
    assert.equal(sent[0].items[0].unitPrice,portion.price);assert.equal(sent[0].items[0].fulfillment,'delivery');
    assert.equal(await page.locator('[data-qo-charge]').count(),0,'El mesero no recibe accesos de cobro.');assert.deepEqual(f.errors,[]);
  }finally{await f.close();}
});
test('mesa ocupada: conserva consumo registrado y nueva selección al cambiar categoría y volver a abrir',async()=>{
  const f=await fixture(1440,'waiter'),{page,catalog}=f;
  try{
    await page.evaluate(()=>{
      saleTest.state.sessions.push({id:'occupied',table_id:'table-a',status:'open',session_items:[{id:'previous',item_name:'Consumo anterior',quantity:1,unit_price:12000,status:'served'}]});
      DonPierosWaiter.openTable('table-a');
    });
    assert.equal(await page.locator('#dw-account-view').isVisible(),true,'Una mesa ocupada abre su consumo.');
    await page.locator('.dw-tabs [data-dw-tab="menu"]').click();
    assert.match(await page.locator('#qo-waiter-cart .qo-recorded').innerText(),/12\.000/);
    await page.locator('[data-dw-category="Porciones"]').click();
    const portion=catalog.products.find(p=>p.name==='Porción hawaiana');
    await page.locator(`[data-dw-product="${portion.id}"]`).click();
    await page.locator('[data-dw-category="Bebidas"]').click();
    assert.match(await page.locator('#qo-waiter-cart .qo-cart-lines').innerText(),/hawaiana/i);
    await page.locator('[data-dw-home]').click();await page.locator('[data-dw-table="table-a"]').click();
    await page.locator('.dw-tabs [data-dw-tab="menu"]').click();
    assert.match(await page.locator('#qo-waiter-cart .qo-cart-lines').innerText(),/hawaiana/i);
    assert.equal(await page.evaluate(()=>saleTest.state.sessions[0].session_items.length),1,'La nueva selección no se registra antes de confirmarla.');
    assert.deepEqual(f.errors,[]);
  }finally{await f.close();}
});
test('venta individual: retirar consumos conserva el permiso exclusivo del jefe',async()=>{
  const f=await fixture(1440,'admin'),{page,catalog}=f;
  try{
    await page.evaluate(()=>saleTest.createWalkInSale());
    await page.locator('[data-dw-manager-category="Porciones"]').click();
    const portion=catalog.products.find(p=>p.name==='Porción hawaiana');
    await page.locator(`[data-dw-product="${portion.id}"]`).click();
    assert.equal(await page.locator('#qo-manager-cart [data-qo-remove]').isDisabled(),true);
    const rejected=await page.evaluate(()=>{const session=saleTest.state.sessions[0];try{DonPierosAdmin.removeIndividualProduct(session.id,session.session_items[0].id);return false;}catch{return true;}});
    assert.equal(rejected,true);assert.equal(await page.evaluate(()=>saleTest.state.sessions[0].session_items[0].status),'served');
    assert.deepEqual(f.errors,[]);
  }finally{await f.close();}
});
test('mesa con consumo abre el modal original y vuelve desde la carta con un botón azul',async()=>{
  for(const width of [1440,390]){
    const f=await fixture(width),{page}=f;
    try{
      await page.evaluate(()=>{
        saleTest.state.sessions.push({id:'existing',table_id:'table-a',status:'open',session_items:[{id:'previous',item_name:'Pizza anterior',quantity:1,unit_price:36000,status:'served',created_at:new Date().toISOString()}]});
        saleTest.openConsumptionDialog('existing');
      });
      assert.equal(await page.locator('#consumptionDialog').evaluate(dialog=>dialog.open),true);
      assert.equal(await page.locator('#dw-catalog-dialog').evaluate(dialog=>dialog.open),false);
      assert.match(await page.locator('#tableConsumptionPreview').innerText(),/36.000/);
      await page.evaluate(()=>DonPierosWaiter.startTableOrder('table-a'));
      const back=page.locator('#dw-manager-catalog .qo-header-actions>.qo-view-consumption');
      assert.equal(await back.innerText(),'Ver consumo de la mesa');
      assert.equal(await back.evaluate(node=>getComputedStyle(node).backgroundColor),'rgb(23, 103, 213)');
      await back.click();
      await page.waitForFunction(()=>!document.querySelector('#dw-catalog-dialog').open);
      assert.equal(await page.locator('#consumptionDialog').evaluate(dialog=>dialog.open),true);
      assert.equal(await page.locator('#accountDetailDialog').evaluate(dialog=>dialog.open),false,'Regresa al mismo modal de atención.');
      assert.deepEqual(f.errors,[]);
    }finally{await f.close();}
  }
});
test('la carta rápida hereda URL, ruta e imagen de referencia; conserva los nodos y precargas hasta que cambia la foto',async()=>{
  const f=await fixture(1440,'boss',{photos:true}),{page,catalog}=f;
  try{
    await page.evaluate(()=>saleTest.createWalkInSale());
    await page.locator('[data-dw-manager-category="Porciones"]').click();
    const own=catalog.products.find(product=>product.name==='Porción hawaiana'),stored=catalog.products.find(product=>product.name==='Porción mexicana'),reference=catalog.products.find(product=>product.name==='Porción especial');
    const imageFor=id=>page.locator(`[data-dw-product="${id}"] img`);
    assert.equal(await imageFor(own.id).getAttribute('src'),own.image_url);
    assert.equal(await imageFor(stored.id).getAttribute('src'),'https://fixture.supabase.co/storage/v1/object/public/product-images/products/porcion-guardada.webp');
    assert.equal(await imageFor(reference.id).getAttribute('src'),await page.evaluate(product=>DonPierosImages.resolve(product),reference));
    assert.equal(await page.locator(`[data-dw-product="${reference.id}"] .qo-photo-label`).innerText(),'Foto de referencia');
    await page.evaluate(async id=>{await DonPierosImages.preload(testCatalog.products);window.originalPhoto=document.querySelector(`[data-dw-product="${id}"] img`);window.initialPreloads=preloadImageCalls;window.dispatchEvent(new Event('donpieros-catalog-change'));await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);},own.id);
    assert.equal(await page.evaluate(id=>originalPhoto===document.querySelector(`[data-dw-product="${id}"] img`),own.id),true,'Una lectura sin cambios no reconstruye las tarjetas.');
    assert.equal(await page.evaluate(()=>preloadImageCalls),await page.evaluate(()=>initialPreloads));
    await page.evaluate(id=>{testCatalog.products.find(product=>product.id===id).image_url=new URL('/images/ejemplos/pizza-carnes.webp?photo-revision=2',location.href).href;window.dispatchEvent(new Event('donpieros-catalog-change'));},own.id);
    await page.waitForFunction(id=>document.querySelector(`[data-dw-product="${id}"] img`).src.endsWith('/pizza-carnes.webp?photo-revision=2'),own.id);
    assert.equal(await page.evaluate(id=>originalPhoto===document.querySelector(`[data-dw-product="${id}"] img`),own.id),false);
    assert.equal(await page.evaluate(()=>preloadImageCalls),await page.evaluate(()=>initialPreloads+1));
    assert.deepEqual(f.errors,[]);
  }finally{await f.close();}
});
test('encabezado compacto: consumo junto a la X, desplazamiento solo en productos y resumen alineado',async()=>{
  for(const width of [1440,768,390,360]){
    const f=await fixture(width),{page}=f;
    try{
      await page.evaluate(()=>saleTest.openConsumptionDialog('',{pendingTableId:'table-a'}));
      const geometry=await page.evaluate(()=>{
        const rect=selector=>document.querySelector(selector).getBoundingClientRect().toJSON();
        return {header:rect('#dw-manager-catalog .dw-dialog-head'),back:rect('.qo-header-actions [data-dw-account]'),close:rect('.qo-header-actions [data-dw-close]'),search:rect('#dw-manager-catalog .dw-search'),cart:rect('#qo-manager-cart'),dialog:rect('#dw-catalog-dialog')};
      });
      assert.ok(Math.abs(geometry.back.top+geometry.back.height/2-geometry.close.top-geometry.close.height/2)<1,'Los botones comparten la fila.');
      assert.ok(geometry.back.right<=geometry.close.left,'Consumo queda a la izquierda de la X.');
      assert.ok(geometry.search.top-geometry.header.bottom<=15,'El buscador sigue al encabezado sin una fila vacía.');
      if(width>760)assert.ok(Math.abs(geometry.cart.top-geometry.search.top)<1,'Resumen y catálogo comienzan a la misma altura.');
      const card=await page.locator('#dw-manager-products .dw-product').first().evaluate(node=>({height:node.getBoundingClientRect().height,photo:node.querySelector('.qo-photo').getBoundingClientRect().height}));
      assert.ok(card.height>=174,'Las tarjetas mantienen su altura y su contenido.');assert.ok(card.photo>=90,'La foto no se comprime al crear el área de desplazamiento.');
      await page.locator('#dw-manager-search').fill('a');
      await page.evaluate(()=>{const grid=document.querySelector('#dw-manager-products');grid.style.scrollBehavior='auto';grid.scrollTop=240;});
      const scrolled=await page.evaluate(()=>({top:document.querySelector('#dw-manager-catalog .dw-search').getBoundingClientRect().top,container:document.querySelector('#dw-manager-catalog').scrollTop,dialog:document.querySelector('#dw-catalog-dialog').scrollTop,grid:document.querySelector('#dw-manager-products').scrollTop,overflow:document.querySelector('#dw-catalog-dialog').scrollWidth>document.querySelector('#dw-catalog-dialog').clientWidth+1}));
      assert.equal(scrolled.top,geometry.search.top);assert.equal(scrolled.container,0);assert.equal(scrolled.dialog,0);assert.ok(scrolled.grid>0);assert.equal(scrolled.overflow,false);
      await page.locator('#dw-catalog-dialog').screenshot({path:path.join(root,`artifacts/v103-header-${width}.png`)});
      assert.deepEqual(f.errors,[]);
    }finally{await f.close();}
  }
});
test('salir con X, Escape o fondo deja el sistema sin modales debajo y conserva la selección',async()=>{
  for(const occupied of [false,true])for(const exit of ['close','escape','backdrop']){
    const f=await fixture(),{page,catalog}=f;
    try{
      await page.evaluate(occupied=>{
        if(occupied)saleTest.state.sessions.push({id:'existing-exit',table_id:'table-a',status:'open',session_items:[{id:'registered',item_name:'Consumo anterior',quantity:1,unit_price:12000,status:'served'}]});
        saleTest.openConsumptionDialog(occupied?'existing-exit':'',{pendingTableId:occupied?'':'table-a'});
        if(occupied)void DonPierosWaiter.startTableOrder('table-a');
      },occupied);
      assert.equal(await page.locator('dialog[open]').count(),1,'Abrir la carta no deja el modal de consumo debajo.');
      await page.locator('[data-dw-manager-category="Porciones"]').click();
      const portion=catalog.products.find(product=>product.name==='Porción hawaiana');
      await page.locator(`[data-dw-product="${portion.id}"]`).click();
      if(exit==='close')await page.locator('.qo-header-actions [data-dw-close]').click();
      else if(exit==='escape')await page.keyboard.press('Escape');
      else await page.mouse.click(2,2);
      await page.waitForFunction(()=>!document.querySelector('dialog[open]'));
      await page.evaluate(occupied=>{if(occupied)void DonPierosWaiter.startTableOrder('table-a');else saleTest.openConsumptionDialog('',{pendingTableId:'table-a'});},occupied);
      assert.equal(await page.locator('#dw-catalog-dialog').evaluate(dialog=>dialog.open),true,'Reabrir restaura directamente la carta.');
      assert.equal(await page.locator('#qo-manager-cart .qo-cart-line').count(),1,'La selección se conserva sin duplicarse.');
      assert.deepEqual(f.errors,[]);
    }finally{await f.close();}
  }
});
test('mesa vacía: el catálogo abre en el mismo clic aunque la actualización de red siga pendiente',async t=>{
  const f=await fixture(),{page}=f;
  try{
    await page.evaluate(()=>new Promise(requestAnimationFrame));
    const result=await page.evaluate(()=>{
      DonPierosPerformance.loadCatalog=()=>new Promise(()=>{});
      const button=document.createElement('button');button.textContent='Mesa de prueba';
      button.onclick=()=>saleTest.openScannedTable('table-a');document.body.append(button);
      const start=performance.now();button.click();
      return {elapsed:performance.now()-start,open:document.querySelector('#dw-catalog-dialog').open,products:document.querySelectorAll('#dw-manager-products [data-dw-product]').length,parent:document.querySelector('#consumptionDialog').open};
    });
    assert.equal(result.open,true);assert.ok(result.products>0);assert.equal(result.parent,false);assert.ok(result.elapsed<100,`Apertura local: ${result.elapsed.toFixed(1)} ms`);
    t.diagnostic(`Apertura de carta desde clic: ${result.elapsed.toFixed(1)} ms; no espera la actualización del catálogo.`);
    assert.deepEqual(f.errors,[]);
  }finally{await f.close();}
});
test('pedido: último agregado visible y en verde desde cualquier scroll en mesa, venta individual y mesero',async()=>{
  for(const flow of ['table','individual','waiter']){
    const f=await fixture(1440,flow==='waiter'?'waiter':'boss'),{page,catalog}=f;
    try{
      if(flow==='individual')await page.evaluate(()=>saleTest.createWalkInSale());
      else if(flow==='waiter')await page.locator('[data-dw-table="table-a"]').click();
      else await page.evaluate(()=>saleTest.openConsumptionDialog('',{pendingTableId:'table-a'}));
      const waiter=flow==='waiter',cart=waiter?'#qo-waiter-cart':'#qo-manager-cart',grid=waiter?'#dw-products':'#dw-manager-products';
      await page.locator(waiter?'[data-dw-category="Porciones"]':'[data-dw-manager-category="Porciones"]').click();
      const portions=catalog.products.filter(product=>product.available&&product.category==='Porciones');assert.ok(portions.length>=9);
      for(const product of portions.slice(0,8))await page.locator(`[data-dw-product="${product.id}"]`).click();
      await page.locator(cart+' .qo-cart-lines').evaluate(node=>{node.scrollTop=0;});
      const next=page.locator(`[data-dw-product="${portions[8].id}"]`);await next.scrollIntoViewIfNeeded();
      const before=await page.evaluate(grid=>({catalog:document.querySelector(grid).scrollTop,page:scrollY}),grid);
      await next.click();
      const last=page.locator(cart+' .qo-cart-line').last();await last.locator('.qo-line-name strong').waitFor();
      await page.waitForFunction(cart=>document.querySelector(cart+' .qo-cart-line:last-child')?.classList.contains('qo-line-added'),cart);
      const visible=await last.evaluate(node=>{const list=node.parentElement,row=node.getBoundingClientRect(),bounds=list.getBoundingClientRect();return {inside:row.top>=bounds.top-1&&row.bottom<=bounds.bottom+1,scroll:list.scrollTop,animated:node.getAnimations().length>0};});
      assert.equal(visible.inside,true);assert.ok(visible.scroll>0);assert.equal(visible.animated,true);
      const after=await page.evaluate(grid=>({catalog:document.querySelector(grid).scrollTop,page:scrollY}),grid);assert.deepEqual(after,before,'El desplazamiento afecta únicamente la lista del pedido.');
      const colors=await last.evaluate(node=>[...node.querySelectorAll('button')].map(button=>getComputedStyle(button).backgroundColor));
      assert.deepEqual(colors,['rgb(245, 243, 237)','rgb(221, 243, 229)','rgb(231, 240, 255)','rgb(252, 232, 230)']);
      // Agregar de nuevo un producto anterior debe revelar esa misma línea.
      await page.locator(cart+' .qo-cart-lines').evaluate(node=>{node.scrollTop=node.scrollHeight;});
      await page.locator(`[data-dw-product="${portions[0].id}"]`).click();
      await page.waitForFunction(cart=>document.querySelector(cart+' .qo-cart-line:first-child')?.classList.contains('qo-line-added'),cart);
      const first=page.locator(cart+' .qo-cart-line').first();assert.equal(await first.locator('output').innerText(),'2');
      assert.equal(await page.locator(cart+' .qo-cart-line').count(),9,'La confirmación visual no duplica el producto.');
      assert.equal(await first.evaluate(node=>node.getBoundingClientRect().top>=node.parentElement.getBoundingClientRect().top-1),true);
      assert.equal(await first.locator('[data-qo-step="-1"]').evaluate(node=>getComputedStyle(node).backgroundColor),'rgb(255, 240, 212)');
      await first.locator('[data-qo-step="1"]').click();assert.equal(await first.locator('output').innerText(),'3');
      await page.waitForFunction(cart=>document.querySelector(cart+' .qo-cart-line:first-child')?.classList.contains('qo-line-added'),cart);
      if(flow==='table'){
        // También se confirma visualmente un producto con configuración obligatoria.
        await page.locator('[data-dw-manager-category="Pizzas especiales"]').click();
        const pizza=catalog.products.find(product=>product.name==='Pizza La Pamplonita'),size=catalog.toppings.find(option=>option.available&&option.kind===pizza.modifiers[0].source);
        await page.locator(`[data-dw-product="${pizza.id}"]`).click();await page.locator(`#dw-product-body input[value="${size.id}"]`).check();
        await page.locator('#dw-add-product').click();
        await page.waitForFunction(()=>document.querySelector('#qo-manager-cart .qo-cart-line:last-child')?.classList.contains('qo-line-added'));
        assert.match(await page.locator(cart+' .qo-cart-line').last().innerText(),/Pamplonita/);
        assert.equal(await page.locator(cart+' .qo-cart-line').last().evaluate(node=>node.getBoundingClientRect().bottom<=node.parentElement.getBoundingClientRect().bottom+1),true);
        await page.locator(cart).screenshot({path:path.join(root,'artifacts/v104-pedido-colores.png')});
      }
      assert.deepEqual(f.errors,[]);
    }finally{await f.close();}
  }
});
test('móvil: revela el último agregado al abrir el detalle y respeta movimiento reducido',async()=>{
  const f=await fixture(390),{page,catalog}=f;
  try{
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.evaluate(()=>saleTest.createWalkInSale());await page.locator('[data-dw-manager-category="Porciones"]').click();
    const portions=catalog.products.filter(product=>product.available&&product.category==='Porciones');
    for(const product of portions.slice(0,8))await page.locator(`[data-dw-product="${product.id}"]`).click();
    await page.locator('.qo-mobile-bar [data-qo-toggle]').click();
    await page.waitForFunction(()=>document.querySelector('#qo-manager-cart .qo-cart-line:last-child')?.classList.contains('qo-line-added'));
    const last=page.locator('#qo-manager-cart .qo-cart-line').last();
    assert.equal(await last.evaluate(node=>{const row=node.getBoundingClientRect(),list=node.parentElement.getBoundingClientRect();return row.top>=list.top-1&&row.bottom<=list.bottom+1;}),true);
    assert.equal(await last.evaluate(node=>node.getAnimations().length),0,'Movimiento reducido mantiene la confirmación estática.');
    assert.equal(await last.evaluate(node=>getComputedStyle(node).backgroundColor),'rgb(234, 248, 239)');
    await page.locator('#qo-manager-cart .qo-cart-lines').evaluate(node=>{node.scrollTop=0;});
    await page.locator('.qo-cart-close').click();
    await page.locator(`[data-dw-product="${portions[8].id}"]`).click();
    await page.locator('.qo-mobile-bar [data-qo-toggle]').click();
    await page.waitForFunction(()=>document.querySelector('#qo-manager-cart .qo-cart-line:last-child')?.classList.contains('qo-line-added'));
    assert.equal(await page.locator('#qo-manager-cart .qo-cart-line').last().evaluate(node=>node.getBoundingClientRect().bottom<=node.parentElement.getBoundingClientRect().bottom+1),true);
    await page.waitForFunction(()=>!document.querySelector('#qo-manager-cart .qo-line-added'));
    assert.deepEqual(f.errors,[]);
  }finally{await f.close();}
});
