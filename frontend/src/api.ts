// Cliente HTTP del portal del Comedor.
//
// Dos formas de acceso, con el mismo codigo y las mismas rutas:
//  - "core": sistema integrado. Todo entra por el gateway de CORE (contrato §1.2):
//            /api/v1/auth/*, /api/v1/wallets/me y /api/v1/dining/* (nuestro modulo).
//  - "demo": la API del Comedor levantada en modo demo, que simula CORE y Backoffice
//            con datos preseteados en esas mismas rutas.
export type AccessMode = "core" | "demo";

export const ACCESS: Record<AccessMode, { label: string; description: string; baseUrl: string }> = {
  core: {
    label: "UADEnet integrado",
    description: "Ingresá con tu cuenta institucional. Login, saldo, sedes y tarifas vienen de CORE y Backoffice.",
    // W-36: el gateway de produccion (compartido por todos) solo es el default del build publicado.
    // En `npm run dev` hay que indicarlo con VITE_CORE_GATEWAY_URL en frontend/.env.
    baseUrl: import.meta.env.VITE_CORE_GATEWAY_URL
      ?? (import.meta.env.PROD ? "https://core-api-production-e458.up.railway.app" : "http://localhost:4000")
  },
  demo: {
    label: "Demo",
    description: "Datos preseteados que simulan lo que envían CORE y Backoffice, para mostrar el módulo sin depender de ellos.",
    baseUrl: import.meta.env.VITE_DEMO_API_URL ?? "http://localhost:4001"
  }
};

export type Money = { amount: string; currency: string };
export type SessionUser = { id: string; email: string; roles: string[]; permissions: string[]; status: string };

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

// El access token vive solo en memoria (contrato §3: nunca en localStorage).
const session = { mode: "demo" as AccessMode, token: "" };
let refreshing: Promise<boolean> | null = null;
let onSessionExpired: () => void = () => {};

export function setSessionExpiredHandler(handler: () => void) {
  onSessionExpired = handler;
}

export function currentMode() {
  return session.mode;
}

function baseUrl() {
  return ACCESS[session.mode].baseUrl;
}

// En modo integrado el refresh token es una cookie HttpOnly de CORE. Rota en cada uso,
// asi que se serializa: varios 401 en paralelo comparten un unico refresh.
async function refresh() {
  if (session.mode !== "core") return false;

  refreshing ??= fetch(`${baseUrl()}/api/v1/auth/refresh`, { method: "POST", credentials: "include" })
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
    response = await fetch(`${baseUrl()}${path}`, {
      ...options,
      credentials: session.mode === "core" ? "include" : "same-origin",
      headers: {
        "Content-Type": "application/json",
        "X-Correlation-Id": crypto.randomUUID(),
        ...(session.token ? { Authorization: `Bearer ${session.token}` } : {}),
        ...(options.headers ?? {})
      }
    });
  } catch {
    throw new ApiError(0, "NETWORK_ERROR", session.mode === "core"
      ? "No se pudo conectar con el gateway de UADEnet (CORE)."
      : "No se pudo conectar con la API demo. ¿Está corriendo `npm run dev:demo`?");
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

export async function login(mode: AccessMode, email: string, password: string) {
  session.mode = mode;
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
