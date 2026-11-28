/**
 * Ayudas de las pruebas: Web Workers de mentira que hablan Comlink. Un MessageChannel hace de hilo
 * del worker: en un extremo se expone la API (como hace su fichero .worker.ts) y el otro es el que
 * recibe la página.
 */
import { type Endpoint, expose } from "comlink";
import { vi } from "vitest";
import type { WorkerLike } from "@/lib/reproduce";

type FakeWorker = WorkerLike & { terminate: ReturnType<typeof vi.fn> };

function channelWorker(api?: object): FakeWorker {
  const { port1, port2 } = new MessageChannel();
  if (api) expose(api, port1);
  return Object.assign(port2, {
    onerror: null,
    terminate: vi.fn(() => {
      port1.close();
      port2.close();
    }),
  });
}

/** Un worker que contesta con `api`. */
export const fakeWorker = (api: object): FakeWorker => channelWorker(api);

/** Un worker que no llega a arrancar: avisa del error y nunca contesta. */
export function brokenWorker(message: string): FakeWorker {
  const worker = channelWorker();
  queueMicrotask(() => worker.onerror?.({ message } as ErrorEvent));
  return worker;
}

/** Un extremo de un MessageChannel cuyo otro extremo expone `api` (para connectSimEngine). */
export function channelTo(api: object): Endpoint {
  const { port1, port2 } = new MessageChannel();
  expose(api, port1);
  return port2;
}
