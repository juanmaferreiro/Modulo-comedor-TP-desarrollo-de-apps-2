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
    update: { name: site.name, address: site.address, diningLocationId: site.diningLocationId, capacity: site.capacity, status: site.status }
  })));
});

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

export async function getActiveSite(siteId: string) {
  let site = await prisma.siteProjection.findUnique({ where: { id: siteId } });

  // Sede nueva que todavia no llego por evento: se fuerza una sincronizacion.
  if (!site) {
    await sitesSync.run(true);
    site = await prisma.siteProjection.findUnique({ where: { id: siteId } });
  }

  if (!site || site.status !== "ACTIVE") {
    throw new HttpError(404, "DINING_SITE_NOT_FOUND", "Sede inexistente o inactiva");
  }

  return site;
}

export async function siteNames(siteIds: string[]) {
  const sites = await prisma.siteProjection.findMany({ where: { id: { in: [...new Set(siteIds)] } } });
  return new Map(sites.map((site) => [site.id, site]));
}
