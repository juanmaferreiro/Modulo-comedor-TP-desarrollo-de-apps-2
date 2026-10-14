import { randomUUID } from "node:crypto";
import { NextFunction, Request, Response } from "express";
import { runWithContext } from "../utils/context";

// Toma X-Correlation-Id del gateway (o lo genera), lo devuelve en la respuesta
// y lo deja disponible para logs, llamadas a CORE y eventos.
export function correlation(req: Request, res: Response, next: NextFunction) {
  const incoming = req.header("X-Correlation-Id");
  const correlationId = incoming && incoming.length <= 100 ? incoming : randomUUID();
  res.setHeader("X-Correlation-Id", correlationId);
  runWithContext({ correlationId }, next);
}
