import { NextFunction, Request, Response } from "express";
import { correlationId, log } from "../utils/context";
import { HttpError } from "../utils/http";

const titles: Record<number, string> = {
  400: "Solicitud invalida",
  401: "No autenticado",
  403: "Sin permiso",
  404: "No encontrado",
  409: "Conflicto",
  422: "Regla de negocio",
  429: "Demasiadas solicitudes",
  500: "Error interno",
  502: "Error en un modulo externo",
  503: "Servicio no disponible"
};

// Todos los errores salen en application/problem+json (contrato CORE §13).
function sendProblem(req: Request, res: Response, status: number, code: string, detail: string, extra: Record<string, unknown> = {}) {
  res.status(status).type("application/problem+json").send(JSON.stringify({
    type: `https://uadenet.local/errors/${code.toLowerCase().replace(/_/g, "-")}`,
    title: titles[status] ?? "Error",
    status,
    code,
    detail,
    instance: req.originalUrl,
    correlationId: correlationId(),
    ...extra
  }));
}

export function notFound(req: Request, res: Response) {
  sendProblem(req, res, 404, "NOT_FOUND", "Recurso inexistente");
}

export function errorHandler(err: Error & { status?: number; type?: string }, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    sendProblem(req, res, err.status, err.code, err.message, err.extra);
    return;
  }

  // JSON mal formado en el body.
  if (err.type === "entity.parse.failed") {
    sendProblem(req, res, 400, "INVALID_JSON", "El body no es un JSON valido");
    return;
  }

  // Prisma: registro inexistente al actualizar.
  if ((err as { code?: string }).code === "P2025") {
    sendProblem(req, res, 404, "NOT_FOUND", "Recurso inexistente");
    return;
  }

  log.error("Error no controlado", { error: err.message, stack: err.stack });
  sendProblem(req, res, 500, "INTERNAL_ERROR", "Error interno");
}
