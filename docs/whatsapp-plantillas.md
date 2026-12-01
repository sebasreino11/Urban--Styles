# Confirmación por WhatsApp

El cliente elige al reservar si quiere la confirmación por correo, por WhatsApp o por ambos. Los mensajes de WhatsApp salen por la **Cloud API de Meta** usando plantillas aprobadas. Mientras `WHATSAPP_TOKEN` o `WHATSAPP_PHONE_NUMBER_ID` estén vacías, la casilla de WhatsApp no aparece y todo funciona solo con correo.

## 1. Cuenta en Meta (la hace el dueño)

1. Crear el portafolio comercial en [business.facebook.com](https://business.facebook.com).
2. En [developers.facebook.com](https://developers.facebook.com) crear una app de tipo **Business** y añadir el producto **WhatsApp**.
3. Registrar el número de la barbería (uno nuevo, o el actual de WhatsApp Business en modo coexistencia).
4. Añadir un método de pago a la cuenta de WhatsApp Business.
5. Crear un **usuario del sistema** con un token permanente y el permiso `whatsapp_business_messaging`.
6. Copiar el token y el **Phone number ID** (WhatsApp › API Setup). El ID no es el número de teléfono.

## 2. Plantillas

Crear las dos en WhatsApp Manager › Plantillas de mensajes, con categoría **Utilidad** e idioma **Español (`es`)**. Si se crean en otra variante (por ejemplo `es_CO`), poner ese código en `WHATSAPP_TEMPLATE_LANG`.

El texto no debe llevar promociones: si Meta la reclasifica como Marketing, cada mensaje cuesta mucho más.

### `confirmacion_cita`

Cuerpo:

```
Hola {{1}}, tu cita en {{2}} quedó confirmada para el {{3}} con {{4}} ({{5}}). Si necesitas cancelar o cambiar la hora, usa el botón.
```

### `cita_reprogramada`

Cuerpo:

```
Hola {{1}}, tu cita en {{2}} fue reprogramada para el {{3}} con {{4}} ({{5}}). Si necesitas cancelarla, usa el botón.
```

### En ambas

| Variable | Contenido | Ejemplo para la revisión |
|---|---|---|
| `{{1}}` | Nombre del cliente | Andrés |
| `{{2}}` | Nombre de la barbería | D Barbershop Urban Styles |
| `{{3}}` | Fecha y hora | sábado, 14 de noviembre a las 10:30 a. m. |
| `{{4}}` | Barbero | Carlos |
| `{{5}}` | Servicio | Corte + barba |

Botón: tipo **Visitar sitio web**, texto `Gestionar cita`, URL **dinámica** `https://dbarbershopurbanstyles.com/cita/{{1}}`. El sistema rellena el final de la URL con el enlace privado de la cita.

## 3. Variables

| Variable | Valor |
|---|---|
| `WHATSAPP_TOKEN` | Token del usuario del sistema (**secreta**) |
| `WHATSAPP_PHONE_NUMBER_ID` | Phone number ID |
| `WHATSAPP_API_VERSION` | Opcional, por defecto `v23.0` |
| `WHATSAPP_TEMPLATE_LANG` | Opcional, por defecto `es` |
| `WHATSAPP_TEMPLATE_CONFIRM` | Opcional, por defecto `confirmacion_cita` |
| `WHATSAPP_TEMPLATE_RESCHEDULE` | Opcional, por defecto `cita_reprogramada` |

En producción:

```bash
npm run db:push                                  # primero la migración de canales
npx wrangler secret put WHATSAPP_TOKEN
npx wrangler secret put WHATSAPP_PHONE_NUMBER_ID
npm run deploy
```

La migración va **antes** del despliegue: el código nuevo llama a `book_appointment` con los parámetros de canal.

## 4. Probar

Meta da un número de prueba gratis que solo escribe a destinatarios registrados (hasta 5). Con sus credenciales en `.env.local`:

1. Reservar marcando solo WhatsApp, solo correo y ambos.
2. Abrir el botón del mensaje: debe llevar a `/cita/<token>`.
3. Reprogramar desde ese enlace: llega `cita_reprogramada`.

Cada envío queda en `notification_log` con `channel = 'whatsapp'` y, si falla, la respuesta de Meta en `detail`:

```sql
select created_at, event, status, detail
from notification_log
where channel = 'whatsapp'
order by created_at desc
limit 20;
```
