/**
 * Lo que hace el worker de la «semana normal» (normal-week.worker.ts): validar la petición, que
 * llega por postMessage y TypeScript no comprueba, y simular la semana (src/sim/experiments.ts).
 */
import { type NormalWeekRun, runNormalWeek } from "@/sim/experiments";
import { workerRequestSchema } from "./reproduce-messages";

export const normalWeekApi = {
  /** Simula `days` días (7 por defecto) con la semilla dada. */
  run(request: unknown): NormalWeekRun {
    const { seed, days } = workerRequestSchema.parse(request);
    return runNormalWeek(seed, days);
  },
};

export type NormalWeekApi = typeof normalWeekApi;
