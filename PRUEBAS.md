# Pruebas realizadas

Pruebas automáticas en Google Chrome real (pantalla de celular 390×844), contra la app compilada y servida con su service worker. Script: `tests/e2e.mjs`.

| # | Prueba | Resultado |
|---|---|---|
| 0 | Primera configuración con PIN | ✅ OK |
| 1 | Crear clientes y guardar RUC | ✅ OK |
| 2 | Registrar viajes | ✅ OK |
| 3 | Generar deudas automáticamente | ✅ OK |
| 4 | Programar alarmas (−3, 0, 1, 3, 7, 15 y personalizadas) | ✅ OK |
| 5 | Registrar abonos parciales | ✅ OK |
| 6 | Verificar saldos (300 − 100 = 200) | ✅ OK |
| 7 | Registrar combustible y sobrantes (consumo gal/h) | ✅ OK |
| 8 | Registrar mantenimiento con horómetro | ✅ OK |
| 9 | Programar alertas preventivas | ✅ OK |
| 10 | Registrar alquileres | ✅ OK |
| 11 | Crear cotizaciones y PDF | ✅ OK |
| 12 | Abrir WhatsApp con mensaje preparado | ✅ OK |
| 13 | Convertir cotización aceptada en operación | ✅ OK |
| 14 | Adjuntar documentos | ✅ OK |
| 15 | Generar reportes (PDF, Excel, CSV) | ✅ OK |
| 15b | Reporte diario y semanal: mismas cifras que Reportes, PDF y Excel | ✅ OK |
| 16 | Agregar segunda unidad (HOWO 02) | ✅ OK |
| 17 | Verificar separación de unidades | ✅ OK |
| 18 | Comprobar permisos (operador limitado a HOWO 02) | ✅ OK |
| 19 | Trabajar sin Internet | ✅ OK |
| 20 | Cerrar y abrir la aplicación (datos conservados, sin Internet) | ✅ OK |
| 21 | Exportar y restaurar copias | ✅ OK |
| 22 | Alarma de deuda vencida en dashboard, calendario y notificaciones | ✅ OK |
| 23 | Agregar cliente nuevo desde el formulario de viaje | ✅ OK |
| 24 | Fecha y hora en abonos, gastos y reportes (v1.1) | ✅ OK |
| 25 | Asistente responde preguntas sobre viajes, gastos y deudas (v1.1) | ✅ OK |
| 26 | Botón + registra rápido y PDF listo para compartir (v1.1) | ✅ OK |
| 27 | Cierre del día: sumar viajes y reprogramar todas las deudas del día (v1.2) | ✅ OK |
| 28 | Registrar viaje más rápido: repetir, autocompletar, + / −, guardar y otro (v1.2) | ✅ OK |
| 29 | Repetir viaje con un toque y confirmación de guardado con y sin Internet; modo oscuro/claro (v2.0) | ✅ OK |

Detalles comprobados:
- Deuda S/300, abono S/100 → saldo S/200; un abono mayor al saldo es rechazado.
- Reporte separa *ingresos generados* (S/300) de *dinero cobrado* (S/100).
- Combustible: sobrante 10 + 50 gal cargados, luego sobrante 20 a las 10 h → 4 gal/h.
- Cotización 10 viajes × S/180 − 5 % + S/60 peajes + IGV = S/2,088.60; PDF válido; WhatsApp abre `wa.me/51987654321` con el mensaje.
- Sin Internet: la app abre, registra, genera PDF y reportes; al cerrar y reabrir (sin Internet) los datos siguen.
- Copia restaurada en un equipo nuevo con fotos y documentos.
- Viaje registrado a las 07:45 aparece con su hora en la lista; un gasto a las 14:05 también; los reportes tienen la columna «Fecha y hora».
- Asistente: «¿Cuántos viajes hice este mes?», «¿Quién me debe?», «¿Cuánto gasté en peajes este mes?», «combustible de la howo 1» responden con los datos guardados.
- El botón de WhatsApp es un enlace real (`https://wa.me/...`) y la cotización pasa a «Enviada» al tocarlo.
- Cierre del día: suma viajes, total y por cobrar del día, por cliente y por unidad; el resumen se envía por WhatsApp; «Reprogramar deudas del día» cambió de una vez la fecha de pago de todas las deudas pendientes de ese día (con motivo en el historial).
- Viaje rápido: un toque en un viaje frecuente llena cliente, unidad, ruta, material y precio; al elegir un cliente se copian los datos de su último viaje; «Guardar y otro» guarda y deja listo el siguiente.
- Operador limitado a HOWO 02: no ve cobranzas, reportes, precios ni otras unidades.

Nota: WhatsApp real no se abre en el entorno de pruebas (sin acceso a wa.me); se verificó la dirección exacta que abre.

## Sincronización, copias y permisos

- `tests/unit/`: contado ↔ crédito, papelera con deuda, copias vacías, alteradas o con archivos dañados, y avisos del chofer.
- `tests/regresion.mjs`: varios equipos contra el emulador de Firebase. Comprueba que todos los equipos, la nube y un equipo nuevo terminan con los mismos datos aunque dos editen lo mismo, uno esté sin señal o se restaure una copia vieja.
- `tests/registro.mjs`: registro rápido y trabajo sin conexión, con dos equipos contra el emulador (G1 a G17).

| Pedido | Prueba |
|---|---|
| Crear cliente con Internet, y viaje con él | G1, G3 |
| Crear cliente y viaje seguidos sin conexión | G4 |
| Crear viaje con cliente existente | G2, G4 |
| Cerrar y volver a abrir la app | G4, G13 (borrador) |
| Recuperar la conexión y sincronizar clientes y viajes | G4, G5, G12 |
| Evitar duplicados | G2, G3, G4, G6, G13 |
| Resolver conflictos | G7 a G11 |
| No duplicar pagos | G6, G7 |
| Registros con botones (gasto, combustible, mantenimiento, abono) y su efecto en reportes, horómetro y deudas | G15, G16 |
| Modo rápido y detallado, obra, historial por registro | G17 |
| Mostrar el estado real de la sincronización | G1, G4, G5, G12 |

- `tests/accesos.mjs`: personas con acceso limitado (A1 a A5): entrar con enlace, registrar, poner precio, quitar el acceso y ataques directos a la nube que deben ser rechazados.
- A7 y A8: avisos del creador (borrador, prioridad, ventana obligatoria, lectura sin señal, quién leyó, volver a pedir lectura, eliminar, segundo administrador y ataques directos a la nube). Las reglas de lectura están también en `tests/unit/avisos.test.ts`.
- Falta probar en un iPhone real.
