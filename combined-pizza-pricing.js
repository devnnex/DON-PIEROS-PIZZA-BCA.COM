// Shared with Apps Script: keep the marked block identical in Code.gs.
// BEGIN COMBINED PIZZA PRICING
var DonPierosCombinedPricing = (function () {
  function key(value) {
    return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  }
  function flavorName(value) { return key(value).replace(/^(?:pizza|pizzeta|porcion)\s+/, '').replace(/^(?:pollo solo|pollo)$/, 'solo pollo'); }
  function isSpecial(name, toppings, products) {
    var flavor = flavorName(name);
    if (flavor === 'solo pollo') return false;
    if ((products || []).some(function (product) {
      return key(product.category) === 'pizzas especiales' && flavorName(product.name) === flavor;
    })) return true;
    return !(toppings || []).some(function (option) {
      return key(option.kind) === 'sabor pizza sencilla' && flavorName(option.name) === flavor;
    }) && !(products || []).some(function (product) {
      return key(product.category) === 'pizzas sencillas' && flavorName(product.name) === flavor;
    });
  }
  function hasSpecial(groups, selections, toppings, products) {
    return (groups || []).some(function (group) {
      return key(group.source) === 'sabor pizza combinada' && (selections[group.id] || []).some(function (id) {
        var option = (toppings || group.options || []).filter(function (item) { return item.id === id; })[0];
        return option && (typeof option.combinedSpecial === 'boolean' ? option.combinedSpecial : isSpecial(option.name, toppings, products));
      });
    });
  }
  function isCombined(source) { return key(source) === 'tamano pizza combinada'; }
  function withChickenFlavor(catalog) {
    if (catalog.combinedChickenFlavorKnown) return catalog;
    var products = catalog.products || [], toppings = catalog.toppings || [];
    var chicken = products.some(function (product) {
      return product.available !== false && /pizza|pizzeta|porcion/.test(key(product.category)) && flavorName(product.name) === 'solo pollo';
    });
    if (!chicken || toppings.some(function (option) { return key(option.kind) === 'sabor pizza combinada' && flavorName(option.name) === 'solo pollo'; })) return catalog;
    var option = {id:'af131514-6ec1-4cac-9bd8-d7ad60e09397',name:'Solo pollo',kind:'Sabor pizza combinada',price:0,available:true,sort_order:Math.max.apply(null,[0].concat(toppings.map(function (item) { return Number(item.sort_order) || 0; })))+1,version:1};
    return Object.assign({},catalog,{toppings:toppings.concat([option])});
  }
  function price(group, option, groups, selections, toppings, products) {
    if (!isCombined(group.source)) return Number(option.price) || 0;
    var size = key(option.name).split(/[·×]/)[0].trim();
    var simple = {mini:47000, mediana:65000, maxi:80000, 'super maxi':100000};
    var special = {mini:50000, mediana:70000, maxi:85000, 'super maxi':110000};
    // Pizzeta and any other configured size retain their existing price.
    if (!Object.prototype.hasOwnProperty.call(simple, size)) return Number(option.price) || 0;
    return (hasSpecial(groups, selections, toppings, products) ? special : simple)[size];
  }
  return {isSpecial:isSpecial, hasSpecial:hasSpecial, isCombined:isCombined, withChickenFlavor:withChickenFlavor, price:price};
})();
// END COMBINED PIZZA PRICING
if (typeof module === 'object' && module.exports) module.exports = DonPierosCombinedPricing;
