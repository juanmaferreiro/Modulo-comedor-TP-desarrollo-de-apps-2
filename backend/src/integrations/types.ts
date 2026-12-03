import { AuthUser } from "../utils/http";

// Puertos hacia los otros modulos de UADEnet. Los services del Comedor solo conocen
// estas interfaces; la implementacion real (core/) o simulada (demo/) se elige al arrancar.

export interface TokenVerifier {
  // Token de usuario emitido por CORE (RS256, validado localmente contra el JWKS).
  verifyUser(token: string): Promise<AuthUser>;
  // Token de servicio de otro modulo (sub = "service:<nombre>"). Devuelve el nombre del servicio.
  verifyService(token: string): Promise<string>;
}

export type DebitRequest = {
  userId: string;
  amountCents: number;
  concept: string;
  externalReference: string;
  idempotencyKey: string;
  description: string;
  metadata?: Record<string, unknown>;
};

export type WalletResult = { transactionId: string; balanceAfter?: string };

export interface WalletGateway {
  // Lanza HttpError 422 WALLET_INSUFFICIENT_FUNDS si no hay saldo y 503 WALLET_UNAVAILABLE
  // si CORE no responde y la reconciliacion por externalReference no encontro el cobro.
  debit(request: DebitRequest): Promise<WalletResult>;
  // Reversa total (sin amount). ALREADY_REVERSED se trata como exito.
  reverse(request: { transactionId: string; reason: string; idempotencyKey: string }): Promise<WalletResult>;
}

export type BackofficeUser = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  legajo?: string | null;
  career?: string | null;
  roles: string[];
  status: string;
};

export type BackofficeSite = {
  id: string;
  name: string;
  address: string;
  diningLocationId?: string | null;
  capacity?: number | null;
  // Estado del espacio COMEDOR (ACTIVE, MAINTENANCE, ...). undefined = no se pudo saber.
  diningStatus?: string | null;
  status: string;
};

export type BackofficeRate = {
  rateType: string;
  // null = tarifa global; si no, la tarifa propia de esa sede (ambito POR_SEDE).
  siteId: string | null;
  amount: string;
  currency: string;
  effectiveFrom: string;
};

export interface BackofficeGateway {
  fetchUser(userId: string): Promise<BackofficeUser | null>;
  fetchSites(): Promise<BackofficeSite[]>;
  // Todas las tarifas DINING_RESERVATION: la global y las de cada sede. null si Backoffice no responde.
  fetchDiningRates(): Promise<BackofficeRate[] | null>;
}

export type EventEnvelope = {
  specVersion: "1.0";
  eventId: string;
  eventType: string;
  source: string;
  occurredAt: string;
  subject: string;
  correlationId: string;
  causationId: string | null;
  actor: { type: "service" | "user"; id: string };
  data: Record<string, unknown>;
};

export type PublishResult = { status: "ACCEPTED" } | { status: "RETRY" | "FAILED"; error: string };

export interface EventPublisher {
  publish(envelope: EventEnvelope): Promise<PublishResult>;
}

export type Integrations = {
  mode: "core" | "demo";
  tokens: TokenVerifier;
  wallet: WalletGateway;
  backoffice: BackofficeGateway;
  events: EventPublisher;
};
