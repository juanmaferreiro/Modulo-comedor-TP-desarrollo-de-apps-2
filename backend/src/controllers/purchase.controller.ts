import { createPurchaseSchema, parse } from "../schemas";
import * as purchaseService from "../services/purchase.service";
import { asyncHandler, page, pageQuery } from "../utils/http";

export const create = asyncHandler(async (req, res) => {
  res.status(201).json(await purchaseService.createPurchase(req.user!, parse(createPurchaseSchema, req.body)));
});

export const listMine = asyncHandler(async (req, res) => {
  const pagination = pageQuery(req);
  res.json(page(await purchaseService.listUserPurchases(req.user!.id, pagination.limit, pagination.offset), pagination));
});
