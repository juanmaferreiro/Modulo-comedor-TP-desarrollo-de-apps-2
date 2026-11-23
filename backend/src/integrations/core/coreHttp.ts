import { config } from "../../config";
import { correlationId, log } from "../../utils/context";

// Respuesta de CORE ya parseada. `problem` trae el body problem+json cuando hay error.
export type CoreResponse<T = any> = { ok: boolean; status: number; body: T };

// Error de red o timeout: no sabemos si CORE proceso el pedido.
export class CoreUnavailableError extends Error {}

let cachedToken: { value: string; expiresAt: number } | null = null;
let pendingToken: Promise<string> | null = null;

// Token de servicio (contrato §4). Se cachea hasta 60 s antes de vencer y se
// serializa el pedido para no pedir varios en paralelo.
async function serviceToken() {
  if (cachedToken && Date.now() < cachedToken.expiresAt) return cachedToken.value;

  pendingToken ??= (async () => {
    try {
      const response = await rawRequest("POST", "/internal/v1/service-auth/token", {
        body: { clientId: config.core.clientId, clientSecret: config.core.clientSecret }
      });

      if (!response.ok) {
        // Se loguea el motivo que da CORE (nunca el secreto) para poder diagnosticar credenciales mal cargadas.
        const reason = [response.body?.code, response.body?.detail].filter(Boolean).join(": ");
        throw new CoreUnavailableError(`CORE rechazo el token de servicio (${response.status}${reason ? ` ${reason}` : ""}) clientId=${config.core.clientId}`);
      }

      const { accessToken, expiresIn } = response.body as { accessToken: string; expiresIn: number };
      cachedToken = { value: accessToken, expiresAt: Date.now() + Math.max(expiresIn - 60, 30) * 1000 };
      return accessToken;
    } finally {
      pendingToken = null;
    }
  })();

  return pendingToken;
}

type RequestOptions = { body?: unknown; headers?: Record<string, string>; query?: Record<string, string> };

async function rawRequest(method: string, path: string, options: RequestOptions = {}, baseUrl: string = config.core.url): Promise<CoreResponse> {
  const url = new URL(path, baseUrl);
  Object.entries(options.query ?? {}).forEach(([key, value]) => url.searchParams.set(key, value));

  try {
    const response = await fetch(url, {
      method,
      headers: {
        "Content-Type": "application/json",
        "X-Correlation-Id": correlationId(),
        "X-Service-Name": config.serviceName,
        ...options.headers
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(config.core.requestTimeoutMs)
    });

    const text = await response.text();
    const body = text ? JSON.parse(text) : null;
    return { ok: response.ok, status: response.status, body };
  } catch (error) {
    log.error("Fallo la llamada a otro modulo", { baseUrl, method, path, error: (error as Error).message });
    throw new CoreUnavailableError((error as Error).message);
  }
}

// Llamada backend-a-backend autenticada con nuestro token de servicio (nunca con el del usuario).
// El token siempre lo emite CORE; si el destino es otro modulo, lo valida con el JWKS de CORE.
async function serviceRequest<T = any>(baseUrl: string, method: string, path: string, options: RequestOptions = {}): Promise<CoreResponse<T>> {
  const token = await serviceToken();
  const response = await rawRequest(method, path, { ...options, headers: { Authorization: `Bearer ${token}`, ...options.headers } }, baseUrl);

  // Token revocado o rotado: se descarta y se reintenta una sola vez.
  if (response.status === 401) {
    cachedToken = null;
    const retryToken = await serviceToken();
    return rawRequest(method, path, { ...options, headers: { Authorization: `Bearer ${retryToken}`, ...options.headers } }, baseUrl);
  }

  return response;
}

export function coreRequest<T = any>(method: string, path: string, options: RequestOptions = {}) {
  return serviceRequest<T>(config.core.url, method, path, options);
}

// Consulta directa a Backoffice: no pasa por el gateway de CORE.
export function backofficeRequest<T = any>(method: string, path: string, options: RequestOptions = {}) {
  return serviceRequest<T>(config.backoffice.url, method, path, options);
}

export function problemCode(response: CoreResponse) {
  return typeof response.body?.code === "string" ? response.body.code : "";
}
