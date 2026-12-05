const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
test('navegador: fotos precargadas una vez, reutilizadas al reabrir y recargar; una ruta nueva actualiza la foto',async()=>{
  const counts=new Map();
  const server=http.createServer((req,res)=>{
    const pathname=new URL(req.url,'http://local').pathname;
    if(pathname==='/service-worker.js'||pathname==='/product-images.js'){
      res.setHeader('Content-Type','application/javascript');res.end(fs.readFileSync(path.join(root,pathname.slice(1))));return;
    }
    if(pathname.startsWith('/images/')){
      counts.set(pathname,(counts.get(pathname)||0)+1);res.setHeader('Content-Type','image/svg+xml');res.setHeader('Cache-Control','no-store');
      res.end(`<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="${pathname.includes('changed')?'blue':'red'}"/></svg>`);return;
    }
    res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<!doctype html><main id="catalog"></main><script src="/product-images.js"></script>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'}),context=await browser.newContext(),page=await context.newPage();
  const base='http://127.0.0.1:'+server.address().port;
  try{
    await page.goto(base+'/');
    await page.evaluate(async()=>{await navigator.serviceWorker.register('/service-worker.js');await navigator.serviceWorker.ready;if(!navigator.serviceWorker.controller)await new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}));});
    async function openCatalog(){await page.evaluate(async()=>{
      const products=[{id:'own',name:'Pizza propia',image_url:'/images/products/saved.webp'},{id:'reference',name:'Limonadas',category:'Bebidas'}];
      await DonPierosImages.preload(products);
      for(let index=0;index<4;index++){
        const root=document.querySelector('#catalog');root.replaceChildren();
        const photos=products.map(product=>{const image=new Image();image.src=DonPierosImages.resolve(product);root.append(image);return image;});
        await Promise.all(photos.map(image=>image.decode()));
      }
    });}
    await openCatalog();assert.equal(counts.get('/images/products/saved.webp'),1);assert.equal(counts.get('/images/ejemplos/limonada.webp'),1);
    await page.reload();await openCatalog();assert.equal(counts.get('/images/products/saved.webp'),1,'La recarga reutiliza la caché aunque el servidor indique no-store.');
    assert.equal(counts.get('/images/ejemplos/limonada.webp'),1);
    await page.evaluate(async()=>{await DonPierosImages.preload([{name:'Pizza propia',image_url:'/images/products/changed.webp'}]);const image=new Image();image.src=DonPierosImages.resolve({image_url:'/images/products/changed.webp'});await image.decode();document.querySelector('#catalog').append(image);});
    assert.equal(counts.get('/images/products/changed.webp'),1);assert.equal(counts.get('/images/products/saved.webp'),1);
    assert.equal(await page.locator('#catalog img').last().getAttribute('src'),'/images/products/changed.webp');
    const cached=await page.evaluate(async()=>{const names=await caches.keys();const cache=await caches.open(names.find(name=>name.startsWith('don-pieros-assets-')));return(await cache.keys()).map(request=>new URL(request.url).pathname);});
    assert.ok(cached.includes('/images/products/saved.webp'));assert.ok(cached.includes('/images/products/changed.webp'));
  }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});
