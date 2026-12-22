# Merch y parqueo sin QR

Los conceptos Merch y Parqueo registran dinero y unidades físicas. No crean tickets, titulares, pedidos de entradas, credenciales ni trabajos de correo. No suman asistentes, ingresos, pendientes ni cupo de acceso.

## Configurar y registrar

1. En Entradas → Tipos y precios → Nuevo tipo, elegir Productos (merch) o Parqueo. Indicar nombre y precio unitario positivo. Estos conceptos no usan transporte, cupo de asistentes ni zona de ingreso.
2. En Ventas seleccionar ese concepto. Registrar cantidad y medio de pago: Efectivo o SINPE. Confirmar que se recibió el pago.
3. El registro se guarda sin descargar QR ni pedir nombre, correo, referencia SINPE o vuelto. La entrega de merch y el control de parqueo siguen siendo físicos. Si la respuesta es incierta, reintentar la misma venta; conserva el identificador original y no registra el cobro dos veces.

Las entradas de concierto conservan su flujo de QR y efectivo/vuelto. Los conceptos sin QR no se ofrecen en emisión ni CSV, y la base también impide que se usen en los endpoints anteriores de emisión o importación.

## Historial y correcciones

El historial de ventas de merch y parqueo permite buscar, paginar y revisar concepto, cantidad, importe, fecha, medio de pago y estado. Si se duplicó o se registró mal una venta, un administrador puede Anular venta indicando un motivo. El importe se excluye de Finanzas y el registro permanece auditado. Esta acción no realiza un reembolso ni cambia entradas de concierto.

Los precios, nombres y categorías se guardan al momento de la venta. Cambiar la tarifa no reescribe ventas anteriores. Un concepto utilizado no puede convertirse en otro concepto ni eliminarse; se debe crear uno nuevo si cambió su finalidad.

## Finanzas y permisos

El total bruto incluye concierto, transporte, merch y parqueo. Se muestran los importes y unidades de merch/parqueo por separado, además del desglose por tipo/concepto, origen y medio de pago; el CSV financiero incluye sus filas. Los filtros de fechas y tipo también aplican a estas ventas. Efectivo se registra bajo el origen Puerta, y SINPE bajo SINPE.

Owner y administradores del evento pueden registrar y anular estas ventas. Los supervisores pueden consultar sus datos y finanzas de acuerdo con sus permisos; los scanners no pueden consultar ni registrar ventas. Se permite registrar conceptos sin QR en un evento en borrador, publicado o en vivo; un evento cerrado/cancelado no admite ventas nuevas. Las ventas de entradas en puerta siguen requiriendo evento publicado o en vivo.

No se modelan inventario, tallas, placas ni comprobantes físicos. La cantidad representa unidades vendidas y no personas.

## Implementación y verificación

Migración 024: tabla event_sales con RLS y snapshots, RPC record_event_sale, list_event_sales y void_event_sale; categorías de catálogo y guardia que rechaza tickets para conceptos sin acceso. Las finanzas combinan ambas fuentes bajo una instantánea de lectura y el resumen de ingreso solo muestra tipos de acceso. La limpieza de eventos de prueba también elimina los registros de ventas sin QR.

supabase/tests/non_admission_sales.sql comprueba reintentos, precios históricos, cupos, exclusión de emisión/CSV/correo, finanzas, filtros, anulación, permisos y limpieza con rollback. Las pruebas UI verifican los dos medios de pago, el formulario mínimo, errores de red, exclusión de selectores QR y finanzas en móvil.
