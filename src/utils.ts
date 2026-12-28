import type { TokenLimitValue } from "./types.js";
import { DEFAULT_API_PATH } from "./constants.js";
import { PROVIDER_NAMES } from "./provider-names.js";

// ── Utility Functions ──────────────────────────────────────

/**
 * Format a model ID for display, replacing a known provider prefix with its
 * human-readable name (e.g. "cc/the model" → "the model ([CC])").
 */
export function formatModelName(modelId: string): string {
  const slash = modelId.indexOf("/");
  const prefix = modelId.slice(0, slash);
  return slash > 0 && Object.hasOwn(PROVIDER_NAMES, prefix)
    ? `${modelId.slice(slash + 1)} (${PROVIDER_NAMES[prefix]})`
    : modelId;
}

/** Apply a timeout through response consumption, with optional discovery-only cancellation. */
export async function withDiscoveryTimeout<T>(
  ms: number,
  parent: AbortSignal | undefined,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  parent?.throwIfAborted();
  const timeout = AbortSignal.timeout(ms);
  if (!parent) return run(timeout);
  const controller = new AbortController();
  const cancel = () => controller.abort(parent.reason);
  const expire = () => controller.abort(timeout.reason);
  parent.addEventListener("abort", cancel, { once: true });
  timeout.addEventListener("abort", expire, { once: true });
  try {
    return await run(controller.signal);
  } finally {
    parent.removeEventListener("abort", cancel);
    timeout.removeEventListener("abort", expire);
  }
}

/** Strip trailing slashes from a base URL. */
export function normalizeBaseURL(url: string): string {
  return url.replace(/\/+$/, "");
}

/** Append the default API path to a base URL when it is not already present. */
export function ensureAPIPath(baseURL: string): string {
  return baseURL.endsWith(DEFAULT_API_PATH) ? baseURL : `${baseURL}${DEFAULT_API_PATH}`;
}

/**
 * Coerce a token-limit value into a positive finite integer, or undefined when
 * the value is absent or not a valid positive integer (0, negative, NaN,
 * Infinity, float, or a non-numeric string are all rejected).
 */
export function toPositiveInt(value: TokenLimitValue | undefined): number | undefined {
  const num = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return Number.isSafeInteger(num) && (num as number) > 0 ? (num as number) : undefined;
}
