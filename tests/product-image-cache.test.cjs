const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../product-images.js'),'utf8');
function fixture(){
  const requests=[],pending=[],events=new Map();let active=0,peak=0;
  const window={DON_PIEROS_CONFIG:{supabaseUrl:'https://photos.supabase.co/'},addEventListener:(name,fn)=>events.set(name,fn)};
  class Image{set src(url){requests.push(url);active++;peak=Math.max(peak,active);pending.push(ok=>{active--;if(ok)this.onload?.();else this.onerror?.();});}}
  vm.runInNewContext(source,{window,Image});
  return {api:window.DonPierosImages,requests,pending,events,get peak(){return peak;}};
}
test('fotos: menú y POS resuelven URL propia, ruta guardada y referencia del mismo producto',()=>{
  const {api}=fixture();
  assert.equal(api.resolve({image_url:' https://photos.supabase.co/a.webp ',image_path:'products/otra.webp'}),'https://photos.supabase.co/a.webp');
  assert.equal(api.resolve({image_path:'products/porción.webp'}),'https://photos.supabase.co/storage/v1/object/public/product-images/products/porci%C3%B3n.webp');
  assert.equal(api.hasOwn({image_path:'products/a.webp'}),true);
  assert.equal(api.hasOwn({name:'Porción hawaiana'}),false);
  assert.match(api.resolve({name:'Limonadas',category:'Bebidas'}),/limonada.webp$/);
  assert.match(api.resolve({name:'Pizza combinada'}),/pizza-combinada.webp$/);
});
test('precarga: una sola descarga por URL, máximo cuatro simultáneas y nueva descarga solo al cambiar la foto',async()=>{
  const f=fixture(),products=Array.from({length:9},(_,i)=>({name:'Producto '+i,image_url:'https://photos.supabase.co/'+i+'.webp',available:true}));
  const first=f.api.preload(products),again=f.api.preload([...products,products[0],{image_url:'no-cargar',available:false}]);
  assert.equal(f.requests.length,4);assert.equal(f.peak,4);
  while(f.pending.length)f.pending.shift()(true);
  await Promise.all([first,again]);assert.equal(f.requests.length,9);
  await f.api.preload(products);assert.equal(f.requests.length,9,'Reabrir categorías no genera nuevos Image.');
  const changed=f.api.preload([{...products[0],image_url:'https://photos.supabase.co/new.webp'}]);f.pending.shift()(true);await changed;
  assert.equal(f.requests.length,10);assert.equal(f.peak,4);
});
test('una foto fallida no bloquea el pedido y puede recuperarse al volver la conexión',async()=>{
  const f=fixture(),product={image_url:'https://photos.supabase.co/retry.webp'};
  const first=f.api.preload([product]);f.pending.shift()(false);assert.equal((await first)[0],false);
  await f.api.preload([product]);assert.equal(f.requests.length,1);
  f.events.get('online')();await Promise.resolve();
  const retry=f.api.preload([product]);f.pending.shift()(true);assert.equal((await retry)[0],true);assert.equal(f.requests.length,2);
});

test('service worker: fotos públicas deduplicadas, errores sin guardar, nuevas rutas vigentes y recursos dinámicos fuera de la caché',async()=>{
  const handlers={},stores=new Map(),calls=[];let fail=false;
  const storage=name=>{if(!stores.has(name))stores.set(name,new Map());const rows=stores.get(name);return {
    match:async request=>rows.get(request.url)?.clone(),put:async(request,response)=>rows.set(request.url,response.clone()),
    keys:async()=>[...rows.keys()].map(url=>new Request(url)),delete:async request=>rows.delete(request.url)
  };};
  const caches={open:async name=>storage(name),keys:async()=>[...stores.keys()],delete:async name=>stores.delete(name)};
  const self={location:{origin:'https://pos.test'},addEventListener:(name,fn)=>handlers[name]=fn,skipWaiting(){},clients:{claim:async()=>{}}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../service-worker.js'),'utf8'),{self,caches,Request,URL,Map,Promise,fetch:async request=>{calls.push({url:request.url||request,mode:request.mode});return new Response(fail?'error':'photo',{status:fail?503:200});}});
  async function request(url,destination='image'){
    const req=new Request(url);Object.defineProperty(req,'destination',{value:destination});let result;
    handlers.fetch({request:req,respondWith:value=>result=value,waitUntil(){}});return result?await result:undefined;
  }
  const url='https://photos.supabase.co/storage/v1/object/public/product-images/products/a.webp';
  const results=await Promise.all([request(url),request(url)]);assert.equal(calls.length,1);assert.equal(calls[0].mode,'cors');
  assert.equal(await results[0].text(),'photo');assert.equal(await results[1].text(),'photo');
  await request(url);assert.equal(calls.length,1);
  const changed=url.replace('a.webp','b.webp');await request(changed);assert.equal(calls.length,2);
  fail=true;await request(url.replace('a.webp','failed.webp'));await request(url.replace('a.webp','failed.webp'));assert.equal(calls.length,4);
  fail=false;await request('https://pos.test/vendor/supabase.js','script');await request('https://pos.test/vendor/supabase.js','script');assert.equal(calls.length,5);
  assert.equal(await request('https://photos.supabase.co/rest/v1/session_items','fetch'),undefined);
  assert.equal(await request('https://script.google.com/macros/s/test/exec','fetch'),undefined);
  await caches.open('don-pieros-assets-old');let activated;handlers.activate({waitUntil:promise=>activated=promise});await activated;
  assert.equal(stores.has('don-pieros-product-images-v1'),true,'Las fotos no se borran al actualizar la interfaz.');
  assert.equal(stores.has('don-pieros-assets-old'),false);
});
