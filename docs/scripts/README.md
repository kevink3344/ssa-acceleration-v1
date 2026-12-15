# Google Forms intake — Apps Script setup

**Script:** [`ssa-google-form-webhook.gs`](./ssa-google-form-webhook.gs)
**Endpoint:** `POST /api/webhook/google` (built in Phase 2)

The intake has **two Google Forms**, reused every year (turned off after the Spring
window, back on in the Fall). Both carry the same questions and item ids; only the
calendar-type options differ (the Track 4 form lists "Track 4" alone). Install the same
script once per form, each with its own `SSA_FORM_KEY` script property — the keys are
stable and do **not** include the year:

| Form | Form URL | `SSA_FORM_KEY` | Calendar options |
|---|---|---|---|
| Leadership Academies, Modified, Traditional, Tracks 1–3 | [edit](https://docs.google.com/forms/d/1U7UC3meZ4GaDNrBe5g4U7gjc5OLDTH1RcLs8Pwx883Y/edit) | `ssa-standard` | Leadership Academies, Modified, Track 1, Track 2, Track 3, Traditional |
| Track 4 Calendar Only | [edit](https://docs.google.com/forms/d/1bqDngQY_hUv31UkrwJ00GedQhvX6yL3C9x2tIX2RvrI/edit) | `ssa-track4` | Track 4 |

Both `form_key`s are registered in `dbo.forms` (see
[`007_register_track4_form.sql`](../../server/migrations/007_register_track4_form.sql)
and [`010_form_keys_without_year.sql`](../../server/migrations/010_form_keys_without_year.sql)).
The form's `calendar_scope` (`standard` / `track4`) ties it to the right window.

**The school year is derived automatically** — the form key never includes it. Intake
uses the active submission window's year, or the date-derived Spring year
(`schoolYearForDate`: Jan–Jul → this year's Spring, Aug–Dec → next year's Spring) when
no year is active. So staff only toggle the forms on/off each year; nothing in the
Apps Script changes.

---

## 1. What the form contains

Read from both live forms (9 sections, branching on school level):

| Section | Question | Content |
|---|---|---|
| 1 | Email | collected automatically (`This form is collecting emails`) |
| 1 | Parent Name (First and Last) | short answer |
| 2–4 | Deadlines, assessment, considerations | information only |
| 3 | I have read and understand the SSA Assessment Information section. | Yes / No |
| 4 | I have read and understand the Considerations… section. | Yes / No |
| 5 | Is your student currently in elementary or middle school? | Elementary school (K–5) / Middle School (6–7) |
| 6 | Elementary branch: school, calendar type | 114 elementary schools, 6 calendars |
| 7 | Middle branch: school, calendar type | 41 middle schools, 6 calendars |
| 8 | Student Last Name, First Name, Infinite campus or student ID, current grade, homeroom teacher | short answer / choice |
| 9 | I am requesting a test for SSA in the following area. | English Language Arts (ELA) / Math |

Calendar options: **Leadership Academies, Modified, Track 1, Track 2, Track 3, Traditional**
on the standard form; **Track 4** alone on the Track 4 form.
Grade options: **Kindergarten, 1st, 2nd, 3rd, 4th, 5th, 6th, 7th** (both forms).

Both forms collect the respondent's email (`Email` question, required) and both are
structured identically — the item ids below were verified against both live forms.

---

## 2. Field mapping used by the script

The API stores flat field names, not Google question titles. The script maps each
answered question to the field the app expects. Because the form branches, two
questions share `school_name` and two share `calendar_type` — whichever was answered
is the one sent.

| API field | Form question | Item id |
|---|---|---|
| `parent_name` | Parent Name (First and Last) | `1009165240` |
| `email` | form's collected email | — |
| `school_name` | Please select your student's school from the drop-down (elementary) | `908591799` |
| `school_name` | Please select your student's school from the drop-down (middle) | `622230007` |
| `calendar_type` | Please select your student's current calendar type (elementary) | `1446507776` |
| `calendar_type` | Please select your student's current calendar type (middle) | `1240954712` |
| `school_level` | Is your student currently in elementary or middle school? | `876434577` |
| `student_last_name` | Student Last Name | `1471601542` |
| `student_first_name` | Student First Name | `691610217` |
| `student_id` | Infinite campus or student ID | `454742039` |
| `student_grade_level` | Please select your student's current grade | `981863102` |
| `homeroom_teacher` | Student's Homeroom Teacher | `1961469173` |
| `request_area` | I am requesting a test for SSA in the following area. | `1251578532` |

The two acknowledgements (sections 3 and 4) are deliberately **not** sent — they are
consent checkboxes, not submission data.

**Retitles are safe.** Each question is matched by item id first and by title second.
Google keeps item ids stable when a question is renamed, so editing a title will not
break the mapping. If you ever need to confirm the ids, run `logFormQuestions()` from
the Apps Script editor — it prints every question title and id.

**Both forms share this mapping.** The standard and Track 4 forms have the same
questions with the same item ids; only the calendar-type option list differs. The
Track 4 form's calendar answer arrives as `Track 4`, which the app assigns to the
Track 4 window (`calendarGroup("Track 4") === "track4"`).

---

## 3. Setup

Do this once for **each** form (standard and Track 4):

1. Open the form → **⋮ (More) → Apps Script**.
2. Replace `Code.gs` with [`ssa-google-form-webhook.gs`](./ssa-google-form-webhook.gs).
3. **Project Settings → Script properties**, add:

| Property | Value |
|---|---|
| `SSA_API_BASE_URL` | `https://<your-app>.azurewebsites.net` (or `http://localhost:4000` for local testing) |
| `SSA_WEBHOOK_SECRET` | the same value as `GOOGLE_FORMS_WEBHOOK_SECRET` in the app's settings |
| `SSA_FORM_KEY` | `ssa-standard` for the standard form, `ssa-track4` for the Track 4 form |

4. Run `logFormQuestions()` once from the editor and confirm the printed item ids
   match the table in §2.
5. **Triggers** (clock icon) → **Add trigger** → `onFormSubmit` → event source
   **From form** → **On form submit** → Save. Approve the permission prompt.
6. **Auto open/close:** add a second trigger → `syncFormOpenState` → **Time-driven**
   → **Every 15 minutes** (or Every hour). It calls
   `GET /api/webhook/google/status?form_key=…` and opens/closes the form to match the
   active submission window. Google Forms cannot check an API while a respondent is on
   the page, so the form can be up to one trigger interval behind the window's
   open/close instant; submissions in that gap are still accepted and flagged
   `outside` the window.
7. Test without touching the real form: select `testWebhook` → **Run**. It posts a
   sample submission and logs the response.
8. Submit the form once and open **Executions** — a green run means the API returned
   `201`. Then check **Admin → Webhook Log** in the app.

---

## 4. What the script sends

```json
POST /api/webhook/google
X-Webhook-Secret: <SSA_WEBHOOK_SECRET>

{
  "form_key": "ssa-standard",
  "answers": [
    { "label": "email", "item_id": "", "value": "parent@example.com" },
    { "label": "parent_name", "item_id": "1009165240", "value": "Ngozi Okafor" },
    { "label": "school_name", "item_id": "908591799", "value": "Apex Elementary" },
    { "label": "calendar_type", "item_id": "1446507776", "value": "Traditional" },
    { "label": "student_first_name", "item_id": "691610217", "value": "Amara" },
    { "label": "student_last_name", "item_id": "1471601542", "value": "Okafor" },
    { "label": "student_id", "item_id": "454742039", "value": "4196783473" },
    { "label": "student_grade_level", "item_id": "981863102", "value": "4th" },
    { "label": "homeroom_teacher", "item_id": "1961469173", "value": "Ms. Patterson" },
    { "label": "request_area", "item_id": "1251578532", "value": "Math" }
  ]
}
```

Empty answers are dropped, so a branched question that was not shown simply does not
appear. The app always accepts the submission; it flags anything outside the window or
duplicated afterwards.

---

## 5. ⚠️ School names will not match the app's list exactly

The form's dropdown was built from a shorter list than the app's canonical one
(`docs/data/wcpss-schools.csv`). Verified differences:

| Form value | App value |
|---|---|
| `Apex Elementary` | `Apex Elementary School` |
| `Apex Middle` | `Apex Middle School` |
| `Alston Ridge Middle School` | `Alston Ridge Middle School` (matches) |
| `Apex Friendship Middle` | `Apex Friendship Middle School` |

- **Elementary:** the form has 114 options; the app has 124 elementary schools.
- **Middle:** the form has 41 options; the app has 39 middle schools.

Most values differ only by the trailing word "School", which the app's normalizer
already strips, so those match. The **count mismatch** means some form options may not
exist in the app's list and some app schools may not be in the form. The matching
service (Phase 2) will resolve what it can, queue low-confidence matches for review,
and leave the rest unresolved rather than reject the submission.

**Recommended:** regenerate the form's two dropdowns from
`docs/data/wcpss-schools.csv` (the `name` column) so the values match exactly. That
removes the mismatch entirely — the matcher then only has to handle typos.

---

## 6. Troubleshooting

| Symptom | Cause |
|---|---|
| `Webhook failed (401)` | `SSA_WEBHOOK_SECRET` does not match the app's `GOOGLE_FORMS_WEBHOOK_SECRET` |
| `Webhook failed (404)` | `SSA_FORM_KEY` is not registered in the app |
| `Webhook failed (400)` | Validation — check the response body for the field |
| `SSA_API_BASE_URL is not set` | Script properties were not saved |
| Execution succeeds but no submission | Check **Admin → Webhook Log**; the attempt is logged even when rejected |
