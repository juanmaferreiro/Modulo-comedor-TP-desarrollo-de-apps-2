import { config } from "../config";
import { prisma } from "../lib/prisma";
import { log } from "../utils/context";
import { bookingWindow, toDateInput } from "../utils/dates";
import { listActiveSites } from "./site.service";

// Catalogo inicial del modo integrado. Las sedes vienen de Backoffice; el menu y los turnos
// son del Comedor. Para cada sede activa y cada dia de la ventana de reserva se completa
// lo que falte: si el admin ya cargo un menu (o turnos) para ese dia, no se toca.
// Las fotos se sirven desde el frontend (frontend/public/images).

type StarterItem = { name: string; description: string; category: "MAIN" | "DESSERT" | "DRINK"; priceCents: number; imageUrl: string; stock: number };
type StarterMenu = { title: string; items: StarterItem[]; slots: { startTime: string; endTime: string; capacity: number }[] };

const MENUS: Record<string, StarterMenu> = {
  monserrat: {
    title: "Menu saludable Monserrat",
    items: [
      { name: "Milanesa con pure", description: "Milanesa crocante con pure de papas", category: "MAIN", priceCents: 420000, imageUrl: "/images/milanesa.jpg", stock: 30 },
      { name: "Bowl de pollo teriyaki", description: "Arroz, pollo grillado, vegetales y salsa teriyaki", category: "MAIN", priceCents: 480000, imageUrl: "/images/bowl.jpg", stock: 25 },
      { name: "Pasta filetto", description: "Penne con salsa de tomate, albahaca y queso", category: "MAIN", priceCents: 390000, imageUrl: "/images/pasta.jpg", stock: 25 },
      { name: "Ensalada Caesar", description: "Lechuga, croutons, parmesano y aderezo Caesar", category: "MAIN", priceCents: 360000, imageUrl: "/images/ensalada.jpg", stock: 20 },
      { name: "Brownie", description: "Brownie humedo con nueces", category: "DESSERT", priceCents: 160000, imageUrl: "/images/brownie.jpg", stock: 20 },
      { name: "Limonada", description: "Limonada natural con menta", category: "DRINK", priceCents: 120000, imageUrl: "/images/limonada.jpg", stock: 40 },
      { name: "Agua mineral", description: "Botella 500ml", category: "DRINK", priceCents: 90000, imageUrl: "/images/agua.jpg", stock: 50 },
      { name: "Cafe frio", description: "Cafe frio con leche", category: "DRINK", priceCents: 140000, imageUrl: "/images/cafe-frio.jpg", stock: 30 }
    ],
    slots: [
      { startTime: "12:00", endTime: "12:45", capacity: 40 },
      { startTime: "13:00", endTime: "13:45", capacity: 40 }
    ]
  },
  recoleta: {
    title: "Menu ejecutivo Recoleta",
    items: [
      { name: "Hamburguesa UADE", description: "Medallon de carne, cheddar y papas rusticas", category: "MAIN", priceCents: 520000, imageUrl: "/images/hamburguesa.jpg", stock: 25 },
      { name: "Wok de arroz", description: "Arroz salteado con vegetales y huevo", category: "MAIN", priceCents: 410000, imageUrl: "/images/wok.jpg", stock: 25 },
      { name: "Wrap veggie", description: "Tortilla integral, vegetales grillados y queso", category: "MAIN", priceCents: 340000, imageUrl: "/images/wrap.jpg", stock: 20 },
      { name: "Tarta de verdura", description: "Porcion individual con ensalada fresca", category: "MAIN", priceCents: 310000, imageUrl: "/images/tarta.jpg", stock: 20 },
      { name: "Cheesecake", description: "Porcion individual con frutos rojos", category: "DESSERT", priceCents: 190000, imageUrl: "/images/cheesecake.jpg", stock: 20 },
      { name: "Cafe", description: "Cafe chico", category: "DRINK", priceCents: 80000, imageUrl: "/images/cafe.jpg", stock: 60 },
      { name: "Jugo de naranja", description: "Exprimido natural", category: "DRINK", priceCents: 150000, imageUrl: "/images/jugo.jpg", stock: 30 },
      { name: "Agua saborizada", description: "Agua sabor pomelo 500ml", category: "DRINK", priceCents: 110000, imageUrl: "/images/agua-saborizada.jpg", stock: 40 }
    ],
    slots: [
      { startTime: "12:30", endTime: "13:15", capacity: 35 },
      { startTime: "13:30", endTime: "14:15", capacity: 35 }
    ]
  },
  pilar: {
    title: "Menu del campus Pilar",
    items: [
      { name: "Milanesa al plato", description: "Milanesa de ternera con pure de papas", category: "MAIN", priceCents: 400000, imageUrl: "/images/milanesa.jpg", stock: 30 },
      { name: "Pasta del dia", description: "Penne con salsa filetto y queso rallado", category: "MAIN", priceCents: 370000, imageUrl: "/images/pasta.jpg", stock: 25 },
      { name: "Bowl veggie", description: "Arroz integral, vegetales asados y semillas", category: "MAIN", priceCents: 430000, imageUrl: "/images/bowl.jpg", stock: 20 },
      { name: "Wrap de pollo", description: "Tortilla integral, pollo grillado y vegetales", category: "MAIN", priceCents: 360000, imageUrl: "/images/wrap.jpg", stock: 20 },
      { name: "Brownie", description: "Brownie humedo con nueces", category: "DESSERT", priceCents: 160000, imageUrl: "/images/brownie.jpg", stock: 20 },
      { name: "Cafe", description: "Cafe chico", category: "DRINK", priceCents: 80000, imageUrl: "/images/cafe.jpg", stock: 60 },
      { name: "Limonada", description: "Limonada natural con menta", category: "DRINK", priceCents: 120000, imageUrl: "/images/limonada.jpg", stock: 40 },
      { name: "Agua mineral", description: "Botella 500ml", category: "DRINK", priceCents: 90000, imageUrl: "/images/agua.jpg", stock: 50 }
    ],
    slots: [
      { startTime: "12:00", endTime: "12:45", capacity: 30 },
      { startTime: "13:00", endTime: "13:45", capacity: 30 }
    ]
  }
};

// Sede que no esta en la lista (Backoffice puede sumar otras): menu generico.
const DEFAULT_MENU: StarterMenu = { ...MENUS.monserrat, title: "Menu del dia" };

function menuFor(siteName: string) {
  const name = siteName.toLowerCase();
  const key = Object.keys(MENUS).find((candidate) => name.includes(candidate));
  return key ? MENUS[key] : { ...DEFAULT_MENU, title: `Menu del dia ${siteName.replace(/^sede\s+/i, "")}` };
}

function bookingDays() {
  const { from, to } = bookingWindow();
  const days: Date[] = [];
  for (const day = new Date(from); day <= to; day.setUTCDate(day.getUTCDate() + 1)) days.push(new Date(day));
  return days;
}

export async function ensureStarterCatalog() {
  if (config.mode !== "core" || !config.starterCatalog) return;

  const sites = await listActiveSites();
  if (sites.length === 0) {
    log.info("Catalogo inicial: todavia no hay sedes de Backoffice");
    return;
  }

  for (const site of sites) {
    const menu = menuFor(site.name);

    for (const day of bookingDays()) {
      const created: string[] = [];

      if (!await prisma.menu.findFirst({ where: { siteId: site.id, date: day } })) {
        await prisma.menu.create({ data: { siteId: site.id, date: day, title: menu.title, items: { create: menu.items } } });
        created.push("menu");
      }

      if (!await prisma.diningSlot.findFirst({ where: { siteId: site.id, date: day } })) {
        await prisma.diningSlot.createMany({ data: menu.slots.map((slot) => ({ ...slot, siteId: site.id, date: day })) });
        created.push("turnos");
      }

      if (created.length) log.info("Catalogo inicial cargado", { siteId: site.id, site: site.name, date: toDateInput(day), created });
    }
  }
}
