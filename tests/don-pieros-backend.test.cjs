const test=require('node:test'),assert=require('node:assert/strict');const {harness}=require('./helpers/don-pieros-gas.cjs');
test('eliminar retira de todas las vistas, conserva idempotencia y comprueba versión y permisos',()=>{
 const h=harness(),p=h.product(),order=h.order(p),receipt=h.call('createOrder',{order});
 assert.equal(h.call('dp_delete_order',{id:receipt.orderId,version:1},'').ok,false);
 assert.equal(h.call('dp_delete_order',{id:receipt.orderId,version:1},'limited').ok,false);
 assert.equal(h.call('dp_delete_order',{id:receipt.orderId,version:0}).ok,false);
 const before=h.call('dp_order_status').revision;
 assert.equal(h.call('dp_delete_order',{id:receipt.orderId,version:1},'waiter').ok,true);
 assert.notEqual(h.call('dp_order_status').revision,before);
 for(const status of ['active','all','cancelada','eliminada'])assert.equal(h.call('dp_get_orders',{status}).orders.length,0);
 assert.equal(h.call('dp_get_order',{id:receipt.orderId}).order,null);
 assert.equal(h.call('dp_get_orders').activeCount,0);
 assert.equal(h.call('dp_update_order',{id:receipt.orderId,status:'nueva',version:2}).ok,false);
 assert.equal(h.call('dp_delete_order',{id:receipt.orderId,version:1}).alreadyDeleted,true);
 assert.equal(h.call('createOrder',{order}).code,'ORDER_VALIDATION');
 const next=h.call('createOrder',{order:h.order(p)});assert.equal(next.sequence,2);assert.equal(next.queuePosition,1);
});
test('la recepción rápida lee una sola fila, exige sesión y verifica el índice si cambian filas en Sheets',()=>{
 const h=harness(),p=h.product(),a=h.call('createOrder',{order:h.order(p)}),b=h.call('createOrder',{order:h.order(p)});
 assert.equal(h.call('dp_get_order',{id:a.orderId},'').ok,false);
 assert.equal(h.call('dp_get_order',{id:a.orderId},'limited').ok,false);
 h.reads.length=0;
 assert.equal(h.call('dp_get_order',{id:b.orderId}).order.id,b.orderId);
 assert.equal(h.reads.filter(r=>r.sheet==='Ordenes_Web').length,1);
 h.sheets.get('Ordenes_Web').deleteRow(2);
 assert.equal(h.call('dp_get_order',{id:b.orderId}).order.id,b.orderId);
 assert.equal(h.call('dp_get_order',{id:a.orderId}).order,null);
});
test('Apps Script avisa antes del recibo y solo transmite el identificador público',()=>{
 const h=harness(),p=h.product(),signals=[];
 h.context.getConfig_=()=>({supabaseUrl:'https://example.supabase.co',supabaseAnonKey:'public'});
 h.context.UrlFetchApp={fetch:(url,options)=>{
   const message=JSON.parse(options.payload).messages[0];
   assert.equal(h.call('dp_get_order',{id:message.payload.orderId}).order.id,message.payload.orderId);
   signals.push(message);return {};
 }};
 const receipt=h.call('createOrder',{order:h.order(p)});
 assert.equal(receipt.ok,true);assert.equal(signals.length,1);
 assert.equal(signals[0].event,'order-created');assert.deepEqual(signals[0].payload,{orderId:receipt.orderId});
});
test('la primera petición crea la estructura en la hoja nueva sin productos, ventas ni pedidos',()=>{
 const h=harness();const health=JSON.parse(h.context.doGet().value);assert.equal(health.ok,true);assert.equal(health.configured,true);assert.equal('spreadsheetId' in health,false);
 for(const name of ['Inventario','Ventas','Detalle_Ventas','Ordenes_Web','Menu_Web','Adicionales_Web','Barrios_Web']){assert.ok(h.sheets.has(name));assert.equal(h.sheets.get(name).getLastRow(),1);}
 h.context.ensureSystemReady_();assert.equal(h.sheets.get('Pagos_Web').getLastRow(),4);
});
test('la conexión solo valida sesiones contra el proyecto de Supabase del negocio',()=>{
 const h=harness(),validated=[];
 h.context.validateSupabaseUserWithConfig_=(token,config)=>{
  validated.push(config.supabaseUrl);return {id:'boss-id',role:'boss',full_name:'Jefe'};
 };
 const rejected=h.call('bootstrap',{supabaseUrl:'https://otro-proyecto.supabase.co',supabaseAnonKey:'public'});
 assert.equal(rejected.ok,false);assert.deepEqual(validated,[]);
 const trusted='https://bxyvxbutjlvoconfsjub.supabase.co';
 assert.equal(h.call('bootstrap',{supabaseUrl:trusted,supabaseAnonKey:'public'}).ok,true);
 assert.deepEqual(validated,[trusted]);
});
test('un fallo temporal al leer la carta permite reintentar con el mismo pedido',()=>{
 const h=harness(),p=h.product(),order=h.order(p);
 const readCatalog=h.context.dpCatalog_;
 h.context.dpCatalog_=()=>{throw Error('Límite temporal de Sheets');};
 const pending=h.call('createOrder',{order});
 assert.equal(pending.code,'ORDER_PENDING');assert.equal(pending.retryable,true);
 assert.doesNotMatch(pending.error,/Límite temporal de Sheets/);
 h.context.dpCatalog_=readCatalog;
 assert.equal(h.call('createOrder',{order}).ok,true);
 assert.equal(h.sheets.get('Ordenes_Web').getLastRow(),2);
});
test('los precios vienen de Sheets, la orden se guarda una vez y la cola cuenta pedidos activos',()=>{
 const h=harness(),p=h.product(),order=h.order(p);const first=h.call('createOrder',{order});assert.equal(first.ok,true);assert.equal(first.total,25000);assert.equal(first.queuePosition,1);
 const retry=h.call('createOrder',{order});assert.equal(retry.orderId,first.orderId);assert.equal(retry.duplicate,true);assert.equal(h.sheets.get('Ordenes_Web').getLastRow(),2);
 const second=h.call('createOrder',{order:h.order(p)});assert.equal(second.queuePosition,2);assert.equal(second.ordersAhead,1);assert.notEqual(first.orderId,second.orderId);
 const forged=h.order(p);forged.items[0].unitPrice=1;assert.equal(h.call('createOrder',{order:forged}).ok,false);assert.equal(h.sheets.get('Ordenes_Web').getLastRow(),3);
 const rows=h.call('dp_get_orders',{status:'active'}).orders;h.call('dp_update_order',{id:rows[1].id,status:'despachada',version:1});
 const third=h.call('createOrder',{order:h.order(p)});assert.equal(third.ordersAhead,1);assert.equal(third.queuePosition,2);
});
test('domicilios y medios de pago se validan contra la hoja',()=>{
 const h=harness(),p=h.product(),n=h.save('neighborhoods',{name:'Barrio de prueba',delivery_fee:4000,available:true});
 const order=h.order(p,{fulfillment:'delivery',address:'Calle 10 # 2-30',neighborhoodId:n.id,deliveryFee:4000,subtotal:1});
 const result=h.call('createOrder',{order});assert.equal(result.ok,true);assert.equal(result.total,29000);assert.equal(result.subtotal,25000);
 assert.equal(h.call('createOrder',{order:h.order(p,{paymentId:'cuenta-falsa'})}).ok,false);
 assert.equal(h.call('createOrder',{order:h.order(p,{fulfillment:'delivery',address:'Calle 1',neighborhoodId:n.id,deliveryFee:0})}).ok,false);
});
test('precarga siete sectores y solo cambia la tarifa con sesión autorizada y versión vigente',()=>{
 const h=harness(), product=h.product();
 h.sheets.get('Barrios_Web').appendRow(['legacy-galan','Galán',3000,true,0,1]);
 const baseline=h.call('dp_admin_catalog');
 assert.deepEqual(baseline.deliverySectors.map(s=>s.fee),[6000,6000,7000,8000,9000,20000,36000]);
 assert.deepEqual(baseline.deliverySectors.map(s=>baseline.neighborhoods.filter(n=>n.delivery_sector===s.id).length),[22,30,28,31,6,4,3]);
 const galan=baseline.neighborhoods.find(n=>n.name==='Galán');
 assert.equal(galan.id,'legacy-galan');assert.equal(galan.delivery_fee,6000);
 const payload={sectorId:1,fee:7500,version:0};
 for(const token of ['', 'waiter', 'limited'])assert.equal(h.call('dp_save_delivery_sector',payload,token).ok,false);
 assert.equal(h.call('dp_save_delivery_sector',{...payload,fee:1.5}).ok,false);
 assert.equal(h.call('dp_save_catalog',{kind:'neighborhoods',item:{...galan,delivery_fee:1}}).ok,false);
 assert.equal(h.call('dp_delete_catalog',{kind:'neighborhoods',id:galan.id,version:1}).ok,false);
 const delivery={fulfillment:'delivery',address:'Calle 5 #20-10',neighborhoodId:galan.id,deliveryFee:6000};
 assert.equal(h.call('createOrder',{order:h.order(product,{...delivery,deliveryFee:1})}).ok,false);
 const original=h.call('createOrder',{order:h.order(product,delivery)});
 assert.equal(original.deliveryFee,6000);
 assert.equal(h.call('dp_get_catalog',{},'').neighborhoods.find(n=>n.id===galan.id).delivery_fee,6000);
 assert.equal(h.call('dp_save_delivery_sector',payload).ok,true);
 assert.equal(h.call('dp_save_delivery_sector',payload).ok,false);
 const refreshed=h.call('dp_get_catalog',{},'');
 assert.equal(refreshed.deliverySectors,undefined);
 assert.ok(refreshed.neighborhoods.filter(n=>n.delivery_sector===1).every(n=>n.delivery_fee===7500));
 assert.ok(refreshed.neighborhoods.filter(n=>n.delivery_sector===2).every(n=>n.delivery_fee===6000));
 assert.equal(h.call('createOrder',{order:h.order(product,delivery)}).ok,false);
 const updated=h.call('createOrder',{order:h.order(product,{...delivery,deliveryFee:7500})});
 assert.equal(updated.deliveryFee,7500);assert.equal(updated.total,32500);
 const saved=h.call('dp_get_orders',{status:'active'}).orders.find(o=>o.id===original.orderId);
 assert.equal(saved.deliveryFee,6000);assert.equal(saved.neighborhood,'Galán');
});
test('los adicionales requieren disponibilidad y se recalculan en el servidor',()=>{
 const h=harness(),extra=h.save('toppings',{name:'Queso',kind:'Extra',price:3000,available:true});
 const p=h.save('products',{name:'Pizza extra',price:20000,available:true,modifiers:[{id:'extras',name:'Extra',source:'Extra',min:1,max:2,required:true,usePrice:true}]});
 const missing=h.order(p);assert.equal(h.call('createOrder',{order:missing}).ok,false);
 const order=h.order(p);order.items[0].selectionIds={extras:[extra.id]};order.items[0].unitPrice=23000;
 const result=h.call('createOrder',{order});assert.equal(result.ok,true);assert.equal(result.total,23000);
 h.save('toppings',{...extra,available:false});assert.equal(h.call('createOrder',{order:h.order(p)}).ok,false);
});

test('domicilio admite barrio escrito sin tarifa, lo conserva como pendiente y no altera el precio de productos',()=>{
 const h=harness(),p=h.product();
 const order=h.order(p,{fulfillment:'delivery',address:'Calle 10 # 2-30',neighborhood:'Barrio Nuevo',deliveryFee:0,deliveryFeePending:false});
 const result=h.call('createOrder',{order});assert.equal(result.ok,true);assert.equal(result.neighborhood,'Barrio Nuevo');assert.equal(result.deliveryFeePending,true);assert.equal(result.total,25000);
 const saved=h.call('dp_get_orders').orders[0];assert.equal(saved.neighborhood,'Barrio Nuevo');assert.equal(saved.deliveryFeePending,true);
 assert.equal(h.call('createOrder',{order}).deliveryFeePending,true);assert.equal(h.sheets.get('Ordenes_Web').getLastRow(),2);
 assert.equal(h.call('createOrder',{order:h.order(p,{...order,requestId:require('node:crypto').randomUUID(),neighborhood:' '})}).ok,false);
 const known=h.save('neighborhoods',{name:'El Jardín',delivery_fee:4000,available:true});
 const typedKnown=h.order(p,{fulfillment:'delivery',address:'Calle 2 # 3-40',neighborhood:'el jardin',deliveryFee:0,deliveryFeePending:true});
 assert.equal(h.call('createOrder',{order:typedKnown}).ok,false,'Escribir un barrio con tarifa no permite eludir su valor.');
 typedKnown.deliveryFee=4000;const priced=h.call('createOrder',{order:typedKnown});assert.equal(priced.ok,true);assert.equal(priced.total,29000);assert.equal(priced.deliveryFeePending,false);assert.equal(priced.neighborhood,known.name);
 h.save('neighborhoods',{...known,available:false});assert.equal(h.call('createOrder',{order:{...typedKnown,requestId:require('node:crypto').randomUUID()}}).ok,false);
});

test('la actualización de órdenes agrega el indicador sin cambiar pedidos anteriores',()=>{
 const h=harness(),p=h.product();h.call('createOrder',{order:h.order(p)});
 const sheet=h.sheets.get('Ordenes_Web');sheet.rows[0].length=22;sheet.rows[1].length=22;
 const original=JSON.stringify(sheet.rows[1]);h.props.set('DP_SCHEMA_VERSION','3.2.0-donpieros');h.context.ensureSystemReady_();
 assert.equal(sheet.rows[0][23],'packagingFee');assert.equal(sheet.rows[0][24],'source');assert.equal(sheet.rows[0].at(-1),'requestSignature');assert.equal(JSON.stringify(sheet.rows[1]),original);
 assert.equal(h.call('dp_get_orders').orders[0].deliveryFeePending,false);
});
test('pedidos privados, roles, conflictos de versión y revisiones',()=>{
 const h=harness(),p=h.product();assert.equal(h.call('dp_get_orders',{},'').ok,false);assert.equal(h.call('dp_get_orders',{},'limited').ok,false);assert.equal(h.call('dp_admin_catalog',{},'waiter').ok,false);
 h.call('createOrder',{order:h.order(p)});const list=h.call('dp_get_orders',{},'waiter'),row=list.orders[0];assert.equal(list.ok,true);
 const change=h.call('dp_update_order',{id:row.id,status:'atendiendo',version:1},'waiter');assert.equal(change.ok,true);
 assert.notEqual(h.call('dp_order_status',{},'waiter').revision,list.revision);
 assert.equal(h.call('dp_update_order',{id:row.id,status:'despachada',version:1},'waiter').ok,false);
 assert.equal(h.call('dp_update_order',{id:row.id,status:'pagada',version:2}).ok,false);
});
test('los cambios del catálogo conservan versiones, borran caché y evitan fórmulas',()=>{
 const h=harness(),p=h.product();h.call('dp_get_catalog',{},'');assert.ok(h.cache.has('DP_CATALOG'));
 const saved=h.save('products',{...p,name:'=IMPORTXML("x")',price:27000});assert.equal(saved.version,2);assert.equal(h.cache.has('DP_CATALOG'),false);
 assert.ok(h.sheets.get('Menu_Web').rows[1][1].startsWith("'="));
 assert.equal(h.call('dp_save_catalog',{kind:'products',item:p}).ok,false);
 assert.equal(h.call('dp_delete_catalog',{kind:'products',id:p.id,version:1}).ok,false);
 assert.equal(h.call('dp_delete_catalog',{kind:'products',id:p.id,version:2}).ok,true);
 assert.equal(h.call('dp_save_catalog',{kind:'products',item:{...p,version:2}}).ok,false,'Una edición atrasada no recrea el producto eliminado.');
});
test('una respuesta perdida después de escribir conserva la orden, publica revisión y no repite el consecutivo',()=>{
 const h=harness(),p=h.product(),order=h.order(p);let first=true;
 h.context.SpreadsheetApp.flush=()=>{if(first){first=false;throw Error('Respuesta perdida después de escribir');}};
 const result=h.call('createOrder',{order});assert.equal(result.ok,false);assert.equal(h.sheets.get('Ordenes_Web').getLastRow(),2);assert.notEqual(h.call('dp_order_status').revision,'0');
 const retry=h.call('createOrder',{order});assert.equal(retry.ok,true);assert.equal(retry.duplicate,true);assert.equal(retry.sequence,1);
 assert.equal(h.call('createOrder',{order:h.order(p)}).sequence,2);assert.equal(h.sheets.get('Ordenes_Web').getLastRow(),3);
});
test('la paginación y el turno no descargan el detalle de todas las órdenes históricas',()=>{
 const h=harness(),p=h.product();h.call('createOrder',{order:h.order(p)});const sheet=h.sheets.get('Ordenes_Web'),template=sheet.rows[1];
 for(let i=2;i<=2000;i++){const row=template.slice();row[0]='DP-history-'+i;row[1]='history-'+i;row[2]=i;row[5]='despachada';sheet.rows.push(row);}
 h.reads.length=0;const page=h.call('dp_get_orders',{status:'all',offset:60,limit:60});assert.equal(page.orders.length,60);assert.equal(page.total,2000);
 assert.ok(h.reads.filter(read=>read.sheet==='Ordenes_Web'&&read.cols>6).every(read=>read.rows<=60));
 h.reads.length=0;const created=h.call('createOrder',{order:h.order(p)});assert.equal(created.sequence,2001);assert.equal(created.ordersAhead,1);
 assert.ok(h.reads.filter(read=>read.sheet==='Ordenes_Web').every(read=>read.cols<=6));
});
test('la carta inicial contiene los 52 productos, tamaños y dos mitades repetibles sin duplicarse ni sobrescribir ediciones',()=>{
 const h=harness({seedMenu:true}),catalog=h.call('dp_admin_catalog');assert.equal(catalog.products.length,52);assert.equal(catalog.toppings.length,42);
 assert.equal(catalog.products.find(p=>p.name==='Gaseosa 1,5 litros').price,9000);
 const p=catalog.products.find(p=>p.name==='Pizza Hawaiana'&&p.category==='Pizzas sencillas'),size=catalog.toppings.find(t=>t.kind==='Tamaño pizza sencilla'&&t.name==='Mediana · 37 × 37 cm'),second=catalog.toppings.find(t=>t.kind==='Sabor pizza sencilla'&&t.name==='Hawaiana');
 const order=h.order(p);order.items[0].unitPrice=56000;order.items[0].selectionIds={[p.modifiers[0].id]:[size.id],[p.modifiers[1].id]:[second.id]};
 assert.equal(h.call('createOrder',{order}).total,58000);
 h.save('products',{...p,price:44000,available:false});h.context.CARGAR_MENU_INICIAL_DON_PIEROS();
 const refreshed=h.call('dp_admin_catalog');assert.equal(refreshed.products.length,52);assert.equal(refreshed.products.find(row=>row.id===p.id).price,44000);assert.equal(refreshed.products.find(row=>row.id===p.id).available,false);
});

test('tarifas independientes por barrio, incluso con ID anterior y valor cero',()=>{
 const h=harness(),product=h.product();
 h.sheets.get('Barrios_Web').appendRow(['legacy-galan','Galán',3000,true,0,1]);
 const rows=()=>h.call('dp_get_catalog',{},'').neighborhoods.filter(n=>n.delivery_sector===1);
 const galan=rows().find(n=>n.name==='Galán'),other=rows().find(n=>n.id!==galan.id);
 const payload={id:galan.id,version:galan.version,fee:7300};
 for(const token of ['','waiter','limited'])assert.equal(h.call('dp_save_neighborhood_rate',payload,token).ok,false);
 assert.equal(h.call('dp_save_neighborhood_rate',payload).ok,true);
 assert.equal(h.call('dp_save_neighborhood_rate',payload).ok,false);
 assert.equal(rows().find(n=>n.id===other.id).delivery_fee,6000);
 const delivery={fulfillment:'delivery',address:'Calle 5 #20-10',neighborhoodId:galan.id,deliveryFee:7300};
 assert.equal(h.call('createOrder',{order:h.order(product,{...delivery,deliveryFee:6000})}).ok,false);
 assert.equal(h.call('createOrder',{order:h.order(product,delivery)}).deliveryFee,7300);
 assert.equal(h.call('dp_save_neighborhood_rate',{...payload,version:1,fee:0}).ok,true);
 assert.equal(rows().find(n=>n.id===galan.id).delivery_fee,0);
});
