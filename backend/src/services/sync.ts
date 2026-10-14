import { log } from "../utils/context";

// Ejecuta una sincronizacion como mucho una vez cada `ttlMs`, aunque falle.
// Asi, si un modulo externo esta caido, no se le pega en cada request.
export function throttled(name: string, ttlMs: number, fn: () => Promise<void>) {
  let lastRun = 0;
  let running: Promise<void> | null = null;

  return {
    async run(force = false) {
      if (!force && Date.now() - lastRun < ttlMs) return;
      running ??= (async () => {
        lastRun = Date.now();
        try {
          await fn();
        } catch (error) {
          log.error(`Fallo la sincronizacion ${name}`, { error: (error as Error).message });
        } finally {
          running = null;
        }
      })();
      await running;
    }
  };
}
