const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const extras=require('../pos-additions.js'),packing=require('../packaging.js');
const {harness}=require('./helpers/don-pieros-gas.cjs');
test('adicionales: tarifa por producto, cantidad, nota única y edición sin acumular cobros',()=>{
  const portion={name:'PORCIÓN HAWAIANA',category:'Porciones'},pizza={name:'Pizza combinada',category:'Pizzas especiales'},rows=[{name:'Pollo',quantity:2},{name:'Salami',quantity:1}];
  assert.equal(extras.tariff(portion),1000);assert.equal(extras.tariff(pizza),5000);
  assert.equal(extras.amount(rows,portion),3000);assert.equal(extras.amount(rows,pizza),15000);
  assert.equal(extras.eligible({category:'Bebidas'}),false);
  const note=extras.note('Sin cebolla',rows,portion);assert.equal(note,'Sin cebolla\nAdicionales: Pollo ×2, Salami · $3.000 c/u');
  assert.deepEqual(extras.read(note),{rows,notes:'Sin cebolla'});assert.equal(extras.note(note,rows,portion),note);
  assert.equal(extras.note(note,[],portion),'Sin cebolla');
  assert.equal(extras.read('Adicionales: ingrediente anterior · $5.000 c/u').notes,'Adicionales: ingrediente anterior · $5.000 c/u','Las notas históricas desconocidas se conservan.');
  assert.equal(extras.amount([{name:'Pollo',quantity:-1},{name:'Salami',quantity:1.2},{name:'No existe',quantity:1}],pizza),0);
  const saved=packing.note(note,'porcion','delivery');assert.equal(extras.read(packing.read(saved).notes).rows[0].quantity,2);
  assert.equal(packing.read(saved).fee,500);
});
test('mesero individual: adicional viaja una sola vez en la comanda, conserva cajas, precio y reintento idempotente sin cambiar el contrato',()=>{
  const h=harness({seedMenu:true}),catalog=h.call('dp_get_catalog'),product=catalog.products.find(p=>p.name==='Porción hawaiana');
  const rows=[{name:'Pollo',quantity:1}],raw={requestId:crypto.randomUUID(),customerName:'Laura',phone:'3001234567',address:'Calle 10 # 20-30',notes:'Salsa aparte',items:[{
    productId:product.id,name:product.name,quantity:2,unitPrice:product.price+1000,manualUnitPrice:product.price+1000,selectionIds:{},notes:extras.note('',rows,product),fulfillment:'delivery',takeaway:true,packagingSize:'Porción'
  }]};
  const result=h.call('dp_create_staff_order',{order:raw},'waiter');assert.equal(result.ok,true,result.error);
  const saved=h.call('dp_get_order',{id:result.orderId}).order;
  assert.equal(saved.items[0].unitPrice,product.price+1000);assert.equal(saved.items[0].packagingUnitFee,500);
  assert.equal(saved.total,(product.price+1500)*2);assert.equal((saved.items[0].notes.match(/Adicionales:/g)||[]).length,1);
  assert.equal(saved.items[0].selections.filter(label=>/Adicionales/.test(label)).length,0,'La nota no se repite entre las opciones.');
  assert.equal(h.call('dp_create_staff_order',{order:raw},'waiter').duplicate,true);
});
