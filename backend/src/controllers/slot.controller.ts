import { activeStatusSchema, parse, slotPayload } from "../schemas";
import * as slotService from "../services/slot.service";
import { asyncHandler, list, siteDateQuery } from "../utils/http";

export const listActive = asyncHandler(async (req, res) => {
  const { siteId, date } = siteDateQuery(req);
  res.json(list(await slotService.listSlots(siteId, date, true)));
});

export const listAll = asyncHandler(async (req, res) => {
  const { siteId, date } = siteDateQuery(req);
  res.json(list(await slotService.listSlots(siteId, date, false)));
});

export const create = asyncHandler(async (req, res) => {
  res.status(201).json({ slot: await slotService.createSlot(parse(slotPayload, req.body)) });
});

export const update = asyncHandler(async (req, res) => {
  res.json({ slot: await slotService.updateSlot(req.params.id, parse(slotPayload, req.body)) });
});

export const setStatus = asyncHandler(async (req, res) => {
  res.json({ slot: await slotService.setSlotStatus(req.params.id, parse(activeStatusSchema, req.body).active) });
});
