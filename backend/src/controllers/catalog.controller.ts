import * as profileService from "../services/profile.service";
import * as rateService from "../services/rate.service";
import * as siteService from "../services/site.service";
import { asyncHandler, list } from "../utils/http";

// Datos que el Comedor consume de Backoffice y expone a su portal.

export const listSites = asyncHandler(async (_req, res) => {
  const sites = await siteService.listActiveSites();
  res.json(list(sites.map(siteService.serializeSite)));
});

// ?siteId= devuelve la tarifa que se cobra en esa sede (la propia o la global).
export const currentRate = asyncHandler(async (req, res) => {
  const siteId = typeof req.query.siteId === "string" && req.query.siteId ? req.query.siteId : null;
  res.json(await rateService.currentRateResponse(siteId));
});

export const myProfile = asyncHandler(async (req, res) => {
  res.json(await profileService.getProfile(req.user!));
});
