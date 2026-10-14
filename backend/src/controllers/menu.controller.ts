import { activeStatusSchema, availableStatusSchema, createMenuPayload, menuItemPayload, menuPayload, parse } from "../schemas";
import * as menuService from "../services/menu.service";
import { asyncHandler, list, siteDateQuery } from "../utils/http";

export const getActive = asyncHandler(async (req, res) => {
  const { siteId, date } = siteDateQuery(req);
  res.json({ menu: await menuService.getActiveMenu(siteId, date) });
});

export const listAll = asyncHandler(async (req, res) => {
  const { siteId, date } = siteDateQuery(req);
  res.json(list(await menuService.listMenus(siteId, date)));
});

export const create = asyncHandler(async (req, res) => {
  res.status(201).json({ menu: await menuService.createMenu(parse(createMenuPayload, req.body)) });
});

export const update = asyncHandler(async (req, res) => {
  res.json({ menu: await menuService.updateMenu(req.params.id, parse(menuPayload, req.body)) });
});

export const setStatus = asyncHandler(async (req, res) => {
  res.json({ menu: await menuService.setMenuStatus(req.params.id, parse(activeStatusSchema, req.body).active) });
});

export const createItem = asyncHandler(async (req, res) => {
  res.status(201).json({ item: await menuService.createMenuItem(req.params.menuId, parse(menuItemPayload, req.body)) });
});

export const updateItem = asyncHandler(async (req, res) => {
  res.json({ item: await menuService.updateMenuItem(req.params.id, parse(menuItemPayload, req.body)) });
});

export const setItemStatus = asyncHandler(async (req, res) => {
  res.json({ item: await menuService.setMenuItemStatus(req.params.id, parse(availableStatusSchema, req.body).available) });
});
