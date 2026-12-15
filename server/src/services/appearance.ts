/**
 * Login-screen panel presets (Appearance).
 *
 * ONE list, shared by the admin route that validates a choice and the client
 * that renders the picker. Each preset is either a CSS gradient (`solid`) or a
 * CC0 photograph in `client/public/appearance/` (`photo`). Photo presets carry
 * a dark scrim in CSS so the white panel text stays readable.
 */
export type LoginPanelKind = "solid" | "photo";

export interface LoginPanelPreset {
  id: string;
  name: string;
  description: string;
  kind: LoginPanelKind;
}

/** The preset in force when nothing has been chosen. */
export const DEFAULT_LOGIN_PANEL_ID = "wcpss-blue";

export const LOGIN_PANEL_PRESETS: readonly LoginPanelPreset[] = [
  { id: "wcpss-blue", name: "WCPSS blue", description: "The default. Deep blue gradient with the orange glow.", kind: "solid" },
  { id: "classroom", name: "Classroom", description: 'Warm sand tones — the most "school" of the set.', kind: "solid" },
  { id: "garden", name: "Garden", description: "Soft greens, calm and outdoors.", kind: "solid" },
  { id: "night", name: "Night", description: "Deep slate, for staff who prefer a dark panel.", kind: "solid" },
  { id: "paper", name: "Paper", description: "A plain light panel with no tint — the quietest option.", kind: "solid" },
  { id: "mountain-lake", name: "Mountain lake", description: "A photograph, with a dark scrim so the text stays readable.", kind: "photo" },
  { id: "waterfall", name: "Waterfall", description: "A photograph, with a dark scrim so the text stays readable.", kind: "photo" },
  { id: "forest-path", name: "Forest path", description: "A photograph, with a dark scrim so the text stays readable.", kind: "photo" },
  { id: "city-view", name: "City view", description: "A photograph, with a dark scrim so the text stays readable.", kind: "photo" },
  { id: "business-district", name: "Business district", description: "A photograph, with a dark scrim so the text stays readable.", kind: "photo" },
  { id: "river-valley", name: "River valley", description: "A photograph, with a dark scrim so the text stays readable.", kind: "photo" },
  { id: "desert-road", name: "Desert road", description: "A photograph, with a dark scrim so the text stays readable.", kind: "photo" }
];

export const LOGIN_PANEL_IDS: readonly string[] = LOGIN_PANEL_PRESETS.map((p) => p.id);

/** True when the id names a preset this build ships. */
export function isLoginPanelId(value: unknown): value is string {
  return typeof value === "string" && LOGIN_PANEL_IDS.includes(value);
}

/** The preset for an id, or the default when the stored id is unknown. */
export function loginPanelPreset(id: string): LoginPanelPreset {
  return (
    LOGIN_PANEL_PRESETS.find((p) => p.id === id) ??
    (LOGIN_PANEL_PRESETS.find((p) => p.id === DEFAULT_LOGIN_PANEL_ID) as LoginPanelPreset)
  );
}
