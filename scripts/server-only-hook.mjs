/**
 * Module-resolution hook for running application code outside the Next.js
 * bundler.
 *
 * Next.js aliases the `server-only` marker to its empty variant during a build.
 * Plain Node has no such alias, so scripts that import server modules need this
 * hook to resolve it. Usage:
 *
 *   npx tsx --import ./scripts/server-only-hook.mjs scripts/e2e-check.ts
 */
export function resolve(specifier, context, nextResolve) {
  if (specifier === "server-only" || specifier === "client-only") {
    return {
      url: new URL(`../node_modules/${specifier}/empty.js`, import.meta.url).href,
      shortCircuit: true,
    };
  }
  return nextResolve(specifier, context);
}
