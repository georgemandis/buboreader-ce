import React, { createContext, useContext } from "react";
import { getTheme, type Theme } from "./themes";

const ThemeContext = createContext<Theme>(getTheme("bubo"));

export function ThemeProvider({ name, children }: { name: string; children: React.ReactNode }) {
  return <ThemeContext.Provider value={getTheme(name)}>{children}</ThemeContext.Provider>;
}

// Defaults to Bubo when no provider is mounted (tests, CLI).
export function useTheme(): Theme {
  return useContext(ThemeContext);
}
