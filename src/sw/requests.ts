/**
 * Qué peticiones atiende el service worker (worker.ts) y cómo. Funciones puras de la petición, para
 * probarlas sin un service worker.
 */

/** Lo que Serwist pasa a cada regla de caché (la parte que se usa aquí). */
export interface RequestInfo {
  url: URL;
  request: Pick<Request, "mode" | "destination">;
  sameOrigin: boolean;
}

/** Abrir o recargar una de las páginas de la web. */
export const isPage = ({ request, sameOrigin }: RequestInfo): boolean =>
  sameOrigin && request.mode === "navigate";

/** La página de respaldo es solo para documentos (una imagen o un script que falta, falla sin más). */
export const isDocument = ({ request }: Pick<RequestInfo, "request">): boolean =>
  request.destination === "document";

/** El script de un Web Worker (el de la simulación o el de la semana normal). */
export const isWorkerScript = ({ request }: Pick<RequestInfo, "request">): boolean =>
  request.destination === "worker";

/**
 * Una copia de una respuesta sin URL propia, para que la página use la de la petición. Turbopack
 * arranca cada worker con un script cuya configuración viaja en el fragmento de la URL
 * (`turbopack-worker-….js#params=…`). La dirección de un worker es la URL de la respuesta de su
 * script, y una respuesta guardada conserva la de la caché, sin fragmento: el worker no encontraría
 * su configuración («Missing worker bootstrap config»). Con una respuesta creada aquí, la URL queda
 * vacía y el navegador usa la de la petición, con su fragmento.
 */
export const withRequestUrl = (response: Response): Response =>
  new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
