import { fileURLToPath } from "node:url";
import type { Client, InStatement } from "@libsql/client";
import {
	type AttendanceStatus,
	RECORDING_ERROR_CODES,
} from "@teacher-os/api/contracts";
import { addDaysISO } from "@teacher-os/api/vietnam-date";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { describe, expect, test } from "vitest";
import { buildApp, type Db } from "../app";
import { applyAttendanceChanges } from "./attendance-service";
import { createD1TestClient, type D1TestClient } from "./d1-test-client";
import { createD1TestDatabase } from "./d1-test-database";

const CORS_ORIGIN = "http://localhost:8001";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

const TEACHER = {
	"x-test-user": "teacher-1",
	origin: CORS_ORIGIN,
	"content-type": "application/json",
};

const MONDAY_1 = "2026-10-12";
const MONDAY_2 = "2026-10-19";
const MONDAY_3 = "2026-10-26";
const MONDAY_4 = "2026-11-02";
const MAKEUP_DATE_1 = "2026-11-09";
const MAKEUP_DATE_2 = "2026-11-16";
const NOW_FIXED = new Date("2026-10-26T03:00:00Z"); // 10:00 VN on MONDAY_3

const sessionFor = async (headers: Headers) => {
	if (headers.get("x-test-user") === "teacher-1") {
		return { userId: "t-1", userName: "Cô Lan", role: "teacher" as const };
	}
	return null;
};

function countStatementArgs(statement: InStatement): number {
	if (typeof statement === "string") return 0;
	const { args } = statement;
	if (!args) return 0;
	return Array.isArray(args) ? args.length : Object.keys(args).length;
}

async function createTrackedD1Harness() {
	const rawClient = createD1TestClient();
	await migrateTestDb(drizzle(rawClient as unknown as Client, { schema }), {
		migrationsFolder: MIGRATIONS_DIR,
	});

	let maxBindCount = 0;
	let interruption: {
		pattern: RegExp;
		run: () => Promise<unknown>;
	} | null = null;

	const trackedClient: D1TestClient = {
		...rawClient,
		async execute(statement: InStatement) {
			const count = countStatementArgs(statement);
			if (count > maxBindCount) maxBindCount = count;
			return rawClient.execute(statement);
		},
		async batch(
			statements: InStatement[],
			mode?: "write" | "read" | "deferred",
		) {
			for (const stmt of statements) {
				const count = countStatementArgs(stmt);
				if (count > maxBindCount) maxBindCount = count;
			}
			return rawClient.batch(statements, mode);
		},
	};

	const db = createD1TestDatabase(trackedClient, async (sqlText) => {
		if (!interruption?.pattern.test(sqlText)) return;
		const { run } = interruption;
		interruption = null;
		await run();
	}) as unknown as Db;

	await db.insert(schema.organization).values({ id: "org-1", name: "Org 1" });
	await db.insert(schema.user).values({
		id: "t-1",
		name: "Cô Lan",
		email: "lan@test.local",
		role: "teacher",
	});
	await db.insert(schema.membership).values({
		id: "mem-1",
		orgId: "org-1",
		userId: "t-1",
		role: "teacher",
	});

	const app = buildApp({
		getDb: () => db,
		now: () => NOW_FIXED,
		corsOrigin: CORS_ORIGIN,
		getSessionUser: sessionFor,
		authHandler: async () => new Response(null, { status: 404 }),
	});

	async function seedClass(studentCount: number) {
		await db.insert(schema.classTable).values({
			id: "cls-1",
			orgId: "org-1",
			name: `IELTS Large ${studentCount}`,
			schedule: JSON.stringify({ days: [0], start: "19:00", end: "20:30" }),
			startDate: MONDAY_1,
			sessionsTotal: 4,
			schedulingMode: "auto",
			status: "active",
		});

		const dates = [MONDAY_1, MONDAY_2, MONDAY_3, MONDAY_4];
		for (let i = 1; i <= studentCount; i += 1) {
			await db.insert(schema.student).values({
				id: `s-${i}`,
				orgId: "org-1",
				name: `Học viên ${i}`,
				email: `hv${i}@test.local`,
			});
			await db.insert(schema.enrollment).values({
				id: `e-${i}`,
				orgId: "org-1",
				classId: "cls-1",
				studentId: `s-${i}`,
				status: "active",
			});
			for (const [idx, d] of dates.entries()) {
				await db.insert(schema.lesson).values({
					id: `l-${i}-${idx + 1}`,
					orgId: "org-1",
					classId: "cls-1",
					enrollmentId: `e-${i}`,
					day: 1,
					time: "19:00",
					dur: 90,
					date: d,
					status: "upcoming",
					zoom: "",
				});
			}
		}
	}

	return {
		db,
		app,
		seedClass,
		resetBindTracker() {
			maxBindCount = 0;
		},
		getMaxBindCount() {
			return maxBindCount;
		},
		interruptBeforeNextBatch(pattern: RegExp, run: () => Promise<unknown>) {
			interruption = { pattern, run };
		},
		close() {
			rawClient.close();
		},
	};
}

describe("applyAttendanceChanges — Cloudflare D1 100 bind-parameter limits (#1127)", () => {
	test.each([60, 85, 88, 100, 150])(
		"session attendance save succeeds for N=%i students under D1 limits with maxBindCount <= 53",
		async (studentCount) => {
			const h = await createTrackedD1Harness();
			try {
				await h.seedClass(studentCount);
				const statuses: AttendanceStatus[] = [
					"present",
					"late",
					"excused",
					"unexcused",
				];
				const entries = Array.from({ length: studentCount }, (_, idx) => ({
					lessonId: `l-${idx + 1}-1`,
					attendance: statuses[idx % statuses.length] ?? "present",
					note: idx % 5 === 0 ? `Ghi chú ${idx + 1}` : "",
				}));

				h.resetBindTracker();
				const res = await h.app.request(
					`/api/classes/cls-1/sessions/${MONDAY_1}/attendance?v=2`,
					{
						method: "PUT",
						headers: TEACHER,
						body: JSON.stringify({ entries }),
					},
				);
				expect(res.status).toBe(200);
				const json = (await res.json()) as {
					updated: number;
					recorded: boolean;
				};
				expect(json.updated).toBe(studentCount);
				expect(json.recorded).toBe(true);
				expect(h.getMaxBindCount()).toBeLessThanOrEqual(53);

				const updatedRows = await h.db
					.select()
					.from(schema.lesson)
					.where(
						and(
							eq(schema.lesson.classId, "cls-1"),
							eq(schema.lesson.date, MONDAY_1),
						),
					);
				expect(updatedRows).toHaveLength(studentCount);
				const byId = new Map(updatedRows.map((r) => [r.id, r]));
				for (const entry of entries) {
					const row = byId.get(entry.lessonId);
					expect(row?.attendance).toBe(entry.attendance);
					expect(row?.attendanceNote).toBe(entry.note);
					expect(row?.status).toBe(
						entry.attendance === "excused" ? "absent" : "completed",
					);
				}
			} finally {
				h.close();
			}
		},
	);

	test("bulk shift to excused_shift for N=150 students creates 150 makeup lessons under D1 limits", async () => {
		const h = await createTrackedD1Harness();
		try {
			await h.seedClass(150);
			const entries = Array.from({ length: 150 }, (_, idx) => ({
				lessonId: `l-${idx + 1}-1`,
				attendance: "excused_shift" as const,
				note: "Nghỉ có phép",
			}));

			h.resetBindTracker();
			const res = await h.app.request(
				`/api/classes/cls-1/sessions/${MONDAY_1}/attendance?v=2`,
				{
					method: "PUT",
					headers: TEACHER,
					body: JSON.stringify({ entries }),
				},
			);
			expect(res.status).toBe(200);
			expect(h.getMaxBindCount()).toBeLessThanOrEqual(53);

			const shifts = await h.db
				.select()
				.from(schema.attendanceAbsenceShift)
				.where(eq(schema.attendanceAbsenceShift.classId, "cls-1"));
			expect(shifts).toHaveLength(150);

			const makeups = await h.db
				.select()
				.from(schema.lesson)
				.where(
					and(
						eq(schema.lesson.classId, "cls-1"),
						eq(schema.lesson.date, MAKEUP_DATE_1),
					),
				);
			expect(makeups).toHaveLength(150);
		} finally {
			h.close();
		}
	});

	test.each([75, 100, 150])(
		"reversing excused_shift -> present for M=%i students on shared makeup date stays under D1 limits",
		async (studentCount) => {
			const h = await createTrackedD1Harness();
			try {
				await h.seedClass(studentCount);
				const shiftEntries = Array.from({ length: studentCount }, (_, idx) => ({
					lessonId: `l-${idx + 1}-1`,
					attendance: "excused_shift" as const,
					note: "",
				}));
				const shiftRes = await h.app.request(
					`/api/classes/cls-1/sessions/${MONDAY_1}/attendance?v=2`,
					{
						method: "PUT",
						headers: TEACHER,
						body: JSON.stringify({ entries: shiftEntries }),
					},
				);
				expect(shiftRes.status).toBe(200);

				const revertEntries = Array.from(
					{ length: studentCount },
					(_, idx) => ({
						lessonId: `l-${idx + 1}-1`,
						attendance: "present" as const,
						note: "Đã đi học",
					}),
				);
				h.resetBindTracker();
				const revertRes = await h.app.request(
					`/api/classes/cls-1/sessions/${MONDAY_1}/attendance?v=2`,
					{
						method: "PUT",
						headers: TEACHER,
						body: JSON.stringify({ entries: revertEntries }),
					},
				);
				expect(revertRes.status).toBe(200);
				expect(h.getMaxBindCount()).toBeLessThanOrEqual(53);

				const remainingShifts = await h.db
					.select()
					.from(schema.attendanceAbsenceShift)
					.where(eq(schema.attendanceAbsenceShift.classId, "cls-1"));
				expect(remainingShifts).toHaveLength(0);

				const remainingMakeups = await h.db
					.select()
					.from(schema.lesson)
					.where(
						and(
							eq(schema.lesson.classId, "cls-1"),
							eq(schema.lesson.date, MAKEUP_DATE_1),
						),
					);
				expect(remainingMakeups).toHaveLength(0);

				const sourceLessons = await h.db
					.select()
					.from(schema.lesson)
					.where(
						and(
							eq(schema.lesson.classId, "cls-1"),
							eq(schema.lesson.date, MONDAY_1),
						),
					);
				expect(sourceLessons).toHaveLength(studentCount);
				expect(
					sourceLessons.every(
						(r) =>
							r.status === "completed" &&
							r.attendance === "present" &&
							r.attendanceNote === "Đã đi học",
					),
				).toBe(true);
			} finally {
				h.close();
			}
		},
	);

	test("reversing M=50 excused_shift across 50 distinct makeup dates spans 2 post-delete R2 guard chunks and catches race on chunk 2 (index >= 40)", async () => {
		const h = await createTrackedD1Harness();
		try {
			const count = 50;
			await h.seedClass(count);

			// Seed 50 excused_shift rows with 50 distinct makeup dates.
			const distinctDates: string[] = [];
			for (let i = 1; i <= count; i += 1) {
				const mkDate = addDaysISO(MAKEUP_DATE_1, i);
				distinctDates.push(mkDate);
				await h.db
					.update(schema.lesson)
					.set({ status: "absent", attendance: "excused_shift" })
					.where(eq(schema.lesson.id, `l-${i}-1`));
				await h.db.insert(schema.lesson).values({
					id: `mk-dist-${i}`,
					orgId: "org-1",
					classId: "cls-1",
					enrollmentId: `e-${i}`,
					day: 1,
					time: "19:00",
					dur: 90,
					date: mkDate,
					status: "upcoming",
					zoom: "",
				});
				await h.db.insert(schema.attendanceAbsenceShift).values({
					id: `sh-dist-${i}`,
					orgId: "org-1",
					classId: "cls-1",
					enrollmentId: `e-${i}`,
					sourceLessonId: `l-${i}-1`,
					makeupLessonId: `mk-dist-${i}`,
					originalDate: MONDAY_1,
					makeupDate: mkDate,
				});
			}

			const revertEntries = Array.from({ length: count }, (_, idx) => ({
				lessonId: `l-${idx + 1}-1`,
				attendance: "present" as const,
				note: "",
			}));

			// 1) Inject concurrent live R2 on date index 45 (chunk 2 of post-delete R2 guard) -> must rollback & return 409 recording-locked.
			const chunk2Date = distinctDates[45];
			if (!chunk2Date) throw new Error("missing chunk2Date");
			h.interruptBeforeNextBatch(/^update "class"/i, async () => {
				await h.db.insert(schema.classSessionMeeting).values({
					id: "m-chunk2-r2",
					orgId: "org-1",
					classId: "cls-1",
					date: chunk2Date,
					recordingStatus: "ready",
					recordingStorageKey: "org-1/cls-1/chunk2/video.mp4",
					recordingExpiresAt: new Date(NOW_FIXED.getTime() + 60_000),
				});
			});

			h.resetBindTracker();
			const blockedRes = await h.app.request(
				`/api/classes/cls-1/sessions/${MONDAY_1}/attendance?v=2`,
				{
					method: "PUT",
					headers: TEACHER,
					body: JSON.stringify({ entries: revertEntries }),
				},
			);
			expect(blockedRes.status).toBe(409);
			expect(await blockedRes.json()).toMatchObject({
				code: RECORDING_ERROR_CODES.LOCKED,
				reason: "recording-locked",
			});
			expect(h.getMaxBindCount()).toBeLessThanOrEqual(53);
			expect(
				await h.db
					.select()
					.from(schema.attendanceAbsenceShift)
					.where(eq(schema.attendanceAbsenceShift.classId, "cls-1")),
			).toHaveLength(count);

			// 2) Remove live R2 -> multi-chunk post-delete R2 guard succeeds cleanly.
			await h.db
				.delete(schema.classSessionMeeting)
				.where(eq(schema.classSessionMeeting.id, "m-chunk2-r2"));
			h.resetBindTracker();
			const okRes = await h.app.request(
				`/api/classes/cls-1/sessions/${MONDAY_1}/attendance?v=2`,
				{
					method: "PUT",
					headers: TEACHER,
					body: JSON.stringify({ entries: revertEntries }),
				},
			);
			expect(okRes.status).toBe(200);
			expect(h.getMaxBindCount()).toBeLessThanOrEqual(53);
			expect(
				await h.db
					.select()
					.from(schema.attendanceAbsenceShift)
					.where(eq(schema.attendanceAbsenceShift.classId, "cls-1")),
			).toHaveLength(0);
		} finally {
			h.close();
		}
	});

	test("reversing M=100 with live R2 blocks 409 when last lesson, allows 200 when another lesson (inserted after makeups) or class_session exists", async () => {
		const h = await createTrackedD1Harness();
		try {
			await h.seedClass(100);
			const shiftEntries = Array.from({ length: 100 }, (_, idx) => ({
				lessonId: `l-${idx + 1}-1`,
				attendance: "excused_shift" as const,
				note: "",
			}));
			expect(
				(
					await h.app.request(
						`/api/classes/cls-1/sessions/${MONDAY_1}/attendance?v=2`,
						{
							method: "PUT",
							headers: TEACHER,
							body: JSON.stringify({ entries: shiftEntries }),
						},
					)
				).status,
			).toBe(200);

			await h.db.insert(schema.classSessionMeeting).values({
				id: "m-live-100",
				orgId: "org-1",
				classId: "cls-1",
				date: MAKEUP_DATE_1,
				recordingStatus: "ready",
				recordingStorageKey: "org-1/cls-1/mk100/video.mp4",
				recordingExpiresAt: new Date(NOW_FIXED.getTime() + 60_000),
			});

			const revertEntries = Array.from({ length: 100 }, (_, idx) => ({
				lessonId: `l-${idx + 1}-1`,
				attendance: "present" as const,
				note: "",
			}));

			h.resetBindTracker();
			const blockedRes = await h.app.request(
				`/api/classes/cls-1/sessions/${MONDAY_1}/attendance?v=2`,
				{
					method: "PUT",
					headers: TEACHER,
					body: JSON.stringify({ entries: revertEntries }),
				},
			);
			expect(blockedRes.status).toBe(409);
			expect(await blockedRes.json()).toMatchObject({
				code: RECORDING_ERROR_CODES.LOCKED,
				reason: "recording-locked",
			});
			expect(h.getMaxBindCount()).toBeLessThanOrEqual(53);

			// Insert another non-deleted lesson AFTER all 100 makeup lessons (catches accidental .limit(1) on pre-check).
			await h.db.insert(schema.student).values({
				id: "s-extra",
				orgId: "org-1",
				name: "Học viên khác",
				email: "extra@test.local",
			});
			await h.db.insert(schema.enrollment).values({
				id: "e-extra",
				orgId: "org-1",
				classId: "cls-1",
				studentId: "s-extra",
				status: "active",
			});
			await h.db.insert(schema.lesson).values({
				id: "zzz-keep-lesson",
				orgId: "org-1",
				classId: "cls-1",
				enrollmentId: "e-extra",
				day: 1,
				time: "19:00",
				dur: 90,
				date: MAKEUP_DATE_1,
				status: "upcoming",
				zoom: "",
			});

			h.resetBindTracker();
			const allowedRes = await h.app.request(
				`/api/classes/cls-1/sessions/${MONDAY_1}/attendance?v=2`,
				{
					method: "PUT",
					headers: TEACHER,
					body: JSON.stringify({ entries: revertEntries }),
				},
			);
			expect(allowedRes.status).toBe(200);
			expect(h.getMaxBindCount()).toBeLessThanOrEqual(53);
			const remainingOnMakeupDate = await h.db
				.select()
				.from(schema.lesson)
				.where(
					and(
						eq(schema.lesson.classId, "cls-1"),
						eq(schema.lesson.date, MAKEUP_DATE_1),
					),
				);
			expect(remainingOnMakeupDate.map((r) => r.id)).toEqual([
				"zzz-keep-lesson",
			]);

			// Also verify class_session on MAKEUP_DATE_1 allows reversal when no other lesson exists.
			await h.db
				.delete(schema.lesson)
				.where(eq(schema.lesson.id, "zzz-keep-lesson"));
			expect(
				(
					await h.app.request(
						`/api/classes/cls-1/sessions/${MONDAY_1}/attendance?v=2`,
						{
							method: "PUT",
							headers: TEACHER,
							body: JSON.stringify({ entries: shiftEntries }),
						},
					)
				).status,
			).toBe(200);
			await h.db.insert(schema.classSession).values({
				id: "cs-keep-mk",
				orgId: "org-1",
				classId: "cls-1",
				date: MAKEUP_DATE_1,
				time: "19:00",
				dur: 90,
			});
			h.resetBindTracker();
			const allowedByClassSession = await h.app.request(
				`/api/classes/cls-1/sessions/${MONDAY_1}/attendance?v=2`,
				{
					method: "PUT",
					headers: TEACHER,
					body: JSON.stringify({ entries: revertEntries }),
				},
			);
			expect(allowedByClassSession.status).toBe(200);
			expect(h.getMaxBindCount()).toBeLessThanOrEqual(53);
			expect(
				await h.db
					.select()
					.from(schema.attendanceAbsenceShift)
					.where(eq(schema.attendanceAbsenceShift.classId, "cls-1")),
			).toHaveLength(0);
		} finally {
			h.close();
		}
	});

	test("swap race on later chunk (N=150: cancel l-120-1 + insert l-151-1 before db.batch) rolls back atomically with 409 roster-changed", async () => {
		const h = await createTrackedD1Harness();
		try {
			await h.seedClass(150);
			await h.db.insert(schema.student).values({
				id: "s-151",
				orgId: "org-1",
				name: "Học viên 151",
				email: "hv151@test.local",
			});
			await h.db.insert(schema.enrollment).values({
				id: "e-151",
				orgId: "org-1",
				classId: "cls-1",
				studentId: "s-151",
				status: "active",
			});

			h.interruptBeforeNextBatch(/^update "class"/i, async () => {
				await h.db
					.update(schema.lesson)
					.set({ status: "cancelled" })
					.where(eq(schema.lesson.id, "l-120-1"));
				await h.db.insert(schema.lesson).values({
					id: "l-151-1",
					orgId: "org-1",
					classId: "cls-1",
					enrollmentId: "e-151",
					day: 1,
					time: "19:00",
					dur: 90,
					date: MONDAY_1,
					status: "upcoming",
					zoom: "",
				});
			});

			const entries = Array.from({ length: 150 }, (_, idx) => ({
				lessonId: `l-${idx + 1}-1`,
				attendance: "present" as AttendanceStatus,
				note: "",
			}));

			const res = await h.app.request(
				`/api/classes/cls-1/sessions/${MONDAY_1}/attendance?v=2`,
				{
					method: "PUT",
					headers: TEACHER,
					body: JSON.stringify({ entries }),
				},
			);
			expect(res.status).toBe(409);
			expect(await res.json()).toEqual({
				error: "roster changed",
				reason: "roster-changed",
			});

			const rows = await h.db
				.select()
				.from(schema.lesson)
				.where(
					and(
						eq(schema.lesson.classId, "cls-1"),
						eq(schema.lesson.date, MONDAY_1),
					),
				);
			const nonCancelled = rows.filter((r) => r.status !== "cancelled");
			expect(nonCancelled.every((r) => r.status === "upcoming")).toBe(true);
			expect(
				await h.db
					.select()
					.from(schema.attendanceAbsenceShift)
					.where(eq(schema.attendanceAbsenceShift.classId, "cls-1")),
			).toHaveLength(0);
		} finally {
			h.close();
		}
	});

	test("concurrent R2 upload race during M=100 reversal rolls back and returns 409 recording-locked", async () => {
		const h = await createTrackedD1Harness();
		try {
			await h.seedClass(100);
			const shiftEntries = Array.from({ length: 100 }, (_, idx) => ({
				lessonId: `l-${idx + 1}-1`,
				attendance: "excused_shift" as const,
				note: "",
			}));
			expect(
				(
					await h.app.request(
						`/api/classes/cls-1/sessions/${MONDAY_1}/attendance?v=2`,
						{
							method: "PUT",
							headers: TEACHER,
							body: JSON.stringify({ entries: shiftEntries }),
						},
					)
				).status,
			).toBe(200);

			h.interruptBeforeNextBatch(/^update "class"/i, async () => {
				await h.db.insert(schema.classSessionMeeting).values({
					id: "m-race-r2",
					orgId: "org-1",
					classId: "cls-1",
					date: MAKEUP_DATE_1,
					recordingStatus: "ready",
					recordingStorageKey: "org-1/cls-1/race/video.mp4",
					recordingExpiresAt: new Date(NOW_FIXED.getTime() + 60_000),
				});
			});

			const revertEntries = Array.from({ length: 100 }, (_, idx) => ({
				lessonId: `l-${idx + 1}-1`,
				attendance: "present" as const,
				note: "",
			}));
			const res = await h.app.request(
				`/api/classes/cls-1/sessions/${MONDAY_1}/attendance?v=2`,
				{
					method: "PUT",
					headers: TEACHER,
					body: JSON.stringify({ entries: revertEntries }),
				},
			);
			expect(res.status).toBe(409);
			expect(await res.json()).toMatchObject({
				code: RECORDING_ERROR_CODES.LOCKED,
				reason: "recording-locked",
			});

			expect(
				await h.db
					.select()
					.from(schema.attendanceAbsenceShift)
					.where(eq(schema.attendanceAbsenceShift.classId, "cls-1")),
			).toHaveLength(100);
			expect(
				await h.db
					.select()
					.from(schema.lesson)
					.where(
						and(
							eq(schema.lesson.classId, "cls-1"),
							eq(schema.lesson.date, MAKEUP_DATE_1),
						),
					),
			).toHaveLength(100);
		} finally {
			h.close();
		}
	});

	test("concurrent moveDate race during reversal (non-null m.date and null m.date) rolls back and returns 409 recording-locked", async () => {
		const h = await createTrackedD1Harness();
		try {
			await h.seedClass(1);
			expect(
				(
					await h.app.request("/api/lessons/l-1-1/attendance", {
						method: "PUT",
						headers: TEACHER,
						body: JSON.stringify({ attendance: "excused_shift", note: "" }),
					})
				).status,
			).toBe(200);

			const [shift] = await h.db
				.select()
				.from(schema.attendanceAbsenceShift)
				.where(eq(schema.attendanceAbsenceShift.sourceLessonId, "l-1-1"));
			if (!shift) throw new Error("missing shift");

			await h.db.insert(schema.classSessionMeeting).values({
				id: "m-moved-r2",
				orgId: "org-1",
				classId: "cls-1",
				date: MAKEUP_DATE_2,
				recordingStatus: "ready",
				recordingStorageKey: "org-1/cls-1/moved/video.mp4",
				recordingExpiresAt: new Date(NOW_FIXED.getTime() + 60_000),
			});

			// Case A: non-null m.date moved concurrently to MAKEUP_DATE_2 (which has live R2)
			h.interruptBeforeNextBatch(/^update "class"/i, async () => {
				await h.db
					.update(schema.lesson)
					.set({ date: MAKEUP_DATE_2 })
					.where(eq(schema.lesson.id, shift.makeupLessonId));
				await h.db
					.update(schema.attendanceAbsenceShift)
					.set({ makeupDate: MAKEUP_DATE_2 })
					.where(eq(schema.attendanceAbsenceShift.id, shift.id));
			});

			const resA = await h.app.request("/api/lessons/l-1-1/attendance", {
				method: "PUT",
				headers: TEACHER,
				body: JSON.stringify({ attendance: "present", note: "" }),
			});
			expect(resA.status).toBe(409);
			expect(await resA.json()).toMatchObject({
				code: RECORDING_ERROR_CODES.LOCKED,
				reason: "recording-locked",
			});
			const [sourceAfterA] = await h.db
				.select()
				.from(schema.lesson)
				.where(eq(schema.lesson.id, "l-1-1"));
			expect(sourceAfterA?.attendance).toBe("excused_shift");
			expect(
				await h.db
					.select()
					.from(schema.attendanceAbsenceShift)
					.where(eq(schema.attendanceAbsenceShift.id, shift.id)),
			).toHaveLength(1);

			// Case B: makeupRow.date === null moved concurrently to MAKEUP_DATE_2 (m.date IS NULL pin)
			await h.db
				.update(schema.lesson)
				.set({ date: null })
				.where(eq(schema.lesson.id, shift.makeupLessonId));
			await h.db
				.update(schema.attendanceAbsenceShift)
				.set({ makeupDate: MAKEUP_DATE_1 })
				.where(eq(schema.attendanceAbsenceShift.id, shift.id));

			h.interruptBeforeNextBatch(/^update "class"/i, async () => {
				await h.db
					.update(schema.lesson)
					.set({ date: MAKEUP_DATE_2 })
					.where(eq(schema.lesson.id, shift.makeupLessonId));
				await h.db
					.update(schema.attendanceAbsenceShift)
					.set({ makeupDate: MAKEUP_DATE_2 })
					.where(eq(schema.attendanceAbsenceShift.id, shift.id));
			});

			const resB = await h.app.request("/api/lessons/l-1-1/attendance", {
				method: "PUT",
				headers: TEACHER,
				body: JSON.stringify({ attendance: "present", note: "" }),
			});
			expect(resB.status).toBe(409);
			expect(await resB.json()).toMatchObject({
				code: RECORDING_ERROR_CODES.LOCKED,
				reason: "recording-locked",
			});
			const [sourceAfterB] = await h.db
				.select()
				.from(schema.lesson)
				.where(eq(schema.lesson.id, "l-1-1"));
			expect(sourceAfterB?.attendance).toBe("excused_shift");
			expect(
				await h.db
					.select()
					.from(schema.attendanceAbsenceShift)
					.where(eq(schema.attendanceAbsenceShift.id, shift.id)),
			).toHaveLength(1);
		} finally {
			h.close();
		}
	});

	test("direct applyAttendanceChanges in mode='single' with 100 entries succeeds with maxBindCount <= 51", async () => {
		const h = await createTrackedD1Harness();
		try {
			await h.seedClass(100);
			const entries = Array.from({ length: 100 }, (_, idx) => ({
				lessonId: `l-${idx + 1}-1`,
				attendance: "present" as const,
				note: "",
			}));

			h.resetBindTracker();
			const result = await applyAttendanceChanges({
				db: h.db,
				orgId: "org-1",
				cls: {
					id: "cls-1",
					status: "active",
					schedule: JSON.stringify({ days: [0], start: "19:00", end: "20:30" }),
					schedulingMode: "auto",
				},
				dateISO: MONDAY_1,
				entries,
				mode: "single",
				now: NOW_FIXED,
			});
			expect(result.ok).toBe(true);
			if (result.ok) {
				expect(result.updated).toBe(100);
			}
			expect(h.getMaxBindCount()).toBeLessThanOrEqual(51);
		} finally {
			h.close();
		}
	});
});
