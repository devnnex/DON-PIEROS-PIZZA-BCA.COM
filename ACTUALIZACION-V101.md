# Quick Order operativo · V101

Base verificada: `origin/main` en `9a9c5a3`. Las diferencias locales previas eran únicamente finales de línea. Copia de los archivos originales en `artifacts/base-main/` (fuera del paquete publicado).

## Cambios

- Carta organizada por categorías reales, con una categoría activa al abrir. La búsqueda local ignora acentos, admite siglas y agrupa sus resultados por categoría.
- Catálogo y pedido visibles simultáneamente en computador/tablet. En teléfono, barra inferior y detalle desplegable del pedido.
- Productos simples en un toque; las pizzas conservan sus configuraciones obligatorias y tarifas actuales. Cantidades y edición accesibles desde el pedido.
- Venta individual: primero productos; después nombre, teléfono, entrega, dirección si corresponde, tiempo y observaciones. Se puede volver a los productos conservando los datos.
- Se conserva la entrega propia de un producto cuando se ha elegido expresamente; la entrega general completa los productos que la heredan.
- Adicionales por unidad de producto: **$1.000 en porciones y $5.000 en los demás alimentos**. Ingredientes tomados de la carta existente. El precio final incluye los adicionales y sus nombres aparecen una sola vez en las notas para cocina y comprobantes.
- Consumos registrados separados de la selección nueva. Se conservan desglose, impresión, abonos, cobro y liberación mediante los controles existentes y sus permisos.

## Archivos y correspondencia

| Archivo | Responsabilidad |
| --- | --- |
| `waiter-orders.js` | Catálogo compartido, categorías, selección, edición y paso final de datos; reutiliza `showProduct`, `productSelection`, `sendOrder` y los envíos existentes. |
| `quick-order.css` | Estilos encapsulados en el flujo de pedidos y sus tamaños móviles. |
| `pos-additions.js` | Tarifa, cantidades y serialización de adicionales en las notas existentes. |
| `app.js` | Apertura directa del catálogo desde mesa y actualización de una línea individual por su ID, conservando validación de abonos. |
| `admin-customer-inputs.js` | Conserva las mayúsculas del negocio en los nuevos campos finales. |
| `admin.html`, `mesero.html` | Carga de los recursos; meseros sigue generado desde la plantilla compartida. |
| `app-release.json`, `service-worker.js`, metadatos de `index.html`/`mesa.html` | Versión y renovación de caché. La carta pública conserva su interfaz. |
| Pruebas y `tools/qa-quick-order.cjs` | Regresiones y recorrido local de mesero, aceptación y mesa ocupada. |

La fuente de verdad sigue siendo `draft.items` para selecciones de mesa/mesero y `session.session_items` para ventas individuales. No se agrega un carrito paralelo. Se conservan catálogo, contratos RPC, colas, IDs de operación, recuperación, permisos y lógica de pizzas combinadas. No hay cambios en Supabase ni Apps Script.

Los adicionales se incluyen en `unit_price` y notas; en ventas enviadas por el mesero se usa el campo existente `manualUnitPrice` para que el servidor acepte el importe. No se crean cargos separados que dupliquen el cobro.

## Comparación de interacción

Medición de controles para un producto simple visible, sin contar apertura de categoría:

| Operación | Antes | Ahora |
| --- | --- | --- |
| Añadir una unidad en mesa | Abrir producto y agregar: 2 toques | Tarjeta: 1 toque |
| Añadir otra unidad simple con la misma configuración | Abrir producto y agregar: 2 toques | Tarjeta o `+`: 1 toque |
| Tres productos simples de una categoría, abrir mesa, revisar y enviar | Aproximadamente 9 toques | Aproximadamente 6 toques |
| Datos del cliente en venta individual | Dentro de cada producto | Una vez al terminar |

Se mantiene la revisión final de comanda y las opciones obligatorias. Cambiar de categoría o configurar una pizza requiere sus interacciones correspondientes. El objetivo de rapidez no elimina validaciones.

## Verificación

- `node tools/check.cjs`: sintaxis, referencias HTML, plantilla de mesero y versión PWA correctas.
- `node --test --test-force-exit --test-concurrency=2 --test-timeout=90000 tests/combined-pizza-pricing.test.cjs tests/individual-product-flow-browser.test.cjs tests/quick-order-browser.test.cjs`: tarifas de pizzas combinadas, ventas individuales, conservación del cliente, comandas/PDF de 58 y 80 mm, categorías, adicionales, error de envío y mesero. Se añadió también la regresión que impide al administrador retirar consumos reservados al jefe.
- `tests/quick-order-browser.test.cjs`: recorrido en 360, 390, 768 y 1440 px, sin desbordamiento horizontal; categorías y búsqueda agrupada; separación de consumo anterior y selección nueva.
- `tests/pos-additions.test.cjs`: tarifa, cantidades, edición, una sola nota, cajas y envío individual idempotente, con el servidor Apps Script simulado.
- `node tools/qa-quick-order.cjs`, con el servidor local iniciado: recorrido con PostgreSQL en memoria y dos navegadores autenticados. Mesero agrega una porción con adicional, envía una sola comanda, caja la imprime como HTML y la acepta; se agrega un segundo consumo a esa mesa sin duplicados.
- **54 pruebas adicionales correctas** de permisos, empaques, abonos, consumo, backend, PWA y edición de pedidos. Las pruebas de impresión generan PDFs; **no se probó una impresora física**.

Dos comprobaciones antiguas, ajenas a los archivos de lógica modificados, permanecen fallando: el selector de inventario en `consumption-stock-freshness.test.cjs` espera un control que no aparece en el modo mesa; se reprodujo también usando `app.js` original de `9a9c5a3`. En `web-order-add.test.cjs`, una tarifa de domicilio de la configuración de prueba se rechaza como desactualizada; ese test y `appscript/Code.gs` no fueron modificados. Se conservan fuera del alcance de este rediseño.

Las capturas, logs y PDFs están en `artifacts/`, excluidos de la publicación. Las pruebas usan datos locales controlados y no registran ventas ficticias en producción.

## Reversión

Revertir el commit de esta entrega con `git revert <commit-v101>` y publicar ese nuevo commit. Esto restaura los recursos y la versión anterior sin migraciones de datos. Los pedidos guardados mantienen nombres, importes y adicionales legibles en sus notas.
