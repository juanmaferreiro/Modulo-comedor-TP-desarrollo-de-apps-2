import React, { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:4000";

type User = { id: number; name: string; email: string; role: "STUDENT" | "TEACHER" | "STAFF" | "DINING_ADMIN"; balance: number };
type Campus = { id: number; name: string; address: string };
type MenuItem = { id: number; menuId: number; name: string; description: string; category: string; price: number; imageUrl: string; available: boolean };
type Menu = { id: number; campusId: number; date: string; title: string; active: boolean; items?: MenuItem[] };
type Slot = { id: number; campusId?: number; date?: string; startTime: string; endTime: string; capacity?: number; active?: boolean; availableSeats: number; reservationCost: number };
type Reservation = { id: number; status: string; reservationCost: number; slot?: { startTime: string; endTime: string; date: string }; user?: User };
type Transaction = { id: number; type: string; amount: number; reason: string; createdAt: string };
type Purchase = { id: number; total: number; createdAt: string; campus?: Campus; items: Array<{ id: number; quantity: number; unitPrice: number; subtotal: number; menuItem?: MenuItem }> };
type Dashboard = { reservationsTotal: number; reservationsAttended: number; totalCapacity: number; purchasesTotal: number; purchaseRevenue: number };
type CartItem = MenuItem & { quantity: number };
type ModalState = { type: "purchase" } | { type: "reservation"; slot: Slot } | null;
type AdminForm = "menu" | "item" | "slot" | null;
type AdminSection = "overview" | "menus" | "slots" | "attendance";

const emptyDashboard: Dashboard = { reservationsTotal: 0, reservationsAttended: 0, totalCapacity: 0, purchasesTotal: 0, purchaseRevenue: 0 };
const imageOptions = ["/images/milanesa.svg", "/images/bowl.svg", "/images/pasta.svg", "/images/ensalada.svg", "/images/hamburguesa.svg", "/images/wrap.svg", "/images/wok.svg", "/images/tarta.svg", "/images/brownie.svg", "/images/cheesecake.svg", "/images/limonada.svg", "/images/cafe.svg"];

function formatMoney(value: number) {
  return `$${value.toLocaleString("es-AR")}`;
}

function App() {
  const [token, setToken] = useState(() => localStorage.getItem("uadenet-token") ?? "");
  const [user, setUser] = useState<User | null>(null);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("sofia.perez@uade.edu.ar");
  const [password, setPassword] = useState("uade1234");
  const [name, setName] = useState("");
  const [campuses, setCampuses] = useState<Campus[]>([]);
  const [campusId, setCampusId] = useState(1);
  const [date, setDate] = useState("2026-09-10");
  const [items, setItems] = useState<MenuItem[]>([]);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [adminReservations, setAdminReservations] = useState<Reservation[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [adminMenus, setAdminMenus] = useState<Menu[]>([]);
  const [adminSlots, setAdminSlots] = useState<Slot[]>([]);
  const [dashboard, setDashboard] = useState<Dashboard>(emptyDashboard);
  const [message, setMessage] = useState("");
  const [cart, setCart] = useState<CartItem[]>([]);
  const [isPurchasing, setIsPurchasing] = useState(false);
  const [modal, setModal] = useState<ModalState>(null);
  const [activeAdminForm, setActiveAdminForm] = useState<AdminForm>(null);
  const [adminSection, setAdminSection] = useState<AdminSection>("overview");
  const [isUserPanelOpen, setIsUserPanelOpen] = useState(false);
  const [isCartPanelOpen, setIsCartPanelOpen] = useState(false);
  const [menuForm, setMenuForm] = useState({ id: 0, title: "Menu del dia", active: true });
  const [itemForm, setItemForm] = useState({ id: 0, menuId: 0, name: "", description: "", category: "MAIN", price: 1000, imageUrl: "/images/bowl.svg", available: true });
  const [slotForm, setSlotForm] = useState({ id: 0, startTime: "12:00", endTime: "12:45", capacity: 10, active: true });

  const headers = useMemo(() => ({ Authorization: `Bearer ${token}`, "Content-Type": "application/json" }), [token]);
  const selectedCampus = campuses.find((campus) => campus.id === campusId);
  const cartTotal = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const cartQuantity = cart.reduce((sum, item) => sum + item.quantity, 0);

  async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
    const response = await fetch(`${API_URL}${path}`, { ...options, headers: { ...headers, ...(options.headers ?? {}) } });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message ?? "Error de API");
    return data;
  }

  async function submitAuth(event: React.FormEvent) {
    event.preventDefault();
    setMessage("");

    if (!email.endsWith("@uade.edu.ar")) {
      setMessage("Usá tu mail institucional @uade.edu.ar.");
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
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Error inesperado");
    }
  }

  async function loadData() {
    if (!token) return;
    setMessage("");

    try {
      const [me, campusData, menuData, slotData, reservationData, purchaseData, walletData] = await Promise.all([
        request<{ user: User }>("/auth/me"),
        request<{ campuses: Campus[] }>("/campuses"),
        request<{ items: MenuItem[] }>(`/menus?campusId=${campusId}&date=${date}`),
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
      setMessage(error instanceof Error ? error.message : "Error cargando datos");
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

  function addToCart(item: MenuItem) {
    setCart((current) => {
      const existing = current.find((cartItem) => cartItem.id === item.id);
      if (existing) return current.map((cartItem) => cartItem.id === item.id ? { ...cartItem, quantity: cartItem.quantity + 1 } : cartItem);
      return [...current, { ...item, quantity: 1 }];
    });
    setMessage(`${item.name} agregado al carrito.`);
    setIsCartPanelOpen(true);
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
      setMessage("Compra confirmada. Podés verla en Mis compras.");
      await loadData();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "No se pudo confirmar la compra");
    } finally {
      setIsPurchasing(false);
    }
  }

  async function reserve(slot: Slot) {
    try {
      await request("/reservations", { method: "POST", body: JSON.stringify({ slotId: slot.id }) });
      setModal(null);
      setMessage("Reserva confirmada. El reintegro queda pendiente de asistencia.");
      await loadData();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "No se pudo reservar");
    }
  }

  async function saveMenu(event: React.FormEvent) {
    event.preventDefault();
    await request(menuForm.id ? `/admin/menus/${menuForm.id}` : "/admin/menus", { method: menuForm.id ? "PUT" : "POST", body: JSON.stringify({ campusId, date, title: menuForm.title, active: menuForm.active }) });
    setMenuForm({ id: 0, title: "Menu del dia", active: true });
    setActiveAdminForm(null);
    setMessage("Menu guardado para la sede seleccionada.");
    await loadData();
  }

  async function saveItem(event: React.FormEvent) {
    event.preventDefault();
    if (!itemForm.menuId) {
      setMessage("Primero crea o selecciona un menu.");
      return;
    }
    const payload = { name: itemForm.name, description: itemForm.description, category: itemForm.category, price: itemForm.price, imageUrl: itemForm.imageUrl, available: itemForm.available };
    await request(itemForm.id ? `/admin/menu-items/${itemForm.id}` : `/admin/menus/${itemForm.menuId}/items`, { method: itemForm.id ? "PUT" : "POST", body: JSON.stringify(payload) });
    setItemForm({ id: 0, menuId: itemForm.menuId, name: "", description: "", category: "MAIN", price: 1000, imageUrl: "/images/bowl.svg", available: true });
    setActiveAdminForm(null);
    setMessage("Plato guardado.");
    await loadData();
  }

  async function saveSlot(event: React.FormEvent) {
    event.preventDefault();
    await request(slotForm.id ? `/admin/slots/${slotForm.id}` : "/admin/slots", { method: slotForm.id ? "PUT" : "POST", body: JSON.stringify({ campusId, date, startTime: slotForm.startTime, endTime: slotForm.endTime, capacity: slotForm.capacity, active: slotForm.active }) });
    setSlotForm({ id: 0, startTime: "12:00", endTime: "12:45", capacity: 10, active: true });
    setActiveAdminForm(null);
    setMessage("Turno guardado.");
    await loadData();
  }

  async function toggleMenu(menu: Menu) {
    await request(`/admin/menus/${menu.id}/status`, { method: "PATCH", body: JSON.stringify({ active: !menu.active }) });
    await loadData();
  }

  async function toggleItem(item: MenuItem) {
    await request(`/admin/menu-items/${item.id}/status`, { method: "PATCH", body: JSON.stringify({ available: !item.available }) });
    await loadData();
  }

  async function toggleSlot(slot: Slot) {
    await request(`/admin/slots/${slot.id}/status`, { method: "PATCH", body: JSON.stringify({ active: !slot.active }) });
    await loadData();
  }

  async function markAttendance(reservationId: number) {
    try {
      await request("/admin/attendance", { method: "POST", body: JSON.stringify({ reservationId }) });
      setMessage("Asistencia confirmada. Se reintegro el costo de reserva.");
      await loadData();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "No se pudo registrar asistencia");
    }
  }

  function logout() {
    localStorage.removeItem("uadenet-token");
    setToken("");
    setUser(null);
    setCart([]);
    setIsCartPanelOpen(false);
    setIsUserPanelOpen(false);
  }

  if (!token || !user) {
    return (
      <main className="login-page">
        <section className="login-card">
          <p className="eyebrow">Comedor UADE</p>
          <h1>{authMode === "login" ? "Entrá a tu comedor" : "Creá tu cuenta"}</h1>
          <p>Usá tu mail institucional para reservar, comprar y consultar tus movimientos.</p>
          <div className="auth-tabs">
            <button className={authMode === "login" ? "" : "secondary-button"} type="button" onClick={() => setAuthMode("login")}>Ingresar</button>
            <button className={authMode === "register" ? "" : "secondary-button"} type="button" onClick={() => setAuthMode("register")}>Registrarse</button>
          </div>
          <form onSubmit={submitAuth}>
            {authMode === "register" && <label>Nombre completo<input value={name} onChange={(event) => setName(event.target.value)} placeholder="Tu nombre" /></label>}
            <label>Mail institucional<input value={email} onChange={(event) => setEmail(event.target.value)} placeholder="nombre@uade.edu.ar" /></label>
            <label>Contraseña<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Minimo 8 caracteres" /></label>
            <button>{authMode === "login" ? "Ingresar" : "Crear cuenta"}</button>
          </form>
          <div className="demo-users">
            <button type="button" onClick={() => { setAuthMode("login"); setEmail("sofia.perez@uade.edu.ar"); setPassword("uade1234"); }}>Alumno</button>
            <button type="button" onClick={() => { setAuthMode("login"); setEmail("martin.gomez@uade.edu.ar"); setPassword("uade1234"); }}>Docente</button>
            <button type="button" onClick={() => { setAuthMode("login"); setEmail("laura.admin@uade.edu.ar"); setPassword("uade1234"); }}>Admin comedor</button>
          </div>
          {message && <p className="message">{message}</p>}
        </section>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <header className="hero">
        <div><p className="eyebrow">Comedor UADE</p><h1>Reservá tu turno y armá tu pedido</h1></div>
        <div className="header-actions">
          <button className="icon-button" aria-label="Abrir carrito" onClick={() => { setIsCartPanelOpen(!isCartPanelOpen); setIsUserPanelOpen(false); }}><span className="cart-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M6.2 6h15l-1.7 8.4a2 2 0 0 1-2 1.6H9.1a2 2 0 0 1-2-1.6L5.2 4H2"/><circle cx="9.5" cy="20" r="1.5"/><circle cx="17.5" cy="20" r="1.5"/></svg></span>{cartQuantity > 0 && <b>{cartQuantity}</b>}</button>
          <button className="icon-button" aria-label="Abrir perfil" onClick={() => { setIsUserPanelOpen(!isUserPanelOpen); setIsCartPanelOpen(false); }}><span>{user.name.slice(0, 1)}</span></button>
        </div>
      </header>

      {isUserPanelOpen && <aside className="floating-panel user-popover"><div className="cart-header"><div><p className="eyebrow">Mi cuenta</p><h2>{user.name}</h2></div></div><div className="profile-row"><span>Mail</span><strong>{user.email}</strong></div><div className="profile-row"><span>Rol</span><strong>{user.role}</strong></div><div className="profile-balance"><span>Saldo disponible</span><strong>{formatMoney(user.balance)}</strong></div><button className="wide-button secondary-button" onClick={logout}>Cerrar sesión</button></aside>}

      {isCartPanelOpen && <aside className="floating-panel cart-popover"><div className="cart-header"><div><p className="eyebrow">Pedido</p><h2>Tu carrito</h2></div><strong>{cartQuantity}</strong></div>{cart.length === 0 && <p className="empty-cart">Agregá platos del menú para confirmar tu compra.</p>}{cart.map((item) => <div className="cart-item" key={item.id}><img src={item.imageUrl || "/images/bowl.svg"} alt={item.name} /><div><strong>{item.name}</strong><span>{formatMoney(item.price * item.quantity)}</span></div><div className="quantity-control"><button onClick={() => updateCartQuantity(item.id, item.quantity - 1)}>-</button><span>{item.quantity}</span><button onClick={() => updateCartQuantity(item.id, item.quantity + 1)}>+</button></div></div>)}<div className="cart-total"><span>Total</span><strong>{formatMoney(cartTotal)}</strong></div><button className="wide-button" disabled={cart.length === 0 || isPurchasing} onClick={() => setModal({ type: "purchase" })}>Confirmar compra</button></aside>}

      {message && <p className="message">{message}</p>}

      <section className="controls">
        <label>Sede<select value={campusId} onChange={(event) => setCampusId(Number(event.target.value))}>{campuses.map((campus) => <option key={campus.id} value={campus.id}>{campus.name}</option>)}</select></label>
        <label>Fecha<input type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>
      </section>

      <section className="workspace-grid user-workspace">
        <div className="main-content">
          <section className="panel section-panel">
            <div className="section-heading"><div><p className="eyebrow">Menu del dia</p><h2>{selectedCampus?.name ?? "Sede"}</h2></div><span>{items.length} opciones</span></div>
            <div className="menu-grid">{items.map((item) => <article className="food-card" key={item.id}><img src={item.imageUrl || "/images/bowl.svg"} alt={item.name} /><div className="food-card-body"><span className="badge">{item.category}</span><h3>{item.name}</h3><p>{item.description}</p><div className="card-footer"><strong>{formatMoney(item.price)}</strong><button onClick={() => addToCart(item)}>Agregar</button></div></div></article>)}</div>
          </section>

          <section className="panel section-panel">
            <div className="section-heading"><div><p className="eyebrow">Turnos</p><h2>Elegí cuándo comer</h2></div><span>Costo reintegrable</span></div>
            <div className="slot-grid">{slots.map((slot) => <article className="slot-card" key={slot.id}><div><h3>{slot.startTime} - {slot.endTime}</h3><p>{slot.availableSeats} lugares disponibles</p></div><div className="slot-action"><span>{formatMoney(slot.reservationCost)}</span><button disabled={slot.availableSeats <= 0} onClick={() => setModal({ type: "reservation", slot })}>Reservar</button></div></article>)}</div>
          </section>

          <section className="grid two-columns">
            <article className="panel"><h2>Mis reservas</h2>{reservations.length === 0 && <p>No hay reservas todavia.</p>}{reservations.map((reservation) => <div className="row" key={reservation.id}><span>#{reservation.id} {reservation.slot?.date} {reservation.slot?.startTime}</span><b className="status-pill">{reservation.status}</b></div>)}</article>
            <article className="panel"><h2>Movimientos</h2>{transactions.length === 0 && <p>No hay movimientos todavia.</p>}{transactions.map((transaction) => <div className="row" key={transaction.id}><span>{transaction.reason}</span><b className={transaction.type === "CREDIT" ? "credit" : "debit"}>{transaction.type} {formatMoney(transaction.amount)}</b></div>)}</article>
          </section>

          <section className="panel section-panel">
            <div className="section-heading"><div><p className="eyebrow">Historial</p><h2>Mis compras</h2></div><span>{purchases.length} compras</span></div>
            {purchases.length === 0 && <p>No confirmaste compras todavia.</p>}
            <div className="purchase-list">{purchases.map((purchase) => <article className="purchase-card" key={purchase.id}><div><strong>{selectedCampus?.name ?? purchase.campus?.name ?? "Comedor"}</strong><span>{new Date(purchase.createdAt).toLocaleString("es-AR")}</span></div><div className="purchase-items">{purchase.items.map((item) => <span key={item.id}>{item.quantity}x {item.menuItem?.name ?? "Producto"}</span>)}</div><b>{formatMoney(purchase.total)}</b></article>)}</div>
          </section>
        </div>

      </section>

      {user.role === "DINING_ADMIN" && (
        <section className="admin-area">
          <div className="admin-header"><div><p className="eyebrow">Administracion</p><h2>Panel comedor</h2><p>{selectedCampus?.name}: gestioná operación, menú, turnos y asistencia desde un tablero ordenado.</p></div></div>
          <div className="metrics"><div><span>Reservas</span><strong>{dashboard.reservationsTotal}</strong></div><div><span>Asistencias</span><strong>{dashboard.reservationsAttended}</strong></div><div><span>Cupo total</span><strong>{dashboard.totalCapacity}</strong></div><div><span>Facturacion</span><strong>{formatMoney(dashboard.purchaseRevenue)}</strong></div></div>

          <div className="admin-layout">
            <aside className="admin-nav">
              <button className={adminSection === "overview" ? "admin-nav-active" : ""} onClick={() => { setAdminSection("overview"); setActiveAdminForm(null); }}>Resumen</button>
              <button className={adminSection === "menus" ? "admin-nav-active" : ""} onClick={() => { setAdminSection("menus"); setActiveAdminForm(null); }}>Menús y platos</button>
              <button className={adminSection === "slots" ? "admin-nav-active" : ""} onClick={() => { setAdminSection("slots"); setActiveAdminForm(null); }}>Turnos</button>
              <button className={adminSection === "attendance" ? "admin-nav-active" : ""} onClick={() => { setAdminSection("attendance"); setActiveAdminForm(null); }}>Asistencia</button>
            </aside>

            <section className="admin-board">
              {adminSection === "overview" && <article className="admin-card"><div className="admin-card-title"><div><h3>Estado del comedor</h3><p>Vista rápida de la operación para la sede y fecha seleccionadas.</p></div></div><div className="admin-summary-grid"><div><strong>{adminMenus.length}</strong><span>Menús cargados</span></div><div><strong>{adminMenus.reduce((sum, menu) => sum + (menu.items?.length ?? 0), 0)}</strong><span>Platos publicados</span></div><div><strong>{adminSlots.length}</strong><span>Turnos configurados</span></div><div><strong>{adminReservations.length}</strong><span>Reservas del día</span></div></div></article>}

              {adminSection === "menus" && <article className="admin-card"><div className="admin-card-title"><div><h3>Menús y platos</h3><p>Primero creá un menú para la sede seleccionada; después agregá o editá sus platos.</p></div><div className="admin-actions"><button onClick={() => { setActiveAdminForm(activeAdminForm === "menu" ? null : "menu"); setMenuForm({ id: 0, title: "Menu del dia", active: true }); }}>Crear menú</button><button className="secondary-button" onClick={() => setActiveAdminForm(activeAdminForm === "item" ? null : "item")}>Agregar plato</button></div></div>{activeAdminForm === "menu" && <form className="inline-admin-form" onSubmit={saveMenu}><h4>{menuForm.id ? "Modificar menú" : "Nuevo menú"}</h4><input value={menuForm.title} onChange={(event) => setMenuForm({ ...menuForm, title: event.target.value })} placeholder="Titulo" /><label className="check"><input type="checkbox" checked={menuForm.active} onChange={(event) => setMenuForm({ ...menuForm, active: event.target.checked })} /> Activo</label><button>Guardar menú</button></form>}{activeAdminForm === "item" && <form className="inline-admin-form" onSubmit={saveItem}><h4>{itemForm.id ? "Modificar plato" : "Nuevo plato"}</h4><select value={itemForm.menuId} onChange={(event) => setItemForm({ ...itemForm, menuId: Number(event.target.value) })}>{adminMenus.map((menu) => <option key={menu.id} value={menu.id}>{menu.title}</option>)}</select><div className="form-row"><input value={itemForm.name} onChange={(event) => setItemForm({ ...itemForm, name: event.target.value })} placeholder="Nombre" /><input type="number" value={itemForm.price} onChange={(event) => setItemForm({ ...itemForm, price: Number(event.target.value) })} placeholder="Precio" /></div><input value={itemForm.description} onChange={(event) => setItemForm({ ...itemForm, description: event.target.value })} placeholder="Descripcion" /><div className="form-row"><select value={itemForm.category} onChange={(event) => setItemForm({ ...itemForm, category: event.target.value })}><option value="MAIN">Principal</option><option value="DRINK">Bebida</option><option value="DESSERT">Postre</option><option value="SNACK">Snack</option></select><select value={itemForm.imageUrl} onChange={(event) => setItemForm({ ...itemForm, imageUrl: event.target.value })}>{imageOptions.map((image) => <option key={image} value={image}>{image.replace("/images/", "")}</option>)}</select></div><label className="check"><input type="checkbox" checked={itemForm.available} onChange={(event) => setItemForm({ ...itemForm, available: event.target.checked })} /> Disponible</label><button>Guardar plato</button></form>}<div className="admin-menu-list">{adminMenus.map((menu) => <div className="admin-menu-card" key={menu.id}><div className="admin-row"><div><strong>{menu.title}</strong><span className="status-pill">{menu.active ? "Activo" : "Inactivo"}</span></div><div className="admin-actions"><button className="secondary-button" onClick={() => { setMenuForm({ id: menu.id, title: menu.title, active: menu.active }); setActiveAdminForm("menu"); }}>Editar menú</button><button className="ghost-button" onClick={() => toggleMenu(menu)}>{menu.active ? "Desactivar" : "Activar"}</button></div></div><div className="admin-dish-grid">{menu.items?.map((item) => <div className="admin-dish-card" key={item.id}><img src={item.imageUrl || "/images/bowl.svg"} alt={item.name} /><div><strong>{item.name}</strong><span>{formatMoney(item.price)} · {item.available ? "Disponible" : "Oculto"}</span></div><div className="admin-actions"><button className="secondary-button" onClick={() => { setItemForm({ id: item.id, menuId: item.menuId, name: item.name, description: item.description, category: item.category, price: item.price, imageUrl: item.imageUrl || "/images/bowl.svg", available: item.available }); setActiveAdminForm("item"); }}>Editar</button><button className="ghost-button" onClick={() => toggleItem(item)}>{item.available ? "Ocultar" : "Mostrar"}</button></div></div>)}</div></div>)}</div></article>}

              {adminSection === "slots" && <article className="admin-card"><div className="admin-card-title"><div><h3>Turnos</h3><p>Administrá horarios, cupos y disponibilidad de reservas.</p></div><button onClick={() => { setActiveAdminForm(activeAdminForm === "slot" ? null : "slot"); setSlotForm({ id: 0, startTime: "12:00", endTime: "12:45", capacity: 10, active: true }); }}>Crear turno</button></div>{activeAdminForm === "slot" && <form className="inline-admin-form" onSubmit={saveSlot}><h4>{slotForm.id ? "Modificar turno" : "Nuevo turno"}</h4><div className="form-row"><input value={slotForm.startTime} onChange={(event) => setSlotForm({ ...slotForm, startTime: event.target.value })} placeholder="Inicio" /><input value={slotForm.endTime} onChange={(event) => setSlotForm({ ...slotForm, endTime: event.target.value })} placeholder="Fin" /></div><input type="number" value={slotForm.capacity} onChange={(event) => setSlotForm({ ...slotForm, capacity: Number(event.target.value) })} placeholder="Cupo" /><label className="check"><input type="checkbox" checked={slotForm.active} onChange={(event) => setSlotForm({ ...slotForm, active: event.target.checked })} /> Activo</label><button>Guardar turno</button></form>}<div className="admin-slot-list">{adminSlots.map((slot) => <div className="admin-slot-card" key={slot.id}><div><strong>{slot.startTime} - {slot.endTime}</strong><span>Cupo {slot.capacity} · {slot.availableSeats} libres · {slot.active ? "Activo" : "Inactivo"}</span></div><div className="admin-actions"><button className="secondary-button" onClick={() => { setSlotForm({ id: slot.id, startTime: slot.startTime, endTime: slot.endTime, capacity: slot.capacity ?? 1, active: slot.active ?? true }); setActiveAdminForm("slot"); }}>Editar</button><button className="ghost-button" onClick={() => toggleSlot(slot)}>{slot.active ? "Desactivar" : "Activar"}</button></div></div>)}</div></article>}

              {adminSection === "attendance" && <article className="admin-card"><div className="admin-card-title"><div><h3>Asistencia</h3><p>Confirmá presentes para reintegrar automaticamente el costo de reserva.</p></div></div>{adminReservations.length === 0 && <p>No hay reservas para la sede y fecha seleccionadas.</p>}<div className="attendance-list">{adminReservations.map((reservation) => <div className="attendance-card" key={reservation.id}><div><strong>{reservation.user?.name}</strong><span>{reservation.user?.email}</span></div><div><span>{reservation.slot?.startTime} · {reservation.status}</span><b>{formatMoney(reservation.reservationCost)}</b></div><button className={reservation.status === "ATTENDED" ? "confirmed-button" : ""} disabled={reservation.status !== "RESERVED"} onClick={() => markAttendance(reservation.id)}>{reservation.status === "ATTENDED" ? "Asistencia confirmada" : "Confirmar asistencia"}</button></div>)}</div></article>}
            </section>
          </div>
        </section>
      )}

      {modal && <div className="modal-backdrop"><section className="app-modal"><p className="eyebrow">Confirmacion</p>{modal.type === "purchase" ? <><h2>Confirmar compra</h2><p>Revisá tu pedido antes de pagar con saldo institucional.</p><div className="modal-list">{cart.map((item) => <div key={item.id}><span>{item.quantity}x {item.name}</span><strong>{formatMoney(item.price * item.quantity)}</strong></div>)}</div><div className="cart-total"><span>Total</span><strong>{formatMoney(cartTotal)}</strong></div><div className="modal-actions"><button className="ghost-button" onClick={() => setModal(null)}>Cancelar</button><button disabled={isPurchasing} onClick={confirmPurchase}>{isPurchasing ? "Procesando..." : "Pagar ahora"}</button></div></> : <><h2>Confirmar reserva</h2><p>Vas a reservar el turno {modal.slot.startTime} - {modal.slot.endTime} en {selectedCampus?.name}. El costo se reintegra cuando se confirma tu asistencia.</p><div className="cart-total"><span>Costo reintegrable</span><strong>{formatMoney(modal.slot.reservationCost)}</strong></div><div className="modal-actions"><button className="ghost-button" onClick={() => setModal(null)}>Cancelar</button><button onClick={() => reserve(modal.slot)}>Reservar turno</button></div></>}</section></div>}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
