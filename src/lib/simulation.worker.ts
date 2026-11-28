/**
 * Web Worker de la simulación en vivo: el motor (src/sim, con SimulationHost) avanza aquí, fuera del
 * hilo de la página, y la escena 3D y los paneles solo pintan las fotos que devuelve. Comlink
 * convierte las llamadas de src/lib/simulation-engine.ts en mensajes y las respuestas en promesas.
 */
import { expose } from "comlink";
import { SimulationHost } from "@/sim/host";

expose(new SimulationHost());
