import { NextFunction, Request, Response } from "express";
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from "../config";

// Identidad del usuario tomada del JWT de CORE (sub = userId generado por Backoffice).
export type AuthUser = {
  id: string;
  email: string;
  roles: string[];
  permissions: string[];
};

export type AuthRequest = Request & { user?: AuthUser; service?: string; rawBody?: Buffer };

// Error de negocio con status HTTP y `code` estable (contrato CORE §13: programar contra `code`).
export class HttpError extends Error {
  constructor(public status: number, public code: string, detail: string, public extra: Record<string, unknown> = {}) {
    super(detail);
  }
}

export function asyncHandler(handler: (req: AuthRequest, res: Response, next: NextFunction) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    handler(req as AuthRequest, res, next).catch(next);
  };
}

export function siteDateQuery(req: Request) {
  return { siteId: String(req.query.siteId ?? ""), date: String(req.query.date ?? "") };
}

// Paginacion por cursor opaco (contrato CORE §2). El cursor codifica el offset.
export function pageQuery(req: Request) {
  const limit = Math.min(Math.max(Number(req.query.limit) || DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE);
  const cursor = typeof req.query.cursor === "string" ? req.query.cursor : "";
  const offset = cursor ? Number(Buffer.from(cursor, "base64url").toString()) || 0 : 0;
  return { limit, offset };
}

export function page<T>(rows: T[], { limit, offset }: { limit: number; offset: number }) {
  // Se pide limit + 1 filas para saber si hay pagina siguiente.
  const items = rows.slice(0, limit);
  const nextCursor = rows.length > limit ? Buffer.from(String(offset + limit)).toString("base64url") : null;
  return { items, nextCursor };
}

export function list<T>(items: T[]) {
  return { items, nextCursor: null };
}
