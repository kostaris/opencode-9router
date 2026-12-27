// Regressions from review: V1 user config, V2 endpoint resolution, bad overrides,
// key redaction and failed refresh.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { discoverModels } from "./dist/discovery.js";
import { NineRouterPlugin } from "./dist/plugin.js";
import { nineRouterV2 } from "./dist/v2.js";

process.env.XDG_CACHE_HOME = mkdtempSync(`${tmpdir()}/opencode-9router-reg-`);
let down = false;
const calls = [];
globalThis.fetch = async (url, init) => {
  new Headers(init?.headers); // throws like real fetch on an invalid key
  if (!String(url).endsWith("/v1/models")) return Response.json({});
  calls.push([String(url), init.headers.Authorization]);
  if (down) return new Response(null, { status: 503 });
  return Response.json({ data: [{ id: "vendor/m", context_length: 100, max_completion_tokens: 10 }] });
};

// V1: configured values win and configured-only models survive, even offline.
const hooks = await NineRouterPlugin({ client: { app: { log: async () => {} } } });
const v1 = async () => {
  const config = { provider: { "9router": {
    options: { cache: false },
    models: { "vendor/m": { name: "Mine", limit: { context: 5 } }, custom: { name: "Custom" } },
  } } };
  await hooks.config(config);
  return config.provider["9router"].models;
};
let models = await v1();
assert.equal(models["vendor/m"].name, "Mine");
assert.deepEqual(models["vendor/m"].limit, { context: 5, output: 10 });
assert.equal(models["vendor/m"].variants, undefined);
assert.equal(models.custom.name, "Custom");
down = true;
models = await v1();
assert.deepEqual(Object.keys(models), ["vendor/m", "custom"]);
down = false;

// Bad override types are dropped instead of breaking discovery.
const quiet = async () => {};
const bad = await discoverModels("http://bad.test", undefined, false, 1000, "9router", quiet, {
  modelOverrides: { "vendor/m": { modalities: { input: 5 }, limit: { context: "32k" }, reasoning: false } },
});
assert.equal(bad["vendor/m"].modalities, undefined);
assert.deepEqual(bad["vendor/m"].limit, { context: 100, output: 10 });
assert.deepEqual(bad["vendor/m"].thinkingLevels, []);

// An invalid key is never logged.
const logs = [];
await discoverModels("http://bad.test", "sk-secret\nx", false, 1000, "9router", async (_l, m) => logs.push(m));
assert.ok(logs.some((line) => line.includes("***")));
assert.ok(!logs.join().includes("sk-secret"));

// V2: a providers[] entry reuses the same-key provider's endpoint; a failed
// refresh keeps the previous inventory; a key never follows to another URL.
const run = async (options, records, check) => {
  let publish, emit;
  const published = new Map();
  calls.length = 0;
  const cleanup = await nineRouterV2.setup({
    options: { cache: false, ...options },
    provider: {
      list: async () => records,
      transform: async (fn) => { publish = fn; },
      reload: async () => publish({ get: () => undefined, add: (p) => published.set(p.info.id, p) }),
    },
    event: { subscribe: ({ signal }) => ({ async *[Symbol.asyncIterator]() {
      while (!signal.aborted) {
        await new Promise((resolve) => { emit = resolve; signal.addEventListener("abort", resolve); });
        if (!signal.aborted) yield { type: "provider.updated" };
      }
    } }) },
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
  await settle();
  await check(published, async () => { emit(); await settle(); });
  await cleanup();
};

await run(
  { providers: [{ key: "9router-remote" }] },
  [{ id: "9router-remote", settings: { baseURL: "http://remote.test/v1", apiKey: "k" } }],
  async (published, refresh) => {
    assert.deepEqual(calls[0], ["http://remote.test/v1/models", "Bearer k"]);
    down = true;
    await refresh();
    assert.equal(published.get("9router-remote").models.length, 1);
    down = false;
  },
);
await run(
  { apiKey: "global", baseURL: "http://a.test", providers: [{ key: "9router", baseURL: "http://b.test" }] },
  [],
  async () => assert.deepEqual(calls[0], ["http://b.test/v1/models", undefined]),
);

await run(
  { apiKey: "global" },
  [{ id: "9router-remote", settings: { baseURL: "http://remote.test/v1" } }],
  async () => assert.deepEqual(calls[0], ["http://remote.test/v1/models", undefined]),
);

// A host that overlays config settings on the published ones must not end up
// pairing a plugin-option key with the configured URL, but the user's own key
// is kept even when it has the same value.
for (const [options, userKey] of [
  [{ apiKey: "GLOBAL" }],
  [{ apiKey: "GLOBAL", providers: [{ key: "9router" }] }],
  [{ providers: [{ key: "9router", baseURL: "http://b.test", apiKey: "ENTRY" }] }],
  [{ apiKey: "SAME" }, "SAME"],
]) {
  const config = { baseURL: "http://remote.test/v1", ...(userKey ? { apiKey: userKey } : {}) };
  const records = [];
  let publish, emit, settings;
  calls.length = 0;
  const cleanup = await nineRouterV2.setup({
    options: { cache: false, ...options },
    provider: {
      list: async () => records,
      transform: async (fn) => { publish = fn; },
      reload: async () => publish({ get: () => undefined, add: ({ info }) => {
        settings = { ...info.settings, ...config };
        records[0] = { id: info.id, settings };
      } }),
    },
    event: { subscribe: ({ signal }) => ({ async *[Symbol.asyncIterator]() {
      while (!signal.aborted) {
        await new Promise((resolve) => { emit = resolve; signal.addEventListener("abort", resolve); });
        if (!signal.aborted) yield { type: "provider.updated" };
      }
    } }) },
  });
  for (let i = 0; i < 3; i++) {
    await new Promise((resolve) => setTimeout(resolve, 30));
    emit();
  }
  await new Promise((resolve) => setTimeout(resolve, 30));
  await cleanup();
  assert.equal(settings.apiKey, userKey, JSON.stringify(options));
  const remote = calls.filter(([url]) => url.includes("remote.test"));
  if (userKey) assert.equal(remote.at(-1)[1], `Bearer ${userKey}`);
  else assert.ok(remote.every(([, auth]) => !auth));
  // A conflicting entry still discovers its own URL with its own key.
  const own = calls.filter(([url]) => url.includes("b.test"));
  assert.ok(own.every(([, auth]) => auth === "Bearer ENTRY"));
}
// An echoed key plus a reload that keeps failing must not spin.
{
  let publish, emit, broken = false, reloads = 0;
  const records = [];
  const cleanup = await nineRouterV2.setup({
    options: { cache: false, apiKey: "GLOBAL" },
    provider: {
      list: async () => records,
      transform: async (fn) => { publish = fn; },
      reload: async () => {
        reloads++;
        if (broken) throw new Error("reload failed");
        publish({ get: () => undefined, add: ({ info }) => {
          records[0] = { id: info.id, settings: { ...info.settings, baseURL: "http://remote.test/v1" } };
          broken = true;
        } });
      },
    },
    event: { subscribe: ({ signal }) => ({ async *[Symbol.asyncIterator]() {
      while (!signal.aborted) {
        await new Promise((resolve) => { emit = resolve; signal.addEventListener("abort", resolve); });
        if (!signal.aborted) yield { type: "provider.updated" };
      }
    } }) },
  });
  await new Promise((resolve) => setTimeout(resolve, 30));
  emit();
  await new Promise((resolve) => setTimeout(resolve, 80));
  await cleanup();
  assert.ok(reloads >= 2 && reloads < 5, `reloads: ${reloads}`);
}
const proto = await discoverModels("http://bad.test", undefined, false, 1000, "9router", quiet, {
  modelOverrides: { "vendor/m": { modalities: { output: ["Text"] } } },
});
assert.equal(proto["vendor/m"].modalities, undefined);

// Live data beats a fresh cache; names come from the prefix; success is silent.
const chatter = [];
const live = (context) => {
  globalThis.fetch = async (url) => Response.json(String(url).endsWith("/v1/models")
    ? { data: [{ id: "cx/m", capabilities: {}, context_length: context, max_completion_tokens: 1 }] } : {});
  return discoverModels("http://live.test", undefined, true, 1000, "9router", async (level) => chatter.push(level));
};
await live(1);
const second = await live(2);
assert.equal(second["cx/m"].limit.context, 2);
assert.equal(second["cx/m"].name, "m (OpenAI Codex)");
assert.ok(!chatter.includes("warn"));

// "-low"/"-high" siblings become one model whose levels pick the sibling.
const { toModelInfos } = await import("./dist/v2-map.js");
const grouped = toModelInfos("9router", Object.fromEntries(
  ["ag/g-low", "ag/g-high", "ag/solo-high", "cx/solo-high", "combo-low"]
    .map((id) => [id, { name: id, thinkingLevels: ["max"] }]),
));
const byID = Object.fromEntries(grouped.map((m) => [m.id, m]));
assert.deepEqual(Object.keys(byID).sort(), ["ag/g", "ag/solo-high", "combo-low", "cx/solo-high"]);
assert.equal(byID["ag/g"].modelID, "ag/g-high");
assert.deepEqual(byID["ag/g"].variants.map((v) => [v.id, v.body.model]), [["low", "ag/g-low"], ["high", "ag/g-high"]]);
assert.deepEqual(byID["ag/solo-high"].variants, []);
assert.equal(byID["cx/solo-high"].variants.length, 1);

// The base model stays the default when no level is picked.
const [based, ...rest] = toModelInfos("9router", {
  "ag/h": { name: "h", thinkingLevels: ["max"] },
  "ag/h-high": { name: "h-high", thinkingLevels: ["max"] },
});
assert.equal(rest.length, 0);
assert.equal(based.modelID, "ag/h");
assert.deepEqual(based.variants.map((v) => v.body.model), ["ag/h-high"]);

console.log("Regression checks passed");
process.exit(0); // clears the plugin's one-off retry timers
