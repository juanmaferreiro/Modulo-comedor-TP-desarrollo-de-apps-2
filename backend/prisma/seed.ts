import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

function date(value: string) {
  return new Date(`${value}T00:00:00.000Z`);
}

async function main() {
  const passwordHash = await bcrypt.hash("uade1234", 10);
  await prisma.walletTransaction.deleteMany();
  await prisma.purchaseItem.deleteMany();
  await prisma.purchase.deleteMany();
  await prisma.attendance.deleteMany();
  await prisma.reservation.deleteMany();
  await prisma.menuItem.deleteMany();
  await prisma.menu.deleteMany();
  await prisma.diningSlot.deleteMany();
  await prisma.campus.deleteMany();
  await prisma.user.deleteMany();
  await prisma.$executeRawUnsafe("DELETE FROM sqlite_sequence");

  await prisma.user.createMany({
    data: [
      { name: "Sofia Perez", email: "sofia.perez@uade.edu.ar", role: "STUDENT", balance: 12000 },
      { name: "Martin Gomez", email: "martin.gomez@uade.edu.ar", role: "TEACHER", balance: 9000 },
      { name: "Laura Admin", email: "laura.admin@uade.edu.ar", role: "DINING_ADMIN", balance: 5000 }
    ].map((user) => ({ ...user, passwordHash }))
  });

  const monserrat = await prisma.campus.create({ data: { name: "Sede Monserrat", address: "Lima 757, CABA" } });
  const belgrano = await prisma.campus.create({ data: { name: "Sede Belgrano", address: "Zabala 1837, CABA" } });

  await prisma.diningSlot.createMany({
    data: [
      { campusId: monserrat.id, date: date("2026-09-10"), startTime: "12:00", endTime: "12:45", capacity: 2 },
      { campusId: monserrat.id, date: date("2026-09-10"), startTime: "13:00", endTime: "13:45", capacity: 3 },
      { campusId: belgrano.id, date: date("2026-09-10"), startTime: "12:30", endTime: "13:15", capacity: 2 }
    ]
  });

  const menuMonserrat = await prisma.menu.create({ data: { campusId: monserrat.id, date: date("2026-09-10"), title: "Menu saludable Monserrat" } });
  const menuBelgrano = await prisma.menu.create({ data: { campusId: belgrano.id, date: date("2026-09-10"), title: "Menu ejecutivo Belgrano" } });

  await prisma.menuItem.createMany({
    data: [
      { menuId: menuMonserrat.id, name: "Milanesa con pure", description: "Milanesa crocante con pure de papas", category: "MAIN", price: 4200, imageUrl: "/images/milanesa.svg" },
      { menuId: menuMonserrat.id, name: "Bowl de pollo teriyaki", description: "Arroz, pollo grillado, vegetales y salsa teriyaki", category: "MAIN", price: 4800, imageUrl: "/images/bowl.svg" },
      { menuId: menuMonserrat.id, name: "Pasta filetto", description: "Penne con salsa de tomate, albahaca y queso", category: "MAIN", price: 3900, imageUrl: "/images/pasta.svg" },
      { menuId: menuMonserrat.id, name: "Ensalada Caesar", description: "Lechuga, croutons, parmesano y aderezo Caesar", category: "MAIN", price: 3600, imageUrl: "/images/ensalada.svg" },
      { menuId: menuMonserrat.id, name: "Brownie", description: "Brownie humedo con nueces", category: "DESSERT", price: 1600, imageUrl: "/images/brownie.svg" },
      { menuId: menuMonserrat.id, name: "Limonada", description: "Limonada natural con menta", category: "DRINK", price: 1200, imageUrl: "/images/limonada.svg" },
      { menuId: menuMonserrat.id, name: "Agua mineral", description: "Botella 500ml", category: "DRINK", price: 900, imageUrl: "/images/agua.svg" },
      { menuId: menuMonserrat.id, name: "Cafe frio", description: "Cafe frio con leche", category: "DRINK", price: 1400, imageUrl: "/images/cafe-frio.svg" },
      { menuId: menuBelgrano.id, name: "Tarta de verdura", description: "Porcion individual con ensalada fresca", category: "MAIN", price: 3100, imageUrl: "/images/tarta.svg" },
      { menuId: menuBelgrano.id, name: "Hamburguesa UADE", description: "Medallon de carne, cheddar y papas rusticas", category: "MAIN", price: 5200, imageUrl: "/images/hamburguesa.svg" },
      { menuId: menuBelgrano.id, name: "Wrap veggie", description: "Tortilla integral, vegetales grillados y queso", category: "MAIN", price: 3400, imageUrl: "/images/wrap.svg" },
      { menuId: menuBelgrano.id, name: "Wok de arroz", description: "Arroz salteado con vegetales y huevo", category: "MAIN", price: 4100, imageUrl: "/images/wok.svg" },
      { menuId: menuBelgrano.id, name: "Cheesecake", description: "Porcion individual con frutos rojos", category: "DESSERT", price: 1900, imageUrl: "/images/cheesecake.svg" },
      { menuId: menuBelgrano.id, name: "Cafe", description: "Cafe chico", category: "DRINK", price: 800, imageUrl: "/images/cafe.svg" },
      { menuId: menuBelgrano.id, name: "Jugo de naranja", description: "Exprimido natural", category: "DRINK", price: 1500, imageUrl: "/images/jugo.svg" },
      { menuId: menuBelgrano.id, name: "Agua saborizada", description: "Agua sabor pomelo 500ml", category: "DRINK", price: 1100, imageUrl: "/images/agua-saborizada.svg" }
    ]
  });
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (error) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });
