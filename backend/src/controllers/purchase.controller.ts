import { createPurchaseSchema, parse, pickupCodeQuery, pickupSchema } from "../schemas";
import * as purchaseService from "../services/purchase.service";
import { asyncHandler, list, page, pageQuery, siteDateQuery } from "../utils/http";

export const create = asyncHandler(async (req, res) => {
  res.status(201).json(await purchaseService.createPurchase(req.user!, parse(createPurchaseSchema, req.body)));
});

export const listMine = asyncHandler(async (req, res) => {
  const pagination = pageQuery(req);
  res.json(page(await purchaseService.listUserPurchases(req.user!.id, pagination.limit, pagination.offset), pagination));
});

// Admin: pedidos a retirar en la sede y dia seleccionados.
export const listForPickup = asyncHandler(async (req, res) => {
  const { siteId, date } = siteDateQuery(req);
  res.json(list(await purchaseService.listPurchasesForPickup(siteId, date)));
});

export const findByCode = asyncHandler(async (req, res) => {
  const { siteId, code } = parse(pickupCodeQuery, req.query);
  res.json({ purchase: await purchaseService.findByPickupCode(siteId, code) });
});

export const registerPickup = asyncHandler(async (req, res) => {
  const { siteId } = parse(pickupSchema, req.body);
  res.json({ purchase: await purchaseService.registerPickup(req.params.id, siteId, req.user!.id) });
});
