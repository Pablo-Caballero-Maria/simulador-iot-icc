/**
 * La simulación en marcha, vista desde fuera: un «anfitrión» que crea el escenario, lo avanza y
 * aplica lo que hace el usuario, y que devuelve en cada paso una foto en datos planos (sin clases
 * ni funciones) de lo que leen la escena 3D y los paneles.
 *
 * Es TypeScript puro como el motor: la web lo ejecuta en un Web Worker (src/lib/simulation.worker.ts,
 * con Comlink), de modo que la simulación no le quita tiempo a la página ni a la escena; las
 * pruebas lo usan directamente.
 */
import type { AmbulanceState } from "./cloud/platform";
import type { SimParams } from "./params";
import type { Posture } from "./physiology/patient";
import type { HeartState, Rhythm } from "./physiology/rhythm";
import type { AlertRecord, DoseOrder } from "./records";
import { type ScenarioId, createScenario, getScenario } from "./scenarios";
import type { SimSnapshot, Simulation } from "./simulation";
import type { Narration, Transmission } from "./types";
import type { DetectedBeat } from "./wearable/dsp";

/** Lo que la escena y el monitor de ECG leen en cada fotograma. */
export interface SimView {
  now: number;
  patient: { position: { x: number; z: number }; posture: Posture; heart: HeartState };
  wearable: {
    vibratingUntil: number;
    off: boolean;
    ecgDisplay: { samples: Float32Array; end: number } | null;
    recentDetections: DetectedBeat[];
  };
  ble: Pick<Simulation["ble"], "state" | "phy">;
  cell: { tech: Simulation["cell"]["tech"]; available: boolean };
  station: { connected: boolean; queueLength: number; lastWeight: Simulation["station"]["lastWeight"] };
  dispenser: { trayOpenUntil: number; lastRejectionAt: number | null };
  ambulance: AmbulanceState;
}

/** Lo que leen los paneles, unas ocho veces por segundo. */
export interface SimDetails {
  snapshot: SimSnapshot;
  /** Parámetros efectivos del escenario en marcha. */
  params: SimParams;
  /** Las últimas alertas y órdenes, de la más nueva a la más antigua, y cuántas alertas hay en total. */
  alerts: AlertRecord[];
  alertCount: number;
  orders: DoseOrder[];
  /** Cuántas esperan al personal (para el aviso del botón «Consola»). */
  pending: number;
  ambulance: AmbulanceState;
  weights: { t: number; kg: number }[];
  congestion: { day: number; index: number }[];
  confusion: number[][];
  breakdown: ReturnType<Simulation["wearable"]["averageBreakdown"]>;
}

/** El resultado de cada paso o acción. */
export interface SimFrame {
  /** Segundos simulados que ha avanzado este paso. */
  advanced: number;
  view: SimView;
  /** Mensajes y explicaciones nuevos desde la foto anterior (como mucho los últimos 60 y 120). */
  transmissions: Transmission[];
  narrations: Narration[];
  /** Solo si se han pedido. */
  details?: SimDetails;
}

/** Lo que el usuario puede provocar desde los paneles, como datos que viajan al worker. */
export type SimCommand =
  | { kind: "rhythm"; rhythm: Rhythm; durationS: number; hr?: number }
  | { kind: "condition"; condition: "noisy" | "lead-off"; durationS: number }
  | { kind: "symptom" }
  | { kind: "visitor" }
  | { kind: "outage"; on: boolean }
  | { kind: "attack"; attack: "forged" | "replay" }
  | { kind: "acknowledge"; alertId: string }
  | { kind: "sign"; orderId: string }
  | { kind: "reject"; orderId: string };

export function runCommand(sim: Simulation, c: SimCommand): void {
  switch (c.kind) {
    case "rhythm":
      return sim.triggerRhythm(c.rhythm, c.durationS, c.hr);
    case "condition":
      return sim.triggerCondition(c.condition, c.durationS);
    case "symptom":
      return sim.pressSymptomButton();
    case "visitor":
      return sim.visitorWeighs();
    case "outage":
      return sim.setCellularOutage(c.on);
    case "attack":
      return sim.injectAttack(c.attack);
    case "acknowledge":
      return sim.acknowledgeAlert(c.alertId);
    case "sign":
      return sim.signOrder(c.orderId);
    case "reject":
      return sim.rejectOrder(c.orderId);
  }
}

/** La escena anima como mucho 60 paquetes a la vez: a velocidades altas no hace falta mandar más. */
const MAX_TRANSMISSIONS = 60;
const MAX_NARRATIONS = 120;
const RECENT_ALERTS = 30;
const RECENT_ORDERS = 12;

/** La foto de la escena. */
export function viewOf(sim: Simulation): SimView {
  const t = sim.now;
  const display = sim.wearable.ecgDisplay;
  const lastRejection = sim.dispenser.log.findLast((e) => e.kind === "rejected");
  return {
    now: t,
    patient: {
      position: sim.patient.position(),
      posture: sim.patient.postureAt(t),
      heart: sim.patient.heartStateAt(t),
    },
    wearable: {
      vibratingUntil: sim.wearable.vibratingUntil,
      off: sim.wearable.off,
      // Una copia: la del motor sigue cambiando mientras viaja.
      ecgDisplay: display ? { samples: display.samples.slice(), end: display.end } : null,
      recentDetections: [...sim.wearable.recentDetections],
    },
    ble: { state: sim.ble.state, phy: sim.ble.phy },
    cell: { tech: sim.cell.tech, available: sim.cell.available },
    station: {
      connected: sim.station.connected,
      queueLength: sim.station.queueLength,
      lastWeight: sim.station.lastWeight,
    },
    dispenser: { trayOpenUntil: sim.dispenser.trayOpenUntil, lastRejectionAt: lastRejection?.t ?? null },
    ambulance: { ...sim.platform.ambulance },
  };
}

/** Lo de los paneles. */
export function detailsOf(sim: Simulation): SimDetails {
  const { alerts, orders, weights } = sim.platform;
  return {
    snapshot: sim.snapshot(),
    params: sim.params,
    alerts: alerts.slice(-RECENT_ALERTS).reverse(),
    alertCount: alerts.length,
    orders: orders.slice(-RECENT_ORDERS).reverse(),
    pending:
      alerts.filter((a) => a.status === "open").length +
      orders.filter((o) => o.status === "propuesta").length,
    ambulance: { ...sim.platform.ambulance },
    weights: weights.filter((w) => w.valid).map(({ t, kg }) => ({ t, kg })),
    congestion: sim.station.congestionResults.map(({ day, index }) => ({ day, index })),
    confusion: sim.metrics.confusion,
    breakdown: sim.wearable.averageBreakdown(),
  };
}

/** El paso más largo que se da de una vez (s simulados): con él se mide el presupuesto de tiempo. */
const MAX_STEP_S = 600;

export class SimulationHost {
  private sim: Simulation | null = null;
  private sentTransmissions = 0;
  private sentNarrations = 0;

  /** Crea el escenario con estos parámetros base (avanza hasta su hora de inicio). */
  load(scenarioId: ScenarioId, base: SimParams): SimFrame {
    this.sim = createScenario(scenarioId, base);
    this.sim.adaptFidelity(getScenario(scenarioId).speed);
    this.sentTransmissions = Math.max(0, this.sim.transmissions.length - MAX_TRANSMISSIONS);
    this.sentNarrations = Math.max(0, this.sim.narrations.length - MAX_NARRATIONS);
    return this.frame(0, true);
  }

  /**
   * Avanza hasta `seconds` simulados, a pasos de como mucho diez minutos, sin pasar de `budgetMs`
   * de cálculo: si no da tiempo, avanza menos y la velocidad efectiva baja.
   */
  step(
    seconds: number,
    budgetMs: number,
    details = false,
    now: () => number = () => performance.now(),
  ): SimFrame {
    const sim = this.running();
    const t0 = now();
    const stepSize = Math.max(1, Math.min(seconds, MAX_STEP_S));
    let done = 0;
    while (done < seconds && now() - t0 < budgetMs) {
      const dt = Math.min(stepSize, seconds - done);
      sim.advance(dt);
      done += dt;
    }
    return this.frame(done, details);
  }

  /** Cambia un parámetro de la simulación en marcha (los que exigen reiniciarla, con load). */
  setParam(group: keyof SimParams, key: string, value: unknown, speed: number): SimFrame {
    const sim = this.running();
    (sim.params[group] as Record<string, unknown>)[key] = value;
    if (group === "wearable" && key === "fidelity") sim.adaptFidelity(speed);
    return this.frame(0, true);
  }

  /** Ajusta la fidelidad de la señal a la velocidad (latido a latido a partir de 120×). */
  adaptFidelity(speed: number): void {
    this.running().adaptFidelity(speed);
  }

  /** Lo que el usuario provoca desde los paneles. */
  run(command: SimCommand): SimFrame {
    runCommand(this.running(), command);
    return this.frame(0, true);
  }

  private running(): Simulation {
    if (!this.sim) throw new Error("No hay ninguna simulación en marcha.");
    return this.sim;
  }

  private frame(advanced: number, details: boolean): SimFrame {
    const sim = this.running();
    const transmissions = sim.transmissions.slice(
      Math.max(this.sentTransmissions, sim.transmissions.length - MAX_TRANSMISSIONS),
    );
    const narrations = sim.narrations.slice(
      Math.max(this.sentNarrations, sim.narrations.length - MAX_NARRATIONS),
    );
    this.sentTransmissions = sim.transmissions.length;
    this.sentNarrations = sim.narrations.length;
    return {
      advanced,
      view: viewOf(sim),
      transmissions,
      narrations,
      ...(details ? { details: detailsOf(sim) } : {}),
    };
  }
}
