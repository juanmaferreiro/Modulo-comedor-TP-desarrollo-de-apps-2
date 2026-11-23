import { config } from "../config";
import { integrations } from "../integrations";
import { prisma } from "../lib/prisma";
import { log } from "../utils/context";
import { AuthUser } from "../utils/http";

type Profile = Awaited<ReturnType<typeof prisma.userProfileProjection.findFirstOrThrow>>;

// GET /auth/me de CORE no es un directorio de personas (contrato §3): nombre, legajo
// y carrera se piden a Backoffice y se guardan en una proyeccion local.

// Solo por tiempo: si Backoffice no da la ficha (ej. 403 sin backoffice:people:read), no se le
// vuelve a pedir en cada request; se reintenta pasado el TTL.
function isStale(profile: Profile) {
  return Date.now() - profile.updatedAt.getTime() > config.backoffice.cacheTtlMs;
}

export function serializeProfile(profile: Profile) {
  return {
    id: profile.id,
    email: profile.email,
    firstName: profile.firstName,
    lastName: profile.lastName,
    fullName: `${profile.firstName} ${profile.lastName}`.trim() || profile.email,
    legajo: profile.legajo,
    career: profile.career,
    roles: profile.roles ? profile.roles.split(",") : [],
    status: profile.status
  };
}

// Relee el perfil de Backoffice y actualiza la proyeccion. Devuelve null si Backoffice no responde.
// `fallback` completa email y roles con lo que trae el token cuando Backoffice no los informa.
export async function refreshProfile(userId: string, fallback: { email: string; roles: string[] } = { email: "", roles: [] }) {
  const fetched = await integrations.backoffice.fetchUser(userId).catch((error) => {
    log.error("No se pudo obtener el perfil de Backoffice", { error: (error as Error).message });
    return null;
  });
  if (!fetched) return null;

  const data = {
    email: fetched.email || fallback.email,
    firstName: fetched.firstName,
    lastName: fetched.lastName,
    legajo: fetched.legajo ?? null,
    career: fetched.career ?? null,
    roles: (fetched.roles.length ? fetched.roles : fallback.roles).join(","),
    status: fetched.status
  };
  return prisma.userProfileProjection.upsert({ where: { id: userId }, create: { id: userId, ...data }, update: data });
}

export async function getProfile(user: AuthUser) {
  let profile = await prisma.userProfileProjection.findUnique({ where: { id: user.id } });

  if (!profile || isStale(profile)) {
    const refreshed = await refreshProfile(user.id, user);
    // Si fallo, se marca como revisado ahora para no reintentar hasta el proximo TTL.
    profile = refreshed ?? (profile && await prisma.userProfileProjection.update({ where: { id: user.id }, data: { updatedAt: new Date() } }));
  }

  // Si Backoffice no responde y no hay proyeccion, se arma con lo que trae el token.
  profile ??= await prisma.userProfileProjection.create({
    data: { id: user.id, email: user.email, roles: user.roles.join(",") }
  });

  return { ...serializeProfile(profile), source: "backoffice" };
}

export async function profilesById(userIds: string[]) {
  const profiles = await prisma.userProfileProjection.findMany({ where: { id: { in: [...new Set(userIds)] } } });
  return new Map(profiles.map((profile) => [profile.id, serializeProfile(profile)]));
}
