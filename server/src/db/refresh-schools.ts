import { pathToFileURL } from "node:url";
import { closePool, query } from "./pool.js";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { normalizeSchoolName } from "./schools-normalize.js";

interface FeedFeature {
  properties: {
    NAME: string;
    NAME_SHORT?: string;
    GRADELEVEL?: string;
    CALENDAR?: string;
    DESC_?: string;
    TAG?: string;
  };
}

export interface SchoolDiff {
  added: string[];
  renamed: string[];
  deactivated: string[];
  unchanged: number;
}

const SCHOOL_GRADES = new Set(["Elementary", "Middle", "High", "Middle/High", "Elementary/Middle"]);

/** Parses the ArcGIS GeoJSON feed into the rows the app cares about. */
export function parseFeed(feed: { features?: FeedFeature[] }): Array<{
  name: string;
  normalized: string;
  shortName: string | null;
  gradeSpan: string | null;
  calendar: string | null;
  isTrack4: boolean;
  tag: string | null;
}> {
  return (feed.features ?? [])
    .map((f) => f.properties)
    .filter((p) => p.DESC_ === "CURRENT" && SCHOOL_GRADES.has(p.GRADELEVEL ?? ""))
    .map((p) => ({
      name: p.NAME.trim(),
      normalized: normalizeSchoolName(p.NAME),
      shortName: p.NAME_SHORT?.trim() || null,
      gradeSpan: p.GRADELEVEL ?? null,
      calendar: p.CALENDAR?.trim() || null,
      isTrack4: p.CALENDAR === "Year Round, Track 4 Only",
      tag: p.TAG?.trim() || null
    }));
}

/**
 * Compares the live feed with the database. Reports only — it never deletes.
 * Schools present in the database but absent from the feed are listed for
 * deactivation so an admin can confirm.
 */
export async function diffSchools(
  feedRows: ReturnType<typeof parseFeed>
): Promise<SchoolDiff> {
  const existing = (
    await query<{ name: string; name_normalized: string; is_active: boolean }>(
      "SELECT name, name_normalized, is_active FROM dbo.schools"
    )
  ).recordset;

  const byNormalized = new Map(existing.map((r) => [r.name_normalized, r]));
  const feedNames = new Set(feedRows.map((r) => r.normalized));

  const added = feedRows.filter((r) => !byNormalized.has(r.normalized)).map((r) => r.name);
  const renamed = feedRows
    .filter((r) => {
      const match = byNormalized.get(r.normalized);
      return match !== undefined && match.name !== r.name;
    })
    .map((r) => r.name);
  const deactivated = existing
    .filter((r) => r.is_active && !feedNames.has(r.name_normalized))
    .map((r) => r.name);
  return {
    added,
    renamed,
    deactivated,
    unchanged: feedRows.length - added.length - renamed.length
  };
}

async function main(): Promise<void> {
  if (!env.SCHOOLS_FEED_URL) {
    throw new Error("SCHOOLS_FEED_URL is not set.");
  }
  const response = await fetch(env.SCHOOLS_FEED_URL);
  if (!response.ok) {
    throw new Error(`Feed request failed: ${response.status} ${response.statusText}`);
  }
  const feed = (await response.json()) as { features?: FeedFeature[] };
  const rows = parseFeed(feed);
  const diff = await diffSchools(rows);
  logger.info({ schoolsInFeed: rows.length, ...diff }, "School list diff (report only)");
  if (diff.added.length || diff.renamed.length || diff.deactivated.length) {
    logger.warn("Review the diff, then update docs/data/wcpss-schools.csv and re-run seed:schools.");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
    .catch((err) => {
      logger.error({ err }, "School refresh failed");
      process.exitCode = 1;
    })
    .finally(() => closePool());
}
