(() => {
  'use strict';
  const fulfillmentLabel=value=>value==='delivery'?'Domicilio':value==='dinein'?'Para comer en mesa':'Recoger en local';
  if(document.body.dataset.page !== 'admin') return;
  const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money=v=>new Intl.NumberFormat('es-CO',{style:'currency',currency:'COP',maximumFractionDigits:0}).format(Number(v)||0);
  const date=v=>window.DonPierosDates.dateTime(v);
  const api=()=>window.DonPierosAdmin;
  const orderDetails=()=>window.DonPierosOrderDetails;
  const pendingCheckouts=()=>api()?.getPendingWebCheckouts?.()||[];
  const checkoutPending=id=>pendingCheckouts().some(entry=>entry.id===id);
  const sourceLabel=order=>order.source==='staff_walk_in'?'Venta individual · '+(order.waiterName||'Mesero'):'Pedido en línea';
  const timeEdits=new Map();
  let paymentCopyTimer=0;
  function decorateTimes(root){root?.querySelectorAll('[data-dp-order]').forEach(node=>{const order=findOrder(node.dataset.dpOrder);if(order){const active=!['cancelada','despachada','cobrada'].includes(order.status);orderDetails().decorate(node,active?order.notes:'',order.createdAt);orderDetails().decorateArrival(node,order.createdAt,active,order.source==='staff_walk_in'?90000:120000);}});}
  const newestFirst=(a,b)=>(Date.parse(b.createdAt)||0)-(Date.parse(a.createdAt)||0)||(Number(b.sequence)||0)-(Number(a.sequence)||0);
  const deletions=()=>window.DonPierosDeletions;
  const friendly=(value)=>window.DonPierosLanguage.message(value);
  const labels={nueva:'Nueva',atendiendo:'En preparación',lista:'Lista',despachada:'Despachada',cancelada:'Cancelada'};
  let orders=[],dashboardOrders=[],total=0,offset=0,revision='',busy=false,firstLoad=true,connectedToken='',channel=null,catalog=null,catalogKind='products',editItem=null,removeImage=false,previewUrl='';
  const seenOrderIds=new Set();
  const pendingAvailability=new Map();
  const orderWrites=new Map(),catalogWrites=new Map();
  let orderEpoch=0,activeCount=0;
  let catalogLoading=null,ordersReloadRequested=false,catalogEpoch=0,ordersController=null,dashboardRevision='',ordersView='';
  const receivedOrderSignals=new Map();
  let openedCheck='';
  const searchState={dashboard:{query:'',status:'active'},list:{query:'',status:'active'}};
  const searchCache=new Map(),searchJobs=new Map();
  const searchText=new WeakMap();
  let searchEpoch=0,searchTimer,newestOrderSequence=0;
  const normalize=value=>String(value??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
  function matchesOrder(order,query){
    if(!query.trim())return true;
    let text=searchText.get(order);
    if(text===undefined){
      text=normalize([order.id,order.sequence,order.customerName,order.phone,order.address,order.neighborhood,order.notes,
        sourceLabel(order),labels[order.status],fulfillmentLabel(order.fulfillment),order.paymentMethod,order.paymentValue,
        order.total,money(order.total),date(order.createdAt),...(order.items||[]).flatMap(item=>[item.name,item.quantity,item.notes,...(item.selections||[])])].join(' '));
      searchText.set(order,text);
    }
    return normalize(query).split(' ').filter(Boolean).every(word=>text.includes(word));
  }
  function receptionFilters(scope){return `<div class="dp-reception-filters"><label class="dp-order-search"><span>Buscar pedido</span><input type="search" data-dp-search="${scope}" placeholder="Cliente, teléfono, producto, tamaño…" autocomplete="off" aria-label="Buscar pedidos por cualquier información"></label><label>Estado<select data-dp-filter="${scope}" ${scope==='list'?'id="dp-order-filter"':''}><option value="active">En cola</option><option value="all">Todos en recepción</option>${Object.entries(labels).filter(([value])=>value!=='despachada').map(([value,label])=>`<option value="${value}">${label}</option>`).join('')}</select></label></div>`;}
  function searchRows(scope,fallback){
    const {status,query}=searchState[scope],saved=searchCache.get(status);
    return overlayOrders((scope==='dashboard'||query||status!=='active')&&saved?.revision===dashboardRevision?saved.rows:fallback).filter(order=>!deletions()?.hidden('web-order',order.id)&&order.status!=='despachada'
      &&(status==='active'?['nueva','atendiendo','lista'].includes(order.status):status==='all'||order.status===status)&&matchesOrder(order,query));
  }
  async function ensureSearchRows(scope){
    const status=searchState[scope].status;
    if(!searchState[scope].query&&status==='active'&&(scope!=='dashboard'||dashboardOrders.length>=activeCount))return;
    if(searchCache.get(status)?.revision===dashboardRevision)return;
    if(searchJobs.has(status))return searchJobs.get(status);
    const epoch=searchEpoch,token=api()?.getToken();
    const job=(async()=>{
      let rows=[],page=0,version='',restarts=0;
      do{
        const result=await request('dp_get_orders',{status,offset:page,limit:100},15000);
        if(epoch!==searchEpoch||token!==api()?.getToken())return;
        if(version&&version!==result.revision){
          // An order may change while a multi-page search is in flight. Restart
          // on the new revision instead of presenting mixed or partial results.
          rows=[];page=0;version='';
          if(++restarts>2){setTimeout(()=>void ensureSearchRows(scope),250);return;}
          continue;
        }
        version=result.revision;rows.push(...result.orders);page+=100;
        if(page>=result.total)break;
      }while(true);
      searchCache.set(status,{rows,revision:version});
    })().catch(error=>notify(error.message,true)).finally(()=>{
      if(searchJobs.get(status)===job)searchJobs.delete(status);
      renderOrders();renderDashboard(dashboardOrders,$('#dp-nav-count').textContent||0);
    });
    searchJobs.set(status,job);renderOrders();renderDashboard(dashboardOrders,$('#dp-nav-count').textContent||0);return job;
  }
  let paperWidth=80;
  let individualRevision='',individualKnownSignature='';
  try{if(localStorage.getItem('don_pieros_order_paper')==='58')paperWidth=58;}catch(_){}
  function paperControl(){return `<label class="dp-paper-control">Papel<select data-dp-paper aria-label="Ancho del papel de la comanda"><option value="80" ${paperWidth===80?'selected':''}>80 mm</option><option value="58" ${paperWidth===58?'selected':''}>58 mm</option></select></label>`;}
  function findOrder(id){
    if(deletions()?.hidden('web-order',id))return null;
    if(orderWrites.has(id))return orderWrites.get(id).after;
    const saved=orders.find(order=>String(order.id)===String(id))||dashboardOrders.find(order=>String(order.id)===String(id))
      ||[...searchCache.values()].flatMap(entry=>entry.rows).find(order=>String(order.id)===String(id));
    return saved?{...saved,phone:String(saved.phone??''),items:(Array.isArray(saved.items)?saved.items:[]).map(item=>({...item,selections:Array.isArray(item.selections)?item.selections:[]}))}:null;
  }
  const notify=(text,error=false)=>api()?.notify(friendly(text),error?'error':'ok');
  const canOrders=()=>{const u=api()?.getUser();return u && (u.role==='boss'||u.role==='waiter'||u.role==='admin'&&(!Array.isArray(u.permissions)||u.permissions.includes('dashboard')||u.permissions.includes('service')));};
  const canMenu=()=>{const u=api()?.getUser();return u && (u.role==='boss'||u.role==='admin'&&(!Array.isArray(u.permissions)||u.permissions.includes('inventory')));};

  async function request(action,payload={},timeoutMs=45000,signal){
    const url=window.DON_PIEROS_CONFIG.appsScriptUrl;
    if(!/^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec$/.test(url))throw new Error('La conexión del negocio necesita revisión. Contacta al responsable.');
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
    const cancel=()=>controller.abort();
    if(signal?.aborted)cancel();else signal?.addEventListener('abort',cancel,{once:true});
    try{
      const response=await fetch(url,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action,payload,authToken:api()?.getToken()||'',origin:location.origin,clientSignals:true}),signal:controller.signal,cache:'no-store'});
      if(!response.ok)throw new Error('No pudimos completar la solicitud. Intenta de nuevo en unos segundos.');
      const result=await response.json();if(!result.ok)throw new Error(result.error||'No se pudo completar la operación.');return result;
    }catch(error){if(error.name==='AbortError'&&!signal?.aborted)throw new Error('La respuesta está tardando. Actualiza para comprobar si se guardó.');throw error;}finally{clearTimeout(timer);signal?.removeEventListener('abort',cancel);}
  }

  function mount(){
    const main=$('.admin-app');
    main.insertAdjacentHTML('beforeend',`
      <section class="panel dp-panel" id="onlineorders" data-admin-section="onlineorders">
        <div class="section-head"><div><span class="eyebrow">Recepción de pedidos</span><h2>Pedidos recibidos</h2><p id="dp-orders-status" role="status">Esperando conexión…</p></div><button class="ghost" id="dp-orders-refresh" type="button">↻ Actualizar</button></div>
        <div class="dp-toolbar">${receptionFilters('list')}${paperControl()}<a class="ghost" href="index.html" target="_blank" rel="noopener">Abrir carta ↗</a></div>
        <p id="dp-list-result" class="dp-muted" role="status"></p><div class="dp-orders" id="dp-orders-list"></div><div class="dp-pagination"><button class="ghost" id="dp-prev">← Anteriores</button><span id="dp-page"></span><button class="ghost" id="dp-next">Siguientes →</button></div>
      </section>
      <section class="panel dp-panel" id="webmenu" data-admin-section="webmenu">
        <div class="section-head"><div><span class="eyebrow">Carta del cliente</span><h2>Menú online</h2><p>Administra tus productos, precios y fotografías en un solo lugar.</p></div><a class="ghost" href="index.html" target="_blank" rel="noopener">Ver carta ↗</a></div>
        <div class="dp-toolbar"><div class="dp-tabs" id="dp-catalog-tabs" role="group" aria-label="Secciones del menú online">
          <button type="button" data-catalog="products" class="active" aria-pressed="true"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/></svg>Productos</button>
          <button type="button" data-catalog="toppings" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/></svg>Tamaños y opciones</button>
          <button type="button" data-catalog="payments" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18M7 15h3"/></svg>Pagos</button>
          <button type="button" data-catalog="neighborhoods" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.5"/></svg>Barrios</button>
        </div><div><button class="ghost" id="dp-menu-refresh" type="button">↻ Actualizar</button> <button class="primary" id="dp-add-item" type="button">＋ Agregar</button></div></div>
        <label class="dp-category-filter" id="dp-category-filter"><span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16l-6 7v6l-4 2v-8Z"/></svg>Categoría</span><select id="dp-menu-category"><option value="">Todas las categorías</option></select></label>
        <div class="dp-neighborhood-filter" id="dp-neighborhood-filter" hidden>
          <label><span>Buscar barrio</span><input type="search" id="dp-neighborhood-query" placeholder="Ej.: Ciudad Bolívar" autocomplete="off"></label>
          <label><span>Sector</span><select id="dp-neighborhood-sector"><option value="">Todos los sectores</option>${Array.from({length:7},(_,i)=>`<option value="${i+1}">Sector ${i+1}</option>`).join('')}<option value="0">Sin sector</option></select></label>
          <p id="dp-neighborhood-count" role="status"></p>
        </div>
        <p id="dp-menu-status" role="status"></p><div id="dp-catalog-list"></div>
      </section>`);
    $('#alertsPanel').insertAdjacentHTML('afterend','<div id="dp-dashboard-orders" class="dp-dashboard-orders"></div>');
    document.body.insertAdjacentHTML('beforeend',`<dialog id="dp-order-dialog" class="dp-dialog" aria-labelledby="dp-order-title"><div class="dp-dialog-card"><button class="dp-close" type="button" data-dp-close aria-label="Cerrar">×</button><div id="dp-order-detail"></div></div></dialog><dialog id="dp-item-dialog" class="dp-dialog"><form id="dp-item-form" class="dp-dialog-card"><button class="dp-close" type="button" data-dp-close aria-label="Cerrar">×</button><span class="eyebrow">Menú online</span><h2 id="dp-item-title"></h2><div id="dp-item-fields"></div><p id="dp-item-error" role="alert"></p><div class="dp-form-actions"><button class="ghost" type="button" data-dp-close>Cancelar</button><button class="primary" id="dp-item-save" type="submit">Guardar</button></div></form></dialog>`);
    // Bind reception cards directly: opening a comanda is entirely local and is
    // independent of the rest of the page's delegated click handlers.
    for(const root of [$('#dp-orders-list'),$('#dp-dashboard-orders'),$('#staffIndividualSalesGrid')].filter(Boolean)){
      root.addEventListener('click',event=>{
        const card=event.target.closest('[data-dp-order]');if(!card)return;
        event.preventDefault();event.stopPropagation();
        if(event.target.closest('[data-dp-remove-order]'))void deleteOrder(card.dataset.dpOrder);
        else if(event.target.closest('[data-dp-add-product]'))addOrderProduct(card.dataset.dpOrder);
        else if(event.target.closest('[data-dp-print]')){const order=findOrder(card.dataset.dpOrder);if(order&&canOrders())printOrder(order,paperWidth);}
        else openOrder(card.dataset.dpOrder);
      });
      root.addEventListener('keydown',event=>{
        if(!event.target.matches('[data-dp-order]')||!['Enter',' '].includes(event.key))return;
        event.preventDefault();openOrder(event.target.dataset.dpOrder);
      });
    }
    document.addEventListener('change',event=>{
      if(!event.target.matches('[data-dp-paper]'))return;
      paperWidth=event.target.value==='58'?58:80;
      try{localStorage.setItem('don_pieros_order_paper',String(paperWidth));}catch(_){}
      $$('[data-dp-paper]').forEach(select=>{select.value=String(paperWidth);});
    });
    $('#dp-orders-refresh').onclick=()=>void loadOrders(true);
    document.addEventListener('input',event=>{
      if(event.target.id==='individualSalesSearch'){renderDashboard(dashboardOrders,activeCount);if(event.target.value.trim())void ensureSearchRows('dashboard');return;}
      const scope=event.target.dataset.dpSearch;if(!searchState[scope])return;
      searchState[scope].query=event.target.value;scope==='list'?renderOrders():renderDashboard(dashboardOrders,$('#dp-nav-count').textContent||0);
      clearTimeout(searchTimer);searchTimer=setTimeout(()=>void ensureSearchRows(scope),180);
    });
    document.addEventListener('change',event=>{
      const scope=event.target.dataset.dpFilter;if(!searchState[scope])return;
      searchState[scope].status=event.target.value;
      if(scope==='list'){offset=0;revision='';void loadOrders(true);}
      else renderDashboard(dashboardOrders,$('#dp-nav-count').textContent||0);
      void ensureSearchRows(scope);
    });
    $('#dp-prev').onclick=()=>{offset=Math.max(0,offset-60);void loadOrders(true);};$('#dp-next').onclick=()=>{offset+=60;void loadOrders(true);};
    $('#dp-menu-refresh').onclick=()=>void loadCatalog();$('#dp-add-item').onclick=()=>openItem();
    $('#dp-menu-category').onchange=renderCatalog;
    $('#dp-neighborhood-query').oninput=renderCatalog;
    $('#dp-neighborhood-sector').onchange=renderCatalog;
    $('#dp-catalog-tabs').onclick=e=>{const button=e.target.closest('[data-catalog]');if(button)selectCatalogKind(button.dataset.catalog);};
    window.addEventListener('donpieros-open-catalog',event=>selectCatalogKind(event.detail));
    if(location.hash==='#barrios'&&canMenu())selectCatalogKind('neighborhoods');
    $('#dp-item-form').onsubmit=saveItem;
    $('#dp-catalog-list').addEventListener('submit',event=>{
      if(!event.target.matches('[data-dp-sector-rate]'))return;
      event.preventDefault();
      void saveDeliveryRate(event.target);
    });
    document.addEventListener('click',e=>{
      if(e.target.closest('[data-dp-close]'))e.target.closest('dialog')?.close();
      const edit=e.target.closest('[data-dp-edit]');if(edit)openItem(catalog[catalogKind].find(item=>item.id===edit.dataset.dpEdit));
      const del=e.target.closest('[data-dp-delete]');if(del)void deleteItem(del.dataset.dpDelete);
      const availability=e.target.closest('[data-dp-availability]');if(availability)void toggleAvailability(availability);
    });
    for(const dialog of $$('.dp-dialog')){dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close();});dialog.addEventListener('close',()=>{if(previewUrl){URL.revokeObjectURL(previewUrl);previewUrl='';}});}
    void firstBoss();
  }

  async function firstBoss(){
    const form=$('#loginForm');
    try{
      const {data,error}=await api().db.rpc('dp_setup_status');if(error||data!==true)return;
      form.querySelector('h1').textContent='Crear primer Jefe';form.querySelector('p').textContent='Configura el acceso de Don Pieros Pizza. Solo se permite crear un primer Jefe.';
      form.querySelector('label').insertAdjacentHTML('beforebegin','<label id="dp-first-name">Tu nombre<input name="boss_name" type="text" maxlength="80" minlength="2" autocomplete="name" required></label>');
      form.pin.pattern='[0-9]{4,12}';form.pin.minLength=4;form.pin.maxLength=12;form.pin.placeholder='De 4 a 12 dígitos';form.querySelector('[type=submit]').textContent='Crear Jefe y entrar';
      let created=false;
      form.addEventListener('submit',async event=>{
        if(created)return;event.preventDefault();event.stopImmediatePropagation();
        const button=form.querySelector('[type=submit]');button.disabled=true;$('#loginError').textContent='';
        try{
          const {error}=await api().db.rpc('dp_create_boss',{p_name:form.boss_name.value.trim(),p_username:form.username.value.trim().toLowerCase(),p_pin:form.pin.value});
          if(error)throw error;created=true;form.username.value=form.username.value.trim().toLowerCase();button.disabled=false;form.requestSubmit();
        }catch(error){$('#loginError').textContent=friendly(error);button.disabled=false;}
      },true);
    }catch(_){}
  }

  async function loadOrders(force=false,urgent=false){
    if(!canOrders()||!window.DON_PIEROS_CONFIG.appsScriptUrl)return;
    if(!urgent&&[...orderWrites.values()].some(write=>write.pending))return;
    if(busy){if(!urgent){if(force)ordersReloadRequested=true;return;}ordersController?.abort();}
    const controller=new AbortController(),token=api().getToken(),readEpoch=orderEpoch,readStartedAt=Date.now();ordersController=controller;
    ordersReloadRequested=false;
    busy=true;
    if(force)$('#dp-orders-status').textContent='Actualizando pedidos…';
    try{
      const filter=$('#dp-order-filter').value;
      const pageOffset=offset;
      const view=filter+':'+pageOffset;
      const individualKnownIds=(api().getOperations?.().sessions||[]).filter(row=>row.sale_channel==='walk_in'&&!row.web_order_id).map(row=>row.id).sort();
      const knownSignature=JSON.stringify(individualKnownIds);if(knownSignature!==individualKnownSignature)individualRevision='';
      // The same request checks the revision and returns changed orders. Avoid
      // paying for a separate status round trip before every changed list.
      const [result,activeResult]=await Promise.all([request('dp_get_orders',{status:filter,offset:pageOffset,limit:60,includeIndividuals:true,individualRevision,individualKnownIds,...(!force&&revision&&ordersView===view?{revision}:{})},15000,controller.signal),
        filter==='active'&&pageOffset===0?Promise.resolve(null):request('dp_get_orders',{status:'active',offset:0,limit:20,...(!force&&dashboardRevision?{revision:dashboardRevision}:{})},15000,controller.signal)]);
      if(controller!==ordersController||controller.signal.aborted||token!==api().getToken())return;
      if(Array.isArray(result.individualSales)){api().applySharedIndividualSales?.(result.individualSales,{readStartedAt});individualRevision=result.individualRevision;individualKnownSignature=knownSignature;}
      if(readEpoch!==orderEpoch){ordersReloadRequested=true;return;}
      if(filter!==$('#dp-order-filter').value||pageOffset!==offset){ordersReloadRequested=true;return;}
      if(result.changed!==false&&pageOffset>0&&pageOffset>=result.total){offset=Math.max(0,Math.floor((result.total-1)/60)*60);revision='';ordersReloadRequested=true;return;}
      const active=activeResult||result;
      if(readEpoch===orderEpoch)for(const row of [...(result.orders||[]),...(active.orders||[])]){
        const write=orderWrites.get(row.id);
        if(write&&!write.pending&&write.after&&Number(row.version)>=Number(write.after.version))orderWrites.delete(row.id);
      }
      const listChanged=result.changed!==false&&(firstLoad||result.revision!==revision||ordersView!==view);
      const activeChanged=active.changed!==false&&(firstLoad||active.revision!==dashboardRevision);
      if(activeChanged){
        if(active.orders.length>=active.total)for(const previous of dashboardOrders)if(!active.orders.some(order=>order.id===previous.id))window.DonPierosReception?.dismiss('order:'+previous.id);
        dashboardOrders=active.orders;dashboardRevision=active.revision;searchEpoch++;searchCache.clear();searchJobs.clear();
      }
      const arrived=firstLoad?[]:overlayOrders(dashboardOrders).filter(o=>!deletions()?.hidden('web-order',o.id)&&o.status==='nueva'&&!seenOrderIds.has(o.id)&&Number(o.sequence)>newestOrderSequence);
      newestOrderSequence=Math.max(newestOrderSequence,...dashboardOrders.map(order=>Number(order.sequence)||0));
      dashboardOrders.forEach(o=>seenOrderIds.add(o.id));
      firstLoad=false;
      if(listChanged){orders=result.orders;total=result.total;revision=result.revision;ordersView=view;renderOrders();}
      if(activeChanged){activeCount=Number(active.activeCount)||0;renderDashboard(dashboardOrders,activeCount);}
      for(const order of overlayOrders(dashboardOrders))if(!deletions()?.hidden('web-order',order.id)&&receivedOrderSignals.has(order.id))confirmReception(order.id);
      if(arrived.length&&api().getUser()?.role!=='waiter'){
        api().announceWebOrders(arrived);
        for(const order of arrived)window.DonPierosReception?.show({key:'order:'+order.id,kind:order.source==='staff_walk_in'?'individual':'order',title:order.customerName,createdAt:order.createdAt,
          detail:`${sourceLabel(order)} · ${fulfillmentLabel(order.fulfillment)}\n${order.items.map(item=>`${item.quantity} × ${item.name}`).join(', ')}\n${money(order.total)}`,
          action:()=>openOrder(order.id)});
      }
      for(const order of overlayOrders(dashboardOrders)){
        const key='order:'+order.id,queue=window.DonPierosReception;
        if(['nueva','atendiendo','lista'].includes(order.status)&&(order.status==='nueva'||queue?.has?.(key)))queue?.show({key,kind:order.source==='staff_walk_in'?'individual':'order',title:order.customerName,createdAt:order.createdAt,
          detail:sourceLabel(order)+' · '+fulfillmentLabel(order.fulfillment)+'\n'+order.items.map(item=>item.quantity+' × '+item.name).join(', ')+'\n'+money(order.total),action:()=>openOrder(order.id)});
        else if(['cobrada','cancelada','despachada','eliminada'].includes(order.status))queue?.dismiss(key);
      }
      checkOpenedOrders();
      if(activeChanged){void ensureSearchRows('dashboard');void ensureSearchRows('list');}
      $('#dp-orders-status').textContent='Conectado · Recepción automática activa · '+window.DonPierosDates.time(Date.now());
    }catch(error){if(controller.signal.aborted||controller!==ordersController)return;$('#dp-orders-status').textContent=friendly(error);if(force)notify(error.message,true);}
    finally{if(controller===ordersController){busy=false;ordersController=null;if(ordersReloadRequested){ordersReloadRequested=false;void loadOrders(true);}api()?.scheduleStaffCacheRefresh?.();}}
  }

  const actionIcon=name=>`<svg viewBox="0 0 24 24" aria-hidden="true" class="dp-action-icon"><path d="${({receipt:'M6 3h12v18l-3-2-3 2-3-2-3 2V3ZM9 7h6M9 11h6',print:'M6 9V3h12v6M6 18H4V9h16v9h-2M6 14h12v7H6zM17 11h.01',trash:'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7'})[name]}"/></svg>`;
  function orderCard(order){
    const individual=order.source==='staff_walk_in';
    return `<article class="dp-order-card order-origin-${individual?'individual':'online'} dp-state-${esc(order.status)}" data-dp-order="${esc(order.id)}" tabindex="0" aria-label="${individual?'Venta individual enviada por '+esc(order.waiterName||'mesero'):'Pedido en línea'} de ${esc(order.customerName)}">
      <div class="dp-card-heading"><span class="dp-status">${labels[order.status]||esc(order.status)}</span>${productAddButton(order)}</div>
      <time class="dp-card-date" datetime="${esc(order.createdAt)}">${esc(date(order.createdAt))}</time>
      <h3>${esc(order.customerName)}</h3>
      <strong class="dp-card-total">${money(order.total)}${order.deliveryFeePending?'<small> + domicilio por confirmar</small>':''}</strong>
      <p class="dp-card-origin">${esc(sourceLabel(order))} · ${fulfillmentLabel(order.fulfillment)}</p>
      <p class="dp-card-products">${order.items.reduce((sum,item)=>sum+Number(item.quantity),0)} producto(s) · ${esc(order.items.map(i=>i.quantity+' × '+i.name).join(', '))}</p>
      <footer><div class="dp-card-actions"><button type="button" class="dp-view-order" data-dp-view>Ver comanda <span aria-hidden="true">→</span></button><button type="button" class="dp-print-card" data-dp-print aria-label="Imprimir comanda" title="Imprimir comanda">${actionIcon('print')}<span>Imprimir</span></button><button type="button" class="dp-remove-order" data-dp-remove-order aria-label="Eliminar pedido" title="Eliminar pedido">${actionIcon('trash')}<span>Eliminar</span></button></div></footer>
    </article>`;
  }
  function overlayOrders(rows){
    const next=new Map(rows.map(row=>[row.id,row]));
    for(const [id,write] of orderWrites){
      if(!write.after)next.delete(id);
      else if(next.has(id))next.set(id,write.after);
    }
    return [...next.values()].filter(row=>row.status!=='cobrada'&&!checkoutPending(row.id));
  }
  function adjustedCount(rows,count,filter){
    const matches=row=>row&&row.status!=='eliminada'&&(filter==='all'||(filter==='active'?['nueva','atendiendo','lista'].includes(row.status):row.status===filter));
    for(const row of rows){const write=orderWrites.get(row.id);if(deletions()?.hidden('web-order',row.id)||checkoutPending(row.id))count-=Number(!!matches(row));else if(write)count+=Number(!!matches(write.after))-Number(!!matches(row));}
    return Math.max(0,Number(count)||0);
  }
  function repaintOrders(){renderOrders();renderDashboard(dashboardOrders,activeCount);}
  async function mutateOrder(order,after,action,payload){
    if(!canOrders()||orderWrites.get(order.id)?.pending)return;
    const token=api().getToken(),write={before:order,after,pending:true};
    orderEpoch++;orderWrites.set(order.id,write);
    if(!after||['cobrada','cancelada','despachada','eliminada'].includes(after.status))window.DonPierosReception?.dismiss('order:'+order.id);$('#dp-order-dialog').close();repaintOrders();
    try{
      const result=await request(action,{id:order.id,version:order.version,...payload});
      if(token!==api().getToken())return;
      write.pending=false;if(result.order)write.after=result.order;orderEpoch++;
      revision='';dashboardRevision='';searchEpoch++;searchCache.clear();
      repaintOrders();signal('order-updated',order.id);void loadOrders(true);
      notify(after?'Estado del pedido actualizado.':'Pedido eliminado.');
    }catch(error){
      if(token!==api().getToken())return;
      orderWrites.delete(order.id);orderEpoch++;repaintOrders();
      notify('No pudimos confirmar el cambio. Restauramos el pedido mientras verificamos. '+error.message,true);void loadOrders(true);
    }
  }
  async function deleteOrder(id){
    const order=findOrder(id);if(!order||orderWrites.get(id)?.pending||!canOrders())return;
    const token=api().getToken();
    if(!await window.DonPierosDialogs.confirm({key:'delete-order:'+id,title:'¿Eliminar este pedido?',message:order.id+' · '+order.customerName+'\nSe retirará de Pedidos web y del inicio.',accept:'Eliminar pedido',danger:true}))return;
    if(token!==api().getToken()||!canOrders()||!findOrder(id)||orderWrites.get(id)?.pending)return;
    try{
      deletions().enqueue('web-order',id,{id,version:order.version});
      window.DonPierosReception?.dismiss('order:'+id);$('#dp-order-dialog').close();repaintOrders();
      notify('Pedido retirado. Se está sincronizando.');
    }catch(error){notify('No pudimos guardar la solicitud de eliminación. '+friendly(error),true);}
  }
  function productAddButton(order){return !checkoutPending(order.id)&&['boss','admin'].includes(api().getUser()?.role)&&['nueva','atendiendo','lista'].includes(order.status)?`<button type="button" class="dp-add-product" data-dp-add-product="${esc(order.id)}" ${orderWrites.get(order.id)?.pending?'disabled':''}>＋ Agregar producto</button>`:'';}
  function addOrderProduct(id,lineIndex=null){
    const order=findOrder(id),token=api().getToken();
    if(!order||!productAddButton(order)||orderWrites.get(id)?.pending)return;
    let pending=null;
    const opened=window.DonPierosWaiter?.chooseWebOrderProduct({title:'Pedido '+(order.sequence||order.id),fulfillment:order.fulfillment,
      item:lineIndex===null?null:order.items[lineIndex],
      onClose:()=>{if(token===api().getToken()&&findOrder(id))openOrder(id);},
      onAdd:async line=>{
        if(token!==api().getToken())throw Error('La sesión cambió. Abre el pedido nuevamente.');
        const packing=window.DonPierosPackaging.read(line.notes);
        const item={productId:line.product_id,quantity:line.quantity,unitPrice:line.unit_price-packing.fee,selectionIds:line.options.selectionIds,notes:packing.notes,fulfillment:line.options.fulfillment,packagingSize:window.DonPierosPackaging.sizes[packing.size]||''};
        if(lineIndex!==null)item.name=line.name;
        if(line.options.manualUnitPrice!=null)item.manualUnitPrice=line.options.manualUnitPrice;
        const signature=JSON.stringify(item);
        if(!pending||pending.signature!==signature)pending={signature,operationId:crypto.randomUUID(),item};
        orderWrites.set(id,{before:order,after:order,pending:true});
        try{
          const result=await request(lineIndex===null?'dp_add_order_product':'dp_edit_order_product',{id,version:order.version,operationId:pending.operationId,item:pending.item,...(lineIndex===null?{}:{lineIndex})});
          if(token!==api().getToken())throw Error('La sesión cambió. Abre el pedido nuevamente.');
          if(!result.order)throw Error('No pudimos confirmar el producto. Actualiza la comanda.');
          orderEpoch++;orderWrites.set(id,{before:order,after:result.order,pending:false});
          searchEpoch++;searchCache.clear();repaintOrders();signal('order-updated',id);notify(lineIndex===null?'Producto agregado al pedido.':'Producto actualizado.');
        }catch(error){if(token===api().getToken()){orderWrites.delete(id);repaintOrders();void loadOrders(true);}throw error;}
      }
    });
    if(opened)$('#dp-order-dialog').close();
  }
  function renderOrders(){
    const rows=searchRows('list',orders).sort(newestFirst),searching=!!searchState.list.query||searchState.list.status!=='active';
    const visibleTotal=adjustedCount(orders,total,searchState.list.status);
    $('#dp-orders-list').innerHTML=rows.map(orderCard).join('')||'<div class="dp-empty">No encontramos pedidos con esta búsqueda y estado.</div>';
    decorateTimes($('#dp-orders-list'));
    $('#dp-page').textContent=visibleTotal?`${offset+1}–${Math.min(offset+60,visibleTotal)} de ${visibleTotal}`:'Sin pedidos';$('#dp-prev').disabled=offset===0;$('#dp-next').disabled=offset+60>=visibleTotal;
    $('#dp-page').closest('.dp-pagination').hidden=searching;
    $('#dp-list-result').textContent=searching?(searchJobs.has(searchState.list.status)?'Buscando en todos los pedidos…':`${rows.length} pedido${rows.length===1?'':'s'} encontrado${rows.length===1?'':'s'}`):'';
  }
  function renderDashboard(rows,count){
    count=adjustedCount(rows,activeCount,'active');$('#dp-nav-count').textContent=count||'';
    const root=$('#dp-dashboard-orders');
    const pending=pendingCheckouts();let progress=$('#dp-checkout-pending');
    if(!progress){progress=document.createElement('p');progress.id='dp-checkout-pending';progress.className='dp-muted';progress.setAttribute('role','status');root.before(progress);}
    progress.hidden=!pending.length;progress.textContent=pending.length?'Confirmando cobros en segundo plano…':'';
    if(!$('#dp-dashboard-order-list'))root.innerHTML=`<div class="section-head"><h3>Pedidos de la página <span class="dp-count"></span></h3><div class="dp-dashboard-controls">${paperControl()}<a href="#onlineorders">Ver todos →</a></div></div>${receptionFilters('dashboard')}<p id="dp-dashboard-result" class="dp-muted" role="status"></p><div id="dp-dashboard-order-list"></div>`;
    const board=window.DonPierosReceptionBoard;
    const source=searchRows('dashboard',rows).filter(order=>!board||board.matches(order.source==='staff_walk_in'?'individual':'online',order)),searching=!!searchState.dashboard.query||searchState.dashboard.status!=='active';
    source.sort(board?board.compare:newestFirst);
    const visible=source.filter(order=>order.source!=='staff_walk_in');
    const allActive=overlayOrders(searchCache.get('active')?.revision===dashboardRevision?searchCache.get('active').rows:rows).filter(order=>!deletions()?.hidden('web-order',order.id)&&['nueva','atendiendo','lista'].includes(order.status));
    const staffCount=allActive.filter(order=>order.source==='staff_walk_in').length;
    root.querySelector('.dp-count').textContent=Math.max(0,count-staffCount);
    const individualRoot=$('#staffIndividualSalesGrid'),staff=source.filter(order=>order.source==='staff_walk_in'&&(!api().matchesIndividualCustomer||api().matchesIndividualCustomer(order.customerName,order.phone)));
    if(individualRoot){individualRoot.hidden=!staff.length;individualRoot.innerHTML=staff.map(orderCard).join('');decorateTimes(individualRoot);}
    api().setStaffIndividualCount?.(staffCount,staff.length);
    $('#dp-dashboard-result').textContent=searching?`${visible.length} pedido${visible.length===1?'':'s'} encontrado${visible.length===1?'':'s'}${searchJobs.has(searchState.dashboard.status)?' · Buscando en los demás pedidos…':''}`:'';
    $('#dp-dashboard-order-list').innerHTML=visible.map(orderCard).join('')||'<p class="dp-muted">No hay pedidos que coincidan con esta búsqueda y estado.</p>';
    decorateTimes($('#dp-dashboard-order-list'));
  }

  function openOrder(id){
    if(!canOrders())return false;
    if(checkoutPending(id))return false;
    const order=findOrder(id);if(!order)return false;
    clearTimeout(paymentCopyTimer);paymentCopyTimer=0;
    const units=order.items.reduce((sum,item)=>sum+(Number(item.quantity)||0),0);
    $('#dp-order-detail').innerHTML=`
      <header class="dp-order-heading dp-state-${esc(order.status)}"><div><span class="eyebrow">Don Pieros Pizza · Comanda</span><h2 id="dp-order-title">${order.source==='staff_walk_in'?'Venta individual':'Pedido'} ${esc(order.sequence||String(order.id).split('-').at(-1))}</h2><p><time>${esc(date(order.createdAt))}</time></p></div><span class="dp-status-actions"><span class="dp-status dp-detail-status">${labels[order.status]||esc(order.status)}</span>${productAddButton(order)}</span></header>
      <div class="dp-order-layout">
        <section class="dp-order-products"><div class="dp-products-heading"><h3>Productos para preparar</h3><span>${units} ${units===1?'unidad':'unidades'}</span></div>
          <div class="dp-detail-lines">${order.items.map(item=>`<article><span class="dp-item-quantity">${Number(item.quantity)||0} ×</span><div><strong>${esc(item.name)}</strong>${item.selections.length?`<ul>${window.DonPierosOrderLabels.compact(item.selections).map(selection=>`<li>${esc(kitchenSelection(selection))}</li>`).join('')}</ul>`:''}</div></article>`).join('')}</div>
          ${order.notes?`<div class="dp-notes"><strong>Indicaciones para cocina</strong><p>${esc(order.notes)}</p></div>`:''}
        </section>
        <aside class="dp-order-summary"><section class="dp-order-customer"><small>DATOS DEL CLIENTE</small><h3>${esc(order.customerName)}</h3>${order.phone?`<a href="tel:${esc(order.phone.replace(/[^+\d]/g,''))}">${esc(order.phone)}</a>`:''}<div class="dp-fulfillment-label">${fulfillmentLabel(order.fulfillment)}</div>${order.fulfillment==='delivery'?`<p><strong>Barrio:</strong> ${esc(order.neighborhood)}<br><strong>Dirección:</strong> ${esc(order.address)}</p>`:''}</section>
          <div class="dp-totals"><p>Productos <b>${money(order.subtotal)}</b></p>${order.packagingFee?`<p>Cajas para llevar <b>${money(order.packagingFee)}</b></p>`:''}${order.fulfillment==='delivery'?`<p>Domicilio <b>${order.deliveryFeePending?'Por confirmar':money(order.deliveryFee)}</b></p>`:''}<p class="dp-total"><span>${order.deliveryFeePending?'Total de productos y cajas':'Total del pedido'}</span><b>${money(order.total)} <small>COP</small></b></p><p class="dp-payment-method"><span>Forma de pago</span><strong>${esc(order.paymentMethod)}</strong></p>${order.paymentValue?`<button class="dp-payment-copy" type="button" data-dp-copy-payment aria-label="Copiar dato de ${esc(order.paymentMethod)}" title="Copiar dato de pago"><span>${esc(order.paymentValue)}</span><svg viewBox="0 0 24 24" aria-hidden="true" class="dp-action-icon"><rect x="8" y="3" width="8" height="4" rx="1"/><path d="M8 5H5v16h14V5h-3"/></svg></button>`:''}</div>
          <p class="dp-muted">Turno ${Number(order.queuePosition)||1}${order.handledByName?' · Atendido por '+esc(order.handledByName):''}</p>
        </aside>
      </div>
      <div class="dp-order-actions">${['boss','admin'].includes(api().getUser()?.role)?'<button class="primary dp-charge-order" id="dp-charge-order" type="button">Cobrar pedido</button>':''}<button class="ghost" id="dp-print-order" type="button">▤ Imprimir comanda</button>${order.phone?`<a class="ghost dp-whatsapp-order" href="https://wa.me/${esc(order.phone.replace(/\D/g,'').replace(/^(\d{10})$/,'57$1'))}?text=${encodeURIComponent('🍕 Hola '+order.customerName+', somos Don Pieros Pizza. Tu pedido '+order.id+' está recibido.')}" target="_blank" rel="noopener">WhatsApp ↗</a>`:''}<button class="ghost dp-remove-order" id="dp-delete-order" type="button">Eliminar pedido</button></div><p id="dp-order-error" role="alert"></p>`;
    const heading=$('#dp-order-detail .dp-order-heading'),summary=$('#dp-order-detail .dp-order-summary');
    summary.prepend(heading.querySelector('.dp-status-actions'));
    $('#dp-order-detail .dp-order-products').prepend(heading);
    summary.append($('#dp-order-detail .dp-order-actions'));
    for(const [id,label,icon] of [['dp-charge-order','COBRAR PEDIDO','receipt'],['dp-print-order','IMPRIMIR COMANDA','print'],['dp-delete-order','ELIMINAR PEDIDO','trash']]){
      const button=$('#'+id);if(button)button.innerHTML=actionIcon(icon)+'<span>'+label+'</span>';
    }
    $('#dp-order-detail .eyebrow').textContent=sourceLabel(order);
    $('#dp-delete-order').disabled=!!orderWrites.get(id)?.pending;
    const whatsapp=$('#dp-order-detail .dp-whatsapp-order');
    if(whatsapp){whatsapp.textContent='WHATSAPP';whatsapp.insertAdjacentHTML('afterbegin','<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M20.5 3.5A11.8 11.8 0 0 0 1.9 17.7L.2 24l6.5-1.7A11.8 11.8 0 0 0 24 11.9c0-3.2-1.2-6.1-3.5-8.4ZM12 21.7a9.8 9.8 0 0 1-5-1.4l-.4-.2-3.9 1 1-3.8-.2-.4A9.8 9.8 0 1 1 12 21.7Zm5.4-7.3c-.3-.1-1.7-.8-2-.9-.2-.1-.4-.1-.6.2-.2.3-.7.9-.9 1.1-.2.2-.3.2-.6.1a8 8 0 0 1-3.9-3.4c-.3-.4.3-.4.8-1.4.1-.2.1-.4 0-.6l-.9-2.1c-.2-.6-.5-.5-.7-.5H8c-.2 0-.5.1-.7.3-.3.3-1 1-1 2.4s1 2.7 1.2 2.9c.1.2 2 3 4.8 4.2 1.8.8 2.5.9 3.4.8.6-.1 1.7-.7 1.9-1.4.3-.7.3-1.3.2-1.4-.1-.1-.3-.2-.6-.3Z"/></svg>');}
    const copyPayment=$('#dp-order-detail [data-dp-copy-payment]');
    if(copyPayment)copyPayment.onclick=async()=>{
      if(!canOrders()||window.DonPierosSessionGuard&&!window.DonPierosSessionGuard.ensureActive())return;
      copyPayment.disabled=true;
      try{
        const value=String(order.paymentValue).replace(/^\s*🔑\s*/u,'').trim();
        await api().copyText(value);
        if(!copyPayment.isConnected||!$('#dp-order-dialog').open)return;
        clearTimeout(paymentCopyTimer);
        copyPayment.style.minWidth=copyPayment.getBoundingClientRect().width+'px';
        copyPayment.querySelector('span').textContent='Copiado';
        copyPayment.dataset.copied='';copyPayment.title='Copiado';copyPayment.setAttribute('aria-label','Dato copiado. Volver a copiar');
        paymentCopyTimer=setTimeout(()=>{
          paymentCopyTimer=0;
          if(!copyPayment.isConnected)return;
          copyPayment.querySelector('span').textContent=order.paymentValue;
          delete copyPayment.dataset.copied;copyPayment.style.minWidth='';
          copyPayment.title='Copiar dato de pago';copyPayment.setAttribute('aria-label','Copiar dato de '+order.paymentMethod);
        },1000);
      }catch(_){notify('No se pudo copiar. Selecciona el dato para copiarlo manualmente.',true);}
      finally{copyPayment.disabled=false;}
    };
    const timing=orderDetails().readTime(order.notes),noteParagraph=$('#dp-order-detail .dp-notes p');
    if(noteParagraph){noteParagraph.textContent=timing.notes;noteParagraph.parentElement.hidden=!timing.notes;$('#dp-order-detail .dp-detail-lines').before(noteParagraph.parentElement);}
    if(['nueva','atendiendo','lista'].includes(order.status)){
      $('#dp-order-detail .dp-order-products').insertAdjacentHTML('beforeend',`<details class="order-time-disclosure"><summary>Colocar tiempo y observaciones</summary><form class="order-time-form" id="dp-order-time-form"><label>Tiempo estimado<input name="estimated_time" type="text" maxlength="80" placeholder="Ej.: 25 minutos" value="${esc(timeEdits.get(id)??timing.time)}"></label><label class="order-observations-field">Observaciones<textarea name="order_observations" maxlength="1000" rows="2" placeholder="Indicaciones para este pedido…">${esc(timing.notes)}</textarea></label><button class="ghost" type="submit">Guardar tiempo y observaciones</button></form></details>`);
      $('#dp-order-time-form input').oninput=event=>timeEdits.set(id,event.target.value);
      $('#dp-order-time-form').onsubmit=event=>{event.preventDefault();const time=event.currentTarget.estimated_time.value.trim(),observations=event.currentTarget.order_observations.value.trim();timeEdits.delete(id);void mutateOrder(order,{...order,notes:orderDetails().withTime(orderDetails().withTime(observations,timing.time,timing.startedAt),time)},'dp_order_time',{estimatedTime:time,observations});};
    }
    $('#dp-order-detail .dp-detail-lines').querySelectorAll('article').forEach((row,index)=>{
      const line=order.items[index];
      if(productAddButton(order)){row.querySelector('div').insertAdjacentHTML('beforeend',`<button class="ghost dp-edit-product" type="button" data-dp-edit-product="${index}">Editar producto</button>`);row.querySelector('[data-dp-edit-product]').onclick=()=>addOrderProduct(id,index);}
      if(line.notes){const name=row.querySelector('strong'),note=document.createElement('p');note.className='dp-line-notes';note.textContent=String(line.notes).trim().toLocaleUpperCase('es-CO');name?.insertAdjacentElement('afterend',note);}
      row.querySelector('div').insertAdjacentHTML('beforeend',`<p class="dp-line-price">${money(line.unitPrice)} c/u · Productos: ${money(Number(line.unitPrice)*Number(line.quantity))}${line.packagingUnitFee?`<br>ANEXO: CAJA ${esc(line.packagingSize)}: ${money(line.packagingUnitFee)} c/u · ${money(Number(line.packagingUnitFee)*Number(line.quantity))} en cajas`:''}</p>`);
    });
    if(['boss','admin'].includes(api().getUser()?.role)&&['nueva','atendiendo','lista'].includes(order.status)){
      $('#dp-order-detail .dp-detail-lines').insertAdjacentHTML('afterend',`<button class="ghost" type="button" id="dp-edit-prices">Editar precios y cajas</button><form id="dp-order-price-form" class="dp-price-editor" hidden><p>Precio del producto por unidad. La caja se suma por cada unidad.</p>${order.items.map((line,index)=>`<fieldset data-price-line="${index}"><legend>${Number(line.quantity)} × ${esc(line.name)}</legend><label>Precio por unidad<input name="price_${index}" type="number" required min="0" max="100000000" step="1" value="${Number(line.unitPrice)}"></label><label>Caja<select name="box_${index}"><option value="">Sin caja</option>${window.DonPierosPackaging.choices({name:line.catalogName||line.name}).length?Object.entries(window.DonPierosPackaging.sizes).filter(([id])=>window.DonPierosPackaging.choices({name:line.catalogName||line.name}).includes(id)).map(([id,label])=>`<option value="${esc(label)}" ${Number(line.packagingUnitFee)>0&&line.packagingSize===label?'selected':''}>${esc(label)} · ${money(window.DonPierosPackaging.fee(id))}</option>`).join(''):''}</select></label></fieldset>`).join('')}<p role="alert" id="dp-price-error"></p><button class="primary" type="submit">Guardar precios y cajas</button> <button class="ghost" id="dp-cancel-prices" type="button">Cancelar edición</button></form>`);
      const priceForm=$('#dp-order-price-form');
      $('#dp-edit-prices').onclick=()=>{priceForm.hidden=false;$('#dp-edit-prices').hidden=true;};
      $('#dp-cancel-prices').onclick=()=>{priceForm.hidden=true;$('#dp-edit-prices').hidden=false;};
      priceForm.onsubmit=event=>{event.preventDefault();void saveOrderPrices(order,priceForm);};
    }
    if($('#dp-charge-order'))$('#dp-charge-order').onclick=()=>void checkoutOrder(id);
    const addButton=$('#dp-order-detail [data-dp-add-product]');if(addButton)addButton.onclick=()=>addOrderProduct(id);
    $('#dp-delete-order').onclick=()=>void deleteOrder(id);
    $('#dp-print-order').onclick=()=>printOrder(order,paperWidth);
    const dialog=$('#dp-order-dialog');
    dialog.dataset.orderId=id;
    $('#dp-order-detail h2').id='dp-order-title';
    dialog.querySelector('.dp-dialog-card').scrollTop=0;
    if(!dialog.open)dialog.showModal();
    window.DonPierosReception?.mark?.('order:'+id,'viewed');
    signal('order-opened',id);
    return true;
  }
  window.addEventListener('donpieros-reception-filter',()=>{
    const board=window.DonPierosReceptionBoard?.getState();if(!board)return;
    searchState.dashboard.query=board.query;searchState.dashboard.status=({pending:'nueva',preparing:'atendiendo',ready:'lista'})[board.stage]||'active';
    const search=document.querySelector('[data-dp-search="dashboard"]'),select=document.querySelector('[data-dp-filter="dashboard"]');if(search)search.value=board.query;if(select)select.value=searchState.dashboard.status;
    if($('#dp-dashboard-order-list'))renderDashboard(dashboardOrders,activeCount);
    if(canOrders())void ensureSearchRows('dashboard');
  });

  async function checkoutOrder(id){
    if(checkoutPending(id))return;
    const button=$('#dp-charge-order');if(button)button.disabled=true;
    try{
      // Reception already holds the complete order. The checkout endpoint
      // validates it again atomically when charging, without delaying this UI.
      const order=findOrder(id);
      if(!order||['cobrada','eliminada','cancelada'].includes(order.status))throw new Error('Este pedido ya fue cobrado o retirado. Actualiza la recepción.');
      let fee=Number(order.deliveryFee||0);
      if(order.deliveryFeePending)fee=0;
      $('#dp-order-dialog').close();api().openWebOrderCheckout(order,fee);
    }catch(error){notify(String(error.message||error),true);}finally{if(button?.isConnected)button.disabled=false;}
  }
  async function saveOrderPrices(order,form){
    if(orderWrites.get(order.id)?.pending)return;
    const token=api().getToken(),lines=order.items.map((line,index)=>({productId:line.productId,unitPrice:Number(form.elements.namedItem('price_'+index).value),packagingSize:form.elements.namedItem('box_'+index).value}));
    const buttons=[...$('#dp-order-dialog').querySelectorAll('button,input,select')];buttons.forEach(button=>button.disabled=true);
    orderWrites.set(order.id,{before:order,after:order,pending:true});
    try{
      const result=await request('dp_edit_order',{id:order.id,version:order.version,lines});
      if(token!==api().getToken())return;
      if(!result.order)throw Error('No pudimos confirmar los cambios. Actualiza la comanda.');
      orderEpoch++;orderWrites.set(order.id,{before:order,after:result.order,pending:false});
      searchEpoch++;searchCache.clear();repaintOrders();openOrder(order.id);signal('order-updated',order.id);notify('Precios y cajas guardados.');void loadOrders(true);
    }catch(error){
      if(token!==api().getToken())return;
      orderWrites.delete(order.id);buttons.forEach(button=>button.disabled=false);
      $('#dp-price-error').textContent=friendly(error);void loadOrders(true);
    }finally{if(token===api().getToken())buttons.forEach(button=>{if(button.isConnected)button.disabled=false;});}
  }
  window.addEventListener('don-pieros-web-order-paid',event=>{
    const id=event.detail?.id;if(!id)return;
    const before=findOrder(id);orderWrites.set(id,{before,after:null,pending:false});repaintOrders();void loadOrders(true);
  });
  window.addEventListener('don-pieros-web-checkout-pending',event=>{
    window.DonPierosReception?.dismiss('order:'+event.detail.id);
    const dialog=$('#dp-order-dialog');if(dialog?.dataset.orderId===event.detail.id)dialog.close();repaintOrders();
  });
  window.addEventListener('don-pieros-web-checkout-rejected',()=>{repaintOrders();void loadOrders(true);});
  window.addEventListener('donpieros-staff-order-saved',event=>{signal('order-created',event.detail.id);void loadOrders(true);});
  window.addEventListener('storage',event=>{if(event.key==='donpieros_checkout_intents_v1')repaintOrders();});

  function kitchenSelection(value){
    return String(value??'').replace(/\s*\(\s*\+\s*\$[\d.,\s]+\)\s*$/,'')
      .replace(/^elige\s+(?:el\s+)?tama[ñn]o\s*:/i,'Tamaño:')
      .replace(/^sabor de la segunda mitad\s*:/i,'Segunda mitad:').trim();
  }
  function printOrder(order,width){
    width=width===58?58:80;
    const popup=window.open('','don-pieros-comanda','width=420,height=720');
    if(!popup){notify('Permite las ventanas emergentes para imprimir la comanda.',true);return;}
    const units=order.items.reduce((sum,item)=>sum+(Number(item.quantity)||0),0);
    const d=popup.document;d.open();d.write(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Comanda ${esc(order.id)}</title><style>
      @page{size:${width}mm auto;margin:0}*{box-sizing:border-box;color:#000!important;font-weight:900!important}
      html{background:#fff}body{font:${width===58?'12':'14'}px/1.4 Arial,Helvetica,sans-serif;color:#000;background:#fff;margin:0;padding:0;width:${width}mm}
      .kitchen-ticket{border:1px solid #000;padding:2mm}.brand-logo{display:block;width:28mm;height:22mm;object-fit:contain;margin:0 auto 2mm}
      h1{font-size:${width===58?'15':'17'}px;line-height:1.15;text-align:center;margin:0 0 4px}h2{font-size:18px;margin:5px 0}p{margin:3px 0;overflow-wrap:anywhere}
      .center{text-align:center}.rule{border-top:1px dashed #000;margin:4px 0}.order-number{font-size:20px;font-weight:900;text-align:center;margin:5px 0}
      .fulfillment{border:2px solid #000;padding:4px 3px;text-align:center;font-weight:900;margin:5px 0}.customer{font-weight:800;font-size:15px}
      .kitchen-item{border-bottom:1px dashed #000;padding:4px 0;break-inside:avoid;page-break-inside:avoid}.kitchen-item:last-of-type{border-bottom:0}.kitchen-item h3{font-size:${width===58?'17':'20'}px;line-height:1.25;margin:0 0 3px;overflow-wrap:anywhere}
      .options{padding-left:17px;margin:0}.options li{font-size:${width===58?'14':'16'}px;font-weight:700;margin:2px 0;overflow-wrap:anywhere}
      ${window.DonPierosThermal.sizeStyle}
      .notes{border:2px solid #000;padding:8px;margin:13px 0;break-inside:avoid;page-break-inside:avoid}.notes strong{display:block;font-size:14px}.notes p{white-space:pre-wrap;font-weight:700}
      .total{display:flex;justify-content:space-between;align-items:baseline;gap:4px;font-size:12px;font-weight:900}.total-amount{font-size:21px;white-space:nowrap}.total-amount small{font-size:10px}.payment{border-top:1px solid #000;padding-top:4px;font-weight:700}
      </style></head><body><main class="kitchen-ticket"><img class="brand-logo" src="${esc(new URL('images/don-pieros-logo.png',location.href).href)}" alt="Don Pieros Pizza"><h1>DON PIEROS PIZZA</h1><p class="center"><strong>${order.source==='staff_walk_in'?'COMANDA · VENTA INDIVIDUAL':'COMANDA DE COCINA'}</strong></p>
      <div class="order-number">${order.source==='staff_walk_in'?'VENTA INDIVIDUAL':'PEDIDO'} ${esc(order.sequence||String(order.id).split('-').at(-1))}</div><p class="center">${esc(order.id)}</p><p class="center">${esc(date(order.createdAt))}</p>
      <div class="fulfillment">${fulfillmentLabel(order.fulfillment)}</div><p>${esc(sourceLabel(order))}</p><p class="customer">${esc(order.customerName)}</p>${order.phone?`<p>Teléfono: ${esc(order.phone)}</p>`:''}
      <div class="rule"></div><p><strong>PREPARAR · ${units} ${units===1?'UNIDAD':'UNIDADES'}</strong></p>
      ${order.items.map(item=>`<section class="kitchen-item">
        <h3>${Number(item.quantity)||0} × ${esc(item.name)}</h3>
        <p>${money(item.unitPrice)} c/u${Number(item.packagingUnitFee)>0?`<br>Caja: ${money(item.packagingUnitFee)} c/u`:''}</p>
        ${item.selections?.length?`<ul class="options">${window.DonPierosOrderLabels.compact(item.selections).map(selection=>{const option=window.DonPierosThermal.sizeOption(kitchenSelection(selection));return `<li class="${option.isSize?'size-option':''}">${option.html}</li>`;}).join('')}</ul>`:''}
        ${item.notes?`<p class="line-notes">${esc(item.notes)}</p>`:''}
      </section>`).join('')}
      ${order.notes?`<section class="notes"><strong>INDICACIONES PARA COCINA</strong><p>${esc(order.notes)}</p></section>`:''}
      <div class="rule"></div><p>Productos: <strong>${money(order.subtotal)}</strong></p>
      ${order.packagingFee?`<p>Cajas: <strong>${money(order.packagingFee)}</strong></p>`:''}
      ${order.fulfillment==='delivery'||order.deliveryFeePending||Number(order.deliveryFee)>0?`<p>Domicilio: <strong>${order.deliveryFeePending?'Por confirmar':money(order.deliveryFee)}</strong></p>`:''}
      <p class="total">${order.deliveryFeePending?'TOTAL DE PRODUCTOS Y CAJAS':'TOTAL'}:<span class="total-amount">${money(order.total)} <small>COP</small></span></p><p class="payment">Pago: ${esc(order.paymentMethod)}</p>
      </main></body></html>`);d.close();orderDetails().prepareComanda(d,'.kitchen-item',order.items,order.notes,order);
    // Measure the complete receipt before printing; paper height grows with all
    // products and notes instead of clipping to a fixed page or a tiny viewport.
    return window.DonPierosThermal.print(popup,width).then(()=>window.DonPierosReception?.mark?.('order:'+order.id,'printed')).catch(error=>{
      notify('No se pudo preparar la impresión. '+String(error.message||error),true);
    });
  }

  function selectCatalogKind(kind){
    catalogKind=kind;
    $$('#dp-catalog-tabs [data-catalog]').forEach(button=>{
      const active=button.dataset.catalog===kind;
      button.classList.toggle('active',active);
      button.setAttribute('aria-pressed',String(active));
    });
    renderCatalog();
  }
  async function loadCatalog(){
    if(!canMenu())return;
    if(catalogLoading)return catalogLoading;
    if(!catalog){
      const fast=window.DonPierosPerformance;
      const saved=fast?.read('admin-catalog:'+api().getUser()?.id,7*86400000,'local');
      catalog=saved&&['products','toppings','payments','neighborhoods'].every(key=>Array.isArray(saved[key]))?saved:fast?.previewCatalog?.();
      if(catalog)renderCatalog();
    }
    const readEpoch=catalogEpoch;
    $('#dp-menu-status').textContent='Cargando menú…';
    catalogLoading=(async()=>{
      try{const next=await request('dp_admin_catalog');if(readEpoch!==catalogEpoch&&catalog){$('#dp-menu-status').textContent='Menú actualizado con tus cambios recientes.';return;}catalog=next;
        for(const [key,write] of catalogWrites){
          const [kind,id]=key.split(':');
          const incoming=catalog[kind].find(item=>item.id===id);
          if(!write.pending&&(!write.after&&!incoming||write.after&&incoming&&Number(incoming.version)>=Number(write.after.version))){catalogWrites.delete(key);continue;}
          catalog[kind]=catalog[kind].filter(item=>item.id!==id);
          if(write.after)catalog[kind].push(write.after);
        }
        catalog.products=catalog.products.map(item=>pendingAvailability.get(item.id)||item);window.DonPierosPerformance?.write('admin-catalog:'+api().getUser()?.id,catalog,'local');renderCatalog();window.dispatchEvent(new CustomEvent('donpieros-payment-methods-change',{detail:catalog.payments}));$('#dp-menu-status').textContent='Menú actualizado. Los cambios llegan a la carta al actualizar o en menos de un minuto.';}
      catch(error){$('#dp-menu-status').textContent=friendly(error);}finally{catalogLoading=null;}
    })();return catalogLoading;
  }
  function applyCatalogItem(kind,item){catalogEpoch++;catalog[kind]=[...(catalog[kind]||[]).filter(row=>row.id!==item.id),item].sort((a,b)=>a.sort_order-b.sort_order||String(a.name).localeCompare(String(b.name)));}
  function removeCatalogPhoto(path,message){void api().db.storage.from('product-images').remove([path]).then(({error})=>{if(error)notify(message,true);}).catch(()=>notify(message,true));}
  function neighborhoodSector(item) {
    if(item.delivery_sector)return Number(item.delivery_sector);
    if(Array.isArray(catalog.deliverySectors))return 0;
    // Registros cargados mediante Agregar barrio: cada sector ocupa su rango de orden.
    const order=Number(item.sort_order),sector=Math.floor(order/100);
    return Number.isInteger(order)&&order%100<([22,30,28,31,6,4,3][sector-1]||0)?sector:0;
  }
  function neighborhoodBadge(item) {
    const sector=neighborhoodSector(item);
    return `<span class="dp-neighborhood-badge">${sector?'Sector '+sector:'Sin sector'}</span>`;
  }
  function renderDeliverySectors(rows,sectors) {
    return `<div class="dp-sector-grid">${sectors.map(sector=>`
      <section class="dp-sector">
        <h3>Sector ${esc(sector.id)} <span>${money(sector.fee)}</span></h3>
        <ul>${rows.filter(item=>item.delivery_sector===sector.id).map(item=>`<li class="dp-sector-neighborhood"><span>${esc(item.name)}</span><strong class="dp-neighborhood-price">${money(item.delivery_fee)}</strong>${neighborhoodBadge(item)}</li>`).join('')}</ul>
        <form data-dp-sector-rate="${esc(sector.id)}">
          <label>Tarifa del sector (COP)<input name="fee" type="number" inputmode="numeric" min="0" max="100000000" step="1" value="${esc(sector.fee)}" required></label>
          <button type="submit" class="ghost">Guardar tarifa</button>
        </form>
      </section>`).join('')}</div>`;
  }
  async function saveDeliveryRate(form) {
    const sector=catalog?.deliverySectors?.find(item=>item.id===Number(form.dataset.dpSectorRate));
    const button=form.querySelector('button');
    if(!sector||button.disabled)return;
    button.disabled=true;
    $('#dp-menu-status').textContent='Guardando tarifa…';
    try{
      const result=await request('dp_save_delivery_sector',{sectorId:sector.id,version:sector.version,fee:form.elements.fee.valueAsNumber});
      catalogEpoch++;
      catalog.deliverySectors=catalog.deliverySectors.map(item=>item.id===sector.id?result.sector:item);
      catalog.neighborhoods=catalog.neighborhoods.map(item=>item.delivery_sector===sector.id?
        {...item,delivery_fee:result.sector.fee,version:result.sector.version}:item);
      window.DonPierosPerformance?.write('admin-catalog:'+api().getUser()?.id,catalog,'local');
      renderCatalog();
      $('#dp-menu-status').textContent='Tarifa guardada para el sector '+sector.id+'.';
      signal('catalog-changed');
    }catch(error){
      $('#dp-menu-status').textContent=friendly(error);
      notify(friendly(error),true);
      void loadCatalog();
    }finally{button.disabled=false;}
  }
  const optionRole=source=>{const key=normalize(source).trim();return /^tamano pizza\b/.test(key)?'size':/^sabor(?:es)? pizza\b/.test(key)?'flavor':'extra';};
  function renderCatalog(){
    $('#webmenu').dataset.catalogKind=catalogKind;
    $('#dp-neighborhood-filter').hidden=catalogKind!=='neighborhoods';
    if(!catalog){$('#dp-catalog-list').innerHTML='<div class="dp-empty">Actualiza el menú para ver y editar tus productos.</div>';return;}
    let rows=(catalog[catalogKind]||[]).filter(item=>!deletions()?.hidden('catalog-'+catalogKind,item.id));
    if(catalogKind==='products'&&window.DonPierosMenuOrder)rows=window.DonPierosMenuOrder.products(rows);
    const select=$('#dp-menu-category'),selected=select.value,categories=window.DonPierosMenuOrder?.categories(catalog.products||[])||[...new Set((catalog.products||[]).map(p=>p.category))];
    select.innerHTML='<option value="">Todas las categorías</option>'+categories.map(c=>`<option value="${esc(c)}" ${c===selected?'selected':''}>${esc(c)}</option>`).join('');$('#dp-category-filter').hidden=catalogKind!=='products';
    if(catalogKind==='products'&&select.value)rows=rows.filter(item=>item.category===select.value);
    const sector=$('#dp-neighborhood-sector').value;
    const terms=normalize($('#dp-neighborhood-query').value).split(' ').filter(Boolean);
    if(catalogKind==='neighborhoods'){
      rows=rows.filter(item=>(sector===''||neighborhoodSector(item)===Number(sector))&&
        terms.every(term=>normalize(item.name).includes(term)));
      $('#dp-neighborhood-count').textContent=`${rows.length} ${rows.length===1?'barrio':'barrios'}`;
      if(!rows.length&&(terms.length||sector!=='')){
        $('#dp-catalog-list').innerHTML='<div class="dp-empty">No hay barrios que coincidan con la búsqueda.</div>';
        return;
      }
    }
    const card=item=>{
      const neighborhood=catalogKind==='neighborhoods';
      const role=catalogKind==='toppings'?optionRole(item.kind):'';
      const combined=DonPierosCombinedPricing.isCombined(item.kind)&&!/pizzeta/i.test(item.name);
      const combinedGroup={source:item.kind},specialGroup={id:'flavors',source:'Sabor pizza combinada',options:[{id:'special',combinedSpecial:true}]};
      const price=combined?money(DonPierosCombinedPricing.price(combinedGroup,item,[],{}))+' <small>solo sencillos</small><br>'+money(DonPierosCombinedPricing.price(combinedGroup,item,[specialGroup],{flavors:['special']}))+' <small>con especial</small>':role==='flavor'?'Sin costo':role==='size'?money(item.price)+' <small>por pizza</small>':role==='extra'?(Number(item.price)?'+'+money(item.price):'Sin costo'):catalogKind==='products'?money(item.price):neighborhood?money(item.delivery_fee):esc(item.account_value||'Sin dato de cuenta');
      return `<article class="dp-menu-card ${item.available?'':'dp-menu-unavailable'}${neighborhood?' dp-neighborhood-card':''}">
        ${catalogKind==='products'?`<img src="${esc(window.DonPierosImages.resolve(item))}" alt="${esc(item.name)}" loading="lazy">`:''}
        <div>${neighborhood?neighborhoodBadge(item):`<small>${esc(item.category||item.kind||'')}</small>`}
          <h3>${esc(item.name)}</h3><p${neighborhood?' class="dp-neighborhood-price"':''}>${price}</p>
          <span class="dp-status">${item.available?'Disponible':'Agotado / desactivado'}</span>
        </div><footer>
          ${catalogKind==='products'?`<button class="dp-availability ${item.available?'is-available':''}" data-dp-availability="${esc(item.id)}" type="button">${item.available?'● Disponible':'○ Agotado'}</button>`:''}
          <button class="ghost" data-dp-edit="${esc(item.id)}">Editar</button><button class="ghost" data-dp-delete="${esc(item.id)}">Eliminar</button>
        </footer></article>`;
    };
    if(catalogKind==='toppings'){
      $('#dp-catalog-list').innerHTML=(catalog.pricingMode==='size-total-v1'?'':'<p class="dp-pricing-notice" role="status">Para activar el precio completo por tamaño, publica Apps Script 3.22.0 conservando la URL actual. Mientras tanto, los pedidos mantienen el cálculo compatible con el servidor anterior.</p>')+[
        ['size','Tamaños','Precio completo de la pizza. No se suma al valor «Desde».'],
        ['flavor','Sabores','Incluidos en la pizza, sin costo adicional.'],
        ['extra','Adicionales','Opciones con cobro extra, separadas de los sabores.']
      ].map(([role,title,copy])=>{
        const entries=rows.filter(item=>optionRole(item.kind)===role);
        const kinds=[...new Set(entries.map(item=>item.kind))];
        return `<section class="dp-option-section dp-option-section--${role}" data-option-role="${role}"><header><h3>${title} <span>${entries.length}</span></h3><p>${copy}</p></header>${kinds.map(kind=>`<section class="dp-option-group"><h4>${esc(kind)}</h4><div class="dp-menu-grid">${entries.filter(item=>item.kind===kind).map(card).join('')}</div></section>`).join('')||`<p class="dp-option-empty">${role==='extra'?'No hay adicionales configurados.':'No hay opciones configuradas.'}</p>`}</section>`;
      }).join('');
    }else if(catalogKind==='neighborhoods'&&Array.isArray(catalog.deliverySectors)){
      const custom=rows.filter(item=>!item.delivery_sector);
      const sectors=catalog.deliverySectors.filter(item=>(sector===''||item.id===Number(sector))&&
        (!terms.length||rows.some(row=>row.delivery_sector===item.id)));
      $('#dp-catalog-list').innerHTML=renderDeliverySectors(rows,sectors)+(custom.length?
        `<section class="dp-category-section"><h3>Barrios adicionales</h3><div class="dp-menu-grid">${custom.map(card).join('')}</div></section>`:'');
      return;
    }
    if(catalogKind!=='toppings')$('#dp-catalog-list').innerHTML=rows.length?(catalogKind==='products'?categories.filter(c=>rows.some(p=>p.category===c)).map(c=>`<section class="dp-category-section"><h3>${esc(c)} <small>${rows.filter(p=>p.category===c).length}</small></h3><div class="dp-menu-grid">${rows.filter(p=>p.category===c).map(card).join('')}</div></section>`).join(''):`<div class="dp-menu-grid">${rows.map(card).join('')}</div>`):'<div class="dp-empty">Sin registros. Agrega el primero para comenzar.</div>';
    $$('[data-dp-edit]').forEach(button=>{const id=button.dataset.dpEdit;if(!pendingAvailability.has(id)&&!catalogWrites.get(catalogKind+':'+id)?.pending)return;const card=button.closest('.dp-menu-card');card.setAttribute('aria-busy','true');card.querySelectorAll('button').forEach(control=>{control.disabled=true;});});
  }
  async function toggleAvailability(button){
    const item=catalog.products.find(p=>p.id===button.dataset.dpAvailability);if(!item)return;button.disabled=true;
    if(pendingAvailability.has(item.id))return;
    catalogWrites.delete('products:'+item.id);
    const optimistic={...item,available:!item.available};pendingAvailability.set(item.id,optimistic);applyCatalogItem('products',optimistic);renderCatalog();
    const card=$(`[data-dp-availability="${CSS.escape(item.id)}"]`)?.closest('.dp-menu-card');card?.setAttribute('aria-busy','true');card?.querySelectorAll('button').forEach(control=>{control.disabled=true;});
    $('#dp-menu-status').textContent='Guardando disponibilidad…';
    try{const result=await request('dp_save_catalog',{kind:'products',item:optimistic});pendingAvailability.delete(item.id);applyCatalogItem('products',result.item);renderCatalog();$('#dp-menu-status').textContent='Disponibilidad guardada.';signal('catalog-changed');notify(result.item.available?'Producto disponible.':'Producto agotado: el cliente no podrá pedirlo.');}
    catch(error){pendingAvailability.delete(item.id);applyCatalogItem('products',item);renderCatalog();notify(error.message,true);void loadCatalog();}
  }
  const field=(name,label,value='',type='text',extra='')=>`<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
  const productCategory=form=>form.category.value==='__other__'?form.new_category.value.trim():form.category.value;
  function categoryField(selected=''){
    const categories=window.DonPierosMenuOrder?.categories(catalog.products||[])||[...new Set((catalog.products||[]).map(product=>product.category).filter(Boolean))];
    if(selected&&!categories.includes(selected))categories.push(selected);
    return `<label>Categoría<select name="category" required><option value="">Elige una categoría</option>${categories.map(name=>`<option value="${esc(name)}" ${name===selected?'selected':''}>${esc(name)}</option>`).join('')}<option value="__other__">Otra categoría…</option></select></label><label id="dp-new-category" hidden>Nombre de la nueva categoría<input name="new_category" type="text" maxlength="80" disabled placeholder="Ej.: Postres"></label>`;
  }
  function openItem(item){
    if(item&&catalogWrites.get(catalogKind+':'+item.id)?.pending)return;
    if(!catalog)return notify('Primero conecta y carga el menú.',true);editItem=item||{id:crypto.randomUUID(),version:0};removeImage=false;
    $('#dp-item-title').textContent=(item?'Editar ':'Agregar ')+({products:'producto',toppings:'tamaño, sabor o adicional',payments:'medio de pago',neighborhoods:'barrio'})[catalogKind];
    let fields=field('name','Nombre',item?.name||'','text','required maxlength="120"');
    if(catalogKind==='products')fields+=categoryField(item?.category)+field('price','Precio de venta',item?.price||0,'number','required min="0" step="1"')+`<label>Descripción<textarea name="description" maxlength="1000">${esc(item?.description||'')}</textarea></label>`+field('badge','Etiqueta (opcional)',item?.badge||'')+`<div class="dp-image-editor"><img id="dp-image-preview" src="${esc(window.DonPierosImages.resolve(item||{}))}" alt="Vista previa"><div class="dp-image-heading"><strong>Fotografía del producto</strong><span id="dp-image-file" role="status">${item?.image_url?'Imagen guardada':'Imagen de referencia'}</span></div><input id="dp-product-image" name="image" type="file" accept="image/png,image/jpeg,image/webp" hidden><div class="dp-image-actions"><button class="dp-upload-image" type="button" id="dp-select-image" aria-controls="dp-product-image" aria-describedby="dp-image-hint"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4m-4 4 4-4 4 4M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/></svg>Subir imagen</button><button class="ghost" type="button" id="dp-remove-image">Quitar imagen</button></div><small id="dp-image-hint">JPG, PNG o WebP · hasta 5 MB. La foto propia reemplaza la de referencia.</small></div><label class="dp-check"><input type="checkbox" name="featured" ${item?.featured?'checked':''}> Destacado</label><details><summary>Opciones del producto: tamaños, sabores y adicionales</summary><p>Crea los tamaños, sabores o adicionales en su grupo y agrega aquí los que este producto podrá elegir. Los tamaños definen el precio de la pizza y los sabores están incluidos.</p><div id="dp-modifier-list"></div><button class="ghost" type="button" id="dp-add-modifier">＋ Grupo de opciones</button></details>`;
    if(catalogKind==='toppings')fields+=field('kind','Grupo de opciones',item?.kind||'Extra','text','required maxlength="60" list="dp-option-groups"')+'<div id="dp-option-price-field"></div>';
    if(catalogKind==='payments')fields+=field('account_value','Cuenta, llave o número (opcional)',item?.account_value||'')+`<label>Instrucciones<textarea name="instructions" maxlength="500">${esc(item?.instructions||'')}</textarea></label>`;
    if(catalogKind==='neighborhoods')fields+=field('delivery_fee','Valor del domicilio',item?.delivery_fee||0,'number','required min="0" step="1"');
    fields+=field('sort_order','Orden en la carta',item?.sort_order||0,'number','step="1"')+`<label class="dp-check"><input type="checkbox" name="available" ${item?.available!==false?'checked':''}> Disponible / visible</label>`;
    fields+='<datalist id="dp-option-groups">'+[...new Set((catalog.toppings||[]).map(item=>item.kind))].map(kind=>'<option value="'+esc(kind)+'"></option>').join('')+'</datalist>';
    $('#dp-item-fields').innerHTML=fields;$('#dp-item-error').textContent='';$('#dp-item-save').disabled=false;
    if(catalogKind==='products'){
      const form=$('#dp-item-form');
      form.category.onchange=()=>{const other=form.category.value==='__other__';$('#dp-new-category').hidden=!other;form.new_category.disabled=!other;form.new_category.required=other;if(other)form.new_category.focus();};
      (item?.modifiers||[]).forEach(addModifier);$('#dp-add-modifier').onclick=()=>addModifier();
      $('#dp-select-image').onclick=()=>$('#dp-product-image').click();
      $('#dp-remove-image').onclick=()=>{removeImage=true;$('#dp-item-form').image.value='';if(previewUrl){URL.revokeObjectURL(previewUrl);previewUrl='';}$('#dp-image-file').textContent='Imagen de referencia';$('#dp-image-preview').src=window.DonPierosImages.example({name:$('#dp-item-form').elements.namedItem('name').value,category:$('#dp-item-form').category.value});};
      $('#dp-item-form').image.onchange=e=>{const file=e.target.files?.[0];if(!file)return;if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=URL.createObjectURL(file);$('#dp-image-preview').src=previewUrl;$('#dp-image-file').textContent=file.name;removeImage=false;};
    }
    if(catalogKind==='toppings'){
      const form=$('#dp-item-form');let previousRole='';
      const refreshPrice=()=>{
        const role=optionRole(form.kind.value),input=form.elements.namedItem('price');
        const value=role==='flavor'?0:input?.value??item?.price??0;
        if(role===previousRole)return;previousRole=role;
        $('#dp-option-price-field').innerHTML=field('price',role==='size'?'Precio completo de la pizza en este tamaño':role==='flavor'?'Sabor incluido · Sin costo':'Precio del adicional (se suma al pedido)',value,'number','required min="0" step="1"'+(role==='flavor'?' readonly':''));
        if(DonPierosCombinedPricing.isCombined(form.kind.value)&&/^(mini|mediana|maxi|super maxi)\s*(?:·|$)/i.test(item?.name||'')){
          const sizeGroup={source:form.kind.value},simple=DonPierosCombinedPricing.price(sizeGroup,item,[],{});
          const specialGroup={id:'special',source:'Sabor pizza combinada',options:[{id:'special',combinedSpecial:true}]};
          const special=DonPierosCombinedPricing.price(sizeGroup,item,[specialGroup],{special:['special']});
          $('#dp-option-price-field').innerHTML=field('price','Precio con sabores sencillos',simple,'number','readonly')+`<p>Con al menos un sabor especial: ${money(special)}. La tarifa se aplica según los sabores elegidos.</p>`;
        }
      };
      form.kind.addEventListener('input',refreshPrice);refreshPrice();
    }
    $('#dp-item-dialog').showModal();
  }
  function addModifier(group={}){
    if($('#dp-modifier-list').children.length>=12)return;
    const wrapper=document.createElement('div');wrapper.className='dp-modifier';wrapper.dataset.groupId=group.id||crypto.randomUUID();
    wrapper.innerHTML=field('group_name','Nombre del selector',group.name||'Elige tus adicionales','text','required')+field('group_source','Grupo de opciones',group.source||'Extra','text','required list="dp-option-groups"')+field('group_min','Mínimo',group.min||0,'number','min="0" max="30"')+field('group_max','Máximo',group.max||1,'number','min="1" max="30"')+`<label class="dp-check"><input name="group_required" type="checkbox" ${group.required?'checked':''}> Obligatorio</label><label class="dp-check"><input name="group_price" type="checkbox" ${group.usePrice!==false?'checked':''}> Sumar precio del adicional</label><button class="ghost" type="button">Quitar grupo</button>`;
    wrapper.querySelector('button').onclick=()=>wrapper.remove();$('#dp-modifier-list').append(wrapper);
    const updateRole=()=>{
      const role=optionRole(wrapper.querySelector('[name=group_source]').value),input=wrapper.querySelector('[name=group_price]');
      input.disabled=role!=='extra';
      if(role!=='extra')input.checked=role==='size';
      input.parentElement.lastChild.textContent=role==='size'?' Usar precio completo del tamaño':role==='flavor'?' Sabores incluidos, sin costo':' Sumar precio del adicional';
    };
    wrapper.querySelector('[name=group_source]').addEventListener('input',updateRole);updateRole();
  }

  async function uploadImage(file){
    if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>5*1024*1024)throw new Error('Elige JPG, PNG o WebP de hasta 5 MB.');
    const image=new Image(),url=URL.createObjectURL(file);let blob=file;
    try{image.src=url;await image.decode();const ratio=Math.min(1,1400/Math.max(image.width,image.height));const canvas=document.createElement('canvas');canvas.width=Math.round(image.width*ratio);canvas.height=Math.round(image.height*ratio);canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);const compressed=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',.86));if(compressed)blob=compressed;}finally{URL.revokeObjectURL(url);}
    const extension=blob.type==='image/webp'?'webp':blob.type==='image/png'?'png':'jpg',path='products/'+crypto.randomUUID()+'.'+extension;
    const bucket=api().db.storage.from('product-images'),{error}=await bucket.upload(path,blob,{contentType:blob.type,upsert:false,cacheControl:'31536000'});if(error)throw error;
    return {path,url:bucket.getPublicUrl(path).data.publicUrl};
  }
  async function saveItem(event){
    event.preventDefault();const form=event.target,button=$('#dp-item-save'),kind=catalogKind,previous={...editItem},token=api().getToken();
    button.disabled=true;$('#dp-item-error').textContent='';let uploaded=null,optimistic=false;
    const key=kind+':'+previous.id;
    try{
      const item={...previous,name:form.elements.namedItem('name').value.trim(),available:form.available.checked,sort_order:Number(form.sort_order.value)};
      if(kind==='products'){
        const name=productCategory(form),existingCategory=catalog.products.find(product=>normalize(product.category).trim()===normalize(name).trim())?.category;
        if(!name)throw Error('Escribe el nombre de la categoría.');
        Object.assign(item,{category:existingCategory||name,price:Number(form.price.value),description:form.description.value,badge:form.badge.value,featured:form.featured.checked});
        item.modifiers=$$('.dp-modifier').map(group=>({id:group.dataset.groupId,name:group.querySelector('[name=group_name]').value,source:group.querySelector('[name=group_source]').value,min:Number(group.querySelector('[name=group_min]').value),max:Number(group.querySelector('[name=group_max]').value),required:group.querySelector('[name=group_required]').checked,usePrice:group.querySelector('[name=group_price]').checked}));
        if(removeImage){item.image_url='';item.image_path='';}
      }
      if(kind==='toppings'){item.kind=form.kind.value.trim();item.price=optionRole(item.kind)==='flavor'?0:Number(form.price.value);}
      if(kind==='payments'){item.account_value=form.account_value.value;item.instructions=form.instructions.value;}
      if(kind==='neighborhoods')item.delivery_fee=Number(form.delivery_fee.value);
      const image=kind==='products'?form.image.files?.[0]:null;
      if(image){button.textContent='Subiendo imagen…';uploaded=await uploadImage(image);item.image_url=uploaded.url;item.image_path=uploaded.path;}
      if(token!==api().getToken())return;
      catalogWrites.set(key,{after:item,pending:true});applyCatalogItem(kind,item);renderCatalog();optimistic=true;
      $('#dp-item-dialog').close();button.disabled=false;button.textContent='Guardar';
      const result=await request('dp_save_catalog',{kind,item});
      if(token!==api().getToken())return;
      catalogWrites.set(key,{after:result.item,pending:false});applyCatalogItem(kind,result.item);renderCatalog();
      if(previous.image_path&&previous.image_path!==item.image_path)removeCatalogPhoto(previous.image_path,'Producto guardado. La foto anterior quedó pendiente de retirar.');
      signal('catalog-changed');notify('Guardado.');
    }catch(error){
      if(token!==api().getToken())return;
      if(optimistic){catalogWrites.delete(key);catalogEpoch++;catalog[kind]=catalog[kind].filter(row=>row.id!==previous.id);if(previous.version)applyCatalogItem(kind,previous);renderCatalog();notify('No pudimos confirmar el guardado. '+friendly(error),true);void loadCatalog();}
      else $('#dp-item-error').textContent=friendly(error);
      // Preserve uploaded files on uncertain saves; deleting them could break a committed product.
      if(uploaded)notify('La foto se conservó. Actualiza el menú para comprobar el guardado.',true);
    }finally{if(!optimistic){button.disabled=false;button.textContent='Guardar';}}
  }
  async function deleteItem(id){
    const kind=catalogKind,item=catalog[kind].find(row=>row.id===id),key=kind+':'+id;
    if(!item||!canMenu()||catalogWrites.get(key)?.pending||pendingAvailability.has(id))return;
    const token=api().getToken();
    if(!await window.DonPierosDialogs.confirm({key:'delete-catalog:'+key,title:'¿Eliminar “'+item.name+'”?',message:'Se retirará del menú. Las comandas anteriores conservarán su detalle.',accept:'Eliminar registro',danger:true}))return;
    if(token!==api().getToken()||!canMenu()||deletions()?.hidden('catalog-'+kind,id)||catalogWrites.get(key)?.pending||pendingAvailability.has(id))return;
    try{deletions().enqueue('catalog-'+kind,id,{kind,id,version:item.version,image_path:item.image_path});catalogEpoch++;renderCatalog();notify('Registro retirado. Se está sincronizando.');}
    catch(error){notify('No pudimos guardar la solicitud de eliminación. '+friendly(error),true);}
  }
  function signal(event,orderId,extra={}){
    if(event==='catalog-changed')window.dispatchEvent(new CustomEvent('donpieros-catalog-change',{detail:{payments:catalog?.payments?.filter(item=>!deletions()?.hidden('catalog-payments',item.id))}}));
    const payload={at:Date.now(),...(orderId?{orderId}:{}),...extra};
    if(channel)void channel.send({type:'broadcast',event,payload}).catch(()=>{});
    // Send outside the Apps Script save, without holding up the editor. HTTP
    // also wakes peers when this browser's socket has not joined yet.
    if(orderId||event==='order-opened-check'||event==='order-opened-sync'){
      const config=window.DON_PIEROS_CONFIG;
      void fetch(config.supabaseUrl+'/realtime/v1/api/broadcast',{method:'POST',keepalive:true,
        headers:{apikey:config.supabaseAnonKey,'Content-Type':'application/json'},
        body:JSON.stringify({messages:[{topic:'don-pieros-orders-live',event,payload}]})}).catch(()=>{});
    }
  }
  function confirmReception(orderId){
    const payload={orderId,at:Date.now()};
    try{localStorage.setItem('don_pieros_order_received_v1',JSON.stringify(payload));}catch(_){}
    if(channel)void channel.send({type:'broadcast',event:'order-received',payload}).catch(()=>{});
  }
  function receiveOpenedOrder(message){
    if(!canOrders())return;
    const payload=message?.payload;
    if(!payload||!Number.isFinite(payload.at))return;
    // This signal only clears a floating notice. Orders, totals, table
    // assignments and open dialogs continue to come from authenticated reads.
    window.DonPierosReception?.openedOrder?.(payload.orderId);
  }
  function checkOpenedOrders(){
    if(!canOrders())return;
    const ids=window.DonPierosReception?.pendingOrderIds?.()||[],signature=ids.join('|');
    if(signature===openedCheck)return;openedCheck=signature;
    for(let offset=0;offset<ids.length;offset+=100)signal('order-opened-check',null,{ids:ids.slice(offset,offset+100)});
  }
  function receiveOpenedCheck(message){
    const payload=message?.payload;
    if(!canOrders()||!payload||!Number.isFinite(payload.at)||!Array.isArray(payload.ids)||payload.ids.length>100)return;
    const ids=window.DonPierosReception?.openedOrderIds?.(payload.ids)||[];
    if(ids.length)signal('order-opened-sync',null,{ids});
  }
  function receiveOpenedSync(message){
    const payload=message?.payload;
    if(!canOrders()||!payload||!Number.isFinite(payload.at)||!Array.isArray(payload.ids)||payload.ids.length>100)return;
    for(const id of payload.ids)window.DonPierosReception?.openedOrder?.(id);
  }
  async function receiveOrderSignal(message){
    if(!canOrders())return;
    const id=message?.payload?.orderId||message?.orderId;
    if(typeof id!=='string'||!/^DP-[a-zA-Z0-9-]{1,80}$/.test(id))return;
    if(deletions()?.hidden('web-order',id)){deletions().tick();return;}
    const now=Date.now();
    if(now-(receivedOrderSignals.get(id)||0)<2500)return;
    receivedOrderSignals.set(id,now);
    if(receivedOrderSignals.size>100)receivedOrderSignals.delete(receivedOrderSignals.keys().next().value);
    const token=api().getToken(),readEpoch=orderEpoch;
    try{
      // Retrieve only this receipt through the authenticated endpoint. Public
      // broadcasts are wake-up hints and never provide trusted order details.
      const result=await request('dp_get_order',{id},15000);
      if(token!==api().getToken())return;
      if(orderWrites.get(id)?.pending||deletions()?.hidden('web-order',id))return;
      const unchanged=readEpoch===orderEpoch;
      orderEpoch++;
      const order=result.order,previous=findOrder(id);
      if(order&&(!orderWrites.has(id)||unchanged&&!orderWrites.get(id).pending)){
        if(previous&&Number(previous.version)>Number(order.version))return;
        const active=row=>row&&['nueva','atendiendo','lista'].includes(row.status);
        activeCount=Math.max(0,activeCount+Number(!!active(order))-Number(!!active(previous)));
        if(offset===0)orders=[order,...orders.filter(row=>row.id!==id)].sort((a,b)=>b.sequence-a.sequence).slice(0,60);
        dashboardOrders=[...(active(order)?[order]:[]),...dashboardOrders.filter(row=>row.id!==id)].sort((a,b)=>b.sequence-a.sequence);
        if(order.status==='nueva'&&!seenOrderIds.has(id)&&api().getUser()?.role!=='waiter'){
          api().announceWebOrders([order]);
          window.DonPierosReception?.show({key:'order:'+id,kind:order.source==='staff_walk_in'?'individual':'order',title:order.customerName,createdAt:order.createdAt,
            detail:`${id} · ${fulfillmentLabel(order.fulfillment)}\n${order.items.map(item=>`${item.quantity} × ${item.name}`).join(', ')}\n${money(order.total)}`,action:()=>openOrder(id)});
        }
        seenOrderIds.add(id);
      }else if(!order&&!orderWrites.get(id)?.pending){
        orders=orders.filter(row=>row.id!==id);dashboardOrders=dashboardOrders.filter(row=>row.id!==id);
        if(previous&&['nueva','atendiendo','lista'].includes(previous.status))activeCount=Math.max(0,activeCount-1);
      }
      if(!order||['cobrada','cancelada','despachada','eliminada'].includes(order.status))window.DonPierosReception?.dismiss('order:'+id);
      revision='';dashboardRevision='';searchEpoch++;searchCache.clear();repaintOrders();
      if(order&&findOrder(id))confirmReception(id);
    }catch(_){/* Older deployments retain the paginated reception fallback. */}
    void loadOrders(true,true);
  }
  async function tick(){
    const token=api()?.getToken();if(!token||!api()?.getUser()||document.hidden)return;
    if(connectedToken!==token){if(connectedToken)window.DonPierosReception?.reset();connectedToken=token;revision='';dashboardRevision='';ordersView='';firstLoad=true;newestOrderSequence=0;orderEpoch++;activeCount=0;orderWrites.clear();catalogWrites.clear();pendingAvailability.clear();seenOrderIds.clear();receivedOrderSignals.clear();searchEpoch++;searchCache.clear();searchJobs.clear();
      if(channel)void api().db.removeChannel(channel);
      individualRevision='';individualKnownSignature='';
      channel=api().db.channel('don-pieros-orders-live').on('broadcast',{event:'individual-changed'},()=>{individualRevision='';void loadOrders(false,true);}).on('broadcast',{event:'order-created'},receiveOrderSignal).on('broadcast',{event:'order-opened'},receiveOpenedOrder).on('broadcast',{event:'order-opened-check'},receiveOpenedCheck).on('broadcast',{event:'order-opened-sync'},receiveOpenedSync).on('broadcast',{event:'order-updated'},message=>{if(message?.payload?.orderId)void receiveOrderSignal(message);else void loadOrders(true,true);}).on('broadcast',{event:'catalog-changed'},()=>{if(canMenu())void loadCatalog();window.dispatchEvent(new Event('donpieros-catalog-change'));}).subscribe(status=>{if(status==='SUBSCRIBED'&&canOrders()){openedCheck='';void loadOrders(true);checkOpenedOrders();}});
      if(canMenu())void loadCatalog();
    }
    if(canOrders())void loadOrders();
  }
  deletions()?.register('web-order',async(payload,update)=>{
    try{await request('dp_delete_order',payload);}
    catch(error){
      const current=await request('dp_get_order',{id:payload.id},15000);
      if(current.order===null)return;
      if(current.order&&Number(current.order.version)!==Number(payload.version))update({version:current.order.version});
      throw error;
    }
  });
  for(const kind of ['products','toppings','payments','neighborhoods'])deletions()?.register('catalog-'+kind,async(payload,update)=>{
    try{await request('dp_delete_catalog',payload);}
    catch(error){
      const current=await request('dp_admin_catalog');
      const item=current[kind]?.find(row=>row.id===payload.id);
      if(!Array.isArray(current[kind]))throw error;
      if(item){if(Number(item.version)!==Number(payload.version))update({version:item.version});throw error;}
    }
    if(payload.image_path)removeCatalogPhoto(payload.image_path,'Registro retirado. La foto quedó pendiente de limpiar.');
  });
  window.addEventListener('donpieros-deletions-change',event=>{
    const record=event.detail;
    if(record.kind==='web-order'){
      window.DonPierosReception?.dismiss('order:'+record.id);repaintOrders();
      if(record.state==='done'){revision='';dashboardRevision='';searchEpoch++;searchCache.clear();signal('order-updated');void loadOrders(true);}
    }else if(record.kind.startsWith('catalog-')){
      catalogEpoch++;renderCatalog();if(record.state==='done')signal('catalog-changed');
    }
  });
  window.addEventListener('donpieros-individual-saved',()=>{individualRevision='';signal('individual-changed');if(busy)ordersReloadRequested=true;else void loadOrders();});
  async function openQueuedOrder(entry){
    const id=entry.key.slice('order:'.length);
    if(!findOrder(id)){
      const token=api()?.getToken(),result=await request('dp_get_order',{id});
      if(token!==api()?.getToken())return false;
      if(!result.order||['cobrada','cancelada','despachada','eliminada'].includes(result.order.status)){window.DonPierosReception?.dismiss(entry.key);return;}
      orderWrites.set(id,{before:null,after:result.order,pending:false});
    }
    return openOrder(id);
  }
  mount();window.DonPierosReception?.register?.('order',openQueuedOrder);window.DonPierosReception?.register?.('individual',openQueuedOrder);setInterval(tick,3000);void tick();
  window.addEventListener('donpieros-session-change',()=>void tick());
  window.DonPierosOnlineOrders={isIdleForCache:()=>!canOrders()||
    (connectedToken===api()?.getToken()&&!firstLoad&&!busy&&activeCount===0&&
      !dashboardOrders.some(order=>['nueva','atendiendo','lista'].includes(order.status))&&
      ![...orderWrites.values()].some(write=>write.pending)&&!pendingCheckouts().length)};
  window.addEventListener('storage',event=>{if(event.key!=='don_pieros_order_signal_v1'||!event.newValue)return;try{const notice=JSON.parse(event.newValue);if(Math.abs(Date.now()-notice.at)<15000)receiveOrderSignal(notice);}catch(_){}});
  window.addEventListener('focus',()=>void tick());window.addEventListener('online',()=>void tick());document.addEventListener('visibilitychange',()=>{if(!document.hidden)void tick();});
})();
