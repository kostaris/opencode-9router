import type { ModelConfig, RouterModelInfo } from "./types.js";
import { forceComboConfig, isComboModel, mapRouterCapabilities, resolveCapabilitiesBatch } from "./capabilities.js";
import { DEFAULT_THINKING_LEVELS } from "./constants.js";
import type { CurationOptions } from "./curation.js";
import { applyCuration, normalizeCuration, toThinkingLevels } from "./curation.js";
import { ensureAPIPath, formatModelName, withDiscoveryTimeout } from "./utils.js";

// ── Model Discovery ─────────────────────────────────────────

/** Log function type shared by the discovery pipeline. */
export type DiscoveryLogger = (
  level: "info" | "warn" | "error" | "debug",
  message: string,
) => Promise<void>;
/** Discover and curate live model metadata from 9Router alone. */
export async function discoverModels(
  baseURL: string,
  apiKey: string | undefined,
  discoveryTimeout: number,
  log: DiscoveryLogger,
  curation?: unknown,
  signal?: AbortSignal,
): Promise<Record<string, ModelConfig> | null> {
  const curate = (models: Record<string, ModelConfig>): Record<string, ModelConfig> => {
    const options: CurationOptions = normalizeCuration(curation);
    const curated = applyCuration(models, options);
    const dropped = Object.keys(models).length - Object.keys(curated).length;
    if (dropped > 0) {
      log("info", `[discovery] Excluded ${dropped} model(s) per excludeModels for ${baseURL}`);
    }
    for (const id of Object.keys(options.modelOverrides ?? {})) {
      if (curated[id]) log("info", `[discovery] Applied modelOverrides for ${id}`);
    }
    return curated;
  };

  const apiURL = ensureAPIPath(baseURL);
  try {
    const headers: Record<string, string> = {};
    if (apiKey) {
      headers["Authorization"] = `Bearer ${apiKey}`;
    }
    log("info", `[discovery] Fetching ${apiURL}/models with ${discoveryTimeout}ms timeout`);
    const data = await withDiscoveryTimeout(discoveryTimeout, signal, async (requestSignal) => {
      const response = await fetch(`${apiURL}/models`, { signal: requestSignal, headers });
      if (!response.ok) {
        void response.body?.cancel().catch(() => undefined);
        throw new Error(`Fetch not OK: ${response.status} ${response.statusText}`);
      }
      return (await response.json()) as { data?: RouterModelInfo[] } | null;
    });
    if (!Array.isArray(data?.data) || !data.data.length ||
      data.data.some((model) => !model || typeof model.id !== "string" || !model.id.trim()) ||
      new Set(data.data.map((model) => model.id)).size !== data.data.length) {
      throw new Error(`Empty or invalid response data from ${apiURL}/models`);
    }

    const models = Object.create(null) as Record<string, ModelConfig>;
    const modelIds: string[] = [];
    const comboIds = new Set<string>();
    for (const model of data.data) {
      const config: ModelConfig = { name: formatModelName(model.id) };
      if (Array.isArray(model.thinking_levels)) {
        config.thinkingLevels = toThinkingLevels(model.thinking_levels);
      }
      models[model.id] = config;
      modelIds.push(model.id);
      if (isComboModel(model.id, model.owned_by)) {
        comboIds.add(model.id);
      }
    }

    // Enrich with capabilities
    // Rows that already carry capabilities need no per-model request.
    const described = new Set(data.data.filter((m) => m.capabilities).map((m) => m.id));
    const capabilities = await resolveCapabilitiesBatch(modelIds, apiURL, apiKey, comboIds, described, signal);
    signal?.throwIfAborted();
    for (const model of data.data) {
      // Keep existing combo defaults (including their variants) as fallback.
      // The exact route's declarations still override conflicting fields.
      const fallback = capabilities[model.id] ?? (comboIds.has(model.id) ? forceComboConfig() : {});
      const config = models[model.id];
      Object.assign(config, mapRouterCapabilities(model, fallback));
      config.tool_call ??= true;
      if (model.capabilities?.reasoning === false) delete config.variants;
      // Router-advertised levels win (an empty list means none). Otherwise
      // default, unless the router says no reasoning or the model emits no text.
      config.thinkingLevels ??=
        model.capabilities?.reasoning === false || config.modalities?.output.includes("text") === false
          ? []
          : [...DEFAULT_THINKING_LEVELS];
    }

    return curate(models);
  } catch (err) {
    if (signal?.aborted) return null;
    let msg = err instanceof Error ? err.message : String(err);
    // Header validation errors quote the value, which would log the key.
    if (apiKey?.trim()) msg = msg.replaceAll(apiKey.trim(), "***");
    await log("warn", `[discovery] Fetch threw for ${apiURL}/models: ${msg}`);
    return null;
  }
}
