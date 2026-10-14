import { config, DINING_RATE_TYPE } from "../../config";
import { log } from "../../utils/context";
import { BackofficeGateway, BackofficeSite, BackofficeUser } from "../types";
import { coreRequest } from "./coreHttp";

// Backoffice es duenio de usuarios, sedes y tarifas. Lo consultamos por el gateway de CORE
// con nuestro token de servicio. Los mapeos son tolerantes porque el contrato de Backoffice
// no esta publicado en CORE v1 (ver config.backoffice).

function items(body: any): any[] {
  if (Array.isArray(body)) return body;
  if (Array.isArray(body?.items)) return body.items;
  return [];
}

function toUser(raw: any): BackofficeUser {
  return {
    id: String(raw.id ?? raw.userId),
    email: String(raw.email ?? ""),
    firstName: String(raw.firstName ?? raw.name ?? ""),
    lastName: String(raw.lastName ?? raw.surname ?? ""),
    legajo: raw.legajo ?? raw.studentNumber ?? null,
    career: raw.career ?? raw.program ?? null,
    roles: Array.isArray(raw.roles) ? raw.roles.map(String) : [],
    status: String(raw.status ?? "ACTIVE")
  };
}

function toSite(raw: any): BackofficeSite {
  const locations = Array.isArray(raw.locations) ? raw.locations : [];
  const dining = locations.find((location: any) => /DINING|CAFETERIA/i.test(String(location.type ?? "")) || /comedor|buffet/i.test(String(location.name ?? "")));

  return {
    id: String(raw.id ?? raw.siteId),
    name: String(raw.name ?? ""),
    address: String(raw.address ?? ""),
    diningLocationId: dining?.locationId ?? dining?.id ?? null,
    capacity: dining?.capacity ?? null,
    status: String(raw.status ?? "ACTIVE")
  };
}

async function get(path: string) {
  try {
    const response = await coreRequest("GET", path);
    if (response.ok) return response.body;
    log.error("Backoffice respondio con error", { path, status: response.status });
  } catch (error) {
    log.error("Backoffice no disponible", { path, error: (error as Error).message });
  }
  return null;
}

export const coreBackoffice: BackofficeGateway = {
  async fetchUser(userId) {
    const body = await get(config.backoffice.userPath.replace("{userId}", encodeURIComponent(userId)));
    return body ? toUser(body.user ?? body) : null;
  },

  async fetchSites() {
    const body = await get(config.backoffice.sitesPath);
    return items(body).map(toSite);
  },

  async fetchDiningRate() {
    const body = await get(config.backoffice.ratePath);
    if (!body?.amount) return null;
    return {
      rateType: String(body.rateType ?? DINING_RATE_TYPE),
      amount: String(body.amount),
      currency: String(body.currency ?? "ARS"),
      effectiveFrom: String(body.effectiveFrom ?? new Date(0).toISOString())
    };
  }
};
