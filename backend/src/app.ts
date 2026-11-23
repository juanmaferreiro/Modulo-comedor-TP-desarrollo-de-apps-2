import cors from "cors";
import express from "express";
import swaggerUi from "swagger-ui-express";
import { config } from "./config";
import { openApiDocument } from "./docs/openapi";
import { correlation } from "./middlewares/correlation";
import { errorHandler, notFound } from "./middlewares/errorHandler";
import { demoCoreRouter, diningRouter, healthRouter, internalRouter } from "./routes";
import { AuthRequest } from "./utils/http";

export const app = express();

app.use(correlation);
// Origin exacto + credentials (no "*"): el frontend llama al gateway con credentials: "include".
app.use(cors({ origin: config.corsOrigins, credentials: true, exposedHeaders: ["X-Correlation-Id"] }));
// Se guarda el body crudo para validar la firma HMAC de los webhooks de CORE.
// 1mb: las imagenes de los platos subidas desde el admin viajan como data URL (ya achicadas).
app.use(express.json({ limit: "1mb", verify: (req, _res, buf) => { (req as AuthRequest).rawBody = buf; } }));

app.use(healthRouter);
app.get("/docs-json", (_req, res) => { res.json(openApiDocument); });
app.use("/docs", swaggerUi.serve, swaggerUi.setup(openApiDocument));

if (config.mode === "demo") {
  app.use(demoCoreRouter);
}

app.use("/internal/v1", internalRouter);
app.use("/api/v1/dining", diningRouter);
app.use("/api/v1", diningRouter);

app.use(notFound);
app.use(errorHandler);
