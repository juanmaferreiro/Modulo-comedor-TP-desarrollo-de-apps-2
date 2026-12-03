import { createHmac, timingSafeEqual } from "node:crypto";
import { NextFunction, Response } from "express";
import { config, DINING_MANAGE_PERMISSION } from "../config";
import { integrations } from "../integrations";
import { log } from "../utils/context";
import { AuthRequest, HttpError, asyncHandler } from "../utils/http";

function bearer(req: AuthRequest) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    throw new HttpError(401, "AUTH_TOKEN_MISSING", "Token requerido");
  }
  return header.slice(7);
}

// Firma del gateway de CORE (X-Core-Signature). Texto firmado, separado por "\n":
// metodo, ruta recibida sin query, sub del usuario, X-Correlation-Id y X-Core-Timestamp (ms).
function verifyGatewaySignature(req: AuthRequest, sub: string) {
  const secret = config.gateway.signatureSecret;
  if (!secret || config.mode !== "core") return;

  const signature = req.header("X-Core-Signature") ?? "";
  const timestamp = req.header("X-Core-Timestamp") ?? "";
  const correlationId = req.header("X-Correlation-Id") ?? "";

  if (!signature || !timestamp || !correlationId) {
    throw new HttpError(401, "GATEWAY_SIGNATURE_MISSING", "La request tiene que llegar por el gateway de CORE");
  }

  const sentAt = Number(timestamp);
  if (!Number.isFinite(sentAt) || Math.abs(Date.now() - sentAt) > config.gateway.maxClockSkewMs) {
    throw new HttpError(401, "GATEWAY_SIGNATURE_EXPIRED", "X-Core-Timestamp fuera de la ventana permitida");
  }

  const path = req.originalUrl.split("?")[0];
  const signed = [req.method.toUpperCase(), path, sub, correlationId, timestamp].join("\n");
  const expected = Buffer.from(createHmac("sha256", secret).update(signed).digest("hex"));
  const received = Buffer.from(signature.trim().toLowerCase());

  // Comparacion en tiempo constante.
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) {
    log.error("Firma del gateway invalida", { method: req.method, path });
    throw new HttpError(401, "GATEWAY_SIGNATURE_INVALID", "Firma del gateway invalida");
  }
}

// Usuario final. Aunque el gateway ya valido el token, lo validamos de nuevo
// (defensa en profundidad, contrato §4) y la identidad sale SOLO del token.
// Ademas se valida la firma del gateway con el sub del token ya verificado.
export const requireAuth = asyncHandler(async (req, _res, next) => {
  const user = await integrations.tokens.verifyUser(bearer(req));
  verifyGatewaySignature(req, user.id);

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

// "service:analytics", "analytics-service" o "analytics" -> "analytics".
function moduleName(service: string) {
  return service.trim().toLowerCase().replace(/^service:/, "").replace(/-service$/, "");
}

// Otro modulo llamando con su token de servicio (endpoints /internal/v1/*).
// W-29: CORE le pone el mismo aud a todos los tokens de servicio, asi que ademas de validar el
// token se exige que el modulo este en la lista de la ruta (config.internalAccess).
export function requireService(allowed: readonly string[]) {
  const allowedModules = new Set(allowed.map(moduleName));

  return asyncHandler(async (req, _res, next) => {
    const service = moduleName(await integrations.tokens.verifyService(bearer(req)));
    const declared = req.header("X-Service-Name");

    if (declared && moduleName(declared) !== service) {
      throw new HttpError(403, "FORBIDDEN", "X-Service-Name no coincide con el token");
    }

    if (!allowedModules.has(service)) {
      log.error("Modulo sin acceso a una ruta interna", { service, path: req.originalUrl.split("?")[0] });
      throw new HttpError(403, "FORBIDDEN", `El modulo ${service} no tiene acceso a esta ruta`);
    }

    req.service = service;
    next();
  });
}

// Solo existe en modo demo (CORE simulado y herramientas para la presentacion).
export function demoOnly(_req: AuthRequest, _res: Response, next: NextFunction) {
  if (config.mode !== "demo") {
    next(new HttpError(404, "NOT_FOUND", "Recurso inexistente"));
    return;
  }
  next();
}
