import { NextFunction, Response } from "express";
import { config, DINING_MANAGE_PERMISSION } from "../config";
import { integrations } from "../integrations";
import { AuthRequest, HttpError, asyncHandler } from "../utils/http";

function bearer(req: AuthRequest) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    throw new HttpError(401, "AUTH_TOKEN_MISSING", "Token requerido");
  }
  return header.slice(7);
}

// Usuario final. Aunque el gateway ya valido el token, lo validamos de nuevo
// (defensa en profundidad, contrato §4) y la identidad sale SOLO del token.
export const requireAuth = asyncHandler(async (req, _res, next) => {
  const user = await integrations.tokens.verifyUser(bearer(req));

  // Si vino por el gateway, X-User-Id tiene que coincidir con el sub del token.
  const gatewayUserId = req.header("X-User-Id");
  if (gatewayUserId && gatewayUserId !== user.id) {
    throw new HttpError(401, "AUTH_IDENTITY_MISMATCH", "La identidad del gateway no coincide con el token");
  }

  req.user = user;
  next();
});

export function requireDiningAdmin(req: AuthRequest, _res: Response, next: NextFunction) {
  if (!req.user?.permissions.includes(DINING_MANAGE_PERMISSION)) {
    next(new HttpError(403, "FORBIDDEN", "Permisos insuficientes"));
    return;
  }
  next();
}

// Otro modulo llamando con su token de servicio (endpoints /internal/v1/*).
export const requireService = asyncHandler(async (req, _res, next) => {
  const service = await integrations.tokens.verifyService(bearer(req));
  const declared = req.header("X-Service-Name");

  if (declared && declared.replace(/-service$/, "") !== service) {
    throw new HttpError(403, "FORBIDDEN", "X-Service-Name no coincide con el token");
  }

  req.service = service;
  next();
});

// Solo existe en modo demo (CORE simulado y herramientas para la presentacion).
export function demoOnly(_req: AuthRequest, _res: Response, next: NextFunction) {
  if (config.mode !== "demo") {
    next(new HttpError(404, "NOT_FOUND", "Recurso inexistente"));
    return;
  }
  next();
}
