/**
 * Some providers encode the thinking level in the model ID (`x-low`, `x-high`).
 * For OpenCode V2, fold those into one entry `x` whose levels pick the model.
 * ponytail: needs two siblings, or one plus the base; other suffix words are left alone.
 */
import { formatModelName } from "./utils.js";
import type { ModelConfig } from "./types.js";

const LEVELS = ["low", "medium", "high", "xhigh"];
const SUFFIX = new RegExp(`^(.+/.+)-(${LEVELS.join("|")})$`);

export function groupLevelModels(
  models: Record<string, ModelConfig>,
): Record<string, ModelConfig> {
  const families = new Map<string, Record<string, string>>();
  for (const id of Object.keys(models)) {
    const [, base, level] = SUFFIX.exec(id) ?? [];
    if (base) families.set(base, { ...families.get(base), [level]: id });
  }

  const out: Record<string, ModelConfig> = Object.assign(Object.create(null), models);
  for (const [base, siblings] of families) {
    const levels = LEVELS.filter((level) => Object.hasOwn(siblings, level));
    // A base model plus one level is already a choice worth a picker.
    if (levels.length < 2 && !Object.hasOwn(models, base)) {
      // A lone Antigravity variant has its level fixed by name: no picker.
      const id = siblings[levels[0]];
      if (id.startsWith("ag/") && !out[id].levelsOverridden) out[id] = { ...out[id], thinkingLevels: [] };
      continue;
    }
    const own = Object.hasOwn(models, base) ? models[base] : undefined;
    const source = own ?? models[siblings[levels[levels.length - 1]]];
    out[base] = {
      ...source,
      name: own?.name ?? formatModelName(base),
      thinkingLevels: own?.levelsOverridden
        ? levels.filter((level) => own.thinkingLevels?.includes(level))
        : levels,
      levelModels: siblings,
      // Sent when no level is picked: the base if it is real, else a sibling.
      modelID: own ? base : (siblings.medium ?? siblings[levels[levels.length - 1]]),
    };
    for (const level of levels) delete out[siblings[level]];
  }
  return out;
}
