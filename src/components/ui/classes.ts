/**
 * Combinaciones de clases de Tailwind que se repiten en varios componentes (en lugar de CSS propio:
 * globals.css solo configura Tailwind).
 */

/** Barra de desplazamiento fina y discreta, para los paneles con scroll. */
export const SCROLL_THIN = "[scrollbar-width:thin] [scrollbar-color:var(--color-slate-300)_transparent]";

/** Un <summary> sin el triángulo del navegador: cada sección plegable pone su propio icono. */
export const PLAIN_SUMMARY = "list-none [&::-webkit-details-marker]:hidden";
