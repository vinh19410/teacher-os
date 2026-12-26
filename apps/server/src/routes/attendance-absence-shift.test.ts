import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	EXCUSED_SHIFT_QUOTA,
	RECORDING_ERROR_CODES,
	studentClassDetailSchema,
	studentScheduleResponseSchema,
	studentSessionDetailResponseSchema,
} from "@teacher-os/api/contracts";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { and, asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { beforeEach, describe, expect, test } from "vitest";
import { buildApp, type Db } from "../app";
import { loadClassCurriculumSummary } from "../lib/session-curriculum-materials";

const CORS_ORIGIN = "http://localhost:8001";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

const TEACHER = {
	"x-test-user": "teacher-1",
	origin: CORS_ORIGIN,
	"content-type": "application/json",
};
const STUDENT = {
	"x-test-user": "student-1",
	origin: CORS_ORIGIN,
};

/** Cố định 2026-10-12 (Thứ Hai, giờ VN 10:00). */
const MONDAY_1 = "2026-10-12";
const MONDAY_2 = "2026-10-19";
const MONDAY_3 = "2026-10-26";
const MONDAY_4 = "2026-11-02";
const NOW_FIXED = new Date("2026-10-26T03:00:00Z"); // 10:00 VN on MONDAY_3

const sessionFor = async (headers: Headers) => {
	const userKey = headers.get("x-test-user");
	if (userKey === "teacher-1") {
		return { userId: "t-1", userName: "Cô Lan", role: "teacher" as const };
	}
	if (userKey === "student-1") {
		return {
			userId: "u-s1",
			userName: "Minh",
			email: "minh@test.local",
			emailVerified: true,
			role: "student" as const,
		};
	}
	return null;
};

let db: Db;

beforeEach(async () => {
	const client = createClient({ url: "file::memory:" });
	const raw = drizzle(client, { schema });
	await migrateTestDb(raw, { migrationsFolder: MIGRATIONS_DIR });
	db = raw as unknown as Db;

	await db.insert(schema.organization).values({ id: "org-1", name: "Org 1" });
	await db.insert(schema.user).values([
		{ id: "t-1", name: "Cô Lan", email: "lan@test.local", role: "teacher" },
		{ id: "u-s1", name: "Minh", email: "minh@test.local", role: "student" },
	]);
	await db.insert(schema.membership).values({
		id: "mem-1",
		orgId: "org-1",
		userId: "t-1",
		role: "teacher",
	});
}, 30_000);

function createApp(now: Date = NOW_FIXED) {
	return buildApp({
		getDb: () => db,
		now: () => now,
		corsOrigin: CORS_ORIGIN,
		getSessionUser: sessionFor,
		authHandler: async () => new Response(null, { status: 404 }),
	});
}

async function seedScheduleClass(opts?: {
	students?: number;
	schedulingMode?: "auto" | "manual";
	zoom?: string;
}) {
	const count = opts?.students ?? 2;
	const mode = opts?.schedulingMode ?? "auto";
	const zoom = opts?.zoom ?? "";
	await db.insert(schema.classTable).values({
		id: "cls-1",
		orgId: "org-1",
		name: "IELTS 6.5",
		schedule: JSON.stringify({ days: [0], start: "19:00", end: "20:30" }),
		startDate: MONDAY_1,
		sessionsTotal: 4,
		schedulingMode: mode,
		status: "active",
	});

	for (let i = 1; i <= count; i += 1) {
		await db.insert(schema.student).values({
			id: `s-${i}`,
			orgId: "org-1",
			name: `Học viên ${i}`,
			email: i === 1 ? "minh@test.local" : `hv${i}@test.local`,
		});
		await db.insert(schema.enrollment).values({
			id: `e-${i}`,
			orgId: "org-1",
			classId: "cls-1",
			studentId: `s-${i}`,
			status: "active",
		});
		await db.insert(schema.sessionPackage).values({
			id: `pkg-${i}`,
			orgId: "org-1",
			studentId: `s-${i}`,
			enrollmentId: `e-${i}`,
			total: 4,
			status: "active",
		});

		const dates = [MONDAY_1, MONDAY_2, MONDAY_3, MONDAY_4];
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
				zoom,
			});
		}
	}
}

describe("attendance_absence_shift integration (#948)", () => {
	test("5 trạng thái (excused_shift, excused, unexcused, present, late): group chỉ thêm buổi bù cuối khóa cho đúng học viên vắng dời buổi", async () => {
		await seedScheduleClass({ students: 2, zoom: "https://zoom.us/j/static" });
		const app = createApp();

		const res = await app.request(
			`/api/classes/cls-1/sessions/${MONDAY_1}/attendance`,
			{
				method: "PUT",
				headers: TEACHER,
				body: JSON.stringify({
					entries: [
						{ lessonId: "l-1-1", attendance: "excused_shift", note: "Ốm" },
						{ lessonId: "l-2-1", attendance: "unexcused", note: "Quên lịch" },
					],
				}),
			},
		);
		expect(res.status).toBe(200);
		const json = (await res.json()) as {
			updated: number;
			recorded: boolean;
			makeupDatesByLessonId: Record<string, string | null>;
		};
		expect(json.updated).toBe(2);
		expect(json.recorded).toBe(true);
		expect(json.makeupDatesByLessonId["l-1-1"]).toBe("2026-11-09");
		expect(json.makeupDatesByLessonId["l-2-1"]).toBeNull();

		// Học viên 1 có thêm buổi thứ 5 vào 2026-11-09; Học viên 2 vẫn 4 buổi (l-2-1 là completed)
		const e1Lessons = await db
			.select()
			.from(schema.lesson)
			.where(eq(schema.lesson.enrollmentId, "e-1"))
			.orderBy(asc(schema.lesson.date));
		expect(e1Lessons).toHaveLength(5);
		expect(e1Lessons[0]).toMatchObject({
			id: "l-1-1",
			status: "absent",
			attendance: "excused_shift",
			attendanceNote: "Ốm",
		});
		expect(e1Lessons[4]).toMatchObject({
			date: "2026-11-09",
			status: "upcoming",
			attendance: null,
			zoom: "https://zoom.us/j/static",
		});

		const e2Lessons = await db
			.select()
			.from(schema.lesson)
			.where(eq(schema.lesson.enrollmentId, "e-2"));
		expect(e2Lessons).toHaveLength(4);
		expect(e2Lessons.find((r) => r.id === "l-2-1")).toMatchObject({
			status: "completed",
			attendance: "unexcused",
		});

		// /api/kernel snapshot có absenceShifts
		const kernelRes = await app.request("/api/kernel", { headers: TEACHER });
		expect(kernelRes.status).toBe(200);
		const kernelJson = (await kernelRes.json()) as {
			absenceShifts: Array<{
				sourceLessonId: string;
				originalDate: string;
				makeupDate: string;
			}>;
		};
		expect(kernelJson.absenceShifts).toHaveLength(1);
		expect(kernelJson.absenceShifts[0]).toMatchObject({
			sourceLessonId: "l-1-1",
			originalDate: MONDAY_1,
			makeupDate: "2026-11-09",
		});
	});

	test("buổi bù không copy link per-session từ class_session_meeting để auto-Zoom tạo link mới", async () => {
		await seedScheduleClass({ students: 1, zoom: "https://zoom.us/j/sess1" });
		await db.insert(schema.classSessionMeeting).values({
			id: "m-1",
			orgId: "org-1",
			classId: "cls-1",
			date: MONDAY_1,
			zoomMeetingId: "sess1",
			joinUrl: "https://zoom.us/j/sess1",
		});
		const app = createApp();

		const res = await app.request("/api/lessons/l-1-1/attendance", {
			method: "PUT",
			headers: TEACHER,
			body: JSON.stringify({ attendance: "excused_shift", note: "" }),
		});
		expect(res.status).toBe(200);
		const body = (await res.json()) as { makeupDate: string | null };
		expect(body.makeupDate).toBe("2026-11-09");

		const [mk] = await db
			.select()
			.from(schema.lesson)
			.where(
				and(
					eq(schema.lesson.enrollmentId, "e-1"),
					eq(schema.lesson.date, "2026-11-09"),
				),
			);
		expect(mk?.zoom).toBe("");
	});

	test("hạn mức EXCUSED_SHIFT_QUOTA = 3/enrollment; Bảo lưu buổi (excused) không tốn hạn mức; re-save idempotent", async () => {
		await seedScheduleClass({ students: 1 });
		const app = createApp(new Date("2026-11-02T03:00:00Z"));

		// 3 lần vắng dời buổi qua PUT /api/lessons/:id/attendance
		for (const id of ["l-1-1", "l-1-2", "l-1-3"]) {
			const res = await app.request(`/api/lessons/${id}/attendance`, {
				method: "PUT",
				headers: TEACHER,
				body: JSON.stringify({ attendance: "excused_shift", note: "Bận" }),
			});
			expect(res.status).toBe(200);
		}

		// Idempotent re-save buổi 1 (sửa ghi chú) không bị tính thêm và giữ nguyên buổi bù
		const resave = await app.request("/api/lessons/l-1-1/attendance", {
			method: "PUT",
			headers: TEACHER,
			body: JSON.stringify({
				attendance: "excused_shift",
				note: "Cập nhật lý do",
			}),
		});
		expect(resave.status).toBe(200);
		expect(await resave.json()).toMatchObject({
			updated: 1,
			recorded: true,
			makeupDate: "2026-11-09",
		});

		const shiftsBefore4th = await db
			.select()
			.from(schema.attendanceAbsenceShift)
			.where(eq(schema.attendanceAbsenceShift.enrollmentId, "e-1"));
		expect(shiftsBefore4th).toHaveLength(EXCUSED_SHIFT_QUOTA);

		// Buổi 4 dùng Bảo lưu buổi (excused) -> thành công, status absent, không thêm buổi bù
		const reserveRes = await app.request("/api/lessons/l-1-4/attendance", {
			method: "PUT",
			headers: TEACHER,
			body: JSON.stringify({ attendance: "excused", note: "Bảo lưu" }),
		});
		expect(reserveRes.status).toBe(200);

		// Đổi buổi 4 từ Bảo lưu sang Vắng dời buổi -> chạm trần 3/3 -> 422 absence-quota-exceeded
		const overQuotaRes = await app.request("/api/lessons/l-1-4/attendance", {
			method: "PUT",
			headers: TEACHER,
			body: JSON.stringify({ attendance: "excused_shift", note: "" }),
		});
		expect(overQuotaRes.status).toBe(422);
		expect(await overQuotaRes.json()).toMatchObject({
			reason: "absence-quota-exceeded",
			limit: EXCUSED_SHIFT_QUOTA,
			used: EXCUSED_SHIFT_QUOTA,
		});
	});

	test("tab cũ (không có ?v=2) lưu lại ca hiển thị excused không xoá buổi bù; client ?v=2 vẫn đổi được sang excused", async () => {
		await seedScheduleClass({ students: 2 });
		const app = createApp();
		const url = `/api/classes/cls-1/sessions/${MONDAY_1}/attendance`;
		const save = (path: string, shiftedAs: string, note: string) =>
			app.request(path, {
				method: "PUT",
				headers: TEACHER,
				body: JSON.stringify({
					entries: [
						{ lessonId: "l-1-1", attendance: shiftedAs, note },
						{ lessonId: "l-2-1", attendance: "present", note: "" },
					],
				}),
			});
		const sourceState = async () => {
			const [row] = await db
				.select()
				.from(schema.lesson)
				.where(eq(schema.lesson.id, "l-1-1"));
			const shifts = await db
				.select()
				.from(schema.attendanceAbsenceShift)
				.where(eq(schema.attendanceAbsenceShift.sourceLessonId, "l-1-1"));
			return { row, shifts };
		};

		expect((await save(`${url}?v=2`, "excused_shift", "Ốm")).status).toBe(200);
		const before = await sourceState();
		expect(before.shifts).toHaveLength(1);

		const legacyRes = await save(url, "excused", "Ốm, đã báo");
		expect(legacyRes.status).toBe(200);
		const afterLegacy = await sourceState();
		expect(afterLegacy.row?.attendance).toBe("excused_shift");
		expect(afterLegacy.row?.attendanceNote).toBe("Ốm, đã báo");
		expect(afterLegacy.shifts).toEqual(before.shifts);
		const makeupId = before.shifts[0]?.makeupLessonId ?? "";
		expect(
			await db
				.select()
				.from(schema.lesson)
				.where(eq(schema.lesson.id, makeupId)),
		).toHaveLength(1);

		expect((await save(`${url}?v=2`, "excused", "Bảo lưu")).status).toBe(200);
		const afterCurrent = await sourceState();
		expect(afterCurrent.row?.attendance).toBe("excused");
		expect(afterCurrent.shifts).toHaveLength(0);
		expect(
			await db
				.select()
				.from(schema.lesson)
				.where(eq(schema.lesson.id, makeupId)),
		).toHaveLength(0);
	});

	test("hoàn tác excused_shift -> present xóa buổi bù; bị chặn 409 nếu buổi bù đã chạm hoặc có R2 recording live", async () => {
		await seedScheduleClass({ students: 1 });
		const app = createApp();

		const shiftRes = await app.request("/api/lessons/l-1-1/attendance", {
			method: "PUT",
			headers: TEACHER,
			body: JSON.stringify({ attendance: "excused_shift", note: "" }),
		});
		expect(shiftRes.status).toBe(200);

		// Khóa hủy/xóa trực tiếp buổi bù (409 absence-makeup-locked)
		const [shiftRow] = await db
			.select()
			.from(schema.attendanceAbsenceShift)
			.where(eq(schema.attendanceAbsenceShift.sourceLessonId, "l-1-1"));
		expect(shiftRow).toBeDefined();
		if (!shiftRow) throw new Error("missing shiftRow");
		const mkId = shiftRow.makeupLessonId;

		const cancelMk = await app.request(`/api/lessons/${mkId}/cancel`, {
			method: "POST",
			headers: TEACHER,
			body: JSON.stringify({}),
		});
		expect(cancelMk.status).toBe(409);
		expect(await cancelMk.json()).toMatchObject({
			reason: "absence-makeup-locked",
		});

		const cancelBucket = await app.request(
			`/api/classes/cls-1/sessions/${shiftRow.makeupDate}/cancel`,
			{
				method: "POST",
				headers: TEACHER,
				body: JSON.stringify({}),
			},
		);
		expect(cancelBucket.status).toBe(409);
		expect(await cancelBucket.json()).toMatchObject({
			reason: "absence-makeup-locked",
		});

		// Nếu buổi bù đã có R2 recording live -> hoàn tác buổi gốc bị 409 recording-locked
		await db.insert(schema.classSessionMeeting).values({
			id: "m-mk-live",
			orgId: "org-1",
			classId: "cls-1",
			date: shiftRow.makeupDate,
			recordingStatus: "ready",
			recordingStorageKey: "org-1/cls-1/mk/video.mp4",
			recordingExpiresAt: new Date(NOW_FIXED.getTime() + 60_000),
		});
		const r2Blocked = await app.request("/api/lessons/l-1-1/attendance", {
			method: "PUT",
			headers: TEACHER,
			body: JSON.stringify({ attendance: "present", note: "" }),
		});
		expect(r2Blocked.status).toBe(409);
		expect(await r2Blocked.json()).toMatchObject({
			code: RECORDING_ERROR_CODES.LOCKED,
			reason: "recording-locked",
		});

		// Xóa recording guard, đánh dấu ghi chú lên buổi bù -> hoàn tác bị 409 makeup-touched
		await db
			.delete(schema.classSessionMeeting)
			.where(eq(schema.classSessionMeeting.id, "m-mk-live"));
		await db
			.update(schema.lesson)
			.set({ attendanceNote: "GV ghi chú" })
			.where(eq(schema.lesson.id, mkId));
		const touchedBlocked = await app.request("/api/lessons/l-1-1/attendance", {
			method: "PUT",
			headers: TEACHER,
			body: JSON.stringify({ attendance: "present", note: "" }),
		});
		expect(touchedBlocked.status).toBe(409);
		expect(await touchedBlocked.json()).toMatchObject({
			reason: "makeup-touched",
		});

		// Đưa buổi bù về untouched -> hoàn tác thành công, xóa shift + makeup lesson
		await db
			.update(schema.lesson)
			.set({ attendanceNote: "" })
			.where(eq(schema.lesson.id, mkId));
		const okReverse = await app.request("/api/lessons/l-1-1/attendance", {
			method: "PUT",
			headers: TEACHER,
			body: JSON.stringify({ attendance: "present", note: "Đi bù rồi" }),
		});
		expect(okReverse.status).toBe(200);
		expect(
			await db
				.select()
				.from(schema.attendanceAbsenceShift)
				.where(eq(schema.attendanceAbsenceShift.enrollmentId, "e-1")),
		).toHaveLength(0);
		expect(
			await db
				.select()
				.from(schema.lesson)
				.where(eq(schema.lesson.enrollmentId, "e-1")),
		).toHaveLength(4);
	});

	test("lớp manual: thêm/xóa buổi giữ nguyên sessionPackage.total (không đếm thừa buổi excused_shift), chặn xóa buổi bù, và đồng bộ moveDate", async () => {
		await seedScheduleClass({ students: 1, schedulingMode: "manual" });
		await db.insert(schema.classSession).values([
			{
				id: "cs-1",
				orgId: "org-1",
				classId: "cls-1",
				date: MONDAY_1,
				time: "19:00",
				dur: 90,
			},
			{
				id: "cs-temp",
				orgId: "org-1",
				classId: "cls-1",
				date: "2026-11-16",
				time: "19:00",
				dur: 90,
			},
		]);
		await db.insert(schema.lesson).values({
			id: "l-temp",
			orgId: "org-1",
			classId: "cls-1",
			enrollmentId: "e-1",
			day: 1,
			time: "19:00",
			dur: 90,
			date: "2026-11-16",
			status: "upcoming",
		});

		const app = createApp();

		// Đánh dấu l-1-1 excused_shift -> tạo buổi bù vào 2026-11-23
		const shiftRes = await app.request("/api/lessons/l-1-1/attendance", {
			method: "PUT",
			headers: TEACHER,
			body: JSON.stringify({ attendance: "excused_shift", note: "" }),
		});
		expect(shiftRes.status).toBe(200);
		const shiftJson = (await shiftRes.json()) as { makeupDate: string | null };
		expect(shiftJson.makeupDate).toBe("2026-11-23");

		// Cố gắng DELETE bucket 2026-11-23 -> 409 absence-makeup-locked
		const delMk = await app.request("/api/classes/cls-1/sessions/2026-11-23", {
			method: "DELETE",
			headers: TEACHER,
		});
		expect(delMk.status).toBe(409);
		expect(await delMk.json()).toMatchObject({
			reason: "absence-makeup-locked",
		});

		// Xóa buổi 2026-11-16 bình thường -> sessionPackage.total phải đếm đúng 4 buổi (trừ l-1-1 absent+excused_shift)
		const delTemp = await app.request(
			"/api/classes/cls-1/sessions/2026-11-16",
			{
				method: "DELETE",
				headers: TEACHER,
			},
		);
		expect(delTemp.status).toBe(200);
		const [pkg] = await db
			.select()
			.from(schema.sessionPackage)
			.where(eq(schema.sessionPackage.enrollmentId, "e-1"));
		expect(pkg?.total).toBe(4);

		// moveDate ngày bù 2026-11-23 -> 2026-11-25 cập nhật attendance_absence_shift.makeup_date
		const moveRes = await app.request(
			"/api/classes/cls-1/sessions/2026-11-23/edit",
			{
				method: "POST",
				headers: TEACHER,
				body: JSON.stringify({ moveDate: "2026-11-25" }),
			},
		);
		expect(moveRes.status).toBe(200);
		const [shiftAfterMove] = await db
			.select()
			.from(schema.attendanceAbsenceShift)
			.where(eq(schema.attendanceAbsenceShift.sourceLessonId, "l-1-1"));
		expect(shiftAfterMove?.makeupDate).toBe("2026-11-25");
	});

	test("DELETE /enrollments/:id xóa attendance_absence_shift trước lesson không lỗi FK", async () => {
		await seedScheduleClass({ students: 1 });
		const app = createApp();

		const shiftRes = await app.request("/api/lessons/l-1-1/attendance", {
			method: "PUT",
			headers: TEACHER,
			body: JSON.stringify({ attendance: "excused_shift", note: "" }),
		});
		expect(shiftRes.status).toBe(200);

		const removeRes = await app.request("/api/enrollments/e-1", {
			method: "DELETE",
			headers: TEACHER,
		});
		expect(removeRes.status).toBe(200);
		expect(
			await db
				.select()
				.from(schema.attendanceAbsenceShift)
				.where(eq(schema.attendanceAbsenceShift.enrollmentId, "e-1")),
		).toHaveLength(0);
	});

	test("Student API trả attendance, absenceShiftedToDate, makeupFromDate, giữ đúng totalTeachingSessions và KHÔNG bao giờ lộ attendanceNote", async () => {
		await seedScheduleClass({ students: 1 });
		const app = createApp();

		const secretTeacherNote = "Học viên hay mất tập trung (ghi chú nội bộ)";
		await app.request("/api/lessons/l-1-1/attendance", {
			method: "PUT",
			headers: TEACHER,
			body: JSON.stringify({
				attendance: "excused_shift",
				note: secretTeacherNote,
			}),
		});

		const detailRes = await app.request("/api/student/classes/cls-1", {
			headers: STUDENT,
		});
		expect(detailRes.status).toBe(200);
		const detailRaw = await detailRes.text();
		expect(detailRaw).not.toContain(secretTeacherNote);
		expect(detailRaw).not.toContain("attendanceNote");
		const detail = studentClassDetailSchema.parse(JSON.parse(detailRaw));
		const origItem = detail.lessons.find((l) => l.id === "l-1-1");
		const mkItem = detail.lessons.find((l) => l.date === "2026-11-09");
		expect(origItem).toMatchObject({
			status: "absent",
			attendance: "excused_shift",
			absenceShiftedToDate: "2026-11-09",
		});
		expect(mkItem).toMatchObject({
			status: "upcoming",
			makeupFromDate: MONDAY_1,
		});

		// totalTeachingSessions trên buổi 2026-11-09 loại l-1-1 absent+excused_shift -> giữ đúng 4 buổi
		const sessionDetailRes = await app.request(
			"/api/student/classes/cls-1/sessions/2026-11-09",
			{ headers: STUDENT },
		);
		expect(sessionDetailRes.status).toBe(200);
		const sessRaw = await sessionDetailRes.text();
		expect(sessRaw).not.toContain(secretTeacherNote);
		const sess = studentSessionDetailResponseSchema.parse(JSON.parse(sessRaw));
		expect(sess.session.totalTeachingSessions).toBe(4);
		expect(sess.session.sessionNumber).toBe(4);
		expect(sess.session.makeupFromDate).toBe(MONDAY_1);

		const schedRes = await app.request("/api/student/schedule", {
			headers: STUDENT,
		});
		expect(schedRes.status).toBe(200);
		const schedRaw = await schedRes.text();
		expect(schedRaw).not.toContain(secretTeacherNote);
		const sched = studentScheduleResponseSchema.parse(JSON.parse(schedRaw));
		const schedOrig = sched.lessons.find((l) => l.id === "l-1-1");
		expect(schedOrig?.absenceShiftedToDate).toBe("2026-11-09");
	});

	test("7. loadClassCurriculumSummary và /api/student/classes/:id bỏ qua buổi absent+excused_shift để buổi bù nhận đúng bài giáo trình", async () => {
		await seedScheduleClass({ students: 1 });
		const app = createApp();
		const syId = "sy-copy-1";
		const modId = "mod-1";
		await db.insert(schema.syllabus).values({
			id: syId,
			orgId: "org-1",
			classId: "cls-1",
			sourceTemplateId: null,
			name: "Giáo trình test",
			type: "ielts",
			level: "6.5",
			skills: JSON.stringify(["Writing"]),
			description: "",
			totalLessons: 4,
			createdAt: NOW_FIXED,
		});
		await db.insert(schema.syllabusModule).values({
			id: modId,
			syllabusId: syId,
			orgId: "org-1",
			title: "Module 1",
			description: "",
			position: 0,
			createdAt: NOW_FIXED,
		});
		await db.insert(schema.syllabusLesson).values([
			{
				id: "sl-1",
				moduleId: modId,
				orgId: "org-1",
				title: "Bài 1: Line Chart",
				objectives: "",
				materials: "",
				position: 0,
				kind: "lesson",
				status: "upcoming",
				createdAt: NOW_FIXED,
			},
			{
				id: "sl-2",
				moduleId: modId,
				orgId: "org-1",
				title: "Bài 2: Bar Chart",
				objectives: "",
				materials: "",
				position: 1,
				kind: "lesson",
				status: "upcoming",
				createdAt: NOW_FIXED,
			},
			{
				id: "sl-3",
				moduleId: modId,
				orgId: "org-1",
				title: "Bài 3: Pie Chart",
				objectives: "",
				materials: "",
				position: 2,
				kind: "lesson",
				status: "upcoming",
				createdAt: NOW_FIXED,
			},
			{
				id: "sl-4",
				moduleId: modId,
				orgId: "org-1",
				title: "Bài 4: Mixed Chart",
				objectives: "",
				materials: "",
				position: 3,
				kind: "lesson",
				status: "upcoming",
				createdAt: NOW_FIXED,
			},
		]);
		await db
			.update(schema.classTable)
			.set({ syllabusId: syId })
			.where(eq(schema.classTable.id, "cls-1"));

		const res = await app.request("/api/lessons/l-1-1/attendance", {
			method: "PUT",
			headers: TEACHER,
			body: JSON.stringify({ attendance: "excused_shift", note: "" }),
		});
		expect(res.status).toBe(200);

		const summary = await loadClassCurriculumSummary(db, "org-1", "cls-1");
		expect(summary.byDate.has(MONDAY_1)).toBe(false);
		expect(summary.byDate.get(MONDAY_2)?.title).toBe("Bài 1: Line Chart");
		expect(summary.byDate.get(MONDAY_3)?.title).toBe("Bài 2: Bar Chart");
		expect(summary.byDate.get(MONDAY_4)?.title).toBe("Bài 3: Pie Chart");
		expect(summary.byDate.get("2026-11-09")?.title).toBe("Bài 4: Mixed Chart");

		const detailRes = await app.request("/api/student/classes/cls-1", {
			headers: STUDENT,
		});
		expect(detailRes.status).toBe(200);
		const detail = studentClassDetailSchema.parse(await detailRes.json());
		expect(
			detail.lessons.find((l) => l.id === "l-1-1")?.syllabusTitle,
		).toBeUndefined();
		expect(
			detail.lessons.find((l) => l.date === "2026-11-09")?.syllabusTitle,
		).toBe("Bài 4: Mixed Chart");
	});
});
