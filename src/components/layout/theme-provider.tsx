"use client";

import * as React from "react";

/**
 * Theme and density provider.
 *
 * The initial class is applied by an inline script in the document head, so
 * this provider only keeps React state in sync and writes changes back to
 * localStorage.
 */

export type Theme = "dark" | "light";
export type Density = "comfortable" | "compact";

interface ThemeContextValue {
  theme: Theme;
  density: Density;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
  setDensity: (density: Density) => void;
}

const ThemeContext = React.createContext<ThemeContextValue | null>(null);

function readStoredTheme(): Theme {
  if (typeof window === "undefined") return "dark";
  return window.localStorage.getItem("infra-theme") === "light" ? "light" : "dark";
}

function readStoredDensity(): Density {
  if (typeof window === "undefined") return "comfortable";
  return window.localStorage.getItem("infra-density") === "compact" ? "compact" : "comfortable";
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  // The inline script in the document head has already applied these values to
  // the root element, so reading them here keeps state and DOM in agreement
  // without a post-mount correction.
  const [theme, setThemeState] = React.useState<Theme>(readStoredTheme);
  const [density, setDensityState] = React.useState<Density>(readStoredDensity);

  const apply = React.useCallback((next: Theme, nextDensity: Density) => {
    const root = document.documentElement;
    root.classList.remove("dark", "light");
    root.classList.add(next);
    root.dataset.density = nextDensity;
  }, []);

  const setTheme = React.useCallback(
    (next: Theme) => {
      setThemeState(next);
      window.localStorage.setItem("infra-theme", next);
      apply(next, density);
    },
    [apply, density],
  );

  const setDensity = React.useCallback(
    (next: Density) => {
      setDensityState(next);
      window.localStorage.setItem("infra-density", next);
      apply(theme, next);
    },
    [apply, theme],
  );

  const toggleTheme = React.useCallback(() => {
    setTheme(theme === "dark" ? "light" : "dark");
  }, [setTheme, theme]);

  const value = React.useMemo(
    () => ({ theme, density, setTheme, toggleTheme, setDensity }),
    [theme, density, setTheme, toggleTheme, setDensity],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = React.useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used inside ThemeProvider");
  return ctx;
}
