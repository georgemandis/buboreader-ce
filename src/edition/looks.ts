import type { OwlCostume } from "../components/owl";

// Bubo Reader CE's owl wears nothing special: it is the one you designed, every day.
export const COSTUME_CYCLE_MS = 10_000;

export function useOwlCostume(_cycleMs: number = COSTUME_CYCLE_MS): { costume: OwlCostume | null; rows: number } {
  return { costume: null, rows: 0 };
}
