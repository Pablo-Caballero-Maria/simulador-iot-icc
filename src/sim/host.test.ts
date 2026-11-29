import { describe, expect, it } from "vitest";
import { connectSimEngine, simEngine } from "@/lib/simulation-engine";
import { channelTo } from "@/test/fake-worker";
import { MINUTE } from "./core/time";
import { SimulationHost } from "./host";
import { DEFAULT_PARAMS } from "./params";

describe("SimulationHost (la simulación del worker)", () => {
  it("carga un escenario y devuelve fotos en datos planos", () => {
    const host = new SimulationHost();
    expect(() => host.step(1, 10)).toThrow("No hay ninguna simulación");
    const frame = host.load("vt", DEFAULT_PARAMS);
    expect(frame.advanced).toBe(0);
    expect(frame.details?.snapshot.clock).toMatch(/\d/);
    expect(frame.narrations.at(-1)?.title).toMatch(/Escenario: Taquicardia ventricular/);
    expect(frame.view.patient.position).toEqual({ x: expect.any(Number), z: expect.any(Number) });
    // Lo que cruza al hilo de la página: sin clases ni funciones.
    expect(structuredClone(frame)).toEqual(frame);
  });

  it("avanza lo pedido, o lo que quepa en el presupuesto de cálculo", () => {
    const host = new SimulationHost();
    const start = host.load("normal", DEFAULT_PARAMS).view.now;
    const full = host.step(MINUTE, 60_000);
    expect(full.advanced).toBe(MINUTE);
    expect(full.view.now).toBeCloseTo(start + MINUTE);
    expect(full.details).toBeUndefined();
    // Un reloj que avanza 10 ms en cada consulta: con 25 ms de presupuesto caben dos pasos de 10 min.
    let clock = 0;
    const capped = host.step(6 * 3600, 25, true, () => (clock += 10));
    expect(capped.advanced).toBe(20 * MINUTE);
    expect(capped.details).toBeDefined();
  });

  it("solo manda los mensajes y explicaciones nuevos", () => {
    const host = new SimulationHost();
    host.load("normal", DEFAULT_PARAMS);
    const first = host.step(30 * MINUTE, 60_000);
    const second = host.step(30 * MINUTE, 60_000);
    const ids = [...first.transmissions, ...second.transmissions].map((t) => t.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
    expect(second.transmissions.every((t) => t.id > Math.max(...first.transmissions.map((x) => x.id)))).toBe(
      true,
    );
  });

  it("aplica lo que hace el usuario: un ataque, el modo manual, atender una alerta", () => {
    const host = new SimulationHost();
    host.load("normal", DEFAULT_PARAMS);
    host.run({ kind: "attack", attack: "forged" });
    const after = host.step(5 * MINUTE, 60_000, true);
    expect(after.details!.orders.some((o) => o.status === "rechazada")).toBe(true);

    expect(host.setParam("staff", "mode", "manual", 5).details!.params.staff.mode).toBe("manual");
    host.run({ kind: "rhythm", rhythm: "vt", durationS: 180, hr: 182 });
    const alert = host.step(2 * MINUTE, 60_000, true).details!.alerts.find((a) => a.code === "vt")!;
    expect(alert.status).toBe("open");
    const acked = host.run({ kind: "acknowledge", alertId: alert.id });
    expect(acked.details!.alerts.find((a) => a.id === alert.id)!.ackBy).toBe("Usuario (consola)");
    expect(acked.view.ambulance.phase).toBe("outbound");
    expect(acked.details!.pending).toBe(0);
  });

  it("contesta a la página a través de Comlink", async () => {
    connectSimEngine(() => channelTo(new SimulationHost()));
    const frame = await simEngine().load("attack", DEFAULT_PARAMS);
    expect(frame.view.now).toBeGreaterThan(0);
    const next = await simEngine().step(MINUTE, 60_000, true);
    expect(next.view.now).toBeCloseTo(frame.view.now + MINUTE);
    await expect(simEngine().run({ kind: "sign", orderId: "no-existe" })).resolves.toBeDefined();
    connectSimEngine();
  });
});
