import {
	copyFileSync,
	existsSync,
	mkdtempSync,
	readFileSync,
	rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
	parseSyncClassSessionsArgs,
	runSyncClassSessionsCli,
} from "../../scripts/sync-class-sessions-prod";
import * as schema from "../schema/index";
import {
	applySyncClassSessionsPlan,
	auditClassSessions,
	buildSyncClassSessionsPlan,
	createLibsqlVocabPromoteRunner,
	formatClassSessionsAuditReport,
	formatSyncClassSessionsPlanPreview,
	verifySyncedClassSessions,
} from "./sync-class-sessions";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../migrations", import.meta.url).href,
);

// Schedule: Mon (0), Wed (2), Fri (4), 19:00-20:00 VN (60m)
const MWF_SCHEDULE = JSON.stringify({
	days: [0, 2, 4],
	start: "19:00",
	end: "20:00",
});

// 2026-12-09 (Wed) 20:00 VN = 2026-12-09T13:00:00Z
const AS_OF_DEC_09_END_MS = Date.parse("2026-12-09T20:00:00+07:00");

let templateDir = "";
let templateDbPath = "";

async function openMigratedDb(dbPath: string) {
	copyFileSync(templateDbPath, dbPath);
	const client = createClient({ url: `file:${dbPath}` });
	await client.execute("PRAGMA foreign_keys = ON;");
	const db = drizzle(client, { schema });
	return { client, db };
}

function splitRollbackSql(sqlText: string): string[] {
	return sqlText
		.split(/;\s*\n/)
		.map((chunk) =>
			chunk
				.split("\n")
				.filter((line) => !line.trim().startsWith("--"))
				.join("\n")
				.trim(),
		)
		.filter((stmt) => stmt.length > 0);
}

describe("sync-class-sessions pipeline", () => {
	const tmpDirs: string[] = [];

	beforeAll(async () => {
		templateDir = mkdtempSync(join(tmpdir(), "sync-sessions-template-"));
		templateDbPath = join(templateDir, "template.sqlite");
		const client = createClient({ url: `file:${templateDbPath}` });
		try {
			const db = drizzle(client, { schema });
			await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
		} finally {
			client.close();
		}
	}, 30_000);

	afterAll(() => {
		if (templateDir) {
			rmSync(templateDir, { recursive: true, force: true });
		}
	});

	function makeTempDir(): string {
		const dir = mkdtempSync(join(tmpdir(), "sync-sessions-test-"));
		tmpDirs.push(dir);
		return dir;
	}

	afterEach(() => {
		for (const dir of tmpDirs.splice(0, tmpDirs.length)) {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	async function seedOrgAndUsers(db: ReturnType<typeof drizzle>) {
		await db.insert(schema.organization).values({
			id: "org-sync-1",
			name: "Example Academy",
		});
		await db.insert(schema.user).values({
			id: "usr-sync-teacher",
			name: "Example Teacher",
			email: "teacher@example.test",
			emailVerified: true,
			role: "teacher",
		});
		await db.insert(schema.membership).values({
			id: "mem-sync-1",
			userId: "usr-sync-teacher",
			orgId: "org-sync-1",
			role: "owner",
		});
	}

	async function seedSyllabusTree(
		db: ReturnType<typeof drizzle>,
		opts: {
			id: string;
			classId: string | null;
			sourceTemplateId?: string | null;
			totalLessonsCol?: number;
			lessonCount: number;
			statuses?: string[];
		},
	) {
		await db.insert(schema.syllabus).values({
			id: opts.id,
			orgId: "org-sync-1",
			name: `Syllabus ${opts.id}`,
			level: "B1",
			type: "communication",
			skills: "[]",
			description: "Synthetic syllabus",
			totalLessons: opts.totalLessonsCol ?? opts.lessonCount,
			classId: opts.classId,
			sourceTemplateId: opts.sourceTemplateId ?? null,
		});
		if (opts.lessonCount > 0) {
			await db.insert(schema.syllabusModule).values([
				{
					id: `${opts.id}-mod-1`,
					orgId: "org-sync-1",
					syllabusId: opts.id,
					title: "Module 1",
					position: 0,
				},
				{
					id: `${opts.id}-mod-2`,
					orgId: "org-sync-1",
					syllabusId: opts.id,
					title: "Module 2",
					position: 1,
				},
			]);
			const split = Math.max(1, Math.ceil(opts.lessonCount / 2));
			const rows: Array<typeof schema.syllabusLesson.$inferInsert> = [];
			for (let i = 0; i < opts.lessonCount; i++) {
				const inFirst = i < split;
				rows.push({
					id: `${opts.id}-les-${String(i + 1).padStart(2, "0")}`,
					orgId: "org-sync-1",
					moduleId: inFirst ? `${opts.id}-mod-1` : `${opts.id}-mod-2`,
					title: `Lesson ${i + 1}`,
					objectives: "",
					materials: "",
					kind: "lesson",
					status: opts.statuses?.[i] ?? "upcoming",
					position: inFirst ? i : i - split,
				});
			}
			await db.insert(schema.syllabusLesson).values(rows);
		}
	}

	async function seedBaseClass(
		db: ReturnType<typeof drizzle>,
		opts?: {
			id?: string;
			name?: string;
			schedulingMode?: string;
			schedule?: string;
			startDate?: string;
			sessionsTotal?: number;
			syllabusId?: string | null;
			copyLessonCount?: number;
			copyTotalLessonsCol?: number;
			copyStatuses?: string[];
		},
	) {
		await seedOrgAndUsers(db);
		const classId = opts?.id ?? "cls-sync-1";
		const copyId = `sy-copy-${classId}`;

		// Shared template — must NEVER be touched
		await seedSyllabusTree(db, {
			id: "tpl-shared-1",
			classId: null,
			lessonCount: 4,
			statuses: ["upcoming", "upcoming", "upcoming", "upcoming"],
		});

		await db.insert(schema.classTable).values([
			{
				id: classId,
				orgId: "org-sync-1",
				name: opts?.name ?? "Demo Ongoing Class",
				type: "communication",
				level: "B1",
				mode: "Online",
				status: "active",
				schedulingMode: opts?.schedulingMode ?? "auto",
				schedule: opts?.schedule ?? MWF_SCHEDULE,
				startDate: opts?.startDate ?? "2026-12-07",
				sessionsTotal: opts?.sessionsTotal ?? 4,
				sessionsDone: 1,
				syllabusId: null,
			},
			{
				id: "cls-sibling-1",
				orgId: "org-sync-1",
				name: "Sibling Untouched Class",
				type: "communication",
				level: "B1",
				mode: "Online",
				status: "active",
				schedulingMode: "auto",
				schedule: MWF_SCHEDULE,
				startDate: "2026-12-07",
				sessionsTotal: 2,
				sessionsDone: 0,
				syllabusId: null,
			},
		]);

		const copyCount = opts?.copyLessonCount ?? 4;
		if (copyCount >= 0) {
			await seedSyllabusTree(db, {
				id: copyId,
				classId,
				sourceTemplateId: "tpl-shared-1",
				totalLessonsCol: opts?.copyTotalLessonsCol ?? 99,
				lessonCount: copyCount,
				statuses: opts?.copyStatuses,
			});
			if (opts?.syllabusId !== null) {
				await db
					.update(schema.classTable)
					.set({ syllabusId: opts?.syllabusId ?? copyId })
					.where(eq(schema.classTable.id, classId));
			}
		}

		await db.insert(schema.student).values([
			{ id: "stu-sync-1", orgId: "org-sync-1", name: "Alice Student" },
			{ id: "stu-sync-2", orgId: "org-sync-1", name: "Bob Student" },
			{ id: "stu-sync-inv", orgId: "org-sync-1", name: "Carol Invited" },
			{ id: "stu-sync-rem", orgId: "org-sync-1", name: "Dave Removed" },
		]);

		await db.insert(schema.enrollment).values([
			{
				id: "enr-active-1",
				orgId: "org-sync-1",
				classId,
				studentId: "stu-sync-1",
				status: "active",
				createdAt: new Date(1_000),
			},
			{
				id: "enr-active-2",
				orgId: "org-sync-1",
				classId,
				studentId: "stu-sync-2",
				status: "active",
				createdAt: new Date(2_000),
			},
			{
				id: "enr-invited-1",
				orgId: "org-sync-1",
				classId,
				studentId: "stu-sync-inv",
				status: "invited",
				createdAt: new Date(3_000),
			},
			{
				id: "enr-removed-1",
				orgId: "org-sync-1",
				classId,
				studentId: "stu-sync-rem",
				status: "removed",
				removedAt: new Date(4_000),
				createdAt: new Date(500),
			},
		]);

		await db.insert(schema.sessionPackage).values([
			{
				id: "pkg-active-1",
				orgId: "org-sync-1",
				studentId: "stu-sync-1",
				enrollmentId: "enr-active-1",
				total: 99,
				price: 1_000_000,
			},
			{
				id: "pkg-active-2",
				orgId: "org-sync-1",
				studentId: "stu-sync-2",
				enrollmentId: "enr-active-2",
				total: 99,
				price: 1_000_000,
			},
			{
				id: "pkg-removed-1",
				orgId: "org-sync-1",
				studentId: "stu-sync-rem",
				enrollmentId: "enr-removed-1",
				total: 7,
				price: 500_000,
			},
		]);

		await db.insert(schema.invoice).values({
			id: "inv-sync-1",
			orgId: "org-sync-1",
			studentId: "stu-sync-1",
			enrollmentId: "enr-active-1",
			amount: 1_000_000,
			status: "paid",
			paidAmount: 1_000_000,
		});
		await db.insert(schema.paymentTransaction).values({
			id: "txn-sync-1",
			orgId: "org-sync-1",
			provider: "manual",
			providerTxnId: "txn-ref-001",
			amount: 1_000_000,
			invoiceId: "inv-sync-1",
			matchStatus: "matched",
		});

		// Historical removed-enrollment lesson (must NEVER be touched!)
		await db.insert(schema.lesson).values({
			id: "les-rem-1",
			orgId: "org-sync-1",
			classId,
			enrollmentId: "enr-removed-1",
			day: 1,
			time: "19:00",
			dur: 60,
			date: "2026-12-07",
			status: "upcoming",
			topic: "Legacy removed row",
		});

		return { classId, copyId };
	}

	it("parses CLI args and enforces production safety gates", () => {
		expect(() => parseSyncClassSessionsArgs([])).toThrow(/transport/i);
		expect(() =>
			parseSyncClassSessionsArgs([
				"--d1",
				"--file",
				"/tmp/a.db",
				"--class-id",
				"cls-1",
			]),
		).toThrow(/Cannot combine --d1 with --file/);
		expect(() => parseSyncClassSessionsArgs(["--file", "/tmp/a.db"])).toThrow(
			/target class/i,
		);
		expect(() =>
			parseSyncClassSessionsArgs([
				"--file",
				"/tmp/a.db",
				"--class-id",
				"cls-1",
				"--as-of-ms",
				"1700000000000",
				"--today",
				"2026-12-09",
			]),
		).toThrow(/Cannot combine --as-of-ms with --today/);
		expect(() =>
			parseSyncClassSessionsArgs([
				"--file",
				"/tmp/a.db",
				"--class-id",
				"cls-1",
				"--today",
				"2026-02-30",
			]),
		).toThrow(/Invalid --today/);
		expect(() =>
			parseSyncClassSessionsArgs([
				"--file",
				"/tmp/a.db",
				"--class-id",
				"cls-1",
				"--as-of-ms",
				"-1",
			]),
		).toThrow(/Invalid --as-of-ms/);
		expect(() =>
			parseSyncClassSessionsArgs([
				"--d1",
				"--d1-stage",
				"prod",
				"--mode",
				"apply",
				"--class-id",
				"cls-1",
			]),
		).toThrow(/--allow-prod/);
		expect(() =>
			parseSyncClassSessionsArgs([
				"--d1",
				"--d1-stage",
				"prod",
				"--mode",
				"apply",
				"--allow-prod",
				"--confirm-prod",
				"staging",
				"--class-id",
				"cls-1",
			]),
		).toThrow(/--confirm-prod prod/);

		const parsed = parseSyncClassSessionsArgs([
			"--d1",
			"--d1-stage",
			"prod",
			"--mode",
			"apply",
			"--allow-prod",
			"--confirm-prod",
			"prod",
			"--class-id",
			"cls-1",
			"--no-mark-past-completed",
			"--no-sync-syllabus-status",
			"--public-logs",
		]);
		expect(parsed.mode).toBe("apply");
		expect(parsed.markPastCompleted).toBe(false);
		expect(parsed.syncSyllabusStatus).toBe(false);
		expect(parsed.publicLogs).toBe(true);
	});

	it("fails closed on missing copy, 0/>52 lessons, manual mode, class_session, undated lessons, invalid schedule/startDate", async () => {
		const dir = makeTempDir();
		const { client, db } = await openMigratedDb(join(dir, "guards.sqlite"));
		try {
			await seedOrgAndUsers(db);
			const runner = createLibsqlVocabPromoteRunner(client);

			// 1. Missing syllabus copy
			await db.insert(schema.classTable).values({
				id: "cls-no-copy",
				orgId: "org-sync-1",
				name: "No Copy",
				schedulingMode: "auto",
				schedule: MWF_SCHEDULE,
				startDate: "2026-12-07",
			});
			const auditNoCopy = await auditClassSessions(runner, {
				targetOrgId: "org-sync-1",
				classId: "cls-no-copy",
				asOfMs: AS_OF_DEC_09_END_MS,
			});
			expect(() => buildSyncClassSessionsPlan(auditNoCopy)).toThrow(
				/syllabus copy/i,
			);

			// 2. 0 lessons
			await seedSyllabusTree(db, {
				id: "sy-zero",
				classId: "cls-no-copy",
				lessonCount: 0,
			});
			const auditZero = await auditClassSessions(runner, {
				targetOrgId: "org-sync-1",
				classId: "cls-no-copy",
				asOfMs: AS_OF_DEC_09_END_MS,
			});
			expect(() => buildSyncClassSessionsPlan(auditZero)).toThrow(
				/between 1 and 52/i,
			);

			// 3. 53 lessons (> 52)
			await db.insert(schema.classTable).values({
				id: "cls-53",
				orgId: "org-sync-1",
				name: "Too Many",
				schedulingMode: "auto",
				schedule: MWF_SCHEDULE,
				startDate: "2026-12-07",
			});
			await seedSyllabusTree(db, {
				id: "sy-53",
				classId: "cls-53",
				lessonCount: 53,
			});
			const audit53 = await auditClassSessions(runner, {
				targetOrgId: "org-sync-1",
				classId: "cls-53",
				asOfMs: AS_OF_DEC_09_END_MS,
			});
			expect(() => buildSyncClassSessionsPlan(audit53)).toThrow(
				/between 1 and 52/i,
			);

			// 4. Manual scheduling_mode
			await db.insert(schema.classTable).values({
				id: "cls-manual",
				orgId: "org-sync-1",
				name: "Manual Class",
				schedulingMode: "manual",
				schedule: MWF_SCHEDULE,
				startDate: "2026-12-07",
			});
			await seedSyllabusTree(db, {
				id: "sy-manual",
				classId: "cls-manual",
				lessonCount: 4,
			});
			const auditManual = await auditClassSessions(runner, {
				targetOrgId: "org-sync-1",
				classId: "cls-manual",
				asOfMs: AS_OF_DEC_09_END_MS,
			});
			expect(() => buildSyncClassSessionsPlan(auditManual)).toThrow(/manual/i);

			// 5. class_session present
			await db.insert(schema.classTable).values({
				id: "cls-with-cs",
				orgId: "org-sync-1",
				name: "Has CS",
				schedulingMode: "auto",
				schedule: MWF_SCHEDULE,
				startDate: "2026-12-07",
			});
			await seedSyllabusTree(db, {
				id: "sy-with-cs",
				classId: "cls-with-cs",
				lessonCount: 4,
			});
			await db.insert(schema.classSession).values({
				id: "cs-1",
				orgId: "org-sync-1",
				classId: "cls-with-cs",
				date: "2026-12-07",
				time: "19:00",
				dur: 60,
			});
			const auditCs = await auditClassSessions(runner, {
				targetOrgId: "org-sync-1",
				classId: "cls-with-cs",
				asOfMs: AS_OF_DEC_09_END_MS,
			});
			expect(() => buildSyncClassSessionsPlan(auditCs)).toThrow(
				/class_session/i,
			);

			// 6. Undated legacy lesson (date IS NULL)
			await db.insert(schema.classTable).values({
				id: "cls-undated",
				orgId: "org-sync-1",
				name: "Undated Class",
				schedulingMode: "auto",
				schedule: MWF_SCHEDULE,
				startDate: "2026-12-07",
			});
			await seedSyllabusTree(db, {
				id: "sy-undated",
				classId: "cls-undated",
				lessonCount: 4,
			});
			await db.insert(schema.student).values({
				id: "stu-u",
				orgId: "org-sync-1",
				name: "Undated Student",
			});
			await db.insert(schema.enrollment).values({
				id: "enr-u",
				orgId: "org-sync-1",
				classId: "cls-undated",
				studentId: "stu-u",
				status: "active",
			});
			await db.insert(schema.lesson).values({
				id: "les-u-null",
				orgId: "org-sync-1",
				classId: "cls-undated",
				enrollmentId: "enr-u",
				day: 1,
				time: "19:00",
				dur: 60,
				date: null,
				status: "upcoming",
			});
			const auditUndated = await auditClassSessions(runner, {
				targetOrgId: "org-sync-1",
				classId: "cls-undated",
				asOfMs: AS_OF_DEC_09_END_MS,
			});
			expect(() => buildSyncClassSessionsPlan(auditUndated)).toThrow(
				/NULL\/empty date/i,
			);

			// 7. Invalid schedule & start_date
			await db.insert(schema.classTable).values([
				{
					id: "cls-bad-sched",
					orgId: "org-sync-1",
					name: "Bad Sched",
					schedulingMode: "auto",
					schedule: "Mon & Wed 7pm",
					startDate: "2026-12-07",
				},
				{
					id: "cls-bad-date",
					orgId: "org-sync-1",
					name: "Bad Date",
					schedulingMode: "auto",
					schedule: MWF_SCHEDULE,
					startDate: "2026-02-30",
				},
			]);
			await seedSyllabusTree(db, {
				id: "sy-bad-sched",
				classId: "cls-bad-sched",
				lessonCount: 4,
			});
			await seedSyllabusTree(db, {
				id: "sy-bad-date",
				classId: "cls-bad-date",
				lessonCount: 4,
			});
			const auditBadSched = await auditClassSessions(runner, {
				targetOrgId: "org-sync-1",
				classId: "cls-bad-sched",
				asOfMs: AS_OF_DEC_09_END_MS,
			});
			expect(() => buildSyncClassSessionsPlan(auditBadSched)).toThrow(
				/class\.schedule/i,
			);
			const auditBadDate = await auditClassSessions(runner, {
				targetOrgId: "org-sync-1",
				classId: "cls-bad-date",
				asOfMs: AS_OF_DEC_09_END_MS,
			});
			expect(() => buildSyncClassSessionsPlan(auditBadDate)).toThrow(
				/class\.start_date/i,
			);
		} finally {
			client.close();
		}
	});

	it("expands sessions with shift & cancel holidays, marks past upcoming completed, populates Zoom URL, preserves removed/invoice/template, and rolls back bit-for-bit", async () => {
		const dir = makeTempDir();
		const dbPath = join(dir, "expand.sqlite");
		const dumpPrefix = join(dir, "expand-backup");
		const { client, db } = await openMigratedDb(dbPath);
		try {
			const { classId, copyId } = await seedBaseClass(db, {
				sessionsTotal: 3,
				syllabusId: null, // intentionally broken pointer to test repair
				copyLessonCount: 6,
				copyTotalLessonsCol: 2,
				copyStatuses: [
					"done",
					"current",
					"upcoming",
					"upcoming",
					"upcoming",
					"upcoming",
				],
			});

			// Existing 3 teaching dates:
			// 2026-12-07 (Mon, past): enr1 completed, enr2 absent (excused) -> protected
			// 2026-12-09 (Wed, past at 20:00 VN): enr1 upcoming (no note), enr2 upcoming with attendance_note -> enr1 marked completed, enr2 untouched
			// 2026-12-11 (Fri, future): both upcoming
			await db.insert(schema.lesson).values([
				{
					id: "les-d07-e1",
					orgId: "org-sync-1",
					classId,
					enrollmentId: "enr-active-1",
					day: 1,
					time: "19:00",
					dur: 60,
					date: "2026-12-07",
					status: "completed",
					attendance: "present",
				},
				{
					id: "les-d07-e2",
					orgId: "org-sync-1",
					classId,
					enrollmentId: "enr-active-2",
					day: 1,
					time: "19:00",
					dur: 60,
					date: "2026-12-07",
					status: "absent",
					attendance: "excused",
				},
				{
					id: "les-d09-e1",
					orgId: "org-sync-1",
					classId,
					enrollmentId: "enr-active-1",
					day: 3,
					time: "19:00",
					dur: 60,
					date: "2026-12-09",
					status: "upcoming",
				},
				{
					id: "les-d09-e2",
					orgId: "org-sync-1",
					classId,
					enrollmentId: "enr-active-2",
					day: 3,
					time: "19:00",
					dur: 60,
					date: "2026-12-09",
					status: "upcoming",
					attendanceNote: "Pending make-up note",
				},
				{
					id: "les-d11-e1",
					orgId: "org-sync-1",
					classId,
					enrollmentId: "enr-active-1",
					day: 5,
					time: "19:00",
					dur: 60,
					date: "2026-12-11",
					status: "upcoming",
				},
				{
					id: "les-d11-e2",
					orgId: "org-sync-1",
					classId,
					enrollmentId: "enr-active-2",
					day: 5,
					time: "19:00",
					dur: 60,
					date: "2026-12-11",
					status: "upcoming",
				},
			]);

			// Expansion generates 3 new dates after 2026-12-11:
			// 2026-12-14 (Mon) -> shift holiday -> becomes holiday, makeup on 2026-12-21 (Mon)
			// 2026-12-16 (Wed) -> cancel holiday -> becomes cancelled
			// 2026-12-18 (Fri) -> normal upcoming teaching session (picks up Zoom join_url)
			await db.insert(schema.organizationHoliday).values([
				{
					id: "hol-shift-1",
					orgId: "org-sync-1",
					name: "Holiday Shift Test",
					fromDate: "2026-12-14",
					toDate: "2026-12-14",
					scope: "org",
					mode: "shift",
					createdByUserId: "usr-sync-teacher",
					createdAt: new Date(1_000),
				},
				{
					id: "hol-cancel-1",
					orgId: "org-sync-1",
					name: "Holiday Cancel Test",
					fromDate: "2026-12-16",
					toDate: "2026-12-16",
					scope: "classes",
					mode: "cancel",
					createdByUserId: "usr-sync-teacher",
					createdAt: new Date(2_000),
				},
			]);
			await db.insert(schema.organizationHolidayClass).values({
				id: "hol-cls-1",
				holidayId: "hol-cancel-1",
				classId,
			});

			// Pre-existing meetings: join_url should populate on 12-18 and 12-21, NOT on holiday 12-14 or cancelled 12-16
			await db.insert(schema.classSessionMeeting).values([
				{
					id: "mtg-d14",
					orgId: "org-sync-1",
					classId,
					date: "2026-12-14",
					joinUrl: "https://zoom.example.test/j/141414",
				},
				{
					id: "mtg-d16",
					orgId: "org-sync-1",
					classId,
					date: "2026-12-16",
					joinUrl: "https://zoom.example.test/j/161616",
				},
				{
					id: "mtg-d18",
					orgId: "org-sync-1",
					classId,
					date: "2026-12-18",
					joinUrl: "https://zoom.example.test/j/181818",
				},
				{
					id: "mtg-d21",
					orgId: "org-sync-1",
					classId,
					date: "2026-12-21",
					joinUrl: "https://zoom.example.test/j/212121",
				},
			]);

			const runner = createLibsqlVocabPromoteRunner(client);
			const before = await auditClassSessions(runner, {
				targetOrgId: "org-sync-1",
				classId,
				asOfMs: AS_OF_DEC_09_END_MS,
			});

			// CLI dry-run makes zero writes
			let dryOut = "";
			await runSyncClassSessionsCli(
				[
					"--file",
					dbPath,
					"--mode",
					"dry-run",
					"--class-id",
					classId,
					"--teacher-emails",
					"teacher@example.test",
					"--as-of-ms",
					String(AS_OF_DEC_09_END_MS),
					"--public-logs",
				],
				{
					writeStdout: (c) => {
						dryOut += c;
					},
				},
			);
			expect(dryOut).toContain("direction=expand, K_current=3 -> M=6");
			expect(dryOut).toContain("DRY-RUN plan preview complete");
			const afterDry = await auditClassSessions(runner, {
				targetOrgId: "org-sync-1",
				classId,
				asOfMs: AS_OF_DEC_09_END_MS,
			});
			expect(afterDry.stateHash).toBe(before.stateHash);

			// CLI apply
			let applyOut = "";
			await runSyncClassSessionsCli(
				[
					"--file",
					dbPath,
					"--mode",
					"apply",
					"--class-id",
					classId,
					"--teacher-emails",
					"teacher@example.test",
					"--as-of-ms",
					String(AS_OF_DEC_09_END_MS),
					"--dump",
					dumpPrefix,
					"--public-logs",
				],
				{
					writeStdout: (c) => {
						applyOut += c;
					},
				},
			);
			expect(applyOut).toContain("Verify: ok=true");
			expect(applyOut).toContain("removedUnchanged=true");
			expect(applyOut).toContain("invoiceUnchanged=true");
			expect(existsSync(`${dumpPrefix}-preimage.json`)).toBe(true);
			expect(existsSync(`${dumpPrefix}-rollback.sql`)).toBe(true);

			const after = await auditClassSessions(runner, {
				targetOrgId: "org-sync-1",
				classId,
				asOfMs: AS_OF_DEC_09_END_MS,
			});
			expect(after.classInfo.sessionsTotal).toBe(6);
			expect(after.classInfo.syllabusId).toBe(copyId);
			expect(after.syllabus?.totalLessons).toBe(6);
			expect(after.teachingDatesCount).toBe(6);

			// Past completion: enr1 marked completed (attendance NULL, completedAt set); enr2 kept upcoming because of attendance_note
			const d09e1 = after.lessons.find((l) => l.id === "les-d09-e1");
			const d09e2 = after.lessons.find((l) => l.id === "les-d09-e2");
			expect(d09e1?.status).toBe("completed");
			expect(d09e1?.attendance).toBeNull();
			expect(d09e1?.completedAt).toBe(AS_OF_DEC_09_END_MS);
			expect(d09e2?.status).toBe("upcoming");
			expect(d09e2?.attendanceNote).toBe("Pending make-up note");

			// Holiday shift & cancel rows created
			expect(after.holidaySessionShifts).toHaveLength(1);
			expect(after.holidaySessionShifts[0]?.originalDate).toBe("2026-12-14");
			expect(after.holidaySessionShifts[0]?.makeupDate).toBe("2026-12-21");
			expect(after.holidaySessionCancels).toHaveLength(1);
			expect(after.holidaySessionCancels[0]?.date).toBe("2026-12-16");

			// Zoom URLs populated ONLY on non-holiday, non-cancelled new sessions
			const d14 = after.activeLessons.filter((l) => l.date === "2026-12-14");
			const d16 = after.activeLessons.filter((l) => l.date === "2026-12-16");
			const d18 = after.activeLessons.filter((l) => l.date === "2026-12-18");
			const d21 = after.activeLessons.filter((l) => l.date === "2026-12-21");
			expect(d14.every((l) => l.status === "holiday" && l.zoom === "")).toBe(
				true,
			);
			expect(d16.every((l) => l.status === "cancelled" && l.zoom === "")).toBe(
				true,
			);
			expect(
				d18.every(
					(l) =>
						l.status === "upcoming" &&
						l.zoom === "https://zoom.example.test/j/181818",
				),
			).toBe(true);
			expect(
				d21.every(
					(l) =>
						l.status === "upcoming" &&
						l.zoom === "https://zoom.example.test/j/212121",
				),
			).toBe(true);

			// Only 2026-12-07 has ALL active enrollments settled -> doneCount = 1
			expect(after.flatLessons.map((f) => f.lesson.status)).toEqual([
				"done",
				"upcoming",
				"upcoming",
				"upcoming",
				"upcoming",
				"upcoming",
			]);

			// Session packages updated to 6 (holiday row excluded)
			const pkg1 = after.sessionPackages.find(
				(p) => p.enrollmentId === "enr-active-1",
			);
			const pkg2 = after.sessionPackages.find(
				(p) => p.enrollmentId === "enr-active-2",
			);
			const pkgRem = after.sessionPackages.find(
				(p) => p.enrollmentId === "enr-removed-1",
			);
			expect(pkg1?.total).toBe(6);
			expect(pkg2?.total).toBe(6);
			expect(pkgRem?.total).toBe(7); // removed untouched

			// Removed lesson, shared template, invoice untouched
			expect(after.removedLessonsHash).toBe(before.removedLessonsHash);
			expect(after.invoiceStateHash).toBe(before.invoiceStateHash);
			const tplRows = await runner.queryRows(
				"SELECT status FROM syllabus_lesson WHERE module_id LIKE 'tpl-shared-1%'",
			);
			expect(tplRows.every((r) => r.status === "upcoming")).toBe(true);

			// Rollback restores exact preimage stateHash
			const rollbackSql = readFileSync(`${dumpPrefix}-rollback.sql`, "utf8");
			for (const stmt of splitRollbackSql(rollbackSql)) {
				await client.execute(stmt);
			}
			const rolledBack = await auditClassSessions(runner, {
				targetOrgId: "org-sync-1",
				classId,
				asOfMs: AS_OF_DEC_09_END_MS,
			});
			expect(rolledBack.stateHash).toBe(before.stateHash);
		} finally {
			client.close();
		}
	});

	it("trims tail future dates, cleans single-hop holiday shift/cancel, preserves R2/external/expired recordings, warns on Zoom meeting IDs, and rolls back bit-for-bit", async () => {
		const dir = makeTempDir();
		const dbPath = join(dir, "trim.sqlite");
		const dumpPrefix = join(dir, "trim-backup");
		const { client, db } = await openMigratedDb(dbPath);
		try {
			const { classId } = await seedBaseClass(db, {
				sessionsTotal: 7,
				copyLessonCount: 2,
				copyStatuses: ["upcoming", "upcoming"],
			});

			// Timeline:
			// 2026-12-07 (Mon, past): completed (protected)
			// 2026-12-11 (Fri, future): upcoming (trimmable #1 -> kept because M=2)
			// 2026-12-14 (Mon, future): holiday shifted to 2026-12-23 (tail holiday -> deleted)
			// 2026-12-16 (Wed, future): upcoming (trimmed) -> R2 recording preserved
			// 2026-12-18 (Fri, future): upcoming (trimmed) -> external URL recording preserved
			// 2026-12-21 (Mon, future): upcoming (trimmed) -> expired recording preserved
			// 2026-12-23 (Wed, future): upcoming makeup of 12-14 (trimmed) -> non-recording meeting deleted + Zoom warning
			// 2026-12-25 (Fri, future): cancelled via holiday_session_cancel (trimmed)
			await db.insert(schema.lesson).values([
				{
					id: "t-d07-e1",
					orgId: "org-sync-1",
					classId,
					enrollmentId: "enr-active-1",
					day: 1,
					time: "19:00",
					dur: 60,
					date: "2026-12-07",
					status: "completed",
				},
				{
					id: "t-d07-e2",
					orgId: "org-sync-1",
					classId,
					enrollmentId: "enr-active-2",
					day: 1,
					time: "19:00",
					dur: 60,
					date: "2026-12-07",
					status: "completed",
				},
				{
					id: "t-d11-e1",
					orgId: "org-sync-1",
					classId,
					enrollmentId: "enr-active-1",
					day: 5,
					time: "19:00",
					dur: 60,
					date: "2026-12-11",
					status: "upcoming",
				},
				{
					id: "t-d11-e2",
					orgId: "org-sync-1",
					classId,
					enrollmentId: "enr-active-2",
					day: 5,
					time: "19:00",
					dur: 60,
					date: "2026-12-11",
					status: "upcoming",
				},
				{
					id: "t-d14-e1",
					orgId: "org-sync-1",
					classId,
					enrollmentId: "enr-active-1",
					day: 1,
					time: "19:00",
					dur: 60,
					date: "2026-12-14",
					status: "holiday",
				},
				{
					id: "t-d14-e2",
					orgId: "org-sync-1",
					classId,
					enrollmentId: "enr-active-2",
					day: 1,
					time: "19:00",
					dur: 60,
					date: "2026-12-14",
					status: "holiday",
				},
				{
					id: "t-d16-e1",
					orgId: "org-sync-1",
					classId,
					enrollmentId: "enr-active-1",
					day: 3,
					time: "19:00",
					dur: 60,
					date: "2026-12-16",
					status: "upcoming",
				},
				{
					id: "t-d16-e2",
					orgId: "org-sync-1",
					classId,
					enrollmentId: "enr-active-2",
					day: 3,
					time: "19:00",
					dur: 60,
					date: "2026-12-16",
					status: "upcoming",
				},
				{
					id: "t-d18-e1",
					orgId: "org-sync-1",
					classId,
					enrollmentId: "enr-active-1",
					day: 5,
					time: "19:00",
					dur: 60,
					date: "2026-12-18",
					status: "upcoming",
				},
				{
					id: "t-d18-e2",
					orgId: "org-sync-1",
					classId,
					enrollmentId: "enr-active-2",
					day: 5,
					time: "19:00",
					dur: 60,
					date: "2026-12-18",
					status: "upcoming",
				},
				{
					id: "t-d21-e1",
					orgId: "org-sync-1",
					classId,
					enrollmentId: "enr-active-1",
					day: 1,
					time: "19:00",
					dur: 60,
					date: "2026-12-21",
					status: "upcoming",
				},
				{
					id: "t-d21-e2",
					orgId: "org-sync-1",
					classId,
					enrollmentId: "enr-active-2",
					day: 1,
					time: "19:00",
					dur: 60,
					date: "2026-12-21",
					status: "upcoming",
				},
				{
					id: "t-d23-e1",
					orgId: "org-sync-1",
					classId,
					enrollmentId: "enr-active-1",
					day: 3,
					time: "19:00",
					dur: 60,
					date: "2026-12-23",
					status: "upcoming",
				},
				{
					id: "t-d23-e2",
					orgId: "org-sync-1",
					classId,
					enrollmentId: "enr-active-2",
					day: 3,
					time: "19:00",
					dur: 60,
					date: "2026-12-23",
					status: "upcoming",
				},
				{
					id: "t-d25-e1",
					orgId: "org-sync-1",
					classId,
					enrollmentId: "enr-active-1",
					day: 5,
					time: "19:00",
					dur: 60,
					date: "2026-12-25",
					status: "upcoming",
				},
				{
					id: "t-d25-e2",
					orgId: "org-sync-1",
					classId,
					enrollmentId: "enr-active-2",
					day: 5,
					time: "19:00",
					dur: 60,
					date: "2026-12-25",
					status: "upcoming",
				},
			]);

			await db.insert(schema.organizationHoliday).values({
				id: "hol-trim-1",
				orgId: "org-sync-1",
				name: "Trim Holiday",
				fromDate: "2026-12-14",
				toDate: "2026-12-14",
				scope: "org",
				mode: "shift",
				createdByUserId: "usr-sync-teacher",
			});
			await db.insert(schema.holidaySessionShift).values({
				id: "hsh-trim-1",
				orgId: "org-sync-1",
				holidayId: "hol-trim-1",
				classId,
				originalDate: "2026-12-14",
				makeupDate: "2026-12-23",
			});
			await db.insert(schema.holidaySessionCancel).values({
				id: "hsc-trim-1",
				orgId: "org-sync-1",
				holidayId: "hol-trim-1",
				classId,
				date: "2026-12-25",
			});

			await db.insert(schema.classSessionMeeting).values([
				{
					id: "mtg-rec-r2",
					orgId: "org-sync-1",
					classId,
					date: "2026-12-16",
					joinUrl: "https://zoom.example.test/j/rec-r2",
					zoomMeetingId: "999000111",
					scheduledStartMs: 100_000,
					scheduledEndMs: 200_000,
					recordingStorageKey: "org-sync-1/rec-16.mp4",
					recordingStatus: "ready",
					recordingZoomTrashNextRetryAt: new Date(300_000),
				},
				{
					id: "mtg-rec-ext",
					orgId: "org-sync-1",
					classId,
					date: "2026-12-18",
					joinUrl: "https://zoom.example.test/j/rec-ext",
					zoomMeetingId: "999000222",
					recordingUrl: "https://cdn.example.test/rec-18.mp4",
					recordingStatus: "ready",
				},
				{
					id: "mtg-rec-exp",
					orgId: "org-sync-1",
					classId,
					date: "2026-12-21",
					joinUrl: "https://zoom.example.test/j/rec-exp",
					zoomMeetingId: "999000333",
					recordingUrl: "",
					recordingStatus: "expired",
				},
				{
					id: "mtg-no-rec",
					orgId: "org-sync-1",
					classId,
					date: "2026-12-23",
					joinUrl: "https://zoom.example.test/j/no-rec",
					zoomMeetingId: "999000444",
					recordingUrl: "",
					recordingStatus: "none",
				},
			]);

			const runner = createLibsqlVocabPromoteRunner(client);
			const before = await auditClassSessions(runner, {
				targetOrgId: "org-sync-1",
				classId,
				asOfMs: AS_OF_DEC_09_END_MS,
			});

			let out = "";
			await runSyncClassSessionsCli(
				[
					"--file",
					dbPath,
					"--mode",
					"apply",
					"--class-id",
					classId,
					"--teacher-emails",
					"teacher@example.test",
					"--as-of-ms",
					String(AS_OF_DEC_09_END_MS),
					"--dump",
					dumpPrefix,
					"--public-logs",
				],
				{
					writeStdout: (c) => {
						out += c;
					},
				},
			);
			expect(out).toContain("direction=trim, K_current=7 -> M=2");
			expect(out).toContain("Verify: ok=true");
			expect(out).toContain("preservedRecordingsIntact=true");
			expect(out).toContain("WARNING manual Zoom cleanup needed");
			// Public logs must redact all Zoom meeting IDs, URLs, and R2 keys
			expect(out).not.toContain("999000444");
			expect(out).not.toContain("999000111");
			expect(out).not.toContain("zoom.example.test");
			expect(out).not.toContain("cdn.example.test");
			expect(out).not.toContain("org-sync-1/rec-16.mp4");

			const after = await auditClassSessions(runner, {
				targetOrgId: "org-sync-1",
				classId,
				asOfMs: AS_OF_DEC_09_END_MS,
			});
			expect(after.teachingDatesCount).toBe(2);
			expect(after.holidaySessionShifts).toHaveLength(0);
			expect(after.holidaySessionCancels).toHaveLength(0);
			// Non-recording meeting deleted; 3 recording meetings preserved with Zoom cleared
			expect(after.meetings.map((m) => m.id).sort()).toEqual([
				"mtg-rec-exp",
				"mtg-rec-ext",
				"mtg-rec-r2",
			]);
			const r2 = after.meetings.find((m) => m.id === "mtg-rec-r2");
			expect(r2?.recordingStorageKey).toBe("org-sync-1/rec-16.mp4");
			expect(r2?.joinUrl).toBe("");
			expect(r2?.zoomMeetingId).toBeNull();
			expect(r2?.scheduledStartMs).toBeNull();
			expect(r2?.recordingZoomTrashNextRetryAt).toBeNull();
			expect(r2?.recordingStatus).toBe("ready");
			const exp = after.meetings.find((m) => m.id === "mtg-rec-exp");
			expect(exp?.recordingStatus).toBe("expired");
			expect(exp?.zoomMeetingId).toBeNull();

			// Rollback SQL restores deleted lessons, shift, cancel, deleted meeting, and cleared recording Zoom metadata!
			const rollbackSql = readFileSync(`${dumpPrefix}-rollback.sql`, "utf8");
			for (const stmt of splitRollbackSql(rollbackSql)) {
				await client.execute(stmt);
			}
			const rolledBack = await auditClassSessions(runner, {
				targetOrgId: "org-sync-1",
				classId,
				asOfMs: AS_OF_DEC_09_END_MS,
			});
			expect(rolledBack.stateHash).toBe(before.stateHash);
			expect(rolledBack.meetings).toHaveLength(4);
			const r2Back = rolledBack.meetings.find((m) => m.id === "mtg-rec-r2");
			expect(r2Back?.zoomMeetingId).toBe("999000111");
			expect(r2Back?.joinUrl).toBe("https://zoom.example.test/j/rec-r2");
			expect(r2Back?.recordingZoomTrashNextRetryAt).toBe(300_000);
		} finally {
			client.close();
		}
	});

	it("protects attendance_absence_shift makeup date and fails closed on M < protected, assignment, material, and complex shift chain", async () => {
		const dir = makeTempDir();
		const { client, db } = await openMigratedDb(join(dir, "protect.sqlite"));
		try {
			const { classId } = await seedBaseClass(db, {
				sessionsTotal: 4,
				copyLessonCount: 1, // too small for protected dates
			});

			await db.insert(schema.lesson).values([
				{
					id: "p-d07-e1",
					orgId: "org-sync-1",
					classId,
					enrollmentId: "enr-active-1",
					day: 1,
					time: "19:00",
					dur: 60,
					date: "2026-12-07",
					status: "absent",
					attendance: "excused_shift",
				},
				{
					id: "p-d14-e1",
					orgId: "org-sync-1",
					classId,
					enrollmentId: "enr-active-1",
					day: 1,
					time: "19:00",
					dur: 60,
					date: "2026-12-14",
					status: "upcoming",
				},
				{
					id: "p-d16-e1",
					orgId: "org-sync-1",
					classId,
					enrollmentId: "enr-active-1",
					day: 3,
					time: "19:00",
					dur: 60,
					date: "2026-12-16",
					status: "upcoming",
				},
				{
					id: "p-d18-e1",
					orgId: "org-sync-1",
					classId,
					enrollmentId: "enr-active-1",
					day: 5,
					time: "19:00",
					dur: 60,
					date: "2026-12-18",
					status: "upcoming",
				},
			]);
			await db.insert(schema.attendanceAbsenceShift).values({
				id: "aas-1",
				orgId: "org-sync-1",
				classId,
				enrollmentId: "enr-active-1",
				sourceLessonId: "p-d07-e1",
				makeupLessonId: "p-d18-e1",
				originalDate: "2026-12-07",
				makeupDate: "2026-12-18",
			});

			const runner = createLibsqlVocabPromoteRunner(client);
			// M=1 cannot fit protected 2026-12-18 (absence makeup) -- Wait: d07 is non-teaching because only enr1 is absent+excused_shift.
			// So teaching dates = d14 (trimmable), d16 (trimmable), d18 (protected by attendance_absence_shift).
			// With M=1, d18 is kept and d14/d16 are trimmed!
			const auditM1 = await auditClassSessions(runner, {
				targetOrgId: "org-sync-1",
				classId,
				todayISO: "2026-12-09",
			});
			const planKeepMakeup = buildSyncClassSessionsPlan(auditM1);
			expect(planKeepMakeup.protectedDates).toEqual(["2026-12-18"]);
			expect(planKeepMakeup.trimmedTeachingDates).toEqual([
				"2026-12-14",
				"2026-12-16",
			]);

			// Now add a second active lesson on 2026-12-14 marked completed -> 2 protected dates > M=1 -> FAIL CLOSED
			await db.insert(schema.lesson).values({
				id: "p-d14-e2",
				orgId: "org-sync-1",
				classId,
				enrollmentId: "enr-active-2",
				day: 1,
				time: "19:00",
				dur: 60,
				date: "2026-12-14",
				status: "completed",
			});
			const auditTooSmall = await auditClassSessions(runner, {
				targetOrgId: "org-sync-1",
				classId,
				todayISO: "2026-12-09",
			});
			expect(() => buildSyncClassSessionsPlan(auditTooSmall)).toThrow(
				/protectedDates=2/,
			);

			// Add 1 more syllabus lesson (M=2) and attach a class_assignment on trimmed 2026-12-16 -> FAIL CLOSED
			await db.insert(schema.syllabusLesson).values({
				id: "sy-copy-cls-sync-1-les-02",
				orgId: "org-sync-1",
				moduleId: "sy-copy-cls-sync-1-mod-1",
				title: "Lesson 2",
				position: 1,
			});
			await db.insert(schema.assignmentPrompt).values({
				id: "pr-1",
				orgId: "org-sync-1",
				task: "task1",
				genre: "essay",
				skill: "writing",
				title: "Prompt 1",
				prompt: "Synthetic prompt",
			});
			await db.insert(schema.classAssignment).values({
				id: "ca-trim-1",
				orgId: "org-sync-1",
				classId,
				promptId: "pr-1",
				title: "HW 1",
				due: "2026-12-20",
				sessionDate: "2026-12-16",
			});
			const auditAssign = await auditClassSessions(runner, {
				targetOrgId: "org-sync-1",
				classId,
				todayISO: "2026-12-09",
			});
			expect(() => buildSyncClassSessionsPlan(auditAssign)).toThrow(
				/class_assignment/,
			);

			// Remove assignment, add lesson_material on trimmed 2026-12-16 -> FAIL CLOSED
			await db
				.delete(schema.classAssignment)
				.where(eq(schema.classAssignment.id, "ca-trim-1"));
			await db.insert(schema.material).values({
				id: "mat-trim-1",
				orgId: "org-sync-1",
				title: "Handout",
				kind: "link",
				url: "https://example.test/doc",
				createdBy: "usr-sync-teacher",
			});
			await db.insert(schema.lessonMaterial).values({
				orgId: "org-sync-1",
				classId,
				date: "2026-12-16",
				materialId: "mat-trim-1",
				position: 0,
			});
			const auditMat = await auditClassSessions(runner, {
				targetOrgId: "org-sync-1",
				classId,
				todayISO: "2026-12-09",
			});
			expect(() => buildSyncClassSessionsPlan(auditMat)).toThrow(
				/lesson_material/,
			);

			// Remove material, add multi-hop holiday_session_shift chain (12-14 -> 12-16 -> 12-18) touching kept/protected 12-14 and 12-18 -> FAIL CLOSED
			await db.delete(schema.lessonMaterial);
			await db.insert(schema.organizationHoliday).values({
				id: "hol-chain",
				orgId: "org-sync-1",
				name: "Chain Holiday",
				fromDate: "2026-12-14",
				toDate: "2026-12-16",
				scope: "org",
				mode: "shift",
				createdByUserId: "usr-sync-teacher",
			});
			await db.insert(schema.holidaySessionShift).values([
				{
					id: "hsh-c1",
					orgId: "org-sync-1",
					holidayId: "hol-chain",
					classId,
					originalDate: "2026-12-14",
					makeupDate: "2026-12-16",
				},
				{
					id: "hsh-c2",
					orgId: "org-sync-1",
					holidayId: "hol-chain",
					classId,
					originalDate: "2026-12-16",
					makeupDate: "2026-12-18",
				},
			]);
			const auditChain = await auditClassSessions(runner, {
				targetOrgId: "org-sync-1",
				classId,
				todayISO: "2026-12-09",
			});
			expect(() => buildSyncClassSessionsPlan(auditChain)).toThrow(
				/complex overlapping holiday_session_shift chain/i,
			);
		} finally {
			client.close();
		}
	});

	it("handles M === K_current, cutoff boundaries, --no-mark-past-completed, --no-sync-syllabus-status, redaction, and TOCTOU hash mismatch", async () => {
		const dir = makeTempDir();
		const dbPath = join(dir, "misc.sqlite");
		const { client, db } = await openMigratedDb(dbPath);
		try {
			const { classId, copyId } = await seedBaseClass(db, {
				name: "Secret Alpha Class",
				sessionsTotal: 2,
				copyLessonCount: 2,
				copyStatuses: ["current", "upcoming"],
			});

			await db.insert(schema.lesson).values([
				{
					id: "m-d09-e1",
					orgId: "org-sync-1",
					classId,
					enrollmentId: "enr-active-1",
					day: 3,
					time: "19:00",
					dur: 60,
					date: "2026-12-09",
					status: "upcoming",
					zoom: "https://zoom.example.test/j/secret-zoom",
				},
				{
					id: "m-d11-e1",
					orgId: "org-sync-1",
					classId,
					enrollmentId: "enr-active-1",
					day: 5,
					time: "19:00",
					dur: 60,
					date: "2026-12-11",
					status: "upcoming",
				},
			]);

			const runner = createLibsqlVocabPromoteRunner(client);

			// 1ms BEFORE 20:00 VN on 2026-12-09 -> still future
			const auditBeforeEnd = await auditClassSessions(runner, {
				targetOrgId: "org-sync-1",
				classId,
				asOfMs: AS_OF_DEC_09_END_MS - 1,
			});
			const planBeforeEnd = buildSyncClassSessionsPlan(auditBeforeEnd);
			expect(planBeforeEnd.direction).toBe("keep");
			expect(planBeforeEnd.pastMarkedLessons).toHaveLength(0);

			// At exact 20:00 VN -> past!
			const auditAtEnd = await auditClassSessions(runner, {
				targetOrgId: "org-sync-1",
				classId,
				asOfMs: AS_OF_DEC_09_END_MS,
			});
			const planAtEnd = buildSyncClassSessionsPlan(auditAtEnd);
			expect(planAtEnd.pastMarkedLessons).toHaveLength(1);
			expect(planAtEnd.doneCount).toBe(1);

			// --today 2026-12-09 -> 2026-12-09 is NOT < 2026-12-09
			const auditToday = await auditClassSessions(runner, {
				targetOrgId: "org-sync-1",
				classId,
				todayISO: "2026-12-09",
			});
			const planToday = buildSyncClassSessionsPlan(auditToday);
			expect(planToday.pastMarkedLessons).toHaveLength(0);

			// --no-mark-past-completed and --no-sync-syllabus-status
			const planSkipFlags = buildSyncClassSessionsPlan(auditAtEnd, {
				markPastCompleted: false,
				syncSyllabusStatus: false,
			});
			expect(planSkipFlags.pastMarkedLessons).toHaveLength(0);
			expect(planSkipFlags.syllabusStatusChanges).toHaveLength(0);

			// Verify publicLogs redaction covers all sensitive IDs/emails/URLs while keeping [E1]
			let cliOut = "";
			await runSyncClassSessionsCli(
				[
					"--file",
					dbPath,
					"--mode",
					"dry-run",
					"--class",
					"Secret Alpha Class",
					"--teacher-emails",
					"teacher@example.test",
					"--as-of-ms",
					String(AS_OF_DEC_09_END_MS),
					"--public-logs",
				],
				{
					writeStdout: (c) => {
						cliOut += c;
					},
				},
			);
			const forbidden = [
				classId,
				"Secret Alpha Class",
				"org-sync-1",
				copyId,
				"tpl-shared-1",
				"enr-active-1",
				"stu-sync-1",
				"m-d09-e1",
				"https://zoom.example.test/j/secret-zoom",
				"teacher@example.test",
			];
			for (const secret of forbidden) {
				expect(cliOut).not.toContain(secret);
			}
			expect(cliOut).toContain("[E1]");

			// Audit/preview formatters directly also hide raw IDs under publicLogs=true
			const report = formatClassSessionsAuditReport(auditAtEnd, {
				publicLogs: true,
			});
			const preview = formatSyncClassSessionsPlanPreview(planAtEnd, {
				publicLogs: true,
			});
			expect(report).not.toContain(classId);
			expect(report).not.toContain("Secret Alpha Class");
			expect(preview).not.toContain("enr-active-1");
			expect(preview).toContain("[E1]");

			// TOCTOU mismatch check & single-use plan guard
			const planToctou = buildSyncClassSessionsPlan(auditAtEnd);
			await client.execute({
				sql: "UPDATE lesson SET topic = 'Concurrent edit' WHERE id = 'm-d11-e1'",
				args: [],
			});
			await expect(
				applySyncClassSessionsPlan(runner, planToctou),
			).rejects.toThrow(/Live preflight failed.*stateHash mismatch/i);
			await expect(
				applySyncClassSessionsPlan(runner, planToctou),
			).rejects.toThrow(/already been consumed/i);

			// Fresh apply + verify with flags disabled still passes
			const freshAudit = await auditClassSessions(runner, {
				targetOrgId: "org-sync-1",
				classId,
				asOfMs: AS_OF_DEC_09_END_MS,
			});
			const freshPlan = buildSyncClassSessionsPlan(freshAudit, {
				markPastCompleted: false,
				syncSyllabusStatus: false,
			});
			await applySyncClassSessionsPlan(runner, freshPlan);
			const verifyRes = await verifySyncedClassSessions(runner, freshPlan);
			expect(verifyRes.ok).toBe(true);
		} finally {
			client.close();
		}
	});
});
