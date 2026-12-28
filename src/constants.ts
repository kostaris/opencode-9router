export const PLUGIN_NAME = "9router";
export const PROVIDER_DISPLAY_NAME = "9Router";
export const DEFAULT_BASE_URL = "http://localhost:20128";
export const DEFAULT_API_PATH = "/v1";

/** Timeout for model list discovery request (30 seconds). */
export const DISCOVERY_TIMEOUT = 30000;

/** Timeout per-model info request (5 seconds). */
export const MODEL_INFO_TIMEOUT = 5000;

/** Max concurrent per-model info requests. */
export const MAX_CONCURRENT_INFO = 15;

/** `owned_by` value 9Router assigns to virtual combo models. */
export const COMBO_OWNER = "combo";

/** Default context window forced onto unenriched combo models (256K). */
export const COMBO_CONTEXT_WINDOW = 262144;

/** Default max output tokens forced onto unenriched combo models (128K). */
export const COMBO_MAX_OUTPUT = 131072;

/** Thinking levels used when 9Router advertises none. */
export const DEFAULT_THINKING_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;
