# Apps Script de Don Pieros Pizza

**Combinada v100 / Apps Script 3.24.0:** comandas de mesa, ventas individuales y agregar consumos usan la misma clasificación de sabores que el index, también al guardar y editar. Al cambiar sabores o tamaño se vuelve a la tarifa de la carta. Solo pollo se incluye si ya existe como pizza, pizzeta o porción disponible en el menú, se considera sencillo y no duplica ni reactiva opciones deshabilitadas. Publica `appscript/Code.gs` 3.24.0 en la implementación existente conservando `/exec`; el push no actualiza Apps Script. No requiere SQL.

**Pizza combinada v98:** Mini, Mediana, Maxi y Super maxi cuestan $47.000, $65.000, $80.000 y $100.000 al combinar solo sabores sencillos. Si hay al menos un sabor especial cuestan $50.000, $70.000, $85.000 y $110.000. Los selectores, carrito, pedidos y meseros usan la misma regla; pizzeta, cajas y los otros productos conservan sus precios. Para activar la validación de pedidos en el servidor, publicar `appscript/Code.gs` **3.23.0-donpieros** en la implementación existente conservando la URL `/exec`, además de publicar la web. No requiere SQL.

Actualización de precios **3.22.0-donpieros / web v96**: publica el contenido completo de [Code.gs](Code.gs) como una nueva versión de la implementación existente, conservando la URL `/exec`. Los tamaños de pizza usan el precio completo configurado en el administrador; el precio «Desde» no se suma y los sabores no tienen costo. El catálogo devuelve `pricingMode: size-total-v1` para activar la misma regla en cliente y meseros. Hasta publicar Apps Script, la web conserva el cálculo compatible con el servidor anterior para no interrumpir pedidos. No requiere SQL ni cambia los precios ya guardados en Sheets.

Pega únicamente el contenido completo de Code.gs en el proyecto nuevo de Apps Script. Ya incorpora el servicio original de caja y la extensión de menú/pedidos.

Versión actual: **3.24.0-donpieros**, archivos web **v100**. Conserva el teléfono del cliente en la columna final `telefono_cliente` de `Ventas` y lo devuelve al consultar el historial para reimprimir desde otros equipos. La actualización agrega el encabezado sin alterar las ventas anteriores; una corrección de un cliente antiguo sin campo teléfono conserva el teléfono guardado. Publica el contenido completo de **Code.gs** como una nueva versión de la implementación existente, conservando `/exec`. El push no actualiza por sí solo Apps Script. No requiere SQL adicional.

En la venta individual, el modal del producto incluye nombre y teléfono obligatorios, tiempo estimado y observaciones de la comanda; estos datos se conservan al seguir agregando productos. El teléfono se incluye en la comanda y la factura. Al agregar un producto se regresa al catálogo y al cerrarlo se vuelve a la comanda. Las impresiones colocan las observaciones antes del primer producto y subrayan en verde las observaciones y la entrega a domicilio, conservando la letra negra en negrita.

Hoja: 1uzIMd_xhCsICQgdlYcZuEgOfq07XUt9iFCume64LT2E.

Implementa como aplicación web, ejecutando como propietario y con acceso Cualquier persona. Abre la URL /exec una vez para inicializar todas las pestañas sin datos de muestra. También puedes ejecutar CONFIGURAR_SISTEMA antes de implementar.

Pega esa URL en APPS_SCRIPT_URL de ../config.js y publica los archivos web. No necesitas editar app.js.

La guía completa, el orden de SQL y las pruebas de activación están en [LEEME-IMPLEMENTACION.md](../LEEME-IMPLEMENTACION.md).
