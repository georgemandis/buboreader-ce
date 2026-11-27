// Test preload: pin the owl's idea of today to an ordinary day, so no test
// starts failing because the suite happened to run on a holiday. Tests that
// want a holiday set BUBO_DATE themselves and restore it afterwards. Plain
// assignment on purpose: a BUBO_DATE left exported in the shell must not leak in.
export const ORDINARY_DAY = "2026-08-12";
process.env.BUBO_DATE = ORDINARY_DAY;
