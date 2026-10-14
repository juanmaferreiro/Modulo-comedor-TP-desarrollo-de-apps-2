import { app } from "./app";
import { config } from "./config";
import { ensureDemoData } from "./integrations/demo/seed";
import { startWorker } from "./worker";

async function main() {
  if (config.mode === "demo") {
    await ensureDemoData();
  }

  startWorker();

  app.listen(config.port, () => {
    const description = config.mode === "demo"
      ? "DEMO (CORE y Backoffice simulados con datos preseteados)"
      : `INTEGRADO (CORE en ${config.core.url})`;
    console.log(`UADEnet Comedor API escuchando en http://localhost:${config.port} - modo ${description}`);
    console.log(`Documentacion: http://localhost:${config.port}/docs`);
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
