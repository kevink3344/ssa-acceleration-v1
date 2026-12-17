import { Router } from "express";
import { z } from "zod";
import { audit } from "../auth/audit.js";
import { query } from "../db/pool.js";
import { clientIp, requireAuth, requireRole } from "../middleware/auth.js";
import { HttpError } from "../middleware/errors.js";
import { validateBody } from "../middleware/validate.js";
import {
  DEFAULT_LOGIN_PANEL_ID,
  LOGIN_PANEL_PRESETS,
  isLoginPanelId,
  loginPanelPreset
} from "../services/appearance.js";
import {
  PLATFORM_BADGE_KEY,
  parsePlatformBadgeRules,
  type PlatformBadgeRule
} from "../services/platform-badge.js";

export const appearanceRouter: Router = Router();

const LOGIN_PANEL_KEY = "login_panel";

async function readStoredPanel(): Promise<string> {
  const result = await query<{ setting_value: string | null }>(
    `SELECT setting_value FROM dbo.settings WHERE setting_key = @key`,
    { key: LOGIN_PANEL_KEY }
  );
  const stored = result.recordset[0]?.setting_value?.trim() ?? "";
  return isLoginPanelId(stored) ? stored : DEFAULT_LOGIN_PANEL_ID;
}

async function readStoredBadgeRules(): Promise<PlatformBadgeRule[]> {
  const result = await query<{ setting_value: string | null }>(
    `SELECT setting_value FROM dbo.settings WHERE setting_key = @key`,
    { key: PLATFORM_BADGE_KEY }
  );
  return parsePlatformBadgeRules(result.recordset[0]?.setting_value);
}

/**
 * PUBLIC: GET /api/appearance/platform-badge
 *
 * The badge is rendered in the app bar for every signed-in user, so the rule
 * list is public. It only contains the titles and URL substrings an admin
 * configured â€” nothing sensitive.
 */
appearanceRouter.get("/platform-badge", async (_req, res, next) => {
  try {
    res.json({ rules: await readStoredBadgeRules() });
  } catch (err) {
    next(err);
  }
});

const putBadgeSchema = z.object({
  rules: z
    .array(
      z.object({
        title: z.string().trim().min(1, "Enter a badge title.").max(40),
        urlContains: z
          .array(z.string().trim().min(1).max(80))
          .min(1, "Add at least one URL substring.")
      })
    )
    .max(20)
});

/**
 * ADMIN: PUT /api/appearance/platform-badge
 *
 * Replaces the rule list app-wide (stored in dbo.settings) and audits it.
 */
appearanceRouter.put(
  "/platform-badge",
  requireAuth,
  requireRole("ssa_admin"),
  validateBody(putBadgeSchema),
  async (req, res, next) => {
    try {
      const { rules } = req.body as z.infer<typeof putBadgeSchema>;
      const before = await readStoredBadgeRules();
      await query(
        `
        MERGE dbo.settings AS t
        USING (SELECT @key AS setting_key) AS s ON t.setting_key = s.setting_key
        WHEN MATCHED THEN UPDATE SET setting_value = @value, updated_by_user_id = @userId, updated_at = SYSUTCDATETIME()
        WHEN NOT MATCHED THEN INSERT (setting_key, setting_value, updated_by_user_id) VALUES (@key, @value, @userId);
        `,
        { key: PLATFORM_BADGE_KEY, value: JSON.stringify(rules), userId: req.auth!.userId }
      );
      await audit(
        {
          actorUserId: req.auth!.userId,
          actorLabel: req.auth!.email,
          action: "appearance.platform_badge",
          entityType: "setting",
          entityId: PLATFORM_BADGE_KEY,
          before: { rules: before },
          after: { rules },
          ip: clientIp(req)
        },
        () => undefined
      );
      res.json({ rules });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * PUBLIC: GET /api/appearance/login-panel
 *
 * The sign-in screen renders before anyone is signed in, so this read is
 * public. It returns only the preset list and the chosen id — nothing sensitive.
 */
appearanceRouter.get("/login-panel", async (_req, res, next) => {
  try {
    const panelId = await readStoredPanel();
    res.json({
      panelId,
      custom: panelId !== DEFAULT_LOGIN_PANEL_ID,
      presets: LOGIN_PANEL_PRESETS
    });
  } catch (err) {
    next(err);
  }
});

const putSchema = z.object({ panelId: z.string().trim().min(1).max(60) });

/**
 * ADMIN: PUT /api/appearance/login-panel
 *
 * Saves the chosen preset app-wide (stored in dbo.settings) and audits it.
 */
appearanceRouter.put(
  "/login-panel",
  requireAuth,
  requireRole("ssa_admin", "ssa_staff"),
  validateBody(putSchema),
  async (req, res, next) => {
    try {
      const { panelId } = req.body as z.infer<typeof putSchema>;
      if (!isLoginPanelId(panelId)) {
        throw new HttpError(422, "PANEL_UNKNOWN", "That panel is not available in this version.");
      }
      const before = await readStoredPanel();
      await query(
        `
        MERGE dbo.settings AS t
        USING (SELECT @key AS setting_key) AS s ON t.setting_key = s.setting_key
        WHEN MATCHED THEN UPDATE SET setting_value = @value, updated_by_user_id = @userId, updated_at = SYSUTCDATETIME()
        WHEN NOT MATCHED THEN INSERT (setting_key, setting_value, updated_by_user_id) VALUES (@key, @value, @userId);
        `,
        { key: LOGIN_PANEL_KEY, value: panelId, userId: req.auth!.userId }
      );
      await audit(
        {
          actorUserId: req.auth!.userId,
          actorLabel: req.auth!.email,
          action: "appearance.login_panel",
          entityType: "setting",
          entityId: LOGIN_PANEL_KEY,
          before: { panelId: before },
          after: { panelId, name: loginPanelPreset(panelId).name },
          ip: clientIp(req)
        },
        () => undefined
      );
      res.json({ panelId, custom: panelId !== DEFAULT_LOGIN_PANEL_ID });
    } catch (err) {
      next(err);
    }
  }
);
