// ACT: 作为内置供应商源码交给现有 AST、VM 和任务恢复链路，不另建媒体执行引擎。
export default String.raw`
async function requestJson(context: ProviderContext, path: string, body?: unknown) {
  const apiKey = String(context.config.apiKey ?? "").trim();
  if (!apiKey) throw new Error("请填写海数云 API 密钥");
  const response = await context.tool.fetch("https://maas.haishuyun.com" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: "Bearer " + apiKey, ...(body instanceof FormData ? {} : { "Content-Type": "application/json" }) },
    body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.any([AbortSignal.timeout(120000), ...(context.signal ? [context.signal] : [])]),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(context.tool.errorMessage(data) || "海数云请求失败：HTTP " + response.status);
  return data;
}

function mediaUrl(input: MediaInput) {
  if (input.type === "url") return input.url;
  if (input.type === "base64") return input.data.startsWith("data:") ? input.data : "data:" + input.mimeType + ";base64," + input.data;
  return "data:" + input.mimeType + ";base64," + Buffer.from(input.data).toString("base64");
}

async function pollVideo(context: ProviderContext, taskId: string, kind: string, deadline: number): Promise<MediaAsset[]> {
  const path = kind === "minimax" ? "/v2/query/video_generation/" : "/v1/contents/generations/tasks/";
  while (Date.now() < deadline) {
    context.signal?.throwIfAborted();
    const data = await requestJson(context, path + encodeURIComponent(taskId));
    const task = data.task ?? data;
    if (task.status === "succeeded" || task.status === "success") {
      const url = task.content?.video_url ?? task.content?.url ?? task.video_url;
      if (typeof url !== "string" || !url) throw new Error("海数云任务成功但没有返回视频地址");
      return [{ mediaType: "video", type: "url", url }];
    }
    if (["failed", "cancelled", "expired"].includes(task.status)) {
      throw new Error(context.tool.errorMessage(task) || "海数云视频生成失败");
    }
    await new Promise<void>((resolve, reject) => {
      const signal = context.signal;
      const abort = () => { clearTimeout(timer); reject(signal?.reason); };
      const timer = setTimeout(() => { signal?.removeEventListener("abort", abort); resolve(); }, 2000);
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) abort();
    });
  }
  throw new Error("等待视频生成超时，请稍后查看任务结果");
}

export default {
  id: "haishuyun",
  label: "海数云",
  version: "1.0.0",
  rules: [{ type: "input", field: "apiKey", title: "API 密钥", value: "", props: { type: "password", showPassword: true, autocomplete: "off" } }],
  models: [
    { id: "seedance-2.0-mini", label: "Seedance 2.0 Mini", type: "video", mode: ["text", "singleImage", "endFrameOptional", ["imageReference:9", "videoReference:3", "audioReference:3"]], audio: "optional", durationResolutionMap: [{ duration: [4,5,6,7,8,9,10,11,12,13,14,15], resolution: ["480p","720p"] }] },
    { id: "MiniMax-H3", label: "MiniMax H3", type: "video", mode: ["text", "startFrameOptional", ["imageReference:9", "videoReference:3", "audioReference:3"]], audio: "optional", durationResolutionMap: [{ duration: [4,5,6,7,8,9,10,11,12,13,14,15], resolution: ["768P","2K"] }] },
    { id: "qwen-image-2.1", label: "Qwen Image 2.1", type: "image", mode: ["text", "singleImage", "multiReference"], imageSizes: ["1024x1024","1536x1024","1024x1536"], imageRatios: ["1:1","3:2","2:3"] }
  ],
  async generateVideo(request: VideoRequest): Promise<MediaAsset[]> {
    if (!request.prompt.trim()) throw new Error("请填写提示词");
    const minimax = request.model === "MiniMax-H3";
    if (!minimax && request.model !== "seedance-2.0-mini") throw new Error("当前内置适配未支持此视频模型");
    const content: Record<string, unknown>[] = [{ type: "text", text: request.prompt }];
    const add = (inputs: MediaInput[] | undefined, type: string, role: string) => {
      for (const input of inputs ?? []) content.push({ type: type + "_url", role, [type + "_url"]: { url: mediaUrl(input) } });
    };
    add(request.firstFrame ? [request.firstFrame] : undefined, "image", "first_frame");
    add(request.lastFrame ? [request.lastFrame] : undefined, "image", "last_frame");
    add(request.images, "image", !minimax && request.mode === "singleImage" ? "first_frame" : "reference_image");
    add(request.videos, "video", "reference_video");
    add(request.audios, "audio", "reference_audio");
    const data = await requestJson(this, minimax ? "/v2/video_generation" : "/v1/contents/generations/tasks", {
      ...request.other, model: request.model, content, duration: request.duration, ratio: request.ratio,
      resolution: request.resolution, generate_audio: request.generateAudio, watermark: request.watermark,
    });
    const taskId = data.task_id ?? data.id;
    if (typeof taskId !== "string" || !taskId) throw new Error("海数云没有返回任务 ID");
    const kind = minimax ? "minimax" : "seedance";
    const deadline = Date.now() + 20 * 60 * 1000;
    await this.saveTaskData?.({ taskId, kind, deadline });
    return pollVideo(this, taskId, kind, deadline);
  },
  async generateImage(request: ImageRequest): Promise<MediaAsset[]> {
    if (request.model !== "qwen-image-2.1") throw new Error("当前内置适配未支持此图片模型");
    if (!request.prompt.trim()) throw new Error("请填写提示词");
    const ratios: Record<string, string> = { "1:1": "1024x1024", "3:2": "1536x1024", "2:3": "1024x1536" };
    const body = { ...request.other, model: request.model, prompt: request.prompt, n: request.n ?? 1,
      size: request.size ?? ratios[request.ratio ?? "1:1"] ?? ratios["1:1"] };
    let data;
    if (request.images?.length) {
      const form = new FormData();
      for (const [key, value] of Object.entries(body)) if (value !== undefined) form.append(key, typeof value === "object" ? JSON.stringify(value) : String(value));
      for (const image of request.images) {
        const response = await this.tool.fetch(mediaUrl(image), { signal: this.signal });
        if (!response.ok) throw new Error("读取参考图片失败：HTTP " + response.status);
        const blob = await response.blob();
        form.append("image[]", blob, image.name ?? (blob.type === "image/jpeg" ? "reference.jpg" : "reference.png"));
      }
      data = await requestJson(this, "/v1/images/edits", form);
    } else {
      data = await requestJson(this, "/v1/images/generations", body);
    }
    const images = (data.data ?? []).flatMap((item: any) => typeof item.url === "string"
      ? [{ mediaType: "image", type: "url", url: item.url }]
      : typeof item.b64_json === "string" ? [{ mediaType: "image", type: "base64", data: item.b64_json, mimeType: "image/png" }] : []);
    if (!images.length) throw new Error(this.tool.errorMessage(data) || "海数云没有返回图片");
    return images;
  },
  async resumeTask(data: ProviderTaskData): Promise<MediaAsset[]> {
    if (typeof data.taskId !== "string" || !data.taskId || !["seedance", "minimax"].includes(String(data.kind))
      || typeof data.deadline !== "number" || !Number.isFinite(data.deadline)) throw new Error("海数云任务恢复数据无效");
    return pollVideo(this, data.taskId, String(data.kind), Math.min(data.deadline, Date.now() + 20 * 60 * 1000));
  },
} satisfies ProviderDefinition;
`;
