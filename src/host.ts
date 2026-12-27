/**
 * The only runtime values needed from `@opencode/plugin`, inlined so the package
 * ships with no runtime dependencies (its dependency tree carries advisories).
 * The annotations make the compiler flag drift from the host types.
 */
import type { Model, Provider } from "@opencode/plugin";

export function defaultModelInfo(providerID: string, modelID: string): Model.Info {
  return {
    id: modelID as Model.Info["id"],
    modelID: modelID as Model.Info["modelID"],
    providerID: providerID as Provider.Info["id"],
    name: modelID,
    capabilities: { tools: true, input: ["text", "image"], output: ["text"] },
    variants: [],
    time: { released: 0 },
    cost: [],
    status: "active",
    enabled: true,
    limit: { context: 200_000, output: 32_000 },
  };
}

export function emptyProviderInfo(id: string): Provider.Info {
  return { id: id as Provider.Info["id"], name: id, activation: "auto", package: "" };
}
