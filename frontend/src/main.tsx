import React, { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:4000";

type Role = "STUDENT" | "TEACHER" | "STAFF" | "DINING_ADMIN";
type User = { id: number; name: string; email: string; role: Role; balance: number };
type Campus = { id: number; name: string; address: string };
type MenuItem = { id: number; menuId: number; name: string; description: string; category: string; price: number; imageUrl: string; available: boolean };
type Menu = { id: number; campusId: number; date: string; title: string; active: boolean; items?: MenuItem[] };
type Slot = { id: number; campusId?: number; date?: string; startTime: string; endTime: string; capacity?: number; active?: boolean; availableSeats: number; reservationCost: number };
type Reservation = { id: number; slotId?: number; status: string; reservationCost: number; slot?: { id?: number; startTime: string; endTime: string; date: string }; user?: User };
type Transaction = { id: number; type: string; amount: number; reason: string; createdAt: string };
type Purchase = { id: number; total: number; createdAt: string; campus?: Campus; items: Array<{ id: number; quantity: number; unitPrice: number; subtotal: number; menuItem?: MenuItem }> };
type Dashboard = { reservationsTotal: number; reservationsAttended: number; totalCapacity: number; purchasesTotal: number; purchaseRevenue: number };
type CartItem = MenuItem & { quantity: number };
type ModalState = { type: "purchase" } | { type: "reservation"; slot: Slot } | null;
type AdminForm = "menu" | "item" | "slot" | null;
type AdminSection = "overview" | "menus" | "slots";
type View = "menu" | "activity" | "purchases" | "attendance" | "admin";
type Toast = { text: string; kind: "ok" | "error" } | null;

const emptyDashboard: Dashboard = { reservationsTotal: 0, reservationsAttended: 0, totalCapacity: 0, purchasesTotal: 0, purchaseRevenue: 0 };
const imageOptions = ["/images/milanesa.svg", "/images/bowl.svg", "/images/pasta.svg", "/images/ensalada.svg", "/images/hamburguesa.svg", "/images/wrap.svg", "/images/wok.svg", "/images/tarta.svg", "/images/brownie.svg", "/images/cheesecake.svg", "/images/limonada.svg", "/images/cafe.svg"];
const categoryLabels: Record<string, string> = { MAIN: "Principal", DRINK: "Bebida", DESSERT: "Postre", SNACK: "Snack" };
const categoryFilters = ["ALL", "MAIN", "DRINK", "DESSERT", "SNACK"];
const roleLabels: Record<Role, string> = { STUDENT: "Alumno", TEACHER: "Docente", STAFF: "Staff", DINING_ADMIN: "Admin" };
const demoUsers = [
  { label: "Alumno", icon: "", email: "sofia.perez@uade.edu.ar" },
  { label: "Docente", icon: "", email: "martin.gomez@uade.edu.ar" },
  { label: "Admin", icon: "", email: "laura.admin@uade.edu.ar" }
];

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

function formatMoney(value: number) {
  return `$${value.toLocaleString("es-AR")}`;
}

function formatDate(value: string) {
  const [year, month, day] = value.slice(0, 10).split("-");
  return `${day}/${month}/${year}`;
}

// El backend no guarda un codigo de ingreso: se deriva del id para mostrarlo y buscarlo.
function reservationCode(id: number) {
  return String(100000 + ((id * 245929 + 61613) % 900000));
}

function statusLabel(status: string) {
  if (status === "ATTENDED") return "Presente";
  if (status === "CANCELLED") return "Cancelada";
  return "Pendiente";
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

function App() {
  const [token, setToken] = useState(() => localStorage.getItem("uadenet-token") ?? "");
  const [user, setUser] = useState<User | null>(null);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("sofia.perez@uade.edu.ar");
  const [password, setPassword] = useState("uade1234");
  const [name, setName] = useState("");
  const [authError, setAuthError] = useState("");
  const [campuses, setCampuses] = useState<Campus[]>([]);
  const [campusId, setCampusId] = useState(1);
  const [date, setDate] = useState(minBookingDate);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [adminReservations, setAdminReservations] = useState<Reservation[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [adminMenus, setAdminMenus] = useState<Menu[]>([]);
  const [adminSlots, setAdminSlots] = useState<Slot[]>([]);
  const [dashboard, setDashboard] = useState<Dashboard>(emptyDashboard);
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
  const [attSlotId, setAttSlotId] = useState(0);
  const [attCode, setAttCode] = useState("");
  const [attFound, setAttFound] = useState<Reservation | null>(null);
  const [attFeedback, setAttFeedback] = useState<{ text: string; kind: "ok" | "error" } | null>(null);
  const [attFilter, setAttFilter] = useState<"ALL" | "RESERVED" | "ATTENDED">("ALL");
  const [menuForm, setMenuForm] = useState({ id: 0, title: "Menu del dia", active: true });
  const [itemForm, setItemForm] = useState({ id: 0, menuId: 0, name: "", description: "", category: "MAIN", price: 1000, imageUrl: "/images/bowl.svg", available: true });
  const [slotForm, setSlotForm] = useState({ id: 0, startTime: "12:00", endTime: "12:45", capacity: 10, active: true });

  const headers = useMemo(() => ({ Authorization: `Bearer ${token}`, "Content-Type": "application/json" }), [token]);
  const isAdmin = user?.role === "DINING_ADMIN";
  const selectedCampus = campuses.find((campus) => campus.id === campusId);
  const cartTotal = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const cartQuantity = cart.reduce((sum, item) => sum + item.quantity, 0);
  const visibleItems = categoryFilter === "ALL" ? items : items.filter((item) => item.category === categoryFilter);
  const attSlot = adminSlots.find((slot) => slot.id === attSlotId) ?? adminSlots[0];
  const attReservations = adminReservations.filter((reservation) => (reservation.slotId ?? reservation.slot?.id) === attSlot?.id);
  const attVisible = attReservations.filter((reservation) => attFilter === "ALL" || reservation.status === attFilter);

  function notify(text: string, kind: "ok" | "error" = "ok") {
    setToast({ text, kind });
  }

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(timer);
  }, [toast]);

  async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
    const response = await fetch(`${API_URL}${path}`, { ...options, headers: { ...headers, ...(options.headers ?? {}) } });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message ?? "Error de API");
    return data;
  }

  async function submitAuth(event: React.FormEvent) {
    event.preventDefault();
    setAuthError("");

    if (!email.endsWith("@uade.edu.ar")) {
      setAuthError("Usá tu mail institucional @uade.edu.ar.");
      return;
    }

    try {
      const endpoint = authMode === "login" ? "/auth/login" : "/auth/register";
      const body = authMode === "login" ? { email, password } : { name, email, password };
      const data = await fetch(`${API_URL}${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      }).then((response) => response.json());

      if (!data.token) throw new Error(data.message ?? "No se pudo ingresar");
      localStorage.setItem("uadenet-token", data.token);
      setToken(data.token);
      setUser(data.user);
      setView("menu");
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "Error inesperado");
    }
  }

  async function loadData() {
    if (!token) return;

    try {
      const [me, campusData, menuData, slotData, reservationData, purchaseData, walletData] = await Promise.all([
        // Consumimos los datos del usuario para el perfil (modulo Backoffice)
        request<{ user: User }>("/auth/me"),
        // Consumimos las sedes disponibles (modulo Backoffice)
        request<{ campuses: Campus[] }>("/campuses"),
        request<{ items: MenuItem[] }>(`/menus?campusId=${campusId}&date=${date}`).catch(() => ({ items: [] as MenuItem[] })),
        // Consumimos el endpoint con el monto de la reserva (modulo Backoffice)
        request<{ slots: Slot[] }>(`/slots?campusId=${campusId}&date=${date}`),
        request<{ reservations: Reservation[] }>("/reservations/me"),
        request<{ purchases: Purchase[] }>("/purchases/me"),
        request<{ transactions: Transaction[] }>("/wallet/transactions")
      ]);

      setUser(me.user);
      setCampuses(campusData.campuses);
      if (campusData.campuses.length > 0 && !campusData.campuses.some((campus) => campus.id === campusId)) setCampusId(campusData.campuses[0].id);
      setItems(menuData.items);
      setSlots(slotData.slots);
      setReservations(reservationData.reservations);
      setPurchases(purchaseData.purchases);
      setTransactions(walletData.transactions);
      if (me.user.role === "DINING_ADMIN") await loadAdminData();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Error cargando datos", "error");
    }
  }

  async function loadAdminData() {
    const [menusData, slotsData, reservationsData, dashboardData] = await Promise.all([
      request<{ menus: Menu[] }>(`/admin/menus?campusId=${campusId}&date=${date}`),
      request<{ slots: Slot[] }>(`/admin/slots?campusId=${campusId}&date=${date}`),
      request<{ reservations: Reservation[] }>(`/admin/reservations?campusId=${campusId}&date=${date}`),
      request<Dashboard>(`/admin/dashboard?campusId=${campusId}&date=${date}`)
    ]);

    setAdminMenus(menusData.menus);
    setAdminSlots(slotsData.slots);
    setAdminReservations(reservationsData.reservations);
    setDashboard(dashboardData);
    if (menusData.menus[0] && itemForm.menuId === 0) setItemForm((current) => ({ ...current, menuId: menusData.menus[0].id }));
  }

  useEffect(() => {
    loadData();
  }, [token, campusId, date]);

  useEffect(() => {
    setAttFound(null);
    setAttFeedback(null);
    setAttCode("");
  }, [campusId, date, attSlotId]);

  function addToCart(item: MenuItem) {
    setCart((current) => {
      const existing = current.find((cartItem) => cartItem.id === item.id);
      if (existing) return current.map((cartItem) => cartItem.id === item.id ? { ...cartItem, quantity: cartItem.quantity + 1 } : cartItem);
      return [...current, { ...item, quantity: 1 }];
    });
    notify(`${item.name} agregado al carrito.`);
  }

  function updateCartQuantity(itemId: number, quantity: number) {
    if (quantity <= 0) setCart((current) => current.filter((item) => item.id !== itemId));
    else setCart((current) => current.map((item) => item.id === itemId ? { ...item, quantity } : item));
  }

  async function confirmPurchase() {
    if (cart.length === 0) return;
    setIsPurchasing(true);
    try {
      await request("/purchases", { method: "POST", body: JSON.stringify({ campusId, items: cart.map((item) => ({ menuItemId: item.id, quantity: item.quantity })) }) });
      setCart([]);
      setModal(null);
      setIsCartPanelOpen(false);
      notify("Compra confirmada exitosamente");
      await loadData();
    } catch (error) {
      notify(error instanceof Error ? error.message : "No se pudo confirmar la compra", "error");
    } finally {
      setIsPurchasing(false);
    }
  }

  async function reserve(slot: Slot) {
    try {
      await request("/reservations", { method: "POST", body: JSON.stringify({ slotId: slot.id }) });
      setModal(null);
      notify("Reserva confirmada. El reintegro queda pendiente de asistencia.");
      await loadData();
    } catch (error) {
      setModal(null);
      notify(error instanceof Error ? error.message : "No se pudo reservar", "error");
    }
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
      await request(menuForm.id ? `/admin/menus/${menuForm.id}` : "/admin/menus", { method: menuForm.id ? "PUT" : "POST", body: JSON.stringify({ campusId, date, title: menuForm.title, active: menuForm.active }) });
      setMenuForm({ id: 0, title: "Menu del dia", active: true });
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
      const payload = { name: itemForm.name, description: itemForm.description, category: itemForm.category, price: itemForm.price, imageUrl: itemForm.imageUrl, available: itemForm.available };
      await request(itemForm.id ? `/admin/menu-items/${itemForm.id}` : `/admin/menus/${itemForm.menuId}/items`, { method: itemForm.id ? "PUT" : "POST", body: JSON.stringify(payload) });
      setItemForm({ id: 0, menuId: itemForm.menuId, name: "", description: "", category: "MAIN", price: 1000, imageUrl: "/images/bowl.svg", available: true });
      setActiveAdminForm(null);
      notify("Plato guardado.");
      await loadData();
    });
  };

  const saveSlot = (event: React.FormEvent) => {
    event.preventDefault();
    return guarded(async () => {
      await request(slotForm.id ? `/admin/slots/${slotForm.id}` : "/admin/slots", { method: slotForm.id ? "PUT" : "POST", body: JSON.stringify({ campusId, date, startTime: slotForm.startTime, endTime: slotForm.endTime, capacity: slotForm.capacity, active: slotForm.active }) });
      setSlotForm({ id: 0, startTime: "12:00", endTime: "12:45", capacity: 10, active: true });
      setActiveAdminForm(null);
      notify("Turno guardado.");
      await loadData();
    });
  };

  const toggleMenu = (menu: Menu) => guarded(async () => {
    await request(`/admin/menus/${menu.id}/status`, { method: "PATCH", body: JSON.stringify({ active: !menu.active }) });
    await loadData();
  });

  const toggleItem = (item: MenuItem) => guarded(async () => {
    await request(`/admin/menu-items/${item.id}/status`, { method: "PATCH", body: JSON.stringify({ available: !item.available }) });
    await loadData();
  });

  const toggleSlot = (slot: Slot) => guarded(async () => {
    await request(`/admin/slots/${slot.id}/status`, { method: "PATCH", body: JSON.stringify({ active: !slot.active }) });
    await loadData();
  });

  async function markAttendance(reservation: Reservation) {
    try {
      await request("/admin/attendance", { method: "POST", body: JSON.stringify({ reservationId: reservation.id }) });
      setAttFound(null);
      setAttCode("");
      setAttFeedback({ text: `Asistencia registrada correctamente. Reintegro de ${formatMoney(reservation.reservationCost)} solicitado.`, kind: "ok" });
      await loadData();
    } catch (error) {
      setAttFeedback({ text: error instanceof Error ? error.message : "No se pudo registrar asistencia", kind: "error" });
    }
  }

  function searchCode(event: React.FormEvent) {
    event.preventDefault();
    const found = attReservations.find((reservation) => reservationCode(reservation.id) === attCode.trim());
    setAttFound(found ?? null);
    setAttFeedback(found ? null : { text: "No encontramos una reserva con ese código en este turno.", kind: "error" });
  }

  function logout() {
    localStorage.removeItem("uadenet-token");
    setToken("");
    setUser(null);
    setCart([]);
    setView("menu");
    setIsCartPanelOpen(false);
    setIsUserPanelOpen(false);
  }

  function goTo(next: View) {
    setView(next);
    setIsUserPanelOpen(false);
    setIsCartPanelOpen(false);
    window.scrollTo({ top: 0 });
  }

  function openItemForm(item?: MenuItem) {
    const fallbackMenu = adminMenus[0]?.id ?? 0;
    setItemForm(item
      ? { id: item.id, menuId: item.menuId, name: item.name, description: item.description, category: item.category, price: item.price, imageUrl: item.imageUrl || "/images/bowl.svg", available: item.available }
      : { id: 0, menuId: itemForm.menuId || fallbackMenu, name: "", description: "", category: "MAIN", price: 1000, imageUrl: "/images/bowl.svg", available: true });
    setActiveAdminForm("item");
  }

  function openSlotForm(slot?: Slot) {
    setSlotForm(slot
      ? { id: slot.id, startTime: slot.startTime, endTime: slot.endTime, capacity: slot.capacity ?? 1, active: slot.active ?? true }
      : { id: 0, startTime: "12:00", endTime: "12:45", capacity: 10, active: true });
    setActiveAdminForm("slot");
  }

  function openMenuForm(menu?: Menu) {
    setMenuForm(menu ? { id: menu.id, title: menu.title, active: menu.active } : { id: 0, title: "Menu del dia", active: true });
    setActiveAdminForm("menu");
  }

  if (!token || !user) {
    return (
      <main className="login-page">
        <div className="login-wrap">
          <Logo />
          <h1>{authMode === "login" ? "Entrá a tu comedor" : "Creá tu cuenta"}</h1>
          <p className="login-sub">{authMode === "login" ? "Usá tu mail institucional para reservar, comprar y consultar tus movimientos." : "Solo se aceptan cuentas institucionales @uade.edu.ar"}</p>
          <section className="login-card">
            <div className="auth-tabs">
              <button type="button" className={authMode === "login" ? "tab-active" : ""} onClick={() => setAuthMode("login")}>Ingresar</button>
              <button type="button" className={authMode === "register" ? "tab-active" : ""} onClick={() => setAuthMode("register")}>Registrarse</button>
            </div>
            <form onSubmit={submitAuth}>
              {authMode === "register" && <label>Nombre completo<input value={name} onChange={(event) => setName(event.target.value)} placeholder="Nombre y apellido" /></label>}
              <label>Mail institucional<input value={email} onChange={(event) => setEmail(event.target.value)} placeholder="nombre@uade.edu.ar" /></label>
              <label>Contraseña<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Mínimo 8 caracteres" /></label>
              {authError && <p className="form-error">{authError}</p>}
              <button className="btn btn-primary btn-block">{authMode === "login" ? "Ingresar" : "Crear cuenta"}</button>
            </form>
            <div className="demo-users">
              <p>Acceso demo</p>
              <div>
                {demoUsers.map((demo) => <button key={demo.email} type="button" onClick={() => { setAuthMode("login"); setEmail(demo.email); setPassword("uade1234"); setAuthError(""); }}><span>{demo.icon}</span>{demo.label}</button>)}
              </div>
            </div>
          </section>
        </div>
      </main>
    );
  }

  const navItems: Array<{ view: View; label: string }> = isAdmin
    ? [{ view: "menu", label: "Menú" }, { view: "attendance", label: "Control asistencia" }, { view: "admin", label: "Panel admin" }]
    : [{ view: "menu", label: "Menú" }, { view: "activity", label: "Mis reservas" }, { view: "purchases", label: "Mis compras" }];

  const adminHeader = (
    <>
      <section className="hero hero-admin">
        <p className="eyebrow">Admin</p>
        <h1>Panel comedor</h1>
        <p className="hero-sub">Gestioná operación, menú, turnos y platos.</p>
        <p className="source-note source-note-dark">Consumimos las sedes disponibles (módulo Backoffice)</p>
              <div className="hero-controls">
          <label>Sede<select value={campusId} onChange={(event) => setCampusId(Number(event.target.value))}>{campuses.map((campus) => <option key={campus.id} value={campus.id}>{campus.name}</option>)}</select></label>
          <label>Fecha<input type="date" min={minBookingDate} max={maxBookingDate} value={date} onChange={(event) => setDate(clampBookingDate(event.target.value))} /></label>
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
            {!isAdmin && <button className="round-button" aria-label="Abrir carrito" onClick={() => { setIsCartPanelOpen(true); setIsUserPanelOpen(false); }}><Icon name="cart" />{cartQuantity > 0 && <b>{cartQuantity}</b>}</button>}
            <button className="round-button avatar" aria-label="Abrir perfil" onClick={() => { setIsUserPanelOpen(!isUserPanelOpen); setIsCartPanelOpen(false); }}>{user.name.slice(0, 1)}</button>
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
              <div className="user-line"><span className="avatar-big">{user.name.slice(0, 1)}</span><div><strong>{user.name}</strong><small>{user.email}</small></div></div>
              <span className="role-pill">{roleLabels[user.role]}</span>
            </div>
            <div className="user-popover-body">
              {!isAdmin && (
                <>
                  <div className="balance-box"><span>Saldo disponible</span><strong>{formatMoney(user.balance)}</strong></div>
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
              <div><h2>Tu carrito</h2><small>Saldo: <b>{formatMoney(user.balance)}</b></small></div>
              <button className="close-button" aria-label="Cerrar carrito" onClick={() => setIsCartPanelOpen(false)}><Icon name="x" /></button>
            </header>
            <div className="cart-list">
              {cart.length === 0 && <p className="empty">Agregá platos del menú para confirmar tu compra.</p>}
              {cart.map((item) => (
                <div className="cart-item" key={item.id}>
                  <img src={item.imageUrl || "/images/bowl.svg"} alt={item.name} />
                  <div><strong>{item.name}</strong><span>{formatMoney(item.price * item.quantity)}</span></div>
                  <div className="quantity-control">
                    <button aria-label="Quitar uno" onClick={() => updateCartQuantity(item.id, item.quantity - 1)}>−</button>
                    <button aria-label="Agregar uno" onClick={() => updateCartQuantity(item.id, item.quantity + 1)}>+</button>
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
                <label>Sede<select value={campusId} onChange={(event) => setCampusId(Number(event.target.value))}>{campuses.map((campus) => <option key={campus.id} value={campus.id}>{campus.name}</option>)}</select></label>
                <label>Fecha<input type="date" min={minBookingDate} max={maxBookingDate} value={date} onChange={(event) => setDate(clampBookingDate(event.target.value))} /></label>
              </div>
            </section>

            <section className="block">
              <div className="section-heading"><div><p className="eyebrow">Menú del día</p><h2>{selectedCampus?.name ?? "Sede"}</h2></div><span>{visibleItems.length} opciones</span></div>
              <div className="chips">{categoryFilters.map((category) => <button key={category} className={categoryFilter === category ? "chip chip-active" : "chip"} onClick={() => setCategoryFilter(category)}>{category === "ALL" ? "Todos" : categoryLabels[category]}</button>)}</div>
              <div className="menu-grid">
                {visibleItems.map((item) => (
                  <article className="food-card" key={item.id}>
                    <div className="food-photo"><img src={item.imageUrl || "/images/bowl.svg"} alt={item.name} /><span className={`badge badge-${item.category.toLowerCase()}`}>{categoryLabels[item.category] ?? item.category}</span></div>
                    <div className="food-card-body">
                      <h3>{item.name}</h3>
                      <p>{item.description}</p>
                      <div className="card-footer"><strong>{formatMoney(item.price)}</strong>{!isAdmin && <button className="btn btn-primary btn-small" onClick={() => addToCart(item)}>Agregar</button>}</div>
                    </div>
                  </article>
                ))}
              </div>
            </section>

            <section className="block">
              <div className="section-heading"><div><p className="eyebrow">Turnos</p><h2>Elegí cuándo comer</h2></div><span className="soft-pill"><Icon name="refresh" />Costo reintegrable</span></div>
              <p className="source-note">Consumimos el endpoint con el monto de la reserva (módulo Backoffice)</p>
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
                    <header><code>RES-{1000 + reservation.id}</code><div><span className="status-pill">Reservado</span><span className={`status-pill status-${reservation.status.toLowerCase()}`}>{statusLabel(reservation.status)}</span></div></header>
                    <div className="reservation-body">
                      <div className="reservation-line"><div><strong>{selectedCampus?.name ?? "Comedor"}</strong><small>{reservation.slot ? `${formatDate(reservation.slot.date)} · ${reservation.slot.startTime} - ${reservation.slot.endTime}` : ""}</small></div><span>{formatMoney(reservation.reservationCost)}</span></div>
                      {reservation.status === "RESERVED" && <div className="code-box"><p className="eyebrow">Código de ingreso</p><strong>{reservationCode(reservation.id).split("").join(" ")}</strong><small>Presentá este código al ingresar al comedor.</small></div>}
                    </div>
                  </article>
                ))}
              </div>
              <article className="card movements">
                <h3>Movimientos</h3>
                {transactions.length === 0 && <p className="empty">No hay movimientos todavía.</p>}
                {transactions.map((transaction) => (
                  <div className="movement-row" key={transaction.id}>
                    <div><span>{transaction.reason}</span><small>{formatDate(transaction.createdAt)}</small></div>
                    <b className={transaction.type === "CREDIT" ? "credit" : "debit"}>{transaction.type === "CREDIT" ? "+" : "−"}{formatMoney(transaction.amount)}</b>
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
                  <div className="purchase-head"><div><strong>{purchase.campus?.name ?? "Comedor"}</strong><small>{new Date(purchase.createdAt).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" })}</small></div><b>{formatMoney(purchase.total)}</b></div>
                  <div className="tag-list">{purchase.items.map((item) => <span key={item.id}>{item.quantity}× {item.menuItem?.name ?? "Producto"}</span>)}</div>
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
                <label>Sede<select value={campusId} onChange={(event) => setCampusId(Number(event.target.value))}>{campuses.map((campus) => <option key={campus.id} value={campus.id}>{campus.name}</option>)}</select></label>
                <label>Fecha<input type="date" min={minBookingDate} max={maxBookingDate} value={date} onChange={(event) => setDate(clampBookingDate(event.target.value))} /></label>
                <label>Turno<select value={attSlot?.id ?? 0} onChange={(event) => setAttSlotId(Number(event.target.value))}>{adminSlots.map((slot) => <option key={slot.id} value={slot.id}>{slot.startTime} - {slot.endTime}</option>)}</select></label>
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
                  <div className="found-head"><div><strong>{attFound.user?.name}</strong><small>{attFound.user?.email}</small></div><span className={`status-pill status-${attFound.status.toLowerCase()}`}>{statusLabel(attFound.status)}</span></div>
                  <div className="found-grid">
                    <div><small>Código</small><b className="mono">{reservationCode(attFound.id)}</b></div>
                    <div><small>Sede</small><span>{selectedCampus?.name}</span></div>
                    <div><small>Fecha</small><span>{formatDate(date)}</span></div>
                    <div><small>Horario</small><span>{attFound.slot?.startTime} - {attFound.slot?.endTime}</span></div>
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
                    <span><strong>{reservation.user?.name}</strong><small>{reservation.user?.email}</small></span>
                    <span className="mono strong">{reservationCode(reservation.id)}</span>
                    <span className="muted">{reservation.slot?.startTime} - {reservation.slot?.endTime}</span>
                    <span><b className={`status-pill status-${reservation.status.toLowerCase()}`}>{statusLabel(reservation.status)}</b></span>
                    <span>{reservation.status === "ATTENDED" ? <b className="text-green"><Icon name="check" /> Presente</b> : <button className="link-button" disabled={reservation.status !== "RESERVED"} onClick={() => markAttendance(reservation)}>Confirmar</button>}</span>
                  </div>
                ))}
                {attVisible.length === 0 && <p className="empty">No hay reservas para mostrar.</p>}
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
              </aside>

              <div className="admin-board">
                {adminSection === "overview" && (
                  <article className="card pad">
                    <h3 className="card-title">Estado del comedor</h3>
                    <p className="muted">Vista rápida de la operación para la sede y fecha seleccionadas.</p>
                    <div className="summary-grid">
                      <div><span>Menús cargados</span><strong>{adminMenus.length}</strong></div>
                      <div><span>Platos publicados</span><strong>{adminMenus.reduce((sum, menu) => sum + (menu.items?.filter((item) => item.available).length ?? 0), 0)}</strong></div>
                      <div><span>Turnos configurados</span><strong>{adminSlots.length}</strong></div>
                      <div><span>Reservas del día</span><strong>{adminReservations.length}</strong></div>
                    </div>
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
                              <img src={item.imageUrl || "/images/bowl.svg"} alt={item.name} />
                              <div><strong>{item.name}</strong><span>{formatMoney(item.price)} <i className={item.available ? "text-green" : "text-red"}>{item.available ? "Disponible" : "Oculto"}</i></span></div>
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
              </div>
            </div>
          </section>
        )}
      </main>

      {toast && <div className={`toast toast-${toast.kind}`} role="status"><Icon name={toast.kind === "ok" ? "check" : "x"} />{toast.text}</div>}

      {modal && (
        <div className="modal-backdrop" onClick={() => setModal(null)}>
          <section className="app-modal" onClick={(event) => event.stopPropagation()}>
            <p className="eyebrow">Confirmación</p>
            {modal.type === "purchase" ? (
              <>
                <h2>Confirmar compra</h2>
                <p className="muted">Revisá tu pedido antes de pagar con saldo institucional.</p>
                <div className="modal-list">{cart.map((item) => <div key={item.id}><span>{item.quantity}× {item.name}</span><strong>{formatMoney(item.price * item.quantity)}</strong></div>)}</div>
                <div className="total-line bordered"><span>Total</span><strong>{formatMoney(cartTotal)}</strong></div>
                <div className="balance-line"><span><Icon name="card" />Saldo institucional</span><strong>{formatMoney(user.balance)}</strong></div>
                <div className="modal-actions"><button className="btn btn-secondary" onClick={() => setModal(null)}>Cancelar</button><button className="btn btn-primary" disabled={isPurchasing} onClick={confirmPurchase}>{isPurchasing ? "Procesando..." : "Pagar ahora"}</button></div>
              </>
            ) : (
              <>
                <p className="source-note">Consumimos el endpoint con el monto de la reserva (módulo Backoffice)</p>
                <h2>Confirmar reserva</h2>
                <p className="muted">Vas a reservar el turno <b>{modal.slot.startTime} - {modal.slot.endTime}</b> en {selectedCampus?.name}. El costo se reintegra cuando se confirma tu asistencia.</p>
                <div className="refund-box"><div><p className="eyebrow">Costo reintegrable</p><small>Se te devuelve al confirmar asistencia</small></div><strong>{formatMoney(modal.slot.reservationCost)}</strong></div>
                <div className="balance-line"><span>Tu saldo actual</span><strong className="text-green">{formatMoney(user.balance)}</strong></div>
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
                {!itemForm.id && adminMenus.length > 1 && <label>Menú<select value={itemForm.menuId} onChange={(event) => setItemForm({ ...itemForm, menuId: Number(event.target.value) })}>{adminMenus.map((menu) => <option key={menu.id} value={menu.id}>{menu.title}</option>)}</select></label>}
                <label>Nombre<input value={itemForm.name} onChange={(event) => setItemForm({ ...itemForm, name: event.target.value })} placeholder="Nombre" /></label>
                <label>Precio<input type="number" value={itemForm.price} onChange={(event) => setItemForm({ ...itemForm, price: Number(event.target.value) })} /></label>
                <label>Descripción<input value={itemForm.description} onChange={(event) => setItemForm({ ...itemForm, description: event.target.value })} placeholder="Descripción" /></label>
                <label>Categoría<select value={itemForm.category} onChange={(event) => setItemForm({ ...itemForm, category: event.target.value })}>{Object.entries(categoryLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                <label>Imagen<select value={itemForm.imageUrl} onChange={(event) => setItemForm({ ...itemForm, imageUrl: event.target.value })}>{imageOptions.map((image) => <option key={image} value={image}>{image.replace("/images/", "").replace(".svg", "")}</option>)}</select></label>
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
                <label>Cupo<input type="number" value={slotForm.capacity} onChange={(event) => setSlotForm({ ...slotForm, capacity: Number(event.target.value) })} /></label>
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
