import { pathToFileURL } from "node:url";
import { closePool, query } from "./pool.js";
import { logger } from "../config/logger.js";
import { createSubmission } from "../services/intake.js";

/**
 * Development-only sample data: 20 submissions for Apex Elementary across
 * Math and ELA, with a few outside the window, a duplicate pair, and a mix of
 * review states. Idempotent — skips everything when sample rows already exist.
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
  { firstName: "Hannah", lastName: "Osei", grade: "4th", studentId: "1055904", parent: "Kwame Osei", email: "kwame.osei@example.com", area: "ELA", teacher: "Ms. Patterson", calendar: "Traditional", receivedAt: "2027-01-25T14:50:00Z", qualified: null, permission: null }
];

export async function seedDemoData(): Promise<{ created: number; skipped: boolean }> {
  const existing = await query<{ n: number }>(
    `SELECT COUNT(*) AS n FROM dbo.submissions WHERE source = 'manual' AND email LIKE '%@example.com'`
  );
  if ((existing.recordset[0]?.n ?? 0) > 0) {
    return { created: 0, skipped: true };
  }

  const school = await query<{ id: number; name: string }>(
    `SELECT id, name FROM dbo.schools WHERE name_normalized = 'apex elementary'`
  );
  const apex = school.recordset[0];
  if (!apex) throw new Error("Apex Elementary School is not in the schools table; run seed:schools first.");

  const admin = await query<{ id: number }>(
    `SELECT TOP 1 id FROM dbo.users WHERE role = 'ssa_admin' AND status = 'active'`
  );
  const adminId = admin.recordset[0]?.id ?? null;

  let created = 0;
  for (const sample of SAMPLES) {
    const result = await createSubmission(
      {
        email: sample.email,
        parentName: sample.parent,
        schoolName: apex.name,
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
        schoolId: apex.id,
        schoolMatchMethod: "manual",
        schoolNameRaw: apex.name,
        receivedAt: new Date(sample.receivedAt)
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
  return { created, skipped: false };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  seedDemoData()
    .then((result) => logger.info({ ...result, school: "Apex Elementary School" }, "Demo submissions seeded"))
    .catch((err) => {
      logger.error({ err }, "Demo seed failed");
      process.exitCode = 1;
    })
    .finally(() => closePool());
}
