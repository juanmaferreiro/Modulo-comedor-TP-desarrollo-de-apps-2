import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ACCESS, AccessMode, api, currentMode, dining, login, logout as apiLogout, Money, SessionUser, setSessionExpiredHandler } from "./api";
import "./styles.css";

type Profile = { id: string; email: string; firstName: string; lastName: string; fullName: string; legajo: string | null; career: string | null; roles: string[] };
type Site = { id: string; name: string; address: string };
type Rate = Money & { rateType: string; effectiveFrom: string; siteId: string | null; source: string };
type MenuItem = { id: string; menuId: string; name: string; description: string; category: string; price: Money; imageUrl: string; available: boolean; stock: number; soldOut: boolean };
type Menu = { id: string; siteId: string; date: string; title: string; active: boolean; items?: MenuItem[] };
type Slot = { id: string; siteId: string; date: string; startTime: string; endTime: string; capacity: number; active: boolean; availableSeats: number; reservationCost: Money };
type Reservation = { id: string; slotId: string; checkInCode: string; status: string; cancellationReason: string | null; checkInDeadline: string; cost: Money; refundStatus: string; slot: { id: string; startTime: string; endTime: string; date: string }; site?: { id: string; name: string }; user?: { id: string; fullName: string; email: string } };
type Transaction = { transactionId: string; type: string; concept: string; amount: string; description: string; createdAt: string };
type Pickup = { code?: string | null; date: string; status: "PENDING" | "PICKED_UP"; pickedUpAt: string | null };
type Purchase = { id: string; siteId: string; total: Money; createdAt: string; site?: { id: string; name: string }; user?: { id: string; fullName: string; email: string }; pickup: Pickup | null; items: Array<{ id: string; name: string; quantity: number; subtotal: Money }> };
type Dashboard = { reservationsTotal: number; reservationsAttended: number; totalCapacity: number; purchasesTotal: number; purchaseRevenue: Money };
type OutboxEvent = { eventId: string; eventType: string; status: string; attempts: number; createdAt: string; envelope: { data: Record<string, unknown> } };
type InboxMessage = { eventId: string; eventType: string; result: string | null; processedAt: string };
type DemoInfo = { password: string; users: Array<{ email: string; fullName: string; roles: string[] }> };
type Paged<T> = { items: T[]; nextCursor: string | null };
type CartItem = MenuItem & { quantity: number };
type ModalState = { type: "purchase" } | { type: "reservation"; slot: Slot } | null;
type AdminForm = "menu" | "item" | "slot" | null;
type AdminSection = "overview" | "menus" | "slots" | "integrations";
type View = "menu" | "activity" | "purchases" | "attendance" | "pickup" | "admin";
type Toast = { text: string; kind: "ok" | "error" } | null;

const DINING_ADMIN = "OPERATIONS_ADMIN";
// El panel admin se habilita por permiso, igual que en el backend.
const DINING_MANAGE = "dining:manage";
const emptyDashboard: Dashboard = { reservationsTotal: 0, reservationsAttended: 0, totalCapacity: 0, purchasesTotal: 0, purchaseRevenue: { amount: "0.00", currency: "ARS" } };
type ImageMode = "preset" | "link" | "file";

function imageModeOf(url: string): ImageMode {
  if (url.startsWith("data:")) return "file";
  return /^https?:\/\//i.test(url) ? "link" : "preset";
}

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const MAX_IMAGE_SIDE = 640;

// Achica la imagen elegida en el navegador y la devuelve como data URL jpeg, para que ocupe poco en la base.
function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) return reject(new Error("Elegí una imagen png, jpg, webp o gif."));
    if (file.size > MAX_UPLOAD_BYTES) return reject(new Error("La imagen pesa más de 5 MB."));

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const context = canvas.getContext("2d")!;
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(objectUrl);
      resolve(canvas.toDataURL("image/jpeg", 0.82));
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("No se pudo leer la imagen."));
    };
    img.src = objectUrl;
  });
}

// Fotos reales incluidas en el portal (Wikimedia Commons, ver public/images/CREDITOS.md).
const photoLabels: Record<string, string> = {
  milanesa: "Milanesa con puré", bowl: "Bowl de arroz y pollo", pasta: "Pasta con salsa", ensalada: "Ensalada Caesar",
  hamburguesa: "Hamburguesa con papas", wrap: "Wrap", wok: "Arroz salteado", tarta: "Tarta de verdura",
  brownie: "Brownie", cheesecake: "Cheesecake", cafe: "Café", "cafe-frio": "Café frío",
  limonada: "Limonada", jugo: "Jugo de naranja", agua: "Agua", "agua-saborizada": "Agua saborizada"
};
const imageOptions = Object.keys(photoLabels).map((name) => `/images/${name}.jpg`);
const photoLabel = (url: string) => photoLabels[url.replace("/images/", "").replace(/\.(jpg|svg)$/, "")] ?? url;
const categoryLabels: Record<string, string> = { MAIN: "Principal", DRINK: "Bebida", DESSERT: "Postre", SNACK: "Snack" };
const categoryFilters = ["ALL", "MAIN", "DRINK", "DESSERT", "SNACK"];
const roleLabels: Record<string, string> = { STUDENT: "Alumno", TEACHER: "Docente", ADMIN: "Administrativo", OPERATIONS_ADMIN: "Admin comedor" };
const conceptLabels: Record<string, string> = { DINING_RESERVATION: "Reserva de comedor", DINING_PURCHASE: "Compra en comedor", REFUND: "Reintegro", TOP_UP: "Carga de saldo", SCHOLARSHIP: "Beca", PAYROLL: "Sueldo" };

// Ventana de reserva: hoy y los proximos 3 dias (igual que valida el backend).
const BOOKING_WINDOW_DAYS = 3;

function localDateInput(offsetDays = 0) {
  const day = new Date();
  day.setDate(day.getDate() + offsetDays);
  return day.toLocaleDateString("en-CA");
}

const minBookingDate = localDateInput();
const maxBookingDate = localDateInput(BOOKING_WINDOW_DAYS);

function clampBookingDate(value: string) {
  if (!value || value < minBookingDate) return minBookingDate;
  return value > maxBookingDate ? maxBookingDate : value;
}

// El dinero llega como string decimal (contrato CORE); solo se convierte para mostrarlo.
function formatMoney(value: Money | string | number) {
  const amount = typeof value === "object" ? Number(value.amount) : Number(value);
  return `$${amount.toLocaleString("es-AR", { maximumFractionDigits: 2 })}`;
}

function multiply(price: Money, quantity: number) {
  return Number(price.amount) * quantity;
}

function formatDate(value: string) {
  const [year, month, day] = value.slice(0, 10).split("-");
  return `${day}/${month}/${year}`;
}

function statusLabel(reservation: Pick<Reservation, "status" | "cancellationReason">) {
  if (reservation.status === "ATTENDED") return "Presente";
  if (reservation.status === "CANCELLED") return reservation.cancellationReason === "NO_SHOW" ? "Ausente" : "Cancelada";
  return "Pendiente";
}

// Pocas unidades: se avisa "Quedan N" en la tarjeta del plato.
const LOW_STOCK = 5;

function pickupLabel(pickup: Pickup | null) {
  if (!pickup) return "Sin código";
  return pickup.status === "PICKED_UP" ? "Retirado" : "Por retirar";
}

function formatDateTime(value: string) {
  return new Date(value).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" });
}

function formatTime(value: string) {
  return new Date(value).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" });
}

function roleLabel(roles: string[]) {
  const role = roles.includes(DINING_ADMIN) ? DINING_ADMIN : roles[0];
  return roleLabels[role] ?? role ?? "Usuario";
}

function Logo({ inverted = false }: { inverted?: boolean }) {
  return (
    <span className={`logo ${inverted ? "logo-inverted" : ""}`}>
      <span className="logo-mark">U</span>
      <span className="logo-text"><b>UADE<i>NET</i></b>{!inverted && <small>Sistema de Comedor</small>}</span>
    </span>
  );
}

function Icon({ name }: { name: "cart" | "calendar" | "bag" | "x" | "check" | "refresh" | "card" }) {
  const paths: Record<string, React.ReactNode> = {
    cart: <><path d="M6.2 6h15l-1.7 8.4a2 2 0 0 1-2 1.6H9.1a2 2 0 0 1-2-1.6L5.2 4H2" /><circle cx="9.5" cy="20" r="1.5" /><circle cx="17.5" cy="20" r="1.5" /></>,
    calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></>,
    bag: <><rect x="4" y="9" width="16" height="12" rx="2" /><path d="M8 9V7a4 4 0 0 1 8 0v2" /></>,
    x: <path d="M6 6l12 12M18 6L6 18" />,
    check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
    refresh: <><path d="M20 11a8 8 0 0 0-14-4M4 4v4h4" /><path d="M4 13a8 8 0 0 0 14 4M20 20v-4h-4" /></>,
    card: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 10h18" /></>
  };
  return <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">{paths[name]}</svg>;
}

const emptyItemForm = (menuId = "") => ({ id: "", menuId, name: "", description: "", category: "MAIN", price: "1000.00", imageUrl: "/images/bowl.jpg", available: true, stock: 20 });
const emptySlotForm = () => ({ id: "", startTime: "12:00", endTime: "12:45", capacity: 10, active: true });

function App() {
  const [accessMode, setAccessMode] = useState<AccessMode>("demo");
  const [sessionUser, setSessionUser] = useState<SessionUser | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [balance, setBalance] = useState<Money>({ amount: "0.00", currency: "ARS" });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState("");
  const [demoInfo, setDemoInfo] = useState<DemoInfo | null>(null);
  const [sites, setSites] = useState<Site[]>([]);
  const [siteId, setSiteId] = useState("");
  const [rate, setRate] = useState<Rate | null>(null);
  const [date, setDate] = useState(minBookingDate);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [adminReservations, setAdminReservations] = useState<Reservation[]>([]);
  const [adminMenus, setAdminMenus] = useState<Menu[]>([]);
  const [adminSlots, setAdminSlots] = useState<Slot[]>([]);
  const [dashboard, setDashboard] = useState<Dashboard>(emptyDashboard);
  const [outbox, setOutbox] = useState<OutboxEvent[]>([]);
  const [inbox, setInbox] = useState<InboxMessage[]>([]);
  const [simulatedRate, setSimulatedRate] = useState("1800.00");
  const [toast, setToast] = useState<Toast>(null);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [isPurchasing, setIsPurchasing] = useState(false);
  const [modal, setModal] = useState<ModalState>(null);
  const [view, setView] = useState<View>("menu");
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [activeAdminForm, setActiveAdminForm] = useState<AdminForm>(null);
  const [adminSection, setAdminSection] = useState<AdminSection>("overview");
  const [isUserPanelOpen, setIsUserPanelOpen] = useState(false);
  const [isCartPanelOpen, setIsCartPanelOpen] = useState(false);
  const [attSlotId, setAttSlotId] = useState("");
  const [attCode, setAttCode] = useState("");
  const [attFound, setAttFound] = useState<Reservation | null>(null);
  const [attFeedback, setAttFeedback] = useState<{ text: string; kind: "ok" | "error" } | null>(null);
  const [attFilter, setAttFilter] = useState<"ALL" | "RESERVED" | "ATTENDED">("ALL");
  const [adminPurchases, setAdminPurchases] = useState<Purchase[]>([]);
  const [pickupCode, setPickupCode] = useState("");
  const [pickupFound, setPickupFound] = useState<Purchase | null>(null);
  const [pickupFeedback, setPickupFeedback] = useState<{ text: string; kind: "ok" | "error" } | null>(null);
  const [pickupFilter, setPickupFilter] = useState<"ALL" | "PENDING" | "PICKED_UP">("ALL");
  const [menuForm, setMenuForm] = useState({ id: "", title: "Menu del dia", active: true });
  const [itemForm, setItemForm] = useState(emptyItemForm());
  const [imageMode, setImageMode] = useState<ImageMode>("preset");
  const [slotForm, setSlotForm] = useState(emptySlotForm());

  const isAdmin = sessionUser?.permissions?.includes(DINING_MANAGE) ?? false;
  const isDemo = currentMode() === "demo";
  const displayName = profile?.fullName || sessionUser?.email || "";
  const selectedSite = sites.find((site) => site.id === siteId);
  const cartTotal = cart.reduce((sum, item) => sum + multiply(item.price, item.quantity), 0);
  const cartQuantity = cart.reduce((sum, item) => sum + item.quantity, 0);
  const visibleItems = categoryFilter === "ALL" ? items : items.filter((item) => item.category === categoryFilter);
  const attSlot = adminSlots.find((slot) => slot.id === attSlotId) ?? adminSlots[0];
  const attReservations = adminReservations.filter((reservation) => reservation.slotId === attSlot?.id);
  const attVisible = attReservations.filter((reservation) => attFilter === "ALL" || reservation.status === attFilter);
  const pickupVisible = adminPurchases.filter((purchase) => pickupFilter === "ALL" || purchase.pickup?.status === pickupFilter);
  const pickedUpCount = adminPurchases.filter((purchase) => purchase.pickup?.status === "PICKED_UP").length;
  const adminItems = adminMenus.flatMap((menu) => menu.items ?? []);

  function notify(text: string, kind: "ok" | "error" = "ok") {
    setToast({ text, kind });
  }

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    setSessionExpiredHandler(() => {
      resetSession();
      setAuthError("Tu sesión expiró. Volvé a ingresar.");
    });
  }, []);

  // En modo demo se muestran los usuarios preseteados que "envía" Backoffice.
  useEffect(() => {
    if (accessMode !== "demo") return;
    fetch(`${ACCESS.demo.baseUrl}/api/v1/demo/info`)
      .then((response) => response.json())
      .then((info: DemoInfo) => setDemoInfo(info))
      .catch(() => setDemoInfo(null));
  }, [accessMode]);

  async function signIn(mode: AccessMode, userEmail: string, userPassword: string) {
    setAuthError("");
    try {
      const user = await login(mode, userEmail, userPassword);
      setSessionUser(user);
      setView("menu");
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "No se pudo ingresar");
    }
  }

  async function submitAuth(event: React.FormEvent) {
    event.preventDefault();

    if (!email.endsWith("@uade.edu.ar")) {
      setAuthError("Usá tu mail institucional @uade.edu.ar.");
      return;
    }

    await signIn(accessMode, email, password);
  }

  async function loadWallet() {
    // Saldo y movimientos son de CORE: GET /api/v1/wallets/me -> { walletId, userId, balance, currency, updatedAt }.
    const [wallet, movements] = await Promise.all([
      api<{ balance: string; currency: string }>("/api/v1/wallets/me"),
      api<Paged<Transaction>>("/api/v1/wallets/me/transactions?limit=20")
    ]);
    setBalance({ amount: wallet.balance, currency: wallet.currency });
    setTransactions(movements.items);
  }

  async function loadData() {
    if (!sessionUser) return;

    try {
      const [profileData, siteData] = await Promise.all([
        // Consumimos los datos del usuario para el perfil (modulo Backoffice)
        api<Profile>(dining("/profile/me")),
        // Consumimos las sedes disponibles (modulo Backoffice)
        api<Paged<Site>>(dining("/sites"))
      ]);

      setProfile(profileData);
      setSites(siteData.items);

      const activeSite = siteData.items.some((site) => site.id === siteId) ? siteId : siteData.items[0]?.id ?? "";
      if (activeSite !== siteId) {
        setSiteId(activeSite);
        return;
      }
      if (!activeSite) return;

      const query = `siteId=${activeSite}&date=${date}`;
      const [menuData, slotData, reservationData, purchaseData, rateData] = await Promise.all([
        api<{ menu: Menu }>(dining(`/menus?${query}`)).catch(() => ({ menu: { items: [] as MenuItem[] } as Menu })),
        api<Paged<Slot>>(dining(`/slots?${query}`)).catch(() => ({ items: [] as Slot[] })),
        api<Paged<Reservation>>(dining("/reservations/me?limit=50")),
        api<Paged<Purchase>>(dining("/purchases/me?limit=50")),
        // Consumimos el monto de la reserva (modulo Backoffice): es por sede, con la global de respaldo
        api<Rate>(dining(`/rates/current?siteId=${activeSite}`)).catch(() => null)
      ]);

      setRate(rateData);
      setItems(menuData.menu.items ?? []);
      setSlots(slotData.items);
      setReservations(reservationData.items);
      setPurchases(purchaseData.items);
      await loadWallet();
      if (sessionUser.permissions?.includes(DINING_MANAGE)) await loadAdminData(activeSite);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Error cargando datos", "error");
    }
  }

  async function loadAdminData(activeSite = siteId) {
    const query = `siteId=${activeSite}&date=${date}`;
    const [menusData, slotsData, reservationsData, purchasesData, dashboardData, outboxData, inboxData] = await Promise.all([
      api<Paged<Menu>>(dining(`/admin/menus?${query}`)),
      api<Paged<Slot>>(dining(`/admin/slots?${query}`)).catch(() => ({ items: [] as Slot[] })),
      api<Paged<Reservation>>(dining(`/admin/reservations?${query}`)),
      api<Paged<Purchase>>(dining(`/admin/purchases?${query}`)),
      api<Dashboard>(dining(`/admin/dashboard?${query}`)),
      api<Paged<OutboxEvent>>(dining("/admin/events/outbox?limit=15")),
      api<Paged<InboxMessage>>(dining("/admin/events/inbox?limit=15"))
    ]);

    setAdminMenus(menusData.items);
    setAdminSlots(slotsData.items);
    setAdminReservations(reservationsData.items);
    setAdminPurchases(purchasesData.items);
    setDashboard(dashboardData);
    setOutbox(outboxData.items);
    setInbox(inboxData.items);
    if (menusData.items[0] && !itemForm.menuId) setItemForm((current) => ({ ...current, menuId: menusData.items[0].id }));
  }

  useEffect(() => {
    loadData();
  }, [sessionUser, siteId, date]);

  useEffect(() => {
    setAttFound(null);
    setAttFeedback(null);
    setAttCode("");
  }, [siteId, date, attSlotId]);

  useEffect(() => {
    setPickupFound(null);
    setPickupFeedback(null);
    setPickupCode("");
  }, [siteId, date]);

  // Al recargar el menu se actualiza el stock de lo que ya esta en el carrito.
  useEffect(() => {
    setCart((current) => current.flatMap((cartItem) => {
      const fresh = items.find((item) => item.id === cartItem.id);
      if (!fresh) return [cartItem];
      const quantity = Math.min(cartItem.quantity, fresh.stock);
      return quantity > 0 ? [{ ...fresh, quantity }] : [];
    }));
  }, [items]);

  // Un pedido es de una sede y del menu de un dia (ahi se retira): si cambian, se vacia el carrito.
  function changeSite(next: string) {
    if (next === siteId) return;
    if (cart.length > 0) notify("Vaciamos el carrito: cada pedido se arma y se retira en una sola sede.");
    setCart([]);
    setSiteId(next);
  }

  function changeDate(value: string) {
    const next = clampBookingDate(value);
    if (next === date) return;
    if (cart.length > 0) notify("Vaciamos el carrito: cada pedido es del menú de un solo día.");
    setCart([]);
    setDate(next);
  }

  function addToCart(item: MenuItem) {
    const inCart = cart.find((cartItem) => cartItem.id === item.id)?.quantity ?? 0;
    if (item.stock <= inCart) {
      notify(item.stock <= 0 ? `${item.name} está agotado.` : `Solo quedan ${item.stock} unidades de ${item.name}.`, "error");
      return;
    }
    setCart((current) => {
      const existing = current.find((cartItem) => cartItem.id === item.id);
      if (existing) return current.map((cartItem) => cartItem.id === item.id ? { ...cartItem, quantity: cartItem.quantity + 1 } : cartItem);
      return [...current, { ...item, quantity: 1 }];
    });
    notify(`${item.name} agregado al carrito.`);
  }

  function updateCartQuantity(itemId: string, quantity: number) {
    if (quantity <= 0) setCart((current) => current.filter((item) => item.id !== itemId));
    else setCart((current) => current.map((item) => item.id === itemId ? { ...item, quantity: Math.min(quantity, item.stock) } : item));
  }

  async function confirmPurchase() {
    if (cart.length === 0) return;
    setIsPurchasing(true);
    try {
      const result = await api<{ purchase: Purchase }>(dining("/purchases"), { method: "POST", body: JSON.stringify({ siteId, items: cart.map((item) => ({ menuItemId: item.id, quantity: item.quantity })) }) });
      setCart([]);
      setModal(null);
      setIsCartPanelOpen(false);
      notify(result.purchase.pickup?.code ? `Compra confirmada. Tu código de retiro es ${result.purchase.pickup.code}.` : "Compra confirmada exitosamente");
      await loadData();
    } catch (error) {
      notify(error instanceof Error ? error.message : "No se pudo confirmar la compra", "error");
      // Si fallo por stock, se relee el menu para mostrar lo que queda.
      await loadData();
    } finally {
      setIsPurchasing(false);
    }
  }

  async function reserve(slot: Slot) {
    try {
      await api(dining("/reservations"), { method: "POST", body: JSON.stringify({ slotId: slot.id }) });
      setModal(null);
      notify("Reserva confirmada. El reintegro queda pendiente de asistencia.");
      await loadData();
    } catch (error) {
      setModal(null);
      notify(error instanceof Error ? error.message : "No se pudo reservar", "error");
    }
  }

  async function cancelReservation(reservation: Reservation) {
    await guarded(async () => {
      await api(dining(`/reservations/${reservation.id}/cancel`), { method: "PATCH" });
      notify("Reserva cancelada.");
      await loadData();
    });
  }

  async function guarded(action: () => Promise<void>) {
    try {
      await action();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Error inesperado", "error");
    }
  }

  const saveMenu = (event: React.FormEvent) => {
    event.preventDefault();
    return guarded(async () => {
      await api(dining(menuForm.id ? `/admin/menus/${menuForm.id}` : "/admin/menus"), { method: menuForm.id ? "PUT" : "POST", body: JSON.stringify({ siteId, date, title: menuForm.title, active: menuForm.active }) });
      setMenuForm({ id: "", title: "Menu del dia", active: true });
      setActiveAdminForm(null);
      notify("Menú guardado para la sede seleccionada.");
      await loadData();
    });
  };

  const saveItem = (event: React.FormEvent) => {
    event.preventDefault();
    return guarded(async () => {
      if (!itemForm.menuId) {
        notify("Primero creá o seleccioná un menú.", "error");
        return;
      }
      if (!itemForm.imageUrl) {
        notify("Elegí una imagen para el plato.", "error");
        return;
      }
      if (imageMode === "link" && !/^https?:\/\/\S+$/i.test(itemForm.imageUrl)) {
        notify("El link de la imagen tiene que empezar con http:// o https://", "error");
        return;
      }
      const payload = { name: itemForm.name, description: itemForm.description, category: itemForm.category, price: itemForm.price, imageUrl: itemForm.imageUrl, available: itemForm.available, stock: itemForm.stock };
      await api(dining(itemForm.id ? `/admin/menu-items/${itemForm.id}` : `/admin/menus/${itemForm.menuId}/items`), { method: itemForm.id ? "PUT" : "POST", body: JSON.stringify(payload) });
      setItemForm(emptyItemForm(itemForm.menuId));
      setActiveAdminForm(null);
      notify("Plato guardado.");
      await loadData();
    });
  };

  const saveSlot = (event: React.FormEvent) => {
    event.preventDefault();
    return guarded(async () => {
      await api(dining(slotForm.id ? `/admin/slots/${slotForm.id}` : "/admin/slots"), { method: slotForm.id ? "PUT" : "POST", body: JSON.stringify({ siteId, date, startTime: slotForm.startTime, endTime: slotForm.endTime, capacity: slotForm.capacity, active: slotForm.active }) });
      setSlotForm(emptySlotForm());
      setActiveAdminForm(null);
      notify("Turno guardado.");
      await loadData();
    });
  };

  const toggleMenu = (menu: Menu) => guarded(async () => {
    await api(dining(`/admin/menus/${menu.id}/status`), { method: "PATCH", body: JSON.stringify({ active: !menu.active }) });
    await loadData();
  });

  const toggleItem = (item: MenuItem) => guarded(async () => {
    await api(dining(`/admin/menu-items/${item.id}/status`), { method: "PATCH", body: JSON.stringify({ available: !item.available }) });
    await loadData();
  });

  const toggleSlot = (slot: Slot) => guarded(async () => {
    await api(dining(`/admin/slots/${slot.id}/status`), { method: "PATCH", body: JSON.stringify({ active: !slot.active }) });
    await loadData();
  });

  // Demo: simula que Backoffice publica backoffice.rate.changed.v1.
  const simulateRateChange = (event: React.FormEvent) => {
    event.preventDefault();
    return guarded(async () => {
      await api("/api/v1/demo/backoffice-events", {
        method: "POST",
        body: JSON.stringify({ eventType: "backoffice.rate.changed.v1", data: { rateType: "DINING_RESERVATION", amount: simulatedRate, currency: "ARS", effectiveFrom: new Date().toISOString() } })
      });
      notify(`Backoffice informó una nueva tarifa de ${formatMoney(simulatedRate)}.`);
      await loadData();
    });
  };

  async function markAttendance(reservation: Reservation) {
    try {
      const result = await api<{ refund: { status: string } }>(dining("/admin/attendance"), { method: "POST", body: JSON.stringify({ reservationId: reservation.id }) });
      setAttFound(null);
      setAttCode("");
      setAttFeedback({
        text: result.refund.status === "DONE"
          ? `Asistencia registrada. Reintegro de ${formatMoney(reservation.cost)} acreditado.`
          : `Asistencia registrada. El reintegro de ${formatMoney(reservation.cost)} se acreditará cuando responda la billetera institucional.`,
        kind: "ok"
      });
      await loadData();
    } catch (error) {
      setAttFeedback({ text: error instanceof Error ? error.message : "No se pudo registrar asistencia", kind: "error" });
    }
  }

  // Retiro de pedidos: el backend valida que el pedido sea de esta sede y que ya sea su dia.
  async function searchPickupCode(event: React.FormEvent) {
    event.preventDefault();
    setPickupFound(null);
    try {
      const result = await api<{ purchase: Purchase }>(dining(`/admin/purchases/by-code?siteId=${siteId}&code=${pickupCode.trim()}`));
      setPickupFound(result.purchase);
      setPickupFeedback(null);
    } catch (error) {
      setPickupFeedback({ text: error instanceof Error ? error.message : "No se pudo buscar el pedido", kind: "error" });
    }
  }

  async function confirmPickup(purchase: Purchase) {
    try {
      await api(dining(`/admin/purchases/${purchase.id}/pickup`), { method: "POST", body: JSON.stringify({ siteId }) });
      setPickupFound(null);
      setPickupCode("");
      setPickupFeedback({ text: `Pedido de ${purchase.user?.fullName ?? "el usuario"} entregado.`, kind: "ok" });
      await loadData();
    } catch (error) {
      setPickupFeedback({ text: error instanceof Error ? error.message : "No se pudo registrar el retiro", kind: "error" });
    }
  }

  function searchCode(event: React.FormEvent) {
    event.preventDefault();
    const found = attReservations.find((reservation) => reservation.checkInCode === attCode.trim());
    setAttFound(found ?? null);
    setAttFeedback(found ? null : { text: "No encontramos una reserva con ese código en este turno.", kind: "error" });
  }

  function resetSession() {
    setSessionUser(null);
    setProfile(null);
    setCart([]);
    setView("menu");
    setIsCartPanelOpen(false);
    setIsUserPanelOpen(false);
  }

  async function logout() {
    await apiLogout();
    resetSession();
  }

  function goTo(next: View) {
    setView(next);
    setIsUserPanelOpen(false);
    setIsCartPanelOpen(false);
    window.scrollTo({ top: 0 });
  }

  function openItemForm(item?: MenuItem) {
    const fallbackMenu = adminMenus[0]?.id ?? "";
    setItemForm(item
      ? { id: item.id, menuId: item.menuId, name: item.name, description: item.description, category: item.category, price: item.price.amount, imageUrl: item.imageUrl || "/images/bowl.jpg", available: item.available, stock: item.stock }
      : emptyItemForm(itemForm.menuId || fallbackMenu));
    setImageMode(item ? imageModeOf(item.imageUrl || "/images/bowl.jpg") : "preset");
    setActiveAdminForm("item");
  }

  function changeImageMode(mode: ImageMode) {
    setImageMode(mode);
    const keep = itemForm.imageUrl !== "" && imageModeOf(itemForm.imageUrl) === mode;
    setItemForm({ ...itemForm, imageUrl: keep ? itemForm.imageUrl : mode === "preset" ? imageOptions[0] : "" });
  }

  async function pickImageFile(file?: File) {
    if (!file) return;
    try {
      const dataUrl = await fileToDataUrl(file);
      setItemForm((current) => ({ ...current, imageUrl: dataUrl }));
    } catch (error) {
      notify(error instanceof Error ? error.message : "No se pudo cargar la imagen.", "error");
    }
  }

  function openSlotForm(slot?: Slot) {
    setSlotForm(slot ? { id: slot.id, startTime: slot.startTime, endTime: slot.endTime, capacity: slot.capacity, active: slot.active } : emptySlotForm());
    setActiveAdminForm("slot");
  }

  function openMenuForm(menu?: Menu) {
    setMenuForm(menu ? { id: menu.id, title: menu.title, active: menu.active } : { id: "", title: "Menu del dia", active: true });
    setActiveAdminForm("menu");
  }

  if (!sessionUser) {
    return (
      <main className="login-page">
        <div className="login-wrap">
          <Logo />
          <h1>Entrá a tu comedor</h1>
          <p className="login-sub">{ACCESS[accessMode].description}</p>
          <section className="login-card">
            <div className="auth-tabs">
              {(["core", "demo"] as const).map((mode) => (
                <button key={mode} type="button" className={accessMode === mode ? "tab-active" : ""} onClick={() => { setAccessMode(mode); setAuthError(""); }}>{ACCESS[mode].label}</button>
              ))}
            </div>
            <form onSubmit={submitAuth}>
              <label>Mail institucional<input value={email} onChange={(event) => setEmail(event.target.value)} placeholder="nombre@uade.edu.ar" /></label>
              <label>Contraseña<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Contraseña" /></label>
              {authError && <p className="form-error">{authError}</p>}
              <button className="btn btn-primary btn-block">{accessMode === "core" ? "Ingresar con UADEnet" : "Ingresar a la demo"}</button>
            </form>
            {accessMode === "demo" && (
              <div className="demo-users">
                <p>{demoInfo ? "Entrar directo como (usuarios preseteados que simulan identidades de Backoffice)" : "La API demo no responde. Levantala con npm run dev:demo."}</p>
                <div>
                  {demoInfo?.users.map((demo) => (
                    <button key={demo.email} type="button" onClick={() => signIn("demo", demo.email, demoInfo.password)}>
                      <span>{demo.fullName.slice(0, 1)}</span>Entrar como {roleLabel(demo.roles).toLowerCase()}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      </main>
    );
  }

  const navItems: Array<{ view: View; label: string }> = isAdmin
    ? [{ view: "menu", label: "Menú" }, { view: "attendance", label: "Control asistencia" }, { view: "pickup", label: "Retiro de pedidos" }, { view: "admin", label: "Panel admin" }]
    : [{ view: "menu", label: "Menú" }, { view: "activity", label: "Mis reservas" }, { view: "purchases", label: "Mis compras" }];

  const siteSelect = (
    <label>Sede<select value={siteId} onChange={(event) => changeSite(event.target.value)}>{sites.map((site) => <option key={site.id} value={site.id}>{site.name}</option>)}</select></label>
  );

  const adminHeader = (
    <>
      <section className="hero hero-admin">
        <p className="eyebrow">Admin</p>
        <h1>Panel comedor</h1>
        <p className="hero-sub">Gestioná operación, menú, turnos y platos.</p>
        <p className="source-note source-note-dark">Consumimos las sedes disponibles (módulo Backoffice)</p>
        <div className="hero-controls">
          {siteSelect}
          <label>Fecha<input type="date" min={minBookingDate} max={maxBookingDate} value={date} onChange={(event) => changeDate(event.target.value)} /></label>
        </div>
      </section>
      <section className="metrics">
        <div><strong>{dashboard.reservationsTotal}</strong><span>Reservas</span></div>
        <div><strong className="text-green">{dashboard.reservationsAttended}</strong><span>Asistencias</span></div>
        <div><strong className="text-blue">{dashboard.totalCapacity}</strong><span>Cupo total</span></div>
        <div><strong>{formatMoney(dashboard.purchaseRevenue)}</strong><span>Facturación</span></div>
      </section>
    </>
  );

  return (
    <div className="app">
      <nav className="topbar">
        <div className="topbar-inner">
          <button className="logo-button" onClick={() => goTo("menu")} aria-label="Ir al menú"><Logo inverted /></button>
          <div className="nav-links">
            {navItems.map((item) => <button key={item.view} className={view === item.view ? "nav-active" : ""} onClick={() => goTo(item.view)}>{item.label}</button>)}
          </div>
          <div className="nav-actions">
            <span className={isDemo ? "mode-badge mode-demo" : "mode-badge"} title={ACCESS[currentMode()].description}>{isDemo ? "Demo" : "UADEnet"}</span>
            {!isAdmin && <button className="round-button" aria-label="Abrir carrito" onClick={() => { setIsCartPanelOpen(true); setIsUserPanelOpen(false); }}><Icon name="cart" />{cartQuantity > 0 && <b>{cartQuantity}</b>}</button>}
            <button className="round-button avatar" aria-label="Abrir perfil" onClick={() => { setIsUserPanelOpen(!isUserPanelOpen); setIsCartPanelOpen(false); }}>{displayName.slice(0, 1).toUpperCase()}</button>
          </div>
        </div>
      </nav>

      {isUserPanelOpen && (
        <>
          <div className="popover-dismiss" onClick={() => setIsUserPanelOpen(false)} />
          <aside className="user-popover">
            <div className="user-popover-head">
              <p className="source-note source-note-dark">Consumimos los datos del usuario para el perfil (módulo Backoffice)</p>
              <p className="eyebrow">Mi cuenta</p>
              <div className="user-line"><span className="avatar-big">{displayName.slice(0, 1).toUpperCase()}</span><div><strong>{displayName}</strong><small>{sessionUser.email}</small></div></div>
              <span className="role-pill">{roleLabel(sessionUser.roles)}</span>
              {(profile?.legajo || profile?.career) && <small className="profile-extra">{[profile.legajo && `Legajo ${profile.legajo}`, profile.career].filter(Boolean).join(" · ")}</small>}
            </div>
            <div className="user-popover-body">
              {!isAdmin && (
                <>
                  <div className="balance-box"><span>Saldo disponible</span><strong>{formatMoney(balance)}</strong></div>
                  <button className="menu-link" onClick={() => goTo("activity")}><Icon name="calendar" />Mis reservas y movimientos</button>
                  <button className="menu-link" onClick={() => goTo("purchases")}><Icon name="bag" />Historial de compras</button>
                </>
              )}
              <button className="logout-link" onClick={logout}>Cerrar sesión</button>
            </div>
          </aside>
        </>
      )}

      {isCartPanelOpen && (
        <>
          <div className="drawer-backdrop" onClick={() => setIsCartPanelOpen(false)} />
          <aside className="cart-drawer">
            <header>
              <div><h2>Tu carrito</h2><small>Saldo: <b>{formatMoney(balance)}</b></small></div>
              <button className="close-button" aria-label="Cerrar carrito" onClick={() => setIsCartPanelOpen(false)}><Icon name="x" /></button>
            </header>
            <div className="cart-list">
              {cart.length === 0 && <p className="empty">Agregá platos del menú para confirmar tu compra.</p>}
              {cart.map((item) => (
                <div className="cart-item" key={item.id}>
                  <img src={item.imageUrl || "/images/bowl.jpg"} alt={item.name} />
                  <div><strong>{item.name}</strong><span>{formatMoney(multiply(item.price, item.quantity))}</span></div>
                  <div className="quantity-control">
                    <button aria-label="Quitar uno" onClick={() => updateCartQuantity(item.id, item.quantity - 1)}>−</button>
                    <button aria-label="Agregar uno" disabled={item.quantity >= item.stock} title={item.quantity >= item.stock ? `Quedan ${item.stock}` : undefined} onClick={() => updateCartQuantity(item.id, item.quantity + 1)}>+</button>
                    <span>{item.quantity}</span>
                  </div>
                </div>
              ))}
            </div>
            <footer>
              <div className="total-line"><span>Total</span><strong>{formatMoney(cartTotal)}</strong></div>
              <button className="btn btn-primary btn-block" disabled={cart.length === 0 || isPurchasing} onClick={() => setModal({ type: "purchase" })}>Confirmar compra</button>
            </footer>
          </aside>
        </>
      )}

      <main className="page">
        {view === "menu" && (
          <>
            <section className="hero">
              <p className="eyebrow">Comedor · UADEnet</p>
              <h1>Reservá tu turno<br />y armá tu pedido</h1>
              <p className="source-note source-note-dark">Consumimos las sedes disponibles (módulo Backoffice)</p>
              <div className="hero-controls">
                {siteSelect}
                <label>Fecha<input type="date" min={minBookingDate} max={maxBookingDate} value={date} onChange={(event) => changeDate(event.target.value)} /></label>
              </div>
            </section>

            <section className="block">
              <div className="section-heading"><div><p className="eyebrow">Menú del día</p><h2>{selectedSite?.name ?? "Sede"}</h2></div><span>{visibleItems.length} opciones</span></div>
              <div className="chips">{categoryFilters.map((category) => <button key={category} className={categoryFilter === category ? "chip chip-active" : "chip"} onClick={() => setCategoryFilter(category)}>{category === "ALL" ? "Todos" : categoryLabels[category]}</button>)}</div>
              <div className="menu-grid">
                {visibleItems.map((item) => (
                  <article className={item.soldOut ? "food-card food-soldout" : "food-card"} key={item.id}>
                    <div className="food-photo">
                      <img src={item.imageUrl || "/images/bowl.jpg"} alt={item.name} />
                      <span className={`badge badge-${item.category.toLowerCase()}`}>{categoryLabels[item.category] ?? item.category}</span>
                      {item.soldOut ? <span className="stock-flag stock-out">Agotado</span> : item.stock <= LOW_STOCK && <span className="stock-flag stock-low">Quedan {item.stock}</span>}
                    </div>
                    <div className="food-card-body">
                      <h3>{item.name}</h3>
                      <p>{item.description}</p>
                      <div className="card-footer"><strong>{formatMoney(item.price)}</strong>{!isAdmin && <button className="btn btn-primary btn-small" disabled={item.soldOut} onClick={() => addToCart(item)}>{item.soldOut ? "Agotado" : "Agregar"}</button>}</div>
                    </div>
                  </article>
                ))}
                {visibleItems.length === 0 && <p className="empty">No hay menú publicado para la sede y fecha seleccionadas.</p>}
              </div>
            </section>

            <section className="block">
              <div className="section-heading"><div><p className="eyebrow">Turnos</p><h2>Elegí cuándo comer</h2></div><span className="soft-pill"><Icon name="refresh" />Costo reintegrable</span></div>
              <p className="source-note">Consumimos el endpoint con el monto de la reserva (módulo Backoffice){rate ? ` · tarifa vigente ${formatMoney(rate)}` : " · Backoffice todavía no informó la tarifa"}</p>
              <div className="slot-list">
                {slots.map((slot) => {
                  const soldOut = slot.availableSeats <= 0;
                  return (
                    <article className={soldOut ? "slot-card slot-soldout" : "slot-card"} key={slot.id}>
                      <div>
                        <h3>{slot.startTime} - {slot.endTime}</h3>
                        {soldOut ? <p className="text-red">Sin cupo disponible</p> : <p><span className={slot.availableSeats <= 5 ? "text-blue" : "text-green"}>{slot.availableSeats} lugares disponibles</span> · {formatMoney(slot.reservationCost)}</p>}
                      </div>
                      {!isAdmin && <button className="btn btn-primary btn-small" disabled={soldOut} onClick={() => setModal({ type: "reservation", slot })}>{soldOut ? "Agotado" : "Reservar"}</button>}
                    </article>
                  );
                })}
                {slots.length === 0 && <p className="empty">No hay turnos para la sede y fecha seleccionadas.</p>}
              </div>
            </section>
          </>
        )}

        {view === "activity" && (
          <section className="narrow">
            <p className="eyebrow">Mi actividad</p>
            <h1 className="page-title">Reservas y movimientos</h1>
            <div className="two-columns">
              <div>
                <h3 className="subtitle">Mis reservas</h3>
                {reservations.length === 0 && <p className="empty">No hay reservas todavía.</p>}
                {reservations.map((reservation) => (
                  <article className="card reservation-card" key={reservation.id}>
                    <header><code>RES-{reservation.id.slice(0, 8).toUpperCase()}</code><div><span className={`status-pill status-${reservation.status.toLowerCase()}`}>{statusLabel(reservation)}</span></div></header>
                    <div className="reservation-body">
                      <div className="reservation-line"><div><strong>{reservation.site?.name ?? "Comedor"}</strong><small>{`${formatDate(reservation.slot.date)} · ${reservation.slot.startTime} - ${reservation.slot.endTime}`}</small></div><span>{formatMoney(reservation.cost)}</span></div>
                      {reservation.status === "RESERVED" && (
                        <>
                          <div className="code-box"><p className="eyebrow">Código de ingreso</p><strong>{reservation.checkInCode.split("").join(" ")}</strong><small>Presentá este código al ingresar. Tenés hasta las {formatTime(reservation.checkInDeadline)} (10 minutos desde el inicio del turno); si no, la reserva se cancela sin reintegro.</small></div>
                          <button className="text-button" onClick={() => cancelReservation(reservation)}>Cancelar reserva</button>
                        </>
                      )}
                      {reservation.status === "ATTENDED" && <small className="muted">{reservation.refundStatus === "DONE" ? "Costo reintegrado a tu saldo." : "Reintegro en proceso."}</small>}
                      {reservation.cancellationReason === "NO_SHOW" && <small className="text-red">No te presentaste dentro de los 10 minutos de tolerancia. El costo no se reintegra.</small>}
                    </div>
                  </article>
                ))}
              </div>
              <article className="card movements">
                <h3>Movimientos</h3>
                <p className="source-note">Saldo y movimientos de la billetera institucional (CORE)</p>
                {transactions.length === 0 && <p className="empty">No hay movimientos todavía.</p>}
                {transactions.map((transaction) => (
                  <div className="movement-row" key={transaction.transactionId}>
                    <div><span>{transaction.description || conceptLabels[transaction.concept] || transaction.concept}</span><small>{formatDate(transaction.createdAt)}</small></div>
                    <b className={transaction.type === "DEBIT" ? "debit" : "credit"}>{transaction.type === "DEBIT" ? "−" : "+"}{formatMoney(transaction.amount)}</b>
                  </div>
                ))}
              </article>
            </div>
          </section>
        )}

        {view === "purchases" && (
          <section className="narrow">
            <div className="section-heading"><div><p className="eyebrow">Historial</p><h1 className="page-title">Mis compras</h1></div><span>{purchases.length} compras</span></div>
            {purchases.length === 0 && <p className="empty">No confirmaste compras todavía.</p>}
            <div className="purchase-list">
              {purchases.map((purchase) => (
                <article className="card purchase-card" key={purchase.id}>
                  <div className="purchase-head"><div><strong>{purchase.site?.name ?? "Comedor"}</strong><small>{formatDateTime(purchase.createdAt)}</small></div><div className="purchase-total"><b>{formatMoney(purchase.total)}</b>{purchase.pickup && <span className={purchase.pickup.status === "PICKED_UP" ? "status-pill status-attended" : "status-pill"}>{pickupLabel(purchase.pickup)}</span>}</div></div>
                  <div className="tag-list">{purchase.items.map((item) => <span key={item.id}>{item.quantity}× {item.name}</span>)}</div>
                  {purchase.pickup?.status === "PENDING" && purchase.pickup.code && (
                    <div className="code-box pickup-code"><p className="eyebrow">Código de retiro</p><strong>{purchase.pickup.code.split("").join(" ")}</strong><small>Presentalo en el comedor de {purchase.site?.name ?? "la sede donde compraste"} para retirar tu pedido, desde el {formatDate(purchase.pickup.date)}. Solo se entrega en esa sede.</small></div>
                  )}
                  {purchase.pickup?.status === "PICKED_UP" && purchase.pickup.pickedUpAt && <small className="muted pickup-done"><Icon name="check" /> Retirado el {formatDateTime(purchase.pickup.pickedUpAt)}</small>}
                </article>
              ))}
            </div>
          </section>
        )}

        {view === "attendance" && isAdmin && (
          <section className="medium">
            <div className="hero hero-compact">
              <p className="eyebrow">Operación</p>
              <h1>Control de asistencia</h1>
              <p className="source-note source-note-dark">Consumimos las sedes disponibles (módulo Backoffice)</p>
              <div className="hero-controls">
                {siteSelect}
                <label>Fecha<input type="date" min={minBookingDate} max={maxBookingDate} value={date} onChange={(event) => changeDate(event.target.value)} /></label>
                <label>Turno<select value={attSlot?.id ?? ""} onChange={(event) => setAttSlotId(event.target.value)}>{adminSlots.map((slot) => <option key={slot.id} value={slot.id}>{slot.startTime} - {slot.endTime}</option>)}</select></label>
              </div>
            </div>
            <div className="stat-row">
              <div><strong>{attReservations.length}</strong><span>Total reservas</span></div>
              <div><strong className="text-green">{attReservations.filter((reservation) => reservation.status === "ATTENDED").length}</strong><span>Presentes</span></div>
              <div><strong className="text-blue">{attReservations.filter((reservation) => reservation.status === "RESERVED").length}</strong><span>Pendientes</span></div>
            </div>

            <article className="card pad">
              <h3 className="card-title">Ingresar código de reserva</h3>
              <form className="code-form" onSubmit={searchCode}>
                <input className="code-input" inputMode="numeric" maxLength={6} value={attCode} onChange={(event) => setAttCode(event.target.value.replace(/\D/g, ""))} placeholder="Código de 6 dígitos" />
                <button className="btn btn-primary">Buscar</button>
              </form>
              {attFeedback && <p className={attFeedback.kind === "ok" ? "feedback feedback-ok" : "feedback feedback-error"}><Icon name={attFeedback.kind === "ok" ? "check" : "x"} />{attFeedback.text}</p>}
              {attFound && (
                <div className="found-card">
                  <div className="found-head"><div><strong>{attFound.user?.fullName}</strong><small>{attFound.user?.email}</small></div><span className={`status-pill status-${attFound.status.toLowerCase()}`}>{statusLabel(attFound)}</span></div>
                  <div className="found-grid">
                    <div><small>Código</small><b className="mono">{attFound.checkInCode}</b></div>
                    <div><small>Sede</small><span>{selectedSite?.name}</span></div>
                    <div><small>Fecha</small><span>{formatDate(date)}</span></div>
                    <div><small>Horario</small><span>{attFound.slot.startTime} - {attFound.slot.endTime}</span></div>
                  </div>
                  <button className="btn btn-primary btn-block" disabled={attFound.status !== "RESERVED"} onClick={() => markAttendance(attFound)}>{attFound.status === "RESERVED" ? "Confirmar asistencia" : "Asistencia ya registrada"}</button>
                </div>
              )}
            </article>

            <article className="card pad">
              <div className="table-head">
                <h3 className="card-title">Reservas · {attSlot ? `${attSlot.startTime} - ${attSlot.endTime}` : "sin turno"}</h3>
                <div className="mini-tabs">
                  {([["ALL", "Todos"], ["RESERVED", "Pendientes"], ["ATTENDED", "Presentes"]] as const).map(([value, label]) => <button key={value} className={attFilter === value ? "mini-active" : ""} onClick={() => setAttFilter(value)}>{label}</button>)}
                </div>
              </div>
              <div className="table">
                <div className="table-row table-header"><span>Usuario</span><span>Código</span><span>Horario</span><span>Estado</span><span>Acción</span></div>
                {attVisible.map((reservation) => (
                  <div className="table-row" key={reservation.id}>
                    <span><strong>{reservation.user?.fullName}</strong><small>{reservation.user?.email}</small></span>
                    <span className="mono strong">{reservation.checkInCode}</span>
                    <span className="muted">{reservation.slot.startTime} - {reservation.slot.endTime}</span>
                    <span><b className={`status-pill status-${reservation.status.toLowerCase()}`}>{statusLabel(reservation)}</b></span>
                    <span>{reservation.status === "ATTENDED" ? <b className="text-green"><Icon name="check" /> Presente</b> : <button className="link-button" disabled={reservation.status !== "RESERVED"} onClick={() => markAttendance(reservation)}>Confirmar</button>}</span>
                  </div>
                ))}
                {attVisible.length === 0 && <p className="empty">No hay reservas para mostrar.</p>}
              </div>
            </article>
          </section>
        )}

        {view === "pickup" && isAdmin && (
          <section className="medium">
            <div className="hero hero-compact">
              <p className="eyebrow">Operación</p>
              <h1>Retiro de pedidos</h1>
              <p className="hero-sub">Cada pedido se entrega con su código de retiro, solo en la sede donde se compró y desde el día de su menú.</p>
              <div className="hero-controls">
                {siteSelect}
                <label>Día del menú<input type="date" min={minBookingDate} max={maxBookingDate} value={date} onChange={(event) => changeDate(event.target.value)} /></label>
              </div>
            </div>
            <div className="stat-row">
              <div><strong>{adminPurchases.length}</strong><span>Pedidos</span></div>
              <div><strong className="text-green">{pickedUpCount}</strong><span>Retirados</span></div>
              <div><strong className="text-blue">{adminPurchases.length - pickedUpCount}</strong><span>Por retirar</span></div>
            </div>

            <article className="card pad">
              <h3 className="card-title">Ingresar código de retiro</h3>
              <form className="code-form" onSubmit={searchPickupCode}>
                <input className="code-input" inputMode="numeric" maxLength={6} value={pickupCode} onChange={(event) => setPickupCode(event.target.value.replace(/\D/g, ""))} placeholder="Código de 6 dígitos" />
                <button className="btn btn-primary" disabled={pickupCode.length !== 6}>Buscar</button>
              </form>
              {pickupFeedback && <p className={pickupFeedback.kind === "ok" ? "feedback feedback-ok" : "feedback feedback-error"}><Icon name={pickupFeedback.kind === "ok" ? "check" : "x"} />{pickupFeedback.text}</p>}
              {pickupFound && pickupFound.pickup && (() => {
                const pickup = pickupFound.pickup;
                const tooEarly = pickup.date > minBookingDate;
                return (
                  <div className="found-card">
                    <div className="found-head"><div><strong>{pickupFound.user?.fullName}</strong><small>{pickupFound.user?.email}</small></div><span className={pickup.status === "PICKED_UP" ? "status-pill status-attended" : "status-pill"}>{pickupLabel(pickup)}</span></div>
                    <div className="found-grid">
                      <div><small>Código</small><b className="mono">{pickup.code}</b></div>
                      <div><small>Sede</small><span>{pickupFound.site?.name}</span></div>
                      <div><small>Día del menú</small><span>{formatDate(pickup.date)}</span></div>
                      <div><small>Total pagado</small><span>{formatMoney(pickupFound.total)}</span></div>
                    </div>
                    <div className="modal-list">{pickupFound.items.map((item) => <div key={item.id}><span>{item.quantity}× {item.name}</span><strong>{formatMoney(item.subtotal)}</strong></div>)}</div>
                    {pickup.status === "PICKED_UP" && pickup.pickedUpAt && <small className="muted">Retirado el {formatDateTime(pickup.pickedUpAt)}.</small>}
                    {pickup.status === "PENDING" && tooEarly && <small className="text-red">Este pedido es del menú del {formatDate(pickup.date)}: se entrega a partir de ese día.</small>}
                    <button className="btn btn-primary btn-block" disabled={pickup.status !== "PENDING" || tooEarly} onClick={() => confirmPickup(pickupFound)}>{pickup.status === "PICKED_UP" ? "Pedido ya retirado" : "Confirmar retiro"}</button>
                  </div>
                );
              })()}
            </article>

            <article className="card pad">
              <div className="table-head">
                <h3 className="card-title">Pedidos · {formatDate(date)}</h3>
                <div className="mini-tabs">
                  {([["ALL", "Todos"], ["PENDING", "Por retirar"], ["PICKED_UP", "Retirados"]] as const).map(([value, label]) => <button key={value} className={pickupFilter === value ? "mini-active" : ""} onClick={() => setPickupFilter(value)}>{label}</button>)}
                </div>
              </div>
              <div className="table">
                <div className="table-row table-header"><span>Usuario</span><span>Código</span><span>Pedido</span><span>Estado</span><span>Acción</span></div>
                {pickupVisible.map((purchase) => (
                  <div className="table-row" key={purchase.id}>
                    <span><strong>{purchase.user?.fullName}</strong><small>{purchase.user?.email}</small></span>
                    <span className="mono strong">{purchase.pickup?.code}</span>
                    <span className="muted">{purchase.items.map((item) => `${item.quantity}× ${item.name}`).join(", ")}</span>
                    <span><b className={purchase.pickup?.status === "PICKED_UP" ? "status-pill status-attended" : "status-pill"}>{pickupLabel(purchase.pickup)}</b></span>
                    <span>{purchase.pickup?.status === "PICKED_UP" ? <b className="text-green"><Icon name="check" /> Retirado</b> : <button className="link-button" disabled={(purchase.pickup?.date ?? "") > minBookingDate} title={(purchase.pickup?.date ?? "") > minBookingDate ? "Todavía no es el día del pedido" : undefined} onClick={() => confirmPickup(purchase)}>Entregar</button>}</span>
                  </div>
                ))}
                {pickupVisible.length === 0 && <p className="empty">No hay pedidos para mostrar.</p>}
              </div>
            </article>
          </section>
        )}

        {view === "admin" && isAdmin && (
          <section className="medium wide">
            {adminHeader}
            <div className="admin-layout">
              <aside className="admin-nav">
                <button className={adminSection === "overview" ? "admin-nav-active" : ""} onClick={() => setAdminSection("overview")}>Resumen</button>
                <button className={adminSection === "menus" ? "admin-nav-active" : ""} onClick={() => setAdminSection("menus")}>Menús y platos</button>
                <button className={adminSection === "slots" ? "admin-nav-active" : ""} onClick={() => setAdminSection("slots")}>Turnos</button>
                <button className={adminSection === "integrations" ? "admin-nav-active" : ""} onClick={() => setAdminSection("integrations")}>Integraciones</button>
              </aside>

              <div className="admin-board">
                {adminSection === "overview" && (
                  <article className="card pad">
                    <h3 className="card-title">Estado del comedor</h3>
                    <p className="muted">Vista rápida de la operación para la sede y fecha seleccionadas.</p>
                    <div className="summary-grid">
                      <div><span>Menús cargados</span><strong>{adminMenus.length}</strong></div>
                      <div><span>Platos publicados</span><strong>{adminItems.filter((item) => item.available).length}</strong></div>
                      <div><span>Platos agotados</span><strong className={adminItems.some((item) => item.available && item.soldOut) ? "text-red" : ""}>{adminItems.filter((item) => item.available && item.soldOut).length}</strong></div>
                      <div><span>Turnos configurados</span><strong>{adminSlots.length}</strong></div>
                      <div><span>Reservas del día</span><strong>{adminReservations.length}</strong></div>
                      <div><span>Pedidos del día</span><strong>{adminPurchases.length}</strong></div>
                      <div><span>Pedidos por retirar</span><strong>{adminPurchases.length - pickedUpCount}</strong></div>
                    </div>
                    {adminItems.some((item) => item.available && item.stock <= LOW_STOCK) && (
                      <div className="stock-alert">
                        <strong>Stock bajo o agotado</strong>
                        <div className="tag-list">{adminItems.filter((item) => item.available && item.stock <= LOW_STOCK).map((item) => <span key={item.id} className={item.soldOut ? "tag-out" : ""}>{item.name} · {item.soldOut ? "agotado" : `quedan ${item.stock}`}</span>)}</div>
                        <button className="text-button" onClick={() => setAdminSection("menus")}>Reponer stock en Menús y platos</button>
                      </div>
                    )}
                  </article>
                )}

                {adminSection === "menus" && (
                  <>
                    <article className="card pad admin-title">
                      <div><h3 className="card-title">Menús y platos</h3><p className="muted">Primero creá un menú; después agregá o editá sus platos.</p></div>
                      <div className="admin-actions"><button className="btn btn-secondary btn-small" onClick={() => openMenuForm()}>Crear menú</button><button className="btn btn-primary btn-small" onClick={() => openItemForm()}>Agregar plato</button></div>
                    </article>
                    {adminMenus.length === 0 && <p className="empty">No hay menús para la sede y fecha seleccionadas.</p>}
                    {adminMenus.map((menu) => (
                      <article className="card pad" key={menu.id}>
                        <div className="menu-head">
                          <div><p className="eyebrow muted-eyebrow">{menu.title}</p><span className={menu.active ? "status-pill status-attended" : "status-pill"}>{menu.active ? "Activo" : "Inactivo"}</span></div>
                          <div className="admin-actions"><button className="text-button" onClick={() => openMenuForm(menu)}>Editar menú</button><button className="btn btn-secondary btn-small" onClick={() => toggleMenu(menu)}>{menu.active ? "Desactivar" : "Activar"}</button></div>
                        </div>
                        <div className="dish-grid">
                          {menu.items?.map((item) => (
                            <div className="dish-card" key={item.id}>
                              <img src={item.imageUrl || "/images/bowl.jpg"} alt={item.name} />
                              <div><strong>{item.name}</strong><span>{formatMoney(item.price)} <i className={item.available ? "text-green" : "text-red"}>{item.available ? "Disponible" : "Oculto"}</i> <i className={item.soldOut ? "text-red" : item.stock <= LOW_STOCK ? "text-blue" : "muted"}>{item.soldOut ? "Agotado" : `Stock ${item.stock}`}</i></span></div>
                              <div className="dish-actions"><button className="text-button" onClick={() => openItemForm(item)}>Editar</button><button className="text-button muted" onClick={() => toggleItem(item)}>{item.available ? "Ocultar" : "Mostrar"}</button></div>
                            </div>
                          ))}
                        </div>
                      </article>
                    ))}
                  </>
                )}

                {adminSection === "slots" && (
                  <article className="card pad">
                    <div className="admin-title"><div><h3 className="card-title">Turnos</h3><p className="muted">Administrá horarios, cupos y disponibilidad.</p></div><button className="btn btn-primary btn-small" onClick={() => openSlotForm()}>Crear turno</button></div>
                    <div className="admin-slot-list">
                      {adminSlots.map((slot) => (
                        <div className="admin-slot" key={slot.id}>
                          <div><strong>{slot.startTime} - {slot.endTime}</strong><span className={slot.active ? "status-pill status-attended" : "status-pill"}>{slot.active ? "Activo" : "Inactivo"}</span><small>Cupo {slot.capacity} · {slot.availableSeats} libres</small></div>
                          <div className="admin-actions"><button className="text-button" onClick={() => openSlotForm(slot)}>Editar</button><button className="text-button muted" onClick={() => toggleSlot(slot)}>{slot.active ? "Desactivar" : "Activar"}</button></div>
                        </div>
                      ))}
                      {adminSlots.length === 0 && <p className="empty">No hay turnos para la sede y fecha seleccionadas.</p>}
                    </div>
                  </article>
                )}

                {adminSection === "integrations" && (
                  <>
                    <article className="card pad">
                      <h3 className="card-title">Datos recibidos de otros módulos</h3>
                      <p className="muted">{isDemo ? "Modo demo: los datos simulan lo que envían CORE y Backoffice." : "Sistema integrado: datos obtenidos de CORE y Backoffice."}</p>
                      <div className="summary-grid">
                        <div><span>Tarifa de reserva (Backoffice)</span><strong>{rate ? formatMoney(rate) : "Sin informar"}</strong></div>
                        <div><span>Sedes (Backoffice)</span><strong>{sites.length}</strong></div>
                        <div><span>Eventos publicados</span><strong>{outbox.length}</strong></div>
                        <div><span>Eventos consumidos</span><strong>{inbox.length}</strong></div>
                      </div>
                      {isDemo && (
                        <form className="code-form" onSubmit={simulateRateChange}>
                          <input className="code-input" value={simulatedRate} onChange={(event) => setSimulatedRate(event.target.value)} placeholder="1800.00" />
                          <button className="btn btn-primary">Simular cambio de tarifa</button>
                        </form>
                      )}
                    </article>
                    <article className="card pad">
                      <h3 className="card-title">Eventos publicados a CORE (outbox)</h3>
                      <div className="table">
                        {outbox.map((event) => (
                          <div className="table-row event-row" key={event.eventId}>
                            <span className="mono">{event.eventType}</span>
                            <span><b className={event.status === "ACCEPTED" ? "status-pill status-attended" : "status-pill"}>{event.status}</b></span>
                            <span className="muted">{new Date(event.createdAt).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" })}</span>
                          </div>
                        ))}
                        {outbox.length === 0 && <p className="empty">Todavía no se publicaron eventos.</p>}
                      </div>
                    </article>
                    <article className="card pad">
                      <h3 className="card-title">Eventos consumidos (inbox)</h3>
                      <div className="table">
                        {inbox.map((message) => (
                          <div className="table-row event-row" key={message.eventId}>
                            <span className="mono">{message.eventType}</span>
                            <span><b className="status-pill">{message.result ?? "-"}</b></span>
                            <span className="muted">{new Date(message.processedAt).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" })}</span>
                          </div>
                        ))}
                        {inbox.length === 0 && <p className="empty">Todavía no se recibieron eventos de otros módulos.</p>}
                      </div>
                    </article>
                  </>
                )}
              </div>
            </div>
          </section>
        )}
      </main>

      <footer className="app-footer">Fotos de los platos: Wikimedia Commons · <a href="/images/CREDITOS.md" target="_blank" rel="noreferrer">créditos y licencias</a></footer>

      {toast && <div className={`toast toast-${toast.kind}`} role="status"><Icon name={toast.kind === "ok" ? "check" : "x"} />{toast.text}</div>}

      {modal && (
        <div className="modal-backdrop" onClick={() => setModal(null)}>
          <section className="app-modal" onClick={(event) => event.stopPropagation()}>
            <p className="eyebrow">Confirmación</p>
            {modal.type === "purchase" ? (
              <>
                <h2>Confirmar compra</h2>
                <p className="muted">Revisá tu pedido antes de pagar con saldo institucional.</p>
                <div className="modal-list">{cart.map((item) => <div key={item.id}><span>{item.quantity}× {item.name}</span><strong>{formatMoney(multiply(item.price, item.quantity))}</strong></div>)}</div>
                <div className="total-line bordered"><span>Total</span><strong>{formatMoney(cartTotal)}</strong></div>
                <div className="balance-line"><span><Icon name="card" />Saldo institucional</span><strong>{formatMoney(balance)}</strong></div>
                <div className="modal-actions"><button className="btn btn-secondary" onClick={() => setModal(null)}>Cancelar</button><button className="btn btn-primary" disabled={isPurchasing} onClick={confirmPurchase}>{isPurchasing ? "Procesando..." : "Pagar ahora"}</button></div>
              </>
            ) : (
              <>
                <p className="source-note">Consumimos el endpoint con el monto de la reserva (módulo Backoffice)</p>
                <h2>Confirmar reserva</h2>
                <p className="muted">Vas a reservar el turno <b>{modal.slot.startTime} - {modal.slot.endTime}</b> en {selectedSite?.name}. El costo se reintegra cuando se confirma tu asistencia.</p>
                <div className="refund-box"><div><p className="eyebrow">Costo reintegrable</p><small>Se te devuelve al confirmar asistencia</small></div><strong>{formatMoney(modal.slot.reservationCost)}</strong></div>
                <div className="balance-line"><span>Tu saldo actual</span><strong className="text-green">{formatMoney(balance)}</strong></div>
                <div className="modal-actions"><button className="btn btn-secondary" onClick={() => setModal(null)}>Cancelar</button><button className="btn btn-primary" onClick={() => reserve(modal.slot)}>Reservar turno</button></div>
              </>
            )}
          </section>
        </div>
      )}

      {activeAdminForm && (
        <div className="modal-backdrop" onClick={() => setActiveAdminForm(null)}>
          <section className="app-modal" onClick={(event) => event.stopPropagation()}>
            {activeAdminForm === "menu" && (
              <form className="modal-form" onSubmit={saveMenu}>
                <p className="eyebrow">{menuForm.id ? "Modificar menú" : "Nuevo menú"}</p>
                <h2>{menuForm.title || "Menú"}</h2>
                <label>Título<input value={menuForm.title} onChange={(event) => setMenuForm({ ...menuForm, title: event.target.value })} placeholder="Título" /></label>
                <label className="switch-row">Activo<span className="switch"><input type="checkbox" checked={menuForm.active} onChange={(event) => setMenuForm({ ...menuForm, active: event.target.checked })} /><i /></span></label>
                <div className="modal-actions"><button type="button" className="btn btn-secondary" onClick={() => setActiveAdminForm(null)}>Cancelar</button><button className="btn btn-primary">Guardar menú</button></div>
              </form>
            )}
            {activeAdminForm === "item" && (
              <form className="modal-form" onSubmit={saveItem}>
                <p className="eyebrow">{itemForm.id ? "Modificar plato" : "Nuevo plato"}</p>
                <h2>{itemForm.name || "Plato"}</h2>
                {!itemForm.id && adminMenus.length > 1 && <label>Menú<select value={itemForm.menuId} onChange={(event) => setItemForm({ ...itemForm, menuId: event.target.value })}>{adminMenus.map((menu) => <option key={menu.id} value={menu.id}>{menu.title}</option>)}</select></label>}
                <label>Nombre<input required minLength={2} value={itemForm.name} onChange={(event) => setItemForm({ ...itemForm, name: event.target.value })} placeholder="Nombre" /></label>
                <label>Precio<input type="number" min={0.01} step={0.01} required value={itemForm.price} onChange={(event) => setItemForm({ ...itemForm, price: event.target.value })} /></label>
                <label>Stock (unidades disponibles)<input type="number" min={0} max={10000} step={1} required value={itemForm.stock} onChange={(event) => setItemForm({ ...itemForm, stock: Math.max(0, Math.floor(Number(event.target.value) || 0)) })} /></label>
                <label>Descripción<input required minLength={2} value={itemForm.description} onChange={(event) => setItemForm({ ...itemForm, description: event.target.value })} placeholder="Descripción" /></label>
                <label>Categoría<select value={itemForm.category} onChange={(event) => setItemForm({ ...itemForm, category: event.target.value })}>{Object.entries(categoryLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                <div className="image-field">
                  <span>Imagen</span>
                  <div className="segmented">
                    {([["preset", "Foto del catálogo"],["link", "Link"], ["file", "Subir archivo"]] as const).map(([mode, label]) => (
                      <button key={mode} type="button" className={imageMode === mode ? "seg-active" : ""} onClick={() => changeImageMode(mode)}>{label}</button>
                    ))}
                  </div>
                  {imageMode === "preset" && <select value={itemForm.imageUrl} onChange={(event) => setItemForm({ ...itemForm, imageUrl: event.target.value })}>{imageOptions.map((image) => <option key={image} value={image}>{photoLabel(image)}</option>)}</select>}
                  {imageMode === "link" && <input type="url" placeholder="https://ejemplo.com/foto.jpg" value={itemForm.imageUrl} onChange={(event) => setItemForm({ ...itemForm, imageUrl: event.target.value.trim() })} />}
                  {imageMode === "file" && <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(event) => { void pickImageFile(event.target.files?.[0]); event.target.value = ""; }} />}
                  {itemForm.imageUrl && <img className="image-preview" src={itemForm.imageUrl} alt="Vista previa" />}
                </div>
                <label className="switch-row">Disponible<span className="switch"><input type="checkbox" checked={itemForm.available} onChange={(event) => setItemForm({ ...itemForm, available: event.target.checked })} /><i /></span></label>
                <div className="modal-actions"><button type="button" className="btn btn-secondary" onClick={() => setActiveAdminForm(null)}>Cancelar</button><button className="btn btn-primary">Guardar plato</button></div>
              </form>
            )}
            {activeAdminForm === "slot" && (
              <form className="modal-form" onSubmit={saveSlot}>
                <p className="eyebrow">{slotForm.id ? "Modificar turno" : "Nuevo turno"}</p>
                <h2>{slotForm.startTime} – {slotForm.endTime}</h2>
                <label>Hora inicio<input type="time" value={slotForm.startTime} onChange={(event) => setSlotForm({ ...slotForm, startTime: event.target.value })} /></label>
                <label>Hora fin<input type="time" value={slotForm.endTime} onChange={(event) => setSlotForm({ ...slotForm, endTime: event.target.value })} /></label>
                <label>Cupo<input type="number" min={1} max={500} step={1} required value={slotForm.capacity} onChange={(event) => setSlotForm({ ...slotForm, capacity: Number(event.target.value) })} /></label>
                <label className="switch-row">Activo<span className="switch"><input type="checkbox" checked={slotForm.active} onChange={(event) => setSlotForm({ ...slotForm, active: event.target.checked })} /><i /></span></label>
                <div className="modal-actions"><button type="button" className="btn btn-secondary" onClick={() => setActiveAdminForm(null)}>Cancelar</button><button className="btn btn-primary">Guardar turno</button></div>
              </form>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
