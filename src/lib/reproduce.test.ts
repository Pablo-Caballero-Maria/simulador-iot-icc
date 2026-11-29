import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { runNormalWeek } from "@/sim/experiments";
import { brokenWorker, fakeWorker } from "@/test/fake-worker";
import { normalWeekApi } from "./normal-week-api";
import { normalWeekQuery, runInWorker } from "./reproduce";
import { workerRequestSchema } from "./reproduce-messages";

const run = runNormalWeek(6, 1);

describe("runInWorker (Comlink)", () => {
  it("pide la semana al worker, valida el resultado y cierra el worker", async () => {
    const api = { run: vi.fn(() => run) };
    const worker = fakeWorker(api);
    await expect(runInWorker({ seed: 6 }, { createWorker: () => worker })).resolves.toEqual(run);
    expect(api.run).toHaveBeenCalledWith({ seed: 6 });
    expect(worker.terminate).toHaveBeenCalled();
  });

  it("falla con el error del worker, con un resultado inesperado o si el worker no arranca", async () => {
    const failing = fakeWorker({
      run: () => {
        throw new Error("sin memoria");
      },
    });
    await expect(runInWorker({ seed: 6 }, { createWorker: () => failing })).rejects.toThrow("sin memoria");
    expect(failing.terminate).toHaveBeenCalled();
    const odd = fakeWorker({ run: () => ({ ...run, accuracy: 7 }) });
    await expect(runInWorker({ seed: 6 }, { createWorker: () => odd })).rejects.toThrow(
      "resultado inesperado",
    );
    const broken = brokenWorker("Uncaught SyntaxError");
    await expect(runInWorker({ seed: 6 }, { createWorker: () => broken })).rejects.toThrow(
      "Uncaught SyntaxError",
    );
    expect(broken.terminate).toHaveBeenCalled();
  });

  it("se cancela y cierra el worker si nadie espera ya el resultado", async () => {
    const worker = fakeWorker({ run: () => new Promise(() => {}) });
    const controller = new AbortController();
    const pending = runInWorker({ seed: 6 }, { signal: controller.signal, createWorker: () => worker });
    controller.abort(new Error("cancelada"));
    await expect(pending).rejects.toThrow("cancelada");
    expect(worker.terminate).toHaveBeenCalled();
    const create = vi.fn();
    await expect(
      runInWorker({ seed: 6 }, { signal: controller.signal, createWorker: create }),
    ).rejects.toThrow("cancelada");
    expect(create).not.toHaveBeenCalled();
  });
});

describe("normalWeekQuery", () => {
  it("guarda cada semilla una vez", async () => {
    const createWorker = vi.fn(() => fakeWorker({ run: () => run }));
    const client = new QueryClient();
    await client.fetchQuery(normalWeekQuery(6, { createWorker }));
    await client.fetchQuery(normalWeekQuery(6, { createWorker }));
    expect(createWorker).toHaveBeenCalledOnce();
    expect(client.getQueryData(["semana-normal", 6])).toEqual(run);
  });
});

describe("el worker de la semana normal", () => {
  it("valida la petición (7 días por defecto) antes de simular", () => {
    expect(workerRequestSchema.parse({ seed: 6 })).toEqual({ seed: 6, days: 7 });
    expect(workerRequestSchema.safeParse({ seed: -1 }).success).toBe(false);
    expect(() => normalWeekApi.run({ seed: "seis" })).toThrow();
    expect(normalWeekApi.run({ seed: 6, days: 1 })).toEqual(run);
  });
});
