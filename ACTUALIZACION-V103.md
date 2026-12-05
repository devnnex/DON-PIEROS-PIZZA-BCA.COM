# Encabezado y cierre de Quick Order · V103

- «Ver consumo de la mesa» queda en el encabezado, a la derecha y junto a la X. El buscador y el resumen comienzan inmediatamente debajo, a la misma altura en escritorio.
- El encabezado, el buscador y las categorías no se desplazan dentro del modal. Solo se desplaza la lista de productos; se eliminan los desplazamientos fijos que dejaban huecos o permitían ver fotos entre las franjas superiores.
- Se conservan el tamaño y contenido de las tarjetas y el detalle inferior del pedido en móvil.
- Al abrir la carta de una mesa se cierra el modal de consumo anterior. Salir con X, Escape o clic fuera del modal deja visible el sistema, sin una segunda ventana que cerrar. El botón de consumo sigue abriendo expresamente el detalle cuando se necesita.
- Las selecciones sin enviar se conservan y se restauran directamente en la carta. Las comandas pendientes de confirmar o en edición mantienen su revisión existente.
- Las mesas vacías abren directamente la carta, sin mostrar primero otro modal ni esperar la actualización de red.

## Verificación

24 pruebas correctas de interfaz, precios combinados, ventas individuales, caché de imágenes y actualización PWA:

```text
node --test --test-force-exit --test-concurrency=2 --test-timeout=90000 tests/quick-order-browser.test.cjs tests/individual-product-flow-browser.test.cjs tests/combined-pizza-pricing.test.cjs tests/product-image-cache.test.cjs tests/product-image-cache-browser.test.cjs tests/pwa-updates-browser.test.cjs
```

Se verificaron 360, 390, 768 y 1440 píxeles; alineación del encabezado y resumen; ausencia de desplazamiento del modal al recorrer productos; salida con X, Escape y fondo en mesas vacías y ocupadas; y conservación de la selección. Apertura local medida con catálogo en memoria y actualización de red pendiente: **45,1 ms**. Es una medición del entorno de prueba, no una garantía para todos los dispositivos.

`node tools/check.cjs` valida sintaxis, recursos, versión y plantilla de meseros. `node tools/package.cjs` genera la distribución. No se modifican precios, permisos ni contratos de datos.

Reversión: `git revert <commit-v103>` y publicar el nuevo commit; sin migraciones de base de datos.
