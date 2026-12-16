(() => {
  'use strict';

  if (!document.querySelector('#products')) return;

  const CONFIG = window.DON_PIEROS_CONFIG;
  const fast = window.DonPierosPerformance;
  const WHATSAPP_NUMBERS = (CONFIG.whatsappNumbers || ['573138367511','573185536604']).map(number=>String(number).replace(/\D/g,''));
  const contactWhatsAppUrl = (number=WHATSAPP_NUMBERS[0]) => `https://api.whatsapp.com/send?phone=${number}&text=${encodeURIComponent('Hola Don Pieros Pizza, quiero hacer un pedido. 🍕')}`;
  const isSupabaseConfigured = /^https:\/\/.+\.supabase\.co$/i.test(CONFIG.supabaseUrl)
    && !CONFIG.supabaseAnonKey.includes('PEGA_');
  const isOrdersConfigured = /^https:\/\/script\.google\.com\//i.test(CONFIG.appsScriptUrl)
    && !CONFIG.appsScriptUrl.includes('PEGA_');
  let supabaseClient = null;
  try { supabaseClient = isSupabaseConfigured && window.supabase
    ? window.supabase.createClient(CONFIG.supabaseUrl, CONFIG.supabaseAnonKey, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
      })
    : null; } catch (_) { /* Realtime is optional; the menu remains available. */ }

  const option = (id, name, price = 0) => ({ id, name, price });
  const group = (id, name, type, options, settings = {}) => ({ id, name, type, options, ...settings });
  const localToppings = [];
  const localProducts = [];
  let products = [], toppingCatalog = [], paymentMethods = [], neighborhoods = [], categories = ["Todo el menú"];
  const mesaId=window.parent!==window && new URLSearchParams(location.search).get('mesa');
  const cartKey = mesaId?'mesa-cart-'+mesaId:'don-pieros-cart-v2';
  const pendingOrderKey = 'don_pieros_pending_order_v1';
  let pendingOrderInMemory = null;
  const state = {
    category:'Todo el menú', query:'', active:null, selections:{}, quantity:1, editingKey:null,
    cart:[], cartStep:'cart', fulfillment:'', payment:'', selectedNeighborhood:null,
    customer:{name:'',phone:'',address:'',neighborhood:'',notes:''}, orderTotal:0, realtime:null, orderSignal:null,
    sendingTimer:null, checkoutError:'',
    receipt:null, receiptBusy:false, receiptRevision:0, lastWhatsappUrl:'',
    availabilitySignature:''
  };
  const receptionReceipts=new Set(),receptionWaiters=new Map();
  window.addEventListener('don-pieros-before-update',event=>{
    if(['checkout','sending','recovery','success'].includes(state.cartStep)||state.receiptBusy
      || !document.querySelector('#product-overlay')?.hidden)event.preventDefault();
  });
  let favoriteIds;try{favoriteIds=new Set(JSON.parse(localStorage.getItem('don_pieros_favorites_v1')||'[]'));}catch(_){favoriteIds=new Set();}
  state.favoritesOnly=false;
  state.catalogReady = false;
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const moneyFormatter = new Intl.NumberFormat('es-CO', { style:'currency', currency:'COP', maximumFractionDigits:0 });
  const money = value => moneyFormatter.format(Number(value) || 0);
  const escapeHtml = value => String(value ?? '').replace(/[&<>'"]/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[character]));
  async function copyText(value) {
    try{if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(value);return true;}}catch(_){}
    await window.DonPierosDialogs.prompt({title:'Copiar información',message:'Selecciona el texto y usa la opción Copiar de tu dispositivo.',label:'Contenido para copiar',value:String(value),readOnly:true,multiline:true,select:true,accept:'Listo',cancel:'Cerrar'});
    return false;
  }
  const delivery = window.DonPierosDelivery;
  delivery.configure(() => { const wrapper = $('#checkout-location'); if (wrapper) wrapper.innerHTML = delivery.markup(); }, toast);

  function orderWhatsAppUrl(order, orderId, confirmedTotal, queuePosition, ordersAhead) {
    const productLines = order.items.flatMap(item => {
      const lines = [`${item.quantity}x ${item.name} — *${money(item.unitPrice * item.quantity)}*`];
      if(item.notes)lines.push(`   OBSERVACIÓN: ${String(item.notes).trim().toLocaleUpperCase('es-CO')}`);
      window.DonPierosOrderLabels.compact(item.selections || []).forEach(selection => lines.push(`   ➕ ${selection}`));
      if(item.packagingUnitFee)lines.push(`   ANEXO: CAJA ${item.packagingSize}: ${item.quantity} × ${money(item.packagingUnitFee)} = ${money(item.quantity*item.packagingUnitFee)}`);
      lines.push('');
      return lines;
    });
    const deliveryLines = order.fulfillment === 'delivery'
      ? ['🚚 *Entrega:* Domicilio', `📍 *Barrio:* ${order.neighborhood}`, `🏠 *Dirección:* ${order.address}`]
      : [`🏪 *Entrega:* ${order.fulfillment==='dinein'?'Para comer en mesa':'Recoger en local'}`];
    const totalValue = confirmedTotal ?? (Number(order.subtotal) + Number(order.packagingFee||0) + Number(order.deliveryFee));
    const lines = [
      '🧾 *Nuevo pedido · DON PIEROS PIZZA 🍕✅*',
      `🧾 *Pedido:* ${orderId}`,
      `👤 *Cliente:* ${order.customerName}`,
      `📞 *Teléfono:* ${order.phone}`,
      ...deliveryLines,
      `💳 *Pago:* ${order.paymentMethod}`,
      '',
      '🍕 *Detalle del pedido:*',
      ...productLines,
      `🧮 *Subtotal:* ${money(order.subtotal)}`,
      ...(order.packagingFee ? ['Caja(s): '+money(order.packagingFee)] : []),
      order.fulfillment === 'delivery' ? `🛵 *Domicilio:* ${order.deliveryFeePending ? 'Por confirmar' : money(order.deliveryFee)}` : (order.fulfillment==='dinein'?'Para comer en mesa':'Recoger en local'),
      `💰 *${order.deliveryFeePending ? 'Total de productos y cajas' : 'TOTAL'}: ${money(totalValue)}*`,
      ...(order.receipt ? ['📎 Comprobante adjunto a la orden.'] : []),
      ...(order.liveLocation ? ['📍 *Ubicación del cliente:* ' + window.DonPierosServices.locationUrl(orderId, order.liveLocation.viewerToken)] : []),
      ...(order.notes ? ['', `📝 *Indicaciones:* ${order.notes}`] : []),
      '',
      `🎟️ *Turno al confirmar:* ${queuePosition || 1} · ${ordersAhead || 0} pedido(s) delante`,
      '✅ Quedo atento(a) a la confirmación. ¡Gracias!'
    ];
    // Stable per order: retries and reloads keep the same business recipient.
    const recipientIndex=[...String(order.requestId||orderId)].reduce((sum,char)=>sum+char.charCodeAt(0),0)%WHATSAPP_NUMBERS.length;
    const url = new URL('https://api.whatsapp.com/send');
    url.searchParams.set('phone',WHATSAPP_NUMBERS[recipientIndex]);
    url.searchParams.set('text',lines.join('\n'));
    return url.href;
  }

  function notifyOrderCreated(orderId) {
    // Only a receipt identifier travels over the public signal. The administrator
    // retrieves the saved order through its authenticated connection.
    const payload = { orderId };
    try { localStorage.setItem('don_pieros_order_signal_v1', JSON.stringify({ ...payload, at:Date.now() })); } catch (_) {}
    if (!isSupabaseConfigured) return;
    // Keep the notice alive when the next instruction opens WhatsApp. A joined
    // socket offers a parallel fast path; the administrator deduplicates both.
    if (state.orderSignal?.state === 'joined') void state.orderSignal.send({ type:'broadcast', event:'order-created', payload }).catch(() => {});
    void fetch(`${CONFIG.supabaseUrl}/realtime/v1/api/broadcast`, {
      method:'POST', keepalive:true,
      headers:{ apikey:CONFIG.supabaseAnonKey, 'Content-Type':'application/json' },
      body:JSON.stringify({ messages:[{ topic:'don-pieros-orders-live', event:'order-created', payload }] })
    }).catch(() => {});
  }

  function rememberReception(message){
    const id=message?.payload?.orderId||message?.orderId;
    if(typeof id!=='string'||!/^DP-[a-zA-Z0-9-]{1,80}$/.test(id))return;
    receptionReceipts.add(id);
    if(receptionReceipts.size>30)receptionReceipts.delete(receptionReceipts.values().next().value);
    receptionWaiters.get(id)?.();
  }
  function waitForReception(id){
    if(receptionReceipts.has(id))return Promise.resolve();
    try{const saved=JSON.parse(localStorage.getItem('don_pieros_order_received_v1')||'null');if(saved?.orderId===id&&Date.now()-saved.at<15000)return Promise.resolve();}catch(_){}
    if(state.orderSignal?.state!=='joined')return Promise.resolve();
    // A connected administrator can confirm that the comanda is already in its
    // DOM. Offline/slow reception must never invalidate an order saved in Sheets.
    return new Promise(resolve=>{
      const done=()=>{clearTimeout(timer);receptionWaiters.delete(id);resolve();};
      const timer=setTimeout(done,1800);receptionWaiters.set(id,done);
    });
  }
  window.addEventListener('storage',event=>{
    if(event.key!=='don_pieros_order_received_v1'||!event.newValue)return;
    try{const receipt=JSON.parse(event.newValue);if(Math.abs(Date.now()-receipt.at)<15000)rememberReception(receipt);}catch(_){}
  });

  function openOrderWhatsApp(url) {
    // Navigation failures must never put an already saved order back in recovery.
    try { window.location.assign(url); }
    catch (_) { toast('Tu pedido ya está recibido', 'Toca Continuar a WhatsApp para abrir el chat.'); }
  }

  state.cart = ['sessionStorage','localStorage'].map(storage=>readStoredValue(storage,cartKey)).find(Array.isArray) || [];
  const table = new URLSearchParams(location.search).get('table');
  if (table) $('#order-location').textContent = `Mesa ${table}`;

  function writeCheckoutValue(key,value) {
    for (const storage of ['localStorage','sessionStorage']) {
      try {
        window[storage].setItem(key,JSON.stringify(value));
        if (storage === 'localStorage') {
          try { sessionStorage.removeItem(key); } catch (_) {}
        }
        return;
      } catch (_) {}
    }
  }
  function saveCart() { writeCheckoutValue(cartKey,state.cart); updateCounts(); showAvailabilityAlert(); }
  function updateCounts() { const count = state.cart.reduce((sum,item) => sum + item.quantity, 0); $$('.cart-count').forEach(node => { node.textContent = count; }); $('#nav-cart').classList.toggle('has-items', count > 0); }
  function replayFeedback(element, className) {
    element.classList.remove(className);
    void element.offsetWidth;
    element.classList.add(className);
  }
  function toast(title, copy = '', cartFeedback = false) {
    const element = $('#toast');
    clearTimeout(toast.timer); clearTimeout(toast.hideTimer);
    element.classList.remove('is-leaving');
    element.classList.toggle('cart-feedback', cartFeedback);
    $('#toast-title').textContent = window.DonPierosLanguage.message(title);
    $('#toast-copy').textContent = copy ? window.DonPierosLanguage.message(copy) : '';
    element.hidden = false;
    replayFeedback(element, 'toast-enter');
    if (cartFeedback) {
      replayFeedback($('#nav-cart'), 'cart-added');
      replayFeedback($('#header-cart'), 'cart-added');
    }
    toast.timer = setTimeout(() => {
      element.classList.add('is-leaving');
      toast.hideTimer = setTimeout(() => { element.hidden = true; }, 180);
    }, 2900);
  }
  function subtotal() { return state.cart.reduce((sum,item) => sum + item.unitPrice * item.quantity, 0); }
  function boxForItem(item) { const product=productById(item.productId)||item.productSnapshot;return window.DonPierosPackaging.forProduct(product,(product?.modifiers||[]).filter(group=>/tama[ñn]o pizza/i.test(group.source||'')).flatMap(group=>item.selectionLabels?.[group.id]||[])); }
  function packagingFee() { return ['pickup','delivery'].includes(state.fulfillment)?state.cart.reduce((sum,item)=>sum+boxForItem(item).fee*item.quantity,0):0; }
  function selectedBox() { return window.DonPierosPackaging.forProduct(state.active,(state.active?.modifiers||[]).filter(group=>/tama[ñn]o pizza/i.test(group.source||'')).flatMap(group=>(state.selections[group.id]||[]).map(id=>group.options.find(option=>option.id===id)?.name||''))); }
  function deliveryFee() { return state.fulfillment === 'delivery' ? Number(state.selectedNeighborhood?.delivery_fee || 0) : 0; }
  function deliveryFeePending() { return state.fulfillment === 'delivery' && !state.selectedNeighborhood; }
  function neighborhoodKey(value) { return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLocaleLowerCase('es'); }
  function updateDeliverySummary() {
    $('#checkout-total-label').textContent=deliveryFeePending() ? 'Total de productos y cajas' : 'Total';
    $('#checkout-total').textContent=money(total());
    const help=$('#neighborhood-help');
    if(help)help.textContent=state.selectedNeighborhood ? '' : 'Si tu barrio no aparece, elige el más cercano de la lista.';
    $('#confirm-order').textContent=deliveryFeePending()?'Elegir barrio para confirmar':'Confirmar pedido · '+money(total());
  }
  function total() { return subtotal() + packagingFee() + deliveryFee(); }
  function productById(id) { return products.find(product => product.id === id) || state.cart.find(item => item.productId === id)?.productSnapshot; }

  function cartAvailabilityIssues() {
    return state.cart.map(item => {
      const liveProduct = products.find(product => product.id === item.productId);
      const product = liveProduct || item.productSnapshot;
      const reasons = [];
      if (!liveProduct || liveProduct.available === false) reasons.push('Este producto ya no está disponible.');
      else if (liveProduct.modifiers.some(modifier=>{
        const count = item.selections?.[modifier.id]?.length || 0;
        return count > modifier.max || (modifier.required && count < Math.max(1,modifier.min));
      })) reasons.push('Edita este producto para completar sus opciones.');
      const selectedIds = [...new Set(Object.values(item.selections || {}).flat())];
      selectedIds.forEach(id => {
        const topping = toppingCatalog.find(entry => entry.id === id);
        if (!topping || topping.available === false) reasons.push(`${topping?.name || 'Un topping seleccionado'} se agotó.`);
      });
      return reasons.length ? { item, product, reasons } : null;
    }).filter(Boolean);
  }

  function showAvailabilityAlert() {
    const issues = cartAvailabilityIssues();
    const signature = issues.map(issue => `${issue.item.key}:${issue.reasons.join('|')}`).sort().join('::');
    if (!issues.length) {
      state.availabilitySignature = '';
      if (!$('#availability-overlay').hidden) hideOverlay('availability');
      return;
    }
    if (signature === state.availabilitySignature) return;
    state.availabilitySignature = signature;
    $('#availability-items').innerHTML = issues.map(issue => `<article class="availability-item"><img src="${escapeHtml(fast.imageUrl(issue.product?.image) || './images/don-pieros-logo.png')}" alt="${escapeHtml(issue.product?.name || 'Producto')}"><div><strong>${escapeHtml(issue.product?.name || 'Producto del pedido')}</strong>${issue.reasons.map(reason => `<span>${escapeHtml(reason)}</span>`).join('')}</div></article>`).join('');
    showOverlay('availability');
  }

  function buildModifiers(definitions, toppingRows, absoluteSizePrices = true, catalogProducts = [], combinedPricing = true) {
    if (!Array.isArray(definitions)) return [];
    return definitions.map(definition => {
      const source = String(definition.source || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
      const pricingRole = /^tamano pizza\b/.test(source) ? 'size' : /^sabor(?:es)? pizza\b/.test(source) ? 'flavor' : 'extra';
      const options = toppingRows.filter(item => item.available !== false && item.kind === definition.source).map(item => ({...option(item.id, item.name, absoluteSizePrices && pricingRole === 'flavor' ? 0 : absoluteSizePrices && pricingRole === 'size' || definition.usePrice ? Number(item.price || 0) : 0),combinedSpecial:DonPierosCombinedPricing.isSpecial(item.name,toppingRows,catalogProducts)}));
      return group(definition.id, definition.name, definition.max === 1 ? 'single' : 'multiple', options, {
        source:definition.source,pricingRole,absoluteSizePrices,combinedPricing,required:Boolean(definition.required), min:Number(definition.min || 0), max:Number(definition.max || 99)
      });
    });
  }

  function clientProductDetails(product, modifiers) {
    const key = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
    const flavor = key(product.name).replace(/^pizza\s+/, '');
    let automaticFlavor = false;
    const groups = modifiers.map(modifier => {
      if (key(product.category) !== 'pizzas sencillas' || key(modifier.source) !== 'sabor pizza sencilla'
        || modifier.max !== 1 || modifier.min > 1 || modifier.options.some(option => option.price)) return modifier;
      const ownFlavor = modifier.options.find(option => key(option.name) === flavor);
      if (!ownFlavor) return modifier;
      automaticFlavor = true;
      // The existing server still validates this catalog group. Send the same
      // flavor for the whole pizza without asking the customer for a second half.
      return { ...modifier, automaticOptionId: ownFlavor.id };
    });
    let description = String(product.description || '').replace(/\s+/g, ' ').trim();
    const legacy = description.match(/^Primera mitad:\s*(.+?)\.\s*Elige el sabor de la segunda mitad;\s*puede ser el mismo\.?$/i);
    if (automaticFlavor && legacy && key(legacy[1]) === flavor) description = 'Un solo sabor: ' + legacy[1].trim() + '.';
    if (groups.some(group => key(group.source) === 'sabor pizza combinada' && group.min === 2)) {
      description = description.replace(/^Elige 2 sabores de pizza de la carta:\s*mitad y mitad\./i, 'Dos sabores de la carta, mitad y mitad.')
        .replace(/\.\s*Disponible en\s+/i, '. ');
    }
    return { description, modifiers: groups };
  }

  function applyStoreData(data) {
      const absoluteSizePrices = data.pricingMode === 'size-total-v1';
      const combinedPricing = data.combinedPricingMode === 'flavors-v1' || typeof data.combinedChickenFlavorKnown === 'boolean';
      const catalogProducts = data.products || [];
      const toppingRows = data.toppings || [];
      toppingCatalog = toppingRows;
      products = catalogProducts.map(row => ({
        id:row.id,name:row.name,category:row.category,price:Number(row.price),image:window.DonPierosImages.resolve(row),isExampleImage:!window.DonPierosImages.hasOwn(row),
        badge:row.badge,featured:row.featured,available:row.available,sort_order:row.sort_order,
        ...clientProductDetails(row,buildModifiers(row.modifiers,toppingRows,absoluteSizePrices,catalogProducts,combinedPricing))
      }));
      paymentMethods = (data.payments || []).filter(item => item.available !== false);
      neighborhoods = (data.neighborhoods || []).filter(item => item.available !== false);
      let pricesChanged = false;
      state.cart.forEach(item => {
        const live = products.find(product => product.id === item.productId);
        if (!live) return;
        const price = productUnitPrice(live, item.selections);
        if (item.unitPrice !== price) { pricesChanged = true; item.unitPrice = price; }
        item.productSnapshot = live;
      });
      if(pricesChanged)saveCart();
      if (state.customer.neighborhood) setNeighborhood(state.customer.neighborhood);
      products = window.DonPierosMenuOrder?.products(products) || products;
      categories = ['Todo el menú', ...(window.DonPierosMenuOrder?.categories(products) || [...new Set(products.map(product => product.category))])];
      if (!categories.includes(state.category)) state.category = 'Todo el menú';
      if (!paymentMethods.some(method => method.id === state.payment)) state.payment = '';
      renderCategories(); renderProducts();
      if (!$('#cart-overlay').hidden && ['cart','checkout'].includes(state.cartStep)) renderCart();
      showAvailabilityAlert();
  }
  let catalogLoading = null, catalogQueued = false;
  function loadStoreData(showError = false, queue = false, force = true) {
    if (catalogLoading) { if (queue) catalogQueued = true; return catalogLoading; }
    catalogLoading = refreshStoreData(showError,force).finally(() => { catalogLoading = null; if (catalogQueued) { catalogQueued = false; void loadStoreData(false); } });
    return catalogLoading;
  }
  async function refreshStoreData(showError,force) {
    const connection=$('#catalog-connection');
    try {
      const result = fast?.loadCatalog ? await fast.loadCatalog({force}) : await window.DonPierosServices.api('dp_get_catalog');
      applyStoreData(result);state.catalogReady = true;if(connection)connection.hidden=true;
    } catch(error) {
      if(connection){connection.hidden=false;connection.innerHTML='La carta sigue visible. Conéctate para verificar precios y disponibilidad. <button type="button" data-retry-catalog>Reintentar</button>';}
      else if(showError)toast('Carta pendiente de conexión',error.message);
      renderCategories();renderProducts();
    }
  }
  function connectRealtime() {
    try { if(supabaseClient) state.orderSignal = supabaseClient.channel('don-pieros-orders-live').on('broadcast',{event:'catalog-changed'},()=>loadStoreData(false,true)).on('broadcast',{event:'order-received'},rememberReception).subscribe(); } catch(_){ /* Periodic refresh remains available. */ }
    setInterval(()=>{if(!document.hidden) void loadStoreData(false);},60000);
    window.addEventListener('online',()=>loadStoreData(true));
  }

  function renderCategories() {
    const root = $('#categories');
    root.innerHTML = categories.map(name => `<button role="tab" aria-selected="${state.category === name}" data-category="${escapeHtml(name)}">${escapeHtml(name)}</button>`).join('');
  }
  function visibleProducts() {
    const query = state.query.trim().toLowerCase();
    return products.filter(product => (!state.favoritesOnly || favoriteIds.has(product.id)) && (state.category === 'Todo el menú' ? true : product.category === state.category) && (!query || `${product.name} ${product.description} ${product.category}`.toLowerCase().includes(query)));
  }
  function renderProducts(loading = false) {
    const root = $('#products');
    if (loading) { root.innerHTML = '<div class="skeleton"></div>'.repeat(6); return; }
    const list = visibleProducts();
    if (!list.length) {
      root.innerHTML = !products.length ? '<div class="empty"><b>Estamos preparando nuestro menú</b><p>Pronto encontrarás aquí todos nuestros productos. Mientras tanto, puedes escribirnos.</p><a class="dp-whatsapp" href="'+contactWhatsAppUrl()+'">Contactar por WhatsApp →</a><button id="retry-catalog" type="button">Actualizar menú</button></div>' : '<div class="empty"><b>No encontramos ese antojo</b><p>Prueba con otro nombre o explora una categoría.</p><button id="reset-filter">Ver todos los productos</button></div>';return;
    }
    root.innerHTML = list.map(product => `<article class="product-card ${product.available === false ? 'sold-out' : ''}" data-product="${escapeHtml(product.id)}" tabindex="0" aria-label="${escapeHtml(product.name)}${product.available === false ? ', agotado' : ''}">
      <button class="favorite" data-favorite="${escapeHtml(product.id)}" aria-pressed="${favoriteIds.has(product.id)}" aria-label="Guardar ${escapeHtml(product.name)}">${favoriteIds.has(product.id)?'♥':'♡'}</button>
      <div class="product-image"><img src="${escapeHtml(fast.imageUrl(product.image))}" alt="${escapeHtml(product.name)}" loading="lazy">${product.isExampleImage ? '<small class="example-photo-label">Foto de referencia</small>' : ''}${product.badge ? `<span class="product-badge">${escapeHtml(product.badge)}</span>` : ''}${product.available === false ? '<span class="sold-label">Agotado</span>' : ''}</div>
      <div class="product-copy"><h3>${escapeHtml(product.name)}</h3><p>${escapeHtml(product.description)}</p><div class="product-foot"><strong>${productPriceLabel(product)}</strong><button class="add" ${product.available === false ? 'disabled' : ''} data-add="${escapeHtml(product.id)}" aria-label="Personalizar ${escapeHtml(product.name)}">+</button></div></div>
    </article>`).join('');
  }

  function defaultSelections(product) { const values = {}; (product.modifiers || []).forEach(modifier => { values[modifier.id] = modifier.automaticOptionId ? [modifier.automaticOptionId] : []; }); return values; }
  function optionPrice(modifier, option, modifiers, selections) {
    return modifier.combinedPricing
      ? DonPierosCombinedPricing.price(modifier,option,modifiers,selections)
      : option.price;
  }
  function productUnitPrice(product, selections = {}) {
    const modifiers = product.modifiers || [];
    const base = modifiers.some(modifier => modifier.pricingRole === 'size' && modifier.absoluteSizePrices) ? 0 : product.price;
    return modifiers.reduce((sum,modifier) => sum + (selections?.[modifier.id] || []).reduce((value,id) => {
      const option = modifier.options.find(option => option.id === id);
      return value + (option ? optionPrice(modifier,option,modifiers,selections) : 0);
    },0),base);
  }
  function productPriceLabel(product) {
    const sizes = (product.modifiers || []).filter(modifier => modifier.pricingRole === 'size' && modifier.absoluteSizePrices !== false);
    if (sizes.length) {
      if (sizes.some(modifier => !modifier.options.length)) return 'Tamaños no disponibles';
      return 'Desde ' + money(sizes.reduce((sum,modifier) => sum + Math.min(...modifier.options.map(option => optionPrice(modifier,option,product.modifiers,{}))),0));
    }
    return ((product.modifiers || []).some(modifier => modifier.options.some(option => option.price > 0)) ? 'Desde ' : '') + money(product.price);
  }
  function selectedUnitPrice() { return state.active ? productUnitPrice(state.active, state.selections) : 0; }
  function groupIsComplete(modifier) { return !modifier.required || (state.selections[modifier.id] || []).length >= (modifier.min || 1); }
  function firstMissingGroup() { return (state.active?.modifiers || []).find(modifier => !groupIsComplete(modifier)); }
  function optionLabel(item) { return Object.values(item.selectionLabels || {}).flat().join(' · ') || 'Preparación original'; }
  function quantityMarkup(value,key='detail') { return `<div class="quantity ${key !== 'detail' ? 'compact' : ''}" data-quantity="${escapeHtml(key)}"><button data-qty="minus" aria-label="Disminuir">−</button><b>${value}</b><button data-qty="plus" aria-label="Aumentar">+</button></div>`; }

  function openProduct(product,item=null) {
    if (!product || product.available === false) { toast('Producto agotado','Estará disponible nuevamente muy pronto.'); return; }
    state.active = product;
    state.selections = defaultSelections(product);
    if (item) {
      (product.modifiers || []).forEach(modifier => {
        const allowed = new Set(modifier.options.map(entry => entry.id));
        const selected = (item.selections?.[modifier.id] || []).filter(id => allowed.has(id));
        if (selected.length || !modifier.automaticOptionId) state.selections[modifier.id] = selected;
      });
    }
    state.quantity = item?.quantity || 1;
    state.editingKey = item?.key || null;
    renderProductDetail(); showOverlay('product');
  }
  function renderProductDetail() {
    const product = state.active; if (!product) return;
    const modifiers = (product.modifiers || []).filter(modifier => !modifier.automaticOptionId || (state.selections[modifier.id] || []).some(id => id !== modifier.automaticOptionId)).map(modifier => `<fieldset class="modifier" data-modifier="${escapeHtml(modifier.id)}" tabindex="-1"><legend>${escapeHtml(modifier.name)}<small class="requirement-badge ${modifier.required && !groupIsComplete(modifier) ? 'is-pending' : ''}">${modifier.required ? 'Obligatorio' : `Opcional${modifier.max ? ` · Máx. ${modifier.max}` : ''}`}</small></legend>${modifier.options.map(item => {
      const checked = (state.selections[modifier.id] || []).includes(item.id);
      const price=modifier.pricingRole==='size'?money(optionPrice(modifier,item,product.modifiers,state.selections)+(modifier.absoluteSizePrices?0:product.price)):item.price?`+${money(item.price)}`:'Incluido';
      return `<label class="option"><span><input type="${modifier.type === 'single' ? 'radio' : 'checkbox'}" name="${escapeHtml(modifier.id)}" value="${escapeHtml(item.id)}" data-group="${escapeHtml(modifier.id)}" ${checked ? 'checked' : ''}>${escapeHtml(item.name)}</span><em>${price}</em></label>`;
    }).join('')}</fieldset>`).join('');
    const complete = !firstMissingGroup();
    $('#product-detail').innerHTML = `<div class="detail-content"><div class="detail-photo"><img src="${escapeHtml(fast.imageUrl(product.image))}" alt="${escapeHtml(product.name)}">${product.isExampleImage ? '<small class="example-photo-label">Foto de referencia</small>' : ''}</div><div class="detail-head"><div><h2 id="product-title">${escapeHtml(product.name)}</h2><p>${escapeHtml(product.description)}</p></div><strong>${productPriceLabel(product)}</strong></div><div class="modifier-list">${modifiers}<p class="dp-pack-note" id="detail-packaging"></p><div class="qty-block"><div><strong>Cantidad</strong><small>¿Cuántos quieres?</small></div>${quantityMarkup(state.quantity)}</div></div></div><div class="sticky-action"><button id="add-product" class="${complete ? '' : 'is-disabled'}" aria-disabled="${!complete}">${state.editingKey ? 'Actualizar pedido' : 'Agregar al pedido'} · <span id="detail-total">${money(selectedUnitPrice() * state.quantity)}</span></button></div>`;
    refreshDetailTotal();
  }
  function refreshDetailTotal() {
    const box=selectedBox(),fee=['pickup','delivery'].includes(state.fulfillment)?box.fee:0;
    $('#detail-total').textContent = money((selectedUnitPrice()+fee) * state.quantity);
    $('#detail-packaging').textContent=fee?'Incluye caja '+window.DonPierosPackaging.sizes[box.size]+': '+money(fee)+' por unidad. Sin cobro de caja al comer en el local.':state.fulfillment==='dinein'?'Sin cobro de empaque al comer en el local.':window.DonPierosPackaging.choices(state.active).length?'La caja se suma al elegir para llevar o domicilio.':'Este producto no lleva cobro de empaque.';
    $('[data-quantity="detail"] b').textContent = state.quantity;
    (state.active?.modifiers || []).forEach(modifier => {
      const field = $(`.modifier[data-modifier="${CSS.escape(modifier.id)}"]`);
      if (modifier.combinedPricing && DonPierosCombinedPricing.isCombined(modifier.source)) modifier.options.forEach(option => {
        const label = field?.querySelector(`input[value="${CSS.escape(option.id)}"]`)?.closest('label')?.querySelector('em');
        if (label) label.textContent = money(optionPrice(modifier,option,state.active.modifiers,state.selections));
      });
      const complete = groupIsComplete(modifier);
      const selected = (state.selections[modifier.id] || []).length > 0;
      const badge = field?.querySelector('.requirement-badge');
      field?.classList.toggle('is-complete', complete && selected);
      badge?.classList.toggle('is-pending', modifier.required && !complete);
      if (badge) badge.textContent = complete && selected ? '✓ Correcto' : modifier.required ? 'Obligatorio' : `Opcional${modifier.max ? ` · Máx. ${modifier.max}` : ''}`;
      if (complete) { field?.classList.remove('modifier-attention'); field?.removeAttribute('aria-invalid'); }
    });
    const complete = !firstMissingGroup(), button = $('#add-product');
    button.classList.toggle('is-disabled', !complete); button.setAttribute('aria-disabled', String(!complete));
  }
  function addActive() {
    if (!state.active) return;
    const missing = firstMissingGroup();
    if (missing) {
      (state.active.modifiers || []).filter(modifier => !groupIsComplete(modifier)).forEach(modifier => {
        const field = $(`.modifier[data-modifier="${CSS.escape(modifier.id)}"]`);
        field.setAttribute('aria-invalid', 'true'); replayFeedback(field, 'modifier-attention');
      });
      const field = $(`.modifier[data-modifier="${CSS.escape(missing.id)}"]`);
      field.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',block:'center'});
      field.focus({preventScroll:true}); toast('Completa tu elección', missing.name); return;
    }
    const selectionLabels = {};
    (state.active.modifiers || []).forEach(modifier => { selectionLabels[modifier.id] = (state.selections[modifier.id] || []).map(id => modifier.options.find(item => item.id === id)?.name).filter(Boolean); });
    if (!state.editingKey && state.cart.length >= 60) return toast('Alcanzaste el límite','Cada pedido admite hasta 60 productos distintos.');
    const live = productById(state.active.id) || state.active;
    const item = { key:state.editingKey || `${state.active.id}-${Date.now()}`, productId:state.active.id, productSnapshot:{...live}, quantity:state.quantity, selections:JSON.parse(JSON.stringify(state.selections)), selectionLabels, unitPrice:productUnitPrice(live,state.selections) };
    state.cart = state.editingKey ? state.cart.map(entry => entry.key === state.editingKey ? item : entry) : [...state.cart,item];
    saveCart(); hideOverlay('product'); toast(state.editingKey ? 'Producto actualizado' : 'Agregado a tu pedido', `${item.quantity} × ${state.active.name}`, true); state.active = null; state.editingKey = null;
  }

  function confettiMarkup(count = 58) {
    const colors = ['#10a5d2','#073b57','#ff6b35','#8b2ad9','#ffd23f','#21c778'];
    return Array.from({ length: count }, (_, index) => {
      const x = (index * 37 + 7) % 100;
      const delay = -((index * 0.13) % 4.8);
      const duration = 3.6 + ((index * 17) % 25) / 10;
      const drift = ((index * 29) % 120) - 60;
      const rotation = (index * 67) % 360;
      const color = colors[index % colors.length];
      const shape = index % 3 === 0 ? 'round' : index % 3 === 1 ? 'strip' : 'square';
      return `<i class="confetti-piece ${shape}" style="--x:${x};--delay:${delay}s;--duration:${duration}s;--drift:${drift}px;--rotation:${rotation}deg;--color:${color}"></i>`;
    }).join('');
  }

  function startSendingMessages() {
    clearInterval(state.sendingTimer);
    const messages = ['Enviando tu pedido a Don Pieros Pizza…','Confirmando productos y total…','Avisando al equipo de cocina…','Ya casi está listo…'];
    let index = 0;
    state.sendingTimer = setInterval(() => {
      const message = $('#sending-message');
      if (!message || state.cartStep !== 'sending') return clearInterval(state.sendingTimer);
      index = (index + 1) % messages.length;
      message.classList.remove('message-in');
      requestAnimationFrame(() => { message.textContent = messages[index]; message.classList.add('message-in'); });
    }, 1250);
  }

  function receiptMarkup() {
    return `<div class="receipt-card-heading"><span aria-hidden="true">▤</span><div><strong>Comprobante de pago</strong><p>Opcional · Adjunta la imagen de tu transferencia.</p></div></div>${state.receipt ? `<div class="receipt-selected"><img src="${state.receipt.dataUrl}" alt="Vista previa del comprobante"><div><strong>${escapeHtml(state.receipt.name)}</strong><span>Se enviará junto con tu pedido.</span><button type="button" id="receipt-remove">Quitar imagen</button></div></div>` : ''}<label class="premium-upload"><input name="receiptFile" id="receipt-file" type="file" accept="image/png,image/jpeg,image/webp" ${state.receiptBusy ? 'disabled' : ''}><span class="upload-symbol" aria-hidden="true">↑</span><span><strong>${state.receiptBusy ? 'Preparando imagen…' : state.receipt ? 'Cambiar comprobante' : 'Seleccionar comprobante'}</strong><small>JPG, PNG o WebP · hasta 10 MB</small></span><b aria-hidden="true">+</b></label>`;
  }
  async function selectReceipt(file) {
    if (!file) return;
    const revision = ++state.receiptRevision; state.receiptBusy = true;
    $('#checkout-receipt').innerHTML = receiptMarkup(); $('#confirm-order').disabled = true;
    try { const receipt = await window.DonPierosServices.prepareReceipt(file); if (revision === state.receiptRevision) state.receipt = receipt; }
    catch (error) { toast('Revisa el comprobante', error.message); }
    finally { if (revision === state.receiptRevision) { state.receiptBusy = false; const wrapper = $('#checkout-receipt'); if (wrapper) wrapper.innerHTML = receiptMarkup(); const button = $('#confirm-order'); if (button) button.disabled = false; } }
  }

  function checkoutField(name, title, attributes, help = '') {
    const required = name !== 'notes';
    return `<label class="checkout-field" data-checkout-field="${name}"><span class="checkout-field-head"><span>${title}</span><small class="checkout-field-status" aria-live="polite">${required?'Obligatorio':'Opcional'}</small></span>${name==='notes'
      ? `<textarea name="notes" maxlength="180" placeholder="Ej: sin cebolla, alergias o alguna indicación...">${escapeHtml(state.customer.notes)}</textarea>`
      : `<input name="${name}" value="${escapeHtml(state.customer[name])}" ${attributes} required>`}${help?`<small class="checkout-help" id="${name}-help">${help}</small>`:''}</label>`;
  }
  function updateCheckoutValidation() {
    const form = $('#checkout-form'); if (!form) return;
    $$('[data-checkout-field]', form).forEach(label => {
      const name=label.dataset.checkoutField, field=$(`[name="${name}"]`,label), value=field.value.trim();
      const valid=name==='phone' ? /^[\d\s]+$/.test(value)&&value.replace(/\D/g,'').length===10
        : name==='neighborhood' ? Boolean(state.selectedNeighborhood)
        : name==='notes' ? value.length>0&&value.length<=180 : value.length >= (name==='address'?5:2);
      label.classList.toggle('is-complete',valid);
      $('.checkout-field-status',label).textContent=valid?'✓ Correcto':name==='notes'?'Opcional':'Obligatorio';
      field.setAttribute('aria-invalid',String(Boolean(value)&&!valid));
      field.setCustomValidity(valid||name==='notes'?'':name==='phone'?'Escribe un teléfono de 10 dígitos. Puedes separarlos con espacios.':name==='neighborhood'?'Elige un barrio de la lista.':'Completa este campo.');
    });
    ['fulfillment','payment'].forEach(name => {
      const group=$(`[name="${name}"]`,form)?.closest('fieldset');if(!group)return;
      const valid=Boolean($(`[name="${name}"]:checked`,group));
      group.classList.toggle('is-complete',valid);
      $('.checkout-field-status',group).textContent=valid?'✓ Correcto':'Obligatorio';
    });
  }
  function renderCart() {
    const root = $('#cart-content'), action = $('#cart-action');
    $('#cart-overlay .cart-sheet').classList.toggle('checkout-view', state.cartStep === 'checkout');
    $('#cart-overlay .cart-sheet').classList.toggle('celebration-view', state.cartStep === 'sending' || state.cartStep === 'success');
    if (state.cartStep !== 'sending') clearInterval(state.sendingTimer);
    $('#cart-kicker').textContent = state.cartStep === 'cart' ? 'TU PEDIDO' : state.cartStep === 'checkout' ? 'FINALIZAR' : state.cartStep === 'sending' ? 'ENVIANDO' : state.cartStep === 'recovery' ? 'VERIFICAR' : 'ORDEN RECIBIDA';
    $('#cart-title').textContent = state.cartStep === 'cart' ? 'Tu pedido' : state.cartStep === 'checkout' ? 'Datos del pedido' : state.cartStep === 'sending' ? 'Creando tu orden' : state.cartStep === 'recovery' ? 'Verificar pedido' : 'Pedido confirmado';
    $('#cart-back').textContent = state.cartStep === 'checkout' ? '←' : '×';
    if (state.cartStep === 'sending') {
      root.innerHTML = `<div class="sending-experience" role="status" aria-live="polite"><div class="sending-orbit" aria-hidden="true"><span></span><span></span><span></span><div class="sending-logo"><img src="./images/don-pieros-logo.png" alt="" decoding="async" loading="lazy"></div></div><small>ESTAMOS PREPARANDO TODO</small><h3>Tu orden va en camino</h3><p id="sending-message" class="message-in">Enviando tu pedido a Don Pieros Pizza…</p><div class="sending-progress" aria-hidden="true"><i></i></div><div class="sending-tip"><strong>Un momento delicioso</strong><span>No cierres esta ventana mientras confirmamos tu pedido.</span></div></div>`;
      action.innerHTML = '';
      startSendingMessages();
      return;
    }
    if (state.cartStep === 'success') {
      root.innerHTML = `<div class="confetti-layer" aria-hidden="true">${confettiMarkup()}</div><div class="success success-celebration"><button class="success-close" id="success-close" type="button" aria-label="Cerrar">×</button><div class="success-mark"><svg viewBox="0 0 52 52" aria-hidden="true"><path d="M14 27.5 22.5 36 39 18"></path></svg></div><small>ORDEN REALIZADA</small><h3>¡Pedido realizado<br>con éxito!</h3><p>Gracias, ${escapeHtml(state.customer.name.split(' ')[0] || '')}. En 4 segundos abriremos el chat de WhatsApp con los detalles de tu pedido.</p><div class="order-number"><small>NÚMERO DE PEDIDO</small><strong>${escapeHtml(state.lastOrderId)}</strong></div><div class="queue-confirmation"><strong>Tu turno: ${Number(state.queuePosition) || 1}</strong><p>${Number(state.ordersAhead) || 0} pedido(s) delante al confirmar. Te avisaremos por WhatsApp.</p></div><a class="dp-whatsapp" href="${escapeHtml(state.lastWhatsappUrl)}">Continuar a WhatsApp →</a><button id="finish-order">Volver al menú</button></div>`;
      if (delivery.confirmed && delivery.active) {
        $('.success-celebration p', root).textContent = 'Tu ubicación se está compartiendo con Don Pieros Pizza. Envíanos los detalles por WhatsApp sin cerrar esta página.';
        const link = document.createElement('a'); link.href = state.lastWhatsappUrl; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.className = 'order-whatsapp-link'; link.textContent = 'Enviar pedido por WhatsApp ↗'; $('#finish-order').before(link);
      }
      action.innerHTML = ''; return;
    }
    if (state.cartStep === 'recovery') {
      root.innerHTML='<div class="cart-empty"><i>↻</i><h3>Verifiquemos tu pedido</h3><p>La conexión se interrumpió antes de confirmar la respuesta. Tu pedido conserva su identificador: podemos verificarlo sin duplicarlo.</p><button id="retry-pending" type="button">Verificar y continuar</button><p>Si ya se guardó, recuperaremos su número y su turno.</p></div>';
      action.innerHTML='';return;
    }
    if (state.cartStep === 'checkout') {
      const selectedPayment = paymentMethods.find(method => method.id === state.payment);
      const paymentInfo = selectedPayment ? `<div class="payment-info"><div>${selectedPayment.account_value?`<small>Dato para pagar</small><strong>${escapeHtml(selectedPayment.account_value)}</strong>`:''}<span>${escapeHtml(selectedPayment.instructions || 'Confirma los datos del pago con el negocio por WhatsApp.')}</span></div>${selectedPayment.account_value ? '<button type="button" id="copy-payment" aria-label="Copiar dato de pago">▣</button>' : ''}</div>` : '';
      const deliveryFields = state.fulfillment === 'delivery' ? '<div class="delivery-fields">'
        + checkoutField('address','Dirección','placeholder="Calle, carrera, número y detalles" minlength="5" maxlength="120" autocomplete="street-address"')
        + '<div class="neighborhood-suggestions" id="neighborhood-suggestions" role="group" aria-label="Barrios sugeridos"></div>'
        + checkoutField('neighborhood','Barrio','aria-describedby="neighborhood-help" placeholder="Escribe tu barrio o elige uno" maxlength="120" autocomplete="off"','Si tu barrio no aparece, elige el más cercano de la lista.')
        + `<details id="neighborhood-directory"><summary>Ver todos los barrios</summary><select id="neighborhood-picker" aria-label="Barrios disponibles"><option value="">Selecciona un barrio</option>${[...neighborhoods].sort((a,b)=>a.name.localeCompare(b.name,'es')).map(item=>`<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`).join('')}</select></details>`
        + '</div>' : '';
      root.innerHTML = `<form class="checkout" id="checkout-form"><fieldset class="checkout-choice"><legend>¿Cómo quieres recibir tu pedido? <small class="checkout-field-status" aria-live="polite">Obligatorio</small></legend><div class="choice-grid"><label><input type="radio" name="fulfillment" value="pickup" ${state.fulfillment === 'pickup' ? 'checked' : ''} required><span><b>⌂</b><strong>Recoger en local</strong><small>En Don Pieros Pizza</small></span></label><label><input type="radio" name="fulfillment" value="dinein" ${state.fulfillment === 'dinein' ? 'checked' : ''} required><span><b>♧</b><strong>Comer en el local</strong><small>Sin cobro de caja</small></span></label><label><input type="radio" name="fulfillment" value="delivery" ${state.fulfillment === 'delivery' ? 'checked' : ''} required><span><b>⌖</b><strong>Domicilio</strong><small>En tu dirección</small></span></label></div></fieldset>${deliveryFields}${checkoutField('name','Nombre completo','placeholder="¿A nombre de quién?" minlength="2" maxlength="60" autocomplete="name"')}${checkoutField('phone','Teléfono','type="tel" inputmode="tel" placeholder="313 718 3666" maxlength="25" autocomplete="tel-national" aria-describedby="phone-help"','10 dígitos. Puedes escribirlos juntos o separados por espacios.')}${checkoutField('notes','Indicaciones especiales <span class="checkout-note-count"><span id="note-count">'+state.customer.notes.length+'</span>/180</span>','')}<fieldset class="checkout-choice payment-choice"><legend>Método de pago <small class="checkout-field-status" aria-live="polite">Obligatorio</small></legend><div class="payment-grid">${paymentMethods.map(method => `<label><input type="radio" name="payment" value="${escapeHtml(method.id)}" ${state.payment === method.id ? 'checked' : ''} required><span>${escapeHtml(method.name)}</span></label>`).join('')}</div></fieldset>${paymentInfo}<div class="summary"><div><span>Subtotal</span><span>${money(subtotal())}</span></div>${packagingFee()?`<div class="summary-packaging"><span>Cajas para llevar</span><span>${money(packagingFee())}</span></div>`:''}<div class="total"><strong id="checkout-total-label">${deliveryFeePending()?'Total de productos y cajas':'Total'}</strong><strong id="checkout-total">${money(total())}</strong></div></div></form>`;
      if (state.fulfillment === 'delivery') {
        $('[data-checkout-field=address]',root).append($('#neighborhood-suggestions'));
        const wrapper = document.createElement('div'); wrapper.id = 'checkout-location'; wrapper.innerHTML = delivery.markup(); $('.delivery-fields', root).after(wrapper);
      }
      const receipt = document.createElement('section'); receipt.id = 'checkout-receipt'; receipt.className = 'receipt-checkout-card'; receipt.innerHTML = receiptMarkup(); ($('.payment-info', root) || $('.payment-choice', root)).after(receipt);
      action.innerHTML = `${state.checkoutError ? `<p class="checkout-order-error" role="alert">${escapeHtml(state.checkoutError)}</p>` : ''}<button id="confirm-order" ${state.receiptBusy ? 'disabled' : ''}></button>`; updateDeliverySummary(); updateCheckoutValidation(); return;
    }
    if (!state.cart.length) { root.innerHTML = '<div class="cart-empty"><i>♢</i><h3>Tu pedido está vacío</h3><p>Explora el menú y agrega algo delicioso.</p><button id="explore-menu">Explorar el menú</button></div>'; action.innerHTML = ''; return; }
    const issues = cartAvailabilityIssues();
    root.innerHTML = `<div class="cart-items">${state.cart.map(item => { const product = productById(item.productId) || item.productSnapshot; const issue = issues.find(entry => entry.item.key === item.key); return `<article class="cart-item ${issue ? 'is-unavailable' : ''}"><div class="cart-thumb"><img src="${escapeHtml(fast.imageUrl(product.image))}" alt="${escapeHtml(product.name)}">${issue ? '<span>Agotado</span>' : ''}</div><div class="cart-info"><div class="cart-name"><strong>${escapeHtml(product.name)}</strong><button class="delete" data-delete="${escapeHtml(item.key)}" aria-label="Eliminar ${escapeHtml(product.name)}">×</button></div>${issue ? `<div class="cart-availability">${issue.reasons.map(reason => escapeHtml(reason)).join(' ')}</div>` : `<p>${escapeHtml(optionLabel(item))}</p>`}<button class="edit" data-edit="${escapeHtml(item.key)}">✎ Editar</button><div class="cart-line">${quantityMarkup(item.quantity,item.key)}<strong>${money(item.unitPrice * item.quantity)}</strong></div></div></article>`; }).join('')}</div><button class="continue" id="continue-shopping">＋ Seguir agregando</button><div class="summary"><div><span>Subtotal</span><span>${money(subtotal())}</span></div>${packagingFee()?`<div class="summary-packaging"><span>Cajas para llevar</span><span>${money(packagingFee())}</span></div>`:''}<div class="total"><strong>Total</strong><strong>${money(subtotal()+packagingFee())}</strong></div></div>`;
    action.innerHTML = `<button id="go-checkout" ${issues.length ? 'disabled' : ''}>${issues.length ? 'Revisa lo agotado' : mesaId ? 'Revisar en el chat de la mesa' : `Continuar · ${money(subtotal()+packagingFee())}`}</button>`;
  }

  if(mesaId)window.addEventListener('message',event=>{
    if(event.origin!==location.origin||event.source!==window.parent||event.data?.type!=='mesa-cart-accepted')return;
    state.cart=[];saveCart();hideOverlay('cart');
  });
  function openCart() { state.checkoutError = ''; state.cartStep = readPendingOrder() ? 'recovery' : 'cart'; renderCart(); showOverlay('cart'); }
  function showOverlay(name) { $(`#${name}-overlay`).hidden = false; document.body.classList.add('modal-open'); }
  function hideOverlay(name) { if(name==='cart')clearTimeout(state.redirectTimer); $(`#${name}-overlay`).hidden = true; if (!$$('.overlay:not([hidden])').length) document.body.classList.remove('modal-open'); }
  function setNeighborhood(value) {
    const normalized = neighborhoodKey(value);
    state.selectedNeighborhood = neighborhoods.find(item => neighborhoodKey(item.name) === normalized) || null;
    state.customer.neighborhood = state.selectedNeighborhood?.name || String(value || '');
  }
  function deliveryWords(value) {
    return neighborhoodKey(value).replace(/[^a-z0-9 ]/g,' ').trim()
      .replace(/^(?:b|barrio|ur|urbanizacion)\s+/,'').split(/\s+/).filter(Boolean);
  }
  function oneDeliveryTypo(word,expected) {
    if(word.length<4||Math.abs(word.length-expected.length)>1)return false;
    if(word.length>expected.length)return oneDeliveryTypo(expected,word);
    let index=0;
    while(index<word.length&&word[index]===expected[index])index++;
    if(word.length!==expected.length)return word.slice(index)===expected.slice(index+1);
    return word.slice(index+1)===expected.slice(index+1)||
      word[index]===expected[index+1]&&word[index+1]===expected[index]&&word.slice(index+2)===expected.slice(index+2);
  }
  function deliveryMatch(query,name) {
    let best=0;
    for(let start=0;start<query.length;start++){
      const count=Math.min(name.length,query.length-start);
      let score=0,typos=0;
      for(let i=0;i<count;i++){
        const word=query[start+i],expected=name[i];
        if(word===expected)score+=8;
        else if(i===count-1&&start+i===query.length-1&&word.length>=2&&expected.startsWith(word))score+=4;
        else if(typos===0&&oneDeliveryTypo(word,expected)){score+=2;typos++;}
        else {score=0;break;}
      }
      if(score&&count<name.length&&start+count!==query.length)continue;
      if(score&&count===name.length)score+=3;
      best=Math.max(best,score);
    }
    if(!best&&query.length===1&&query[0].length>=3&&name.slice(1).some(word=>word.startsWith(query[0])))return 1;
    return best;
  }
  function renderAddressSuggestions(value,field) {
    const root = $('#neighborhood-suggestions'); if (!root) return;
    $(`[data-checkout-field=${field}]`).append(root);
    const query=deliveryWords(value);
    const matches=neighborhoods.map(item=>({item,score:deliveryMatch(query,deliveryWords(item.name))}))
      .filter(match=>match.score>0).sort((a,b)=>b.score-a.score).slice(0,5).map(match=>match.item);
    root.innerHTML = matches.map(item => `<button type="button" data-neighborhood="${escapeHtml(item.id)}">${escapeHtml(item.name)}</button>`).join('');
  }
  function chooseNeighborhood(id) {
    const neighborhood = neighborhoods.find(item => item.id === id); if (!neighborhood) return;
    state.selectedNeighborhood = neighborhood; state.customer.neighborhood = neighborhood.name;
    const field = $('[name="neighborhood"]'); if (field) field.value = neighborhood.name;
    $('#neighborhood-suggestions').innerHTML = '';
    renderCart();
  }
  function guideCheckoutField(selector,title,copy) { const field = $(selector,$('#checkout-form')); if (!field) return; const target = field.type === 'radio' ? field.closest('.checkout-choice') : field.closest('label'); target.classList.add('checkout-attention'); target.scrollIntoView({behavior:'smooth',block:'center'}); field.focus({preventScroll:true}); toast(title,copy); }
  function newOrderId() {
    return typeof crypto.randomUUID === 'function' ? crypto.randomUUID()
      : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g,c=>(c^crypto.getRandomValues(new Uint8Array(1))[0]&15>>c/4).toString(16));
  }
  function readStoredValue(storage,key) {
    try { return JSON.parse(window[storage].getItem(key) || 'null'); } catch (_) { return null; }
  }
  function readPendingOrder() {
    if(mesaId)return null;
    return [pendingOrderInMemory, readStoredValue('sessionStorage',pendingOrderKey), readStoredValue('localStorage',pendingOrderKey)]
      .find(pending => pending?.order?.requestId);
  }
  function savePendingOrder(order, cartFingerprint) {
    pendingOrderInMemory = {order, cartFingerprint};
    writeCheckoutValue(pendingOrderKey,pendingOrderInMemory);
  }
  function clearPendingOrder(requestId) {
    pendingOrderInMemory = null;
    for (const storage of ['localStorage', 'sessionStorage']) {
      try {
        if (readStoredValue(storage,pendingOrderKey)?.order?.requestId === requestId) window[storage].removeItem(pendingOrderKey);
        window[storage].removeItem('don_pieros_pending_order_id');
      } catch (_) {}
    }
  }
  function cartFingerprint(legacy = false) {
    return JSON.stringify(state.cart.map(item=>[item.key,item.quantity,legacy?item.unitPrice:item.selections]));
  }
  async function confirmOrder() {
    if (state.cartStep === 'sending' || state.receiptBusy) return;
    const pending=readPendingOrder();if(pending)return sendOrder(pending.order,pending.cartFingerprint);
    if (!state.catalogReady) {
      if (state.checkoutError) await refreshOrderPrices();
      else { void loadStoreData(true); toast('Actualizando la carta','Estamos verificando los precios y la disponibilidad antes de confirmar.'); }
      return;
    }
    if (delivery.preparing) return toast('Un momento', 'Espera a que termine la solicitud de ubicación o continúa sin compartirla.');
    const digits = state.customer.phone.replace(/\D/g,'');
    if (cartAvailabilityIssues().length) {
      showAvailabilityAlert();
      return toast('Revisa tu pedido', 'Un producto o topping dejó de estar disponible.');
    }
    if (!['pickup','delivery','dinein'].includes(state.fulfillment)) return guideCheckoutField('[name="fulfillment"]','Selecciona la entrega','Elige cómo quieres recibir tu pedido para continuar.');
    if (state.fulfillment === 'delivery' && state.customer.address.trim().length<5) return guideCheckoutField('[name="address"]','Completa el domicilio','Ingresa una dirección completa para continuar.');
    if (deliveryFeePending()) {
      $('#neighborhood-directory').open=true;
      return guideCheckoutField('[name="neighborhood"]','Elige un barrio de la lista','Si tu barrio no aparece, elige el más cercano.');
    }
    if (state.customer.name.trim().length<2) return guideCheckoutField('[name="name"]','Completa tus datos','Ingresa al menos dos letras de tu nombre para continuar.');
    if (digits.length !== 10 || !/^[\d\s]+$/.test(state.customer.phone.trim())) return guideCheckoutField('[name="phone"]','Revisa tu teléfono','Escribe exactamente 10 dígitos. Puedes separarlos con espacios, por ejemplo: 313 718 3666.');
    if (!state.payment) return guideCheckoutField('[name="payment"]','Selecciona el pago','Elige un método de pago para continuar.');
    if (!isOrdersConfigured) return toast('Pedidos aún no disponibles','Estamos terminando de conectar la carta. Puedes contactarnos por WhatsApp.');
    const selectedPayment = paymentMethods.find(method => method.id === state.payment);
    const order = {
      requestId:newOrderId(), paymentId:state.payment, neighborhoodId:state.selectedNeighborhood?.id || "",
      customerName:state.customer.name,phone:digits,fulfillment:state.fulfillment,
      address:state.customer.address,neighborhood:state.customer.neighborhood.trim(),deliveryFee:deliveryFee(),deliveryFeePending:deliveryFeePending(),
      subtotal:subtotal(),packagingFee:packagingFee(),paymentMethod:selectedPayment?.name || state.payment,paymentValue:selectedPayment?.account_value || '',notes:state.customer.notes,
      items:state.cart.map(item => ({ productId:item.productId,name:(productById(item.productId) || item.productSnapshot).name,quantity:item.quantity,unitPrice:item.unitPrice,selectionIds:item.selections || {},selections:Object.values(item.selectionLabels || {}).flat() }))
    };
    if (state.receipt) order.receipt = { name:state.receipt.name, mimeType:state.receipt.mimeType, base64:state.receipt.base64 };
    if (state.fulfillment === 'delivery' && delivery.payload()) order.liveLocation = delivery.payload();
    return sendOrder(order,cartFingerprint());
  }
  async function requestOrder(order) {
    const controller=typeof AbortController==='function'?new AbortController():null;let timer;
    try {
      const result = await Promise.race([
        fetch(CONFIG.appsScriptUrl, { method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},...(controller?{signal:controller.signal}:{}),body:JSON.stringify({action:'createOrder',order,clientSignals:true}) }).then(response=>{
          if(!response.ok)throw new Error('El servicio de pedidos está ocupado.');
          return response.json();
        }),
        new Promise((_,reject)=>{timer=setTimeout(()=>{controller?.abort();const error=Error('La conexión tardó. Puedes verificar sin duplicar tu pedido.');error.name='AbortError';reject(error);},45000);})
      ]);
      if (['ORDER_VALIDATION','ORDER_PRICE_CHANGED'].includes(result?.code)) return result;
      if (!result?.ok || !/^DP-[\w-]+$/.test(result.orderId)) throw new Error('Confirmación pendiente.');
      return result;
    } finally { clearTimeout(timer); }
  }
  async function sendOrder(order,fingerprint) {
    if (state.cartStep === 'sending') return;
    savePendingOrder(order,fingerprint);
    state.checkoutError = '';
    clearTimeout(toast.timer); clearTimeout(toast.hideTimer); $('#toast').hidden = true;
    state.cartStep = 'sending';
    renderCart();
    let result;
    try {
      try { result = await requestOrder(order); }
      catch (error) {
        if (error.name === 'AbortError' || navigator.onLine === false) throw error;
        await new Promise(resolve=>setTimeout(resolve,1200));
        result = await requestOrder(order);
      }
    } catch (_) {
      state.cartStep='recovery';
      renderCart();
      return;
    }
    if (!result.ok) {
      clearPendingOrder(order.requestId);
      state.fulfillment = order.fulfillment;
      state.payment = order.paymentId;
      state.customer = {name:order.customerName,phone:order.phone,address:order.address,neighborhood:order.neighborhood,notes:order.notes};
      setNeighborhood(order.neighborhood);
      const priceChanged = result.code === 'ORDER_PRICE_CHANGED' || /^(?:El precio de .+|La tarifa del domicilio) cambió\./.test(result.error || '');
      if (priceChanged) state.catalogReady = false;
      state.cartStep = 'checkout';
      state.checkoutError = priceChanged
        ? 'Actualizando el total de tu pedido…'
        : (result.error || 'Revisa los datos de tu pedido.');
      renderCart();
      if (priceChanged) {
        await refreshOrderPrices();
      } else void loadStoreData(true);
      return;
    }
    const confirmed = {...order,subtotal:result.subtotal,deliveryFee:result.deliveryFee,packagingFee:Number(result.packagingFee)||0,
      items:Array.isArray(result.orderItems)?result.orderItems:order.items,deliveryFeePending:!!result.deliveryFeePending,
      neighborhood:result.neighborhood||order.neighborhood};
    const whatsappUrl = orderWhatsAppUrl(confirmed,result.orderId,result.total,result.queuePosition,result.ordersAhead);
    try {
      notifyOrderCreated(result.orderId);
      await waitForReception(result.orderId);
    } catch (_) { /* The order is already stored. */ }
    clearPendingOrder(order.requestId);
    state.customer.name=order.customerName;state.queuePosition = result.queuePosition; state.ordersAhead = result.ordersAhead; state.lastWhatsappUrl = whatsappUrl; state.lastOrderId = result.orderId; state.orderTotal = result.total; state.cartStep = 'success';
    if(cartFingerprint()===fingerprint || cartFingerprint(true)===fingerprint)state.cart=[];
    state.payment='';state.receipt=null;saveCart();renderCart();
    clearTimeout(state.redirectTimer);
    state.redirectTimer=setTimeout(()=>{if(state.cartStep==='success'&&!$('#cart-overlay').hidden)openOrderWhatsApp(whatsappUrl);},4000);
  }
  async function refreshOrderPrices() {
    // If a refresh predates the rejection, request another catalog after it.
    if (catalogLoading) await catalogLoading;
    state.catalogReady = false;
    await loadStoreData(true);
    state.checkoutError = state.catalogReady
      ? 'Revisa el total actualizado y confirma tu pedido.'
      : 'Vuelve a conectar para verificar el total de tu pedido.';
    if (state.cartStep === 'checkout') renderCart();
  }

  $('#categories').addEventListener('click', event => { const button = event.target.closest('[data-category]'); if (!button) return; state.category = button.dataset.category; renderCategories(); renderProducts(); });
  $('#products').addEventListener('click', event => { const favorite=event.target.closest('[data-favorite]');if(favorite){const id=favorite.dataset.favorite;if(favoriteIds.has(id))favoriteIds.delete(id);else favoriteIds.add(id);try{localStorage.setItem('don_pieros_favorites_v1',JSON.stringify([...favoriteIds]));}catch(_){}renderProducts();return;}if(event.target.closest('#retry-catalog'))return void loadStoreData(true); const target = event.target.closest('[data-product],[data-add]'); if (target) openProduct(productById(target.dataset.product || target.dataset.add)); });
  $('#products').addEventListener('keydown', event => { if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('[data-product]')) { event.preventDefault(); openProduct(productById(event.target.dataset.product)); } });
  $('#search').addEventListener('input', event => { state.query = event.target.value; $('#clear-search').hidden = !state.query; renderProducts(); });
  $('#clear-search').addEventListener('click', () => { state.query = ''; $('#search').value = ''; $('#clear-search').hidden = true; renderProducts(); });
  $('#products').addEventListener('click', event => { if (event.target.id === 'reset-filter') { state.favoritesOnly=false;$('#favorites').classList.remove('active');state.query = ''; state.category = 'Todo el menú'; $('#search').value = ''; renderCategories(); renderProducts(); } });
  $('#product-detail').addEventListener('change', event => { const input = event.target.closest('[data-group]'); if (!input) return; const modifier = state.active.modifiers.find(item => item.id === input.dataset.group); const current = state.selections[modifier.id] || []; if (modifier.type === 'single') state.selections[modifier.id] = [input.value]; else if (input.checked) { if (modifier.max && current.length >= modifier.max) { input.checked = false; return toast('Máximo alcanzado',`Puedes elegir hasta ${modifier.max} opciones.`); } state.selections[modifier.id] = [...current,input.value]; } else state.selections[modifier.id] = current.filter(id => id !== input.value); refreshDetailTotal(); });
  $('#product-detail').addEventListener('click', event => { const quantity = event.target.closest('[data-qty]'); if (quantity) { state.quantity = Math.min(99,Math.max(1,state.quantity + (quantity.dataset.qty === 'plus' ? 1 : -1))); refreshDetailTotal(); } if (event.target.closest('#add-product')) addActive(); });
  $('[data-close="product"]').addEventListener('click', () => hideOverlay('product'));
  $('#product-overlay').addEventListener('click', event => { if (event.target.id === 'product-overlay') hideOverlay('product'); });
  $('#header-cart').addEventListener('click', openCart); $('#nav-cart').addEventListener('click', openCart);
  $('#cart-overlay').addEventListener('click', event => { if (event.target.id === 'cart-overlay' && state.cartStep !== 'sending') hideOverlay('cart'); });
  $('#cart-back').addEventListener('click', () => {
    if (state.cartStep === 'sending') return;
    if (state.cartStep === 'checkout') { state.cartStep = 'cart'; renderCart(); return; }
    hideOverlay('cart');
    if (state.cartStep === 'success') { state.cartStep = 'cart'; state.fulfillment = ''; state.customer = {name:'',phone:'',address:'',neighborhood:'',notes:''}; }
  });
  $('#cart-content').addEventListener('click', event => {
    if(state.cartStep==='success'&&event.target.closest('a.dp-whatsapp,a.order-whatsapp-link'))clearTimeout(state.redirectTimer);
    if(event.target.closest('#retry-pending')){const pending=readPendingOrder();if(pending)void sendOrder(pending.order,pending.cartFingerprint);return;}
    if (event.target.closest('#checkout-location-toggle')) { if (delivery.active) void delivery.stop(); else delivery.open(); return; }
    if (event.target.closest('#receipt-remove')) { state.receiptRevision++; state.receiptBusy = false; state.receipt = null; $('#checkout-receipt').innerHTML = receiptMarkup(); $('#confirm-order').disabled = false; return; }
    const remove = event.target.closest('[data-delete]'); if (remove) { state.cart = state.cart.filter(item => item.key !== remove.dataset.delete); saveCart(); renderCart(); return; }
    const edit = event.target.closest('[data-edit]'); if (edit) { const item = state.cart.find(entry => entry.key === edit.dataset.edit); hideOverlay('cart'); openProduct(productById(item.productId) || item.productSnapshot,item); return; }
    const quantity = event.target.closest('[data-quantity] [data-qty]'); if (quantity) { const wrapper = quantity.closest('[data-quantity]'), item = state.cart.find(entry => entry.key === wrapper.dataset.quantity); item.quantity = Math.min(99,Math.max(1,item.quantity + (quantity.dataset.qty === 'plus' ? 1 : -1))); saveCart(); renderCart(); return; }
    const suggestion = event.target.closest('[data-neighborhood]'); if (suggestion) { chooseNeighborhood(suggestion.dataset.neighborhood); return; }
    if (event.target.closest('#copy-payment')) { const method = paymentMethods.find(item => item.id === state.payment); void copyText(method.account_value).then(copied=>{if(copied)toast('Dato copiado',method.account_value);}).catch(() => toast('No pudimos copiar', 'Mantén presionado el dato para copiarlo.')); }
    if (event.target.closest('#continue-shopping') || event.target.closest('#explore-menu')) hideOverlay('cart');
    if (event.target.closest('#finish-order') || event.target.closest('#success-close')) { hideOverlay('cart'); state.cartStep = 'cart'; state.fulfillment = ''; state.customer = {name:'',phone:'',address:'',neighborhood:'',notes:''}; }
  });
  $('#cart-content').addEventListener('input', event => {
    if (event.target.name === 'receiptFile') return;
    if (!event.target.name) return;
    event.target.closest('.checkout-attention')?.classList.remove('checkout-attention');
    if (event.target.name === 'fulfillment') { state.fulfillment = event.target.value; if (state.fulfillment === 'delivery') setNeighborhood(state.customer.neighborhood); if (state.fulfillment !== 'delivery') { state.selectedNeighborhood = null; if (!delivery.confirmed) void delivery.stop(); } renderCart(); return; }
    if (event.target.name === 'payment') { state.payment = event.target.value; renderCart(); return; }
    state.customer[event.target.name] = event.target.value;
    if (event.target.name === 'notes') $('#note-count').textContent = event.target.value.length;
    if (event.target.name === 'address') renderAddressSuggestions(event.target.value,'address');
    if (event.target.name === 'neighborhood') {
      setNeighborhood(event.target.value); updateDeliverySummary();
      renderAddressSuggestions(event.target.value,'neighborhood');
    }
    updateCheckoutValidation();
  });
  $('#cart-action').addEventListener('click', event => { if (event.target.closest('#go-checkout')) {
      if(mesaId){
        const text='Pedido para la mesa: '+state.cart.map(item=>[
          item.quantity+' × '+(productById(item.productId)||item.productSnapshot).name,
          ...Object.values(item.selectionLabels||{}).flat()
        ].join(', ')).join(' · ');
        window.parent.postMessage({type:'mesa-cart',id:mesaId,text},location.origin);
        return;
      }
      state.cartStep = 'checkout'; renderCart(); } if (event.target.closest('#confirm-order')) void confirmOrder(); });
  $('#cart-content').addEventListener('change', event => {
    if (event.target.name === 'receiptFile') void selectReceipt(event.target.files?.[0]);
    if (event.target.id === 'neighborhood-picker') chooseNeighborhood(event.target.value);
  });
  $('#favorites').addEventListener('click', () => {state.favoritesOnly=!state.favoritesOnly;$('#favorites').classList.toggle('active',state.favoritesOnly);state.category='Todo el menú';renderCategories();renderProducts();$('#menu').scrollIntoView({behavior:'smooth'});});
  $('#profile').addEventListener('click', () => toast('Perfil','Tus pedidos se coordinan con Don Pieros Pizza por WhatsApp.'));
  document.body.classList.add('modal-open');
  $('#welcome-close').addEventListener('click', () => hideOverlay('welcome')); $('#welcome-dismiss').addEventListener('click', () => hideOverlay('welcome')); $('#welcome-overlay').addEventListener('click', event => { if (event.target.id === 'welcome-overlay') hideOverlay('welcome'); });
  $('#availability-dismiss').addEventListener('click', () => hideOverlay('availability'));
  $('#availability-review').addEventListener('click', () => { hideOverlay('availability'); $('#welcome-overlay').hidden = true; openCart(); });
  $('#availability-overlay').addEventListener('click', event => { if (event.target.id === 'availability-overlay') hideOverlay('availability'); });
  localProducts.forEach(product => { product.image = fast.imageUrl(product.image); });
  const cachedCatalog = fast?.previewCatalog?.();
  if (cachedCatalog) applyStoreData(cachedCatalog);
  else { renderCategories(); renderProducts(); }
  $('#catalog-connection')?.addEventListener('click',event=>{if(event.target.closest('[data-retry-catalog]'))void loadStoreData(true);});
  updateCounts();
  void loadStoreData(true,false,false);
  connectRealtime();
})();
