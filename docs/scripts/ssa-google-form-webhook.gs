/**
 * Google Forms → SSA Acceleration webhook.
 *
 * There are two Google Forms, reused every year (turned off after the Spring
 * window, back on in the Fall). Both carry the same questions and item ids;
 * only the calendar-type options differ (Track 4 Calendar Only lists
 * "Track 4" alone). Install this script once per form, with its own
 * SSA_FORM_KEY script property. The keys are stable and do not include the
 * year — the app derives the school year from the active window (or the date).
 *
 *   "2027 WCPSS SSA Spring Testing Request for Leadership Academies, Modified,
 *    Traditional, and Tracks 1, 2, and 3 Calendars Only"
 *     https://docs.google.com/forms/d/1U7UC3meZ4GaDNrBe5g4U7gjc5OLDTH1RcLs8Pwx883Y/edit
 *     SSA_FORM_KEY = ssa-standard
 *
 *   "2027 WCPSS SSA Spring Testing Request: Track 4 Calendar Only"
 *     https://docs.google.com/forms/d/1bqDngQY_hUv31UkrwJ00GedQhvX6yL3C9x2tIX2RvrI/edit
 *     SSA_FORM_KEY = ssa-track4
 *
 * ── Setup (per form) ─────────────────────────────────────────────────────────
 * 1. Open the form → ⋮ (More) → Apps Script. Paste this file over Code.gs.
 * 2. Project Settings → Script properties, add:
 *      SSA_API_BASE_URL     https://<your-app>.azurewebsites.net   (or http://localhost:4000)
 *      SSA_WEBHOOK_SECRET   the value of GOOGLE_FORMS_WEBHOOK_SECRET in the app
 *      SSA_FORM_KEY         ssa-standard or ssa-track4
 * 3. Run logFormQuestions() once from the editor and confirm the printed item
 *    ids match the FIELD_MAP below.
 * 4. Triggers (clock icon) → Add trigger → onFormSubmit → From form →
 *    On form submit → Save. Approve the permission prompt.
 * 5. Add a second trigger: syncFormOpenState → Time-driven → Every 15 minutes
 *    (or Every hour). It opens/closes the form to match the active submission
 *    window in the app. Expect up to one interval of lag at the open/close
 *    instant; submissions in that gap are still accepted and flagged outside
 *    the window.
 * 6. Submit the form once and check Executions; then look at Admin → Webhook Log.
 *
 * ── What it sends ───────────────────────────────────────────────────────────
 * The API expects flat field names, not Google's question titles, so this
 * script maps each question to the field the app stores. The form branches
 * (Elementary vs Middle School sections), so several questions share a field —
 * whichever one was answered is the one that is sent.
 *
 *   POST {SSA_API_BASE_URL}/api/webhook/google
 *   header  X-Webhook-Secret: {SSA_WEBHOOK_SECRET}
 *   body    {
 *             "form_key": "ssa-standard",
 *             "answers": [
 *               { "label": "school_name", "item_id": "908591799", "value": "Apex Elementary" },
 *               ...
 *             ]
 *           }
 *
 * The app also honours Google's per-question item id, which survives retitling,
 * so renaming a question in the form will not break the mapping.
 */

// ── Configuration ──────────────────────────────────────────────────────────
// Kept in Script properties so no secret lives in the source file.
const CONFIG = {
  apiBaseUrl: PropertiesService.getScriptProperties().getProperty('SSA_API_BASE_URL') || '',
  webhookSecret: PropertiesService.getScriptProperties().getProperty('SSA_WEBHOOK_SECRET') || '',
  formKey: PropertiesService.getScriptProperties().getProperty('SSA_FORM_KEY') || 'ssa-standard'
};

/**
 * Question title → API field. Exact titles as they appear in the form, with
 * the item id as a fallback that survives a retitle.
 *
 * Shared by both school-level branches:
 *   school_name, calendar_type, student_first_name, student_last_name,
 *   student_id, student_grade_level, homeroom_teacher
 * Asked once, before the branch:
 *   parent_name (section 1), email (form's collected-email field),
 *   request_area (section 9)
 * Acknowledgements (assessment / considerations) are not stored by the app.
 *
 * Verified against both 2027 forms (standard and Track 4): the item ids and
 * titles are identical. The Track 4 form's calendar questions list only
 * "Track 4", so calendar_type arrives as "Track 4" and the app assigns the
 * Track 4 window.
 */
const FIELD_MAP = [
  { title: 'Parent Name (First and Last)', field: 'parent_name', itemId: '1009165240' },

  // Section 6 — Elementary
  { title: "Please select your student's school from the drop-down", field: 'school_name', itemId: '908591799' },
  { title: "Please select your student's current calendar type", field: 'calendar_type', itemId: '1446507776' },

  // Section 7 — Middle School
  { title: "Please select your student's school from the drop-down", field: 'school_name', itemId: '622230007' },
  { title: "Please select your student's current calendar type", field: 'calendar_type', itemId: '1240954712' },

  // Section 8 — Student information (one set of questions, both branches)
  { title: 'Student Last Name', field: 'student_last_name', itemId: '1471601542' },
  { title: 'Student First Name', field: 'student_first_name', itemId: '691610217' },
  { title: 'Infinite campus or student ID', field: 'student_id', itemId: '454742039' },
  { title: "Please select your student's current grade", field: 'student_grade_level', itemId: '981863102' },
  { title: "Student's Homeroom Teacher", field: 'homeroom_teacher', itemId: '1961469173' },

  // Section 9 — Test request
  {
    title: 'I am requesting a test for Single Subject Acceleration (SSA) in the following area.',
    field: 'request_area',
    itemId: '1251578532'
  }
];

// ── Entry point ────────────────────────────────────────────────────────────
/**
 * Form submit trigger. `e` is the Forms event; when the trigger is attached
 * "from spreadsheet" the response is on e.namedValues instead, so both shapes
 * are handled.
 */
function onFormSubmit(e) {
  try {
    const payload = buildPayload(e);
    if (payload.answers.length === 0) {
      console.warn('No mapped answers to forward.');
      return;
    }
    const result = postToApi(payload);
    console.log('Submission accepted: ' + result);
  } catch (err) {
    // Throwing marks the execution as failed so it is easy to spot in
    // Executions; the app's Webhook Log records the attempt either way.
    console.error(err);
    throw err;
  }
}

// ── Build the payload ──────────────────────────────────────────────────────
function buildPayload(e) {
  const answers = [];
  const seen = {};

  const add = (field, itemId, value) => {
    if (value === null || value === undefined) return;
    const text = String(value).trim();
    if (text === '') return;
    if (seen[field]) return; // a branched question already answered
    seen[field] = true;
    answers.push({ label: field, item_id: itemId || '', value: text });
  };

  // 1. The email address the form collects (Settings → Collect email addresses).
  const email = collectedEmail(e);
  if (email) add('email', '', email);

  // 2. Question answers, mapped to API fields.
  const responses = itemResponses(e);
  for (const response of responses) {
    const item = response.getItem();
    if (!item) continue;
    const title = item.getTitle();
    const itemId = String(item.getId());

    const mapping = FIELD_MAP.find((m) => m.itemId === itemId) || FIELD_MAP.find((m) => m.title === title);
    if (!mapping) continue; // acknowledgements and anything unmapped

    const raw = response.getResponse();
    // Checkbox answers arrive as arrays; join them so nothing is lost.
    const value = Array.isArray(raw) ? raw.join(', ') : raw;
    add(mapping.field, itemId, value);
  }

  // 3. School level is implied by which branch was answered; record it for
  //    reporting even though the app can derive it from the grade.
  if (seen['school_name'] && !seen['school_level']) {
    const level = responses
      .map((r) => r.getItem())
      .filter(Boolean)
      .map((item) => ({ title: item.getTitle(), id: String(item.getId()) }))
      .find((q) => q.id === '876434577');
    if (level) {
      const response = responses.find((r) => String(r.getItem().getId()) === level.id);
      const value = response ? response.getResponse() : null;
      if (value) add('school_level', level.id, value);
    }
  }

  return { form_key: CONFIG.formKey, answers };
}

/** Item responses from either trigger shape. */
function itemResponses(e) {
  if (e && e.response && typeof e.response.getItemResponses === 'function') {
    return e.response.getItemResponses();
  }
  if (e && e.source) {
    const form = e.source;
    const active = typeof form.getActiveResponse === 'function' ? form.getActiveResponse() : null;
    if (active) return active.getItemResponses();
  }
  return [];
}

/** The address captured by the form's "Collect email addresses" setting. */
function collectedEmail(e) {
  const response = e && e.response;
  if (response && typeof response.getRespondentEmail === 'function') {
    return response.getRespondentEmail();
  }
  if (e && e.namedValues && e.namedValues['Email Address']) {
    return e.namedValues['Email Address'][0];
  }
  return '';
}

// ── Send ───────────────────────────────────────────────────────────────────
function postToApi(payload) {
  if (!CONFIG.apiBaseUrl) throw new Error('SSA_API_BASE_URL is not set in Script properties.');
  if (!CONFIG.webhookSecret) throw new Error('SSA_WEBHOOK_SECRET is not set in Script properties.');

  const response = UrlFetchApp.fetch(CONFIG.apiBaseUrl.replace(/\/$/, '') + '/api/webhook/google', {
    method: 'post',
    contentType: 'application/json',
    headers: { 'X-Webhook-Secret': CONFIG.webhookSecret },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });

  const status = response.getResponseCode();
  const body = response.getContentText();
  if (status !== 201) {
    // 400 validation, 401 bad secret, 404 unknown form_key, 500 server error.
    throw new Error('Webhook failed (' + status + '): ' + body);
  }
  return body;
}

// ── Utilities ──────────────────────────────────────────────────────────────
/**
 * Run this once from the editor (select `logFormQuestions` → Run) to print
 * every question title and item id. Use it if the form is edited and you want
 * to confirm the FIELD_MAP still matches.
 */
function logFormQuestions() {
  const form = FormApp.getActiveForm();
  const items = form.getItems();
  items.forEach(function (item) {
    console.log(item.getTitle() + '  →  ' + item.getId() + '  (' + item.getType() + ')');
  });
}

/**
 * Sends a fake payload to the API so the endpoint can be tested without
 * submitting the form. Run from the editor after setting Script properties.
 */
function testWebhook() {
  // The Track 4 form's calendar question offers "Track 4" alone.
  const calendarType = CONFIG.formKey === 'ssa-track4' ? 'Track 4' : 'Traditional';
  const payload = {
    form_key: CONFIG.formKey,
    answers: [
      { label: 'parent_name', value: 'Test Parent' },
      { label: 'email', value: 'test.parent@example.com' },
      { label: 'school_name', value: 'Apex Elementary' },
      { label: 'calendar_type', value: calendarType },
      { label: 'student_first_name', value: 'Test' },
      { label: 'student_last_name', value: 'Student' },
      { label: 'student_id', value: '4196783473' },
      { label: 'student_grade_level', value: '4th' },
      { label: 'homeroom_teacher', value: 'Ms. Patterson' },
      { label: 'request_area', value: 'Math' }
    ]
  };
  console.log(postToApi(payload));
}

// ── Auto open/close from the submission window ──────────────────────────────
/**
 * Asks the API whether this form should be accepting responses right now
 * (based on the active submission window) and toggles the form to match.
 *
 * Run it from a time-driven trigger (Triggers → Add trigger → syncFormOpenState
 * → Time-driven → Every 15 minutes or Every hour). Google Forms cannot check an
 * API while a respondent is on the page, so the form can be up to one trigger
 * interval behind the window's open/close instant.
 */
function syncFormOpenState() {
  if (!CONFIG.apiBaseUrl) throw new Error('SSA_API_BASE_URL is not set in Script properties.');
  if (!CONFIG.webhookSecret) throw new Error('SSA_WEBHOOK_SECRET is not set in Script properties.');

  const url =
    CONFIG.apiBaseUrl.replace(/\/$/, '') +
    '/api/webhook/google/status?form_key=' +
    encodeURIComponent(CONFIG.formKey);
  const response = UrlFetchApp.fetch(url, {
    method: 'get',
    headers: { 'X-Webhook-Secret': CONFIG.webhookSecret },
    muteHttpExceptions: true
  });
  const status = response.getResponseCode();
  const body = response.getContentText();
  if (status !== 200) {
    throw new Error('Status check failed (' + status + '): ' + body);
  }

  const result = JSON.parse(body);
  const form = FormApp.getActiveForm();
  const currentlyOpen = form.isAcceptingResponses();
  if (currentlyOpen !== result.open) {
    form.setAcceptingResponses(result.open);
    console.log('Form ' + (result.open ? 'OPENED' : 'CLOSED') + ' — ' + result.reason);
  } else {
    console.log('Form already ' + (result.open ? 'open' : 'closed') + ' — ' + result.reason);
  }
  return result;
}