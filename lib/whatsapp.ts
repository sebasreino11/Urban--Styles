import "server-only";
import { env } from "@/lib/env";

/**
 * Envío de plantillas de WhatsApp con la Cloud API de Meta (HTTP, sin SDK).
 * Fuera de la ventana de 24 h solo se pueden enviar plantillas aprobadas; las
 * de este proyecto están en docs/whatsapp-plantillas.md.
 * Mismo contrato que sendEmail: nunca lanza por un envío fallido.
 */

/** Meta rechaza parámetros con saltos de línea, tabs o 4+ espacios seguidos. */
const clean = (v: string) => v.replace(/[\n\r\t]+/g, " ").replace(/ {2,}/g, " ").trim();

export async function sendWhatsAppTemplate(msg: {
  /** Número en E.164 (+573001234567). */
  to: string;
  template: string;
  bodyParams: string[];
  /** Sufijo de la URL del botón (el token de la cita). */
  buttonParam: string;
}) {
  const cfg = env.whatsapp();
  if (!cfg) return { ok: false as const, skipped: true, detail: "WhatsApp no configurado" };

  const res = await fetch(`https://graph.facebook.com/${cfg.apiVersion}/${cfg.phoneNumberId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: msg.to.replace(/^\+/, ""),
      type: "template",
      template: {
        name: msg.template,
        language: { code: cfg.templateLang },
        components: [
          { type: "body", parameters: msg.bodyParams.map((text) => ({ type: "text", text: clean(text) })) },
          { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: msg.buttonParam }] },
        ],
      },
    }),
  });
  if (!res.ok) return { ok: false as const, skipped: false, detail: `${res.status} ${await res.text()}` };
  return { ok: true as const };
}
