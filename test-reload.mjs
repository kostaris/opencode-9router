import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { test } from "node:test";
import { nineRouterV2 } from "./dist/v2.js";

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
    transform({ get: () => undefined, add: (p) => next.set(p.info.id, p.models.map(({ id }) => id)) });
    if (rejection) throw Error("publish failed");
    view = next;
  };
  return {
    view: () => view,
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
  const previous = host.view();
  assert.deepEqual([...previous.values()], [["vendor/original"], ["vendor/other"]]);

  const failed = deferred();
  result = (url) => {
    if (url === `${routers[0]}/v1/models`) return inventory("vendor/updated");
    failed.resolve();
    return new Response(null, { status: 503 });
  };
  host.emit();
  await failed.promise;
  await setImmediate();
  assert.equal(host.view(), previous);

  result = () => inventory("vendor/updated");
  host.reject(true);
  let reloading = host.nextReload();
  host.emit();
  await reloading;
  await setImmediate();
  assert.equal(host.view(), previous);

  host.reject(false);
  reloading = host.nextReload();
  host.emit();
  await reloading;
  assert.deepEqual([...host.view().values()], [["vendor/updated"], ["vendor/updated"]]);
  assert.deepEqual([...previous.values()], [["vendor/original"], ["vendor/other"]]);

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
