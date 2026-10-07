import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

function bookingDays() {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
  return [0, 1, 2, 3].map((offset) => {
    const day = new Date(`${today}T00:00:00.000Z`);
    day.setUTCDate(day.getUTCDate() + offset);
    return day;
  });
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

  const monserratItems = [
    { name: "Milanesa con pure", description: "Milanesa crocante con pure de papas", category: "MAIN", price: 4200, imageUrl: "/images/milanesa.svg" },
    { name: "Bowl de pollo teriyaki", description: "Arroz, pollo grillado, vegetales y salsa teriyaki", category: "MAIN", price: 4800, imageUrl: "/images/bowl.svg" },
    { name: "Pasta filetto", description: "Penne con salsa de tomate, albahaca y queso", category: "MAIN", price: 3900, imageUrl: "/images/pasta.svg" },
    { name: "Ensalada Caesar", description: "Lechuga, croutons, parmesano y aderezo Caesar", category: "MAIN", price: 3600, imageUrl: "/images/ensalada.svg" },
    { name: "Brownie", description: "Brownie humedo con nueces", category: "DESSERT", price: 1600, imageUrl: "/images/brownie.svg" },
    { name: "Limonada", description: "Limonada natural con menta", category: "DRINK", price: 1200, imageUrl: "/images/limonada.svg" },
    { name: "Agua mineral", description: "Botella 500ml", category: "DRINK", price: 900, imageUrl: "/images/agua.svg" },
    { name: "Cafe frio", description: "Cafe frio con leche", category: "DRINK", price: 1400, imageUrl: "/images/cafe-frio.svg" }
  ];
  const belgranoItems = [
    { name: "Tarta de verdura", description: "Porcion individual con ensalada fresca", category: "MAIN", price: 3100, imageUrl: "/images/tarta.svg" },
    { name: "Hamburguesa UADE", description: "Medallon de carne, cheddar y papas rusticas", category: "MAIN", price: 5200, imageUrl: "/images/hamburguesa.svg" },
    { name: "Wrap veggie", description: "Tortilla integral, vegetales grillados y queso", category: "MAIN", price: 3400, imageUrl: "/images/wrap.svg" },
    { name: "Wok de arroz", description: "Arroz salteado con vegetales y huevo", category: "MAIN", price: 4100, imageUrl: "/images/wok.svg" },
    { name: "Cheesecake", description: "Porcion individual con frutos rojos", category: "DESSERT", price: 1900, imageUrl: "/images/cheesecake.svg" },
    { name: "Cafe", description: "Cafe chico", category: "DRINK", price: 800, imageUrl: "/images/cafe.svg" },
    { name: "Jugo de naranja", description: "Exprimido natural", category: "DRINK", price: 1500, imageUrl: "/images/jugo.svg" },
    { name: "Agua saborizada", description: "Agua sabor pomelo 500ml", category: "DRINK", price: 1100, imageUrl: "/images/agua-saborizada.svg" }
  ];

  // Datos para hoy y los proximos 3 dias (ventana de reserva).
  for (const day of bookingDays()) {
    await prisma.diningSlot.createMany({
      data: [
        { campusId: monserrat.id, date: day, startTime: "12:00", endTime: "12:45", capacity: 30 },
        { campusId: monserrat.id, date: day, startTime: "13:00", endTime: "13:45", capacity: 20 },
        { campusId: belgrano.id, date: day, startTime: "12:30", endTime: "13:15", capacity: 25 }
      ]
    });

    const menuMonserrat = await prisma.menu.create({ data: { campusId: monserrat.id, date: day, title: "Menu saludable Monserrat" } });
    const menuBelgrano = await prisma.menu.create({ data: { campusId: belgrano.id, date: day, title: "Menu ejecutivo Belgrano" } });

    await prisma.menuItem.createMany({
      data: [
        ...monserratItems.map((item) => ({ ...item, menuId: menuMonserrat.id })),
        ...belgranoItems.map((item) => ({ ...item, menuId: menuBelgrano.id }))
      ]
    });
  }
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
