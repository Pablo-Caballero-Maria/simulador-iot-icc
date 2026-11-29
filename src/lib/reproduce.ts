/**
 * Repetir en el navegador la «semana normal» de la memoria con otra semilla: la simulación corre en
 * un Web Worker (normal-week.worker.ts), al que se llama con Comlink, y TanStack Query guarda cada
 * resultado por semilla, así que volver a la página no la repite. Si nadie espera ya el resultado
 * (se sale de la página), el worker se detiene.
 */
import { queryOptions } from "@tanstack/react-query";
import { type Endpoint, wrap } from "comlink";
import type { NormalWeekRun } from "@/sim/experiments";
import type { NormalWeekApi } from "./normal-week-api";
import { type WorkerRequest, normalWeekRunSchema } from "./reproduce-messages";

/** Primera semilla que se ofrece: la memoria usa de la 1 a la 5. */
export const FIRST_NEW_SEED = 6;

/** Lo que se necesita de un worker: hablarle, cerrarlo y enterarse de si falla al arrancar. */
export type WorkerLike = Endpoint &
  Pick<Worker, "terminate"> & { onerror: ((event: ErrorEvent) => void) | null };

export interface RunOptions {
  signal?: AbortSignal;
  /** Crea el worker (en las pruebas, uno falso). */
  createWorker?: () => WorkerLike;
}

const createNormalWeekWorker = (): WorkerLike =>
  new Worker(new URL("./normal-week.worker.ts", import.meta.url), { type: "module", name: "semana-normal" });

const asError = (error: unknown) => (error instanceof Error ? error : new Error(String(error)));

/** Ejecuta la simulación en un worker nuevo y lo cierra al acabar, al fallar o al cancelarse. */
export function runInWorker(
  request: WorkerRequest,
  { signal, createWorker = createNormalWeekWorker }: RunOptions = {},
): Promise<NormalWeekRun> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const worker = createWorker();
    let settled = false;
    const settle = (outcome: () => void) => {
      if (settled) return;
      settled = true;
      worker.terminate();
      signal?.removeEventListener("abort", abort);
      outcome();
    };
    const abort = () => settle(() => reject(signal?.reason));
    signal?.addEventListener("abort", abort, { once: true });
    // Un worker que no llega a arrancar (o se cae) no contesta: su error llega aquí.
    worker.onerror = (event) => settle(() => reject(new Error(event.message || "La simulación falló.")));
    wrap<NormalWeekApi>(worker)
      .run(request)
      .then(
        (run) => {
          const checked = normalWeekRunSchema.safeParse(run);
          settle(() =>
            checked.success
              ? resolve(checked.data)
              : reject(new Error("El worker devolvió un resultado inesperado.")),
          );
        },
        (error: unknown) => settle(() => reject(asError(error))),
      );
  });
}

/** La semana normal con una semilla: se calcula una vez y no caduca (es determinista). */
export const normalWeekQuery = (seed: number, options: Omit<RunOptions, "signal"> = {}) =>
  queryOptions({
    queryKey: ["semana-normal", seed],
    queryFn: ({ signal }) => runInWorker({ seed }, { ...options, signal }),
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  });
