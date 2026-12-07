import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import channelRequest from "@/lib/channelRequest";
import { listMarket } from "@/utils/plugins/market";

const fields = {
  page: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  limit: z.number().int().min(1).max(50),
  type: z.enum(["node", "tool", "skill", "agent", "ext", "all", "my", "collection"]),
  searchKeyword: z.string().trim().max(1000).optional(),
};
const schema = z.strictObject(fields);

export default Router().post("/", validateFields(fields), (req, res) => {
  const params = schema.parse(req.body);
  if (params.type !== "my" && params.type !== "collection") {
    return channelRequest(req, res, () => listMarket(req.app.locals.pluginMarketRoot, params));
  }
  return channelRequest(req, res, (source, options) => source.getPlugins(params, options), true);
});
