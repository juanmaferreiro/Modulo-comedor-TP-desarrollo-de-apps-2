import { prisma } from "../lib/prisma";
import { CreateMenuPayload, MenuItemPayload, MenuPayload } from "../schemas";
import { parseDate, toDateInput } from "../utils/dates";
import { HttpError } from "../utils/http";
import { money } from "../utils/money";
import { getActiveSite } from "./site.service";

type Menu = Awaited<ReturnType<typeof prisma.menu.findFirstOrThrow>>;
type MenuItem = Awaited<ReturnType<typeof prisma.menuItem.findFirstOrThrow>>;

function itemData(item: MenuItemPayload) {
  return {
    name: item.name,
    description: item.description,
    category: item.category,
    priceCents: item.price,
    imageUrl: item.imageUrl ?? "",
    available: item.available ?? true,
    stock: item.stock
  };
}

export function serializeItem(item: MenuItem) {
  return {
    id: item.id,
    menuId: item.menuId,
    name: item.name,
    description: item.description,
    category: item.category,
    price: money(item.priceCents),
    imageUrl: item.imageUrl,
    available: item.available,
    stock: item.stock,
    soldOut: item.stock <= 0
  };
}

function serializeMenu(menu: Menu & { items?: MenuItem[] }) {
  return {
    id: menu.id,
    siteId: menu.siteId,
    date: toDateInput(menu.date),
    title: menu.title,
    active: menu.active,
    items: menu.items?.map(serializeItem)
  };
}

// Los platos agotados (stock 0) se siguen mostrando, marcados con soldOut, para que el usuario sepa que se terminaron.
export async function getActiveMenu(siteId: string, date: string) {
  const menu = await prisma.menu.findFirst({
    where: { siteId, date: parseDate(date), active: true },
    include: { items: { where: { available: true }, orderBy: { name: "asc" } } }
  });

  if (!menu) {
    throw new HttpError(404, "DINING_MENU_NOT_FOUND", "Menu no encontrado");
  }

  return serializeMenu(menu);
}

export async function listMenus(siteId: string, date: string) {
  const menus = await prisma.menu.findMany({
    where: { siteId, date: parseDate(date) },
    include: { items: { orderBy: { name: "asc" } } },
    orderBy: { createdAt: "asc" }
  });

  return menus.map(serializeMenu);
}

export async function createMenu(data: CreateMenuPayload) {
  await getActiveSite(data.siteId);

  const menu = await prisma.menu.create({
    data: {
      siteId: data.siteId,
      date: parseDate(data.date),
      title: data.title,
      active: data.active ?? true,
      items: data.items ? { create: data.items.map(itemData) } : undefined
    },
    include: { items: true }
  });

  return serializeMenu(menu);
}

export async function updateMenu(id: string, data: MenuPayload) {
  await getActiveSite(data.siteId);

  const menu = await prisma.menu.update({
    where: { id },
    data: { siteId: data.siteId, date: parseDate(data.date), title: data.title, active: data.active ?? true },
    include: { items: true }
  });

  return serializeMenu(menu);
}

export async function setMenuStatus(id: string, active: boolean) {
  return serializeMenu(await prisma.menu.update({ where: { id }, data: { active } }));
}

export async function createMenuItem(menuId: string, data: MenuItemPayload) {
  return serializeItem(await prisma.menuItem.create({ data: { menuId, ...itemData(data) } }));
}

export async function updateMenuItem(id: string, data: MenuItemPayload) {
  return serializeItem(await prisma.menuItem.update({ where: { id }, data: itemData(data) }));
}

export async function setMenuItemStatus(id: string, available: boolean) {
  return serializeItem(await prisma.menuItem.update({ where: { id }, data: { available } }));
}
