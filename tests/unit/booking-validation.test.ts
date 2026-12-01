import { describe, expect, it } from "vitest";
import { bookingInputSchema, normalizeWhatsappPhone } from "@/lib/validation/booking";

const base = {
  serviceId: "00000000-0000-4000-b000-000000000001",
  barberId: null,
  startsAt: "2026-11-17T15:00:00.000Z",
  name: "Ana Pérez",
  email: "Ana@Example.com",
};

const issues = (input: unknown) => {
  const r = bookingInputSchema.safeParse(input);
  return r.success ? [] : r.error.issues.map((i) => `${String(i.path[0])}: ${i.message}`);
};

describe("normalizeWhatsappPhone", () => {
  it("antepone +57 a un celular colombiano de 10 dígitos", () => {
    expect(normalizeWhatsappPhone("300 123 4567")).toBe("+573001234567");
    expect(normalizeWhatsappPhone("(300) 123-4567")).toBe("+573001234567");
  });

  it("acepta el indicativo ya escrito, con o sin +", () => {
    expect(normalizeWhatsappPhone("+57 300 123 4567")).toBe("+573001234567");
    expect(normalizeWhatsappPhone("573001234567")).toBe("+573001234567");
    expect(normalizeWhatsappPhone("+1 415 555 2671")).toBe("+14155552671");
  });

  it("rechaza lo que no es un celular", () => {
    for (const v of ["", "12345", "6012345678", "300123456", "30012345678", "abc3001234567", "+0123456789"]) {
      expect(normalizeWhatsappPhone(v), v).toBeNull();
    }
  });
});

describe("bookingInputSchema · canales de confirmación", () => {
  it("por defecto solo correo, y el teléfono sigue siendo libre (staff y API)", () => {
    const r = bookingInputSchema.parse({ ...base, phone: "fijo 601 234" });
    expect(r).toMatchObject({ notifyEmail: true, notifyWhatsapp: false, phone: "fijo 601 234", email: "ana@example.com" });
    expect(bookingInputSchema.parse(base).phone).toBeNull();
  });

  it("con WhatsApp guarda el teléfono en E.164", () => {
    const r = bookingInputSchema.parse({ ...base, notifyEmail: false, notifyWhatsapp: true, phone: "300 123 4567" });
    expect(r).toMatchObject({ notifyEmail: false, notifyWhatsapp: true, phone: "+573001234567" });
  });

  it("WhatsApp sin teléfono o con uno inválido es un error del campo teléfono", () => {
    expect(issues({ ...base, notifyWhatsapp: true })).toEqual(["phone: Escribe tu número de WhatsApp"]);
    expect(issues({ ...base, notifyWhatsapp: true, phone: "12345" })).toEqual(["phone: Número de WhatsApp inválido"]);
  });

  it("exige al menos un canal", () => {
    expect(issues({ ...base, notifyEmail: false, notifyWhatsapp: false })).toEqual(["notify: Elige al menos una opción"]);
  });
});
