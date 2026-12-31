# P&R GROUP

Aplicación web instalable (PWA) para administrar una empresa de transporte y alquiler de volquetes.
Funciona **sin Internet**: todos los datos se guardan en el propio celular o computadora (IndexedDB).

**Abrir / instalar:** https://unperroloco205-source.github.io/pr-group/

## Instalación en el celular

1. Abre el enlace en **Chrome** (Android) o **Safari** (iPhone) con Internet, una sola vez.
2. Android: menú ⋮ → **Instalar aplicación** (o "Agregar a pantalla principal").
   iPhone: botón **Compartir** → **Agregar a inicio**.
3. Computadora: Chrome o Edge → icono de instalar en la barra de direcciones.
4. La primera vez creas tu usuario administrador y tu PIN. La unidad **HOWO 01** se crea sola.
5. Desde ese momento la app abre y trabaja sin Internet.

> Los datos viven en el equipo donde los registras. Exporta una **copia de seguridad** cada semana
> (Más → Copias de seguridad) y guárdala fuera del celular (Drive, correo, WhatsApp a ti mismo).

## Módulos

| Módulo | Qué hace |
|---|---|
| Inicio | «Te deben», vencido y por vencer; barra «Pregúntale al asistente»; botones grandes de colores; alarmas, alertas de flota, alquileres en curso y resumen del mes |
| Diseño (v2.0) | Estilo holograma celeste con modo oscuro por defecto (botón sol/luna para modo claro); volquete HOWO en holograma con circulina girando; logo P&R GROUP INVERSIONES Y SERVICIOS S.A.C.; tipografía Montserrat |
| Acceso | PIN con puntos que se iluminan; al acertar muestra «Código verificado · Bienvenido»; si falla, la tarjeta tiembla |
| Rápido / Detallado | Arriba de cada formulario. Rápido muestra lo esencial con botones y valores ya usados; Detallado muestra todo. Se recuerda en cada equipo |
| Historial de cambios | Dentro de cada registro: quién cambió qué, cuándo, antes y después |
| Vista previa | Todo registro se revisa antes de guardar: Editar o Confirmar. El aviso dice si quedó solo en este equipo o si la nube ya lo confirmó. Lo que se deja a medias queda como borrador |
| Estado de tus registros | Letrero del encabezado: qué falta subir, errores de cada registro, reintentar, borradores y cambios hechos en dos equipos que necesitan una decisión |
| Repetir viaje | Botón ↻ en cada viaje, en Inicio (último viaje) y en el detalle: confirma y guarda con la fecha y hora actual; avisa si se guardó sin Internet |
| Botón + (abajo al centro) | Registro rápido: viaje, alquiler, abono, cotización, combustible, gasto, horómetro, checklist, cliente, mantenimiento |
| Asistente | Chat sin Internet: pregunta «¿cuántos viajes hice esta semana?», «¿quién me debe?», «¿cuánto gasté en llantas este mes?», «último viaje de la HOWO 02»… y responde con los datos guardados; toca un resultado para abrirlo |
| Fecha y hora | Viajes, alquileres (inicio y fin), abonos, combustible, mantenimiento, horómetro, gastos, checklist e incidencias guardan fecha y hora; cada registro muestra quién lo hizo y cuándo |
| Cierre del día | Viajes › Cierre del día (o desde Inicio): total de viajes, monto y por cobrar del día, por cliente y por unidad; enviar el resumen por WhatsApp al cliente o a un socio; **reprogramar de una vez la deuda de todos los viajes del día** (todos los clientes o uno) |
| Viajes | Lista agrupada por día con su suma. Registro rápido: «Repetir un viaje frecuente» (un toque llena todo), al elegir cliente se copian ruta, material y precio de su último viaje, botones − / + para el N° de viajes, «Guardar y otro» y «Repetir este viaje». Fecha y hora, unidad, cliente, obra, origen/destino, material, cantidad, precio; a crédito crea la cuenta por cobrar, al contado queda cobrado |
| Alquileres | Por hora/día/semana/mes/personalizado; horas por horómetro; "en curso" no genera deuda hasta finalizar |
| Cotizaciones | Correlativo COT-AAAA-0001, vigencia, descuentos (S/ o %), costos adicionales, IGV opcional, PDF con logo, WhatsApp (wa.me), compartir PDF, estados, historial, editar, duplicar, convertir en viaje o alquiler |
| Cuentas por cobrar | Importe, abonos, saldo, estados (pendiente, por vencer, vencida, pago parcial, pagada, reprogramada), comprobantes, historial, reprogramar, WhatsApp, alarmas −3/0/+1/+3/+7/+15 días y personalizadas, exportar alarmas al calendario (.ics) |
| Clientes | RUC con validación de dígito verificador, WhatsApp, días de crédito, saldo |
| Flota | Varias unidades (HOWO 01, HOWO 02…), ficha con rentabilidad, filtro global por unidad |
| Combustible | Galones, precio, horómetro, sobrante en tanque, consumo gal/h |
| Mantenimiento | Preventivo/correctivo, horómetro, costo, planes con alertas por horas o días |
| Horómetro | Lecturas; se actualiza también desde viajes, alquileres, combustible, mantenimiento y checklist |
| Documentos | Expediente por unidad (SOAT, revisión técnica, tarjeta, seguros, contratos, facturas, fotos…), vencimientos con alerta 30 días antes |
| Checklist e incidencias | 12 puntos (correcto/observación/defectuoso) con fotos; los defectuosos crean incidencias; incidencia → orden de mantenimiento |
| Gastos | Por unidad o generales, categorías, comprobante |
| Reportes | Filtros fecha/cliente/unidad/obra/categoría; ingresos, cobros, deudas, gastos, combustible, mantenimientos, viajes, horas y costo por hora, rentabilidad por cliente/alquiler/unidad, utilidad mensual; PDF, Excel y CSV |
| Usuarios | Administrador principal, segundo usuario, operadores limitados por unidad y función (sin ver importes) |
| Seguridad | PIN por usuario, bloqueo a los 5 min, historial de cambios, papelera con recuperación, copias y restauración |

## Desarrollo

```bash
npm ci
npm run dev        # desarrollo
npm run build      # compila en dist/
npm run preview    # sirve dist/ en http://localhost:4173
npm run test:e2e   # 23 pruebas reales en Chrome (requiere preview corriendo)
```

Tecnologías: React 19, TypeScript, Vite, Dexie.js (IndexedDB), Workbox (service worker), jsPDF, SheetJS.

Cada registro tiene id único (UUID), `createdAt/updatedAt`, `version`, `deviceId`, `sync: pendiente` y borrado lógico (`deletedAt`),
que permiten sincronizar equipos sin duplicados. El id es también el id en Firestore: reenviar un registro nunca crea otro.
`src/logic/merge.ts` compara lo que cambió cada equipo desde la última vez que se vieron; los choques de importes o identidad quedan en la tabla `conflicts` hasta que alguien decide.
Orden de subida: usuarios, unidades, clientes y después cada viaje junto con su deuda y su pago.

Pruebas (la app con `npm run build` y `npm run preview`; las de sincronización, además, con `npm run emulador`, que requiere Java):

```bash
npm test                 # cálculos, copias y permisos (base en memoria)
npm run test:e2e         # recorrido completo en Chrome
npm run test:sync        # celular y PC contra el emulador de Firebase, nunca la base real
npm run test:regresion   # errores graves ya corregidos, con varios equipos
npm run test:accesos     # personas con acceso limitado y lo que la nube les niega
npm run test:registro    # cliente rápido, vista previa, sin conexión, conflictos y pagos repetidos
```

Publicación (`.github/workflows/deploy.yml`): cada `push` a `main` corre todas las pruebas y, **solo si pasan**, publica en la rama `gh-pages` (GitHub Pages) y deja una etiqueta `publicada-AAAAMMDD-HHMM-commit`. En los pull requests se prueba sin publicar.

Volver a una versión anterior: en GitHub, Actions → «Verificar y publicar» → Run workflow (rama `main`) y escribir la etiqueta `publicada-…` o el commit. No cambia los datos de los equipos ni de la nube.
