# Botones y confirmación visual del pedido · V104

- Controles con mayor contraste: aumentar en verde, disminuir en ámbar, editar en azul y quitar en rojo. Los controles deshabilitados conservan su estado y sus permisos.
- Al agregar un producto simple o configurado, repetir uno existente o aumentar su cantidad, se muestra la línea correspondiente y se resalta brevemente en verde.
- Se desplaza únicamente la lista del pedido, sin mover el catálogo ni el modal. Las actualizaciones normales conservan la posición del pedido.
- En móvil, si el detalle está cerrado, se recuerda el último agregado y se revela al abrirlo. No se interrumpe la selección de productos con aperturas automáticas.
- El resaltado dura aproximadamente 1,2 segundos; con movimiento reducido se muestra una confirmación verde estática.

Verificación: **26 pruebas correctas** de interfaz, pedidos, precios combinados, imágenes y PWA. Incluye desplazamiento desde arriba/abajo, productos repetidos sin duplicación, producto configurado, botones con color, mesas/ventas individuales/meseros y móvil con movimiento reducido. `node tools/check.cjs` valida sintaxis y recursos; `node tools/package.cjs` genera la distribución.

No se cambian precios, persistencia, contratos de datos ni permisos. Reversión mediante `git revert <commit-v104>`, sin migraciones.
