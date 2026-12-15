import { apiRequest } from "../api/client.js";
import { getAccessToken } from "./AuthContext.js";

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

export function isLoginPanelId(value: unknown): value is string {
  return typeof value === "string" && LOGIN_PANEL_IDS.includes(value);
}

const CACHE_KEY = "ssa.loginPanel";

/** The panel cached on this device, synchronously (before first paint). */
export function cachedLoginPanel(): string {
  try {
    const stored = localStorage.getItem(CACHE_KEY);
    return isLoginPanelId(stored) ? stored : DEFAULT_LOGIN_PANEL_ID;
  } catch {
    return DEFAULT_LOGIN_PANEL_ID;
  }
}

/** Applies the panel to <html data-panel="…">; the CSS keys off that attribute. */
export function applyLoginPanel(panelId: string): void {
  const resolved = isLoginPanelId(panelId) ? panelId : DEFAULT_LOGIN_PANEL_ID;
  document.documentElement.setAttribute("data-panel", resolved);
}

/** The panel currently applied to the document. */
export function currentLoginPanel(): string {
  const value = document.documentElement.getAttribute("data-panel");
  return isLoginPanelId(value) ? value : DEFAULT_LOGIN_PANEL_ID;
}

function cacheLoginPanel(panelId: string): void {
  try {
    localStorage.setItem(CACHE_KEY, panelId);
  } catch {
    // ignore storage failures
  }
}

/** Asks the server which panel is in force and applies it. Never throws. */
export async function syncLoginPanel(): Promise<string> {
  const cached = currentLoginPanel();
  try {
    const res = await apiRequest<{ panelId: string }>("/api/appearance/login-panel");
    const remote = isLoginPanelId(res.panelId) ? res.panelId : DEFAULT_LOGIN_PANEL_ID;
    cacheLoginPanel(remote);
    if (remote !== cached) applyLoginPanel(remote);
    return remote;
  } catch {
    return cached;
  }
}

/** Saves the chosen panel (admin only) and applies it immediately. */
export async function saveLoginPanel(panelId: string): Promise<void> {
  applyLoginPanel(panelId);
  cacheLoginPanel(panelId);
  await apiRequest("/api/appearance/login-panel", {
    method: "PUT",
    body: { panelId },
    token: getAccessToken()
  });
}
