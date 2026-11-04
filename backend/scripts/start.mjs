// Arranque en produccion (Railway): aplica las migraciones sobre la base del modo elegido
// y levanta la API compilada. La base es SQLite en un volumen (ej. file:/data/core.db).
import { execSync } from "node:child_process";

const mode = process.env.INTEGRATION_MODE ?? "core";
const urlVar = mode === "demo" ? "DEMO_DATABASE_URL" : "CORE_DATABASE_URL";
const url = process.env[urlVar] ?? (mode === "demo" ? "file:./demo.db" : "file:./core.db");

console.log(`Migrando la base (${urlVar}=${url})`);
execSync("npx prisma migrate deploy", { stdio: "inherit", env: { ...process.env, DATABASE_URL: url } });

await import("../dist/server.js");
