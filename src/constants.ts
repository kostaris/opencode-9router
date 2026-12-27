export const PLUGIN_NAME = "9router";
export const PROVIDER_DISPLAY_NAME = "9Router";
export const DEFAULT_BASE_URL = "http://localhost:20128";
export const DEFAULT_API_PATH = "/v1";

/** URL for the models.dev capability catalog. */
export const MODELS_DEV_URL = "https://models.dev/api.json";

/** Cache TTL for the models.dev catalog (1 hour). */
export const MODELS_DEV_CACHE_TTL = 60 * 60 * 1000;

/** Default cache TTL for model discovery results (3 hours). */
export const DISCOVERY_CACHE_TTL = 3 * 60 * 60 * 1000;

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

/**
 * Discovery cache format version. Bumped whenever the stored model config
 * shape changes so stale entries are refetched instead of served as-is.
 */
export const DISCOVERY_CACHE_VERSION = 7;

/** Known provider prefixes in 9Router model IDs for human-readable naming. */
export const KNOWN_PROVIDER_PREFIXES: Record<string, string> = {
  "cc/": "Claude Code",
  "cx/": "Codex",
  "gh/": "GitHub Copilot",
  "kr/": "Kiro AI",
  "oc/": "OpenCode Free",
  "vertex/": "Vertex AI",
  "vertex-partner/": "Vertex Partner",
  "glm/": "GLM",
  "minimax/": "MiniMax",
  "kimi/": "Kimi",
  "cu/": "Cursor",
  "gc/": "Gemini CLI",
  "if/": "iFlow",
  "qw/": "Qwen",
  "openrouter/": "OpenRouter",
  "deepseek/": "DeepSeek",
  "groq/": "Groq",
};
