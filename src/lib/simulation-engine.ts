/**
 * El lado de la página del worker de la simulación (simulation.worker.ts): se arranca la primera vez
 * que hace falta y dura toda la visita. Cada llamada devuelve una promesa (Comlink).
 */
import { type Endpoint, type Remote, wrap } from "comlink";
import type { SimulationHost } from "@/sim/host";

export type SimEngine = Remote<SimulationHost>;

const spawn = (): Endpoint =>
  new Worker(new URL("./simulation.worker.ts", import.meta.url), { type: "module", name: "simulacion" });

let createEndpoint: () => Endpoint = spawn;
let engine: SimEngine | null = null;

/** El worker de la simulación, arrancado al primer uso. */
export const simEngine = (): SimEngine => (engine ??= wrap<SimulationHost>(createEndpoint()));

/**
 * Pruebas: hablar con lo que devuelva `factory` (un extremo de un MessageChannel cuyo otro extremo
 * expone un SimulationHost) en lugar de con un worker; sin `factory`, con el de verdad.
 */
export function connectSimEngine(factory: () => Endpoint = spawn): void {
  createEndpoint = factory;
  engine = null;
}
