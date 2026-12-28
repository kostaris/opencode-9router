import { setTimeout as delay } from "node:timers/promises";
import type { ModelConfig, ModelModality, RouterModelInfo } from "./types.js";
import {
  COMBO_CONTEXT_WINDOW,
  COMBO_MAX_OUTPUT,
  COMBO_OWNER,
  DEFAULT_THINKING_LEVELS,
  MAX_CONCURRENT_INFO,
  MODEL_INFO_TIMEOUT,
} from "./constants.js";
import { toPositiveInt, withDiscoveryTimeout } from "./utils.js";

// ── Capability Resolution ──────────────────────────────────

/**
 * Detect whether a model is a 9Router virtual combo. The authoritative signal
 * is `owned_by === "combo"`; when `owned_by` is absent (legacy responses) fall
 * back to the prefix heuristic where combo IDs carry no provider prefix.
 */
export function isComboModel(modelId: string, ownedBy?: string): boolean {
  if (ownedBy !== undefined) {
    return ownedBy === COMBO_OWNER;
  }
  return !modelId.includes("/");
}

/**
 * Capability fragment forced onto combo models that resolved no information
 * from the per-model API. Assumes multimodal input
 * (text/image/audio), tool calling, and reasoning, and exposes thinking-level
 * variants explicitly so they survive OpenCode's id-based exclusions.
 */
export function forceComboConfig(): Partial<ModelConfig> {
  return {
    attachment: true,
    tool_call: true,
    reasoning: true,
    modalities: { input: ["text", "image", "audio"], output: ["text"] },
    limit: { context: COMBO_CONTEXT_WINDOW, output: COMBO_MAX_OUTPUT },
    variants: Object.fromEntries(
      DEFAULT_THINKING_LEVELS.map((effort) => [effort, { reasoningEffort: effort }]),
    ),
    search: false,
    context_length: COMBO_CONTEXT_WINDOW,
    max_completion_tokens: COMBO_MAX_OUTPUT,
  };
}

/**
 * Query the per-model `/models/info` endpoint of a 9Router-compatible API.
 * Retries once with exponential backoff on transient failures.
 */
async function fetchModelInfo(
  apiURL: string,
  modelId: string,
  apiKey?: string,
  signal?: AbortSignal,
): Promise<RouterModelInfo | null> {
  for (let attempt = 0; attempt <= 1; attempt++) {
    try {
      const headers: Record<string, string> = {};
      if (apiKey) headers["Authorization"] = `Bearer ${apiKey}`;
      return await withDiscoveryTimeout(MODEL_INFO_TIMEOUT, signal, async (requestSignal) => {
        const response = await fetch(`${apiURL}/models/info?id=${encodeURIComponent(modelId)}`, {
          signal: requestSignal,
          headers,
        });
        if (!response.ok) {
          void response.body?.cancel().catch(() => undefined);
          return null;
        }
        const info = (await response.json()) as RouterModelInfo | null;
        return info?.id === modelId ? info : null;
      });
    } catch {
      if (attempt === 1 || signal?.aborted) return null;
      await delay(500, undefined, { signal });
    }
  }
  return null;
}

const INPUT_FLAGS = [["vision", "image"], ["audioInput", "audio"], ["videoInput", "video"], ["pdf", "pdf"]] as const;
const OUTPUT_FLAGS = [["imageOutput", "image"], ["audioOutput", "audio"]] as const;

function readModalities(values: unknown): ModelModality[] | undefined {
  if (!Array.isArray(values)) return undefined;
  if (!values.length) return [];
  const modalities = new Set<ModelModality>();
  for (const value of values) {
    if (typeof value !== "string") continue;
    const type = value === "application/pdf" ? "pdf" : value.split("/", 1)[0];
    if (type === "text" || type === "audio" || type === "image" || type === "video" || type === "pdf") {
      modalities.add(type);
    }
  }
  return modalities.size ? [...modalities] : undefined;
}

/** Apply only valid fields, retaining independent settings from fallback discovery. */
export function mapRouterCapabilities(
  info: RouterModelInfo,
  fallback?: Partial<ModelConfig>,
): Partial<ModelConfig> {
  const config = { ...fallback };
  const caps = info.capabilities;
  const isBulk = fallback !== undefined;
  const declaredInput = readModalities(info.input_modalities)
    ?? readModalities(info.architecture?.input_modalities)
    ?? readModalities(info.modalities?.input);
  const declaredOutput = readModalities(info.output_modalities)
    ?? readModalities(info.architecture?.output_modalities)
    ?? readModalities(info.modalities?.output);
  const input = new Set<ModelModality>(declaredInput ?? fallback?.modalities?.input ?? ["text"]);
  const outputModalities = new Set<ModelModality>(declaredOutput ?? fallback?.modalities?.output ?? ["text"]);
  if (!declaredInput && fallback?.attachment) input.add("image");
  for (const [field, modality] of INPUT_FLAGS) {
    if (caps?.[field] === true) input.add(modality);
    else if (caps?.[field] === false) input.delete(modality);
  }
  for (const [field, modality] of OUTPUT_FLAGS) {
    if (caps?.[field] === true) outputModalities.add(modality);
    else if (caps?.[field] === false) outputModalities.delete(modality);
  }
  if (declaredInput || typeof caps?.vision === "boolean") config.attachment = input.has("image");
  if (declaredInput || declaredOutput || fallback?.modalities || input.size > 1 || outputModalities.size > 1) {
    config.modalities = { input: [...input], output: [...outputModalities] };
  }
  // Keep the legacy heuristic defaults. Only the exact bulk route can use a
  // negative flag to override the discovered tool and reasoning settings.
  if (caps?.tools === true || (isBulk && caps?.tools === false)) config.tool_call = caps.tools;
  if (caps?.reasoning === true || (isBulk && caps?.reasoning === false)) config.reasoning = caps.reasoning;
  if (typeof caps?.search === "boolean") config.search = caps.search;

  // The bulk top-level limits describe the route, including the lowest limit
  // among combo fallbacks. Nested limits retain precedence for legacy lookups.
  const bulkContext = toPositiveInt(info.context_length);
  const bulkOutput = toPositiveInt(info.max_completion_tokens);
  const context = (isBulk ? bulkContext : undefined) ?? toPositiveInt(caps?.contextWindow) ?? bulkContext ?? fallback?.limit?.context;
  const output = (isBulk ? bulkOutput : undefined) ?? toPositiveInt(caps?.maxOutput) ?? bulkOutput ?? fallback?.limit?.output;
  if (context !== undefined && output !== undefined) {
    config.limit = { context, output };
  } else if (isBulk && context !== undefined) {
    config.limit = { context };
  } else if (isBulk && output !== undefined) {
    config.limit = { output };
  }

  return config;
}

/**
 * Whether a `/models/info` response carries a meaningful capability signal.
 * A bare `tools: true` (the default stub returned by some 9Router backends) is
 * NOT a signal; vision, reasoning, audio input, or a positive token limit are.
 */
export function isRealRouterSignal(info: RouterModelInfo): boolean {
  const capabilities = info.capabilities;
  if (capabilities?.vision || capabilities?.reasoning || capabilities?.audioInput) {
    return true;
  }
  return toPositiveInt(capabilities?.contextWindow ?? info.context_length) !== undefined;
}

const CAPABILITY_BUDGET_MS = 10000;

/** Fill gaps with bounded 9Router per-model lookups. Combo stubs do not suppress defaults. */
export async function resolveCapabilitiesBatch(
  modelIds: string[],
  apiURL: string,
  apiKey?: string,
  comboIds?: ReadonlySet<string>,
  described?: ReadonlySet<string>,
  signal?: AbortSignal,
): Promise<Record<string, Partial<ModelConfig>>> {
  const capabilities: Record<string, Partial<ModelConfig>> = Object.create(null);
  const pendingIds = modelIds.filter((id) => !described?.has(id));
  const startTime = Date.now();
  for (let i = 0; i < pendingIds.length; i += MAX_CONCURRENT_INFO) {
    if (Date.now() - startTime > CAPABILITY_BUDGET_MS) {
      // Budget exhausted — give up on remaining models, fallback will serve them
      break;
    }
    const batch = pendingIds.slice(i, i + MAX_CONCURRENT_INFO);
    const results = await Promise.allSettled(
      batch.map((id) => fetchModelInfo(apiURL, id, apiKey, signal)),
    );
    signal?.throwIfAborted();
    for (let j = 0; j < batch.length; j++) {
      const result = results[j];
      if (result.status === "fulfilled" && result.value) {
        const id = batch[j];
        if (comboIds?.has(id) && !isRealRouterSignal(result.value)) {
          continue;
        }
        capabilities[id] = mapRouterCapabilities(result.value);
      }
    }
  }

  return capabilities;
}
