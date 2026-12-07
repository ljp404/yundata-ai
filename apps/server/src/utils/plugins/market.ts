import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { lstat, mkdir, readFile, writeAtomic } from "@toonflow/file";
import { z } from "zod";
import type { AuthenticatedOptions, Channel, Plugin, PluginsParams } from "@/utils/channel/types";
import { downloadPluginFile } from "./install";

const pluginSchema = z.object({
  id: z.number().int().positive(),
  identifier: z.string().trim().min(1).max(200),
  type: z.enum(["node", "tool", "skill", "agent", "ext"]),
  name: z.string(),
  state: z.literal(1),
  version: z.string().optional(),
  supplier: z.string().optional(),
  desc: z.string().optional(),
  fileName: z.string().min(1).max(128).refine(value => !/[\\/]/.test(value)),
  file: z.string().regex(/^file[a-f0-9]{64}\.bin$/),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  tags: z.array(z.object({ text: z.string(), color: z.string() })).optional(),
  coverUrl: z.string().regex(/^\/pluginMarket\/file[a-f0-9]{64}\.bin$/).optional(),
  demoVideoUrl: z.string().regex(/^\/pluginMarket\/file[a-f0-9]{64}\.bin$/).optional(),
});
const catalogSchema = z.object({
  version: z.literal(1),
  syncedAt: z.string().datetime(),
  list: z.array(pluginSchema).max(10000),
});
export type MarketCatalog = z.infer<typeof catalogSchema>;
let syncing = false;

export async function readMarket(root: string): Promise<MarketCatalog | null> {
  try {
    return catalogSchema.parse(JSON.parse(await readFile(resolve(root, "catalog.json"), "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export async function listMarket(root: string, params: PluginsParams) {
  const catalog = await readMarket(root);
  const keyword = params.searchKeyword?.trim().toLocaleLowerCase() ?? "";
  const list = (catalog?.list ?? []).filter(item =>
    (params.type === "all" || item.type === params.type)
    && (!keyword || [item.name, item.identifier, item.desc, item.supplier, ...(item.tags ?? []).map(tag => tag.text)]
      .some(value => value?.toLocaleLowerCase().includes(keyword))));
  return {
    total: list.length,
    list: list.slice((params.page - 1) * params.limit, params.page * params.limit).map(({ file, sha256, ...item }) => ({
      ...item, link: `/api/plugins/installMarket`, isCollected: false,
    })),
  };
}

export async function readMarketPlugin(root: string, id: number) {
  const plugin = (await readMarket(root))?.list.find(item => item.id === id);
  if (!plugin) throw Object.assign(new Error("本地市场中不存在此插件，请重新同步"), { status: 404 });
  const info = await lstat(resolve(root, plugin.file));
  if (!info.isFile() || !info.size || info.size > 20 * 1024 * 1024) {
    throw Object.assign(new Error("插件包无效，请重新同步"), { status: 409 });
  }
  const bytes = await readFile(resolve(root, plugin.file));
  if (createHash("sha256").update(bytes).digest("hex") !== plugin.sha256) {
    throw Object.assign(new Error("插件包校验失败，请重新同步"), { status: 409 });
  }
  return { plugin, bytes };
}

export async function syncMarket(root: string, channel: Channel, options: AuthenticatedOptions, assertAccount: () => void) {
  if (syncing) throw Object.assign(new Error("插件正在同步，请等待完成"), { status: 409 });
  syncing = true;
  try {
    const plugins: Plugin[] = [];
    const identities = new Set<number>();
    let expectedTotal: number | undefined;
    for (let page = 1; page <= 200; page++) {
      assertAccount();
      const result = await channel.getPlugins({ page, limit: 50, type: "all" }, options);
      if (expectedTotal !== undefined && expectedTotal !== result.total) throw new Error("官方市场目录发生变化，请重新同步");
      expectedTotal = result.total;
      if (expectedTotal > 10000) throw new Error("插件目录超过 10000 项，请缩小同步范围");
      for (const plugin of result.list) {
        if (identities.has(plugin.id)) throw new Error("官方市场分页重复，请重新同步");
        identities.add(plugin.id);
        if (plugin.state === 1) plugins.push(plugin);
      }
      if (identities.size === expectedTotal) break;
      if (!result.list.length || identities.size > expectedTotal || page === 200) throw new Error("官方市场分页不完整，请重新同步");
    }
    await mkdir(root, { recursive: true });
    let totalBytes = 0;
    async function saveResource(url: string, label: string, limit = 20 * 1024 * 1024) {
      assertAccount();
      const bytes = await downloadPluginFile(url, limit, label, options.signal);
      totalBytes += bytes.byteLength;
      if (totalBytes > 2 * 1024 * 1024 * 1024) throw new Error("本次同步资源超过 2 GB");
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const file = `file${sha256}.bin`;
      await writeAtomic(resolve(root, file), bytes);
      return { file, sha256 };
    }
    const list: MarketCatalog["list"] = [];
    for (const plugin of plugins) {
      options.signal?.throwIfAborted();
      if (!plugin.link || !plugin.fileName) throw new Error(`插件 ${plugin.name} 缺少下载地址或文件名`);
      try {
        const resource = await saveResource(plugin.link, plugin.name);
        const cover = plugin.coverUrl ? await saveResource(plugin.coverUrl, `${plugin.name}封面`) : null;
        const demo = plugin.demoVideoUrl ? await saveResource(plugin.demoVideoUrl, `${plugin.name}演示视频`, 100 * 1024 * 1024) : null;
        // 只持久化目录字段和本地资源，不把账号、签名下载地址或个人收藏打入安装包。
        list.push(pluginSchema.parse({
          id: plugin.id, identifier: plugin.identifier, type: plugin.type, name: plugin.name, state: 1,
          version: plugin.version, supplier: plugin.supplier, desc: plugin.desc, tags: plugin.tags,
          fileName: plugin.fileName, ...resource,
          coverUrl: cover ? `/pluginMarket/${cover.file}` : undefined,
          demoVideoUrl: demo ? `/pluginMarket/${demo.file}` : undefined,
        }));
      } catch (error) {
        options.signal?.throwIfAborted();
        const status = error instanceof Error && "status" in error ? error.status : 502;
        throw Object.assign(new Error(`同步插件“${plugin.name}”失败：${error instanceof Error ? error.message : "资源不可用"}`), { status });
      }
    }
    assertAccount();
    options.signal?.throwIfAborted();
    const catalog = catalogSchema.parse({ version: 1, syncedAt: new Date().toISOString(), list });
    // 所有资源成功后才切换目录，失败或断开时保留上一份完整快照。
    await writeAtomic(resolve(root, "catalog.json"), `${JSON.stringify(catalog, null, 2)}\n`);
    return { total: list.length, syncedAt: catalog.syncedAt };
  } finally {
    syncing = false;
  }
}
