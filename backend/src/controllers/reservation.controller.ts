import { attendanceSchema, createReservationSchema, parse } from "../schemas";
import * as reservationService from "../services/reservation.service";
import { asyncHandler, list, page, pageQuery, siteDateQuery } from "../utils/http";

export const create = asyncHandler(async (req, res) => {
  const { slotId } = parse(createReservationSchema, req.body);
  res.status(201).json(await reservationService.createReservation(req.user!, slotId));
});

export const listMine = asyncHandler(async (req, res) => {
  const pagination = pageQuery(req);
  res.json(page(await reservationService.listUserReservations(req.user!.id, pagination.limit, pagination.offset), pagination));
});

export const cancel = asyncHandler(async (req, res) => {
  res.json({ reservation: await reservationService.cancelReservation(req.user!.id, req.params.id) });
});

export const myCalendar = asyncHandler(async (req, res) => {
  const from = typeof req.query.from === "string" ? req.query.from : undefined;
  const to = typeof req.query.to === "string" ? req.query.to : undefined;
  res.json(list(await reservationService.listCalendar(req.user!.id, from, to)));
});

export const listByDay = asyncHandler(async (req, res) => {
  const { siteId, date } = siteDateQuery(req);
  res.json(list(await reservationService.listReservationsByDay(siteId, date)));
});

export const registerAttendance = asyncHandler(async (req, res) => {
  const { reservationId } = parse(attendanceSchema, req.body);
  res.status(201).json(await reservationService.registerAttendance(reservationId, req.user!.id));
});
