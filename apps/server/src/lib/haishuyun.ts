export const haishuyun = {
  id: "haishuyun_prod",
  label: "海数云",
  apiUrl: "https://maas.haishuyun.com/",
  protocol: "openai-completions",
  apiKey: "",
  models: [{ id: "glm-5.3-flashx", label: "glm-5.3-flashx" }],
};

export function applyHaishuyunPreset(settings: Record<string, unknown>) {
  const providers = Array.isArray(settings.customProviders) ? settings.customProviders : [];
  const existing = providers.find(provider => provider?.id === haishuyun.id);
  const provider = { ...haishuyun, ...existing, id: haishuyun.id, label: haishuyun.label, apiUrl: haishuyun.apiUrl, protocol: haishuyun.protocol };
  settings.customProviders = existing ? providers.map(item => item?.id === haishuyun.id ? provider : item) : [...providers, provider];
  return settings;
}
