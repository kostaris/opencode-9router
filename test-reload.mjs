import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { beforeEach, test } from "node:test";
import { nineRouterV2 } from "./dist/v2.js";

beforeEach(() => globalThis[Symbol.for("opencode-9router.snapshots")]?.clear());

test("cold start holds prompts only for routers that appear after setup", { timeout: 5000 }, async (t) => {
  const release = deferred();
  t.after(() => release.resolve());
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.startsWith("https://late.test")) await release.promise;
    if (url.startsWith("https://down.test")) return new Response(null, { status: 503 });
    return inventory("vendor/model");
  });
  const hooked = (host) => {
    let prompt;
    host.ctx.session = { hook: async (_name, fn) => { prompt = fn; } };
    return () => prompt();
  };

  const covered = registry();
  const coveredPrompt = hooked(covered);
  const first = await nineRouterV2.setup(covered.ctx);
  let done = false;
  const immediate = coveredPrompt().then(() => { done = true; });
  await setImmediate();
  assert.equal(done, true, "nothing to wait for");
  await immediate;
  await first();

  globalThis[Symbol.for("opencode-9router.snapshots")].clear();
  const host = registry();
  host.ctx.options = {};
  const prompt = hooked(host);
  const cleanup = await nineRouterV2.setup(host.ctx);
  t.after(cleanup);
  host.ctx.provider.list = async () => [
    { id: "9router-late", settings: { baseURL: "https://late.test" } },
    { id: "9router-down", settings: { baseURL: "https://down.test" } },
  ];
  let released = false;
  const held = prompt().then(() => { released = true; });
  await setImmediate();
  assert.equal(released, false, "held until the late router is discovered");
  release.resolve();
  await held;
  assert.ok(host.view().has("9router-late"), "a down router does not block a healthy new one");
  assert.ok(!host.view().has("9router-down"));
});

test("held prompts release when settings change, and a reload still waits for unseen routers", { timeout: 5000 }, async (t) => {
  t.mock.method(globalThis, "fetch", async () => inventory("vendor/model"));
  const hooked = (host) => {
    let prompt;
    host.ctx.session = { hook: async (_name, fn) => { prompt = fn; } };
    return () => prompt();
  };
  const late = (url) => [{ id: "9router-late", settings: { baseURL: url } }];

  const host = registry();
  host.ctx.options = {};
  const prompt = hooked(host);
  const cleanup = await nineRouterV2.setup(host.ctx);
  let lists = 0;
  // The URL the prompt saw is gone by the time discovery runs.
  host.ctx.provider.list = async () => late(lists++ ? "https://edited.test" : "https://first.test");
  await prompt();
  await cleanup();

  // Snapshot from setup only: a router it never saw still holds the prompt.
  globalThis[Symbol.for("opencode-9router.snapshots")].clear();
  const before = registry();
  before.ctx.options = {};
  await (await nineRouterV2.setup(before.ctx))();
  const after = registry();
  after.ctx.options = {};
  after.ctx.provider.list = async () => late("https://late.test");
  const next = hooked(after);
  const done = await nineRouterV2.setup(after.ctx);
  t.after(done);
  await next();
  assert.ok(after.view().has("9router-late"));
});

test("a reload serves the previous inventory without waiting, and keeps it when discovery fails", { timeout: 5000 }, async (t) => {
  let down = false;
  t.mock.method(globalThis, "fetch", async () => (down ? new Response(null, { status: 503 }) : inventory("vendor/model")));
  const first = registry();
  await (await nineRouterV2.setup(first.ctx))();
  down = true;
  const second = registry();
  const cleanup = await nineRouterV2.setup(second.ctx);
  t.after(cleanup);
  assert.deepEqual(second.ids(), [["vendor/model"], ["vendor/model"]]);
  await setImmediate();
  assert.deepEqual(second.ids(), [["vendor/model"], ["vendor/model"]]);
});

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

const routers = ["https://main.test", "https://other.test"];
const inventory = (id) => Response.json({ data: [{ id, capabilities: {} }] });

// Model the SDK registry contract. This is not a test of OpenCode's full reload.
function registry() {
  let transform;
  let event = deferred();
  let view;
  let rejection = false;
  let reloading = deferred();
  const rebuild = () => {
    const next = new Map();
    transform({ get: () => undefined, add: (p) => next.set(p.info.id, p) });
    if (rejection) throw Error("publish failed");
    view = next;
  };
  return {
    view: () => view,
    ids: () => [...view.values()].map(({ models }) => models.map(({ id }) => id)),
    rebuild,
    emit: () => { const pending = event; event = deferred(); pending.resolve(); },
    reject: (value) => { rejection = value; },
    nextReload: () => { reloading = deferred(); return reloading.promise; },
    ctx: {
      options: { providers: routers.map((baseURL, i) => ({ key: `9router-${i}`, baseURL })) },
      provider: {
        list: async () => [],
        transform: async (fn) => { transform = fn; rebuild(); },
        reload: async () => { reloading.resolve(); rebuild(); },
      },
      event: { subscribe: ({ signal }) => ({ async *[Symbol.asyncIterator]() {
        const stop = deferred();
        const abort = () => stop.resolve();
        signal.addEventListener("abort", abort, { once: true });
        try {
          while (!signal.aborted) {
            await Promise.race([event.promise, stop.promise]);
            if (!signal.aborted) yield { type: "provider.updated" };
          }
        } finally {
          signal.removeEventListener("abort", abort);
        }
      } }) },
    },
  };
}

test("initial registration waits for all targets and background refresh publishes only complete results", { timeout: 5000 }, async (t) => {
  const host = registry();
  const startup = deferred();
  const entered = deferred();
  let result = (url) => {
    if (url === `${routers[0]}/v1/models`) { entered.resolve(); return startup.promise; }
    return inventory("vendor/other");
  };
  t.mock.method(globalThis, "fetch", async (url, options) => result(url, options));
  const settingUp = nineRouterV2.setup(host.ctx);
  t.after(() => startup.resolve(inventory("vendor/original")));
  await entered.promise;
  assert.equal(host.view(), undefined);
  startup.resolve(inventory("vendor/original"));
  const cleanup = await settingUp;
  t.after(cleanup);
  assert.deepEqual(host.ids(), [["vendor/original"], ["vendor/other"]]);

  result = (url) => url === `${routers[0]}/v1/models`
    ? inventory("vendor/updated")
    : new Response(null, { status: 503 });
  let reloading = host.nextReload();
  host.emit();
  await reloading;
  await setImmediate();
  assert.deepEqual(host.ids(), [["vendor/updated"], ["vendor/other"]], "only the failed router stays");
  const previous = host.view();

  result = () => inventory("vendor/next");
  host.reject(true);
  reloading = host.nextReload();
  host.emit();
  await reloading;
  await setImmediate();
  assert.equal(host.view(), previous);

  host.reject(false);
  host.rebuild();
  assert.deepEqual(host.view(), previous, "a later registry replay must not expose the rejected candidate");
  reloading = host.nextReload();
  host.emit();
  await reloading;
  assert.deepEqual(host.ids(), [["vendor/next"], ["vendor/next"]]);
  assert.deepEqual([...previous.values()].map(({ models }) => models[0].id), ["vendor/updated", "vendor/other"]);

  const started = deferred();
  const aborted = deferred();
  result = (_url, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener("abort", () => { aborted.resolve(); reject(signal.reason); }, { once: true });
    started.resolve();
  });
  host.emit();
  await started.promise;
  await cleanup();
  await aborted.promise;
});

test("cold setup still registers the healthy router when another is unavailable", async (t) => {
  const host = registry();
  t.mock.method(globalThis, "fetch", async (url) => url === `${routers[0]}/v1/models`
    ? Response.json({ data: [{ id: "vendor/healthy", capabilities: { vision: true }, context_length: 128000 }] })
    : new Response(null, { status: 503 }));
  const cleanup = await nineRouterV2.setup(host.ctx);
  t.after(cleanup);
  assert.deepEqual([...host.view().keys()], ["9router-0"]);
  const [model] = host.view().get("9router-0").models;
  assert.equal(model.id, "vendor/healthy");
  assert.equal(model.limit.context, 128000);
  assert.deepEqual(model.capabilities.input, ["text", "image"]);
});

test("withdraws a mismatched credential before blocking on rediscovery", { timeout: 5000 }, async (t) => {
  const host = registry();
  const [baseURL] = routers;
  const otherURL = "https://changed.test";
  host.ctx.options = { baseURL, apiKey: "fixture", providers: [{ key: "9router" }] };
  const release = deferred();
  const started = deferred();
  t.after(() => release.resolve());
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    if (url.startsWith(otherURL)) {
      started.resolve(opts.headers.Authorization);
      await release.promise;
    }
    return inventory("vendor/model");
  });
  const cleanup = await nineRouterV2.setup(host.ctx);
  t.after(cleanup);
  const record = () => host.view().get("9router").info;
  assert.equal(record().settings.apiKey, "fixture");
  host.ctx.provider.list = async () => [{ id: "9router", settings: { ...record().settings, baseURL: otherURL } }];
  host.emit();
  assert.equal(await started.promise, undefined);
  assert.equal(record().settings.apiKey, undefined);
  assert.deepEqual(host.ids(), [["vendor/model"]]);
  release.resolve();
});

test("a rejected key withdrawal can recover the same valid inventory and settings", { timeout: 5000 }, async (t) => {
  const host = registry();
  const [baseURL] = routers;
  host.ctx.options = { baseURL, apiKey: "fixture" };
  t.mock.method(globalThis, "fetch", async () => inventory("vendor/model"));
  const cleanup = await nineRouterV2.setup(host.ctx);
  t.after(cleanup);
  host.ctx.provider.list = async () => [{ id: "9router", settings: { baseURL: "https://changed.test", apiKey: "fixture" } }];
  host.reject(true);
  let reloading = host.nextReload();
  host.emit();
  await reloading;
  await setImmediate();

  host.reject(false);
  host.rebuild();
  const key = () => host.view().get("9router").info.settings.apiKey;
  assert.equal(key(), undefined);
  host.ctx.provider.list = async () => [];
  reloading = host.nextReload();
  host.emit();
  await reloading;
  assert.equal(key(), "fixture");
});
