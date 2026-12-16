export const PIPELINE_STAGE_CARD_COUNT = 4;
export const PIPELINE_STAGE_CARDS_STORAGE_KEY = "sales_dashboard_pipeline_stage_cards";

function defaultStorage() {
  try {
    return typeof globalThis !== "undefined" && globalThis.localStorage ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

export function readSavedPipelineStageIds(storage = defaultStorage()) {
  if (!storage) return [];
  try {
    const raw = storage.getItem(PIPELINE_STAGE_CARDS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, PIPELINE_STAGE_CARD_COUNT).map((value) => (value == null ? "" : String(value)));
  } catch {
    return [];
  }
}

export function writeSavedPipelineStageIds(stageIds, storage = defaultStorage()) {
  if (!storage) return;
  try {
    const normalized = Array.from({ length: PIPELINE_STAGE_CARD_COUNT }, (_, index) => {
      const value = Array.isArray(stageIds) ? stageIds[index] : "";
      return value == null ? "" : String(value);
    });
    storage.setItem(PIPELINE_STAGE_CARDS_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

export function resolveSelectedStageIds(savedIds, activeStages, slotCount = PIPELINE_STAGE_CARD_COUNT) {
  const activeIds = (activeStages || []).map((stage) => String(stage.stageId ?? stage.id ?? "")).filter(Boolean);
  const activeSet = new Set(activeIds);
  const saved = Array.isArray(savedIds) ? savedIds.slice(0, slotCount) : [];
  const resolved = Array.from({ length: slotCount }, (_, index) => {
    const candidate = saved[index] != null && saved[index] !== "" ? String(saved[index]) : "";
    return candidate && activeSet.has(candidate) ? candidate : "";
  });
  const used = new Set(resolved.filter(Boolean));
  for (let index = 0; index < slotCount; index += 1) {
    if (resolved[index]) continue;
    const fallback = activeIds.find((stageId) => !used.has(stageId)) || "";
    if (fallback) {
      resolved[index] = fallback;
      used.add(fallback);
    }
  }
  return resolved;
}
