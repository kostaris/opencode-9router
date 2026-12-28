# opencode-9router-provider

OpenCode plugin provider for [9Router](https://github.com/decolua/9router) — FREE AI Router & Token Saver. 40+ providers, 100+ models.

Registers 9Router as a custom provider in OpenCode with auto-discovery of models.

> **Dual V1 + V2 support.** This package ships a single entrypoint that works on both **OpenCode V1** (via the V1 `server` hook, OpenCode `1.18.29`+) and **OpenCode V2** (via the V2 `{ id, setup }` plugin shape). The discovery core is shared; only the plugin entrypoint differs. No separate package is needed.

## Quick Start

### OpenCode V1

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": ["opencode-9router-provider@latest"]
}
```

1. Add the plugin to `opencode.json`
2. Restart OpenCode
3. `/models` → select a 9Router model

### OpenCode V2

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["opencode-9router-provider@latest"]
}
```

Or with plugin options (object form):

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "opencode-9router-provider@latest",
      "options": {
        "baseURL": "http://localhost:20128",
        "apiKey": "{env:ROUTER_API_KEY}",
        "discoveryTimeout": 30000
      }
    }
  ]
}
```

The plugin will auto-discover models from `http://localhost:20128` (default).

## Features

- **Auto-discover models** — Models from 9Router are automatically detected on startup
- **Always live** — Models are fetched on startup and, on V2, every minute
- **Offline fallback** — If the backend is unreachable, the last saved model list is used
- **Quiet** — Only warnings and errors are logged; on V2 a persisting problem is logged once
- **Level-named models (V2)** — Models such as `ag/x-low` and `ag/x-high` appear as one `ag/x` with a level picker; each level calls the matching model. With no level picked, the plain `ag/x` model is called if the router lists it, otherwise `medium`, else the highest. `excludeModels` and `modelOverrides` apply to the original IDs. A single `ag/` model with such a suffix gets no picker
- **Provider names** — Known ID prefixes show as names (e.g. `cx/` as OpenAI Codex)
- **Configurable timeout** — Adjustable discovery timeout (default 30s) for slow backends
- **Dynamic model list** — All models from 9Router are available, including custom combos
- **Route metadata** — Discovery uses modality flags, tool support, and token limits from `/v1/models`. Legacy lookups fill missing fields.
- **Thinking levels (V2 only)** — Uses the `thinking_levels` array from `/v1/models` (an empty array means none). Without it, models and combos get `low`/`medium`/`high`/`xhigh`/`max`, unless the router reports `reasoning: false` or the model has no text output
- **Combo multimodal defaults** — Combo models (`owned_by: "combo"`) that expose no capability info are forced to accept text/image/audio input with tool calling, reasoning, 256K context and 128K output
- **OpenAI-compatible** — Uses `@ai-sdk/openai-compatible` (V1) / `@opencode/ai/providers/openai-compatible` (V2)
- **Type-safe** — Uses the `config` hook (V1) / provider transforms (V2) for provider registration that conforms to the OpenCode config schema

## OpenCode V2

OpenCode V2 replaces the V1 `plugin` config key with `plugins` and the single-function plugin shape with `{ id, setup }`. This package handles both — the same published entrypoint is loaded by V1 and V2.

### Configure (V2)

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["opencode-9router-provider@latest"]
}
```

For a local checkout, keep the directory path in the V2 `plugins` list:

```jsonc
{
  "plugins": ["/absolute/path/to/opencode-9router"]
}
```

The local directory must expose a root `server` entrypoint; this repository provides `server.js` for that purpose. The V1 configuration key remains `plugin` and can continue to use the published package name as shown above.

Plugin options use the object form (`{ "package": ..., "options": { ... } }`) and are read from `ctx.options`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "opencode-9router-provider@latest",
      "options": {
        "baseURL": "http://localhost:20128",
        "apiKey": "{env:ROUTER_API_KEY}",
        "discoveryTimeout": 30000
      }
    }
  ]
}
```

### Providers (V2)

In V2, providers are declared under the `providers` key. Each 9router-family provider uses the OpenAI-compatible runtime package and carries the endpoint in `settings.baseURL`. The plugin discovers models for every provider whose ID starts with `9router` and fills in the model list.

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["opencode-9router-provider@latest"],
  "providers": {
    "9router": {
      "name": "9Router",
      "package": "@opencode/ai/providers/openai-compatible",
      "settings": {
        "baseURL": "http://localhost:20128/v1",
        "apiKey": "{env:ROUTER_API_KEY}"
      }
    },
    "9router-remote": {
      "name": "Remote 9Router",
      "package": "@opencode/ai/providers/openai-compatible",
      "settings": {
        "baseURL": "https://your-9router-endpoint.example.com/v1"
      }
    }
  }
}
```

If no 9router-family provider exists, the plugin registers a default `9router` provider pointing at `http://localhost:20128`. A background refresh re-discovers models and calls `ctx.provider.reload()` every minute when something changed; the discovery interval is cleaned up when the plugin unloads.

### Dual V1 + V2 entrypoint

The default export exposes both implementations:

```ts
import { NineRouterPlugin } from "./plugin.js"   // V1
import { nineRouterV2 } from "./v2.js"           // V2

export default { id: nineRouterV2.id, setup: nineRouterV2.setup, server: NineRouterPlugin }
export { NineRouterPlugin }
```

V2 reads `id`/`setup`; V1 (1.18.29+) reads `server`. The named `NineRouterPlugin` export is kept for older V1 consumers. For local development, the repository also includes a root `server.js` bridge because OpenCode resolves an absolute plugin directory through its `server` entrypoint. The published package exposes the same entry through the `./server` export.

## Installation

### From npm (recommended)

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": ["opencode-9router-provider@latest"]
}
```

No need to define a provider manually — the plugin registers it automatically.

### Multiple Providers

Add one or more 9Router-family providers with custom options:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": ["opencode-9router-provider@latest"],
  "provider": {
    "9router": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "Your Provider",
      "options": {
        "baseURL": "https://your-9router-endpoint.example.com/v1",
        "apiKey": "{env:ROUTER_API_KEY}",
        "discoveryTimeout": 60000
      }
    },
    "9router-local": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "Local Router",
      "options": {
        "baseURL": "http://127.0.0.1:20128/v1",
        "apiKey": "sk-...",
        "discoveryTimeout": 60000
      }
    }
  }
}
```

Each provider key must start with `9router`. The `npm` must be `@ai-sdk/openai-compatible`. The `name` is a display label shown in OpenCode.

> **Never commit real API keys.** Replace the `baseURL`/`apiKey` above with your own endpoint and a placeholder such as `{env:ROUTER_API_KEY}` (or a dummy value like `sk-...`). Real keys belong in environment variables, not in `opencode.json` or this README.

### With Environment Variable

```json
{
  "provider": {
    "9router": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "Remote 9Router",
      "options": {
        "baseURL": "https://example.com/v1",
        "apiKey": "{env:ROUTER_API_KEY}",
        "discoveryTimeout": 30000
      }
    }
  }
}
```

```bash
export ROUTER_API_KEY=your-api-key-here
opencode
```

## Provider Options

| Option                | Type      | Default     | Description                                            |
| --------------------- | --------- | ----------- | ------------------------------------------------------ |
| `baseURL`               | `string`    | `http://localhost:20128` | 9Router API endpoint                                   |
| `apiKey`                | `string`    | —           | API key (if required by backend)                       |
| `discoveryTimeout`      | `number`    | `30000` (30s)  | Timeout for `/v1/models` request in milliseconds     |
| `excludeModels`         | `string[]`  | `[]`        | Glob patterns (`*` wildcard, case-insensitive) of model IDs to hide |
| `modelOverrides`        | `object`    | `{}`        | Per-model config overrides keyed by exact model ID (e.g. custom token limits) |

### Example with timeout tuning

```json
{
  "provider": {
    "9router": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "Local Router",
      "options": {
        "baseURL": "http://localhost:20128",
        "discoveryTimeout": 60000
      }
    },
    "9router-remote": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "Remote API",
      "options": {
        "baseURL": "https://your-9router-endpoint.example.com/v1",
        "apiKey": "{env:ROUTER_API_KEY}"
      }
    }
  }
}
```

### Model curation: hide models and override limits

9Router can expose a very large catalog (every provider lane plus combos). Use
`excludeModels` to hide what you never want in the picker, and `modelOverrides`
to pin real limits on models the router reports generically (a local-only combo,
for example, should not advertise a frontier context window).

```json
{
  "provider": {
    "9router": {
      "npm": "@ai-sdk/openai-compatible",
      "options": {
        "baseURL": "http://localhost:20128/v1",
        "excludeModels": ["NSFW", "paid/*"],
        "modelOverrides": {
          "LocalOnly": { "limit": { "context": 32768, "output": 8192 } }
        }
      }
    }
  }
}
```

- **Matching:** `excludeModels` entries are globs — `*` matches any run of
  characters, matching is case-insensitive and anchored to the whole model ID.
  `NSFW` hides exactly `NSFW`, not `nsfw-chat`; `nvidia/*` hides the whole lane.
- **Thinking levels (V2 only):** set `thinkingLevels` in an override to replace the
  discovered levels; `[]` removes them. In V2, put it in the plugin options:

  ```json
  {
    "plugins": [
      {
        "package": "opencode-9router-provider@latest",
        "options": {
          "modelOverrides": {
            "my-combo": { "thinkingLevels": ["low", "high"] }
          }
        }
      }
    ]
  }
  ```

- **Overrides** are keyed by exact model ID and merged over the discovered
  config; `limit` merges per field, so setting `output` alone keeps the
  discovered `context`.
- Both V1 (`provider` + `options`) and V2 (`providers` + plugin `options`) are
  supported. In V2 the options may live on the plugin (applies to every
  `9router*` provider) or on an individual `providers[]` entry, where an entry's
  `excludeModels` replaces the global list and `modelOverrides` merge per ID.
  A `providers[]` entry is matched to a provider by its `key`; an omitted
  `baseURL`/`apiKey` comes from that provider's `settings`, then the plugin
  options. A key follows its provider ID: a `providers[]` key without `baseURL`
  applies to that provider's configured URL, and a key in `settings` applies to
  the entry's `baseURL`. Otherwise a plugin-option key is not paired with a
  different URL; if `providers[]` and config name different URLs for one
  provider, no key is published.
  - **If you configure everything under `plugins`, the following does not apply
    to you.** It only matters when the key is in the plugin options and a
    *different* URL for the same provider is set under OpenCode's `providers`.
    Then, just after startup, a request can carry that key to the `providers`
    URL before the plugin observes the conflict and withdraws the key. To
    avoid this, put that URL and its key together in the
    provider's `settings`.
  V2 ignores curation options placed in `providers.<id>.settings`.
- **Precedence:** models you define in `opencode.json` win over discovery and are
  kept even if excluded or not discovered. In overrides, only `name`, `limit`,
  `modalities`, `attachment`, `reasoning`, `temperature`, `tool_call`, `search`
  and `thinkingLevels` are read; invalid values are ignored.

## Usage

### Select a model

```
/models
  → Find the 9Router provider
  → Pick any model (e.g., kr/claude-sonnet-4.5, cc/claude-opus-4-7)
```

## Model Prefixes

| Prefix | Provider | Tier |
|--------|----------|------|
| `cc/` | Claude Code | Subscription |
| `cx/` | Codex | Subscription |
| `gh/` | GitHub Copilot | Subscription |
| `cu/` | Cursor IDE | Subscription |
| `kr/` | Kiro AI | **FREE** |
| `oc/` | OpenCode Free | **FREE** |
| `vertex/` | Vertex AI | $300 credits |
| `glm/` | GLM | $0.6/1M |
| `minimax/` | MiniMax | $0.2/1M |
| `kimi/` | Kimi | $9/mo flat |
| `openrouter/` | OpenRouter | API key |
| `deepseek/` | DeepSeek | API key |
| `groq/` | Groq | API key |

## How It Works

The plugin reads only 9Router's `/v1/models` and, for legacy routes, `/v1/models/info`. Curation applies before publication. No model data is stored locally; `cache` and `cacheTTL` are ignored, and existing cache files are left untouched.

### Reload and discovery failures

On V2, background refreshes retain published models while preparing a replacement. A router whose refresh fails keeps its published models; the others still update. A first load waits for discovery, then registers the successful targets; one failed router does not block the others. Routers configured under `providers` are only visible after plugin setup, so on a cold start submitted prompts are held until those have been discovered or have failed. Synthetic messages, shell messages and compaction are not held.

On `/reload`, the new instance registers the previously published inventory immediately and rediscovers in the background. A failed discovery keeps that inventory. It is held in the server's memory only, per project and plugin options, and is lost when the server restarts. A provider removed from config can stay listed until then.

After a restart there is nothing to reuse. To keep a critical model usable if discovery fails then, configure that model explicitly in OpenCode. Use the same endpoint and credentials for the provider and plugin discovery, and replace the example model ID and limits with the router's values. This is ordinary OpenCode configuration, not a local discovery cache.

```jsonc
{
  "plugins": [{
    "package": "opencode-9router-provider@latest",
    "options": {
      "baseURL": "{env:ROUTER_BASE_URL}",
      "apiKey": "{env:ROUTER_API_KEY}"
    }
  }],
  "providers": {
    "9router": {
      "name": "9Router",
      "package": "@opencode/ai/providers/openai-compatible",
      "settings": {
        "baseURL": "{env:ROUTER_BASE_URL}",
        "apiKey": "{env:ROUTER_API_KEY}"
      },
      "models": {
        "vendor/model": { "name": "Critical model", "limit": { "context": 200000, "output": 16000 } }
      }
    }
  }
}
```

This works when the model endpoint itself is healthy. It does not keep every discovered model available or eliminate reload wait time.

## Changelog

### v0.4.0 — Reload without interruption
- `/reload` serves the previous model list (memory only) while rediscovering; in-flight requests finish
- Cold start: prompts wait for discovery, including routers configured under `providers`
- A failed refresh keeps the published models; a mismatched key is withdrawn first
- Only 9Router metadata is used: the disk cache, models.dev catalog and `cache` option are gone

### v0.3.0 — Live and quiet
- Always fetch live; the cache is only the offline fallback. `cacheTTL` is ignored
- V2 refreshes every minute (was 5)
- Log only warnings and errors
- Provider display names from 9Router's registry
- V2 folds `-low`/`-medium`/`-high`/`-xhigh` model families into one model with levels; the old suffixed IDs are no longer listed

### v0.2.0 — Model curation
- `excludeModels` and `modelOverrides` (upstream PR #17, donwrightdesigns)
- Override thinking levels per model with `modelOverrides.<id>.thinkingLevels` (V2 only)

### v0.1.0 — First release of this fork of [vheins/opencode-9router](https://github.com/vheins/opencode-9router) 0.9.1
- Keep the capabilities, modalities and token limits reported by `/v1/models` (upstream PR #16, itsAnchorpoint)
- Use router-advertised thinking levels, with defaults when absent (upstream PR #15, itsAnchorpoint)
- Stop overwriting user-configured models (from upstream PR #14, Perseverance42)

Entries below are from the upstream project.

### v0.9.1 — V2 model registration for configured providers
- Fix V2 plugin setup ordering: external plugins run before OpenCode's internal config-provider plugin, so config-defined `9router*` providers are not visible during setup
- Register a model transform (`ctx.model.transform`) that injects the discovered inventory into providers once they become available
- Refresh targets after setup with bounded retries and `provider.updated` events, then `ctx.model.reload()`
- Add a root `server.js` entrypoint and `./server` package export so an absolute local plugin path resolves
- Add `test-v2.mjs` covering the package entrypoint and the late config-provider lifecycle

### v0.9.0 — OpenCode V2 support (dual V1 + V2)
- Add a V2 plugin (`src/v2.ts`) built with `Plugin.define({ id: "9router", setup })`, registering providers/models through `ctx.provider.transform(...)` and refreshing via `ctx.provider.reload()`
- Add `src/v2-map.ts` mapping the discovered `ModelConfig` onto V2 `Model.Info` (capabilities, required `limit.context`/`limit.output`, variants)
- Add `src/index.ts` dual entrypoint: default export merges the V2 definition with `server: NineRouterPlugin` (V1 1.18.29+); named `NineRouterPlugin` export retained for older V1
- Package entry (`exports`, `main`, `types`) now points at `dist/index.js` / `dist/index.d.ts`
- `@opencode/plugin@^2.0.12` added as a runtime dependency; `@opencode-ai/plugin` / `@opencode-ai/sdk` kept for V1 types
- V1 behavior unchanged; discovery/capability/cache algorithms untouched

### v0.8.1 — Strict combo enrichment
- Combos count as enriched only on an **exact** models.dev segment match (no more loose substring hits like `vision` → `gpt-4-turbo-vision`)
- Ignore bare `/models/info` capability stubs (`{tools: true}`) for combos, so backends that return stubs still get forced multimodal defaults

### v0.8.0 — Combo multimodal defaults
- Detect combo models via `owned_by: "combo"` (fallback: no provider prefix)
- Force multimodal defaults on combos with no resolved capability info: text/image/audio input, tool calling, reasoning, 256K context, 128K output
- Add `low`/`medium`/`high`/`xhigh`/`max`/`minimal`/`thinking` variants, plus `search: false`, `context_length`, and `max_completion_tokens`
- Version discovery cache so older entries are refetched

### v0.7.1 — Discovery logging
- Add INFO-level logging for cache hit/miss, fetch status, timeout, and stale fallback

### v0.7.0 — Caching & timeout
- **Model discovery cache** — 3-hour TTL with stale fallback when backend is unreachable
- **Configurable timeout** — 30s default, adjustable via `discoveryTimeout` option
- **Provider options** — `cache`, `cacheTTL`, `discoveryTimeout`
- New constant: `DISCOVERY_CACHE_TTL`, `DISCOVERY_TIMEOUT`

### v0.6.0 — Multi-provider & fallback
- Support multiple 9Router-family providers (`9router`, `9router-local`, etc.)
- Fallback models catalog via `models.dev` API
- Per-model capability resolution (vision, tools, reasoning)

### v0.5.x — Initial releases
- Basic auto-discovery from `localhost:20128`
- Fallback models when API unreachable
- Single provider support

## Development

```bash
git clone https://github.com/kostaris/opencode-9router
cd opencode-9router
npm install
npm run build
```

### Test

```bash
npm test
opencode models 9router --print-logs
```

### Validate after publish

After publishing to npm, verify the plugin works end-to-end:

```bash
opencode models 9router-local --print-logs --log-level DEBUG
```

This runs model discovery against the published package with full debug logging to confirm discovery, timeout, and capability resolution are working correctly.

### Publish

```bash
npm login
npm version patch  # or minor, major
npm publish --access public
git push --follow-tags
```

## Files

```
opencode-9router/
  src/
    index.ts          # Dual V1 + V2 package entry
    plugin.ts         # V1 plugin entry (provider registration + config hook)
    v2.ts             # V2 plugin entry (setup + provider transform)
    curation.ts       # excludeModels / modelOverrides
    host.ts           # Inlined host defaults (no runtime dependencies)
    v2-map.ts         # V1 ModelConfig → V2 Model.Info mapping
    discovery.ts      # Model discovery pipeline
    capabilities.ts   # 9Router capability resolution
    types.ts          # Shared types
    utils.ts          # Shared helpers
    constants.ts      # Models, defaults, prefixes
  dist/               # Compiled output (generated)
  package.json        # npm package config
  tsconfig.json       # TypeScript config
  README.md           # This file
  LICENSE             # MIT
```

## Links

- [OpenCode Plugin Docs](https://opencode.ai/docs/plugins/)
- [OpenCode Custom Provider](https://opencode.ai/docs/providers/#custom-provider)
- [9Router GitHub](https://github.com/decolua/9router)
- [9Router Website](https://9router.com)
