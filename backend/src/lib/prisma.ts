import { PrismaClient } from "@prisma/client";
import { config } from "../config";

// Cada modo usa su propia base para no mezclar datos reales con los de la demo.
// La ruta relativa se resuelve desde prisma/schema.prisma. Se usa una variable propia
// (no DATABASE_URL) porque Prisma carga backend/.env solo y pisaria la eleccion por modo.
const url = (config.mode === "demo" ? process.env.DEMO_DATABASE_URL : process.env.CORE_DATABASE_URL)
  ?? (config.mode === "demo" ? "file:./demo.db" : "file:./core.db");

export const prisma = new PrismaClient({ datasources: { db: { url } } });
