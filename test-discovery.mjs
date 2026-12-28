import assert from "node:assert/strict";
import { test } from "node:test";
import { discoverModels } from "./dist/discovery.js";
import { forceComboConfig } from "./dist/capabilities.js";
import { toModelInfo } from "./dist/v2-map.js";
import { NineRouterPlugin } from "./dist/plugin.js";

const baseURL = "https://router.test";
const quiet = async () => {};

function fixture(t, rows, info = {}) {
  const lookups = [];
  const origins = new Set();
  t.mock.method(globalThis, "fetch", async (target) => {
    const url = new URL(target);
    origins.add(url.origin);
    if (url.pathname === "/v1/models") return Response.json({ data: rows });
    const id = url.searchParams.get("id");
    lookups.push(id);
    return Object.hasOwn(info, id) ? Response.json(info[id]) : new Response(null, { status: 404 });
  });
  t.after(() => assert.deepEqual([...origins], [baseURL]));
  return { lookups, discover: (curation) => discoverModels(baseURL, "fixture", 1000, quiet, curation) };
}

test("keeps route capabilities when per-model info is missing and model names collide", async (t) => {
  const enabled = "lan/reader";
  const disabled = "relay/reader";
  const { discover } = fixture(t, [
    { id: enabled, capabilities: { vision: true, reasoning: true, tools: true, pdf: true },
      context_length: 262144, max_completion_tokens: 64000 },
    { id: disabled, capabilities: { vision: false, reasoning: false, tools: false, audioInput: false } },
    { id: "lan/other", architecture: { input_modalities: ["text", "audio/wav", "image"], output_modalities: ["text", "image"] } },
    { id: "lan/render", input_modalities: [], output_modalities: ["image/png"], context_length: 25000 },
  ]);
  const models = await discover();
  const enabledModel = toModelInfo("9router", enabled, models[enabled]);
  assert.deepEqual(enabledModel.capabilities.input, ["text", "image", "pdf"]);
  assert.deepEqual(enabledModel.limit, { context: 262144, output: 64000 });
  assert.equal(models[enabled].reasoning, true);
  assert.deepEqual(enabledModel.variants.map((v) => v.id), ["low", "medium", "high", "xhigh", "max"]);
  const disabledModel = toModelInfo("9router", disabled, models[disabled]);
  assert.deepEqual(disabledModel.capabilities.input, ["text"]);
  assert.equal(disabledModel.capabilities.tools, false);
  assert.equal(models[disabled].attachment, false);
  assert.equal(models[disabled].reasoning, false);
  assert.deepEqual(models["lan/other"].modalities, { input: ["text", "audio", "image"], output: ["text", "image"] });
  const render = toModelInfo("9router", "lan/render", models["lan/render"]);
  assert.deepEqual(render.capabilities.input, []);
  assert.deepEqual(render.capabilities.output, ["image"]);
  assert.deepEqual(render.variants, []);
  assert.deepEqual(render.limit, { context: 25000, output: 32000 });

  const legacyPlugin = await NineRouterPlugin({ client: { app: { log: quiet } } });
  const legacyConfig = { provider: { "9router": { options: { baseURL } } } };
  await legacyPlugin.config(legacyConfig);
  const legacyModels = legacyConfig.provider["9router"].models;
  assert.equal(legacyModels["lan/render"].limit, undefined);
  assert.deepEqual(legacyModels[enabled].limit, { context: 262144, output: 64000 });
});

test("uses only router metadata, with legacy lookups for missing capabilities", async (t) => {
  const id = "router/partial-model";
  const legacy = "router/legacy-model";
  const { discover, lookups } = fixture(t, [
    { id, capabilities: { vision: false, audioInput: "false", contextWindow: 0 }, context_length: "42000" },
    { id: legacy },
  ], { [legacy]: { id: legacy, capabilities: { vision: true } } });
  const models = await discover();
  assert.equal(models[id].attachment, false);
  assert.deepEqual(models[id].limit, { context: 42000 });
  assert.equal(models[legacy].attachment, true);
  assert.deepEqual(lookups, [legacy]);
});

test("keeps existing combo variants while applying capability overrides", async (t) => {
  const { discover } = fixture(t, [
    { id: "combo", owned_by: "combo", max_completion_tokens: 16000,
      capabilities: { vision: false, reasoning: true, tools: false, maxOutput: 128000 } },
    { id: "legacy-combo", owned_by: "combo" },
    { id: "text-only-combo", owned_by: "combo", capabilities: { reasoning: false } },
  ]);
  const models = await discover();
  assert.deepEqual(toModelInfo("9router", "combo", models.combo).capabilities.input, ["text", "audio"]);
  assert.equal(models.combo.tool_call, false);
  assert.equal(toModelInfo("9router", "combo", models.combo).limit.output, 16000);
  assert.deepEqual(models.combo.variants, forceComboConfig().variants);
  assert.ok(toModelInfo("9router", "combo", models.combo).variants.some((variant) => variant.id === "high"));
  assert.deepEqual(models["legacy-combo"].variants, forceComboConfig().variants);
  assert.deepEqual(toModelInfo("9router", "text-only-combo", models["text-only-combo"]).variants, []);
});

test("curates live results and rejects failed or malformed discovery", async (t) => {
  const { discover } = fixture(t, [
    { id: "router/reader", capabilities: { vision: true } },
    { id: "router/excluded", capabilities: {} },
  ]);
  const models = await discover({
    excludeModels: ["*/excluded"],
    modelOverrides: { "router/reader": { name: "Reader" } },
  });
  assert.deepEqual(Object.keys(models), ["router/reader"]);
  assert.equal(models["router/reader"].name, "Reader");
  for (const bad of [
    () => new Response(null, { status: 503 }),
    () => new Response("{"),
    () => Response.json(null),
    () => Response.json({ data: [] }),
    () => Response.json({ data: [{ id: null }] }),
    () => Response.json({ data: [{ id: "a/b" }, { id: "a/b" }] }),
  ]) {
    globalThis.fetch.mock.mockImplementation(async () => bad());
    assert.equal(await discover(), null);
  }
});
