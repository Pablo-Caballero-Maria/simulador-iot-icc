"use client";
/**
 * Estado de la interfaz (zustand) y el bucle que mueve la simulación.
 *
 * El motor (src/sim) corre en un Web Worker (simulation-engine.ts, con Comlink): aquí solo se le pide
 * en cada fotograma que avance lo que toca según la velocidad elegida, y se guarda la «foto» que
 * devuelve (src/sim/host.ts): la de la escena en cada fotograma y la de los paneles unas ocho veces
 * por segundo. Así la simulación, que a velocidades altas pide decenas de milisegundos por
 * fotograma, nunca bloquea la página ni la escena 3D.
 */
import { create } from "zustand";
import type { SimDetails, SimFrame, SimCommand, SimView } from "@/sim/host";
import { DEFAULT_PARAMS, type SimParams, cloneParams } from "@/sim/params";
import { type ScenarioId, getScenario, scenarioParams } from "@/sim/scenarios";
import type { SimSnapshot } from "@/sim/simulation";
import type { Narration, NodeId, Transmission } from "@/sim/types";
import { simEngine } from "./simulation-engine";

/** Velocidades disponibles (× tiempo real). */
export const SPEEDS = [1, 5, 30, 300, 3600, 21600] as const;

export const SPEED_LABELS: Record<number, string> = {
  1: "1×",
  5: "5×",
  30: "30×",
  300: "5 min/s",
  3600: "1 h/s",
  21600: "6 h/s",
};

/** Paquete que se anima en la escena 3D (con duración en tiempo real). */
export interface VisualPacket {
  id: number;
  tx: Transmission;
  /** Instante real (performance.now) de inicio y duración de la animación, ms. */
  start: number;
  duration: number;
}

export type CameraPreset = "general" | "casa" | "paciente" | "red" | "hospital";

/** Paneles de información que se abren bajo demanda. */
export type PanelId = "explicacion" | "parametros" | "acciones" | "estadisticas" | "mensajes" | "consola";

const MAX_NARRATIONS = 120;
const MAX_LOG = 150;
/** Cálculo máximo del worker por paso: con él, la velocidad efectiva baja si la CPU no da abasto. */
const STEP_BUDGET_MS = 25;
/** Cada cuánto se piden los datos de los paneles, ms. */
const DETAILS_EVERY_MS = 125;

interface SimState {
  /** Lo que pinta la escena, del último paso (null hasta que el escenario está listo). */
  view: SimView | null;
  snapshot: SimSnapshot | null;
  /** Alertas, órdenes, gráficas y parámetros efectivos, para los paneles. */
  details: SimDetails | null;
  narrations: Narration[];
  log: Transmission[];
  playing: boolean;
  speed: number;
  /** Velocidad que realmente se consigue (si la CPU no da abasto, es menor). */
  effectiveSpeed: number;
  scenarioId: ScenarioId;
  baseParams: SimParams;
  selectedNode: NodeId | null;
  cameraPreset: CameraPreset;
  /** Panel lateral abierto (solo uno a la vez) o ninguno. */
  panel: PanelId | null;
  /** Sube con cada escenario cargado: las respuestas de uno anterior se descartan. */
  version: number;
  // Acciones
  load: (scenarioId: ScenarioId, base?: SimParams) => Promise<void>;
  setPlaying: (playing: boolean) => void;
  setSpeed: (speed: number) => void;
  setParam: (group: keyof SimParams, key: string, value: unknown, restart?: boolean) => Promise<void>;
  /** Provoca algo desde los paneles (una arritmia, un ataque, atender una alerta…). */
  run: (command: SimCommand) => Promise<void>;
  selectNode: (node: NodeId | null) => void;
  setCameraPreset: (preset: CameraPreset) => void;
  /** Abre un panel; si ya estaba abierto, lo cierra. */
  togglePanel: (panel: PanelId | null) => void;
  /** Guarda una foto del worker (`fresh`: la primera de un escenario). */
  applyFrame: (frame: SimFrame, fresh?: boolean) => void;
}

/** Parámetros que exigen reiniciar la simulación al cambiarlos. */
const RESTART_KEYS = new Set([
  "wearable.mode",
  "wearable.batteryCapacityMah",
  "wearable.batteryHealth",
  "wearable.initialSocPct",
  "wearable.dailyStrip",
  "station.stationId",
  "station.rawUploadPeriodS",
]);

export function needsRestart(group: string, key: string): boolean {
  return RESTART_KEYS.has(`${group}.${key}`);
}

/** Paquetes en vuelo para la escena (fuera de zustand: cambian en cada fotograma). */
export const packetQueue: VisualPacket[] = [];
let packetId = 0;

/**
 * Explicaciones y mensajes llegados desde la última vez que se actualizaron los paneles: pasan al
 * estado (y React repinta) solo con los datos de los paneles, unas ocho veces por segundo, no en
 * cada fotograma.
 */
let pendingNarrations: Narration[] = [];
let pendingLog: Transmission[] = [];

/** Pone en la cola de la escena los mensajes nuevos, cada uno cuando empieza a la velocidad actual. */
function queuePackets(transmissions: Transmission[], simNow: number, speed: number): void {
  const now = performance.now();
  for (const tx of transmissions) {
    // Duración visible: la real a la velocidad actual, entre 0,6 y 2,5 s.
    const duration = Math.min(2500, Math.max(600, ((tx.tEnd - tx.tStart) * 1000) / speed));
    packetQueue.push({
      id: ++packetId,
      tx,
      start: now + Math.max(0, ((tx.tStart - simNow) * 1000) / speed),
      duration,
    });
  }
  // A velocidades altas se limita el número de paquetes simultáneos.
  if (packetQueue.length > 60) packetQueue.splice(0, packetQueue.length - 60);
}

export const useSimStore = create<SimState>((set, get) => ({
  view: null,
  snapshot: null,
  details: null,
  narrations: [],
  log: [],
  playing: false,
  speed: 5,
  effectiveSpeed: 0,
  scenarioId: "vt",
  baseParams: cloneParams(DEFAULT_PARAMS),
  selectedNode: null,
  cameraPreset: "general",
  panel: null,
  version: 0,

  load: async (scenarioId, base) => {
    const baseParams = base ?? get().baseParams;
    const version = get().version + 1;
    set({ scenarioId, baseParams, speed: getScenario(scenarioId).speed, version });
    const frame = await simEngine().load(scenarioId, baseParams);
    if (get().version === version) get().applyFrame(frame, true);
  },

  setPlaying: (playing) => set({ playing }),

  setSpeed: (speed) => {
    set({ speed });
    if (get().view) void simEngine().adaptFidelity(speed);
  },

  setParam: async (group, key, value, restart) => {
    const { details, scenarioId, version } = get();
    const baseParams = cloneParams(get().baseParams);
    (baseParams[group] as Record<string, unknown>)[key] = value;
    if (restart || !details) {
      set({ baseParams });
      return get().load(scenarioId, baseParams);
    }
    // Se ve enseguida; el worker lo confirma con la foto siguiente.
    const params = cloneParams(details.params);
    (params[group] as Record<string, unknown>)[key] = value;
    set({ baseParams, details: { ...details, params } });
    const frame = await simEngine().setParam(group, key, value, get().speed);
    if (get().version === version) get().applyFrame(frame);
  },

  run: async (command) => {
    const { version } = get();
    const frame = await simEngine().run(command);
    if (get().version === version) get().applyFrame(frame);
  },

  selectNode: (selectedNode) => set({ selectedNode }),
  setCameraPreset: (cameraPreset) => set({ cameraPreset }),
  togglePanel: (panel) => set({ panel: panel !== null && get().panel === panel ? null : panel }),

  applyFrame: (frame, fresh = false) => {
    if (fresh) {
      packetQueue.length = 0;
      pendingNarrations = [];
      pendingLog = [];
    } else queuePackets(frame.transmissions, frame.view.now, get().speed);
    pendingNarrations.push(...frame.narrations);
    pendingLog.push(...frame.transmissions);
    if (!frame.details) {
      set({ view: frame.view });
      return;
    }
    const { narrations, log } = fresh ? { narrations: [], log: [] } : get();
    set({
      view: frame.view,
      details: frame.details,
      snapshot: frame.details.snapshot,
      narrations: pendingNarrations.reverse().concat(narrations).slice(0, MAX_NARRATIONS),
      log: pendingLog.reverse().concat(log).slice(0, MAX_LOG),
    });
    pendingNarrations = [];
    pendingLog = [];
  },
}));

/** Parámetros efectivos del escenario actual (para mostrar en los controles). */
export function currentParams(): SimParams {
  const { details, baseParams, scenarioId } = useSimStore.getState();
  return details?.params ?? scenarioParams(scenarioId, baseParams);
}

/**
 * Bucle de la simulación: en cada fotograma, mientras se reproduce, pide al worker que avance el
 * tiempo real transcurrido por la velocidad (sin esperar a la respuesta anterior: si aún no ha
 * llegado, el siguiente paso incluye también ese tiempo). Devuelve una función para detenerlo.
 */
export function startSimulationLoop(): () => void {
  let raf = 0;
  let stopped = false;
  let busy = false;
  let lastStep = performance.now();
  let lastDetails = 0;
  let simAdvanced = 0;
  let realElapsed = 0;
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    const state = useSimStore.getState();
    if (!state.playing || !state.view) {
      lastStep = now;
      return;
    }
    if (busy) return;
    const dtReal = Math.min(0.25, (now - lastStep) / 1000);
    lastStep = now;
    const details = now - lastDetails > DETAILS_EVERY_MS;
    if (details) lastDetails = now;
    busy = true;
    const { version } = state;
    simEngine()
      .step(dtReal * state.speed, STEP_BUDGET_MS, details)
      .then(
        (result) => {
          busy = false;
          if (stopped || useSimStore.getState().version !== version) return;
          useSimStore.getState().applyFrame(result);
          simAdvanced += result.advanced;
          realElapsed += dtReal;
          if (realElapsed > 0.5) {
            useSimStore.setState({ effectiveSpeed: simAdvanced / realElapsed });
            simAdvanced = 0;
            realElapsed = 0;
          }
        },
        (error: unknown) => {
          busy = false;
          console.error(error);
        },
      );
  };
  raf = requestAnimationFrame(frame);
  return () => {
    stopped = true;
    cancelAnimationFrame(raf);
  };
}
