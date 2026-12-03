import { config } from "../config";
import { integrations } from "../integrations";
import { prisma } from "../lib/prisma";
import { HttpError } from "../utils/http";
import { throttled } from "./sync";

type Site = Awaited<ReturnType<typeof prisma.siteProjection.findFirstOrThrow>>;

// Las sedes son de Backoffice. Se guardan en una proyeccion local que se actualiza con
// backoffice.location.upserted.v1 y, cada tanto, consultando su API.
const sitesSync = throttled("sedes", config.backoffice.cacheTtlMs, async () => {
  const sites = await integrations.backoffice.fetchSites();

  await prisma.$transaction(sites.map((site) => prisma.siteProjection.upsert({
    where: { id: site.id },
    create: { ...site },
    update: { name: site.name, address: site.address, diningLocationId: site.diningLocationId, capacity: site.capacity, diningStatus: site.diningStatus, status: site.status }
  })));
});

// Relee las sedes, pero sin esperar mas de freshCheckTimeoutMs: si Backoffice no responde
// a tiempo se sigue con la copia local (la relectura termina en segundo plano).
async function refreshSitesWithin(timeoutMs: number) {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs); });
  try {
    await Promise.race([sitesSync.run(true), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// Relectura forzada (llego backoffice.location.upserted.v1).
export function refreshSites() {
  return sitesSync.run(true);
}

export function serializeSite(site: Site) {
  return { id: site.id, name: site.name, address: site.address, diningLocationId: site.diningLocationId, status: site.status };
}

export async function listActiveSites() {
  await sitesSync.run();
  return prisma.siteProjection.findMany({ where: { status: "ACTIVE" }, orderBy: { name: "asc" } });
}

// Se usa antes de reservar, comprar y crear o editar menus y turnos (I-28): la sede o su comedor
// pueden haberse desactivado en Backoffice despues de la ultima relectura, asi que se relee primero.
export async function getActiveSite(siteId: string) {
  await refreshSitesWithin(config.backoffice.freshCheckTimeoutMs);
  const site = await prisma.siteProjection.findUnique({ where: { id: siteId } });

  if (!site || site.status !== "ACTIVE") {
    throw new HttpError(404, "DINING_SITE_NOT_FOUND", "Sede inexistente o inactiva");
  }

  // Sin dato del comedor (null) no se bloquea; solo si Backoffice lo informa en otro estado.
  if (site.diningStatus && site.diningStatus !== "ACTIVE") {
    throw new HttpError(422, "DINING_UNAVAILABLE", `El comedor de ${site.name} no esta disponible por ahora (${site.diningStatus})`, { diningStatus: site.diningStatus });
  }

  return site;
}

export async function siteNames(siteIds: string[]) {
  const sites = await prisma.siteProjection.findMany({ where: { id: { in: [...new Set(siteIds)] } } });
  return new Map(sites.map((site) => [site.id, site]));
}
