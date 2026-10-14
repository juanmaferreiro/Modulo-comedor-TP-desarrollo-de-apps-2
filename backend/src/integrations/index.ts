import { createRemoteJWKSet, JWTVerifyGetKey } from "jose";
import { config } from "../config";
import { coreBackoffice } from "./core/backoffice";
import { coreEvents } from "./core/events";
import { coreWallet } from "./core/wallet";
import { demoBackoffice, demoEvents, demoWallet } from "./demo/adapters";
import { localKeySet } from "./demo/mockCore";
import { createTokenVerifier } from "./jwt";
import { Integrations } from "./types";

function buildIntegrations(): Integrations {
  if (config.mode === "demo") {
    let keySet: Promise<JWTVerifyGetKey> | null = null;
    const demoKeys: JWTVerifyGetKey = async (header, token) => (await (keySet ??= localKeySet()))(header, token);

    return { mode: "demo", tokens: createTokenVerifier(demoKeys), wallet: demoWallet, backoffice: demoBackoffice, events: demoEvents };
  }

  // jose cachea el JWKS y solo lo vuelve a pedir si aparece un `kid` desconocido.
  const coreKeys = createRemoteJWKSet(new URL("/.well-known/jwks.json", config.core.url));
  return { mode: "core", tokens: createTokenVerifier(coreKeys), wallet: coreWallet, backoffice: coreBackoffice, events: coreEvents };
}

export const integrations = buildIntegrations();
