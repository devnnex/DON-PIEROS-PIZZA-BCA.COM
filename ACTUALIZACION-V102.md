# Fotos, caché y apertura de mesas · V102

- La carta rápida usa el mismo resolvedor de imágenes que el menú. Respeta la URL propia del producto, admite la ruta guardada en el almacenamiento y muestra la referencia existente cuando no hay foto propia. Las referencias quedan identificadas.
- Al iniciar la sesión operativa se precargan las fotos disponibles, con un máximo de cuatro precargas simultáneas y sin bloquear la atención. Una misma URL se precarga una sola vez por sesión.
- El service worker conserva las fotos públicas por URL entre publicaciones, con un límite de 160 archivos. Las fotos reemplazadas usan una ruta nueva y se descargan normalmente. Los fallos de red o respuestas HTTP de error no quedan guardados como fotos válidas.
- Los recursos estáticos versionados y las librerías locales se reutilizan desde caché. Pedidos, consumos, precios, disponibilidad y demás consultas dinámicas conservan su sincronización.
- Una lectura de catálogo sin cambios conserva los nodos de las tarjetas; no vuelve a construir sus imágenes.
- En administración, una mesa con consumo abre el modal original de atención. Una mesa vacía abre la carta. El regreso desde la carta abre el mismo modal sin volver a lanzar el catálogo. Meseros mantiene su vista de consumo y sus permisos.
- «Ver consumo de la mesa» se distingue con fondo azul y texto blanco, también en móvil.

## Verificación

Auditoría de solo lectura de la carta pública del negocio el 4 de diciembre de 2026: **78 productos disponibles, 64 fotos propias comprobadas con HTTP 200 y las referencias existentes para los otros 14 productos**. No se modificaron productos, imágenes ni datos de producción.

También se comprobó una foto real del almacenamiento público desde un navegador con el service worker activo: tres aperturas generaron una sola solicitud de red y una entrada de caché.

**29 pruebas correctas** con:

```text
node --test --test-force-exit --test-concurrency=2 --test-timeout=90000 tests/quick-order-browser.test.cjs tests/individual-product-flow-browser.test.cjs tests/combined-pizza-pricing.test.cjs tests/product-image-cache.test.cjs tests/product-image-cache-browser.test.cjs tests/staff-catalog-performance.test.cjs tests/staff-cache-refresh.test.cjs tests/pwa-updates-browser.test.cjs
```

Incluyen URL propia y ruta guardada, coincidencia con la imagen del menú, cambios de foto, conservación de tarjetas, caché real en navegador al reabrir y recargar, errores sin persistir, separación de datos dinámicos, mesas ocupadas/vacías, botón azul, permisos y regresiones de pedidos y precios.

`node tools/check.cjs` valida sintaxis, recursos y plantilla compartida de meseros. `node tools/package.cjs` prepara la distribución.

Para revertir: `git revert <commit-v102>` y publicar el commit resultante. No requiere migraciones de base de datos.
