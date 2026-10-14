import * as dashboardService from "../services/dashboard.service";
import { asyncHandler, siteDateQuery } from "../utils/http";

export const get = asyncHandler(async (req, res) => {
  const { siteId, date } = siteDateQuery(req);
  res.json(await dashboardService.getDashboard(siteId, date));
});
