(() => {
  'use strict';
  const normalize=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  function example(product={}) {
    const name=normalize(product.name),category=normalize(product.category);let photo='pizza-clasica';
    if(product.id==='b6f16d35-eabc-4d79-bef7-892d543228f6'||/pizza combinada/.test(name))photo='pizza-combinada';
    else if(/panzerotti/.test(name))photo='panzerotti';
    else if(/lasana|bolonesa/.test(name))photo='lasana';
    else if(/cerveza|club colombia|aguila/.test(name))photo='cerveza';
    else if(/limonada/.test(name))photo='limonada';
    else if(/jugo|naranjada/.test(name))photo='jugo';
    else if(/gaseosa/.test(name)||category==='bebidas')photo='gaseosa';
    else if(/fruta|hawaiana|durazno|ciruela|loca/.test(name))photo='pizza-hawaiana';
    else if(/vegetal|verdura|campesina/.test(name))photo='pizza-vegetales';
    else if(/champinon|pamplonita/.test(name))photo='pizza-champinones';
    else if(/porcion/.test(category))photo='pizza-porcion';
    else if(/carne|peperoni|salami|mexicana|chorizo/.test(name))photo='pizza-carnes';
    return './images/ejemplos/'+photo+'.webp';
  }
  function ownUrl(product={}) {
    const saved=String(product.image_url||'').trim();if(saved)return saved;
    const path=String(product.image_path||'').trim().replace(/^\/+/,''),origin=window.DON_PIEROS_CONFIG?.supabaseUrl;
    return path&&origin?`${origin.replace(/\/+$/,'')}/storage/v1/object/public/product-images/${path.split('/').map(encodeURIComponent).join('/')}`:'';
  }
  function hasOwn(product={}) {return Boolean(ownUrl(product));}
  function resolve(product={}) {return ownUrl(product)||example(product);}
  // Una descarga por URL durante la sesión. La caché HTTP/SW conserva los bytes.
  const loaded=new Map(),queue=[];let running=0;
  function drain(){
    while(running<4&&queue.length){
      const {url,finish}=queue.shift();running++;
      const photo=new Image();photo.decoding='async';
      const done=ok=>{photo.onload=null;photo.onerror=null;running--;finish(ok);drain();};
      photo.onload=()=>done(true);photo.onerror=()=>done(false);photo.src=url;
    }
  }
  function preload(products=[]){
    const urls=[...new Set(products.filter(product=>product.available!==false).map(resolve))];
    const jobs=urls.map(url=>{
      if(!loaded.has(url)){const promise=new Promise(finish=>queue.push({url,finish}));loaded.set(url,promise);}
      return loaded.get(url);
    });
    drain();return Promise.all(jobs);
  }
  // Una imagen fallida puede recuperarse al volver la conexión.
  window.addEventListener?.('online',()=>{for(const [url,promise] of loaded)void promise.then(ok=>{if(!ok)loaded.delete(url);});});
  window.DonPierosImages=Object.freeze({example,resolve,hasOwn,preload});
})();
