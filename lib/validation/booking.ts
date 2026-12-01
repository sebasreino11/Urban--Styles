import { z } from "zod";

/**
 * Esquemas de entrada de la reserva pública. Compartidos por la Server Action
 * del formulario web y por /api/v1 (y a futuro por el bot de WhatsApp).
 * La BD vuelve a validar todo; esto solo da mensajes claros al usuario.
 */

const uuid = z.guid({ message: "Identificador inválido" });
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida (YYYY-MM-DD)");

export const slotsQuerySchema = z.object({
  serviceId: uuid,
  barberId: uuid.nullable().default(null),
  date: isoDate,
});

export const daysQuerySchema = z.object({
  serviceId: uuid,
  barberId: uuid.nullable().default(null),
  from: isoDate,
  to: isoDate,
});

export const startsAtSchema = z.iso.datetime({ offset: true, message: "Horario inválido" });

/**
 * Normaliza un número de WhatsApp a E.164. Un celular colombiano de 10 dígitos
 * (3xx…) recibe el +57; con indicativo se acepta cualquier país.
 * Devuelve null si no parece un número válido.
 */
export function normalizeWhatsappPhone(raw: string): string | null {
  const v = raw.replace(/[\s\-().]/g, "");
  if (/^3\d{9}$/.test(v)) return `+57${v}`;
  if (/^573\d{9}$/.test(v)) return `+${v}`;
  if (/^\+[1-9]\d{7,14}$/.test(v)) return v;
  return null;
}

/**
 * `notifyEmail` / `notifyWhatsapp`: dónde recibe el cliente la confirmación.
 * Por defecto solo correo, así el staff y la API no tienen que enviarlos.
 * Con WhatsApp el teléfono es obligatorio y se guarda en E.164.
 */
export const bookingInputSchema = z.object({
  serviceId: uuid,
  barberId: uuid.nullable().default(null),
  startsAt: startsAtSchema,
  name: z
    .string()
    .trim()
    .min(2, "Escribe tu nombre")
    .max(80, "El nombre es muy largo"),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email({ message: "Escribe un correo válido" }))
    .refine((v) => v.length <= 120, "El correo es muy largo"),
  phone: z
    .string()
    .trim()
    .max(30)
    .nullish()
    .transform((v) => (v ? v : null)),
  notifyEmail: z.boolean().default(true),
  notifyWhatsapp: z.boolean().default(false),
})
  .superRefine((v, ctx) => {
    if (!v.notifyEmail && !v.notifyWhatsapp) {
      ctx.addIssue({ code: "custom", path: ["notify"], message: "Elige al menos una opción" });
    }
    if (v.notifyWhatsapp) {
      if (!v.phone) {
        ctx.addIssue({ code: "custom", path: ["phone"], message: "Escribe tu número de WhatsApp" });
      } else if (!normalizeWhatsappPhone(v.phone)) {
        ctx.addIssue({ code: "custom", path: ["phone"], message: "Número de WhatsApp inválido" });
      }
    }
  })
  .transform((v) => ({
    ...v,
    phone: v.notifyWhatsapp && v.phone ? normalizeWhatsappPhone(v.phone) : v.phone,
  }));

export type SlotsQuery = z.infer<typeof slotsQuerySchema>;
export type DaysQuery = z.infer<typeof daysQuerySchema>;
export type BookingInput = z.infer<typeof bookingInputSchema>;

export const cancelTokenSchema = z.string().regex(/^[0-9a-f]{64}$/, "Enlace inválido");
