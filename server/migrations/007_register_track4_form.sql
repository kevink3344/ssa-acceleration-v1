-- 007_register_track4_form.sql
-- The 2027 intake is split across two Google Forms:
--   ssa-standard-2027  Leadership Academies, Modified, Tracks 1-3, Traditional
--   ssa-track4-2027    Track 4 Calendar Only
-- The standard form is registered by 003; register the Track 4 form so its
-- Apps Script can post with its own form_key. calendar_scope = 'track4' ties
-- the form to the Track 4 window and reporting split.

IF NOT EXISTS (SELECT 1 FROM dbo.forms WHERE form_key = 'ssa-track4-2027')
  INSERT INTO dbo.forms (form_key, name, school_year, calendar_scope, status)
  VALUES ('ssa-track4-2027',
          '2027 WCPSS SSA Spring Testing Request: Track 4 Calendar Only',
          '2026-2027', 'track4', 'published');
