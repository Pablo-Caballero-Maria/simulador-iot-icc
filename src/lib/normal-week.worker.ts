/**
 * Web Worker que simula una «semana normal» (normal-week-api.ts) fuera del hilo de la página, para
 * que siga respondiendo durante los segundos que tarda. Comlink convierte las llamadas de
 * src/lib/reproduce.ts en mensajes y las respuestas (o los errores) en promesas.
 */
import { expose } from "comlink";
import { normalWeekApi } from "./normal-week-api";

expose(normalWeekApi);
