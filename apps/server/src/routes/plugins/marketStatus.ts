import { Router } from "express";
import u from "@/utils";
import { getRuntimePlatform } from "@/lib/platform";
import { success } from "@/lib/responseFormat";
import { readMarket } from "@/utils/plugins/market";

export default Router().get("/", async (req, res) => {
  u.mcpControl.assertAppRequest(req);
  const catalog = await readMarket(req.app.locals.pluginMarketRoot);
  res.set("Cache-Control", "no-store").json(success({
    canSync: getRuntimePlatform().development && u.workspace.isLocalWorkspaceRequest(req),
    total: catalog?.list.length ?? 0,
    syncedAt: catalog?.syncedAt ?? null,
  }));
});
