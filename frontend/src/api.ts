// Cliente HTTP del portal del Comedor.
// Todo entra por el gateway de UADEnet (contrato §1.2): /api/v1/auth/*, /api/v1/wallets/me
// y /api/v1/dining/* (nuestro modulo).

// W-36: el gateway de produccion (compartido por todos) solo es el default del build publicado.
// En `npm run dev` hay que indicarlo con VITE_CORE_GATEWAY_URL en frontend/.env.
const GATEWAY_URL: string = import.meta.env.VITE_CORE_GATEWAY_URL
  ?? (import.meta.env.PROD ? "https://core-api-production-e458.up.railway.app" : "http://localhost:4000");

export type Money = { amount: string; currency: string };
export type SessionUser = { id: string; email: string; roles: string[]; permissions: string[]; status: string };

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

// El access token vive solo en memoria (contrato §3: nunca en localStorage).
const session = { token: "" };
let refreshing: Promise<boolean> | null = null;
let onSessionExpired: () => void = () => {};

export function setSessionExpiredHandler(handler: () => void) {
  onSessionExpired = handler;
}

// El refresh token es una cookie HttpOnly. Rota en cada uso, asi que se serializa:
// varios 401 en paralelo comparten un unico refresh.
async function refresh() {
  refreshing ??= fetch(`${GATEWAY_URL}/api/v1/auth/refresh`, { method: "POST", credentials: "include" })
    .then(async (response) => {
      if (!response.ok) return false;
      session.token = (await response.json()).accessToken;
      return true;
    })
    .catch(() => false)
    .finally(() => { refreshing = null; });

  return refreshing;
}

export async function api<T>(path: string, options: RequestInit = {}, retry = true): Promise<T> {
  let response: Response;

  try {
    response = await fetch(`${GATEWAY_URL}${path}`, {
      ...options,
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        "X-Correlation-Id": crypto.randomUUID(),
        ...(session.token ? { Authorization: `Bearer ${session.token}` } : {}),
        ...(options.headers ?? {})
      }
    });
  } catch {
    throw new ApiError(0, "NETWORK_ERROR", "No se pudo conectar con UADEnet. Probá de nuevo en unos minutos.");
  }

  if (response.status === 401 && retry && session.token && await refresh()) {
    return api<T>(path, options, false);
  }

  if (response.status === 204) return undefined as T;

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    // Errores en application/problem+json: se muestra `detail` y se decide por `code`.
    const error = new ApiError(response.status, data.code ?? "", data.detail ?? data.message ?? data.title ?? "Error de API");
    if (response.status === 401 && session.token) onSessionExpired();
    throw error;
  }

  return data as T;
}

// Rutas de nuestro modulo detras del gateway (/api/v1/dining/* -> backend del Comedor).
export const dining = (path: string) => `/api/v1/dining${path}`;

export async function login(email: string, password: string) {
  session.token = "";
  const data = await api<{ accessToken: string; expiresIn: number; user: SessionUser }>("/api/v1/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password })
  });
  session.token = data.accessToken;
  return data.user;
}

export async function logout() {
  await api("/api/v1/auth/logout", { method: "POST" }).catch(() => undefined);
  session.token = "";
}
