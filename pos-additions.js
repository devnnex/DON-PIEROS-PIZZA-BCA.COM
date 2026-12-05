/* Adicionales operativos. Ingredientes de la carta del negocio (menu-inicial.json).
 * Se guardan en las notas y el precio existentes; no requiere migraciones. */
((root,factory)=>{
  const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;
  if(root.document)root.DonPierosAdditions=api;
})(globalThis,()=>{
  'use strict';
  const ingredients=['Pollo','Carne molida','Salami','Peperoni','Jamón','Cábano','Tocineta','Chorizo','Atún','Camarón','Champiñón','Maicitos','Piña','Cebolla','Pimentón','Tomate','Alcaparra','Aceitunas','Jalapeño','Manzana','Durazno','Ciruela','Brevas','Bocadillo'];
  const normalize=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  const tariff=product=>/\bporcion(?:es)?\b/.test(normalize(`${product?.name||''} ${product?.category||''}`))?1000:5000;
  const eligible=product=>!!product&&!/\bbebidas?\b/.test(normalize(product.category));
  const clean=rows=>(rows||[]).filter(row=>ingredients.includes(row.name)&&Number.isInteger(row.quantity)&&row.quantity>0&&row.quantity<=9);
  const amount=(rows,product)=>clean(rows).reduce((sum,row)=>sum+row.quantity*tariff(product),0);
  function read(value){
    const rows=[];
    const notes=String(value||'').split(/\r?\n/).filter(line=>{
      const match=line.match(/^Adicionales: (.+) · \$[\d.]+ c\/u$/i);if(!match)return true;
      const parsed=match[1].split(', ').map(entry=>{const parts=entry.match(/^(.+?)(?: ×(\d+))?$/);return {name:ingredients.find(name=>normalize(name)===normalize(parts?.[1])),quantity:Number(parts?.[2]||1)};});
      if(clean(parsed).length!==parsed.length)return true;
      rows.push(...parsed);
      return false;
    }).join('\n').trim();
    return {rows:clean(rows),notes};
  }
  function note(notes,rows,product){
    const selected=clean(rows),cost=amount(selected,product);
    return [read(notes).notes,cost?`Adicionales: ${selected.map(row=>row.name+(row.quantity>1?' ×'+row.quantity:'')).join(', ')} · $${cost.toLocaleString('es-CO')} c/u`:''].filter(Boolean).join('\n');
  }
  return {ingredients,tariff,eligible,amount,read,note};
});
