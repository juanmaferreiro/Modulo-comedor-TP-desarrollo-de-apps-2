// Reinicia la base de la DEMO con los datos preseteados.
// El modo integrado no se siembra: sedes, tarifas y usuarios llegan desde Backoffice/CORE.
process.env.INTEGRATION_MODE = "demo";

async function main() {
  const { resetDemoData } = await import("../src/integrations/demo/seed");
  const { prisma } = await import("../src/lib/prisma");

  await resetDemoData();
  await prisma.$disconnect();
  console.log("Base demo reiniciada con los datos preseteados.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
