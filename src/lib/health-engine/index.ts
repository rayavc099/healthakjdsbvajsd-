/**
 * Health Engine — independent scientific calculation module (spec sections 4, 21.1).
 * Rule: no scientific number in the product is produced elsewhere (UI or AI).
 * AI explains outputs of this module; it never invents them.
 */
export * from "./types";
export * from "./bmi";
export * from "./energy";
export * from "./macros";
export * from "./units";
export * from "./recipe";
