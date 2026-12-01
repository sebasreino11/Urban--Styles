import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Regresión: las notificaciones de cancelación y reprogramación embebían
 * `shop:barbershops(...)` en la consulta de appointments. Sin FK directa,
 * PostgREST respondía PGRST200 y el push al barbero se perdía sin dejar rastro.
 */

type Result = { data: unknown; error: { code?: string; message?: string } | null };

const selects: Record<string, string[]> = {};
const inserts: Record<string, unknown>[] = [];
let results: Record<string, Result>;
let whatsapp: Record<string, string> | null;

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({
  env: {
    siteUrl: () => "https://barberia.test",
    resendApiKey: () => "re_test",
    emailFrom: () => "Barbería <citas@barberia.test>",
    whatsapp: () => whatsapp,
  },
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const q = {
        select: (cols: string) => {
          (selects[table] ??= []).push(cols);
          return q;
        },
        eq: () => q,
        single: async () => results[table],
        maybeSingle: async () => results[table],
        insert: async (row: Record<string, unknown>) => {
          inserts.push(row);
          return { error: null };
        },
      };
      return q;
    },
  }),
}));

import { notifyBookingCancelled, notifyBookingCreated, notifyBookingRescheduled } from "@/lib/domain/notifications";
import type { Booking } from "@/lib/domain/types";

const SHOP = "00000000-0000-4000-a000-000000000001";
const APPT = "11111111-1111-4111-a111-111111111111";
const HOOK = "https://hooknotifier.com/123/clave";

const fetchMock = vi.fn();

beforeEach(() => {
  for (const k of Object.keys(selects)) delete selects[k];
  inserts.length = 0;
  whatsapp = {
    token: "wa_test",
    phoneNumberId: "555",
    apiVersion: "v23.0",
    templateLang: "es",
    templateConfirm: "confirmacion_cita",
    templateReschedule: "cita_reprogramada",
  };
  fetchMock.mockReset().mockImplementation(async () => new Response('{"status":"ok"}'));
  vi.stubGlobal("fetch", fetchMock);
  results = {
    appointments: {
      data: {
        barbershop_id: SHOP,
        barber_id: "b1",
        starts_at: "2026-10-27T20:00:00Z",
        service_name: "Corte",
        price_cop: 30000,
        barber: { display_name: "Camilo" },
        customer: { name: "Ana Pérez", email: "ana@example.com" },
      },
      error: null,
    },
    barbershops: {
      data: { name: "Urban Styles", address: "Calle 1", phone: null, timezone: "America/Bogota", cancel_notice_min: 120 },
      error: null,
    },
    barber_private: { data: { hook_url: HOOK }, error: null },
  };
});

const urls = () => fetchMock.mock.calls.map((c) => String(c[0]));

describe("notifyBookingCancelled", () => {
  it("envía el push al barbero y lo registra como enviado", async () => {
    await notifyBookingCancelled(SHOP, APPT);
    expect(urls()).toEqual([HOOK]);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).object).toMatch(/^Cita cancelada/);
    expect(inserts).toEqual([expect.objectContaining({ channel: "push", event: "booking_cancelled", status: "sent" })]);
  });

  it("no embebe barbershops en la consulta de la cita", async () => {
    await notifyBookingCancelled(SHOP, APPT);
    expect(selects.appointments.join()).not.toMatch(/barbershops\(/);
  });

  it("si la consulta falla, deja un registro 'failed' en vez de callar", async () => {
    results.appointments = { data: null, error: { code: "PGRST200", message: "Could not find a relationship" } };
    vi.spyOn(console, "error").mockImplementation(() => {});
    await notifyBookingCancelled(SHOP, APPT);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(inserts).toEqual([
      expect.objectContaining({
        barbershop_id: SHOP,
        event: "booking_cancelled",
        status: "failed",
        detail: expect.stringContaining("PGRST200"),
      }),
    ]);
  });
});

describe("notifyBookingRescheduled", () => {
  it("envía el push al barbero y el correo al cliente", async () => {
    await notifyBookingRescheduled(SHOP, APPT, "2026-10-27T15:00:00Z", "token-del-enlace");
    expect(urls()).toEqual(expect.arrayContaining([HOOK, "https://api.resend.com/emails"]));
    expect(inserts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ channel: "push", event: "booking_rescheduled", status: "sent" }),
        expect.objectContaining({ channel: "email", event: "booking_rescheduled", status: "sent" }),
      ]),
    );
    expect(selects.appointments.join()).not.toMatch(/barbershops\(/);
  });

  it("si la barbería no se puede leer, lo registra como 'failed'", async () => {
    results.barbershops = { data: null, error: { code: "PGRST116", message: "0 rows" } };
    vi.spyOn(console, "error").mockImplementation(() => {});
    await notifyBookingRescheduled(SHOP, APPT, "2026-10-27T15:00:00Z", "token-del-enlace");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(inserts).toEqual([
      expect.objectContaining({ event: "booking_rescheduled", status: "failed", detail: expect.stringContaining("PGRST116") }),
    ]);
  });
});

const WA = "https://graph.facebook.com/v23.0/555/messages";
const RESEND = "https://api.resend.com/emails";
const TOKEN = "a".repeat(64);

const booking = (over: Partial<Booking> = {}): Booking => ({
  appointment_id: APPT,
  barbershop_id: SHOP,
  shop_name: "Urban Styles",
  timezone: "America/Bogota",
  barber_id: "b1",
  barber_name: "Camilo",
  service_name: "Corte",
  price_cop: 30000,
  starts_at: "2026-10-27T20:00:00Z",
  ends_at: "2026-10-27T20:45:00Z",
  customer_name: "Ana Pérez",
  customer_email: "ana@example.com",
  customer_phone: "+573001234567",
  notify_email: true,
  notify_whatsapp: false,
  cancel_token: TOKEN,
  ...over,
});

const waBody = () => JSON.parse(fetchMock.mock.calls.find((c) => String(c[0]) === WA)![1].body);

describe("canal de confirmación elegido por el cliente", () => {
  it("solo correo: no se llama a WhatsApp", async () => {
    await notifyBookingCreated(booking());
    expect(urls()).toContain(RESEND);
    expect(urls()).not.toContain(WA);
  });

  it("solo WhatsApp: envía la plantilla con el enlace y no envía correo", async () => {
    await notifyBookingCreated(booking({ notify_email: false, notify_whatsapp: true }));
    expect(urls()).toContain(WA);
    expect(urls()).not.toContain(RESEND);

    const body = waBody();
    expect(body.to).toBe("573001234567");
    expect(body.template.name).toBe("confirmacion_cita");
    expect(body.template.language.code).toBe("es");
    const [text, button] = body.template.components;
    expect(text.parameters.map((p: { text: string }) => p.text)).toEqual([
      "Ana Pérez",
      "Urban Styles",
      expect.stringMatching(/27 de octubre.* a las /),
      "Camilo",
      "Corte",
    ]);
    expect(button).toMatchObject({ type: "button", sub_type: "url", parameters: [{ text: TOKEN }] });
    expect(inserts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ channel: "whatsapp", event: "booking_created", status: "sent" }),
      ]),
    );
    expect(inserts).not.toEqual(expect.arrayContaining([expect.objectContaining({ channel: "email" })]));
  });

  it("ambos: envía correo y WhatsApp, además del push al barbero", async () => {
    await notifyBookingCreated(booking({ notify_whatsapp: true }));
    expect(urls()).toEqual(expect.arrayContaining([WA, RESEND, HOOK]));
  });

  it("si Meta rechaza el mensaje queda 'failed' y lo demás sale igual", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      String(url) === WA ? new Response('{"error":{"code":132001}}', { status: 400 }) : new Response('{"status":"ok"}'),
    );
    await notifyBookingCreated(booking({ notify_whatsapp: true }));
    expect(inserts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ channel: "whatsapp", status: "failed", detail: expect.stringContaining("132001") }),
        expect.objectContaining({ channel: "email", status: "sent" }),
        expect.objectContaining({ channel: "push", status: "sent" }),
      ]),
    );
  });

  it("sin WhatsApp configurado se registra como 'skipped'", async () => {
    whatsapp = null;
    await notifyBookingCreated(booking({ notify_email: false, notify_whatsapp: true }));
    expect(urls()).not.toContain(WA);
    expect(inserts).toEqual(
      expect.arrayContaining([expect.objectContaining({ channel: "whatsapp", status: "skipped" })]),
    );
  });

  it("la reprogramación avisa por el canal guardado en la cita", async () => {
    const a = results.appointments.data as Record<string, unknown>;
    Object.assign(a, {
      notify_email: false,
      notify_whatsapp: true,
      customer: { name: "Ana Pérez", email: "ana@example.com", phone: "+573001234567" },
    });
    await notifyBookingRescheduled(SHOP, APPT, "2026-10-27T15:00:00Z", TOKEN);
    expect(urls()).toContain(WA);
    expect(urls()).not.toContain(RESEND);
    expect(waBody().template.name).toBe("cita_reprogramada");
    expect(inserts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ channel: "whatsapp", event: "booking_rescheduled", status: "sent" }),
      ]),
    );
  });
});
