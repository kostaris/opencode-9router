import { NineRouterPlugin } from "./plugin.js";
import { nineRouterV2 } from "./v2.js";

// ── Dual V1 + V2 Package Entry ──────────────────────────────

/**
 * Combined plugin export. OpenCode V2 reads `id`/`setup`; OpenCode V1
 * (1.18.29+) reads `server`. Both implementations share the same discovery core.
 */
export default {
  id: nineRouterV2.id,
  setup: nineRouterV2.setup,
  server: NineRouterPlugin,
};

// Named export retained for V1 consumers that import it directly.
export { NineRouterPlugin };
