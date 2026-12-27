import type { Model } from "@opencode/plugin";
import { defaultModelInfo } from "./host.js";
import { groupLevelModels } from "./level-models.js";
import type { ModelConfig } from "./types.js";

// ── V1 ModelConfig → V2 Model.Info Mapping ──────────────────

/** Fallback context window when a discovered model reports no limit. */
export const DEFAULT_CONTEXT_LIMIT = 200000;

/** Fallback max output tokens when a discovered model reports no limit. */
export const DEFAULT_OUTPUT_LIMIT = 32000;

/** Use the advertised inputs and retain the image flag for legacy configs. */
function mapInputModalities(config: ModelConfig): string[] {
  const modalities = new Set<string>(config.modalities?.input ?? ["text"]);
  if (config.attachment) {
    modalities.add("image");
  }
  return Array.from(modalities);
}

/**
 * Build the V2 capability output modality list from a V1 config.
 */
function mapOutputModalities(config: ModelConfig): string[] {
  return config.modalities?.output ?? ["text"];
}

/**
 * Prefer 9Router's declared levels. Older responses retain legacy variants.
 */
function mapVariants(config: ModelConfig): Model.Info["variants"] {
  if (config.thinkingLevels !== undefined) {
    return config.thinkingLevels.map((level) => ({
      id: level as Model.VariantID,
      // A level served by its own model switches the model instead.
      body: config.levelModels?.[level]
        ? { model: config.levelModels[level] }
        : { reasoning_effort: level },
    }));
  }
  if (!config.variants) {
    return [];
  }
  return Object.entries(config.variants).map(([id, settings]) => ({
    id: id as Model.VariantID,
    settings: settings as Model.Settings,
  }));
}

/**
 * Map a single discovered V1 `ModelConfig` fragment onto a V2 `Model.Info`,
 * based on `defaultModelInfo(providerID, modelID)` and overriding the fields
 * 9Router discovery enriches. V2 requires both `limit.context` and
 * `limit.output` as numbers, so fallbacks are applied when discovery omitted
 * them.
 */
export function toModelInfo(
  providerID: string,
  modelID: string,
  config: ModelConfig,
): Model.Info {
  const base = defaultModelInfo(providerID, modelID);

  const info: Model.Info = {
    ...base,
    name: config.name,
    modelID: (config.modelID ?? modelID) as Model.Info["modelID"],
    capabilities: {
      tools: config.tool_call ?? true,
      input: mapInputModalities(config),
      output: mapOutputModalities(config),
    },
    limit: {
      context: config.limit?.context ?? DEFAULT_CONTEXT_LIMIT,
      output: config.limit?.output ?? DEFAULT_OUTPUT_LIMIT,
    },
    variants: mapVariants(config),
    enabled: true,
    status: "active",
  };

  return info;
}

/**
 * Map a full discovery result (`Record<string, ModelConfig>`) onto a list of V2
 * `Model.Info` values, preserving key order.
 */
export function toModelInfos(
  providerID: string,
  models: Record<string, ModelConfig>,
): Model.Info[] {
  return Object.entries(groupLevelModels(models)).map(([id, config]) =>
    toModelInfo(providerID, id, config),
  );
}
