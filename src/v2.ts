import type { Plugin, PluginOptions, Provider } from "@opencode/plugin";
import { emptyProviderInfo } from "./host.js";
import {
  DEFAULT_BASE_URL,
  DISCOVERY_TIMEOUT,
  PLUGIN_NAME,
  PROVIDER_DISPLAY_NAME,
} from "./constants.js";
import { discoverModels, type DiscoveryLogger } from "./discovery.js";
import type { CurationOptions } from "./curation.js";
import { mergeCuration, normalizeCuration } from "./curation.js";
import { ensureAPIPath, normalizeBaseURL } from "./utils.js";
import { toModelInfos } from "./v2-map.js";

// ── OpenCode V2 Plugin ──────────────────────────────────────

/** Runtime package used for OpenAI-compatible providers in OpenCode V2. */
export const OPENAI_COMPATIBLE_PACKAGE = "@opencode/ai/providers/openai-compatible";

/** How often captured discovery data is refreshed and replayed. */
export const REFRESH_INTERVAL = 60 * 1000;

/** Bounded retries for config providers registered after external plugin setup. */
export const CONFIG_PROVIDER_RETRY_DELAYS = [0, 100, 500, 1500, 5000] as const;

/** Minimal view of a listed provider record (unbranded ids from the client). */
interface ExistingProvider {
  id: string;
  name: string;
  settings?: Record<string, unknown>;
}

/** A single 9router-family provider target resolved from options or config. */
interface ProviderTarget {
  key: string;
  name: string;
  baseURL: string;
  apiKey?: string;
  /** False keeps the key out of the published provider settings. */
  publishKey?: boolean;
  discoveryTimeout: number;
  curation: CurationOptions;
}

/** Captured, pre-loaded discovery data replayed by the synchronous transform. */
interface CapturedProvider {
  key: string;
  info: Provider.Info;
  models: ReturnType<typeof toModelInfos>;
}

// ── Coercion helpers ────────────────────────────────────────

/** Coerce an unknown value to a non-empty string when possible. */
function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/** Coerce an unknown value to a finite number when possible. */
function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** Check whether a value is a non-null object with string keys. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Extract a provider target from a V2 ProviderRecord or a legacy record. */
function toExistingProvider(value: unknown): ExistingProvider | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  const provider = isRecord(value.provider) ? value.provider : value;
  const id = asString(provider.id);
  if (!id) {
    return undefined;
  }

  return {
    id,
    name: asString(provider.name) ?? id,
    settings: isRecord(provider.settings) ? provider.settings : undefined,
  };
}

/** Normalize provider list results across supported OpenCode API shapes. */
function normalizeProviderList(value: unknown): ExistingProvider[] {
  const entries: readonly unknown[] = Array.isArray(value)
    ? value
    : isRecord(value) && Array.isArray(value.data)
      ? value.data
      : [];

  return entries
    .map(toExistingProvider)
    .filter((provider): provider is ExistingProvider => provider !== undefined);
}

// ── Target resolution ───────────────────────────────────────

/**
 * Pick the endpoint from the first layer that defines it. A key is only taken
 * from a layer that names no other URL, so it is never sent elsewhere.
 */
function resolveEndpoint(
  ...layers: Array<Record<string, unknown> | undefined>
): { baseURL: string; apiKey?: string } {
  const canonical = (url: string) => ensureAPIPath(normalizeBaseURL(url));
  const baseURL =
    layers.map((layer) => asString(layer?.baseURL)).find(Boolean) ?? DEFAULT_BASE_URL;
  const keyLayer = layers.find((layer) => {
    const url = asString(layer?.baseURL);
    return asString(layer?.apiKey) && (!url || canonical(url) === canonical(baseURL));
  });
  return { baseURL, apiKey: asString(keyLayer?.apiKey) };
}

/** Whether two layers name different endpoints. An absent URL never conflicts. */
function differentURL(a: unknown, b: unknown): boolean {
  const [x, y] = [a, b].map((url) => {
    const text = asString(url);
    return text && ensureAPIPath(normalizeBaseURL(text));
  });
  return !!x && !!y && x !== y;
}

/**
 * The host merges published settings with the user's, so a listed provider can
 * carry the key we published next to the user's URL: an echo, not their key.
 */
function isEchoedKey(
  settings: Record<string, unknown> | undefined,
  published: Record<string, unknown> | undefined,
): boolean {
  return (
    !!asString(published?.apiKey) &&
    settings?.apiKey === published?.apiKey &&
    differentURL(published?.baseURL, settings?.baseURL)
  );
}

/**
 * Resolve the set of 9router-family providers to manage. Explicit plugin
 * options win, existing provider records (whose id starts with `9router`) are
 * merged in, and a default `9router` provider is registered when nothing else
 * is configured — mirroring the V1 config-hook fallback.
 */
function resolveTargets(
  existing: readonly ExistingProvider[],
  options: PluginOptions,
): ProviderTarget[] {
  const targets = new Map<string, ProviderTarget>();

  const optTimeout = asNumber(options.discoveryTimeout) ?? DISCOVERY_TIMEOUT;
  const optCuration = normalizeCuration(options);
  // A global key without a URL belongs to the default URL only.
  const optEndpoint = {
    baseURL: asString(options.baseURL) ?? DEFAULT_BASE_URL,
    apiKey: options.apiKey,
  };

  // 1. Explicit `providers` array from plugin options.
  const optProviders = Array.isArray(options.providers) ? options.providers : [];
  for (const raw of optProviders) {
    if (!raw || typeof raw !== "object") continue;
    const entry = raw as Record<string, unknown>;
    const key = asString(entry.key) ?? asString(entry.id) ?? PLUGIN_NAME;
    const settings = existing.find((info) => info.id === key)?.settings;
    const endpoint = resolveEndpoint(entry, settings, optEndpoint);
    targets.set(key, {
      // The user's config names another URL for this provider and the host may
      // use it for requests, so the key is for discovery only.
      publishKey: !differentURL(entry.baseURL, settings?.baseURL),
      key,
      name:
        asString(entry.name) ??
        (key === PLUGIN_NAME ? PROVIDER_DISPLAY_NAME : key),
      ...endpoint,
      discoveryTimeout: asNumber(entry.discoveryTimeout) ?? optTimeout,
      curation: mergeCuration(optCuration, normalizeCuration(entry)),
    });
  }

  // 2. Existing provider records for 9router-family providers.
  for (const info of existing) {
    const id = info?.id;
    if (typeof id !== "string" || !id.startsWith(PLUGIN_NAME)) continue;
    if (targets.has(id)) continue;
    targets.set(id, {
      key: id,
      name:
        asString(info.name) ?? (id === PLUGIN_NAME ? PROVIDER_DISPLAY_NAME : id),
      ...resolveEndpoint(info.settings, optEndpoint),
      discoveryTimeout: optTimeout,
      curation: optCuration,
    });
  }

  // 3. Fallback: register the default provider from plugin options.
  if (targets.size === 0) {
    targets.set(PLUGIN_NAME, {
      key: PLUGIN_NAME,
      name: PROVIDER_DISPLAY_NAME,
      ...resolveEndpoint(optEndpoint),
      discoveryTimeout: optTimeout,
      curation: optCuration,
    });
  }

  return Array.from(targets.values());
}

/**
 * Last published inventory per project and plugin options, so a reloaded
 * instance can serve it while rediscovering. RAM only; lost on restart.
 * ponytail: a provider removed from config stays listed until restart; needs
 * host-side provenance to tell it from our own registration.
 */
function snapshots(): Map<string, CapturedProvider[]> {
  const store = globalThis as { [key: symbol]: unknown };
  return (store[Symbol.for("opencode-9router.snapshots")] ??= new Map()) as Map<string, CapturedProvider[]>;
}

/**
 * Keep only keys the plugin options supplied. A key from OpenCode config is
 * re-applied by the host, and must not follow a URL the user has since changed.
 */
function restorable(providers: CapturedProvider[], options: PluginOptions): CapturedProvider[] {
  const entries = Array.isArray(options.providers) ? options.providers : [];
  const own = new Set([options, ...entries].map((entry) => asString((entry as Record<string, unknown>)?.apiKey)));
  return providers.map((provider) => {
    const { apiKey, ...settings } = provider.info.settings ?? {};
    return apiKey && !own.has(asString(apiKey))
      ? { ...provider, info: { ...provider.info, settings } }
      : provider;
  });
}

/** Identity of what a discovery reads: provider, endpoint and credential. */
function targetID(target: ProviderTarget): string {
  return JSON.stringify([target.key, ensureAPIPath(normalizeBaseURL(target.baseURL)), target.apiKey]);
}

/** Build the V2 provider info record for a target. */
function buildProviderInfo(
  key: string,
  name: string,
  apiURL: string,
  apiKey?: string,
): Provider.Info {
  return {
    ...emptyProviderInfo(key),
    name,
    activation: "enabled",
    package: OPENAI_COMPATIBLE_PACKAGE,
    settings: {
      baseURL: apiURL,
      ...(apiKey ? { apiKey } : {}),
    },
  };
}

/**
 * OpenCode V2 plugin for 9Router. Discovers models for every 9router-family
 * provider, publishes them as provider source definitions, and refreshes
 * captured inventories as config providers and model lists change.
 */
export const nineRouterV2: Plugin.Plugin = {
  id: PLUGIN_NAME,
  async setup(ctx) {
    // Problems only, and a problem that persists across refreshes is said once.
    let reported = new Set<string>();
    let current = new Set<string>();
    const log: DiscoveryLogger = async (level, message) => {
      if (level !== "warn" && level !== "error") return;
      current.add(message);
      if (reported.has(message)) return;
      reported.add(message);
      console[level](`[9router-provider] ${message}`);
    };

    const source: { providers: CapturedProvider[] } = { providers: [] };
    const snapshotKey = JSON.stringify([ctx.location?.directory, ctx.options]);
    const remember = (providers: CapturedProvider[]) => {
      if (providers.length) snapshots().set(snapshotKey, providers);
    };
    const lifetime = new AbortController();
    const { signal } = lifetime;
    let refreshRunning = false;
    let refreshPending = false;
    let publication: Promise<void> | undefined;
    /** Targets whose inventory has been published by this instance. */
    const covered = new Set<string>();
    /** Held prompts and the targets each still needs discovery to attempt. */
    let waiters: Array<{ needs: string[]; release: () => void }> = [];
    /** Release the prompts a finished pass satisfies; no argument releases all. */
    const releaseWaiters = (attempted?: readonly string[]): void => {
      waiters = waiters.filter((waiter) => {
        if (attempted && !waiter.needs.every((id) => attempted.includes(id))) return true;
        waiter.release();
        return false;
      });
    };
    const cover = (targets: readonly ProviderTarget[], results: ReadonlyArray<unknown>): void => {
      targets.forEach((target, i) => {
        if (results[i]) covered.add(targetID(target));
      });
    };
    // Host registry may still contain these old key/URL pairs after a rejected publication.
    let lastPublished = source.providers;
    /** Discover and map models for the given resolved targets. */
    const discoverTargets = (resolvedTargets: readonly ProviderTarget[]) =>
      Promise.all(
        resolvedTargets.map(async (target): Promise<CapturedProvider | null> => {
          const normalizedURL = normalizeBaseURL(target.baseURL);
          const apiURL = ensureAPIPath(normalizedURL);
          const models = await discoverModels(
            normalizedURL,
            target.apiKey,
            target.discoveryTimeout,
            log,
            target.curation,
            signal,
          );
          if (!models) return null;
          const info = buildProviderInfo(
            target.key,
            target.name,
            apiURL,
            target.publishKey === false ? undefined : target.apiKey,
          );
          return { key: target.key, info, models: toModelInfos(target.key, models) };
        }),
      );

    /** Resolve target settings without using known key/endpoint merges from the host. */
    const listTargets = async () => {
      let existing: ExistingProvider[] = [];
      try {
        const listed: unknown = await ctx.provider.list();
        existing = normalizeProviderList(listed);
      } catch {
        log(
          "warn",
          "Unable to list existing providers; retaining published definitions",
        );
        return null;
      }

      // A key still listed after removing our contribution belongs to the user.
      const echoed = new Set<string>();
      existing = existing.map((record) => {
        const published = lastPublished.find((provider) => provider.key === record.id);
        if (!isEchoedKey(record.settings, published?.info.settings)) return record;
        echoed.add(record.id);
        return { ...record, settings: { ...record.settings, apiKey: undefined } };
      });

      return { targets: resolveTargets(existing, ctx.options), echoed };
    };

    /** Withdraw our contribution of credentials known to be paired with another endpoint. */
    const stripEchoes = (providers: CapturedProvider[], echoed: ReadonlySet<string>) =>
      providers.map((provider) => {
        if (!echoed.has(provider.key)) return provider;
        const { apiKey: _key, ...settings } = provider.info.settings ?? {};
        return { ...provider, info: { ...provider.info, settings } };
      });

    const publish = async (candidate: CapturedProvider[], rollback = source.providers): Promise<void> => {
      source.providers = candidate;
      try {
        publication = ctx.provider.reload();
        await publication;
        lastPublished = candidate;
        remember(candidate);
      } catch {
        source.providers = rollback;
        throw new Error("Provider registry rejected the refresh");
      } finally {
        publication = undefined;
      }
    };

    /** Returns the targets attempted, `[]` when another pass must follow, or nothing on failure. */
    const refresh = async (): Promise<string[] | undefined> => {
      const settings = await listTargets();
      if (!settings || signal.aborted) return;

      const { targets, echoed } = settings;
      if (echoed.size) {
        // Withdraw known mismatched keys before waiting on any network discovery.
        const safe = stripEchoes(source.providers, echoed);
        await publish(safe, safe);
        refreshPending = true; // Re-list to find any user-owned credential.
        return [];
      }

      const results = await discoverTargets(targets);
      if (signal.aborted) return;
      let candidate = results.filter((provider) => provider !== null);
      if (candidate.length !== results.length) {
        // One router down: published ones stay as they are, but a healthy
        // router new to these settings must not wait for it.
        const added = candidate.filter((provider) => !source.providers.some((current) =>
          current.key === provider.key &&
          current.info.settings?.baseURL === provider.info.settings?.baseURL));
        candidate = [
          ...source.providers.filter((current) => !added.some((provider) => provider.key === current.key)),
          ...added,
        ];
      }
      const signature = JSON.stringify(candidate);
      if (source.providers !== lastPublished || JSON.stringify(lastPublished) !== signature) await publish(candidate);
      cover(targets, results);
      return targets.map(targetID);
    };

    /** Coalesce refresh requests so only one discovery runs at a time. */
    const scheduleRefresh = (): void => {
      if (signal.aborted) {
        return;
      }
      refreshPending = true;
      if (refreshRunning) {
        return;
      }

      refreshRunning = true;
      void (async () => {
        try {
          while (refreshPending && !signal.aborted) {
            refreshPending = false;
            current = new Set();
            releaseWaiters(await refresh());
            reported = current;
          }
        } catch {
          releaseWaiters(); // Never leave a prompt held by a failed refresh.
          if (!signal.aborted) await log("error", "Provider refresh failed; retaining published definitions");
        }
      })().finally(() => {
        refreshRunning = false;
        if (refreshPending && !signal.aborted) scheduleRefresh();
      });
    };

    // A reload registers the previous inventory at once and rediscovers in the
    // background (the zero-delay retry below). Only a cold setup waits.
    const stale = snapshots().get(snapshotKey);
    if (stale) {
      source.providers = restorable(stale, ctx.options);
    } else {
      const initial = await listTargets();
      if (initial) {
        const results = await discoverTargets(initial.targets);
        source.providers = results.filter((provider) => provider !== null);
        cover(initial.targets, results);
      }
    }
    await ctx.provider.transform((editor) => {
      for (const provider of source.providers) {
        if (editor.get(provider.key)) {
          // Existing provider (e.g. user-defined `providers.9router`): update
          // its info so it gains the required OpenAI-compatible package and
          // baseURL, then replace its discovered model inventory.
          editor.update(provider.key, (info) => {
            info.package = OPENAI_COMPATIBLE_PACKAGE;
            info.activation = "enabled";
            info.settings = {
              ...(info.settings ?? {}),
              ...provider.info.settings,
            };
          });
          editor.models.set(provider.key, provider.models);
        } else {
          editor.add({ info: provider.info, models: provider.models });
        }
      }
    });

    lastPublished = source.providers;
    remember(source.providers);
    // Cold start: OpenCode loads `providers` config after this setup, so hold
    // prompts until discovery has attempted whatever setup could not see.
    // ponytail: the hook cannot be scoped to a model, so any first prompt waits.
    if (!stale) {
      let gate: Promise<void> | undefined;
      await ctx.session?.hook("prompt", () =>
        (gate ??= (async () => {
          const needs = (await listTargets())?.targets.map(targetID).filter((id) => !covered.has(id));
          if (!needs?.length || signal.aborted) return;
          await new Promise<void>((release) => {
            waiters.push({ needs, release });
            scheduleRefresh();
          });
        })()),
      );
    }
    void (async () => {
      try {
        for await (const event of ctx.event.subscribe({ signal })) {
          if (event.type === "provider.updated") {
            scheduleRefresh();
          }
        }
      } catch (error) {
        if (!signal.aborted) {
          const message = error instanceof Error ? error.message : String(error);
          await log("warn", `[9router-provider] Event subscription failed: ${message}`);
        }
      }
    })();

    const retryTimers = CONFIG_PROVIDER_RETRY_DELAYS.map((delay) =>
      setTimeout(scheduleRefresh, delay),
    );
    const timer = setInterval(scheduleRefresh, REFRESH_INTERVAL);

    return async () => {
      lifetime.abort();
      releaseWaiters();
      for (const retryTimer of retryTimers) {
        clearTimeout(retryTimer);
      }
      clearInterval(timer);
      await publication?.catch(() => undefined);
    };
  },
};
