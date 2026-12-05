// Integración local: PostgreSQL en memoria y red del negocio interceptada.
// Iniciar primero node tools/serve.cjs. No escribe ventas en producción.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {PGlite}=require('@electric-sql/pglite'),{pgcrypto}=require('@electric-sql/pglite/contrib/pgcrypto');
const {chromium}=require('playwright-core'),{harness}=require('../tests/helpers/don-pieros-gas.cjs');
const root=path.resolve(__dirname,'..');
(async()=>{
 const db=new PGlite({extensions:{pgcrypto}});await db.waitReady;
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 try{
  await db.exec(`create role anon;create role authenticated;create role service_role;create schema realtime;create schema storage;
   create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
   create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text);alter table storage.objects enable row level security;
   grant usage on schema storage to anon,authenticated;grant select,insert,update,delete on storage.objects to anon,authenticated;
   create function realtime.send(jsonb,text,text,boolean) returns void language sql as $$select$$;create publication supabase_realtime;
   create schema extensions;create extension pgcrypto with schema extensions;`);
  for(const file of ['01_BASE.sql','02_ACTUALIZACIONES_NAPOLES.sql','03_DON_PIEROS.sql','04_PIN_4_A_12.sql','05_PEDIDOS_MESERO.sql','06_OPCIONES_QR.sql','07_COMANDAS_MESERO.sql'])await db.exec(fs.readFileSync(path.join(root,'supabase/install',file),'utf8'));
  await db.query("select dp_create_boss('Jefe QA','jefeqatest','1234')");
  const boss=(await db.query("select login('jefeqatest','1234') as data")).rows[0].data;
  await db.query("select save_user($1,gen_random_uuid(),'Ana Mesera','anaqa','1234','waiter',true,'[]'::jsonb)",[boss.token]);
  const waiter=(await db.query("select login('anaqa','1234') as data")).rows[0].data;
  const table=(await db.query("insert into restaurant_tables(table_number,table_name,qr_code) values(1,'Mesa 1','qa-mesa-1') returning *")).rows[0];
  await db.query("insert into restaurant_tables(table_number,table_name,qr_code) values(2,'Mesa 2','qa-mesa-2')");
  const h=harness({seedMenu:true}),catalog=h.call('dp_get_catalog');
  const errors=[];let writes=0,loseResponse=false,rejectAcceptance=false,listGate=null,queue=Promise.resolve();
  const serial=operation=>{const result=queue.then(operation);queue=result.catch(()=>{});return result;};
  async function contextFor(user){
   const context=await browser.newContext({viewport:{width:user.user.role==='waiter'?390:1440,height:950},serviceWorkers:'block'});
   await context.addInitScript(token=>{try{for(const key of ['don_pieros_admin_token','don_pieros_waiter_token']){localStorage?.setItem(key,token);const now=Date.now();localStorage.setItem(key+'_expiry_v1',JSON.stringify({token,issuedAt:now,expiresAt:Math.min(now+3600000,Math.floor((now-25200000)/86400000)*86400000+25200000+86400000)}));}localStorage?.setItem('waiter_alarm_enabled','0');}catch(_){}},user.token);
   await context.routeWebSocket('wss://bxyvxbutjlvoconfsjub.supabase.co/**',socket=>socket.close());
   await context.route('https://script.google.com/**',route=>{
    if(route.request().method()==='GET')return route.fulfill({json:{ok:true}});
    const body=route.request().postDataJSON();
    return route.fulfill({json:body.action==='dp_get_catalog'||body.action==='dp_admin_catalog'?catalog:body.action==='dp_get_orders'?{ok:true,changed:true,revision:'0',total:0,activeCount:0,orders:[]}:body.action==='get_sales_shift'?{ok:true,shift:null,shifts:[]}:body.action==='bootstrap'?{ok:true}:{ok:true,items:[],everInitialized:true}});
   });
   await context.route('https://bxyvxbutjlvoconfsjub.supabase.co/**',async route=>{
    const request=route.request(),url=new URL(request.url()),rpc=url.pathname.split('/').pop(),args=request.postData()?JSON.parse(request.postData()):{};
    if(rpc==='dp_list_waiter_comandas'&&listGate)await listGate;
    try{
     const data=await serial(async()=>{
      await db.query("select set_config('request.headers',$1,false)",[JSON.stringify({'x-app-token':user.token})]);
      if(rpc==='get_current_user')return user.user;
      if(rpc==='dp_setup_status')return false;
      if(rpc==='get_bootstrap_data')return (await db.query('select get_bootstrap_data($1,$2) as data',[user.token,''])).rows[0].data;
      if(rpc==='get_admin_snapshot')return (await db.query('select get_admin_snapshot($1) as data',[user.token])).rows[0].data;
      if(rpc==='dp_list_waiter_comandas')return (await db.query('select dp_list_waiter_comandas() as data')).rows[0].data;
      if(rpc==='dp_accept_waiter_comanda'){if(rejectAcceptance){rejectAcceptance=false;throw Error('No pudimos guardar. Intenta de nuevo.');}return (await db.query('select dp_accept_waiter_comanda($1,$2) as data',[args.p_comanda_id,args.p_expected_version])).rows[0].data;}
      if(rpc==='dp_save_waiter_comanda'){
       writes++;
       return (await db.query('select dp_save_waiter_comanda($1,$2,$3,$4,$5,$6::jsonb,$7) as data',[args.p_operation_id,args.p_comanda_id,args.p_table_id,args.p_session_id,args.p_expected_version,JSON.stringify(args.p_items),args.p_notes])).rows[0].data;
      }
      if(rpc==='acknowledge_service_requests')return (await db.query('select acknowledge_service_requests($1,$2::uuid[],$3,$4) as data',[user.token,args.ids,args.acknowledged_at,args.message||null])).rows[0].data;
      if(rpc==='get_pos_features')return {};
      if(rpc==='list_users')return [];
      if(rpc==='service_requests')return (await db.query('select * from service_requests')).rows;
      if(rpc==='table_sessions'&&request.method()==='PATCH')return (await db.query('update table_sessions set payer_name=$1,assigned_waiter_id=$2 where id=$3 returning *',[args.payer_name,args.assigned_waiter_id,url.searchParams.get('id').replace(/^eq\./,'')])).rows[0];
      if(rpc==='session_items'&&request.method()==='PATCH')return (await db.query('update session_items set item_name=$1,quantity=$2,unit_price=$3,notes=$4 where id=$5 returning *',[args.item_name,args.quantity,args.unit_price,args.notes,url.searchParams.get('id').replace(/^eq\./,'')])).rows[0];
      if(rpc==='table_sessions')return (await db.query("select * from table_sessions where status='open'")).rows;
      return [];
     });
     if(rpc==='dp_save_waiter_comanda'&&loseResponse){loseResponse=false;return route.abort('failed');}
     await route.fulfill({json:data});
    }catch(error){if(process.env.PIEROS_DEBUG)console.log('Error de prueba',rpc,error.code,error.message);await route.fulfill({status:400,json:{code:error.code||'P0001',message:error.message}});}
   });return context;
  }

  const adminContext=await contextFor(boss),waiterContext=await contextFor(waiter);
  const admin=await adminContext.newPage(),page=await waiterContext.newPage();
  for(const p of [admin,page]){p.setDefaultTimeout(15000);p.setDefaultNavigationTimeout(45000);p.on('pageerror',error=>errors.push(error.message));}
  await admin.goto('http://127.0.0.1:4173/admin.html#dashboard');await admin.locator('#salesShiftDialog[open]').waitFor();await admin.locator('#salesShiftDialog [data-close-dialog]').first().click();
  await page.goto('http://127.0.0.1:4173/mesero.html#service');
  await page.locator('[data-dw-table="'+table.id+'"]').click();
  await page.locator('[data-dw-category="Porciones"]').click();
  const portion=catalog.products.find(p=>p.name==='Porción hawaiana');
  await page.locator('[data-dw-product="'+portion.id+'"]').click();await page.locator('[data-dw-product="'+portion.id+'"]').click();
  await page.locator('.qo-footer-detail').click();await page.locator('[data-qo-edit]').click();
  await page.locator('.qo-additions summary').click();await page.locator('[data-qo-extra="Pollo"]').fill('1');
  await page.locator('[data-qo-extra="Pollo"]').dispatchEvent('change');await page.locator('#dw-add-product').click();
  await page.locator('.qo-cart-close').click();await page.locator('[data-dw-review]').click();
  await page.locator('#dw-order-notes').fill('Salsa aparte');await page.locator('#dw-estimated-time').fill('25 minutos');
  await page.locator('#dw-send-order').click();await page.locator('#dw-review-dialog').waitFor({state:'hidden'});
  assert.equal(writes,1);assert.equal((await db.query('select count(*)::int n from session_items')).rows[0].n,0);
  const order=(await db.query('select * from waiter_comandas')).rows[0];
  await admin.locator('[data-dw-open-comanda="'+order.id+'"]').click();
  await admin.evaluate(()=>{DonPierosThermal.print=async target=>{target.document.body.dataset.qaPrinted='1';return {};};});
  const [printed]=await Promise.all([admin.context().waitForEvent('page'),admin.locator('[data-dw-print-order]').click()]);
  await printed.waitForFunction(()=>document.body.dataset.qaPrinted==='1');
  const printedText=await printed.locator('body').innerText();assert.equal((printedText.match(/ADICIONALES:/gi)||[]).length,1);assert.match(printedText,/POLLO/i);
  await printed.close();await admin.locator('[data-dw-accept-order]').click();
  await admin.waitForFunction(()=>!document.querySelector('#dw-kitchen-dialog').open);
  const line=(await db.query('select * from session_items')).rows[0];assert.equal(Number(line.quantity),2);assert.equal(Number(line.unit_price),portion.price+1000);
  assert.equal((String(line.notes).match(/Adicionales:/gi)||[]).length,1);
  await admin.evaluate(id=>DonPierosWaiter.startTableOrder(id),table.id);
  await admin.locator('[data-dw-manager-category="Porciones"]').click();await admin.locator('[data-dw-product="'+portion.id+'"]').click();
  assert.match(await admin.locator('.qo-recorded').innerText(),/32.000/);
  await admin.locator('#qo-manager-cart [data-qo-review]').click();await admin.locator('#dw-send-order').click();
  await admin.waitForFunction(()=>!document.querySelector('#dw-review-dialog').open);
  const result=(await db.query('select sum(quantity*unit_price)::int total,count(*)::int n from session_items')).rows[0];assert.equal(result.n,2);assert.equal(result.total,portion.price*3+2000);
  assert.deepEqual(errors,[]);
  console.log('OK SQL + navegador: mesero, porción con adicional, una sola comanda, comanda HTML, aceptación y segundo consumo en mesa ocupada sin duplicados.');
 }finally{await browser.close();await db.close();}
})().catch(error=>{console.error(error);process.exit(1);});
