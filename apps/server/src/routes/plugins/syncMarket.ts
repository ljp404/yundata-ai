import { Router } from "express";
import u from "@/utils";
import { getRuntimePlatform } from "@/lib/platform";
import channelRequest from "@/lib/channelRequest";
import { syncMarket } from "@/utils/plugins/market";

export default Router().post("/", (req, res) => {
  if (!getRuntimePlatform().development || !u.workspace.isLocalWorkspaceRequest(req)) {
    throw Object.assign(new Error("仅允许在本机开发模式下同步插件"), { status: 403 });
  }
  return channelRequest(req, res, (channel, options) => syncMarket(req.app.locals.pluginMarketRoot, channel, options, () => {
    if (u.ai.getAccountToken() !== options.token) throw Object.assign(new Error("官方账号已变更，请重新登录"), { status: 401 });
  }), true);
});
