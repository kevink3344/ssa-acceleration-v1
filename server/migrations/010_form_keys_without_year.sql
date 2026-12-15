-- 010_form_keys_without_year.sql
-- The Google Forms are reused every year (turned off after the Spring window,
-- back on in the Fall), so the form_key identifies the FORM, not the year.
-- Rename the 2027 keys to the stable names the Apps Script will send from now
-- on. The year is derived from the active submission window at intake.
-- The form rows keep their ids, so submission_seq and history stay intact;
-- existing submissions keep their old form_key label for reference.

UPDATE dbo.forms SET form_key = 'ssa-standard' WHERE form_key = 'ssa-standard-2027';
UPDATE dbo.forms SET form_key = 'ssa-track4' WHERE form_key = 'ssa-track4-2027';
