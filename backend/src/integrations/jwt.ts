import { JWTPayload, JWTVerifyGetKey, jwtVerify } from "jose";
import { config } from "../config";
import { AuthUser, HttpError } from "../utils/http";
import { TokenVerifier } from "./types";

function asList(value: unknown) {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === "string" && value) return value.split(",");
  return [];
}

// Validacion local del JWT (contrato CORE §4): firma RS256, iss, aud y exp.
// La clave sale del JWKS cacheado; nunca se llama a CORE por cada request.
export function createTokenVerifier(keys: JWTVerifyGetKey): TokenVerifier {
  async function verify(token: string): Promise<JWTPayload> {
    try {
      const { payload } = await jwtVerify(token, keys, {
        algorithms: ["RS256"],
        issuer: config.core.jwtIssuer,
        audience: config.core.jwtAudience
      });
      return payload;
    } catch {
      throw new HttpError(401, "AUTH_TOKEN_INVALID", "Token invalido o vencido");
    }
  }

  return {
    async verifyUser(token) {
      const payload = await verify(token);

      if (!payload.sub || payload.sub.startsWith("service:")) {
        throw new HttpError(401, "AUTH_TOKEN_INVALID", "Se esperaba un token de usuario");
      }

      const user: AuthUser = {
        id: payload.sub,
        email: String(payload.email ?? ""),
        roles: asList(payload.roles),
        permissions: asList(payload.permissions)
      };
      return user;
    },

    async verifyService(token) {
      const payload = await verify(token);

      if (!payload.sub?.startsWith("service:")) {
        throw new HttpError(403, "FORBIDDEN", "Se esperaba un token de servicio");
      }

      return String(payload.service ?? payload.sub.slice("service:".length));
    }
  };
}
