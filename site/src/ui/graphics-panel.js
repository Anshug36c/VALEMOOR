// Accessible, persistent graphics settings within the existing pause menu.
import { GRAPHICS_FIELDS, GRAPHICS_PRESETS, PRESET_LABELS, resolvePreference } from "../render/settings.js";

export function createGraphicsPanel({ doc, initial, recommended, effective = () => "", onApply }) {
  const panel = doc.createElement("div");
  panel.className = "graphics hidden";
  panel.innerHTML = '<div class="graphics-head"><h3>Graphics</h3><button type="button" data-act="back">Back</button></div>' +
    '<p class="graphics-intro">Choose a preset or fine-tune below. Scroll for all settings.</p>' +
    '<div class="graphics-grid"></div>' +
    '<p class="graphics-effective" data-k="graphics-effective"></p>' +
    '<p class="graphics-note">Resolution, filtering and MSAA may be capped by device limits. Applying reloads the game and resets your position; garage and credits are saved.</p>' +
    '<p class="graphics-status" role="status" data-k="graphics-status"></p>' +
    '<button type="button" class="graphics-apply" data-act="graphics-apply">Apply &amp; reload</button>';
  const grid = panel.querySelector(".graphics-grid");
  const status = panel.querySelector('[data-k="graphics-status"]');
  const preset = makeSelect("preset", "Preset", [
    ["auto", `Auto · ${PRESET_LABELS[recommended] || "Balanced"}`],
    ...Object.keys(GRAPHICS_PRESETS).map((key) => [key, PRESET_LABELS[key]]),
    ["custom", "Custom"],
  ]);
  const fields = {};
  for (const [key, field] of Object.entries(GRAPHICS_FIELDS)) fields[key] = makeSelect(key, field.label, field.options);
  let draft = resolvePreference(initial, recommended);

  function makeSelect(name, label, options) {
    const wrap = doc.createElement("label");
    wrap.className = "graphics-field";
    const caption = doc.createElement("span"); caption.textContent = label;
    const select = doc.createElement("select");
    select.name = name; select.dataset.setting = name;
    for (const [id, text] of options) {
      const option = doc.createElement("option"); option.value = id; option.textContent = text; select.appendChild(option);
    }
    wrap.append(caption, select); grid.appendChild(wrap);
    return select;
  }
  function sync() {
    preset.value = draft.mode;
    for (const [name, select] of Object.entries(fields)) select.value = draft.values[name];
  }
  preset.addEventListener("change", () => {
    const mode = preset.value;
    if (mode !== "custom") draft = resolvePreference({ mode }, recommended);
    else draft = { mode: "custom", values: { ...draft.values } };
    sync(); status.textContent = "Changes have not been applied.";
  });
  for (const [name, select] of Object.entries(fields)) select.addEventListener("change", () => {
    draft = { mode: "custom", values: { ...draft.values, [name]: select.value } };
    sync(); status.textContent = "Changes have not been applied.";
  });
  return {
    el: panel,
    show() {
      draft = resolvePreference(initial, recommended);
      sync(); status.textContent = "";
      panel.querySelector('[data-k="graphics-effective"]').textContent = effective();
      panel.classList.remove("hidden");
      preset.focus();
    },
    hide() { panel.classList.add("hidden"); },
    apply() {
      const valid = resolvePreference(draft, recommended);
      if (onApply(valid) === false) {
        status.textContent = "Could not save graphics settings. Check browser storage permissions.";
      } else {
        status.textContent = "Saved. Reloading…";
      }
    },
    get selection() { return { mode: draft.mode, values: { ...draft.values } }; },
  };
}
