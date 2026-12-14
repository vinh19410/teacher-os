import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { vietnamDateTimeMs } from "@teacher-os/api/vietnam-date";
import { assignmentPrompt } from "@teacher-os/db/schema/assignment-prompt";
import { classTable } from "@teacher-os/db/schema/class";
import {
	classAssignment,
	classAssignmentTarget,
} from "@teacher-os/db/schema/class-assignment";
import { enrollment } from "@teacher-os/db/schema/enrollment";
import * as schema from "@teacher-os/db/schema/index";
import { organization } from "@teacher-os/db/schema/organization";
import {
	organizationHoliday,
	organizationHolidayClass,
} from "@teacher-os/db/schema/organization-holiday";
import { quizAttempt } from "@teacher-os/db/schema/quiz-attempt";
import { student } from "@teacher-os/db/schema/student";
import {
	classStudyPack,
	libraryExercise,
	studyPack,
	studyPackItem,
} from "@teacher-os/db/schema/study-pack";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { beforeAll, describe, expect, test } from "vitest";
import type { Db } from "../app";
import {
	assignStudyPackToClass,
	backfillStudyPackTargetsForStudent,
	cancelClassStudyPack,
	computeStudyPackSchedule,
	loadClassStudyPacks,
	loadStudyPackAssignmentSubmissions,
} from "./study-pack-assign";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

describe("study-pack-assign (schedule, assign, cancel, backfill)", () => {
	let db: Db;

	beforeAll(async () => {
		const client = createClient({ url: "file::memory:" });
		await client.execute("PRAGMA foreign_keys = ON");
		const libsql = drizzle(client, { schema });
		await migrate(libsql, { migrationsFolder: MIGRATIONS_DIR });
		db = libsql as unknown as Db;

		await db.insert(organization).values({
			id: "org-assign-1",
			name: "Org Assign 1",
			createdAt: new Date(),
		});

		await db.insert(classTable).values([
			{
				id: "cls-assign-1",
				orgId: "org-assign-1",
				name: "IELTS 6.5",
				level: "6.5",
				type: "ielts",
				skills: '["reading","listening"]',
				mode: "Online",
				schedule: '{"days":[1,3,5],"start":"18:00","end":"20:00"}',
				sessionsTotal: 24,
				sessionsDone: 0,
				status: "active",
				startDate: "2026-11-01",
				notes: "",
			},
			{
				id: "cls-assign-other",
				orgId: "org-assign-1",
				name: "Other Class",
				level: "6.0",
				type: "ielts",
				skills: '["reading"]',
				mode: "Online",
				schedule: '{"days":[2,4],"start":"18:00","end":"20:00"}',
				sessionsTotal: 12,
				sessionsDone: 0,
				status: "active",
				startDate: "2026-11-01",
				notes: "",
			},
		]);

		await db.insert(student).values([
			{
				id: "stu-assign-1",
				orgId: "org-assign-1",
				name: "Student 1",
				phone: "0901111111",
				email: "stu1@assign.local",
				zalo: "",
				parentName: "",
				parentPhone: "",
			},
			{
				id: "stu-assign-late",
				orgId: "org-assign-1",
				name: "Student Late",
				phone: "0902222222",
				email: "stulate@assign.local",
				zalo: "",
				parentName: "",
				parentPhone: "",
			},
		]);

		await db.insert(enrollment).values([
			{
				id: "enr-assign-1",
				orgId: "org-assign-1",
				classId: "cls-assign-1",
				studentId: "stu-assign-1",
				status: "active",
			},
			{
				id: "enr-assign-late",
				orgId: "org-assign-1",
				classId: "cls-assign-1",
				studentId: "stu-assign-late",
				status: "invited",
			},
		]);

		// Org holiday on 2026-11-10..2026-11-11 (2 consecutive days)
		// Class-scoped holiday on 2026-11-13 for cls-assign-1
		// Class-scoped holiday on 2026-11-14 for cls-assign-other (should not affect cls-assign-1)
		await db.insert(organizationHoliday).values([
			{
				id: "hol-org-1",
				orgId: "org-assign-1",
				name: "Nghỉ toàn trung tâm",
				fromDate: "2026-11-10",
				toDate: "2026-11-11",
				scope: "org",
				mode: "shift",
				createdByUserId: "user-1",
			},
			{
				id: "hol-cls-1",
				orgId: "org-assign-1",
				name: "Nghỉ riêng lớp 1",
				fromDate: "2026-11-13",
				toDate: "2026-11-13",
				scope: "classes",
				mode: "shift",
				createdByUserId: "user-1",
			},
			{
				id: "hol-cls-other",
				orgId: "org-assign-1",
				name: "Nghỉ riêng lớp khác",
				fromDate: "2026-11-14",
				toDate: "2026-11-14",
				scope: "classes",
				mode: "shift",
				createdByUserId: "user-1",
			},
		]);

		await db.insert(organizationHolidayClass).values([
			{ id: "hc-1", holidayId: "hol-cls-1", classId: "cls-assign-1" },
			{ id: "hc-2", holidayId: "hol-cls-other", classId: "cls-assign-other" },
		]);

		await db.insert(assignmentPrompt).values({
			id: "pr-assign-g1",
			orgId: "org-assign-1",
			task: "task2",
			genre: "",
			skill: "grammar",
			part: "g1",
			type: "mcq",
			title: "Grammar Day 1",
			band: "6.5",
			source: "",
			prompt: "",
			questions: JSON.stringify([
				{
					stem: "She ____ to school every day.",
					opts: ["go", "goes", "going", "gone"],
					answer: "B",
					alts: "",
				},
			]),
			status: "ready",
		});

		await db.insert(libraryExercise).values([
			{
				id: "lex-assign-v1",
				skill: "vocabulary",
				part: "v1",
				type: "gap",
				title: "Vocabulary Day 2",
				band: "6.5",
				questions: JSON.stringify([
					{
						stem: "Climate ____ is a global challenge.",
						opts: null,
						answer: "change",
						alts: "",
					},
				]),
				status: "ready",
			},
			{
				id: "lex-assign-r1",
				skill: "reading",
				part: "p1",
				type: "tfng",
				title: "Reading Day 3",
				band: "7.0",
				passage: "<p>Solar power is growing rapidly.</p>",
				questions: JSON.stringify([
					{
						stem: "Solar power is declining.",
						opts: null,
						answer: "FALSE",
						alts: "",
					},
				]),
				status: "ready",
			},
		]);

		await db.insert(studyPack).values({
			id: "pack-assign-3d",
			orgId: "org-assign-1",
			title: "Bộ đề 3 ngày",
			description: "Kiểm tra lịch nghỉ",
			status: "ready",
		});

		await db.insert(studyPackItem).values([
			{
				id: "spi-1",
				packId: "pack-assign-3d",
				dayIndex: 1,
				position: 0,
				sourceKind: "org_prompt",
				sourceId: "pr-assign-g1",
				note: "Bài ngày 1",
			},
			{
				id: "spi-2",
				packId: "pack-assign-3d",
				dayIndex: 2,
				position: 0,
				sourceKind: "library_exercise",
				sourceId: "lex-assign-v1",
				note: "Bài ngày 2",
			},
			{
				id: "spi-3",
				packId: "pack-assign-3d",
				dayIndex: 3,
				position: 0,
				sourceKind: "library_exercise",
				sourceId: "lex-assign-r1",
				note: "Bài ngày 3",
			},
		]);
	});

	test("computeStudyPackSchedule skips startDate holiday and multi-day consecutive holidays", () => {
		const holidays = new Map<string, string>([
			["2026-11-10", "Nghỉ lễ 1"],
			["2026-11-11", "Nghỉ lễ 2"],
			["2026-11-13", "Nghỉ bù"],
		]);
		const schedule = computeStudyPackSchedule("2026-11-10", 3, holidays);
		expect(schedule.dateByDayIndex.get(1)).toBe("2026-11-12");
		expect(schedule.dateByDayIndex.get(2)).toBe("2026-11-14");
		expect(schedule.dateByDayIndex.get(3)).toBe("2026-11-15");
		expect(schedule.skippedHolidays).toEqual([
			{ date: "2026-11-10", name: "Nghỉ lễ 1" },
			{ date: "2026-11-11", name: "Nghỉ lễ 2" },
			{ date: "2026-11-13", name: "Nghỉ bù" },
		]);
	});

	test("assignStudyPackToClass is idempotent, skips org & class holidays, and supports cancel + reassign + backfill", async () => {
		// Start on 2026-11-10 (org holiday 10..11, class holiday 13):
		// Day 1 -> 2026-11-12
		// Day 2 -> 2026-11-14 (2026-11-13 skipped, 2026-11-14 is another class's holiday so NOT skipped)
		// Day 3 -> 2026-11-15
		const first = await assignStudyPackToClass(db, {
			orgId: "org-assign-1",
			classId: "cls-assign-1",
			packId: "pack-assign-3d",
			startDate: "2026-11-10",
			releaseTime: "06:00",
			dueTime: "17:00",
		});
		expect(first.ok).toBe(true);
		if (!first.ok) return;
		expect(first.reused).toBe(false);

		// Retry with identical config -> reused: true, no duplicate rows
		const second = await assignStudyPackToClass(db, {
			orgId: "org-assign-1",
			classId: "cls-assign-1",
			packId: "pack-assign-3d",
			startDate: "2026-11-10",
			releaseTime: "06:00",
			dueTime: "17:00",
		});
		expect(second).toEqual({
			ok: true,
			classPackId: first.classPackId,
			reused: true,
		});

		// Retry with different startDate while active -> 409
		const conflict = await assignStudyPackToClass(db, {
			orgId: "org-assign-1",
			classId: "cls-assign-1",
			packId: "pack-assign-3d",
			startDate: "2026-11-12",
			releaseTime: "06:00",
			dueTime: "17:00",
		});
		expect(conflict).toEqual({
			ok: false,
			status: 409,
			error: "study pack already active on class",
		});

		const view = await loadClassStudyPacks(
			db,
			"org-assign-1",
			"cls-assign-1",
			new Date(vietnamDateTimeMs("2026-11-12", "10:00")),
		);
		expect(view.packs).toHaveLength(1);
		const assigned = view.packs[0];
		if (!assigned) throw new Error("expected assigned pack");
		expect(assigned.assignments.map((a) => [a.dayIndex, a.date])).toEqual([
			[1, "2026-11-12"],
			[2, "2026-11-14"],
			[3, "2026-11-15"],
		]);
		expect(assigned.assignments.map((a) => a.isReleased)).toEqual([
			true,
			false,
			false,
		]);
		expect(assigned.assignments.every((a) => a.targetsTotal === 1)).toBe(true);

		// Late student backfilled at 2026-11-13 10:00 VN:
		// While enrollment is still invited -> 0 targets backfilled.
		const invitedBackfill = await backfillStudyPackTargetsForStudent(
			db,
			"org-assign-1",
			"cls-assign-1",
			"stu-assign-late",
			new Date(vietnamDateTimeMs("2026-11-13", "10:00")),
		);
		expect(invitedBackfill).toBe(0);

		await db
			.update(enrollment)
			.set({ status: "active" })
			.where(eq(enrollment.id, "enr-assign-late"));

		// Day 1 due_at was 2026-11-12 17:00 (past due -> NOT backfilled)
		// Day 2 & Day 3 have due_at > now -> backfilled!
		const backfilled = await backfillStudyPackTargetsForStudent(
			db,
			"org-assign-1",
			"cls-assign-1",
			"stu-assign-late",
			new Date(vietnamDateTimeMs("2026-11-13", "10:00")),
		);
		expect(backfilled).toBe(2);

		const lateTargets = await db
			.select()
			.from(classAssignmentTarget)
			.where(
				and(
					eq(classAssignmentTarget.orgId, "org-assign-1"),
					eq(classAssignmentTarget.studentId, "stu-assign-late"),
				),
			);
		expect(lateTargets).toHaveLength(2);

		// Cancel at 2026-11-13 10:00 VN:
		// Day 1 (2026-11-12 06:00 <= now) is kept; Day 2 & Day 3 (> now) are deleted!
		const cancelled = await cancelClassStudyPack(
			db,
			"org-assign-1",
			"cls-assign-1",
			first.classPackId,
			new Date(vietnamDateTimeMs("2026-11-13", "10:00")),
		);
		expect(cancelled).toEqual({ ok: true });

		const remainingAssignments = await db
			.select()
			.from(classAssignment)
			.where(eq(classAssignment.classStudyPackId, first.classPackId));
		expect(remainingAssignments).toHaveLength(1);
		expect(remainingAssignments[0]?.due).toBe("2026-11-12");

		// Reassigning the same packId after cancellation succeeds with a new classPackId
		const reassigned = await assignStudyPackToClass(db, {
			orgId: "org-assign-1",
			classId: "cls-assign-1",
			packId: "pack-assign-3d",
			startDate: "2026-11-16",
			releaseTime: "06:00",
			dueTime: "17:00",
		});
		expect(reassigned.ok).toBe(true);
		if (reassigned.ok) {
			expect(reassigned.reused).toBe(false);
			expect(reassigned.classPackId).not.toBe(first.classPackId);
		}
	});

	test("interleaved cancelClassStudyPack during fresh and reused assignStudyPackToClass cleans up all unattempted rows, handles D1 FK errors, and returns 409 (#554)", async () => {
		await db.insert(classTable).values([
			{
				id: "cls-race-fresh",
				orgId: "org-assign-1",
				name: "IELTS Race Fresh",
				level: "6.5",
				type: "ielts",
				skills: '["reading"]',
				mode: "Online",
				schedule: '{"days":[1,3],"start":"18:00","end":"20:00"}',
				sessionsTotal: 10,
				sessionsDone: 0,
				status: "active",
				startDate: "2026-11-20",
				notes: "",
			},
			{
				id: "cls-race-reuse",
				orgId: "org-assign-1",
				name: "IELTS Race Reuse",
				level: "6.5",
				type: "ielts",
				skills: '["reading"]',
				mode: "Online",
				schedule: '{"days":[2,4],"start":"18:00","end":"20:00"}',
				sessionsTotal: 10,
				sessionsDone: 0,
				status: "active",
				startDate: "2026-11-20",
				notes: "",
			},
		]);
		await db.insert(student).values({
			id: "stu-race-2",
			orgId: "org-assign-1",
			name: "Học viên Race 2",
			email: "race2@student.local",
			phone: "0909999999",
		});
		await db.insert(enrollment).values([
			{
				id: "enr-race-fresh-1",
				orgId: "org-assign-1",
				classId: "cls-race-fresh",
				studentId: "stu-assign-1",
				status: "active",
			},
			{
				id: "enr-race-reuse-1",
				orgId: "org-assign-1",
				classId: "cls-race-reuse",
				studentId: "stu-assign-1",
				status: "active",
			},
		]);

		// 1) Fresh (!reused) assign cancelled right before assignment batch runs:
		// startDate = 2026-11-20, releaseTime = 06:00, cancelNow = 2026-11-20 10:00 VN
		// Day 1 has available_at = 06:00 <= cancelNow, Day 2..3 have available_at > cancelNow.
		// Both Day 1 and Day 2..3 MUST be cleaned up because this fresh pack never completed activation!
		const cancelNow = new Date(vietnamDateTimeMs("2026-11-20", "10:00"));
		let freshHookFired = false;
		const freshRacedDb = new Proxy(db, {
			get(target, prop, receiver) {
				if (prop === "batch") {
					return async (...args: Parameters<Db["batch"]>) => {
						if (!freshHookFired) {
							freshHookFired = true;
							const [createdPack] = await db
								.select({ id: schema.classStudyPack.id })
								.from(schema.classStudyPack)
								.where(eq(schema.classStudyPack.classId, "cls-race-fresh"));
							if (createdPack) {
								await cancelClassStudyPack(
									db,
									"org-assign-1",
									"cls-race-fresh",
									createdPack.id,
									cancelNow,
								);
							}
						}
						return Reflect.apply(target.batch, target, args);
					};
				}
				return Reflect.get(target, prop, receiver);
			},
		});

		const freshResult = await assignStudyPackToClass(freshRacedDb, {
			orgId: "org-assign-1",
			classId: "cls-race-fresh",
			packId: "pack-assign-3d",
			startDate: "2026-11-20",
			releaseTime: "06:00",
			dueTime: "17:00",
			now: cancelNow,
		});
		expect(freshHookFired).toBe(true);
		expect(freshResult).toEqual({
			ok: false,
			status: 409,
			error: "study pack was cancelled",
		});
		const leakedFreshAssignments = await db
			.select({ id: classAssignment.id })
			.from(classAssignment)
			.where(eq(classAssignment.classId, "cls-race-fresh"));
		expect(leakedFreshAssignments).toHaveLength(0);

		// 2) Reused target backfill racing with cancelClassStudyPack under PRAGMA foreign_keys = ON:
		const initialReuse = await assignStudyPackToClass(db, {
			orgId: "org-assign-1",
			classId: "cls-race-reuse",
			packId: "pack-assign-3d",
			startDate: "2026-11-25",
			releaseTime: "06:00",
			dueTime: "17:00",
			now: cancelNow,
		});
		expect(initialReuse.ok).toBe(true);
		if (!initialReuse.ok) return;

		await db.insert(enrollment).values({
			id: "enr-race-reuse-2",
			orgId: "org-assign-1",
			classId: "cls-race-reuse",
			studentId: "stu-race-2",
			status: "active",
		});

		let fkHookFired = false;
		const fkRacedDb = new Proxy(db, {
			get(target, prop, receiver) {
				if (prop === "batch") {
					return async (...args: Parameters<Db["batch"]>) => {
						if (!fkHookFired) {
							fkHookFired = true;
							await cancelClassStudyPack(
								db,
								"org-assign-1",
								"cls-race-reuse",
								initialReuse.classPackId,
								cancelNow,
							);
						}
						return Reflect.apply(target.batch, target, args);
					};
				}
				return Reflect.get(target, prop, receiver);
			},
		});

		const reusedRaceResult = await assignStudyPackToClass(fkRacedDb, {
			orgId: "org-assign-1",
			classId: "cls-race-reuse",
			packId: "pack-assign-3d",
			startDate: "2026-11-25",
			releaseTime: "06:00",
			dueTime: "17:00",
			now: cancelNow,
		});
		expect(fkHookFired).toBe(true);
		expect(reusedRaceResult).toEqual({
			ok: false,
			status: 409,
			error: "study pack was cancelled",
		});

		// 3) Self-healing cancelClassStudyPack retry uses original cancelledAt (not later retry now)
		await db.insert(classAssignment).values({
			id: "ca_leaked_after_cancel",
			orgId: "org-assign-1",
			classId: "cls-race-reuse",
			promptId: "pr-assign-g1",
			title: "Leaked Day 1",
			due: "2026-11-25",
			note: "",
			availableAt: new Date(vietnamDateTimeMs("2026-11-25", "06:00")),
			dueAt: new Date(vietnamDateTimeMs("2026-11-25", "17:00")),
			classStudyPackId: initialReuse.classPackId,
		});
		const retryNowAfterOpen = new Date(
			vietnamDateTimeMs("2026-11-25", "06:30"),
		);
		const retryCancel = await cancelClassStudyPack(
			db,
			"org-assign-1",
			"cls-race-reuse",
			initialReuse.classPackId,
			retryNowAfterOpen,
		);
		expect(retryCancel).toEqual({ ok: true });

		const [packAfterRetry] = await db
			.select()
			.from(schema.classStudyPack)
			.where(eq(schema.classStudyPack.id, initialReuse.classPackId));
		expect(packAfterRetry?.cancelledAt?.getTime()).toBe(cancelNow.getTime());

		const remainingLeaked = await db
			.select({ id: classAssignment.id })
			.from(classAssignment)
			.where(eq(classAssignment.id, "ca_leaked_after_cancel"));
		expect(remainingLeaked).toHaveLength(0);
	});

	test("reassigning an updated study pack pairs new titles with refreshed/superseded prompts while preserving existing class assignments and attempts (#1084)", async () => {
		await db.insert(libraryExercise).values([
			{
				id: "sysex-gt2-reassign-d1",
				skill: "reading",
				part: "p3",
				type: "mcq",
				title: "Buổi 1 — Old Film Sound",
				band: "5.5",
				level: "IELTS First Step",
				intro: "Old reading intro",
				passage: "<p>Old film sound passage.</p>",
				audioUrl: "",
				audioKey: null,
				transcript: "",
				questions: JSON.stringify([
					{
						stem: "Old film Q1",
						opts: ["A", "B"],
						answer: "A",
						alts: "",
						type: "mcq",
					},
				]),
				optionBank: "[]",
				note: "Old note",
				status: "ready",
			},
			{
				id: "sysex-gt2-reassign-d2",
				skill: "listening",
				part: "s1",
				type: "notes",
				title: "Buổi 2 — Old Listening",
				band: "5.5",
				level: "IELTS First Step",
				intro: "Old listening intro",
				passage: "",
				audioUrl: "",
				audioKey: "study-packs/first-step-gt2/old-day2.mp3",
				transcript: "Old transcript",
				questions: JSON.stringify([
					{
						stem: "Old listen Q1 ____",
						opts: null,
						answer: "desk",
						alts: "",
						type: "notes",
					},
				]),
				optionBank: "[]",
				note: "",
				status: "ready",
			},
		]);

		await db.insert(studyPack).values({
			id: "syspack-gt2-reassign",
			orgId: null,
			title: "First Step/GT2 — Reassign Regression",
			description: "Reassign test pack",
			level: "IELTS First Step",
			status: "ready",
		});
		await db.insert(studyPackItem).values([
			{
				id: "spi-gt2-d1",
				packId: "syspack-gt2-reassign",
				dayIndex: 1,
				position: 0,
				sourceKind: "library_exercise",
				sourceId: "sysex-gt2-reassign-d1",
				note: "Day 1",
			},
			{
				id: "spi-gt2-d2",
				packId: "syspack-gt2-reassign",
				dayIndex: 2,
				position: 0,
				sourceKind: "library_exercise",
				sourceId: "sysex-gt2-reassign-d2",
				note: "Day 2",
			},
		]);

		// Assign v1 to cls-assign-1 on 2026-11-20 (Day 1 = 2026-11-20 06:00, Day 2 = 2026-11-21 06:00)
		const firstAssign = await assignStudyPackToClass(db, {
			orgId: "org-assign-1",
			classId: "cls-assign-1",
			packId: "syspack-gt2-reassign",
			startDate: "2026-11-20",
			releaseTime: "06:00",
			dueTime: "17:00",
			now: new Date(vietnamDateTimeMs("2026-11-20", "08:00")),
		});
		expect(firstAssign.ok).toBe(true);
		if (!firstAssign.ok) return;

		const [cls1Day1Assignment] = await db
			.select()
			.from(classAssignment)
			.where(
				eq(classAssignment.id, `ca_pk_${firstAssign.classPackId}_spi-gt2-d1`),
			);
		if (!cls1Day1Assignment) throw new Error("expected cls1Day1Assignment");
		const oldDay1PromptId = cls1Day1Assignment.promptId;

		const [cls1Day2Assignment] = await db
			.select()
			.from(classAssignment)
			.where(
				eq(classAssignment.id, `ca_pk_${firstAssign.classPackId}_spi-gt2-d2`),
			);
		if (!cls1Day2Assignment) throw new Error("expected cls1Day2Assignment");
		const oldDay2PromptId = cls1Day2Assignment.promptId;

		// Student takes Day 1 attempt, and Day 2 is cancelled before release (leaving Day 2 prompt unreferenced!)
		await db.insert(quizAttempt).values({
			id: "qa-gt2-cls1-d1",
			orgId: "org-assign-1",
			assignmentId: cls1Day1Assignment.id,
			studentId: "stu-assign-1",
			mode: "assignment",
			status: "submitted",
			questionsSnapshot: JSON.stringify([
				{ stem: "Old film Q1", opts: ["A", "B"], answer: "A", alts: "" },
			]),
			answers: '{"0":"A"}',
		});
		await cancelClassStudyPack(
			db,
			"org-assign-1",
			"cls-assign-1",
			firstAssign.classPackId,
			new Date(vietnamDateTimeMs("2026-11-20", "10:00")),
		);

		// Simulate promote: both exercises updated in place keeping exact same IDs, flipping skills & contents
		await db
			.update(libraryExercise)
			.set({
				skill: "listening",
				part: "s1",
				type: "mcq1",
				title: "Buổi 1 — New Parroto Audio",
				intro: "New listening intro",
				passage: "",
				audioKey: "study-packs/first-step-gt2/parroto-day1.mp3",
				transcript: "New Day 1 transcript",
				questions: JSON.stringify([
					{
						stem: "New Day 1 listen Q1",
						opts: ["True", "False"],
						answer: "A",
						alts: "",
						type: "mcq1",
					},
				]),
				note: "Shadowing note",
			})
			.where(eq(libraryExercise.id, "sysex-gt2-reassign-d1"));

		await db
			.update(libraryExercise)
			.set({
				skill: "reading",
				part: "p3",
				type: "mcq",
				title: "Buổi 2 — New News Reading",
				intro: "New reading intro",
				passage: "<p>New Day 2 news article.</p>",
				audioKey: null,
				transcript: "",
				questions: JSON.stringify([
					{
						stem: "New Day 2 read Q1",
						opts: ["One", "Two"],
						answer: "B",
						alts: "",
						type: "mcq",
					},
				]),
				note: "Reading note",
			})
			.where(eq(libraryExercise.id, "sysex-gt2-reassign-d2"));

		// Assign the updated pack to cls-assign-other
		const secondAssign = await assignStudyPackToClass(db, {
			orgId: "org-assign-1",
			classId: "cls-assign-other",
			packId: "syspack-gt2-reassign",
			startDate: "2026-11-22",
			releaseTime: "06:00",
			dueTime: "17:00",
		});
		expect(secondAssign.ok).toBe(true);
		if (!secondAssign.ok) return;

		// Verify cls-assign-other gets v2 titles, skills, and prompts
		const cls2View = await loadClassStudyPacks(
			db,
			"org-assign-1",
			"cls-assign-other",
			new Date(vietnamDateTimeMs("2026-11-22", "10:00")),
		);
		expect(cls2View.packs).toHaveLength(1);
		expect(
			cls2View.packs[0]?.assignments.map((a) => ({
				dayIndex: a.dayIndex,
				title: a.title,
				skill: a.skill,
			})),
		).toEqual([
			{ dayIndex: 1, title: "Buổi 1 — New Parroto Audio", skill: "listening" },
			{ dayIndex: 2, title: "Buổi 2 — New News Reading", skill: "reading" },
		]);

		const [cls2Day1Assignment] = await db
			.select()
			.from(classAssignment)
			.where(
				eq(classAssignment.id, `ca_pk_${secondAssign.classPackId}_spi-gt2-d1`),
			);
		const [cls2Day2Assignment] = await db
			.select()
			.from(classAssignment)
			.where(
				eq(classAssignment.id, `ca_pk_${secondAssign.classPackId}_spi-gt2-d2`),
			);
		expect(cls2Day1Assignment?.promptId).not.toBe(oldDay1PromptId);
		expect(cls2Day2Assignment?.promptId).toBe(oldDay2PromptId);

		const [cls2Day1Prompt] = await db
			.select()
			.from(assignmentPrompt)
			.where(eq(assignmentPrompt.id, cls2Day1Assignment?.promptId ?? ""));
		expect(cls2Day1Prompt?.title).toBe("Buổi 1 — New Parroto Audio");
		expect(cls2Day1Prompt?.skill).toBe("listening");
		expect(cls2Day1Prompt?.audioKey).toBe(
			"study-packs/first-step-gt2/parroto-day1.mp3",
		);
		expect(cls2Day1Prompt?.audioName).toBe("parroto-day1.mp3");
		expect(cls2Day1Prompt?.transcript).toBe("New Day 1 transcript");
		expect(cls2Day1Prompt?.passage).toBe("");

		const [cls2Day2Prompt] = await db
			.select()
			.from(assignmentPrompt)
			.where(eq(assignmentPrompt.id, cls2Day2Assignment?.promptId ?? ""));
		expect(cls2Day2Prompt?.title).toBe("Buổi 2 — New News Reading");
		expect(cls2Day2Prompt?.skill).toBe("reading");
		expect(cls2Day2Prompt?.passage).toBe("<p>New Day 2 news article.</p>");
		expect(cls2Day2Prompt?.audioKey).toBeNull();
		expect(cls2Day2Prompt?.audioName).toBe("");

		// Verify cls-assign-1 Day 1 prompt & attempt remain untouched
		const [cls1Day1Prompt] = await db
			.select()
			.from(assignmentPrompt)
			.where(eq(assignmentPrompt.id, oldDay1PromptId));
		expect(cls1Day1Prompt?.title).toBe("Buổi 1 — Old Film Sound");
		expect(cls1Day1Prompt?.skill).toBe("reading");
		expect(cls1Day1Prompt?.passage).toBe("<p>Old film sound passage.</p>");
	});

	test("loadStudyPackAssignmentSubmissions handles guards, sorting, flip-first, late/early, cancelled pack, dropped student, shadowing, and demo-student:% parity", async () => {
		const orgId = "org-sub-1";
		const otherOrgId = "org-sub-2";
		const classId = "cls-sub-1";
		const otherClassId = "cls-sub-other";

		await db.insert(organization).values([
			{ id: orgId, name: "Org Sub 1", createdAt: new Date() },
			{ id: otherOrgId, name: "Org Sub 2", createdAt: new Date() },
		]);

		await db.insert(classTable).values([
			{
				id: classId,
				orgId,
				name: "IELTS Bridge",
				level: "5.5",
				type: "ielts",
				skills: '["reading","listening"]',
				mode: "Online",
				schedule: '{"days":[1,3],"start":"18:00","end":"20:00"}',
				sessionsTotal: 12,
				sessionsDone: 0,
				status: "active",
				startDate: "2026-12-01",
				notes: "",
			},
			{
				id: otherClassId,
				orgId,
				name: "Other Class",
				level: "5.5",
				type: "ielts",
				skills: '["reading"]',
				mode: "Online",
				schedule: '{"days":[2,4],"start":"18:00","end":"20:00"}',
				sessionsTotal: 12,
				sessionsDone: 0,
				status: "active",
				startDate: "2026-12-01",
				notes: "",
			},
		]);

		await db.insert(student).values([
			{
				id: "stu-sub-1",
				orgId,
				name: "An Nguyễn",
				phone: "0900000001",
				email: "an@sub.local",
				zalo: "",
				parentName: "",
				parentPhone: "",
			},
			{
				id: "stu-sub-2",
				orgId,
				name: "Bình Trần",
				phone: "0900000002",
				email: "binh@sub.local",
				zalo: "",
				parentName: "",
				parentPhone: "",
			},
			{
				id: "stu-sub-3",
				orgId,
				name: "Cúc Lê",
				phone: "0900000003",
				email: "cuc@sub.local",
				zalo: "",
				parentName: "",
				parentPhone: "",
			},
			{
				id: "stu-sub-dropped",
				orgId,
				name: "Dũng Phạm",
				phone: "0900000004",
				email: "dung@sub.local",
				zalo: "",
				parentName: "",
				parentPhone: "",
			},
			{
				id: `demo-student:${orgId}`,
				orgId,
				name: "Demo Học Viên",
				phone: "",
				email: "",
				zalo: "",
				parentName: "",
				parentPhone: "",
			},
		]);

		await db.insert(enrollment).values([
			{
				id: "enr-sub-1",
				orgId,
				classId,
				studentId: "stu-sub-1",
				status: "active",
			},
			{
				id: "enr-sub-2",
				orgId,
				classId,
				studentId: "stu-sub-2",
				status: "active",
			},
			{
				id: "enr-sub-3",
				orgId,
				classId,
				studentId: "stu-sub-3",
				status: "active",
			},
			{
				id: "enr-sub-dropped",
				orgId,
				classId,
				studentId: "stu-sub-dropped",
				status: "dropped",
			},
			{
				id: "enr-sub-demo",
				orgId,
				classId,
				studentId: `demo-student:${orgId}`,
				status: "active",
			},
		]);

		await db.insert(assignmentPrompt).values([
			{
				id: "pr-sub-reading",
				orgId,
				task: "task1",
				genre: "",
				skill: "reading",
				part: "p1",
				type: "tfng",
				title: "Day 1 Reading",
				band: "6.0",
				source: "",
				prompt: "",
				questions: JSON.stringify([
					{ stem: "Q1", opts: null, answer: "TRUE", alts: "" },
					{ stem: "Q2", opts: null, answer: "FALSE", alts: "" },
				]),
				status: "ready",
			},
			{
				id: "pr-sub-shadow",
				orgId,
				task: "task1",
				genre: "",
				skill: "listening",
				part: "s1",
				type: "shadowing",
				title: "Day 2 Shadowing",
				band: "6.0",
				source: "",
				prompt: "",
				questions: JSON.stringify([
					{
						stem: "Hello world.",
						opts: null,
						answer: "",
						alts: "",
						type: "shadowing",
					},
					{
						stem: "Good morning.",
						opts: null,
						answer: "",
						alts: "",
						type: "shadowing",
					},
				]),
				status: "ready",
			},
		]);

		await db.insert(studyPack).values({
			id: "sp-sub-1",
			orgId,
			title: "Pack Sub 1",
			description: "",
			level: "",
			status: "ready",
			createdAt: new Date(),
			updatedAt: new Date(),
		});
		await db.insert(studyPackItem).values([
			{
				id: "spi-sub-1",
				packId: "sp-sub-1",
				dayIndex: 1,
				position: 0,
				sourceKind: "org_prompt",
				sourceId: "pr-sub-reading",
				note: "",
			},
			{
				id: "spi-sub-2",
				packId: "sp-sub-1",
				dayIndex: 2,
				position: 0,
				sourceKind: "org_prompt",
				sourceId: "pr-sub-shadow",
				note: "",
			},
		]);

		// Assign pack: demo-student:% must NOT receive a target row from assignStudyPackToClass
		const assigned = await assignStudyPackToClass(db, {
			orgId,
			classId,
			packId: "sp-sub-1",
			startDate: "2026-12-07",
			releaseTime: "06:00",
			dueTime: "17:00",
			now: new Date(vietnamDateTimeMs("2026-12-07", "07:00")),
		});
		expect(assigned.ok).toBe(true);
		if (!assigned.ok) return;

		// Backfill for demo-student:% returns 0
		const demoBackfilled = await backfillStudyPackTargetsForStudent(
			db,
			orgId,
			classId,
			`demo-student:${orgId}`,
		);
		expect(demoBackfilled).toBe(0);

		const day1CaId = `ca_pk_${assigned.classPackId}_spi-sub-1`;
		const day2CaId = `ca_pk_${assigned.classPackId}_spi-sub-2`;

		const existingDay1Targets = await db
			.select()
			.from(classAssignmentTarget)
			.where(eq(classAssignmentTarget.assignmentId, day1CaId));
		expect(existingDay1Targets.map((t) => t.studentId)).not.toContain(
			`demo-student:${orgId}`,
		);

		// Also insert a legacy demo-student target + manual assignment to verify both endpoints filter demo-student:% and guard classStudyPackId
		await db.insert(classAssignment).values({
			id: "ca-manual-nonpack",
			orgId,
			classId,
			promptId: "pr-sub-reading",
			title: "Manual Homework",
			due: "2026-12-07",
			classStudyPackId: null,
		});
		await db.insert(classAssignmentTarget).values([
			{
				id: "cat-dropped-sub-1",
				orgId,
				assignmentId: day1CaId,
				studentId: "stu-sub-dropped",
				submittedAt: null,
			},
			{
				id: "cat-demo-sub-1",
				orgId,
				assignmentId: day1CaId,
				studentId: `demo-student:${orgId}`,
				submittedAt: "2026-12-07T04:00:00.000Z",
			},
		]);

		const onTimeAt = new Date(vietnamDateTimeMs("2026-12-07", "10:00"));
		const lateAt = new Date(vietnamDateTimeMs("2026-12-07", "18:30"));
		const flipFirstAt = new Date(vietnamDateTimeMs("2026-12-07", "09:00"));

		// Update targets for stu-sub-2 (late) & stu-sub-dropped (on time); leave stu-sub-1 (flip-first: target.submittedAt null, correctCount null!) & stu-sub-3 (not submitted)
		await db
			.update(classAssignmentTarget)
			.set({ submittedAt: lateAt.toISOString() })
			.where(
				and(
					eq(classAssignmentTarget.assignmentId, day1CaId),
					eq(classAssignmentTarget.studentId, "stu-sub-2"),
				),
			);
		await db
			.update(classAssignmentTarget)
			.set({ submittedAt: onTimeAt.toISOString() })
			.where(
				and(
					eq(classAssignmentTarget.assignmentId, day1CaId),
					eq(classAssignmentTarget.studentId, "stu-sub-dropped"),
				),
			);

		await db.insert(quizAttempt).values([
			{
				id: "att-sub-late",
				orgId,
				assignmentId: day1CaId,
				studentId: "stu-sub-2",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: JSON.stringify([
					{ stem: "Q1", opts: null, answer: "TRUE", alts: "" },
					{ stem: "Q2", opts: null, answer: "FALSE", alts: "" },
				]),
				answers: '{"0":"TRUE"}',
				correctCount: 1,
				startedAt: onTimeAt,
				submittedAt: lateAt,
			},
			{
				id: "att-sub-dropped",
				orgId,
				assignmentId: day1CaId,
				studentId: "stu-sub-dropped",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: JSON.stringify([
					{ stem: "Q1", opts: null, answer: "TRUE", alts: "" },
					{ stem: "Q2", opts: null, answer: "FALSE", alts: "" },
				]),
				answers: '{"0":"TRUE","1":"FALSE"}',
				correctCount: 2,
				startedAt: onTimeAt,
				submittedAt: onTimeAt,
			},
			{
				// Flip-first incomplete batch: target.submittedAt=null, correctCount=null
				id: "att-sub-flip",
				orgId,
				assignmentId: day1CaId,
				studentId: "stu-sub-1",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: JSON.stringify([
					{ stem: "Q1", opts: null, answer: "TRUE", alts: "" },
					{ stem: "Q2", opts: null, answer: "FALSE", alts: "" },
				]),
				answers: '{"0":"TRUE"}',
				correctCount: null,
				startedAt: flipFirstAt,
				submittedAt: flipFirstAt,
			},
			{
				// Demo attempt should be ignored by both loadClassStudyPacks and loadStudyPackAssignmentSubmissions
				id: "att-sub-demo",
				orgId,
				assignmentId: day1CaId,
				studentId: `demo-student:${orgId}`,
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: "[]",
				answers: "{}",
				correctCount: 0,
				startedAt: onTimeAt,
				submittedAt: onTimeAt,
			},
			{
				// Early submission on Day 2 (Shadowing, before availableAt)
				id: "att-sub-shadow-early",
				orgId,
				assignmentId: day2CaId,
				studentId: "stu-sub-1",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: JSON.stringify([
					{
						stem: "Hello world.",
						opts: null,
						answer: "",
						alts: "",
						type: "shadowing",
					},
					{
						stem: "Good morning.",
						opts: null,
						answer: "",
						alts: "",
						type: "shadowing",
					},
				]),
				answers: JSON.stringify({
					0: '{"v":1,"s":"pass","b":92,"n":1,"l":{"m":"speech","p":true,"sc":92,"t":"hello world"}}',
				}),
				correctCount: 1,
				startedAt: onTimeAt,
				submittedAt: onTimeAt,
			},
		]);

		// Cancel the pack after release/attempts -> Day 1 & Day 2 (has attempt) stay readable
		await db
			.update(classStudyPack)
			.set({ status: "cancelled", cancelledAt: lateAt })
			.where(eq(classStudyPack.id, assigned.classPackId));

		// Guards -> null
		expect(
			await loadStudyPackAssignmentSubmissions(
				db,
				otherOrgId,
				classId,
				day1CaId,
			),
		).toBeNull();
		expect(
			await loadStudyPackAssignmentSubmissions(
				db,
				orgId,
				otherClassId,
				day1CaId,
			),
		).toBeNull();
		expect(
			await loadStudyPackAssignmentSubmissions(
				db,
				orgId,
				classId,
				"ca-manual-nonpack",
			),
		).toBeNull();
		expect(
			await loadStudyPackAssignmentSubmissions(
				db,
				orgId,
				classId,
				"ca-missing",
			),
		).toBeNull();

		// Day 1 parity between loadClassStudyPacks and loadStudyPackAssignmentSubmissions
		const packSummary = await loadClassStudyPacks(db, orgId, classId, lateAt);
		const day1Summary = packSummary.packs[0]?.assignments.find(
			(a) => a.assignmentId === day1CaId,
		);
		expect(day1Summary?.targetsTotal).toBe(4);
		expect(day1Summary?.submittedCount).toBe(3);
		expect(day1Summary?.submittedLateCount).toBe(1);

		const day1Details = await loadStudyPackAssignmentSubmissions(
			db,
			orgId,
			classId,
			day1CaId,
		);
		expect(day1Details).not.toBeNull();
		expect(day1Details?.assignmentId).toBe(day1CaId);
		expect(day1Details?.due).toBe("2026-12-07");
		expect(day1Details?.targets).toHaveLength(4);
		expect(day1Details?.targets.map((t) => t.studentId)).toEqual([
			"stu-sub-2", // submitted 18:30 (newest)
			"stu-sub-dropped", // submitted 10:00 (dropped student preserved)
			"stu-sub-1", // submitted 09:00 (flip-first)
			"stu-sub-3", // unsubmitted
		]);
		expect(day1Details?.targets[0]).toMatchObject({
			studentId: "stu-sub-2",
			studentName: "Bình Trần",
			isLate: true,
			attemptId: "att-sub-late",
			correctCount: 1,
			totalQuestions: 2,
		});
		expect(day1Details?.targets[1]).toMatchObject({
			studentId: "stu-sub-dropped",
			isLate: false,
			attemptId: "att-sub-dropped",
			correctCount: 2,
			totalQuestions: 2,
		});
		expect(day1Details?.targets[2]).toMatchObject({
			studentId: "stu-sub-1",
			isLate: false,
			attemptId: "att-sub-flip",
			submittedAt: flipFirstAt.toISOString(),
			correctCount: null,
			totalQuestions: null,
		});
		expect(day1Details?.targets[3]).toMatchObject({
			studentId: "stu-sub-3",
			submittedAt: null,
			isLate: false,
			attemptId: null,
			correctCount: null,
			totalQuestions: null,
		});

		// Day 2 early shadowing submission even when isReleased === false
		const day2Details = await loadStudyPackAssignmentSubmissions(
			db,
			orgId,
			classId,
			day2CaId,
		);
		expect(day2Details?.targets[0]).toMatchObject({
			studentId: "stu-sub-1",
			attemptId: "att-sub-shadow-early",
			correctCount: 1,
			totalQuestions: 2,
			isLate: false,
		});
	});

	test("assignStudyPackToClass defaults startDate to openingDate + 1 (skipping Sunday to Monday), keeps Day 2+ consecutive, and falls back to today", async () => {
		const orgId = "org-default-start";
		await db.insert(organization).values({
			id: orgId,
			name: "Org Default Start",
			createdAt: new Date(),
		});

		await db.insert(classTable).values([
			{
				id: "cls-fri-open",
				orgId,
				name: "Friday Opening",
				level: "6.5",
				type: "ielts",
				skills: '["reading"]',
				mode: "Online",
				schedule: '{"days":[1,3],"start":"18:00","end":"20:00"}',
				sessionsTotal: 10,
				sessionsDone: 0,
				status: "active",
				startDate: "2026-11-06", // Friday -> Day 1: 2026-11-07 (Sat), Day 2: 2026-11-08 (Sun)
				notes: "",
			},
			{
				id: "cls-sat-open",
				orgId,
				name: "Saturday Opening",
				level: "6.5",
				type: "ielts",
				skills: '["reading"]',
				mode: "Online",
				schedule: '{"days":[1,3],"start":"18:00","end":"20:00"}',
				sessionsTotal: 10,
				sessionsDone: 0,
				status: "active",
				startDate: "2026-11-07", // Saturday -> +1 Sun -> shifted to Monday 2026-11-09
				notes: "",
			},
			{
				id: "cls-empty-open",
				orgId,
				name: "No Opening Date",
				level: "6.5",
				type: "ielts",
				skills: '["reading"]',
				mode: "Online",
				schedule: '{"days":[1,3],"start":"18:00","end":"20:00"}',
				sessionsTotal: 10,
				sessionsDone: 0,
				status: "active",
				startDate: "",
				notes: "",
			},
		]);

		await db.insert(libraryExercise).values([
			{
				id: "lex-def-1",
				skill: "reading",
				part: "p1",
				type: "tfng",
				title: "Reading Day 1",
				status: "ready",
				passage: "Text 1",
				questions: JSON.stringify([
					{ stem: "Q1", opts: ["TRUE", "FALSE", "NOT GIVEN"], answer: "TRUE" },
				]),
			},
			{
				id: "lex-def-2",
				skill: "reading",
				part: "p1",
				type: "tfng",
				title: "Reading Day 2",
				status: "ready",
				passage: "Text 2",
				questions: JSON.stringify([
					{ stem: "Q1", opts: ["TRUE", "FALSE", "NOT GIVEN"], answer: "FALSE" },
				]),
			},
		]);

		await db.insert(studyPack).values({
			id: "pack-def-2d",
			orgId,
			title: "Default Start 2d",
			status: "ready",
		});

		await db.insert(studyPackItem).values([
			{
				id: "spi-def-1",
				packId: "pack-def-2d",
				dayIndex: 1,
				position: 0,
				sourceKind: "library_exercise",
				sourceId: "lex-def-1",
				note: "",
			},
			{
				id: "spi-def-2",
				packId: "pack-def-2d",
				dayIndex: 2,
				position: 0,
				sourceKind: "library_exercise",
				sourceId: "lex-def-2",
				note: "",
			},
		]);

		const fixedNow = new Date(vietnamDateTimeMs("2026-11-15", "09:00")); // Sunday VN

		// 1. Friday opening -> Day 1 Sat 2026-11-07, Day 2 Sun 2026-11-08 (Day 2+ NOT skipped on Sunday)
		const friAssign = await assignStudyPackToClass(db, {
			orgId,
			classId: "cls-fri-open",
			packId: "pack-def-2d",
			releaseTime: "06:00",
			dueTime: "17:00",
			now: fixedNow,
		});
		expect(friAssign.ok).toBe(true);
		const friView = await loadClassStudyPacks(
			db,
			orgId,
			"cls-fri-open",
			fixedNow,
		);
		expect(friView.packs[0]?.startDate).toBe("2026-11-07");
		expect(
			friView.packs[0]?.assignments.map((a) => [a.dayIndex, a.date]),
		).toEqual([
			[1, "2026-11-07"],
			[2, "2026-11-08"],
		]);

		// 2. Saturday opening -> Day 1 Monday 2026-11-09, Day 2 Tuesday 2026-11-10
		const satAssign = await assignStudyPackToClass(db, {
			orgId,
			classId: "cls-sat-open",
			packId: "pack-def-2d",
			releaseTime: "06:00",
			dueTime: "17:00",
			now: fixedNow,
		});
		expect(satAssign.ok).toBe(true);
		const satView = await loadClassStudyPacks(
			db,
			orgId,
			"cls-sat-open",
			fixedNow,
		);
		expect(satView.packs[0]?.startDate).toBe("2026-11-09");
		expect(
			satView.packs[0]?.assignments.map((a) => [a.dayIndex, a.date]),
		).toEqual([
			[1, "2026-11-09"],
			[2, "2026-11-10"],
		]);

		// Idempotent retry omitting startDate returns reused: true; explicit different startDate returns 409
		const satRetry = await assignStudyPackToClass(db, {
			orgId,
			classId: "cls-sat-open",
			packId: "pack-def-2d",
			releaseTime: "06:00",
			dueTime: "17:00",
			now: fixedNow,
		});
		expect(satRetry).toMatchObject({ ok: true, reused: true });

		const satConflict = await assignStudyPackToClass(db, {
			orgId,
			classId: "cls-sat-open",
			packId: "pack-def-2d",
			startDate: "2026-11-12",
			releaseTime: "06:00",
			dueTime: "17:00",
			now: fixedNow,
		});
		expect(satConflict).toEqual({
			ok: false,
			status: 409,
			error: "study pack already active on class",
		});

		// 3. Empty opening date -> falls back to today VN (2026-11-15 even though it's Sunday)
		const emptyAssign = await assignStudyPackToClass(db, {
			orgId,
			classId: "cls-empty-open",
			packId: "pack-def-2d",
			releaseTime: "06:00",
			dueTime: "17:00",
			now: fixedNow,
		});
		expect(emptyAssign.ok).toBe(true);
		const emptyView = await loadClassStudyPacks(
			db,
			orgId,
			"cls-empty-open",
			fixedNow,
		);
		expect(emptyView.packs[0]?.startDate).toBe("2026-11-15");
		expect(
			emptyView.packs[0]?.assignments.map((a) => [a.dayIndex, a.date]),
		).toEqual([
			[1, "2026-11-15"],
			[2, "2026-11-16"],
		]);
	});
});
