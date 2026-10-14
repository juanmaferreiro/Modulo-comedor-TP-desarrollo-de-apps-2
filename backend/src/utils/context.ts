import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

// Guarda el X-Correlation-Id del request en curso para propagarlo a logs,
// llamadas salientes a CORE y eventos publicados sin pasarlo a mano.
type RequestContext = { correlationId: string };

const storage = new AsyncLocalStorage<RequestContext>();

export function runWithContext<T>(context: RequestContext, fn: () => T) {
  return storage.run(context, fn);
}

export function correlationId() {
  return storage.getStore()?.correlationId ?? randomUUID();
}

export const log = {
  info(message: string, extra: Record<string, unknown> = {}) {
    console.log(JSON.stringify({ level: "info", message, correlationId: storage.getStore()?.correlationId, ...extra }));
  },
  error(message: string, extra: Record<string, unknown> = {}) {
    console.error(JSON.stringify({ level: "error", message, correlationId: storage.getStore()?.correlationId, ...extra }));
  }
};
