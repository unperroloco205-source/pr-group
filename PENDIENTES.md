# Funciones pendientes y límites conocidos (versión 1.2)

1. **Sincronización en la nube**: si dos equipos cambian datos distintos del mismo registro, se conservan los dos cambios. Si cambian el mismo importe o dato de identidad, sigue valiendo el de la nube y el administrador elige en «Estado de tus registros» (letrero del encabezado). En los demás datos (notas, obra, dirección) queda el más reciente y el otro se anota en Historial.
   - **iPhone** no deja sincronizar con la app cerrada: se envía al abrirla.
   - **Clientes repetidos**: la app avisa del posible repetido, pero no tiene una herramienta para unir dos clientes en uno.
2. **Verificación de RUC en SUNAT**: solo se valida el dígito verificador sin Internet; la consulta en línea a SUNAT no está conectada.
3. **Notificaciones con la app cerrada**: en Android con la app instalada se intenta revisión en segundo plano, pero el sistema decide cuándo. En iPhone no está garantizado. Alternativa segura incluida: exportar las alarmas al calendario del celular (.ics).
4. **Permisos**: las personas con acceso propio (Más → Accesos) reciben solo lo permitido y la nube también lo hace respetar. Los usuarios con PIN creados en un equipo conectado a la cuenta de la empresa siguen limitados solo por la pantalla.
   - Lo que registra una persona invitada llega cuando el dueño abre su app con Internet.
   - Al quitar un acceso, los datos se borran de ese celular la próxima vez que abra la app con Internet.
   - Quien entra con su número de celular no puede recuperar la contraseña: necesita un enlace nuevo. Los datos guardados en el celular no están cifrados; el PIN protege el acceso a la app.
5. **Facturación electrónica SUNAT**: no incluida (solo se adjuntan comprobantes).
6. **Editar un abono**: se anula (queda en historial y papelera) y se registra de nuevo.
7. **Detalle de las secciones 1 a 12** del pedido original: se implementó según la descripción general; falta el texto completo del usuario para ajustar detalles.
8. **Asistente (chat)**: funciona sin Internet y solo con los datos guardados en el celular. Entiende preguntas sencillas en español sobre viajes, gastos, combustible, deudas, cobros, alquileres, mantenimientos, documentos, cotizaciones, horómetro y utilidad, con periodos como «hoy», «ayer», «esta semana», «este mes», «mes pasado», «marzo» o «del 01/12 al 15/12», y por unidad o cliente. No es una inteligencia artificial en la nube: preguntas muy libres o con varias condiciones a la vez pueden no entenderse; en ese caso responde con ejemplos de lo que sí sabe contestar. No registra datos, solo consulta.
9. **WhatsApp en iPhone**: el botón abre WhatsApp con el mensaje listo. El PDF no se puede adjuntar automáticamente por el enlace de WhatsApp (límite de WhatsApp); para mandar el PDF usa «Compartir PDF» y elige WhatsApp. Si el cliente no tiene número guardado, WhatsApp pide elegir el contacto.
10. **Registros antiguos sin hora**: los viajes y movimientos creados antes de la versión 1.1 se muestran solo con la fecha. Desde la 1.1 todos piden fecha y hora (la hora se llena sola con la hora actual).
11. **Juntar los viajes de un día en una sola deuda**: el cierre del día suma y reprograma todas las deudas del día juntas, pero cada viaje sigue siendo su propia deuda (los abonos se registran en cada una). Unirlas en una sola factura o deuda por cliente es una mejora posible.
12. **Aviso automático al final del día**: no hay un recordatorio a una hora fija para hacer el cierre; se entra desde Inicio («Cierre del día») o desde Viajes.
13. **Reportes diario y semanal**: se generan al abrirlos (Más → Reportes), no se envían solos. La hora de inicio es la del primer registro del día y el horómetro inicial es la lectura anotada al empezar; si no se anotó, se usa la última anterior. Si falta el sobrante del tanque, el consumo sale «Sin dato» en vez de inventarse.
14. **Alquileres en curso**: suman como ingreso recién al finalizarlos, igual que su deuda.
