import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import { readMarketPlugin } from "@/utils/plugins/market";

export default Router().post("/", validateFields({ id: z.number().int().positive() }), async (req, res) => {
  if (!u.workspace.isLocalWorkspaceRequest(req)) throw Object.assign(new Error("请在桌面端或服务器本机安装插件"), { status: 403 });
  const { plugin, bytes } = await readMarketPlugin(req.app.locals.pluginMarketRoot, req.body.id);
  const result = await u.pluginInstall.installPluginBytes(plugin.type, plugin.fileName, bytes, false, plugin.version, undefined, plugin.identifier);
  res.json(success(result, "插件已安装"));
});
