import { config, DINING_LOCATION_TYPE, DINING_RATE_TYPE } from "../../config";
import { log } from "../../utils/context";
import { BackofficeGateway, BackofficeSite, BackofficeUser } from "../types";
import { backofficeRequest } from "./coreHttp";

// Backoffice es duenio de usuarios, sedes y tarifas. Lo consultamos directo (sin el gateway
// de CORE) con nuestro token de servicio emitido por CORE; Backoffice lo valida con el JWKS.
// Esquemas: openapi.yaml de Backoffice (User, Site, Location, Rate).

const PAGE_LIMIT = "100";

function items(body: any): any[] {
  if (Array.isArray(body)) return body;
  if (Array.isArray(body?.items)) return body.items;
  return [];
}

function toUser(raw: any): BackofficeUser {
  const careers = Array.isArray(raw.careers) ? raw.careers : [];
  return {
    id: String(raw.userId ?? raw.id),
    email: String(raw.email ?? ""),
    firstName: String(raw.firstName ?? ""),
    lastName: String(raw.lastName ?? ""),
    legajo: raw.fileNumber ?? null,
    career: careers[0]?.careerName ?? careers[0]?.careerCode ?? null,
    roles: Array.isArray(raw.roles) ? raw.roles.map(String) : [],
    status: String(raw.status ?? "ACTIVE")
  };
}

// diningLocationId undefined = no se pudo saber (no pisa lo que ya teniamos).
function toSite(raw: any, dining: Map<string, any> | null): BackofficeSite {
  const siteId = String(raw.siteId ?? raw.id);
  const location = dining?.get(siteId);
  return {
    id: siteId,
    name: String(raw.name ?? ""),
    address: String(raw.address ?? ""),
    diningLocationId: dining ? location?.locationId ?? null : undefined,
    capacity: dining ? location?.capacity ?? null : undefined,
    diningStatus: dining ? location?.status ?? null : undefined,
    status: String(raw.status ?? "ACTIVE")
  };
}

async function get(path: string, query: Record<string, string> = {}) {
  try {
    const response = await backofficeRequest("GET", path, { query });
    if (response.ok) return response.body;
    log.error("Backoffice respondio con error", { path, status: response.status });
  } catch (error) {
    log.error("Backoffice no disponible", { path, error: (error as Error).message });
  }
  return null;
}

// Recorre todas las paginas de un listado { items, nextCursor }. null si alguna falla.
async function getAll(path: string, query: Record<string, string> = {}) {
  const all: any[] = [];
  let cursor: string | null = null;

  do {
    const body: any = await get(path, { ...query, limit: PAGE_LIMIT, ...(cursor ? { cursor } : {}) });
    if (!body) return null;
    all.push(...items(body));
    cursor = body.nextCursor ?? null;
  } while (cursor);

  return all;
}

export const coreBackoffice: BackofficeGateway = {
  async fetchUser(userId) {
    const body = await get(config.backoffice.userPath.replace("{userId}", encodeURIComponent(userId)));
    return body ? toUser(body) : null;
  },

  async fetchSites() {
    // Los comedores en cualquier estado: uno en MAINTENANCE tiene que verse para no reservarlo.
    const [sites, locations] = await Promise.all([
      getAll(config.backoffice.sitesPath),
      getAll(config.backoffice.locationsPath, { type: DINING_LOCATION_TYPE })
    ]);
    if (!sites) return [];

    // Un comedor por sede (acuerdo con Backoffice). Si hubiera mas de uno, manda el activo.
    const dining = locations && new Map<string, any>();
    for (const location of locations ?? []) {
      const current = dining!.get(String(location.siteId));
      if (!current || (current.status !== "ACTIVE" && location.status === "ACTIVE")) dining!.set(String(location.siteId), location);
    }
    return sites.map((site) => toSite(site, dining));
  },

  // La tarifa es POR_SEDE: viene la global (siteId null) y una por cada sede que tenga la suya.
  // Se devuelven todas; cual se cobra lo decide rate.service segun la sede del turno.
  async fetchDiningRates() {
    const rates = await getAll(config.backoffice.ratesPath, { rateType: DINING_RATE_TYPE });
    if (!rates) return null;

    return rates
      .filter((rate) => rate?.amount !== undefined && rate?.amount !== null)
      .map((rate) => ({
        rateType: String(rate.rateType ?? DINING_RATE_TYPE),
        siteId: rate.siteId ? String(rate.siteId) : null,
        amount: String(rate.amount),
        currency: String(rate.currency ?? "ARS"),
        effectiveFrom: String(rate.effectiveFrom ?? new Date(0).toISOString())
      }));
  }
};
