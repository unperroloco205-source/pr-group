# Funciones pendientes y límites conocidos (versión 1.0)

1. **Sincronización en la nube entre celulares**: los registros ya tienen id único, versión y marca de "pendiente", pero no hay servidor todavía. Por ahora se combinan datos entre equipos con copias ("Combinar").
2. **Verificación de RUC en SUNAT**: solo se valida el dígito verificador sin Internet; la consulta en línea a SUNAT no está conectada.
3. **Notificaciones con la app cerrada**: en Android con la app instalada se intenta revisión en segundo plano, pero el sistema decide cuándo. En iPhone no está garantizado. Alternativa segura incluida: exportar las alarmas al calendario del celular (.ics).
4. **Permisos**: se aplican dentro de la app en cada equipo. Los datos guardados en el celular no están cifrados; el PIN protege el acceso a la app.
5. **Facturación electrónica SUNAT**: no incluida (solo se adjuntan comprobantes).
6. **Editar un abono**: se anula (queda en historial y papelera) y se registra de nuevo.
7. **Detalle de las secciones 1 a 12** del pedido original: se implementó según la descripción general; falta el texto completo del usuario para ajustar detalles.
