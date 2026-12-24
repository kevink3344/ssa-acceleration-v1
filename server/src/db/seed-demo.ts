import { pathToFileURL } from "node:url";
import { closePool, query } from "./pool.js";
import { logger } from "../config/logger.js";
import { createSubmission } from "../services/intake.js";

/**
 * Development-only sample data: submissions for Apex Elementary plus a spread
 * of other schools, across Math and ELA, with a few outside the window, a
 * duplicate pair, and a mix of review states. Idempotent — each sample is
 * skipped when a submission with the same email already exists, so re-running
 * adds only the rows that are missing.
 *
 * Run with `npm run seed:demo -w server` (or `npm run seed:demo` at the root).
 */

interface SampleRow {
  firstName: string;
  lastName: string;
  grade: string;
  studentId: string;
  parent: string;
  email: string;
  area: "Math" | "ELA";
  teacher: string;
  calendar: string;
  receivedAt: string;
  qualified: "yes" | "no" | null;
  permission: "yes" | "no" | null;
  placement?: string;
  notes?: string;
  /** Canonical school name; defaults to Apex Elementary School. */
  school?: string;
}

const SAMPLES: SampleRow[] = [
  { firstName: "Amara", lastName: "Okafor", grade: "4th", studentId: "1049283", parent: "Ngozi Okafor", email: "ngozi.okafor@example.com", area: "Math", teacher: "Ms. Patterson", calendar: "Traditional", receivedAt: "2027-01-06T14:14:00Z", qualified: "yes", permission: "yes", placement: "Grade 4 Math — Ms. Patterson", notes: "98th percentile on Iowa; parent requested Math acceleration." },
  { firstName: "Liam", lastName: "Brennan", grade: "5th", studentId: "1050117", parent: "Kate Brennan", email: "kate.brennan@example.com", area: "ELA", teacher: "Mr. Alvarez", calendar: "Track 2", receivedAt: "2027-01-07T15:02:00Z", qualified: null, permission: null },
  { firstName: "Sofia", lastName: "Reyes", grade: "3rd", studentId: "1047765", parent: "Luis Reyes", email: "luis.reyes@example.com", area: "Math", teacher: "Ms. Kim", calendar: "Traditional", receivedAt: "2027-01-24T21:02:00Z", qualified: null, permission: null },
  { firstName: "Ethan", lastName: "Park", grade: "4th", studentId: "1051244", parent: "Ji-woo Park", email: "jiwoo.park@example.com", area: "Math", teacher: "Ms. Patterson", calendar: "Traditional", receivedAt: "2027-01-08T13:41:00Z", qualified: "yes", permission: "yes", placement: "Grade 4 Math — Ms. Patterson" },
  { firstName: "Maya", lastName: "Thompson", grade: "6th", studentId: "1049930", parent: "Denise Thompson", email: "denise.thompson@example.com", area: "ELA", teacher: "Mr. Boone", calendar: "Track 1", receivedAt: "2027-01-09T16:20:00Z", qualified: null, permission: null },
  { firstName: "Noah", lastName: "Fitzgerald", grade: "3rd", studentId: "1050882", parent: "Sean Fitzgerald", email: "sean.fitzgerald@example.com", area: "Math", teacher: "Ms. Kim", calendar: "Traditional", receivedAt: "2027-01-10T18:05:00Z", qualified: null, permission: null },
  { firstName: "Noah", lastName: "Fitzgerald", grade: "3rd", studentId: "1050882", parent: "Sean Fitzgerald", email: "sean.fitzgerald@example.com", area: "Math", teacher: "Ms. Kim", calendar: "Traditional", receivedAt: "2027-01-11T12:30:00Z", qualified: null, permission: null },
  { firstName: "Priya", lastName: "Nair", grade: "5th", studentId: "1050361", parent: "Anil Nair", email: "anil.nair@example.com", area: "ELA", teacher: "Mr. Alvarez", calendar: "Track 3", receivedAt: "2027-01-11T14:55:00Z", qualified: "yes", permission: null, placement: "Grade 5 ELA — Mr. Alvarez" },
  { firstName: "Caleb", lastName: "Wright", grade: "6th", studentId: "1051509", parent: "Tara Wright", email: "tara.wright@example.com", area: "Math", teacher: "Mr. Boone", calendar: "Traditional", receivedAt: "2027-01-12T15:10:00Z", qualified: null, permission: null },
  { firstName: "Zara", lastName: "Hussain", grade: "2nd", studentId: "1051998", parent: "Imran Hussain", email: "imran.hussain@example.com", area: "Math", teacher: "Ms. Lopez", calendar: "Modified", receivedAt: "2027-01-12T19:22:00Z", qualified: "no", permission: null, notes: "Scored below the 80% threshold on the practice assessment." },
  { firstName: "Owen", lastName: "Sullivan", grade: "7th", studentId: "1052277", parent: "Bridget Sullivan", email: "bridget.sullivan@example.com", area: "ELA", teacher: "Ms. Grant", calendar: "Traditional", receivedAt: "2027-01-13T13:05:00Z", qualified: null, permission: null },
  { firstName: "Isabella", lastName: "Moreno", grade: "1st", studentId: "1052664", parent: "Rafael Moreno", email: "rafael.moreno@example.com", area: "Math", teacher: "Ms. Chen", calendar: "Track 2", receivedAt: "2027-01-13T17:48:00Z", qualified: "yes", permission: "yes", placement: "Grade 1 Math — Ms. Chen" },
  { firstName: "Malik", lastName: "Johnson", grade: "5th", studentId: "1053011", parent: "Renee Johnson", email: "renee.johnson@example.com", area: "Math", teacher: "Mr. Alvarez", calendar: "Traditional", receivedAt: "2027-01-14T11:30:00Z", qualified: null, permission: null },
  { firstName: "Grace", lastName: "Lee", grade: "4th", studentId: "1053488", parent: "Min Lee", email: "min.lee@example.com", area: "ELA", teacher: "Ms. Patterson", calendar: "Track 1", receivedAt: "2027-01-15T14:02:00Z", qualified: null, permission: null },
  { firstName: "Diego", lastName: "Ramirez", grade: "6th", studentId: "1053902", parent: "Ana Ramirez", email: "ana.ramirez@example.com", area: "Math", teacher: "Mr. Boone", calendar: "Traditional", receivedAt: "2027-01-16T16:44:00Z", qualified: "yes", permission: "yes", placement: "Grade 6 Math — Mr. Boone" },
  { firstName: "Chloe", lastName: "Bennett", grade: "3rd", studentId: "1054210", parent: "Mark Bennett", email: "mark.bennett@example.com", area: "ELA", teacher: "Ms. Kim", calendar: "Traditional", receivedAt: "2027-01-18T13:18:00Z", qualified: null, permission: null },
  { firstName: "Aiden", lastName: "Kowalski", grade: "2nd", studentId: "1054773", parent: "Ewa Kowalski", email: "ewa.kowalski@example.com", area: "Math", teacher: "Ms. Lopez", calendar: "Track 3", receivedAt: "2027-01-19T15:37:00Z", qualified: null, permission: null },
  { firstName: "Nia", lastName: "Robinson", grade: "7th", studentId: "1055021", parent: "Darnell Robinson", email: "darnell.robinson@example.com", area: "ELA", teacher: "Ms. Grant", calendar: "Traditional", receivedAt: "2027-01-20T12:11:00Z", qualified: "yes", permission: null, placement: "Grade 7 ELA — Ms. Grant" },
  { firstName: "Lucas", lastName: "Petrov", grade: "5th", studentId: "1055338", parent: "Irina Petrov", email: "irina.petrov@example.com", area: "Math", teacher: "Mr. Alvarez", calendar: "Traditional", receivedAt: "2027-01-21T18:29:00Z", qualified: null, permission: null },
  { firstName: "Hannah", lastName: "Osei", grade: "4th", studentId: "1055904", parent: "Kwame Osei", email: "kwame.osei@example.com", area: "ELA", teacher: "Ms. Patterson", calendar: "Traditional", receivedAt: "2027-01-25T14:50:00Z", qualified: null, permission: null },

  // ---- Other schools, for comparing the grid across schools ----------------
  { firstName: "Leah", lastName: "Whitaker", grade: "3rd", studentId: "1060114", parent: "Megan Whitaker", email: "megan.whitaker@example.com", area: "Math", teacher: "Ms. Holloway", calendar: "Traditional", receivedAt: "2027-01-06T13:35:00Z", qualified: "yes", permission: "yes", placement: "Grade 3 Math — Ms. Holloway", school: "Davis Drive Elementary School" },
  { firstName: "Tomas", lastName: "Alvarez", grade: "5th", studentId: "1060487", parent: "Elena Alvarez", email: "elena.alvarez@example.com", area: "ELA", teacher: "Mr. Pruitt", calendar: "Track 1", receivedAt: "2027-01-08T16:12:00Z", qualified: null, permission: null, school: "Davis Drive Elementary School" },
  { firstName: "Nora", lastName: "Sandoval", grade: "2nd", studentId: "1061029", parent: "Diego Sandoval", email: "diego.sandoval@example.com", area: "Math", teacher: "Ms. Frazier", calendar: "Traditional", receivedAt: "2027-01-09T12:48:00Z", qualified: "no", permission: null, notes: "Parent withdrew the request before testing.", school: "Cedar Fork Elementary School" },
  { firstName: "Elias", lastName: "Brandt", grade: "6th", studentId: "1061533", parent: "Sabine Brandt", email: "sabine.brandt@example.com", area: "Math", teacher: "Mr. Hollis", calendar: "Traditional", receivedAt: "2027-01-12T14:05:00Z", qualified: "yes", permission: null, placement: "Grade 6 Math — Mr. Hollis", school: "Wake Forest Middle School" },
  { firstName: "Amelia", lastName: "Cortez", grade: "4th", studentId: "1062076", parent: "Rosa Cortez", email: "rosa.cortez@example.com", area: "ELA", teacher: "Ms. Delgado", calendar: "Track 2", receivedAt: "2027-01-15T15:22:00Z", qualified: null, permission: null, school: "Wake Forest Elementary School" },
  { firstName: "Jonah", lastName: "Pruitt", grade: "7th", studentId: "1062540", parent: "Carla Pruitt", email: "carla.pruitt@example.com", area: "ELA", teacher: "Ms. Okafor", calendar: "Traditional", receivedAt: "2027-01-18T11:57:00Z", qualified: "yes", permission: "yes", placement: "Grade 7 ELA — Ms. Okafor", school: "Wake Forest Middle School" },
  { firstName: "Riley", lastName: "Nakamura", grade: "1st", studentId: "1063008", parent: "Ken Nakamura", email: "ken.nakamura@example.com", area: "Math", teacher: "Ms. Whitfield", calendar: "Modified", receivedAt: "2027-01-20T17:40:00Z", qualified: null, permission: null, school: "Holly Springs Elementary School" },
  { firstName: "Destiny", lastName: "Coleman", grade: "5th", studentId: "1063455", parent: "Alicia Coleman", email: "alicia.coleman@example.com", area: "Math", teacher: "Mr. Simms", calendar: "Traditional", receivedAt: "2027-01-21T13:14:00Z", qualified: null, permission: null, school: "Holly Springs Elementary School" },
  { firstName: "Omar", lastName: "Haddad", grade: "6th", studentId: "1063921", parent: "Layla Haddad", email: "layla.haddad@example.com", area: "ELA", teacher: "Ms. Barrett", calendar: "Traditional", receivedAt: "2027-01-24T19:03:00Z", qualified: null, permission: null, school: "Apex Friendship Middle School" },
  { firstName: "Clara", lastName: "Bishop", grade: "3rd", studentId: "1064410", parent: "Nathan Bishop", email: "nathan.bishop@example.com", area: "ELA", teacher: "Ms. Reyes", calendar: "Track 3", receivedAt: "2027-01-27T15:26:00Z", qualified: null, permission: null, school: "Herbert Akins Road Elementary School" }
];

export async function seedDemoData(): Promise<{ created: number; skipped: number; missingSchools: string[] }> {
  const schools = await query<{ id: number; name: string }>(
    `SELECT id, name FROM dbo.schools WHERE is_active = 1`
  );
  const byName = new Map(schools.recordset.map((s) => [s.name, s]));
  const apex = byName.get("Apex Elementary School");
  if (!apex) throw new Error("Apex Elementary School is not in the schools table; run seed:schools first.");

  const admin = await query<{ id: number }>(
    `SELECT TOP 1 id FROM dbo.users WHERE role = 'ssa_admin' AND status = 'active'`
  );
  const adminId = admin.recordset[0]?.id ?? null;

  let created = 0;
  let skipped = 0;
  const missingSchools: string[] = [];

  for (const sample of SAMPLES) {
    // Idempotent per sample: a re-run only adds the rows that are missing.
    const existing = await query<{ n: number }>(
      `SELECT COUNT(*) AS n FROM dbo.submissions WHERE email = @email AND deleted_at IS NULL`,
      { email: sample.email }
    );
    if ((existing.recordset[0]?.n ?? 0) > 0) {
      skipped += 1;
      continue;
    }

    const school = sample.school ? byName.get(sample.school) : apex;
    if (!school) {
      missingSchools.push(sample.school ?? "Apex Elementary School");
      skipped += 1;
      continue;
    }

    const result = await createSubmission(
      {
        email: sample.email,
        parentName: sample.parent,
        schoolName: school.name,
        calendarType: sample.calendar,
        schoolLevel: Number.parseInt(sample.grade, 10) >= 6 ? "Middle School (6th grade - 7th Grade)" : "Elementary school (Kindergarten - 5th grade)",
        studentFirstName: sample.firstName,
        studentLastName: sample.lastName,
        studentId: sample.studentId,
        studentGradeLevel: sample.grade,
        homeroomTeacher: sample.teacher,
        requestArea: sample.area
      },
      {
        source: "manual",
        createdByUserId: adminId,
        schoolId: school.id,
        schoolMatchMethod: "manual",
        schoolNameRaw: school.name,
        receivedAt: new Date(sample.receivedAt),
        recordMode: "test"
      }
    );

    if (sample.qualified || sample.permission || sample.placement || sample.notes) {
      await query(
        `
        UPDATE dbo.submissions
        SET qualified = @qualified,
            qualified_at = CASE WHEN @qualified IS NULL THEN NULL ELSE SYSUTCDATETIME() END,
            qualified_by_user_id = CASE WHEN @qualified IS NULL THEN NULL ELSE @userId END,
            parent_permission = @permission,
            current_placement = @placement,
            additional_information = @notes,
            updated_at = SYSUTCDATETIME()
        WHERE id = @id
        `,
        {
          id: result.id,
          qualified: sample.qualified,
          permission: sample.permission,
          placement: sample.placement ?? null,
          notes: sample.notes ?? null,
          userId: adminId
        }
      );
    }
    created += 1;
  }
  return { created, skipped, missingSchools };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  seedDemoData()
    .then((result) => {
      if (result.missingSchools.length > 0) {
        logger.warn({ missingSchools: result.missingSchools }, "Some sample schools are not in the schools table");
      }
      logger.info(result, "Demo submissions seeded");
    })
    .catch((err) => {
      logger.error({ err }, "Demo seed failed");
      process.exitCode = 1;
    })
    .finally(() => closePool());
}
