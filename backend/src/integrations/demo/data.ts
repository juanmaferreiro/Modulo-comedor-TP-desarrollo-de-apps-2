// Datos preseteados del modo DEMO. Simulan lo que en el sistema integrado
// llega desde otros modulos: identidades y perfiles (Backoffice), sedes (Backoffice),
// tarifa de reserva (Backoffice) y saldo inicial de la billetera (CORE).
// Los UUID son fijos para que la demo sea reproducible.

export const DEMO_SITES = [
  {
    id: "5f0c2a8e-1b7d-4c3a-9e21-6a4f8d2b7c10",
    name: "Sede Monserrat",
    address: "Lima 757, CABA",
    diningLocationId: "a1e7c9d2-3f4b-4a6c-8d1e-2b3c4d5e6f70",
    capacity: 120,
    status: "ACTIVE"
  },
  {
    id: "8b3d6e1f-2a4c-4d5e-9f60-7a8b9c0d1e21",
    name: "Sede Belgrano",
    address: "Zabala 1837, CABA",
    diningLocationId: "b2f8d0e3-4a5c-4b7d-9e2f-3c4d5e6f7a81",
    capacity: 80,
    status: "ACTIVE"
  }
] as const;

export const DEMO_RATE = {
  rateType: "DINING_RESERVATION",
  amount: "1500.00",
  currency: "ARS",
  effectiveFrom: "2026-08-01T03:00:00.000Z"
};

export const DEMO_USERS = [
  {
    id: "ba310c57-a684-4dbf-a4a4-905fcfbefa08",
    email: "sofia.perez@uade.edu.ar",
    firstName: "Sofia",
    lastName: "Perez",
    legajo: "1104521",
    career: "Ingenieria en Informatica",
    roles: ["STUDENT"],
    permissions: ["wallet:read:self", "wallet:credit:self", "dining:reserve"],
    status: "ACTIVE",
    initialBalanceCents: 50_000_000,
    initialConcept: "SCHOLARSHIP"
  },
  {
    id: "3c9e2d41-7b8a-4f6e-a5d3-1e2f3a4b5c6d",
    email: "martin.gomez@uade.edu.ar",
    firstName: "Martin",
    lastName: "Gomez",
    legajo: "D-2087",
    career: null,
    roles: ["TEACHER"],
    permissions: ["wallet:read:self", "wallet:credit:self", "dining:reserve"],
    status: "ACTIVE",
    initialBalanceCents: 50_000_000,
    initialConcept: "PAYROLL"
  },
  {
    id: "7d4f1a2b-9c8e-4d3f-b6a5-2c1d0e9f8a7b",
    email: "laura.admin@uade.edu.ar",
    firstName: "Laura",
    lastName: "Fernandez",
    legajo: "A-0412",
    career: null,
    roles: ["ADMIN", "OPERATIONS_ADMIN"],
    permissions: ["wallet:read:self", "wallet:credit:self", "dining:manage", "campus-events:manage"],
    status: "ACTIVE",
    initialBalanceCents: 500_000,
    initialConcept: "PAYROLL"
  }
] as const;

// stock: unidades disponibles por dia. Hay uno agotado y algunos con pocas unidades para mostrarlo en la demo.
const monserratItems = [
  { name: "Milanesa con pure", description: "Milanesa crocante con pure de papas", category: "MAIN", priceCents: 420000, imageUrl: "/images/milanesa.jpg", stock: 25 },
  { name: "Bowl de pollo teriyaki", description: "Arroz, pollo grillado, vegetales y salsa teriyaki", category: "MAIN", priceCents: 480000, imageUrl: "/images/bowl.jpg", stock: 20 },
  { name: "Pasta filetto", description: "Penne con salsa de tomate, albahaca y queso", category: "MAIN", priceCents: 390000, imageUrl: "/images/pasta.jpg", stock: 15 },
  { name: "Ensalada Caesar", description: "Lechuga, croutons, parmesano y aderezo Caesar", category: "MAIN", priceCents: 360000, imageUrl: "/images/ensalada.jpg", stock: 4 },
  { name: "Brownie", description: "Brownie humedo con nueces", category: "DESSERT", priceCents: 160000, imageUrl: "/images/brownie.jpg", stock: 12 },
  { name: "Limonada", description: "Limonada natural con menta", category: "DRINK", priceCents: 120000, imageUrl: "/images/limonada.jpg", stock: 30 },
  { name: "Agua mineral", description: "Botella 500ml", category: "DRINK", priceCents: 90000, imageUrl: "/images/agua.jpg", stock: 40 },
  { name: "Cafe frio", description: "Cafe frio con leche", category: "DRINK", priceCents: 140000, imageUrl: "/images/cafe-frio.jpg", stock: 0 }
];

const belgranoItems = [
  { name: "Tarta de verdura", description: "Porcion individual con ensalada fresca", category: "MAIN", priceCents: 310000, imageUrl: "/images/tarta.jpg", stock: 18 },
  { name: "Hamburguesa UADE", description: "Medallon de carne, cheddar y papas rusticas", category: "MAIN", priceCents: 520000, imageUrl: "/images/hamburguesa.jpg", stock: 20 },
  { name: "Wrap veggie", description: "Tortilla integral, vegetales grillados y queso", category: "MAIN", priceCents: 340000, imageUrl: "/images/wrap.jpg", stock: 10 },
  { name: "Wok de arroz", description: "Arroz salteado con vegetales y huevo", category: "MAIN", priceCents: 410000, imageUrl: "/images/wok.jpg", stock: 15 },
  { name: "Cheesecake", description: "Porcion individual con frutos rojos", category: "DESSERT", priceCents: 190000, imageUrl: "/images/cheesecake.jpg", stock: 3 },
  { name: "Cafe", description: "Cafe chico", category: "DRINK", priceCents: 80000, imageUrl: "/images/cafe.jpg", stock: 50 },
  { name: "Jugo de naranja", description: "Exprimido natural", category: "DRINK", priceCents: 150000, imageUrl: "/images/jugo.jpg", stock: 0 },
  { name: "Agua saborizada", description: "Agua sabor pomelo 500ml", category: "DRINK", priceCents: 110000, imageUrl: "/images/agua-saborizada.jpg", stock: 35 }
];

// Catalogo propio del Comedor (no viene de otro modulo) que se precarga para la demo.
export const DEMO_CATALOG = [
  {
    siteId: DEMO_SITES[0].id,
    menuTitle: "Menu saludable Monserrat",
    items: monserratItems,
    slots: [
      { startTime: "12:00", endTime: "12:45", capacity: 30 },
      { startTime: "13:00", endTime: "13:45", capacity: 20 }
    ]
  },
  {
    siteId: DEMO_SITES[1].id,
    menuTitle: "Menu ejecutivo Belgrano",
    items: belgranoItems,
    slots: [{ startTime: "12:30", endTime: "13:15", capacity: 25 }]
  }
];
