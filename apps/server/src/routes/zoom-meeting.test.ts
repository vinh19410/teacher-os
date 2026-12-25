import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	RECORDING_ERROR_CODES,
	ZOOM_ERROR_CODES,
	zoomManualResetResponseSchema,
} from "@teacher-os/api/contracts";
import { addDaysISO, vietnamTodayISO } from "@teacher-os/api/vietnam-date";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { beforeEach, describe, expect, test } from "vitest";
import { buildApp, type Db, type RecordingStore, type ServerApp } from "../app";
import { INLINE_MEDIA_CSP } from "../lib/material-file-response";
import { encryptZoomSecret } from "../lib/zoom/credentials-crypto";
import { createFakeZoom } from "../lib/zoom/fake-zoom-client";
import {
	ensureSessionMeeting,
	forceResetSessionZoomMeeting,
	runRecordingExpiryCron,
	runRecordingSyncCron,
	syncRecordingForOccurrence,
	syncZoomOnSessionCancelOrDelete,
	syncZoomOnSessionEdit,
	updateSessionRecordingManual,
} from "../lib/zoom/session-zoom-service";
import { type ZoomClient, ZoomIntegrationError } from "../lib/zoom/zoom-client";
import { zoomMeetingRoutes } from "./zoom-meeting";

const CORS_ORIGIN = "http://localhost:8001";
const STUDENT_ORIGIN = "http://localhost:8003";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

const TEACHER_HEADERS = {
	"x-test-user": "teacher-1",
	origin: CORS_ORIGIN,
	"content-type": "application/json",
};

const STUDENT_HEADERS = {
	"x-test-user": "student-1",
	origin: STUDENT_ORIGIN,
	"content-type": "application/json",
};

const ZOOM_JOIN_PREFIX = "https://zoom.us/j/";

let db: Db;

beforeEach(async () => {
	const client = createClient({ url: "file::memory:" });
	const raw = drizzle(client, { schema });
	await migrateTestDb(raw, { migrationsFolder: MIGRATIONS_DIR });
	db = raw as unknown as Db;

	await db
		.insert(schema.organization)
		.values({ id: "org-1", name: "Academy 1" });
	await db.insert(schema.user).values([
		{
			id: "t-1",
			name: "Cô Lan",
			email: "teacher@workspace.edu.vn",
			emailVerified: true,
			role: "teacher",
		},
		{
			id: "u-s1",
			name: "Minh Anh",
			email: "minhanh@example.com",
			emailVerified: true,
			role: "student",
		},
	]);
	await db.insert(schema.membership).values({
		id: "mem-1",
		orgId: "org-1",
		userId: "t-1",
		role: "teacher",
	});
	await db.insert(schema.student).values({
		id: "s-1",
		orgId: "org-1",
		name: "Minh Anh",
		email: "minhanh@example.com",
	});
});

interface MemoryRecordingStore extends RecordingStore {
	objects: Map<string, { bytes: Uint8Array; contentType: string }>;
	deletedKeys: string[];
	setDeleteError(message: string | null): void;
}

function createMemoryRecordingStore(): MemoryRecordingStore {
	const objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
	const deletedKeys: string[] = [];
	let deleteError: string | null = null;

	return {
		objects,
		deletedKeys,
		setDeleteError(message) {
			deleteError = message;
		},
		async putStream(key, body, { contentType, signal }) {
			if (signal?.aborted) {
				await body.cancel().catch(() => {});
				throw signal.reason instanceof Error
					? signal.reason
					: new DOMException("Aborted", "AbortError");
			}
			const readPromise = new Response(body).arrayBuffer();
			readPromise.catch(() => {});
			let buf: Uint8Array;
			if (signal) {
				let onAbort: (() => void) | undefined;
				const abortPromise = new Promise<never>((_resolve, reject) => {
					onAbort = () =>
						reject(
							signal.reason instanceof Error
								? signal.reason
								: new DOMException("Aborted", "AbortError"),
						);
					signal.addEventListener("abort", onAbort, { once: true });
				});
				try {
					buf = new Uint8Array(await Promise.race([readPromise, abortPromise]));
				} catch (err) {
					await body.cancel().catch(() => {});
					throw err;
				} finally {
					if (onAbort) signal.removeEventListener("abort", onAbort);
				}
			} else {
				buf = new Uint8Array(await readPromise);
			}
			if (buf.byteLength === 0) {
				throw new Error("File recording rỗng (0 byte).");
			}
			objects.set(key, { bytes: buf, contentType });
			return { sizeBytes: buf.byteLength };
		},
		async head(key) {
			const item = objects.get(key);
			if (!item) return null;
			return {
				contentType: item.contentType,
				size: item.bytes.byteLength,
				etag: `"${item.bytes.byteLength}"`,
			};
		},
		async get(key, range) {
			const item = objects.get(key);
			if (!item) return null;
			const clamped =
				range && range.offset >= 0 && range.offset < item.bytes.byteLength
					? {
							offset: range.offset,
							length: Math.min(
								range.length,
								item.bytes.byteLength - range.offset,
							),
						}
					: undefined;
			const slice = clamped
				? item.bytes.subarray(clamped.offset, clamped.offset + clamped.length)
				: item.bytes;
			const body = new ReadableStream<Uint8Array>({
				start(controller) {
					controller.enqueue(new Uint8Array(slice));
					controller.close();
				},
			});
			return {
				body,
				contentType: item.contentType,
				size: item.bytes.byteLength,
				etag: `"${item.bytes.byteLength}"`,
				...(clamped ? { range: clamped } : {}),
			};
		},
		async delete(key) {
			if (deleteError) {
				throw new Error(deleteError);
			}
			deletedKeys.push(key);
			objects.delete(key);
		},
	};
}

function createApp(
	zoomClient?: ZoomClient,
	opts?: {
		recordingStore?: RecordingStore;
		now?: () => Date;
		zoom?: {
			accountId?: string;
			clientId?: string;
			clientSecret?: string;
			hostUser?: string;
		};
		zoomFetch?: typeof fetch;
	},
) {
	return buildApp({
		getDb: () => db,
		corsOrigin: [CORS_ORIGIN, STUDENT_ORIGIN],
		getSessionUser: async (headers) => {
			const k = headers.get("x-test-user");
			if (k === "teacher-1") {
				return {
					userId: "t-1",
					userName: "Cô Lan",
					email: "teacher@workspace.edu.vn",
					emailVerified: true,
					role: "teacher",
				};
			}
			if (k === "teacher-2") {
				return {
					userId: "t-2",
					userName: "Thầy Nam",
					email: "teacher2@workspace.edu.vn",
					emailVerified: true,
					role: "teacher",
				};
			}
			if (k === "student-1") {
				return {
					userId: "u-s1",
					userName: "Minh Anh",
					email: "minhanh@example.com",
					emailVerified: true,
					role: "student",
				};
			}
			if (k === "student-2") {
				return {
					userId: "u-s2",
					userName: "Bảo Châu",
					email: "baochau@example.com",
					emailVerified: true,
					role: "student",
				};
			}
			return null;
		},
		authHandler: async () => new Response(null, { status: 404 }),
		...(zoomClient ? { getZoomClient: () => zoomClient } : {}),
		...(opts?.zoom ? { zoom: opts.zoom } : {}),
		...(opts?.zoomFetch ? { zoomFetch: opts.zoomFetch } : {}),
		...(opts?.recordingStore
			? { getRecordingStore: () => opts.recordingStore }
			: {}),
		...(opts?.now ? { now: opts.now } : {}),
	});
}

function futureDate(days: number): string {
	return addDaysISO(vietnamTodayISO(), days);
}

function nextWeekdayISO(fromISO: string, utcDay: number): string {
	let d = addDaysISO(fromISO, 1);
	while (new Date(`${d}T00:00:00Z`).getUTCDay() !== utcDay) {
		d = addDaysISO(d, 1);
	}
	return d;
}

async function createManualOnlineClass(app: ServerApp, name: string) {
	const res = await app.request("/api/classes", {
		method: "POST",
		headers: TEACHER_HEADERS,
		body: JSON.stringify({
			name,
			skills: ["Speaking"],
			mode: "Online",
			schedulingMode: "manual",
			schedule: { days: [0], start: "19:00", end: "20:30" },
			startDate: futureDate(1),
		}),
	});
	expect(res.status).toBe(201);
	return ((await res.json()) as { id: string }).id;
}

async function addManualSession(
	app: ServerApp,
	classId: string,
	date: string,
	zoom: string,
	time = "19:00",
	dur = 90,
) {
	const res = await app.request(`/api/classes/${classId}/sessions`, {
		method: "POST",
		headers: TEACHER_HEADERS,
		body: JSON.stringify({
			date,
			time,
			dur,
			topic: "Part 2 Cue Cards",
			zoom,
		}),
	});
	expect(res.status).toBe(201);
}

async function meetingRow(classId: string, date: string) {
	const [row] = await db
		.select()
		.from(schema.classSessionMeeting)
		.where(
			and(
				eq(schema.classSessionMeeting.classId, classId),
				eq(schema.classSessionMeeting.date, date),
			),
		);
	return row;
}

describe("Zoom chưa cấu hình", () => {
	test("route tạo trả 503 ZOOM_NOT_CONFIGURED và cron bỏ qua êm", async () => {
		const app = createApp();
		const classId = await createManualOnlineClass(app, "No Zoom");
		const date = futureDate(5);
		await addManualSession(app, classId, date, "");

		const res = await app.request(
			`/api/classes/${classId}/sessions/${date}/zoom`,
			{ method: "POST", headers: TEACHER_HEADERS, body: "{}" },
		);
		expect(res.status).toBe(503);
		expect(await res.json()).toMatchObject({ code: "ZOOM_NOT_CONFIGURED" });
		expect(await meetingRow(classId, date)).toBeUndefined();

		await expect(runRecordingSyncCron({ db })).resolves.toEqual({
			checked: 0,
			updated: 0,
			failed: 0,
			expired: 0,
			trashed: 0,
		});
	});
});

describe("Tạo Zoom meeting", () => {
	test("lớp manual: tạo đơn lẻ trả joinUrl, mirror vào class_session.zoom và không tạo lại lần hai", async () => {
		const fake = createFakeZoom();
		const app = createApp(fake.client);
		const classId = await createManualOnlineClass(app, "Manual Zoom");
		const date = futureDate(5);
		await addManualSession(app, classId, date, "https://example.com/manual");

		const path = `/api/classes/${classId}/sessions/${date}/zoom`;
		const first = await app.request(path, {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: "{}",
		});
		expect(first.status).toBe(200);
		const firstBody = (await first.json()) as {
			joinUrl: string;
			zoomMeetingId: string;
		};
		expect(firstBody.joinUrl.startsWith(ZOOM_JOIN_PREFIX)).toBe(true);

		const [cs] = await db
			.select({ zoom: schema.classSession.zoom })
			.from(schema.classSession)
			.where(eq(schema.classSession.classId, classId));
		expect(cs?.zoom).toBe(firstBody.joinUrl);

		const second = await app.request(path, {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: "{}",
		});
		expect(second.status).toBe(200);
		expect(await second.json()).toMatchObject({ joinUrl: firstBody.joinUrl });
		expect(fake.calls.filter((c) => c.method === "create")).toHaveLength(1);
	});

	test("lớp auto: tự tạo khi tạo lớp và mirror vào lesson.zoom sau khi ghi danh", async () => {
		const fake = createFakeZoom();
		const app = createApp(fake.client);
		const res = await app.request("/api/classes", {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: JSON.stringify({
				name: "Auto Online Zoom",
				skills: ["Speaking"],
				mode: "Online",
				schedulingMode: "auto",
				schedule: { days: [0, 2], start: "10:00", end: "11:30" },
				startDate: futureDate(1),
				sessionsTotal: 3,
			}),
		});
		expect(res.status).toBe(201);
		const { id: classId } = (await res.json()) as { id: string };
		expect(fake.calls.filter((c) => c.method === "create")).toHaveLength(3);

		const enr = await app.request(`/api/classes/${classId}/enroll`, {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: JSON.stringify({ studentId: "s-1", activateNow: true }),
		});
		expect(enr.status).toBe(201);

		const lessons = await db
			.select()
			.from(schema.lesson)
			.where(eq(schema.lesson.classId, classId));
		expect(lessons).toHaveLength(3);
		expect(lessons.every((l) => l.zoom.startsWith(ZOOM_JOIN_PREFIX))).toBe(
			true,
		);
	});

	test("bulk tạo tối đa 12 buổi mỗi lần và bỏ qua buổi đã có", async () => {
		const fake = createFakeZoom();
		const app = createApp(fake.client);
		const res = await app.request("/api/classes", {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: JSON.stringify({
				name: "Bulk Zoom",
				skills: ["Speaking"],
				mode: "Online",
				schedulingMode: "auto",
				schedule: { days: [0, 2], start: "10:00", end: "11:30" },
				startDate: futureDate(1),
				sessionsTotal: 20,
			}),
		});
		expect(res.status).toBe(201);
		const { id: classId } = (await res.json()) as { id: string };
		// Tự cấp tối đa 5 buổi đầu khi tạo lớp.
		expect(fake.calls.filter((c) => c.method === "create")).toHaveLength(5);

		const bulk = await app.request(`/api/classes/${classId}/zoom/bulk`, {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: "{}",
		});
		expect(bulk.status).toBe(200);
		expect(await bulk.json()).toMatchObject({
			created: 12,
			skipped: 8,
			failed: 0,
		});
		expect(fake.calls.filter((c) => c.method === "create")).toHaveLength(17);
	});

	test("auto-provision và bulk dừng ngay khi Zoom báo hết quota ngày", async () => {
		const fake = createFakeZoom();
		let attempts = 0;
		const quotaClient: ZoomClient = {
			...fake.client,
			async createMeeting() {
				attempts += 1;
				throw new ZoomIntegrationError(
					ZOOM_ERROR_CODES.RATE_LIMITED,
					"Zoom đã chạm giới hạn trong ngày",
					429,
				);
			},
		};
		const app = createApp(quotaClient);
		const res = await app.request("/api/classes", {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: JSON.stringify({
				name: "Quota Zoom",
				skills: ["Speaking"],
				mode: "Online",
				schedulingMode: "auto",
				schedule: { days: [0, 2], start: "10:00", end: "11:30" },
				startDate: futureDate(1),
				sessionsTotal: 20,
			}),
		});
		expect(res.status).toBe(201);
		const { id: classId } = (await res.json()) as { id: string };
		expect(attempts).toBe(1);

		const bulk = await app.request(`/api/classes/${classId}/zoom/bulk`, {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: "{}",
		});
		expect(bulk.status).toBe(200);
		expect(await bulk.json()).toMatchObject({
			created: 0,
			skipped: 19,
			failed: 1,
		});
		expect(attempts).toBe(2);
	});

	test("bulk bỏ qua ngày có tất cả học viên vắng dời buổi (absent + excused_shift)", async () => {
		const fake = createFakeZoom();
		const app = createApp(fake.client);
		await db.insert(schema.classTable).values({
			id: "cl-zm-shift",
			orgId: "org-1",
			name: "Zoom Shift Skip",
			type: "ielts",
			level: "6.5",
			skills: JSON.stringify(["Speaking"]),
			mode: "Online",
			schedulingMode: "auto",
			schedule: '{"days":[0],"start":"10:00","end":"11:30"}',
			startDate: "2026-12-07",
			sessionsTotal: 2,
			sessionsDone: 0,
			status: "active",
			tuitionFee: null,
			notes: "",
			syllabusId: null,
			createdAt: new Date("2026-11-01T00:00:00Z"),
		});
		await db.insert(schema.student).values({
			id: "st-zm-1",
			orgId: "org-1",
			name: "HV Zoom Shift",
			phone: "",
			email: "",
			parentName: "",
			parentPhone: "",
			createdAt: new Date("2026-11-01T00:00:00Z"),
		});
		await db.insert(schema.enrollment).values({
			id: "en-zm-1",
			orgId: "org-1",
			classId: "cl-zm-shift",
			studentId: "st-zm-1",
			status: "active",
			createdAt: new Date("2026-11-01T00:00:00Z"),
		});
		await db.insert(schema.lesson).values([
			{
				id: "l-zm-shift",
				orgId: "org-1",
				enrollmentId: "en-zm-1",
				classId: "cl-zm-shift",
				day: 1,
				time: "10:00",
				dur: 90,
				date: "2026-12-07",
				type: "1:1",
				status: "absent",
				attendance: "excused_shift",
				attendanceNote: "",
				topic: "",
				zoom: "",
				createdAt: new Date("2026-11-01T00:00:00Z"),
			},
			{
				id: "l-zm-up",
				orgId: "org-1",
				enrollmentId: "en-zm-1",
				classId: "cl-zm-shift",
				day: 1,
				time: "10:00",
				dur: 90,
				date: "2026-12-14",
				type: "1:1",
				status: "upcoming",
				attendance: null,
				attendanceNote: "",
				topic: "",
				zoom: "",
				createdAt: new Date("2026-11-01T00:00:00Z"),
			},
		]);

		const bulk = await app.request("/api/classes/cl-zm-shift/zoom/bulk", {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: "{}",
		});
		expect(bulk.status).toBe(200);
		expect(await bulk.json()).toMatchObject({
			created: 1,
			skipped: 1,
			failed: 0,
		});
		expect(fake.calls.filter((c) => c.method === "create")).toHaveLength(1);
	});

	test("lỗi cấu hình ZOOM_HOST_USER trả 503 ZOOM_INVALID_CONFIG với 0 request mạng và auto-provision/bulk dừng ngay sau 1 lần lỗi", async () => {
		let fetchCalls = 0;
		const appInvalidHost = createApp(undefined, {
			zoom: {
				accountId: "acc",
				clientId: "cid",
				clientSecret: "sec",
				hostUser: "Ms My",
			},
			zoomFetch: async () => {
				fetchCalls += 1;
				return new Response(null, { status: 500 });
			},
		});
		const manualClassId = await createManualOnlineClass(
			appInvalidHost,
			"Invalid Host Manual",
		);
		const date = futureDate(5);
		await addManualSession(appInvalidHost, manualClassId, date, "");
		const createRes = await appInvalidHost.request(
			`/api/classes/${manualClassId}/sessions/${date}/zoom`,
			{ method: "POST", headers: TEACHER_HEADERS, body: "{}" },
		);
		expect(createRes.status).toBe(503);
		expect(await createRes.json()).toMatchObject({
			code: "ZOOM_INVALID_CONFIG",
			error: expect.stringContaining("ZOOM_HOST_USER"),
		});
		expect(fetchCalls).toBe(0);

		const fake = createFakeZoom();
		let attempts = 0;
		const invalidConfigClient: ZoomClient = {
			...fake.client,
			async createMeeting() {
				attempts += 1;
				throw new ZoomIntegrationError(
					ZOOM_ERROR_CODES.INVALID_CONFIG,
					"Cấu hình ZOOM_HOST_USER không hợp lệ.",
					503,
				);
			},
		};
		const app = createApp(invalidConfigClient);
		const res = await app.request("/api/classes", {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: JSON.stringify({
				name: "Invalid Host Auto",
				skills: ["Speaking"],
				mode: "Online",
				schedulingMode: "auto",
				schedule: { days: [0, 2], start: "10:00", end: "11:30" },
				startDate: futureDate(1),
				sessionsTotal: 20,
			}),
		});
		expect(res.status).toBe(201);
		const { id: classId } = (await res.json()) as { id: string };
		// autoProvisionMeetingsForNewClass dừng ngay sau 1 lần gặp ZOOM_INVALID_CONFIG.
		expect(attempts).toBe(1);

		const bulk = await app.request(`/api/classes/${classId}/zoom/bulk`, {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: "{}",
		});
		expect(bulk.status).toBe(200);
		expect(await bulk.json()).toMatchObject({
			created: 0,
			skipped: 19,
			failed: 1,
			errors: [
				{
					message: "Cấu hình ZOOM_HOST_USER không hợp lệ.",
				},
			],
		});
		// bulkCreateMeetingsForClass cũng dừng ngay sau 1 lần gặp ZOOM_INVALID_CONFIG.
		expect(attempts).toBe(2);
	});

	test("hai lệnh tạo đồng thời chỉ giữ một meeting và xoá meeting thừa", async () => {
		const fake = createFakeZoom();
		const app = createApp(fake.client);
		const classId = await createManualOnlineClass(app, "Race Class");
		const date = futureDate(5);
		await addManualSession(app, classId, date, "https://example.com/manual");

		let releaseBarrier: (() => void) | null = null;
		let arrived = 0;
		const barrier = new Promise<void>((resolve) => {
			releaseBarrier = resolve;
		});
		const raceClient: ZoomClient = {
			...fake.client,
			async createMeeting(input) {
				arrived += 1;
				if (arrived === 2) {
					releaseBarrier?.();
				} else {
					await barrier;
				}
				return fake.client.createMeeting(input);
			},
		};

		const input = { orgId: "org-1", classId, dateISO: date };
		const [r1, r2] = await Promise.all([
			ensureSessionMeeting({ db, getZoomClient: () => raceClient }, input),
			ensureSessionMeeting({ db, getZoomClient: () => raceClient }, input),
		]);

		expect(r1.joinUrl).toBe(r2.joinUrl);
		expect(fake.calls.filter((c) => c.method === "create")).toHaveLength(2);
		expect(fake.calls.filter((c) => c.method === "delete")).toHaveLength(1);
	});
});

describe("Đồng bộ Zoom khi sửa, dời và huỷ buổi", () => {
	test("dời buổi (đổi ngày) cập nhật Zoom meeting và chuyển dòng meeting sang ngày mới", async () => {
		const fake = createFakeZoom();
		const app = createApp(fake.client);
		const classId = await createManualOnlineClass(app, "Edit Zoom");
		const oldDate = futureDate(5);
		const newDate = futureDate(6);
		await addManualSession(app, classId, oldDate, "");
		const before = await meetingRow(classId, oldDate);
		expect(before?.zoomMeetingId).toBeTruthy();

		const edit = await app.request(
			`/api/classes/${classId}/sessions/${oldDate}/edit`,
			{
				method: "POST",
				headers: TEACHER_HEADERS,
				body: JSON.stringify({
					moveDate: newDate,
					time: "20:00",
					dur: 90,
					topic: "Part 2 Updated",
				}),
			},
		);
		expect(edit.status).toBe(200);
		expect(fake.calls).toContainEqual({
			method: "update",
			meetingId: before?.zoomMeetingId,
		});
		expect(await meetingRow(classId, oldDate)).toBeUndefined();
		expect((await meetingRow(classId, newDate))?.zoomMeetingId).toBe(
			before?.zoomMeetingId,
		);
	});

	test("dời buổi do nghỉ lễ cập nhật Zoom meeting sang ngày bù", async () => {
		const fake = createFakeZoom();
		const app = createApp(fake.client);
		const first = nextWeekdayISO(vietnamTodayISO(), 5);
		const holidayDate = addDaysISO(first, 14);
		const makeupDate = addDaysISO(first, 21);

		const res = await app.request("/api/classes", {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: JSON.stringify({
				name: "Holiday Zoom",
				skills: ["Speaking"],
				mode: "Online",
				schedulingMode: "auto",
				schedule: { days: [4], start: "19:00", end: "20:30" },
				startDate: first,
				sessionsTotal: 3,
			}),
		});
		expect(res.status).toBe(201);
		const { id: classId } = (await res.json()) as { id: string };
		const enr = await app.request(`/api/classes/${classId}/enroll`, {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: JSON.stringify({ studentId: "s-1", activateNow: true }),
		});
		expect(enr.status).toBe(201);
		const before = await meetingRow(classId, holidayDate);
		expect(before?.zoomMeetingId).toBeTruthy();

		const draft = {
			name: "Nghỉ lễ giữa khóa",
			fromDate: holidayDate,
			toDate: holidayDate,
			scope: "org",
			mode: "shift",
			notify: false,
		};
		const preview = await app.request("/api/holidays/preview", {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: JSON.stringify(draft),
		});
		expect(preview.status).toBe(200);
		const { planHash } = (await preview.json()) as { planHash: string };
		const apply = await app.request("/api/holidays", {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: JSON.stringify({ ...draft, planHash }),
		});
		expect(apply.status).toBe(200);

		expect(fake.calls).toContainEqual({
			method: "update",
			meetingId: before?.zoomMeetingId,
		});
		expect(await meetingRow(classId, holidayDate)).toBeUndefined();
		expect((await meetingRow(classId, makeupDate))?.zoomMeetingId).toBe(
			before?.zoomMeetingId,
		);
	});

	test("giáo viên dán link khác xoá meeting hệ thống, bỏ zoomMeetingId và không gọi update", async () => {
		const fake = createFakeZoom();
		const app = createApp(fake.client);
		const classId = await createManualOnlineClass(app, "Manual Link");
		const date = futureDate(5);
		await addManualSession(app, classId, date, "");
		const before = await meetingRow(classId, date);
		expect(before?.zoomMeetingId).toBeTruthy();

		const edit = await app.request(
			`/api/classes/${classId}/sessions/${date}/edit`,
			{
				method: "POST",
				headers: TEACHER_HEADERS,
				body: JSON.stringify({ zoom: "https://example.com/personal-room" }),
			},
		);
		expect(edit.status).toBe(200);
		expect(fake.calls).toContainEqual({
			method: "delete",
			meetingId: before?.zoomMeetingId,
		});
		expect(fake.calls.filter((c) => c.method === "update")).toHaveLength(0);
		const after = await meetingRow(classId, date);
		expect(after?.zoomMeetingId).toBeNull();
		expect(after?.joinUrl).toBe("https://example.com/personal-room");
		expect(after?.recordingStatus).toBe("none");
	});

	test("xoá trống link xoá meeting hệ thống và cho phép tạo lại meeting mới", async () => {
		const fake = createFakeZoom();
		const app = createApp(fake.client);
		const classId = await createManualOnlineClass(app, "Clear Link");
		const date = futureDate(5);
		await addManualSession(app, classId, date, "");
		const before = await meetingRow(classId, date);

		const edit = await app.request(
			`/api/classes/${classId}/sessions/${date}/edit`,
			{
				method: "POST",
				headers: TEACHER_HEADERS,
				body: JSON.stringify({ zoom: "" }),
			},
		);
		expect(edit.status).toBe(200);
		expect(fake.calls).toContainEqual({
			method: "delete",
			meetingId: before?.zoomMeetingId,
		});
		const cleared = await meetingRow(classId, date);
		expect(cleared?.joinUrl).toBe("");
		expect(cleared?.zoomMeetingId).toBeNull();
	});

	test("lỗi Zoom khi xoá meeting không làm hỏng yêu cầu sửa link", async () => {
		const fake = createFakeZoom();
		const failingDelete: ZoomClient = {
			...fake.client,
			async deleteMeeting() {
				throw new ZoomIntegrationError(
					ZOOM_ERROR_CODES.API_ERROR,
					"Zoom down",
					502,
				);
			},
		};
		const app = createApp(failingDelete);
		const classId = await createManualOnlineClass(app, "Delete Fails");
		const date = futureDate(5);
		await addManualSession(app, classId, date, "");

		const edit = await app.request(
			`/api/classes/${classId}/sessions/${date}/edit`,
			{
				method: "POST",
				headers: TEACHER_HEADERS,
				body: JSON.stringify({ zoom: "https://example.com/room" }),
			},
		);
		expect(edit.status).toBe(200);
		const after = await meetingRow(classId, date);
		expect(after?.zoomMeetingId).toBeNull();
		expect(after?.joinUrl).toBe("https://example.com/room");
	});

	test("dời buổi sang ngày đã có meeting xoá meeting đích trên Zoom", async () => {
		const fake = createFakeZoom();
		const app = createApp(fake.client);
		const classId = await createManualOnlineClass(app, "Move Onto Meeting");
		const oldDate = futureDate(5);
		const newDate = futureDate(6);
		await addManualSession(app, classId, oldDate, "");
		// Dòng meeting còn sót ở ngày đích (không còn class_session tương ứng).
		await db.insert(schema.classSessionMeeting).values({
			id: "m-leftover",
			orgId: "org-1",
			classId,
			date: newDate,
			joinUrl: `${ZOOM_JOIN_PREFIX}777`,
			zoomMeetingId: "777",
			recordingUrl: "",
			recordingStatus: "pending",
		});
		const source = await meetingRow(classId, oldDate);
		const target = await meetingRow(classId, newDate);

		const edit = await app.request(
			`/api/classes/${classId}/sessions/${oldDate}/edit`,
			{
				method: "POST",
				headers: TEACHER_HEADERS,
				body: JSON.stringify({ moveDate: newDate }),
			},
		);
		expect(edit.status).toBe(200);
		expect(fake.calls).toContainEqual({
			method: "delete",
			meetingId: target?.zoomMeetingId,
		});
		expect((await meetingRow(classId, newDate))?.zoomMeetingId).toBe(
			source?.zoomMeetingId,
		);
	});

	test("huỷ buổi xoá Zoom meeting và xoá link khỏi dòng meeting và class_session", async () => {
		const fake = createFakeZoom();
		const app = createApp(fake.client);
		const classId = await createManualOnlineClass(app, "Cancel Zoom");
		const date = futureDate(5);
		await addManualSession(app, classId, date, "");
		const enr = await app.request(`/api/classes/${classId}/enroll`, {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: JSON.stringify({ studentId: "s-1", activateNow: true }),
		});
		expect(enr.status).toBe(201);
		const before = await meetingRow(classId, date);
		expect(before?.joinUrl.startsWith(ZOOM_JOIN_PREFIX)).toBe(true);

		const cancel = await app.request(
			`/api/classes/${classId}/sessions/${date}/cancel`,
			{ method: "POST", headers: TEACHER_HEADERS, body: "{}" },
		);
		expect(cancel.status).toBe(200);
		expect(fake.calls).toContainEqual({
			method: "delete",
			meetingId: before?.zoomMeetingId,
		});

		const after = await meetingRow(classId, date);
		expect(after?.joinUrl).toBe("");
		expect(after?.zoomMeetingId).toBeNull();
		const sessions = await db
			.select({ zoom: schema.classSession.zoom })
			.from(schema.classSession)
			.where(eq(schema.classSession.classId, classId));
		expect(sessions.length).toBeGreaterThan(0);
		expect(sessions.every((s) => s.zoom === "")).toBe(true);
	});
});

describe("Recording và cron", () => {
	test("đồng bộ tay với R2: pending khi chưa sẵn sàng, reup lên R2 và đưa bản gốc Zoom vào Trash khi sẵn sàng", async () => {
		const fake = createFakeZoom();
		const store = createMemoryRecordingStore();
		const app = createApp(fake.client, { recordingStore: store });
		const classId = await createManualOnlineClass(app, "Recording Zoom");
		const date = futureDate(5);
		await addManualSession(app, classId, date, "");
		const meeting = await meetingRow(classId, date);

		const syncPath = `/api/classes/${classId}/sessions/${date}/recording/sync`;
		fake.setRecordingReady(false);
		const pending = await app.request(syncPath, {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: "{}",
		});
		expect(pending.status).toBe(200);
		expect(await pending.json()).toMatchObject({
			status: "pending",
			hasRecordingVideo: false,
		});

		fake.setRecordingReady(true);
		const ready = await app.request(syncPath, {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: "{}",
		});
		expect(ready.status).toBe(200);
		expect(await ready.json()).toMatchObject({
			status: "ready",
			recordingUrl: "",
			recordingPassword: null,
			recordingSource: "r2",
			hasRecordingVideo: true,
			recordingZoomTrashStatus: "trashed",
		});

		const row = await meetingRow(classId, date);
		expect(row?.recordingStatus).toBe("ready");
		expect(row?.recordingUrl).toBe("");
		expect(row?.recordingPassword).toBeNull();
		expect(row?.recordingStorageKey).toMatch(
			new RegExp(`^org-1/${classId}/${date}/.+\\.mp4$`),
		);
		expect(row?.recordingSizeBytes).toBeGreaterThan(0);
		expect(row?.recordingExpiresAt).toBeInstanceOf(Date);
		expect(row?.recordingZoomTrashStatus).toBe("trashed");
		expect(store.objects.size).toBe(1);
		expect(fake.calls).toContainEqual({
			method: "trash",
			meetingId: meeting?.zoomMeetingId,
		});
	});

	test("buổi ghi nhiều đoạn: lưu đoạn chính lên R2 nhưng không Trash bản gốc, kể cả ở lượt sync và cron sau", async () => {
		const fake = createFakeZoom();
		fake.setRecordingReady(true);
		const getRecording = fake.client.getRecording.bind(fake.client);
		fake.client.getRecording = async (meetingId) => {
			const rec = await getRecording(meetingId);
			return rec.status === "ready"
				? { ...rec, hasMultipleSegments: true }
				: rec;
		};
		const store = createMemoryRecordingStore();
		const app = createApp(fake.client, { recordingStore: store });
		const classId = await createManualOnlineClass(app, "Nhiều đoạn");
		const date = futureDate(5);
		await addManualSession(app, classId, date, "");

		const syncPath = `/api/classes/${classId}/sessions/${date}/recording/sync`;
		for (let attempt = 0; attempt < 2; attempt += 1) {
			const res = await app.request(syncPath, {
				method: "POST",
				headers: TEACHER_HEADERS,
				body: "{}",
			});
			expect(res.status).toBe(200);
			expect(await res.json()).toMatchObject({
				hasRecordingVideo: true,
				recordingZoomTrashStatus: "none",
			});
		}
		const cronRes = await runRecordingSyncCron({
			db,
			zoom: undefined,
			getZoomClient: () => fake.client,
			recordingStore: store,
		});

		expect(cronRes.trashed).toBe(0);
		expect(fake.calls.some((c) => c.method === "trash")).toBe(false);
		expect((await meetingRow(classId, date))?.recordingZoomTrashStatus).toBe(
			"none",
		);
		expect(store.objects.size).toBe(1);
	});

	test("thiếu recordingStore hoặc lỗi tải từ Zoom: giữ fallback link Zoom và tuyệt đối không gọi Trash", async () => {
		const fakeNoStore = createFakeZoom();
		fakeNoStore.setRecordingReady(true);
		const appNoStore = createApp(fakeNoStore.client);
		const classId = await createManualOnlineClass(appNoStore, "Fallback Zoom");
		const date1 = futureDate(5);
		await addManualSession(appNoStore, classId, date1, "");
		const m1 = await meetingRow(classId, date1);

		const res1 = await appNoStore.request(
			`/api/classes/${classId}/sessions/${date1}/recording/sync`,
			{ method: "POST", headers: TEACHER_HEADERS, body: "{}" },
		);
		expect(res1.status).toBe(200);
		expect(await res1.json()).toMatchObject({
			status: "failed",
			recordingUrl: `https://zoom.us/rec/share/fake-${m1?.zoomMeetingId}`,
			recordingPassword: "rec123",
			recordingSource: "external",
			hasRecordingVideo: false,
			recordingZoomTrashStatus: "none",
		});
		expect(fakeNoStore.calls.filter((c) => c.method === "trash")).toHaveLength(
			0,
		);

		const fakeErr = createFakeZoom();
		fakeErr.setRecordingReady(true);
		fakeErr.setDownloadError("Zoom download 502");
		const store = createMemoryRecordingStore();
		const appErr = createApp(fakeErr.client, { recordingStore: store });
		const date2 = futureDate(6);
		await addManualSession(appErr, classId, date2, "");
		const m2 = await meetingRow(classId, date2);

		const res2 = await appErr.request(
			`/api/classes/${classId}/sessions/${date2}/recording/sync`,
			{ method: "POST", headers: TEACHER_HEADERS, body: "{}" },
		);
		expect(res2.status).toBe(200);
		expect(await res2.json()).toMatchObject({
			status: "failed",
			recordingUrl: `https://zoom.us/rec/share/fake-${m2?.zoomMeetingId}`,
			recordingPassword: "rec123",
			recordingSource: "external",
			hasRecordingVideo: false,
			recordingZoomTrashStatus: "none",
			message: "Zoom download 502",
		});
		expect(store.objects.size).toBe(0);
		expect(fakeErr.calls.filter((c) => c.method === "trash")).toHaveLength(0);
	});

	test("lỗi Zoom Trash không làm hỏng recording R2 và cron/sync sau thử lại thành công", async () => {
		const fake = createFakeZoom();
		fake.setRecordingReady(true);
		fake.setTrashError("Missing recording:write:admin scope");
		const store = createMemoryRecordingStore();
		const t0 = new Date("2026-11-18T05:00:00Z");
		const app = createApp(fake.client, {
			recordingStore: store,
			now: () => t0,
		});
		const classId = await createManualOnlineClass(app, "Trash Retry");
		const date = "2026-11-18";
		await addManualSession(app, classId, date, "", "10:00", 60);

		const first = await app.request(
			`/api/classes/${classId}/sessions/${date}/recording/sync`,
			{ method: "POST", headers: TEACHER_HEADERS, body: "{}" },
		);
		expect(first.status).toBe(200);
		expect(await first.json()).toMatchObject({
			status: "ready",
			recordingSource: "r2",
			hasRecordingVideo: true,
			recordingZoomTrashStatus: "failed",
		});
		const afterFail = await meetingRow(classId, date);
		expect(afterFail?.recordingStatus).toBe("ready");
		expect(afterFail?.recordingError).toBeNull();
		expect(afterFail?.recordingZoomTrashStatus).toBe("failed");

		// Sau 30 phút (chưa hết cooldown 1 giờ) cron không retry trash.
		fake.setTrashError(null);
		const tooSoon = await runRecordingSyncCron({
			db,
			getZoomClient: () => fake.client,
			recordingStore: store,
			now: () => new Date("2026-11-18T05:30:00Z"),
		});
		expect(tooSoon.trashed).toBe(0);

		// Sau 2 giờ cron retry trash thành công.
		const retried = await runRecordingSyncCron({
			db,
			getZoomClient: () => fake.client,
			recordingStore: store,
			now: () => new Date("2026-11-18T07:00:00Z"),
		});
		expect(retried.trashed).toBe(1);
		expect((await meetingRow(classId, date))?.recordingZoomTrashStatus).toBe(
			"trashed",
		);
	});

	test("hai lệnh đồng bộ recording đồng thời: trong thời hạn lease chỉ tải 1 lần; quá lease stale thì lượt thua race xoá R2 dư", async () => {
		const fake = createFakeZoom();
		fake.setRecordingReady(true);
		const store = createMemoryRecordingStore();
		let nowMs = Date.parse("2026-11-26T10:00:00Z");
		const app = createApp(fake.client, {
			recordingStore: store,
			now: () => new Date(nowMs),
		});
		const classId = await createManualOnlineClass(app, "Race Sync");
		const date = futureDate(5);
		await addManualSession(app, classId, date, "");

		let arrived = 0;
		let releaseFirst!: () => void;
		const firstGate = new Promise<void>((resolve) => {
			releaseFirst = resolve;
		});
		let notifyFirstInDownload!: () => void;
		const firstInDownload = new Promise<void>((resolve) => {
			notifyFirstInDownload = resolve;
		});
		const raceClient: ZoomClient = {
			...fake.client,
			async downloadRecordingFile(url, opts) {
				arrived += 1;
				if (arrived === 1) {
					notifyFirstInDownload();
					await firstGate;
				}
				return fake.client.downloadRecordingFile(url, opts);
			},
		};

		// Trong lúc lượt 1 đang giữ lease (< 3 phút), lượt 2 phải bị chặn trước khi tải MP4.
		const p1 = syncRecordingForOccurrence(
			{
				db,
				getZoomClient: () => raceClient,
				recordingStore: store,
				now: () => new Date(nowMs),
			},
			{ orgId: "org-1", classId, dateISO: date },
		);
		await firstInDownload;
		const deduped = await syncRecordingForOccurrence(
			{
				db,
				getZoomClient: () => raceClient,
				recordingStore: store,
				now: () => new Date(nowMs + 30_000),
			},
			{ orgId: "org-1", classId, dateISO: date },
		);
		expect(deduped.hasRecordingVideo).toBe(false);
		expect(deduped.message).toContain("đang tải");
		expect(arrived).toBe(1);

		// Tiến đồng hồ +4 phút (vượt lease 3 phút): mô phỏng split-brain takeover.
		nowMs += 4 * 60_000;
		const p2 = syncRecordingForOccurrence(
			{
				db,
				getZoomClient: () => raceClient,
				recordingStore: store,
				now: () => new Date(nowMs),
			},
			{ orgId: "org-1", classId, dateISO: date },
		);
		// p2 thắng và commit trước, rồi giải phóng p1 (stale) -> p1 thua CAS, xoá object R2 dư.
		const r2 = await p2;
		releaseFirst();
		const r1 = await p1;

		expect(r1.status).toBe("ready");
		expect(r2.status).toBe("ready");
		expect(r1.hasRecordingVideo).toBe(true);
		expect(r2.hasRecordingVideo).toBe(true);
		expect(store.objects.size).toBe(1);
		expect(store.deletedKeys).toHaveLength(1);
		expect(fake.calls.filter((c) => c.method === "trash")).toHaveLength(1);
	});

	test("cron chỉ quét buổi trong cửa sổ ngày, giới hạn tối đa 2 reup/tick và không tự backfill dòng legacy ready", async () => {
		const fake = createFakeZoom();
		fake.setRecordingReady(true);
		const store = createMemoryRecordingStore();
		const app = createApp(fake.client, { recordingStore: store });
		const classId = await createManualOnlineClass(app, "Window Class");

		for (const date of [
			"2026-11-08",
			"2026-11-16",
			"2026-11-17",
			"2026-11-18",
			"2026-11-28",
		]) {
			await addManualSession(
				app,
				classId,
				date,
				`https://example.com/${date}`,
				"10:00",
				60,
			);
			await db.insert(schema.classSessionMeeting).values({
				id: `m-${date}`,
				orgId: "org-1",
				classId,
				date,
				joinUrl: `${ZOOM_JOIN_PREFIX}${date.replaceAll("-", "")}`,
				zoomMeetingId: date.replaceAll("-", ""),
				recordingUrl: "",
				recordingStatus: "pending",
			});
		}
		// Dòng legacy đã có link Zoom cũ (`ready`, không có `recordingStorageKey`) — cron KHÔNG được tự backfill.
		await addManualSession(
			app,
			classId,
			"2026-11-15",
			"https://example.com/2026-11-15",
			"10:00",
			60,
		);
		await db.insert(schema.classSessionMeeting).values({
			id: "m-legacy",
			orgId: "org-1",
			classId,
			date: "2026-11-15",
			joinUrl: `${ZOOM_JOIN_PREFIX}20261115`,
			zoomMeetingId: "20261115",
			recordingUrl: "https://zoom.us/rec/share/legacy",
			recordingStatus: "ready",
		});

		// Tick 1: có 3 buổi đến hạn (16, 17, 18) nhưng giới hạn tối đa 2 reup/tick, ưu tiên mới nhất (18, 17).
		const tick1 = await runRecordingSyncCron({
			db,
			getZoomClient: () => fake.client,
			recordingStore: store,
			now: () => new Date("2026-11-18T05:00:00Z"),
		});
		expect(tick1).toEqual({
			checked: 2,
			updated: 2,
			failed: 0,
			expired: 0,
			trashed: 2,
		});
		expect(
			(await meetingRow(classId, "2026-11-18"))?.recordingStorageKey,
		).toBeTruthy();
		expect(
			(await meetingRow(classId, "2026-11-17"))?.recordingStorageKey,
		).toBeTruthy();
		expect(
			(await meetingRow(classId, "2026-11-16"))?.recordingStorageKey,
		).toBeNull();

		// Tick 2: kéo nốt buổi 16/11; buổi legacy 15/11 vẫn giữ nguyên không bị backfill.
		const tick2 = await runRecordingSyncCron({
			db,
			getZoomClient: () => fake.client,
			recordingStore: store,
			now: () => new Date("2026-11-18T05:10:00Z"),
		});
		expect(tick2).toEqual({
			checked: 1,
			updated: 1,
			failed: 0,
			expired: 0,
			trashed: 1,
		});
		expect(
			(await meetingRow(classId, "2026-11-16"))?.recordingStorageKey,
		).toBeTruthy();
		const legacyAfterCron = await meetingRow(classId, "2026-11-15");
		expect(legacyAfterCron?.recordingStorageKey).toBeNull();
		expect(legacyAfterCron?.recordingUrl).toBe(
			"https://zoom.us/rec/share/legacy",
		);

		// Nút Đồng bộ thủ công vẫn kéo được dòng legacy lên R2.
		const manualPull = await app.request(
			`/api/classes/${classId}/sessions/2026-11-15/recording/sync`,
			{ method: "POST", headers: TEACHER_HEADERS, body: "{}" },
		);
		expect(manualPull.status).toBe(200);
		expect(await manualPull.json()).toMatchObject({
			status: "ready",
			recordingSource: "r2",
			hasRecordingVideo: true,
		});
	});

	test("cron chuyển failed kèm recordingError khi quá 72 giờ vẫn chưa có recording", async () => {
		const fake = createFakeZoom();
		const store = createMemoryRecordingStore();
		const app = createApp(fake.client, { recordingStore: store });
		const classId = await createManualOnlineClass(app, "Timeout Class");
		const date = "2026-11-17";
		await addManualSession(app, classId, date, `https://example.com/${date}`);
		await db.insert(schema.classSessionMeeting).values({
			id: "m-timeout",
			orgId: "org-1",
			classId,
			date,
			joinUrl: `${ZOOM_JOIN_PREFIX}111`,
			zoomMeetingId: "111",
			recordingUrl: "",
			recordingStatus: "pending",
		});

		// Buổi 19:00-20:30 ngày 17/11 kết thúc 13:30Z; mốc này đã qua 72 giờ.
		const res = await runRecordingSyncCron({
			db,
			getZoomClient: () => fake.client,
			recordingStore: store,
			now: () => new Date("2026-11-21T05:00:00Z"),
		});
		expect(res).toEqual({
			checked: 1,
			updated: 0,
			failed: 1,
			expired: 0,
			trashed: 0,
		});
		const row = await meetingRow(classId, date);
		expect(row?.recordingStatus).toBe("failed");
		expect(row?.recordingError).toContain("72 giờ");
		expect(fake.calls.filter((c) => c.method === "recording")).toHaveLength(0);
	});

	test("cron dọn hết hạn 90 ngày xoá object R2 và chuyển trạng thái sang expired (chạy cả khi chưa cấu hình Zoom)", async () => {
		const store = createMemoryRecordingStore();
		const app = createApp(undefined, { recordingStore: store });
		const classId = await createManualOnlineClass(app, "Expiry Class");
		const oldKey = `org-1/${classId}/2026-08-01/old.mp4`;
		const freshKey = `org-1/${classId}/2026-11-10/fresh.mp4`;
		await store.putStream(
			oldKey,
			new ReadableStream({
				start(c) {
					c.enqueue(new Uint8Array([1, 2, 3, 4]));
					c.close();
				},
			}),
			{ contentType: "video/mp4" },
		);
		await store.putStream(
			freshKey,
			new ReadableStream({
				start(c) {
					c.enqueue(new Uint8Array([5, 6, 7, 8]));
					c.close();
				},
			}),
			{ contentType: "video/mp4" },
		);

		await db.insert(schema.classSessionMeeting).values([
			{
				id: "m-expired",
				orgId: "org-1",
				classId,
				date: "2026-08-01",
				joinUrl: `${ZOOM_JOIN_PREFIX}1`,
				zoomMeetingId: "1",
				recordingStatus: "ready",
				recordingStorageKey: oldKey,
				recordingSizeBytes: 4,
				recordingMimeType: "video/mp4",
				recordingUploadedAt: new Date("2026-08-01T15:00:00Z"),
				recordingExpiresAt: new Date("2026-10-30T15:00:00Z"),
				recordingZoomTrashStatus: "trashed",
			},
			{
				id: "m-fresh",
				orgId: "org-1",
				classId,
				date: "2026-11-10",
				joinUrl: `${ZOOM_JOIN_PREFIX}2`,
				zoomMeetingId: "2",
				recordingStatus: "ready",
				recordingStorageKey: freshKey,
				recordingSizeBytes: 4,
				recordingMimeType: "video/mp4",
				recordingUploadedAt: new Date("2026-11-10T15:00:00Z"),
				recordingExpiresAt: new Date("2027-02-08T15:00:00Z"),
				recordingZoomTrashStatus: "trashed",
			},
		]);

		// Nếu store.delete lỗi, giữ nguyên DB để tick sau thử lại.
		store.setDeleteError("R2 transient error");
		const failedSweep = await runRecordingExpiryCron({
			db,
			recordingStore: store,
			now: () => new Date("2026-11-26T00:00:00Z"),
		});
		expect(failedSweep).toEqual({ expired: 0, failed: 1 });
		expect((await meetingRow(classId, "2026-08-01"))?.recordingStorageKey).toBe(
			oldKey,
		);

		// Xoá lỗi và chạy runRecordingSyncCron KHÔNG cấu hình Zoom — vẫn phải dọn hết hạn.
		store.setDeleteError(null);
		const cronRes = await runRecordingSyncCron({
			db,
			recordingStore: store,
			now: () => new Date("2026-11-26T00:00:00Z"),
		});
		expect(cronRes).toEqual({
			checked: 0,
			updated: 0,
			failed: 0,
			expired: 1,
			trashed: 0,
		});
		expect(store.objects.has(oldKey)).toBe(false);
		expect(store.objects.has(freshKey)).toBe(true);

		const expiredRow = await meetingRow(classId, "2026-08-01");
		expect(expiredRow?.recordingStatus).toBe("expired");
		expect(expiredRow?.recordingStorageKey).toBeNull();
		expect(expiredRow?.recordingSizeBytes).toBeNull();
		expect(expiredRow?.recordingMimeType).toBeNull();
		expect(expiredRow?.recordingExpiresAt).toBeInstanceOf(Date);
	});

	test("gán link tay (PUT /recording) bị chặn khi video R2 còn hạn; xoá buổi xoá object R2 cũ", async () => {
		const fake = createFakeZoom();
		fake.setRecordingReady(true);
		const store = createMemoryRecordingStore();
		const app = createApp(fake.client, { recordingStore: store });
		const classId = await createManualOnlineClass(app, "Cleanup R2");
		const d1 = futureDate(5);
		const d2 = futureDate(6);
		await addManualSession(app, classId, d1, "");
		await addManualSession(app, classId, d2, "");

		await app.request(`/api/classes/${classId}/sessions/${d1}/recording/sync`, {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: "{}",
		});
		await app.request(`/api/classes/${classId}/sessions/${d2}/recording/sync`, {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: "{}",
		});
		const k1 = (await meetingRow(classId, d1))?.recordingStorageKey;
		const k2 = (await meetingRow(classId, d2))?.recordingStorageKey;
		expect(k1).toBeTruthy();
		expect(k2).toBeTruthy();
		expect(store.objects.size).toBe(2);

		// Video R2 còn hạn: cả link mới lẫn ô trống đều bị từ chối, object giữ nguyên.
		const putManual = (recordingUrl: string) =>
			app.request(`/api/classes/${classId}/sessions/${d1}/recording`, {
				method: "PUT",
				headers: TEACHER_HEADERS,
				body: JSON.stringify({ recordingUrl }),
			});
		for (const url of ["", "https://drive.google.com/file/d/custom"]) {
			const blocked = await putManual(url);
			expect(blocked.status).toBe(409);
			expect(await blocked.json()).toMatchObject({ code: "RECORDING_LOCKED" });
		}
		expect(store.objects.has(k1 ?? "")).toBe(true);
		expect((await meetingRow(classId, d1))?.recordingStorageKey).toBe(k1);

		// Video đã quá hạn → gán link tay được, xoá object k1 và chuyển sang external.
		await db
			.update(schema.classSessionMeeting)
			.set({ recordingExpiresAt: new Date(0) })
			.where(eq(schema.classSessionMeeting.recordingStorageKey, k1 ?? ""));
		const override = await putManual("https://drive.google.com/file/d/custom");
		expect(override.status).toBe(200);
		expect(store.objects.has(k1 ?? "")).toBe(false);
		const m1After = await meetingRow(classId, d1);
		expect(m1After?.recordingStorageKey).toBeNull();
		expect(m1After?.recordingUrl).toBe(
			"https://drive.google.com/file/d/custom",
		);
		expect(m1After?.recordingZoomTrashStatus).toBe("none");

		// Xoá buổi d2 khi video R2 còn hạn → bị chặn 409 RECORDING_LOCKED, giữ nguyên buổi & object k2.
		const blockedDel = await app.request(
			`/api/classes/${classId}/sessions/${d2}`,
			{
				method: "DELETE",
				headers: TEACHER_HEADERS,
			},
		);
		expect(blockedDel.status).toBe(409);
		expect(await blockedDel.json()).toMatchObject({
			code: RECORDING_ERROR_CODES.LOCKED,
		});
		expect(store.objects.has(k2 ?? "")).toBe(true);
		expect((await meetingRow(classId, d2))?.recordingStorageKey).toBe(k2);

		// Video d2 đã quá hạn → xoá buổi thành công và xoá object k2.
		await db
			.update(schema.classSessionMeeting)
			.set({ recordingExpiresAt: new Date(0) })
			.where(eq(schema.classSessionMeeting.recordingStorageKey, k2 ?? ""));
		const delRes = await app.request(`/api/classes/${classId}/sessions/${d2}`, {
			method: "DELETE",
			headers: TEACHER_HEADERS,
		});
		expect(delRes.status).toBe(200);
		expect(store.objects.has(k2 ?? "")).toBe(false);
		expect(await meetingRow(classId, d2)).toBeUndefined();

		// Dời buổi đè lên ngày đích đang có object R2 còn hạn → bị chặn 409 RECORDING_LOCKED, giữ nguyên object & meeting ngày bị đè.
		const d3 = futureDate(7);
		const d4 = futureDate(8);
		await addManualSession(app, classId, d3, "");
		const overwrittenKey = `org-1/${classId}/${d4}/overwritten.mp4`;
		await store.putStream(
			overwrittenKey,
			new ReadableStream({
				start(c) {
					c.enqueue(new Uint8Array([9, 8, 7, 6]));
					c.close();
				},
			}),
			{ contentType: "video/mp4" },
		);
		await db.insert(schema.classSessionMeeting).values({
			id: "m-overwritten-r2",
			orgId: "org-1",
			classId,
			date: d4,
			joinUrl: `${ZOOM_JOIN_PREFIX}888`,
			zoomMeetingId: "888",
			recordingStatus: "ready",
			recordingStorageKey: overwrittenKey,
			recordingSizeBytes: 4,
			recordingMimeType: "video/mp4",
		});
		const blockedMoveRes = await app.request(
			`/api/classes/${classId}/sessions/${d3}/edit`,
			{
				method: "POST",
				headers: TEACHER_HEADERS,
				body: JSON.stringify({ moveDate: d4 }),
			},
		);
		expect(blockedMoveRes.status).toBe(409);
		expect(await blockedMoveRes.json()).toMatchObject({
			code: RECORDING_ERROR_CODES.LOCKED,
		});
		expect(store.objects.has(overwrittenKey)).toBe(true);
		expect(await meetingRow(classId, d3)).toBeTruthy();

		// Đánh dấu object ở d4 đã quá hạn → dời buổi đè thành công và xoá object R2 cũ.
		await db
			.update(schema.classSessionMeeting)
			.set({ recordingExpiresAt: new Date(0) })
			.where(eq(schema.classSessionMeeting.id, "m-overwritten-r2"));
		const moveRes = await app.request(
			`/api/classes/${classId}/sessions/${d3}/edit`,
			{
				method: "POST",
				headers: TEACHER_HEADERS,
				body: JSON.stringify({ moveDate: d4 }),
			},
		);
		expect(moveRes.status).toBe(200);
		expect(store.objects.has(overwrittenKey)).toBe(false);
		expect(await meetingRow(classId, d3)).toBeUndefined();
		expect((await meetingRow(classId, d4))?.id).not.toBe("m-overwritten-r2");
	});
});

describe("Cron không bị dòng failed hết hạn chiếm chỗ", () => {
	test("bỏ qua dòng failed quá cửa sổ 72 giờ và thử lại dòng failed (kể cả fallback có link Zoom) đã qua 1 giờ", async () => {
		const fake = createFakeZoom();
		fake.setRecordingReady(true);
		const store = createMemoryRecordingStore();
		const app = createApp(fake.client, { recordingStore: store });
		const classId = await createManualOnlineClass(app, "Failed Window");
		const rows = [
			{
				date: "2026-11-14",
				status: "failed",
				syncedAt: "2026-11-14T20:00:00Z",
				url: "",
			},
			{
				date: "2026-11-16",
				status: "failed",
				syncedAt: "2026-11-17T01:00:00Z",
				url: "https://zoom.us/rec/share/fallback-16",
			},
			{
				date: "2026-11-17",
				status: "failed",
				syncedAt: "2026-11-18T04:30:00Z",
				url: "",
			},
			{ date: "2026-11-18", status: "pending", syncedAt: null, url: "" },
		] as const;
		for (const r of rows) {
			await addManualSession(
				app,
				classId,
				r.date,
				`https://example.com/${r.date}`,
				"10:00",
				60,
			);
			await db.insert(schema.classSessionMeeting).values({
				id: `m-${r.date}`,
				orgId: "org-1",
				classId,
				date: r.date,
				joinUrl: `${ZOOM_JOIN_PREFIX}${r.date.replaceAll("-", "")}`,
				zoomMeetingId: r.date.replaceAll("-", ""),
				recordingUrl: r.url,
				recordingStatus: r.status,
				recordingSyncedAt: r.syncedAt ? new Date(r.syncedAt) : null,
			});
		}

		const res = await runRecordingSyncCron({
			db,
			getZoomClient: () => fake.client,
			recordingStore: store,
			now: () => new Date("2026-11-18T05:00:00Z"),
		});
		const polled = fake.calls
			.filter((c) => c.method === "recording")
			.map((c) => c.meetingId)
			.sort();
		// 14/11 quá cửa sổ, 17/11 mới thử cách đây 30 phút: chỉ 16/11 (fallback) và 18/11.
		expect(polled).toEqual(["20261116", "20261118"]);
		expect(res).toEqual({
			checked: 2,
			updated: 2,
			failed: 0,
			expired: 0,
			trashed: 2,
		});
	});
});

describe("Học viên & giáo viên xem metadata và stream video recording (Range 206 + IDOR + 410)", () => {
	test("R2 recording: snapshot & student DTO không lộ storageKey/password, stream 200/206 + header bảo mật + chặn IDOR + 410 hết hạn", async () => {
		const fake = createFakeZoom();
		fake.setRecordingReady(true);
		const store = createMemoryRecordingStore();
		let currentNow = new Date("2026-11-26T10:00:00Z");
		const app = createApp(fake.client, {
			recordingStore: store,
			now: () => currentNow,
		});

		await db.insert(schema.organization).values({ id: "org-2", name: "Org 2" });
		await db.insert(schema.user).values([
			{
				id: "t-2",
				name: "Thầy Nam",
				email: "teacher2@workspace.edu.vn",
				emailVerified: true,
				role: "teacher",
			},
			{
				id: "u-s2",
				name: "Bảo Châu",
				email: "baochau@example.com",
				emailVerified: true,
				role: "student",
			},
		]);
		await db.insert(schema.membership).values({
			id: "mem-2",
			orgId: "org-2",
			userId: "t-2",
			role: "teacher",
		});
		await db.insert(schema.student).values({
			id: "s-2",
			orgId: "org-1",
			name: "Bảo Châu",
			email: "baochau@example.com",
		});

		const classId = await createManualOnlineClass(app, "Stream Class");
		const date = futureDate(5);
		await addManualSession(app, classId, date, "");
		const enr = await app.request(`/api/classes/${classId}/enroll`, {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: JSON.stringify({ studentId: "s-1", activateNow: true }),
		});
		expect(enr.status).toBe(201);

		const sync = await app.request(
			`/api/classes/${classId}/sessions/${date}/recording/sync`,
			{ method: "POST", headers: TEACHER_HEADERS, body: "{}" },
		);
		expect(sync.status).toBe(200);
		const storedRow = await meetingRow(classId, date);
		const storageKey = storedRow?.recordingStorageKey ?? "";
		expect(storageKey).toBeTruthy();

		// 1. Snapshot giáo viên không bao giờ lộ recordingStorageKey
		const snapRes = await app.request("/api/kernel", {
			headers: TEACHER_HEADERS,
		});
		expect(snapRes.status).toBe(200);
		const snapRaw = await snapRes.text();
		expect(snapRaw).not.toContain(storageKey);
		expect(snapRaw).not.toContain("recordingStorageKey");
		const snap = JSON.parse(snapRaw) as {
			sessionMeetings: Array<{
				classId: string;
				date: string;
				recordingSource: string | null;
				hasRecordingVideo: boolean;
				recordingUrl: string;
				recordingPassword: string | null;
				recordingZoomTrashStatus: string;
			}>;
		};
		const snapMeeting = snap.sessionMeetings.find(
			(m) => m.classId === classId && m.date === date,
		);
		expect(snapMeeting).toMatchObject({
			recordingSource: "r2",
			hasRecordingVideo: true,
			recordingUrl: "",
			recordingPassword: null,
			recordingZoomTrashStatus: "trashed",
		});

		// 2. Student detail & schedule không lộ storageKey, recordingError, recordingZoomTrashStatus hay password Zoom
		const detailRes = await app.request(`/api/student/classes/${classId}`, {
			headers: STUDENT_HEADERS,
		});
		const detailRaw = await detailRes.text();
		expect(detailRaw).not.toContain(storageKey);
		expect(detailRaw).not.toContain("recordingStorageKey");
		expect(detailRaw).not.toContain("recordingZoomTrashStatus");
		expect(detailRaw).not.toContain("recordingError");
		const detail = JSON.parse(detailRaw) as {
			lessons: Array<{
				hasZoom?: boolean;
				hasRecordingVideo?: boolean;
				recordingSource?: string;
				recordingUrl?: string;
				recordingPassword?: string;
				recordingExpiresAt?: string;
			}>;
		};
		expect(detail.lessons[0]).toMatchObject({
			hasZoom: true,
			hasRecordingVideo: true,
			recordingSource: "r2",
		});
		expect(detail.lessons[0]?.recordingUrl).toBeUndefined();
		expect(detail.lessons[0]?.recordingPassword).toBeUndefined();
		expect(detail.lessons[0]?.recordingExpiresAt).toBeTruthy();

		const scheduleRes = await app.request("/api/student/schedule", {
			headers: STUDENT_HEADERS,
		});
		const schedule = (await scheduleRes.json()) as {
			lessons: Array<{
				hasRecordingVideo?: boolean;
				recordingSource?: string;
				recordingPassword?: string;
			}>;
		};
		expect(schedule.lessons[0]).toMatchObject({
			hasRecordingVideo: true,
			recordingSource: "r2",
		});
		expect(schedule.lessons[0]?.recordingPassword).toBeUndefined();

		// 3. Teacher stream full 200 + Range 206 + security headers
		const teacherVideoPath = `/api/classes/${classId}/sessions/${date}/recording/video`;
		const tFull = await app.request(teacherVideoPath, {
			headers: { "x-test-user": "teacher-1" },
		});
		expect(tFull.status).toBe(200);
		expect(tFull.headers.get("content-type")).toBe("video/mp4");
		expect(tFull.headers.get("accept-ranges")).toBe("bytes");
		expect(tFull.headers.get("content-disposition")).toContain("inline;");
		expect(tFull.headers.get("cross-origin-resource-policy")).toBe("same-site");
		expect(tFull.headers.get("referrer-policy")).toBe("no-referrer");
		expect(tFull.headers.get("content-security-policy")).toBe(INLINE_MEDIA_CSP);
		expect(tFull.headers.get("cache-control")).toBe("private, no-store");
		const fullBytes = new Uint8Array(await tFull.arrayBuffer());
		expect(fullBytes.byteLength).toBeGreaterThan(32);

		const tRange = await app.request(teacherVideoPath, {
			headers: { "x-test-user": "teacher-1", Range: "bytes=0-15" },
		});
		expect(tRange.status).toBe(206);
		expect(tRange.headers.get("content-range")).toBe(
			`bytes 0-15/${fullBytes.byteLength}`,
		);
		expect(tRange.headers.get("content-length")).toBe("16");
		const rangeBytes = new Uint8Array(await tRange.arrayBuffer());
		expect(rangeBytes).toEqual(fullBytes.subarray(0, 16));

		const tBadRange = await app.request(teacherVideoPath, {
			headers: { "x-test-user": "teacher-1", Range: "bytes=999999-1000000" },
		});
		expect(tBadRange.status).toBe(416);

		// 4. Student stream Range 206 + security headers
		const studentVideoPath = `/api/student/classes/${classId}/sessions/${date}/recording/video`;
		const sRange = await app.request(studentVideoPath, {
			headers: { "x-test-user": "student-1", Range: "bytes=4-19" },
		});
		expect(sRange.status).toBe(206);
		expect(sRange.headers.get("content-range")).toBe(
			`bytes 4-19/${fullBytes.byteLength}`,
		);
		expect(sRange.headers.get("cross-origin-resource-policy")).toBe(
			"same-site",
		);
		expect(sRange.headers.get("referrer-policy")).toBe("no-referrer");
		expect(sRange.headers.get("content-security-policy")).toBe(
			INLINE_MEDIA_CSP,
		);
		expect(new Uint8Array(await sRange.arrayBuffer())).toEqual(
			fullBytes.subarray(4, 20),
		);

		// 5. IDOR & auth guards
		expect((await app.request(teacherVideoPath)).status).toBe(401);
		expect((await app.request(studentVideoPath)).status).toBe(401);
		expect(
			(
				await app.request(teacherVideoPath, {
					headers: { "x-test-user": "teacher-2" },
				})
			).status,
		).toBe(404);
		expect(
			(
				await app.request(teacherVideoPath, {
					headers: { "x-test-user": "student-1" },
				})
			).status,
		).toBe(403);
		expect(
			(
				await app.request(studentVideoPath, {
					headers: { "x-test-user": "teacher-1" },
				})
			).status,
		).toBe(403);
		expect(
			(
				await app.request(studentVideoPath, {
					headers: { "x-test-user": "student-2" },
				})
			).status,
		).toBe(404);
		expect(
			(
				await app.request(
					`/api/student/classes/${classId}/sessions/not-a-date/recording/video`,
					{ headers: { "x-test-user": "student-1" } },
				)
			).status,
		).toBe(400);

		// 6. Quá 90 ngày → trả 410 RECORDING_EXPIRED cả trước khi cron sweep
		currentNow = new Date("2027-03-10T00:00:00Z");
		const tExpired = await app.request(teacherVideoPath, {
			headers: { "x-test-user": "teacher-1" },
		});
		expect(tExpired.status).toBe(410);
		expect(await tExpired.json()).toMatchObject({
			code: RECORDING_ERROR_CODES.EXPIRED,
		});

		const sExpired = await app.request(studentVideoPath, {
			headers: { "x-test-user": "student-1" },
		});
		expect(sExpired.status).toBe(410);
		expect(await sExpired.json()).toMatchObject({
			code: RECORDING_ERROR_CODES.EXPIRED,
		});

		// 7. Chưa cấu hình recordingStore → trả 503 RECORDINGS_DISABLED
		const appNoStore = createApp(fake.client);
		const tDisabled = await appNoStore.request(teacherVideoPath, {
			headers: { "x-test-user": "teacher-1" },
		});
		expect(tDisabled.status).toBe(503);
		expect(await tDisabled.json()).toMatchObject({
			code: RECORDING_ERROR_CODES.DISABLED,
		});
		const sDisabled = await appNoStore.request(studentVideoPath, {
			headers: { "x-test-user": "student-1" },
		});
		expect(sDisabled.status).toBe(503);
		expect(await sDisabled.json()).toMatchObject({
			code: RECORDING_ERROR_CODES.DISABLED,
		});
	});

	test("fallback link Zoom: học viên vẫn thấy recordingUrl + recordingPassword và recordingSource external", async () => {
		const fake = createFakeZoom();
		fake.setRecordingReady(true);
		const app = createApp(fake.client); // Không có recordingStore → fallback Zoom
		const classId = await createManualOnlineClass(app, "Student View");
		const date = futureDate(5);
		await addManualSession(app, classId, date, "");
		const enr = await app.request(`/api/classes/${classId}/enroll`, {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: JSON.stringify({ studentId: "s-1", activateNow: true }),
		});
		expect(enr.status).toBe(201);
		const meeting = await meetingRow(classId, date);

		const sync = await app.request(
			`/api/classes/${classId}/sessions/${date}/recording/sync`,
			{ method: "POST", headers: TEACHER_HEADERS, body: "{}" },
		);
		expect(sync.status).toBe(200);

		const detail = (await (
			await app.request(`/api/student/classes/${classId}`, {
				headers: STUDENT_HEADERS,
			})
		).json()) as {
			class: {
				nextSession: {
					dur?: number;
					hasZoom?: boolean;
					joinUrl?: string;
				} | null;
			};
			lessons: Array<{
				hasZoom?: boolean;
				joinUrl?: string;
				recordingUrl?: string;
				recordingPassword?: string;
				recordingSource?: string;
			}>;
		};
		expect(detail.class.nextSession?.hasZoom).toBe(true);
		expect(detail.class.nextSession?.dur).toBe(90);
		expect(detail.class.nextSession?.joinUrl).toBeUndefined();
		expect(detail.lessons[0]).toMatchObject({
			hasZoom: true,
			recordingUrl: `https://zoom.us/rec/share/fake-${meeting?.zoomMeetingId}`,
			recordingPassword: "rec123",
			recordingSource: "external",
		});
		expect(detail.lessons[0]?.joinUrl).toBeUndefined();

		const schedule = (await (
			await app.request("/api/student/schedule", { headers: STUDENT_HEADERS })
		).json()) as {
			lessons: Array<{
				hasZoom?: boolean;
				joinUrl?: string;
				recordingPassword?: string;
				recordingSource?: string;
			}>;
		};
		expect(schedule.lessons[0]).toMatchObject({
			hasZoom: true,
			recordingPassword: "rec123",
			recordingSource: "external",
		});
		expect(schedule.lessons[0]?.joinUrl).toBeUndefined();
	});

	test("học viên có buổi cancelled hoặc enrollment invited bị chặn 404 khi gọi stream video", async () => {
		const fake = createFakeZoom();
		fake.setRecordingReady(true);
		const store = createMemoryRecordingStore();
		const app = createApp(fake.client, { recordingStore: store });
		const classId = await createManualOnlineClass(app, "Cancelled Video");
		const date = futureDate(5);
		await addManualSession(app, classId, date, "");

		const enrRes = await app.request(`/api/classes/${classId}/enroll`, {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: JSON.stringify({ studentId: "s-1", activateNow: false }),
		});
		expect(enrRes.status).toBe(201);
		const enrBody = (await enrRes.json()) as { id: string };

		await app.request(
			`/api/classes/${classId}/sessions/${date}/recording/sync`,
			{ method: "POST", headers: TEACHER_HEADERS, body: "{}" },
		);

		const videoPath = `/api/student/classes/${classId}/sessions/${date}/recording/video`;
		// Enrollment còn invited → 404
		expect(
			(
				await app.request(videoPath, {
					headers: { "x-test-user": "student-1" },
				})
			).status,
		).toBe(404);

		// Accept rồi cancel riêng buổi của học viên → 404
		await app.request(`/api/enrollments/${enrBody.id}/accept`, {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: "{}",
		});
		const [s1Lesson] = await db
			.select({ id: schema.lesson.id })
			.from(schema.lesson)
			.where(
				and(
					eq(schema.lesson.enrollmentId, enrBody.id),
					eq(schema.lesson.date, date),
				),
			);
		expect(s1Lesson?.id).toBeTruthy();
		if (s1Lesson) {
			await app.request(`/api/lessons/${s1Lesson.id}/cancel`, {
				method: "POST",
				headers: TEACHER_HEADERS,
				body: "{}",
			});
		}
		expect(
			(
				await app.request(videoPath, {
					headers: { "x-test-user": "student-1" },
				})
			).status,
		).toBe(404);
	});
});

describe("Bảo vệ route Zoom", () => {
	test("blocks CSRF origin and non-JSON writes on zoomMeetingRoutes and rejects bare https://", async () => {
		const { client } = createFakeZoom();
		const app = createApp(client);

		const clsRes = await app.request("/api/classes", {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: JSON.stringify({
				name: "CSRF Class",
				skills: ["Speaking"],
				mode: "Online",
				schedulingMode: "manual",
				schedule: { days: [0], start: "19:00", end: "20:30" },
				startDate: "2026-11-20",
			}),
		});
		expect(clsRes.status).toBe(201);
		const { id: classId } = (await clsRes.json()) as { id: string };

		const evilOrigin = "https://evil.example";
		const csrfRoutes: Array<{ method: string; path: string; body?: string }> = [
			{
				method: "POST",
				path: `/api/classes/${classId}/sessions/2026-11-22/zoom`,
				body: "{}",
			},
			{
				method: "POST",
				path: `/api/classes/${classId}/zoom/bulk`,
				body: "{}",
			},
			{
				method: "POST",
				path: `/api/classes/${classId}/sessions/2026-11-22/recording/sync`,
				body: "{}",
			},
			{
				method: "PUT",
				path: `/api/classes/${classId}/sessions/2026-11-22/recording`,
				body: JSON.stringify({
					recordingUrl: "https://zoom.us/rec/share/x",
				}),
			},
		];

		for (const r of csrfRoutes) {
			const resBadOrigin = await app.request(r.path, {
				method: r.method,
				headers: {
					"x-test-user": "teacher-1",
					origin: evilOrigin,
					"content-type": "application/json",
				},
				body: r.body,
			});
			expect(resBadOrigin.status).toBe(403);

			const resBadCt = await app.request(r.path, {
				method: r.method,
				headers: {
					"x-test-user": "teacher-1",
					origin: CORS_ORIGIN,
					"content-type": "text/plain",
				},
				body: r.body,
			});
			expect(resBadCt.status).toBe(415);
		}

		const bareHttps = await app.request(
			`/api/classes/${classId}/sessions/2026-11-22/recording`,
			{
				method: "PUT",
				headers: TEACHER_HEADERS,
				body: JSON.stringify({ recordingUrl: "https://" }),
			},
		);
		expect(bareHttps.status).toBe(400);
	});

	test("does not leak nextSession.joinUrl to invited students or individually cancelled group lessons", async () => {
		const { client } = createFakeZoom();
		const app = createApp(client);

		await db.insert(schema.user).values({
			id: "u-s2",
			name: "Bảo Châu",
			email: "baochau@example.com",
			emailVerified: true,
			role: "student",
		});
		await db.insert(schema.student).values({
			id: "s-2",
			orgId: "org-1",
			name: "Bảo Châu",
			email: "baochau@example.com",
		});

		const clsRes = await app.request("/api/classes", {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: JSON.stringify({
				name: "Group Online",
				skills: ["Speaking"],
				mode: "Online",
				schedulingMode: "manual",
				schedule: { days: [0], start: "19:00", end: "20:30" },
				startDate: "2026-11-20",
			}),
		});
		expect(clsRes.status).toBe(201);
		const { id: classId } = (await clsRes.json()) as { id: string };

		const addSessRes = await app.request(`/api/classes/${classId}/sessions`, {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: JSON.stringify({
				date: "2026-11-25",
				time: "19:00",
				dur: 90,
				topic: "Debate",
				zoom: "",
			}),
		});
		expect(addSessRes.status).toBe(201);
		await app.request(`/api/classes/${classId}/sessions/2026-11-25/zoom`, {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: "{}",
		});

		// Student 1: invited (not accepted yet) -> overview must NOT expose nextSession/joinUrl
		const enr1Res = await app.request(`/api/classes/${classId}/enroll`, {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: JSON.stringify({ studentId: "s-1", activateNow: false }),
		});
		expect(enr1Res.status).toBe(201);

		// Student 2: active
		const enr2Res = await app.request(`/api/classes/${classId}/enroll`, {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: JSON.stringify({ studentId: "s-2", activateNow: true }),
		});
		expect(enr2Res.status).toBe(201);

		const s1OverviewBefore = (await (
			await app.request("/api/student/overview", { headers: STUDENT_HEADERS })
		).json()) as {
			classes: Array<{
				id: string;
				enrollmentStatus: string;
				nextSession: { joinUrl?: string } | null;
			}>;
		};
		const s1ClsInvited = s1OverviewBefore.classes.find((c) => c.id === classId);
		expect(s1ClsInvited?.enrollmentStatus).toBe("invited");
		expect(s1ClsInvited?.nextSession).toBeNull();

		// Activate Student 1's enrollment, then cancel ONLY Student 1's lesson on 2026-11-25 while Student 2 remains upcoming
		const enr1Body = (await enr1Res.json()) as { id: string };
		const acceptRes = await app.request(
			`/api/enrollments/${enr1Body.id}/accept`,
			{
				method: "POST",
				headers: TEACHER_HEADERS,
				body: "{}",
			},
		);
		expect(acceptRes.status).toBe(200);

		const [s1Lesson] = await db
			.select({ id: schema.lesson.id })
			.from(schema.lesson)
			.where(
				and(
					eq(schema.lesson.enrollmentId, enr1Body.id),
					eq(schema.lesson.date, "2026-11-25"),
				),
			);
		expect(s1Lesson).toBeTruthy();
		if (!s1Lesson) throw new Error("missing s1Lesson");
		const cancelRes = await app.request(`/api/lessons/${s1Lesson.id}/cancel`, {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: "{}",
		});
		expect(cancelRes.status).toBe(200);

		const s1Detail = (await (
			await app.request(`/api/student/classes/${classId}`, {
				headers: STUDENT_HEADERS,
			})
		).json()) as {
			class: { nextSession: { hasZoom?: boolean; joinUrl?: string } | null };
		};
		expect(s1Detail.class.nextSession?.hasZoom).toBeUndefined();
		expect(s1Detail.class.nextSession?.joinUrl).toBeUndefined();
	});

	test("race condition: luồng lỗi download muộn (quá lease) sau khi luồng thắng đã commit R2 + Trash Zoom KHÔNG ghi đè mất recordingStorageKey", async () => {
		const store = createMemoryRecordingStore();
		let downloadCallCount = 0;
		let notifySlowReachedDownload!: () => void;
		const slowReachedDownload = new Promise<void>((resolve) => {
			notifySlowReachedDownload = resolve;
		});
		let releaseSlowFailure!: () => void;
		const slowFailureGate = new Promise<void>((resolve) => {
			releaseSlowFailure = resolve;
		});

		const baseFake = createFakeZoom();
		baseFake.setRecordingReady(true);

		const racingClient: ZoomClient = {
			...baseFake.client,
			async getRecording(meetingId) {
				return baseFake.client.getRecording(meetingId);
			},
			async downloadRecordingFile(downloadUrl, opts) {
				downloadCallCount += 1;
				if (downloadCallCount === 1) {
					// Luồng chậm T2: báo đã vào download, chờ sau khi T1 commit R2 + Trash Zoom rồi mới lỗi 404.
					notifySlowReachedDownload();
					await slowFailureGate;
					throw new ZoomIntegrationError(
						ZOOM_ERROR_CODES.API_ERROR,
						"Tải recording từ Zoom lỗi 404: Recording trashed",
						502,
					);
				}
				return baseFake.client.downloadRecordingFile(downloadUrl, opts);
			},
			async trashRecording(meetingId) {
				await baseFake.client.trashRecording(meetingId);
			},
		};

		let nowMs = Date.parse("2026-11-26T10:00:00Z");
		const app = createApp(racingClient, {
			recordingStore: store,
			now: () => new Date(nowMs),
		});
		const classId = await createManualOnlineClass(app, "Race Protection Class");
		const date = futureDate(4);
		await addManualSession(app, classId, date, "");

		const syncPath = `/api/classes/${classId}/sessions/${date}/recording/sync`;
		// Bắt đầu T2 và đợi T2 thực sự chạm vào bước download trước khi chạy T1.
		const slowSyncPromise = app.request(syncPath, {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: "{}",
		});
		await slowReachedDownload;

		// Tiến đồng hồ +4 phút (vượt lease 3 phút) để T1 takeover được và commit R2 + Trash Zoom.
		nowMs += 4 * 60_000;
		const fastRes = await app.request(syncPath, {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: "{}",
		});
		expect(fastRes.status).toBe(200);
		const fastBody = (await fastRes.json()) as {
			status: string;
			hasRecordingVideo: boolean;
			recordingZoomTrashStatus: string;
		};
		expect(fastBody.status).toBe("ready");
		expect(fastBody.hasRecordingVideo).toBe(true);
		expect(fastBody.recordingZoomTrashStatus).toBe("trashed");

		const rowAfterFast = await meetingRow(classId, date);
		expect(rowAfterFast?.recordingStorageKey).toBeTruthy();

		// Giải phóng T2 để rơi vào nhánh saveZoomFallback
		releaseSlowFailure();
		const slowRes = await slowSyncPromise;
		expect(slowRes.status).toBe(200);
		const slowBody = (await slowRes.json()) as {
			status: string;
			hasRecordingVideo: boolean;
			recordingSource: string | null;
		};
		// T2 phải trả về trạng thái thắng cuộc (R2 ready), KHÔNG ghi đè D1 sang failed/null!
		expect(slowBody.status).toBe("ready");
		expect(slowBody.hasRecordingVideo).toBe(true);
		expect(slowBody.recordingSource).toBe("r2");

		const rowFinal = await meetingRow(classId, date);
		expect(rowFinal?.recordingStorageKey).toBe(
			rowAfterFast?.recordingStorageKey,
		);
		expect(rowFinal?.recordingStatus).toBe("ready");
		expect(rowFinal?.recordingZoomTrashStatus).toBe("trashed");
	});

	test("race condition: giáo viên gán link tay (PUT /recording) trong lúc sync R2 đang tải không bị ghi đè, object R2 dư bị xoá và Zoom không bị Trash", async () => {
		const store = createMemoryRecordingStore();
		let notifyReachedDownload!: () => void;
		const reachedDownload = new Promise<void>((resolve) => {
			notifyReachedDownload = resolve;
		});
		let releaseDownload!: () => void;
		const downloadGate = new Promise<void>((resolve) => {
			releaseDownload = resolve;
		});

		const baseFake = createFakeZoom();
		baseFake.setRecordingReady(true);

		const slowClient: ZoomClient = {
			...baseFake.client,
			async getRecording(meetingId) {
				return baseFake.client.getRecording(meetingId);
			},
			async downloadRecordingFile(downloadUrl) {
				notifyReachedDownload();
				await downloadGate;
				return baseFake.client.downloadRecordingFile(downloadUrl);
			},
			async trashRecording(meetingId) {
				await baseFake.client.trashRecording(meetingId);
			},
		};

		const app = createApp(slowClient, { recordingStore: store });
		const classId = await createManualOnlineClass(
			app,
			"Manual Override Race Class",
		);
		const date = futureDate(5);
		await addManualSession(app, classId, date, "");

		const syncPromise = app.request(
			`/api/classes/${classId}/sessions/${date}/recording/sync`,
			{
				method: "POST",
				headers: TEACHER_HEADERS,
				body: "{}",
			},
		);
		await reachedDownload;

		// Giáo viên gán link ngoài thủ công trong lúc sync R2 đang tải.
		const manualUrl = "https://drive.google.com/file/d/manual-override/view";
		const manualRes = await app.request(
			`/api/classes/${classId}/sessions/${date}/recording`,
			{
				method: "PUT",
				headers: TEACHER_HEADERS,
				body: JSON.stringify({ recordingUrl: manualUrl }),
			},
		);
		expect(manualRes.status).toBe(200);

		releaseDownload();
		const syncRes = await syncPromise;
		expect(syncRes.status).toBe(200);
		const syncBody = (await syncRes.json()) as {
			status: string;
			recordingUrl: string;
			recordingSource: string | null;
			hasRecordingVideo: boolean;
		};
		// Sync thua CAS → giữ nguyên link tay của giáo viên, xoá object R2 dư, KHÔNG gọi Zoom Trash.
		expect(syncBody.status).toBe("ready");
		expect(syncBody.recordingUrl).toBe(manualUrl);
		expect(syncBody.recordingSource).toBe("external");
		expect(syncBody.hasRecordingVideo).toBe(false);

		const rowFinal = await meetingRow(classId, date);
		expect(rowFinal?.recordingStorageKey).toBeNull();
		expect(rowFinal?.recordingUrl).toBe(manualUrl);
		expect(rowFinal?.recordingStatus).toBe("ready");
		expect(store.objects.size).toBe(0);
		expect(store.deletedKeys).toHaveLength(1);
		expect(baseFake.calls.filter((c) => c.method === "trash")).toHaveLength(0);
	});
});

describe("Bảo vệ R2 recording khi xoá buổi (Path 1)", () => {
	test("DELETE session bị chặn 409 RECORDING_LOCKED khi còn hạn (kể cả expiry=null) và dọn R2 hết hạn kể cả khi chưa bật Zoom", async () => {
		const store = createMemoryRecordingStore();
		const fixedNow = new Date("2026-12-01T10:00:00Z");
		const appNoZoom = createApp(undefined, {
			recordingStore: store,
			now: () => fixedNow,
		});
		const classId = await createManualOnlineClass(appNoZoom, "No Zoom Delete");
		const dLiveNullExp = futureDate(5);
		const dExpired = futureDate(6);
		await addManualSession(appNoZoom, classId, dLiveNullExp, "");
		await addManualSession(appNoZoom, classId, dExpired, "");

		const kLive = `org-1/${classId}/${dLiveNullExp}/live.mp4`;
		const kExpired = `org-1/${classId}/${dExpired}/expired.mp4`;
		for (const k of [kLive, kExpired]) {
			await store.putStream(
				k,
				new ReadableStream({
					start(c) {
						c.enqueue(new Uint8Array([1, 2, 3, 4]));
						c.close();
					},
				}),
				{ contentType: "video/mp4" },
			);
		}
		await db.insert(schema.classSessionMeeting).values([
			{
				id: "m-del-live-null-exp",
				orgId: "org-1",
				classId,
				date: dLiveNullExp,
				joinUrl: `${ZOOM_JOIN_PREFIX}101`,
				zoomMeetingId: "101",
				recordingStatus: "ready",
				recordingStorageKey: kLive,
				recordingExpiresAt: null,
			},
			{
				id: "m-del-expired",
				orgId: "org-1",
				classId,
				date: dExpired,
				joinUrl: `${ZOOM_JOIN_PREFIX}102`,
				zoomMeetingId: "102",
				recordingStatus: "ready",
				recordingStorageKey: kExpired,
				recordingExpiresAt: fixedNow, // <= now => hết hạn
			},
		]);

		const blocked = await appNoZoom.request(
			`/api/classes/${classId}/sessions/${dLiveNullExp}`,
			{ method: "DELETE", headers: TEACHER_HEADERS },
		);
		expect(blocked.status).toBe(409);
		expect(await blocked.json()).toMatchObject({
			code: RECORDING_ERROR_CODES.LOCKED,
		});
		expect(store.objects.has(kLive)).toBe(true);
		expect(await meetingRow(classId, dLiveNullExp)).toBeTruthy();

		// Hết hạn + !isZoomEnabled vẫn xoá được row và dọn object R2.
		const allowed = await appNoZoom.request(
			`/api/classes/${classId}/sessions/${dExpired}`,
			{ method: "DELETE", headers: TEACHER_HEADERS },
		);
		expect(allowed.status).toBe(200);
		expect(store.objects.has(kExpired)).toBe(false);
		expect(await meetingRow(classId, dExpired)).toBeUndefined();
	});

	test("syncZoomOnSessionCancelOrDelete(deleteMeetingRow=true) soft-detach khi còn R2 live, xoá khi hết hạn, và cancel luôn soft-detach", async () => {
		const fake = createFakeZoom();
		const store = createMemoryRecordingStore();
		const fixedNow = new Date("2026-12-01T10:00:00Z");
		const app = createApp(fake.client, {
			recordingStore: store,
			now: () => fixedNow,
		});
		const classId = await createManualOnlineClass(app, "Service Delete Guard");
		const dLive = futureDate(5);
		const dExpired = futureDate(6);
		const dCancel = futureDate(7);
		await addManualSession(app, classId, dLive, "");
		await addManualSession(app, classId, dExpired, "");
		await addManualSession(app, classId, dCancel, "");

		const kLive = `org-1/${classId}/${dLive}/live.mp4`;
		const kExp = `org-1/${classId}/${dExpired}/exp.mp4`;
		for (const k of [kLive, kExp]) {
			await store.putStream(
				k,
				new ReadableStream({
					start(c) {
						c.enqueue(new Uint8Array([5, 6, 7, 8]));
						c.close();
					},
				}),
				{ contentType: "video/mp4" },
			);
		}
		await db
			.update(schema.classSessionMeeting)
			.set({
				recordingStatus: "ready",
				recordingStorageKey: kLive,
				recordingExpiresAt: new Date(fixedNow.getTime() + 60_000),
			})
			.where(
				and(
					eq(schema.classSessionMeeting.classId, classId),
					eq(schema.classSessionMeeting.date, dLive),
				),
			);
		await db
			.update(schema.classSessionMeeting)
			.set({
				recordingStatus: "ready",
				recordingStorageKey: kExp,
				recordingExpiresAt: new Date(fixedNow.getTime() - 1_000),
			})
			.where(
				and(
					eq(schema.classSessionMeeting.classId, classId),
					eq(schema.classSessionMeeting.date, dExpired),
				),
			);

		await syncZoomOnSessionCancelOrDelete(
			{
				db,
				getZoomClient: () => fake.client,
				recordingStore: store,
				now: () => fixedNow,
			},
			{ orgId: "org-1", classId, dateISO: dLive, deleteMeetingRow: true },
		);
		const liveAfter = await meetingRow(classId, dLive);
		expect(liveAfter?.recordingStorageKey).toBe(kLive);
		expect(liveAfter?.recordingStatus).toBe("ready");
		expect(liveAfter?.zoomMeetingId).toBeNull();
		expect(liveAfter?.joinUrl).toBe("");
		expect(store.objects.has(kLive)).toBe(true);

		await syncZoomOnSessionCancelOrDelete(
			{
				db,
				getZoomClient: () => fake.client,
				recordingStore: store,
				now: () => fixedNow,
			},
			{ orgId: "org-1", classId, dateISO: dExpired, deleteMeetingRow: true },
		);
		expect(await meetingRow(classId, dExpired)).toBeUndefined();
		expect(store.objects.has(kExp)).toBe(false);

		await syncZoomOnSessionCancelOrDelete(
			{
				db,
				getZoomClient: () => fake.client,
				recordingStore: store,
				now: () => fixedNow,
			},
			{ orgId: "org-1", classId, dateISO: dCancel, deleteMeetingRow: false },
		);
		const cancelAfter = await meetingRow(classId, dCancel);
		expect(cancelAfter).toBeTruthy();
		expect(cancelAfter?.zoomMeetingId).toBeNull();
		expect(cancelAfter?.joinUrl).toBe("");
	});

	test("dời buổi nguồn có R2 live sang ngày trống hoặc ngày có R2 hết hạn thành công kể cả khi chưa bật Zoom", async () => {
		const store = createMemoryRecordingStore();
		const fixedNow = new Date("2026-12-01T10:00:00Z");
		const appNoZoom = createApp(undefined, {
			recordingStore: store,
			now: () => fixedNow,
		});
		const classId = await createManualOnlineClass(appNoZoom, "No Zoom Move");
		const dSrc = futureDate(5);
		const dEmpty = futureDate(6);
		const dExpiredDest = futureDate(7);
		await addManualSession(appNoZoom, classId, dSrc, "");

		const srcKey = `org-1/${classId}/${dSrc}/src.mp4`;
		const expDestKey = `org-1/${classId}/${dExpiredDest}/exp-dest.mp4`;
		for (const k of [srcKey, expDestKey]) {
			await store.putStream(
				k,
				new ReadableStream({
					start(c) {
						c.enqueue(new Uint8Array([1, 3, 5, 7]));
						c.close();
					},
				}),
				{ contentType: "video/mp4" },
			);
		}
		await db.insert(schema.classSessionMeeting).values([
			{
				id: "m-src-live",
				orgId: "org-1",
				classId,
				date: dSrc,
				joinUrl: "",
				recordingStatus: "ready",
				recordingStorageKey: srcKey,
				recordingExpiresAt: new Date(fixedNow.getTime() + 86_400_000),
			},
			{
				id: "m-dest-exp",
				orgId: "org-1",
				classId,
				date: dExpiredDest,
				joinUrl: "",
				recordingStatus: "ready",
				recordingStorageKey: expDestKey,
				recordingExpiresAt: new Date(fixedNow.getTime() - 1000),
			},
		]);

		// Dời sang ngày trống
		const moveEmpty = await appNoZoom.request(
			`/api/classes/${classId}/sessions/${dSrc}/edit`,
			{
				method: "POST",
				headers: TEACHER_HEADERS,
				body: JSON.stringify({ moveDate: dEmpty }),
			},
		);
		expect(moveEmpty.status).toBe(200);
		expect((await meetingRow(classId, dEmpty))?.recordingStorageKey).toBe(
			srcKey,
		);
		expect(await meetingRow(classId, dSrc)).toBeUndefined();

		// Dời tiếp đè lên ngày có R2 hết hạn → thành công và xoá object hết hạn
		const moveExp = await appNoZoom.request(
			`/api/classes/${classId}/sessions/${dEmpty}/edit`,
			{
				method: "POST",
				headers: TEACHER_HEADERS,
				body: JSON.stringify({ moveDate: dExpiredDest }),
			},
		);
		expect(moveExp.status).toBe(200);
		expect(store.objects.has(expDestKey)).toBe(false);
		expect(store.objects.has(srcKey)).toBe(true);
		expect((await meetingRow(classId, dExpiredDest))?.recordingStorageKey).toBe(
			srcKey,
		);
	});

	test("syncZoomOnSessionEdit từ chối ghi đè khi ngày đích có video R2 còn hạn", async () => {
		const fake = createFakeZoom();
		const store = createMemoryRecordingStore();
		const fixedNow = new Date("2026-12-01T10:00:00Z");
		const app = createApp(fake.client, {
			recordingStore: store,
			now: () => fixedNow,
		});
		const classId = await createManualOnlineClass(app, "Service Move Guard");
		const dOld = futureDate(5);
		const dNew = futureDate(6);
		await addManualSession(app, classId, dOld, "");

		const destKey = `org-1/${classId}/${dNew}/dest-live.mp4`;
		await store.putStream(
			destKey,
			new ReadableStream({
				start(c) {
					c.enqueue(new Uint8Array([2, 4, 6, 8]));
					c.close();
				},
			}),
			{ contentType: "video/mp4" },
		);
		await db.insert(schema.classSessionMeeting).values({
			id: "m-dest-live-svc",
			orgId: "org-1",
			classId,
			date: dNew,
			joinUrl: `${ZOOM_JOIN_PREFIX}999`,
			zoomMeetingId: "999",
			recordingStatus: "ready",
			recordingStorageKey: destKey,
			recordingExpiresAt: new Date(fixedNow.getTime() + 60_000),
		});

		await syncZoomOnSessionEdit(
			{
				db,
				getZoomClient: () => fake.client,
				recordingStore: store,
				now: () => fixedNow,
			},
			{ orgId: "org-1", classId, oldDateISO: dOld, newDateISO: dNew },
		);

		expect((await meetingRow(classId, dNew))?.id).toBe("m-dest-live-svc");
		expect((await meetingRow(classId, dOld))?.id).toBeTruthy();
		expect(store.objects.has(destKey)).toBe(true);
		expect(
			fake.calls.some((c) => c.method === "delete" && c.meetingId === "999"),
		).toBe(false);
	});
});

describe("Giới hạn runtime reup, lease 3 phút, backoff & nhiều đoạn (#1016)", () => {
	test("timeout reup 60s (tiêm qua reupTimeoutMs) huỷ stream, xoá object dở và backoff 1h -> 3h -> dừng sau 3 lần", async () => {
		const baseFake = createFakeZoom();
		baseFake.setRecordingReady(true);
		const stallingClient: ZoomClient = {
			...baseFake.client,
			async downloadRecordingFile(_url, opts) {
				const body = new ReadableStream<Uint8Array>({
					start(controller) {
						controller.enqueue(new Uint8Array([1, 2, 3]));
						opts?.signal?.addEventListener(
							"abort",
							() => controller.error(new Error("aborted")),
							{ once: true },
						);
					},
				});
				return { body, contentType: "video/mp4", contentLength: 1024 };
			},
		};
		const store = createMemoryRecordingStore();
		const app = createApp(stallingClient, { recordingStore: store });
		const classId = await createManualOnlineClass(app, "Timeout Backoff");
		const date = "2026-11-18";
		await addManualSession(
			app,
			classId,
			date,
			`https://example.com/${date}`,
			"10:00",
			60,
		);
		await db.insert(schema.classSessionMeeting).values({
			id: "m-timeout-reup",
			orgId: "org-1",
			classId,
			date,
			joinUrl: `${ZOOM_JOIN_PREFIX}111`,
			zoomMeetingId: "111",
			recordingUrl: "",
			recordingStatus: "pending",
		});

		const runAt = (iso: string) =>
			runRecordingSyncCron({
				db,
				getZoomClient: () => stallingClient,
				recordingStore: store,
				now: () => new Date(iso),
				reupTimeoutMs: 30,
			});

		// Lần 1 tại 05:00 -> fail -> attempts=1, nextRetryAt=+1h (06:00).
		const t1 = await runAt("2026-11-18T05:00:00Z");
		expect(t1.failed).toBe(1);
		expect(store.objects.size).toBe(0);
		let row = await meetingRow(classId, date);
		expect(row?.recordingReupAttempts).toBe(1);
		expect(row?.recordingReupLeaseUntil).toBeNull();
		expect(row?.recordingNextRetryAt?.toISOString()).toBe(
			"2026-11-18T06:00:00.000Z",
		);
		expect(row?.recordingUrl).toBe("https://zoom.us/rec/share/fake-111");

		// 05:40 chưa tới 06:00 -> bỏ qua.
		const skip1 = await runAt("2026-11-18T05:40:00Z");
		expect(skip1.checked).toBe(0);

		// Lần 2 tại 06:00 -> fail -> attempts=2, nextRetryAt=+3h (09:00).
		const t2 = await runAt("2026-11-18T06:00:00Z");
		expect(t2.failed).toBe(1);
		row = await meetingRow(classId, date);
		expect(row?.recordingReupAttempts).toBe(2);
		expect(row?.recordingNextRetryAt?.toISOString()).toBe(
			"2026-11-18T09:00:00.000Z",
		);

		// 07:30 chưa tới 09:00 -> bỏ qua.
		const skip2 = await runAt("2026-11-18T07:30:00Z");
		expect(skip2.checked).toBe(0);

		// Lần 3 tại 09:00 -> fail -> attempts=3, nextRetryAt=null, dừng retry tự động.
		const t3 = await runAt("2026-11-18T09:00:00Z");
		expect(t3.failed).toBe(1);
		row = await meetingRow(classId, date);
		expect(row?.recordingReupAttempts).toBe(3);
		expect(row?.recordingNextRetryAt).toBeNull();

		// 20:00 cùng ngày: cron không thử lại nữa dù trong cửa sổ 72h.
		baseFake.calls.length = 0;
		const afterCap = await runAt("2026-11-18T20:00:00Z");
		expect(afterCap.checked).toBe(0);
		expect(baseFake.calls).toHaveLength(0);

		// Giáo viên bấm Đồng bộ thủ công vẫn vượt trần 3 lần & thành công reset attempts=0.
		const manualApp = createApp(baseFake.client, {
			recordingStore: store,
			now: () => new Date("2026-11-18T20:05:00Z"),
		});
		const manualRes = await manualApp.request(
			`/api/classes/${classId}/sessions/${date}/recording/sync`,
			{ method: "POST", headers: TEACHER_HEADERS, body: "{}" },
		);
		expect(manualRes.status).toBe(200);
		expect(await manualRes.json()).toMatchObject({
			status: "ready",
			hasRecordingVideo: true,
		});
		row = await meetingRow(classId, date);
		expect(row?.recordingReupAttempts).toBe(0);
		expect(row?.recordingNextRetryAt).toBeNull();
		expect(row?.recordingReupLeaseUntil).toBeNull();
	});

	test("mô phỏng Worker bị kill giữa lúc tải ở attempt 3: sau 3 phút lease hết hạn, cron chốt fallback nhẹ KHÔNG gọi downloadRecordingFile", async () => {
		const fake = createFakeZoom();
		fake.setRecordingReady(true);
		const store = createMemoryRecordingStore();
		const app = createApp(fake.client, { recordingStore: store });
		const classId = await createManualOnlineClass(app, "Hard Kill Attempt 3");
		const date = "2026-11-18";
		await addManualSession(
			app,
			classId,
			date,
			`https://example.com/${date}`,
			"10:00",
			60,
		);

		// Giả lập Worker bị kill khi đang chạy attempt 3 (lease 05:00 -> 05:03, nextRetryAt=05:03).
		const leaseEnd = new Date("2026-11-18T05:03:00Z");
		await db.insert(schema.classSessionMeeting).values({
			id: "m-killed-3",
			orgId: "org-1",
			classId,
			date,
			joinUrl: `${ZOOM_JOIN_PREFIX}333`,
			zoomMeetingId: "333",
			recordingUrl: "",
			recordingStatus: "pending",
			recordingReupAttempts: 3,
			recordingReupLeaseUntil: leaseEnd,
			recordingNextRetryAt: leaseEnd,
			recordingSyncedAt: new Date("2026-11-18T05:00:00Z"),
		});

		// Tick lúc 05:02 (còn trong lease): bỏ qua hoàn toàn.
		const withinLease = await runRecordingSyncCron({
			db,
			getZoomClient: () => fake.client,
			recordingStore: store,
			now: () => new Date("2026-11-18T05:02:00Z"),
		});
		expect(withinLease.checked).toBe(0);
		expect(fake.calls).toHaveLength(0);

		// Tick lúc 05:10 (đã qua lease 3 phút): chuyển fallback Zoom bằng getRecording() nhẹ, KHÔNG gọi downloadRecordingFile.
		const recover = await runRecordingSyncCron({
			db,
			getZoomClient: () => fake.client,
			recordingStore: store,
			now: () => new Date("2026-11-18T05:10:00Z"),
		});
		expect(recover.checked).toBe(1);
		expect(recover.failed).toBe(1);
		expect(fake.calls.some((c) => c.method === "recording")).toBe(true);
		expect(fake.calls.some((c) => c.method === "download")).toBe(false);
		expect(fake.calls.some((c) => c.method === "trash")).toBe(false);

		const row = await meetingRow(classId, date);
		expect(row?.recordingStatus).toBe("failed");
		expect(row?.recordingUrl).toBe("https://zoom.us/rec/share/fake-333");
		expect(row?.recordingPassword).toBe("rec123");
		expect(row?.recordingReupLeaseUntil).toBeNull();
		expect(row?.recordingNextRetryAt).toBeNull();
	});

	test("pending backoff tăng dần (9m/30m/2h/6h, cap ở 72h), SQL bỏ qua dòng đang backoff không làm đói buổi mới, và tick budget 90s + headroom 60s", async () => {
		const fake = createFakeZoom();
		const store = createMemoryRecordingStore();
		const app = createApp(fake.client, { recordingStore: store });
		const classId = await createManualOnlineClass(
			app,
			"Pending Backoff & Budget",
		);

		// Buổi 18/11 10:00-11:00 VN (kết thúc 04:00Z).
		await addManualSession(
			app,
			classId,
			"2026-11-18",
			"https://example.com/2026-11-18",
			"10:00",
			60,
		);
		await db.insert(schema.classSessionMeeting).values({
			id: "m-pending-1",
			orgId: "org-1",
			classId,
			date: "2026-11-18",
			joinUrl: `${ZOOM_JOIN_PREFIX}444`,
			zoomMeetingId: "444",
			recordingUrl: "",
			recordingStatus: "pending",
		});

		// Sau 2 giờ (06:00Z -> elapsed 2h -> backoff 30m -> nextRetryAt = 06:30Z).
		fake.setRecordingReady(false);
		await runRecordingSyncCron({
			db,
			getZoomClient: () => fake.client,
			recordingStore: store,
			now: () => new Date("2026-11-18T06:00:00Z"),
		});
		let row = await meetingRow(classId, "2026-11-18");
		expect(row?.recordingNextRetryAt?.toISOString()).toBe(
			"2026-11-18T06:30:00.000Z",
		);

		// Tại 06:20Z chưa tới 06:30Z -> không poll Zoom.
		fake.calls.length = 0;
		const skipped = await runRecordingSyncCron({
			db,
			getZoomClient: () => fake.client,
			recordingStore: store,
			now: () => new Date("2026-11-18T06:20:00Z"),
		});
		expect(skipped.checked).toBe(0);
		expect(fake.calls).toHaveLength(0);

		// Tại giờ 70h (2026-11-21T02:00:00Z, end=04:00Z hôm 21/11 -> 2h còn lại): nextRetryAt cap đúng 72h (04:00Z).
		await runRecordingSyncCron({
			db,
			getZoomClient: () => fake.client,
			recordingStore: store,
			now: () => new Date("2026-11-21T02:00:00Z"),
		});
		row = await meetingRow(classId, "2026-11-18");
		expect(row?.recordingNextRetryAt?.toISOString()).toBe(
			"2026-11-21T04:00:00.000Z",
		);

		// Tick budget 90s + headroom 60s: 2 buổi sẵn sàng ngày 20/11 & 19/11, buổi đầu tốn 40s (còn 50s < 60s headroom) -> chỉ reup 1 buổi.
		await addManualSession(
			app,
			classId,
			"2026-11-19",
			"https://example.com/2026-11-19",
			"10:00",
			60,
		);
		await addManualSession(
			app,
			classId,
			"2026-11-20",
			"https://example.com/2026-11-20",
			"10:00",
			60,
		);
		await db.insert(schema.classSessionMeeting).values([
			{
				id: "m-budget-19",
				orgId: "org-1",
				classId,
				date: "2026-11-19",
				joinUrl: `${ZOOM_JOIN_PREFIX}1919`,
				zoomMeetingId: "1919",
				recordingUrl: "",
				recordingStatus: "pending",
			},
			{
				id: "m-budget-20",
				orgId: "org-1",
				classId,
				date: "2026-11-20",
				joinUrl: `${ZOOM_JOIN_PREFIX}2020`,
				zoomMeetingId: "2020",
				recordingUrl: "",
				recordingStatus: "pending",
			},
		]);

		let monoMs = 1_000;
		const slowBudgetFake = createFakeZoom();
		slowBudgetFake.setRecordingReady(true);
		const budgetClient: ZoomClient = {
			...slowBudgetFake.client,
			async downloadRecordingFile(url, opts) {
				monoMs += 40_000;
				return slowBudgetFake.client.downloadRecordingFile(url, opts);
			},
		};
		const budgetRes = await runRecordingSyncCron({
			db,
			getZoomClient: () => budgetClient,
			recordingStore: store,
			now: () => new Date("2026-11-20T06:00:00Z"),
			monotonicNow: () => monoMs,
			tickBudgetMs: 90_000,
			reupTimeoutMs: 60_000,
		});
		expect(budgetRes.updated).toBe(1);
		expect(
			(await meetingRow(classId, "2026-11-20"))?.recordingStorageKey,
		).toBeTruthy();
		expect(
			(await meetingRow(classId, "2026-11-19"))?.recordingStorageKey,
		).toBeNull();
	});

	test("buổi nhiều đoạn qua cron: giữ recordingUrl/password + recordingPartial=true cho giáo viên, không Trash, xoá khi hết hạn 90 ngày, và không rò sang học viên", async () => {
		const fake = createFakeZoom();
		fake.setRecordingReady(true);
		fake.setHasMultipleSegments(true);
		fake.setInstanceUuid("/multiSeg/Uuid==");
		const store = createMemoryRecordingStore();
		let currentNow = new Date("2026-11-18T06:00:00Z");
		const app = createApp(fake.client, {
			recordingStore: store,
			now: () => currentNow,
		});
		const classId = await createManualOnlineClass(app, "Multi Segment Cron");
		await db.insert(schema.enrollment).values({
			id: "enr-multi",
			orgId: "org-1",
			studentId: "s-1",
			classId,
			status: "active",
		});
		const date = "2026-11-18";
		await addManualSession(app, classId, date, "", "10:00", 60);
		await db.insert(schema.lesson).values({
			id: "l-multi-1",
			orgId: "org-1",
			classId,
			enrollmentId: "enr-multi",
			date,
			day: 3,
			time: "10:00",
			dur: 60,
			status: "upcoming",
			topic: "Multi segment",
			zoom: "",
		});

		const cronRes = await runRecordingSyncCron({
			db,
			getZoomClient: () => fake.client,
			recordingStore: store,
			now: () => currentNow,
		});
		expect(cronRes.updated).toBe(1);
		expect(cronRes.trashed).toBe(0);
		expect(fake.calls.some((c) => c.method === "trash")).toBe(false);

		const row = await meetingRow(classId, date);
		expect(row?.recordingPartial).toBe(true);
		expect(row?.recordingUrl).toMatch(/^https:\/\/zoom\.us\/rec\/share\/fake-/);
		expect(row?.recordingPassword).toBe("rec123");

		// Snapshot giáo viên nhận đầy đủ recordingPartial + recordingUrl + recordingPassword.
		const snapRes = await app.request("/api/kernel", {
			headers: TEACHER_HEADERS,
		});
		expect(snapRes.status).toBe(200);
		const snapJson = (await snapRes.json()) as {
			sessionMeetings?: Array<{
				classId: string;
				date: string;
				recordingPartial?: boolean;
				recordingUrl: string;
				recordingPassword: string | null;
				hasRecordingVideo?: boolean;
			}>;
		};
		const snapMeeting = snapJson.sessionMeetings?.find(
			(m) => m.classId === classId && m.date === date,
		);
		expect(snapMeeting).toMatchObject({
			hasRecordingVideo: true,
			recordingPartial: true,
			recordingPassword: "rec123",
		});
		expect(snapMeeting?.recordingUrl).toMatch(
			/^https:\/\/zoom\.us\/rec\/share\/fake-/,
		);
		// Không lộ cột nội bộ ra snapshot.
		const snapRaw = JSON.stringify(snapMeeting);
		expect(snapRaw).not.toContain("recordingZoomMeetingUuid");
		expect(snapRaw).not.toContain("recordingReupLeaseUntil");

		// Học viên TUYỆT ĐỐI không thấy link Zoom gốc, mật khẩu, hay cờ recordingPartial.
		const stuDetail = await app.request(`/api/student/classes/${classId}`, {
			headers: STUDENT_HEADERS,
		});
		expect(stuDetail.status).toBe(200);
		const stuRaw = await stuDetail.text();
		expect(stuRaw).not.toContain("zoom.us/rec/share");
		expect(stuRaw).not.toContain("rec123");
		expect(stuRaw).not.toContain("recordingPartial");

		// Hết hạn 90 ngày -> xoá object R2 và reset recordingPartial + recordingUrl + recordingPassword.
		currentNow = new Date("2027-02-20T06:00:00Z");
		const expRes = await runRecordingSyncCron({
			db,
			getZoomClient: () => fake.client,
			recordingStore: store,
			now: () => currentNow,
		});
		expect(expRes.expired).toBe(1);
		const expiredRow = await meetingRow(classId, date);
		expect(expiredRow?.recordingPartial).toBe(false);
		expect(expiredRow?.recordingUrl).toBe("");
		expect(expiredRow?.recordingPassword).toBeNull();
		expect(expiredRow?.recordingZoomMeetingUuid).toBeNull();
	});

	test("Trash ghim đúng recordingZoomMeetingUuid kể cả trong cron retry sau khi phòng Zoom mở lại", async () => {
		const fake = createFakeZoom();
		fake.setRecordingReady(true);
		const targetUuid = "/reopened/Instance+1==";
		fake.setInstanceUuid(targetUuid);
		fake.setTrashError("temporary 500");
		const store = createMemoryRecordingStore();
		const app = createApp(fake.client, {
			recordingStore: store,
			now: () => new Date("2026-11-18T05:00:00Z"),
		});
		const classId = await createManualOnlineClass(app, "UUID Trash Pin");
		const date = "2026-11-18";
		await addManualSession(app, classId, date, "", "10:00", 60);

		const syncRes = await app.request(
			`/api/classes/${classId}/sessions/${date}/recording/sync`,
			{ method: "POST", headers: TEACHER_HEADERS, body: "{}" },
		);
		expect(syncRes.status).toBe(200);
		expect(
			fake.calls.filter((c) => c.method === "trash").at(-1)?.meetingId,
		).toBe(targetUuid);
		expect((await meetingRow(classId, date))?.recordingZoomMeetingUuid).toBe(
			targetUuid,
		);

		// Giả lập phòng Zoom bị mở lại (instance mới trả UUID khác từ getRecording), nhưng cron retry Trash vẫn ghim UUID cũ.
		fake.setInstanceUuid("/newer/Instance+2==");
		fake.setTrashError(null);
		const retryRes = await runRecordingSyncCron({
			db,
			getZoomClient: () => fake.client,
			recordingStore: store,
			now: () => new Date("2026-11-18T07:00:00Z"),
		});
		expect(retryRes.trashed).toBe(1);
		expect(
			fake.calls.filter((c) => c.method === "trash").at(-1)?.meetingId,
		).toBe(targetUuid);
	});

	test("dòng failed bị runtime kill ở lần thử thứ 3 vẫn được dọn sang link Zoom fallback, trong khi lần thử thứ 2 vẫn giữ backoff", async () => {
		const fake = createFakeZoom();
		fake.setRecordingReady(true);
		const store = createMemoryRecordingStore();
		const app = createApp(fake.client, { recordingStore: store });
		const classId = await createManualOnlineClass(
			app,
			"Attempt 3 Failed Crash",
		);
		const dateAttempt3 = "2026-11-18";
		const dateAttempt2 = "2026-11-19";
		await addManualSession(
			app,
			classId,
			dateAttempt3,
			"https://example.com/2026-11-18",
			"10:00",
			60,
		);
		await addManualSession(
			app,
			classId,
			dateAttempt2,
			"https://example.com/2026-11-19",
			"10:00",
			60,
		);

		const tNow = new Date("2026-11-19T12:00:00Z");
		const expiredLease = new Date("2026-11-19T11:55:00Z");
		const futureRetry = new Date("2026-11-19T14:00:00Z");

		await db.insert(schema.classSessionMeeting).values([
			{
				id: "m-failed-crash-3",
				orgId: "org-1",
				classId,
				date: dateAttempt3,
				joinUrl: `${ZOOM_JOIN_PREFIX}3333`,
				zoomMeetingId: "3333",
				recordingUrl: "",
				recordingStatus: "failed",
				recordingError: "previous graceful timeout",
				recordingSyncedAt: expiredLease,
				recordingReupAttempts: 3,
				recordingReupLeaseUntil: expiredLease,
				recordingNextRetryAt: expiredLease,
			},
			{
				id: "m-failed-backoff-2",
				orgId: "org-1",
				classId,
				date: dateAttempt2,
				joinUrl: `${ZOOM_JOIN_PREFIX}2222`,
				zoomMeetingId: "2222",
				recordingUrl: "",
				recordingStatus: "failed",
				recordingError: "previous graceful timeout",
				recordingSyncedAt: expiredLease,
				recordingReupAttempts: 2,
				recordingReupLeaseUntil: expiredLease,
				recordingNextRetryAt: futureRetry,
			},
		]);

		// Tick đầu: chỉ quét m-failed-crash-3 để chốt fallback nhẹ (không tải MP4); m-failed-backoff-2 còn hạn backoff nên bị bỏ qua.
		const tick1 = await runRecordingSyncCron({
			db,
			getZoomClient: () => fake.client,
			recordingStore: store,
			now: () => tNow,
		});
		expect(tick1.checked).toBe(1);
		expect(tick1.failed).toBe(1);
		expect(fake.calls.filter((c) => c.method === "download")).toHaveLength(0);
		expect(
			fake.calls
				.filter((c) => c.method === "recording")
				.map((c) => c.meetingId),
		).toEqual(["3333"]);

		const row3After = await meetingRow(classId, dateAttempt3);
		expect(row3After?.recordingStatus).toBe("failed");
		expect(row3After?.recordingUrl).toBe("https://zoom.us/rec/share/fake-3333");
		expect(row3After?.recordingError).toContain("vượt giới hạn xử lý");
		expect(row3After?.recordingReupLeaseUntil).toBeNull();
		expect(row3After?.recordingNextRetryAt).toBeNull();

		const row2StillWaiting = await meetingRow(classId, dateAttempt2);
		expect(row2StillWaiting?.recordingNextRetryAt?.toISOString()).toBe(
			futureRetry.toISOString(),
		);

		// Tick tiếp theo ngay sau đó: không poll lại m-failed-crash-3 nữa và vẫn tôn trọng backoff của m-failed-backoff-2.
		fake.calls.length = 0;
		const tick2 = await runRecordingSyncCron({
			db,
			getZoomClient: () => fake.client,
			recordingStore: store,
			now: () => new Date("2026-11-19T12:10:00Z"),
		});
		expect(tick2.checked).toBe(0);
		expect(fake.calls).toHaveLength(0);
	});

	test("dòng recovery ở attempts=3 giữ lease đã hết hạn để thử lại sau 1h nếu getRecording() lỗi thoáng qua", async () => {
		const fake = createFakeZoom();
		fake.setRecordingReady(true);
		const store = createMemoryRecordingStore();
		let failGetRecording = true;
		const flakyClient: ZoomClient = {
			...fake.client,
			async getRecording(meetingId) {
				if (failGetRecording) {
					fake.calls.push({ method: "recording", meetingId });
					throw new ZoomIntegrationError(
						ZOOM_ERROR_CODES.API_ERROR,
						"Zoom 502 transient",
						502,
					);
				}
				return fake.client.getRecording(meetingId);
			},
		};
		const app = createApp(flakyClient, { recordingStore: store });
		const classId = await createManualOnlineClass(
			app,
			"Attempt 3 Transient Error",
		);
		const date = "2026-11-18";
		await addManualSession(
			app,
			classId,
			date,
			`https://example.com/${date}`,
			"10:00",
			60,
		);
		const expiredLease = new Date("2026-11-19T11:55:00Z");
		await db.insert(schema.classSessionMeeting).values({
			id: "m-recovery-transient",
			orgId: "org-1",
			classId,
			date,
			joinUrl: `${ZOOM_JOIN_PREFIX}7777`,
			zoomMeetingId: "7777",
			recordingUrl: "",
			recordingStatus: "failed",
			recordingSyncedAt: expiredLease,
			recordingReupAttempts: 3,
			recordingReupLeaseUntil: expiredLease,
			recordingNextRetryAt: expiredLease,
		});

		// Lượt recovery lúc 12:00Z gặp 502 tạm thời -> giữ lease đã hết hạn & hẹn thử lại lúc 13:00Z.
		const tick1 = await runRecordingSyncCron({
			db,
			getZoomClient: () => flakyClient,
			recordingStore: store,
			now: () => new Date("2026-11-19T12:00:00Z"),
		});
		expect(tick1.checked).toBe(1);
		expect(tick1.failed).toBe(1);
		const afterErr = await meetingRow(classId, date);
		expect(afterErr?.recordingStatus).toBe("failed");
		expect(afterErr?.recordingReupAttempts).toBe(3);
		expect(afterErr?.recordingReupLeaseUntil?.toISOString()).toBe(
			expiredLease.toISOString(),
		);
		expect(afterErr?.recordingNextRetryAt?.toISOString()).toBe(
			"2026-11-19T13:00:00.000Z",
		);

		// Lúc 12:20Z vẫn trong cooldown 1h -> cron bỏ qua.
		fake.calls.length = 0;
		const tickCooldown = await runRecordingSyncCron({
			db,
			getZoomClient: () => flakyClient,
			recordingStore: store,
			now: () => new Date("2026-11-19T12:20:00Z"),
		});
		expect(tickCooldown.checked).toBe(0);

		// Sau 1h (13:10Z) Zoom hết lỗi -> recovery thành công sang fallback Zoom URL và xoá sạch lease/nextRetryAt.
		failGetRecording = false;
		const tickRecover = await runRecordingSyncCron({
			db,
			getZoomClient: () => flakyClient,
			recordingStore: store,
			now: () => new Date("2026-11-19T13:10:00Z"),
		});
		expect(tickRecover.checked).toBe(1);
		expect(tickRecover.failed).toBe(1);
		expect(fake.calls.some((c) => c.method === "download")).toBe(false);
		const afterRecover = await meetingRow(classId, date);
		expect(afterRecover?.recordingUrl).toBe(
			"https://zoom.us/rec/share/fake-7777",
		);
		expect(afterRecover?.recordingReupLeaseUntil).toBeNull();
		expect(afterRecover?.recordingNextRetryAt).toBeNull();

		// Lượt sau nữa không poll lại nữa.
		fake.calls.length = 0;
		const tickDone = await runRecordingSyncCron({
			db,
			getZoomClient: () => flakyClient,
			recordingStore: store,
			now: () => new Date("2026-11-19T13:20:00Z"),
		});
		expect(tickDone.checked).toBe(0);
	});
});

describe("Backoff & giới hạn retry Zoom Trash (#1004)", () => {
	test("lỗi Zoom Trash vĩnh viễn (403, 400/4711, 401/104) dừng cron ngay ở lần 1 nhưng POST /recording/sync thủ công vẫn thử lại được", async () => {
		const permanentCases = [
			{
				label: "HTTP 403",
				err: new ZoomIntegrationError(
					ZOOM_ERROR_CODES.API_ERROR,
					"Forbidden",
					502,
					{
						upstreamStatus: 403,
					},
				),
			},
			{
				label: "Zoom code 4711",
				err: new ZoomIntegrationError(
					ZOOM_ERROR_CODES.API_ERROR,
					"Missing scope",
					502,
					{
						upstreamStatus: 400,
						zoomCode: 4711,
					},
				),
			},
			{
				label: "Zoom code 104",
				err: new ZoomIntegrationError(
					ZOOM_ERROR_CODES.API_ERROR,
					"Missing scopes",
					502,
					{
						upstreamStatus: 401,
						zoomCode: 104,
					},
				),
			},
		];

		for (const [idx, tc] of permanentCases.entries()) {
			const fake = createFakeZoom();
			fake.setRecordingReady(true);
			fake.setTrashError(tc.err);
			const store = createMemoryRecordingStore();
			const t0 = new Date("2026-11-18T05:00:00Z");
			let now = t0;
			const app = createApp(fake.client, {
				recordingStore: store,
				now: () => now,
			});
			const classId = await createManualOnlineClass(app, `Perm ${tc.label}`);
			const date = `2026-11-1${idx + 1}`;
			await addManualSession(app, classId, date, "", "10:00", 60);

			const syncPath = `/api/classes/${classId}/sessions/${date}/recording/sync`;
			const first = await app.request(syncPath, {
				method: "POST",
				headers: TEACHER_HEADERS,
				body: "{}",
			});
			expect(first.status).toBe(200);
			expect(await first.json()).toMatchObject({
				status: "ready",
				recordingZoomTrashStatus: "failed",
			});

			const row1 = await meetingRow(classId, date);
			expect(row1?.recordingZoomTrashAttempts).toBe(1);
			expect(row1?.recordingZoomTrashNextRetryAt).toBeNull();

			// Các lượt cron ở +2h, +24h, +48h không được gọi lại Trash.
			fake.calls.length = 0;
			for (const hours of [2, 24, 48]) {
				const cronRes = await runRecordingSyncCron({
					db,
					getZoomClient: () => fake.client,
					recordingStore: store,
					now: () => new Date(t0.getTime() + hours * 3600_000),
				});
				expect(cronRes.trashed).toBe(0);
			}
			expect(fake.calls.filter((c) => c.method === "trash")).toHaveLength(0);

			// Bấm tay khi vẫn lỗi vĩnh viễn -> tăng attempts=2, vẫn nextRetryAt=null, cron vẫn im.
			now = new Date(t0.getTime() + 49 * 3600_000);
			const manualStillFail = await app.request(syncPath, {
				method: "POST",
				headers: TEACHER_HEADERS,
				body: "{}",
			});
			expect(manualStillFail.status).toBe(200);
			expect(await manualStillFail.json()).toMatchObject({
				recordingZoomTrashStatus: "failed",
			});
			const row2 = await meetingRow(classId, date);
			expect(row2?.recordingZoomTrashAttempts).toBe(2);
			expect(row2?.recordingZoomTrashNextRetryAt).toBeNull();

			fake.calls.length = 0;
			await runRecordingSyncCron({
				db,
				getZoomClient: () => fake.client,
				recordingStore: store,
				now: () => new Date(t0.getTime() + 52 * 3600_000),
			});
			expect(fake.calls.filter((c) => c.method === "trash")).toHaveLength(0);

			// Sau khi cấp scope, bấm tay phục hồi thành công.
			fake.setTrashError(null);
			now = new Date(t0.getTime() + 53 * 3600_000);
			const manualFixed = await app.request(syncPath, {
				method: "POST",
				headers: TEACHER_HEADERS,
				body: "{}",
			});
			expect(manualFixed.status).toBe(200);
			expect(await manualFixed.json()).toMatchObject({
				recordingZoomTrashStatus: "trashed",
			});
			const row3 = await meetingRow(classId, date);
			expect(row3?.recordingZoomTrashStatus).toBe("trashed");
			expect(row3?.recordingZoomTrashAttempts).toBe(3);
			expect(row3?.recordingZoomTrashNextRetryAt).toBeNull();
		}
	});

	test("lỗi Zoom Trash tạm thời dùng exponential backoff 1h→24h và dừng hẳn ở lần thứ 8", async () => {
		const fake = createFakeZoom();
		fake.setRecordingReady(true);
		fake.setTrashError(
			new ZoomIntegrationError(ZOOM_ERROR_CODES.API_ERROR, "Zoom 503", 502, {
				upstreamStatus: 503,
			}),
		);
		const store = createMemoryRecordingStore();
		const t0Ms = Date.parse("2026-11-18T00:00:00Z");
		const app = createApp(fake.client, {
			recordingStore: store,
			now: () => new Date(t0Ms),
		});
		const classId = await createManualOnlineClass(app, "Trash Backoff");
		const date = "2026-11-18";
		await addManualSession(app, classId, date, "", "10:00", 60);

		await app.request(
			`/api/classes/${classId}/sessions/${date}/recording/sync`,
			{
				method: "POST",
				headers: TEACHER_HEADERS,
				body: "{}",
			},
		);

		let row = await meetingRow(classId, date);
		expect(row?.recordingZoomTrashAttempts).toBe(1);
		expect(row?.recordingZoomTrashNextRetryAt?.getTime()).toBe(
			t0Ms + 1 * 3600_000,
		);

		const expectedDelaysHours = [1, 2, 4, 8, 16, 24, 24];
		let cursorMs = t0Ms;
		for (let i = 0; i < expectedDelaysHours.length; i += 1) {
			const waitHours = expectedDelaysHours[i] ?? 24;
			const dueMs = cursorMs + waitHours * 3600_000;

			// Trước hạn 1 phút: cron bỏ qua.
			fake.calls.length = 0;
			await runRecordingSyncCron({
				db,
				getZoomClient: () => fake.client,
				recordingStore: store,
				now: () => new Date(dueMs - 60_000),
			});
			expect(fake.calls.filter((c) => c.method === "trash")).toHaveLength(0);

			// Đúng hạn: cron thử lại 1 lần.
			await runRecordingSyncCron({
				db,
				getZoomClient: () => fake.client,
				recordingStore: store,
				now: () => new Date(dueMs),
			});
			expect(fake.calls.filter((c) => c.method === "trash")).toHaveLength(1);
			cursorMs = dueMs;

			row = await meetingRow(classId, date);
			expect(row?.recordingZoomTrashAttempts).toBe(i + 2);
			if (i < expectedDelaysHours.length - 1) {
				const nextWaitHours = expectedDelaysHours[i + 1] ?? 24;
				expect(row?.recordingZoomTrashNextRetryAt?.getTime()).toBe(
					cursorMs + nextWaitHours * 3600_000,
				);
			} else {
				// Lần thứ 8 là trần cuối -> nextRetryAt = null.
				expect(row?.recordingZoomTrashNextRetryAt).toBeNull();
			}
		}

		// Sau khi chạm attempts=8: +48h vẫn trong 7 ngày nhưng không gọi thêm lần nào.
		fake.calls.length = 0;
		await runRecordingSyncCron({
			db,
			getZoomClient: () => fake.client,
			recordingStore: store,
			now: () => new Date(cursorMs + 48 * 3600_000),
		});
		expect(fake.calls.filter((c) => c.method === "trash")).toHaveLength(0);
	});

	test("trần cửa sổ 7 ngày (kèm fallback recordingExpiresAt khi uploadedAt null và dual-null anchors) dừng retry đúng hạn", async () => {
		const fake = createFakeZoom();
		fake.setRecordingReady(true);
		fake.setTrashError(
			new ZoomIntegrationError(ZOOM_ERROR_CODES.API_ERROR, "Zoom 500", 502, {
				upstreamStatus: 500,
			}),
		);
		const store = createMemoryRecordingStore();
		const guardedStore: RecordingStore = {
			...store,
			async delete(key) {
				if (key === "org-1/c/2026-11-15/v.mp4") {
					throw new Error("Simulated R2 delete error");
				}
				return store.delete(key);
			},
		};
		const app = createApp(fake.client, { recordingStore: guardedStore });
		const classId = await createManualOnlineClass(app, "Trash 7d Window");
		const nowMs = Date.parse("2026-11-25T12:00:00Z");
		const dayMs = 24 * 3600_000;

		for (const d of ["2026-11-18", "2026-11-17", "2026-11-16", "2026-11-15"]) {
			await addManualSession(
				app,
				classId,
				d,
				`https://example.com/${d}`,
				"10:00",
				60,
			);
		}

		await db.insert(schema.classSessionMeeting).values([
			{
				// Uploaded 6d 20h trước, attempt=3 (next delay = 4h -> chạm đúng mốc 7d => nextRetryAt phải = null).
				id: "m-near-7d",
				orgId: "org-1",
				classId,
				date: "2026-11-18",
				joinUrl: `${ZOOM_JOIN_PREFIX}101`,
				zoomMeetingId: "101",
				recordingStorageKey: "org-1/c/2026-11-18/v.mp4",
				recordingStatus: "ready",
				recordingUploadedAt: new Date(nowMs - (7 * dayMs - 4 * 3600_000)),
				recordingExpiresAt: new Date(nowMs + 83 * dayMs),
				recordingZoomTrashStatus: "failed",
				recordingZoomTrashAttempts: 2,
				recordingZoomTrashNextRetryAt: new Date(nowMs),
			},
			{
				// uploadedAt = null, expiresAt = now + 80d (suy ra uploaded 10d trước > 7d) -> bỏ qua ngay.
				id: "m-fallback-anchor-expired-window",
				orgId: "org-1",
				classId,
				date: "2026-11-17",
				joinUrl: `${ZOOM_JOIN_PREFIX}102`,
				zoomMeetingId: "102",
				recordingStorageKey: "org-1/c/2026-11-17/v.mp4",
				recordingStatus: "ready",
				recordingUploadedAt: null,
				recordingExpiresAt: new Date(nowMs + 80 * dayMs),
				recordingZoomTrashStatus: "failed",
				recordingZoomTrashAttempts: 1,
				recordingZoomTrashNextRetryAt: new Date(nowMs),
			},
			{
				// Cả uploadedAt lẫn expiresAt đều null -> không áp trần 7d, vẫn thử theo attempts.
				id: "m-dual-null-anchor",
				orgId: "org-1",
				classId,
				date: "2026-11-16",
				joinUrl: `${ZOOM_JOIN_PREFIX}103`,
				zoomMeetingId: "103",
				recordingStorageKey: "org-1/c/2026-11-16/v.mp4",
				recordingStatus: "ready",
				recordingUploadedAt: null,
				recordingExpiresAt: null,
				recordingZoomTrashStatus: "failed",
				recordingZoomTrashAttempts: 1,
				recordingZoomTrashNextRetryAt: new Date(nowMs),
			},
			{
				// R2 đã quá hạn 90 ngày nhưng còn storageKey (delete R2 lỗi) -> không được cron Trash gọi.
				id: "m-expired-r2",
				orgId: "org-1",
				classId,
				date: "2026-11-15",
				joinUrl: `${ZOOM_JOIN_PREFIX}104`,
				zoomMeetingId: "104",
				recordingStorageKey: "org-1/c/2026-11-15/v.mp4",
				recordingStatus: "ready",
				recordingUploadedAt: new Date(nowMs - 2 * dayMs),
				recordingExpiresAt: new Date(nowMs - 1000),
				recordingZoomTrashStatus: "pending",
			},
		]);

		await runRecordingSyncCron({
			db,
			getZoomClient: () => fake.client,
			recordingStore: guardedStore,
			now: () => new Date(nowMs),
		});

		const trashedTargets = fake.calls
			.filter((c) => c.method === "trash")
			.map((c) => c.meetingId)
			.sort();
		expect(trashedTargets).toEqual(["101", "103"]);

		const near7d = await meetingRow(classId, "2026-11-18");
		expect(near7d?.recordingZoomTrashAttempts).toBe(3);
		expect(near7d?.recordingZoomTrashNextRetryAt).toBeNull();

		const dualNull = await meetingRow(classId, "2026-11-16");
		expect(dualNull?.recordingZoomTrashAttempts).toBe(2);
		expect(dualNull?.recordingZoomTrashNextRetryAt?.getTime()).toBe(
			nowMs + 2 * 3600_000,
		);
	});

	test("429 RATE_LIMITED đẩy backoff, ngắt vòng Trash và skip Trash ở Bước 2 cùng tick", async () => {
		const fake = createFakeZoom();
		fake.setRecordingReady(true);
		fake.setTrashError(
			new ZoomIntegrationError(
				ZOOM_ERROR_CODES.RATE_LIMITED,
				"Too many requests",
				429,
				{ upstreamStatus: 429 },
			),
		);
		const store = createMemoryRecordingStore();
		const app = createApp(fake.client, { recordingStore: store });
		const classId = await createManualOnlineClass(app, "Trash 429");
		const nowMs = Date.parse("2026-11-25T12:00:00Z");

		for (const d of ["2026-11-23", "2026-11-24", "2026-11-25"]) {
			await addManualSession(
				app,
				classId,
				d,
				`https://example.com/${d}`,
				"08:00",
				60,
			);
		}
		await db.insert(schema.classSessionMeeting).values([
			{
				id: "m-429-1",
				orgId: "org-1",
				classId,
				date: "2026-11-23",
				joinUrl: `${ZOOM_JOIN_PREFIX}4291`,
				zoomMeetingId: "4291",
				recordingStorageKey: "org-1/c/2026-11-23/v.mp4",
				recordingUploadedAt: new Date(nowMs - 2 * 3600_000),
				recordingExpiresAt: new Date(nowMs + 89 * 24 * 3600_000),
				recordingStatus: "ready",
				recordingZoomTrashStatus: "pending",
				recordingSyncedAt: new Date(nowMs - 2 * 3600_000),
			},
			{
				id: "m-429-2",
				orgId: "org-1",
				classId,
				date: "2026-11-24",
				joinUrl: `${ZOOM_JOIN_PREFIX}4292`,
				zoomMeetingId: "4292",
				recordingStorageKey: "org-1/c/2026-11-24/v.mp4",
				recordingUploadedAt: new Date(nowMs - 3600_000),
				recordingExpiresAt: new Date(nowMs + 89 * 24 * 3600_000),
				recordingStatus: "ready",
				recordingZoomTrashStatus: "pending",
				recordingSyncedAt: new Date(nowMs - 3600_000),
			},
			{
				id: "m-429-step2",
				orgId: "org-1",
				classId,
				date: "2026-11-25",
				joinUrl: `${ZOOM_JOIN_PREFIX}4293`,
				zoomMeetingId: "4293",
				recordingStatus: "pending",
				recordingUrl: "",
			},
		]);

		const cronRes = await runRecordingSyncCron({
			db,
			getZoomClient: () => fake.client,
			recordingStore: store,
			now: () => new Date(nowMs),
		});
		expect(cronRes.updated).toBe(1);
		expect(cronRes.trashed).toBe(0);
		// Chỉ gọi Trash đúng 1 lần trên m-429-1; m-429-2 và m-429-step2 không bị bắn thêm DELETE.
		expect(fake.calls.filter((c) => c.method === "trash")).toHaveLength(1);
		expect(
			(await meetingRow(classId, "2026-11-23"))?.recordingZoomTrashAttempts,
		).toBe(1);
		expect(
			(
				await meetingRow(classId, "2026-11-23")
			)?.recordingZoomTrashNextRetryAt?.getTime(),
		).toBe(nowMs + 3600_000);
		expect(
			(await meetingRow(classId, "2026-11-24"))?.recordingZoomTrashStatus,
		).toBe("pending");
		expect((await meetingRow(classId, "2026-11-25"))?.recordingStatus).toBe(
			"ready",
		);
		expect(
			(await meetingRow(classId, "2026-11-25"))?.recordingZoomTrashStatus,
		).toBe("pending");
	});

	test("ưu tiên pending trước failed và xử lý đúng dòng legacy pre-migration (attempts=0, nextRetryAt=null)", async () => {
		const fake = createFakeZoom();
		fake.setRecordingReady(true);
		const store = createMemoryRecordingStore();
		const app = createApp(fake.client, { recordingStore: store });
		const classId = await createManualOnlineClass(app, "Priority & Legacy");
		const nowMs = Date.parse("2026-11-25T12:00:00Z");
		const dayMs = 24 * 3600_000;

		const rowsToInsert: Array<typeof schema.classSessionMeeting.$inferInsert> =
			[];
		// 10 dòng failed cũ đến hạn -> nếu không ưu tiên pending sẽ chiếm hết limit 10.
		for (let i = 1; i <= 10; i += 1) {
			const d = `2026-11-${String(i).padStart(2, "0")}`;
			await addManualSession(
				app,
				classId,
				d,
				`https://example.com/${d}`,
				"10:00",
				60,
			);
			rowsToInsert.push({
				id: `m-fail-${i}`,
				orgId: "org-1",
				classId,
				date: d,
				joinUrl: `${ZOOM_JOIN_PREFIX}90${i}`,
				zoomMeetingId: `90${i}`,
				recordingStorageKey: `org-1/c/${d}/v.mp4`,
				recordingUploadedAt: new Date(nowMs - dayMs),
				recordingExpiresAt: new Date(nowMs + 89 * dayMs),
				recordingStatus: "ready",
				recordingZoomTrashStatus: "failed",
				recordingZoomTrashAttempts: 1,
				recordingZoomTrashNextRetryAt: new Date(nowMs - 60_000 * (20 - i)),
				recordingSyncedAt: new Date(nowMs - 3600_000 * (20 - i)),
			});
		}
		// 1 dòng pending mới nhất.
		await addManualSession(
			app,
			classId,
			"2026-11-25",
			"https://example.com/2026-11-25",
			"10:00",
			60,
		);
		rowsToInsert.push({
			id: "m-pending-fresh",
			orgId: "org-1",
			classId,
			date: "2026-11-25",
			joinUrl: `${ZOOM_JOIN_PREFIX}9999`,
			zoomMeetingId: "9999",
			recordingStorageKey: "org-1/c/2026-11-25/v.mp4",
			recordingUploadedAt: new Date(nowMs - 60_000),
			recordingExpiresAt: new Date(nowMs + 90 * dayMs),
			recordingStatus: "ready",
			recordingZoomTrashStatus: "pending",
			recordingSyncedAt: new Date(nowMs - 60_000),
		});
		// 1 dòng legacy > 7 ngày (attempts=0, nextRetryAt=null) -> phải bị bỏ qua luôn.
		await addManualSession(
			app,
			classId,
			"2026-11-20",
			"https://example.com/2026-11-20",
			"10:00",
			60,
		);
		rowsToInsert.push({
			id: "m-legacy-old",
			orgId: "org-1",
			classId,
			date: "2026-11-20",
			joinUrl: `${ZOOM_JOIN_PREFIX}8888`,
			zoomMeetingId: "8888",
			recordingStorageKey: "org-1/c/2026-11-20/v.mp4",
			recordingUploadedAt: new Date(nowMs - 40 * dayMs),
			recordingExpiresAt: new Date(nowMs + 50 * dayMs),
			recordingStatus: "ready",
			recordingZoomTrashStatus: "failed",
			recordingZoomTrashAttempts: 0,
			recordingZoomTrashNextRetryAt: null,
			recordingSyncedAt: new Date(nowMs - 30 * dayMs),
		});
		await db.insert(schema.classSessionMeeting).values(rowsToInsert);

		const tick1 = await runRecordingSyncCron({
			db,
			getZoomClient: () => fake.client,
			recordingStore: store,
			now: () => new Date(nowMs),
		});
		expect(tick1.trashed).toBe(10);
		expect(
			(await meetingRow(classId, "2026-11-25"))?.recordingZoomTrashStatus,
		).toBe("trashed");
		expect(fake.calls.some((c) => c.meetingId === "8888")).toBe(false);

		// Dọn dòng legacy < 7 ngày ở lần riêng gặp 403 -> chuyển attempts=1, nextRetryAt=null.
		fake.calls.length = 0;
		fake.setTrashError(
			new ZoomIntegrationError(ZOOM_ERROR_CODES.API_ERROR, "Forbidden", 502, {
				upstreamStatus: 403,
			}),
		);
		await addManualSession(
			app,
			classId,
			"2026-11-24",
			"https://example.com/2026-11-24",
			"10:00",
			60,
		);
		await db.insert(schema.classSessionMeeting).values({
			id: "m-legacy-recent",
			orgId: "org-1",
			classId,
			date: "2026-11-24",
			joinUrl: `${ZOOM_JOIN_PREFIX}7776`,
			zoomMeetingId: "7776",
			recordingStorageKey: "org-1/c/2026-11-24/v.mp4",
			recordingUploadedAt: new Date(nowMs - 2 * 3600_000),
			recordingExpiresAt: new Date(nowMs + 89 * dayMs),
			recordingStatus: "ready",
			recordingZoomTrashStatus: "failed",
			recordingZoomTrashAttempts: 0,
			recordingZoomTrashNextRetryAt: null,
			recordingSyncedAt: new Date(nowMs - 2 * 3600_000),
		});
		await runRecordingSyncCron({
			db,
			getZoomClient: () => fake.client,
			recordingStore: store,
			now: () => new Date(nowMs),
		});
		const legacyRecent = await meetingRow(classId, "2026-11-24");
		expect(legacyRecent?.recordingZoomTrashAttempts).toBe(1);
		expect(legacyRecent?.recordingZoomTrashNextRetryAt).toBeNull();
	});

	test("CAS race trên attempts + reset/dọn state qua expire, re-upload, manual override và detach", async () => {
		const fake = createFakeZoom();
		fake.setRecordingReady(true);
		const store = createMemoryRecordingStore();
		const nowMs = Date.parse("2026-11-25T12:00:00Z");
		const app = createApp(fake.client, {
			recordingStore: store,
			now: () => new Date(nowMs),
		});
		const classId = await createManualOnlineClass(app, "CAS & Lifecycle");

		// 1. CAS race: luồng cron chậm lỗi transient không ghi đè state mới hơn từ luồng nhanh (perm/trashed).
		const raceDate = "2026-11-25";
		await addManualSession(
			app,
			classId,
			raceDate,
			`https://example.com/${raceDate}`,
			"10:00",
			60,
		);
		await db.insert(schema.classSessionMeeting).values({
			id: "m-trash-race",
			orgId: "org-1",
			classId,
			date: raceDate,
			joinUrl: `${ZOOM_JOIN_PREFIX}5551`,
			zoomMeetingId: "5551",
			recordingStorageKey: "org-1/c/2026-11-25/v.mp4",
			recordingUploadedAt: new Date(nowMs - 2 * 3600_000),
			recordingExpiresAt: new Date(nowMs + 89 * 24 * 3600_000),
			recordingStatus: "ready",
			recordingZoomTrashStatus: "failed",
			recordingZoomTrashAttempts: 1,
			recordingZoomTrashNextRetryAt: new Date(nowMs),
		});
		const racingClient: ZoomClient = {
			...fake.client,
			async trashRecording() {
				// Trong lúc Zoom call đang chạy, luồng nhanh đã dừng vĩnh viễn ở attempts=2, nextRetryAt=null.
				await db
					.update(schema.classSessionMeeting)
					.set({
						recordingZoomTrashStatus: "failed",
						recordingZoomTrashAttempts: 2,
						recordingZoomTrashNextRetryAt: null,
					})
					.where(eq(schema.classSessionMeeting.id, "m-trash-race"));
				throw new ZoomIntegrationError(
					ZOOM_ERROR_CODES.API_ERROR,
					"Slow 503",
					502,
					{ upstreamStatus: 503 },
				);
			},
		};
		await runRecordingSyncCron({
			db,
			getZoomClient: () => racingClient,
			recordingStore: store,
			now: () => new Date(nowMs),
		});
		const raceAfter = await meetingRow(classId, raceDate);
		expect(raceAfter?.recordingZoomTrashAttempts).toBe(2);
		expect(raceAfter?.recordingZoomTrashNextRetryAt).toBeNull();

		// 2. Expiry & soft-detach (edit + cancel) dọn recordingZoomTrashNextRetryAt = null.
		const dExp = "2026-11-20";
		const dDetachEdit = "2026-11-21";
		const dDetachCancel = "2026-11-22";
		for (const d of [dExp, dDetachEdit, dDetachCancel]) {
			await addManualSession(
				app,
				classId,
				d,
				`https://example.com/${d}`,
				"10:00",
				60,
			);
		}
		await db.insert(schema.classSessionMeeting).values([
			{
				id: "m-lc-exp",
				orgId: "org-1",
				classId,
				date: dExp,
				joinUrl: `${ZOOM_JOIN_PREFIX}601`,
				zoomMeetingId: "601",
				recordingStorageKey: "org-1/c/2026-11-20/v.mp4",
				recordingUploadedAt: new Date(nowMs - 91 * 24 * 3600_000),
				recordingExpiresAt: new Date(nowMs - 1000),
				recordingStatus: "ready",
				recordingZoomTrashStatus: "failed",
				recordingZoomTrashAttempts: 3,
				recordingZoomTrashNextRetryAt: new Date(nowMs + 3600_000),
			},
			{
				id: "m-lc-edit",
				orgId: "org-1",
				classId,
				date: dDetachEdit,
				joinUrl: `${ZOOM_JOIN_PREFIX}602`,
				zoomMeetingId: "602",
				recordingStatus: "ready",
				recordingZoomTrashStatus: "failed",
				recordingZoomTrashAttempts: 2,
				recordingZoomTrashNextRetryAt: new Date(nowMs + 3600_000),
			},
			{
				id: "m-lc-cancel",
				orgId: "org-1",
				classId,
				date: dDetachCancel,
				joinUrl: `${ZOOM_JOIN_PREFIX}603`,
				zoomMeetingId: "603",
				recordingStatus: "ready",
				recordingZoomTrashStatus: "failed",
				recordingZoomTrashAttempts: 2,
				recordingZoomTrashNextRetryAt: new Date(nowMs + 3600_000),
			},
		]);

		await runRecordingExpiryCron({
			db,
			recordingStore: store,
			now: () => new Date(nowMs),
		});
		expect(
			(await meetingRow(classId, dExp))?.recordingZoomTrashNextRetryAt,
		).toBeNull();

		await syncZoomOnSessionEdit(
			{ db, getZoomClient: () => fake.client, now: () => new Date(nowMs) },
			{
				orgId: "org-1",
				classId,
				oldDateISO: dDetachEdit,
				newDateISO: dDetachEdit,
				zoom: "https://example.com/custom",
			},
		);
		expect(
			(await meetingRow(classId, dDetachEdit))?.recordingZoomTrashNextRetryAt,
		).toBeNull();

		await syncZoomOnSessionCancelOrDelete(
			{ db, getZoomClient: () => fake.client, now: () => new Date(nowMs) },
			{ orgId: "org-1", classId, dateISO: dDetachCancel },
		);
		expect(
			(await meetingRow(classId, dDetachCancel))?.recordingZoomTrashNextRetryAt,
		).toBeNull();

		// 3. Re-upload mới sau expiry reset attempts về 0 trước khi gọi tryTrashZoomRecording (trashed -> attempts=1).
		const dReup = "2026-11-23";
		await addManualSession(
			app,
			classId,
			dReup,
			`https://example.com/${dReup}`,
			"10:00",
			60,
		);
		await db.insert(schema.classSessionMeeting).values({
			id: "m-lc-reup",
			orgId: "org-1",
			classId,
			date: dReup,
			joinUrl: `${ZOOM_JOIN_PREFIX}604`,
			zoomMeetingId: "604",
			recordingStorageKey: "org-1/c/2026-11-23/old.mp4",
			recordingUploadedAt: new Date(nowMs - 91 * 24 * 3600_000),
			recordingExpiresAt: new Date(nowMs - 1000),
			recordingStatus: "ready",
			recordingZoomTrashStatus: "failed",
			recordingZoomTrashAttempts: 5,
			recordingZoomTrashNextRetryAt: new Date(nowMs + 3600_000),
		});
		const reupRes = await app.request(
			`/api/classes/${classId}/sessions/${dReup}/recording/sync`,
			{ method: "POST", headers: TEACHER_HEADERS, body: "{}" },
		);
		expect(reupRes.status).toBe(200);
		const reupAfter = await meetingRow(classId, dReup);
		expect(reupAfter?.recordingZoomTrashStatus).toBe("trashed");
		expect(reupAfter?.recordingZoomTrashAttempts).toBe(1);
		expect(reupAfter?.recordingZoomTrashNextRetryAt).toBeNull();

		// 4. updateSessionRecordingManual reset recordingZoomTrashAttempts=0 & recordingZoomTrashNextRetryAt=null.
		const dManual = "2026-11-19";
		await addManualSession(
			app,
			classId,
			dManual,
			`https://example.com/${dManual}`,
			"10:00",
			60,
		);
		await db.insert(schema.classSessionMeeting).values({
			id: "m-lc-manual",
			orgId: "org-1",
			classId,
			date: dManual,
			joinUrl: `${ZOOM_JOIN_PREFIX}605`,
			zoomMeetingId: "605",
			recordingStorageKey: "org-1/c/2026-11-19/expired.mp4",
			recordingUploadedAt: new Date(nowMs - 91 * 24 * 3600_000),
			recordingExpiresAt: new Date(nowMs - 1000),
			recordingStatus: "ready",
			recordingZoomTrashStatus: "failed",
			recordingZoomTrashAttempts: 4,
			recordingZoomTrashNextRetryAt: new Date(nowMs + 3600_000),
		});
		await updateSessionRecordingManual(
			db,
			{
				orgId: "org-1",
				classId,
				dateISO: dManual,
				recordingUrl: "https://example.com/manual-rec",
			},
			{ recordingStore: store, now: () => new Date(nowMs) },
		);
		const manualAfter = await meetingRow(classId, dManual);
		expect(manualAfter?.recordingZoomTrashStatus).toBe("none");
		expect(manualAfter?.recordingZoomTrashAttempts).toBe(0);
		expect(manualAfter?.recordingZoomTrashNextRetryAt).toBeNull();
	});

	test("saveClaimedMeeting khi re-attach meeting mới sau soft-detach reset trash state cũ và không trash nhầm meeting mới", async () => {
		const fake = createFakeZoom();
		const store = createMemoryRecordingStore();
		const app = createApp(fake.client, { recordingStore: store });
		const classId = await createManualOnlineClass(app, "Reattach Reset");
		const d = "2026-11-28";
		const nowMs = Date.parse("2026-11-30T00:00:00Z");
		await addManualSession(
			app,
			classId,
			d,
			`https://example.com/${d}`,
			"10:00",
			60,
		);
		await db.insert(schema.classSessionMeeting).values({
			id: "m-reattach-reset",
			orgId: "org-1",
			classId,
			date: d,
			joinUrl: "",
			zoomMeetingId: null,
			recordingStorageKey: "org-1/c/2026-11-28/old-r2.mp4",
			recordingUploadedAt: new Date(nowMs - 3600_000),
			recordingExpiresAt: new Date(nowMs + 89 * 24 * 3600_000),
			recordingStatus: "ready",
			recordingZoomTrashStatus: "failed",
			recordingZoomTrashAttempts: 2,
			recordingZoomTrashNextRetryAt: new Date(nowMs + 3600_000),
		});

		const created = await ensureSessionMeeting(
			{
				db,
				getZoomClient: () => fake.client,
				now: () => new Date(nowMs),
			},
			{ orgId: "org-1", classId, dateISO: d },
		);
		expect(created.zoomMeetingId).toBeTruthy();

		const rowAfterAttach = await meetingRow(classId, d);
		expect(rowAfterAttach?.zoomMeetingId).toBe(created.zoomMeetingId);
		expect(rowAfterAttach?.recordingStatus).toBe("ready");
		expect(rowAfterAttach?.recordingZoomTrashStatus).toBe("none");
		expect(rowAfterAttach?.recordingZoomTrashAttempts).toBe(0);
		expect(rowAfterAttach?.recordingZoomTrashNextRetryAt).toBeNull();

		const cronRes = await runRecordingSyncCron({
			db,
			getZoomClient: () => fake.client,
			recordingStore: store,
			now: () => new Date(nowMs + 2 * 3600_000),
		});
		expect(cronRes.trashed).toBe(0);
		expect(fake.calls.filter((c) => c.method === "trash")).toHaveLength(0);
	});
});

describe("Cô lập cron recording theo classId", () => {
	async function seedClassWithSessionAndMeeting(input: {
		id: string;
		name: string;
		date: string;
		time?: string;
		dur?: number;
		zoomMeetingId?: string;
		recordingStatus?: string;
		recordingStorageKey?: string | null;
		recordingUploadedAt?: Date | null;
		recordingExpiresAt?: Date | null;
		recordingZoomTrashStatus?: string;
	}) {
		await db.insert(schema.classTable).values({
			id: input.id,
			orgId: "org-1",
			name: input.name,
			mode: "Online",
			schedulingMode: "manual",
		});
		await db.insert(schema.classSession).values({
			id: `cs-${input.id}-${input.date}`,
			orgId: "org-1",
			classId: input.id,
			date: input.date,
			time: input.time ?? "10:00",
			dur: input.dur ?? 60,
			topic: "Session",
			zoom: input.zoomMeetingId
				? `${ZOOM_JOIN_PREFIX}${input.zoomMeetingId}`
				: "",
		});
		await db.insert(schema.classSessionMeeting).values({
			id: `m-${input.id}-${input.date}`,
			orgId: "org-1",
			classId: input.id,
			date: input.date,
			joinUrl: input.zoomMeetingId
				? `${ZOOM_JOIN_PREFIX}${input.zoomMeetingId}`
				: "",
			zoomMeetingId: input.zoomMeetingId ?? `zm-${input.id}`,
			recordingUrl: "",
			recordingStatus: input.recordingStatus ?? "pending",
			recordingStorageKey: input.recordingStorageKey ?? null,
			recordingUploadedAt: input.recordingUploadedAt ?? null,
			recordingExpiresAt: input.recordingExpiresAt ?? null,
			recordingZoomTrashStatus: input.recordingZoomTrashStatus ?? "none",
		});
	}

	test("lọc classId vượt qua hàng đợi >30 buổi chưa kết thúc và >2 buổi đến hạn của lớp khác trong 1 lượt", async () => {
		const fake = createFakeZoom();
		fake.setRecordingReady(true);
		const store = createMemoryRecordingStore();

		for (let i = 1; i <= 31; i += 1) {
			await seedClassWithSessionAndMeeting({
				id: `decoy-future-${i}`,
				name: `Decoy Future ${i}`,
				date: "2026-11-18",
				time: "19:00",
				dur: 90,
				zoomMeetingId: `zm-future-${i}`,
			});
		}
		for (let i = 1; i <= 3; i += 1) {
			await seedClassWithSessionAndMeeting({
				id: `decoy-due-${i}`,
				name: `Decoy Due ${i}`,
				date: "2026-11-17",
				time: "10:00",
				dur: 60,
				zoomMeetingId: `zm-due-${i}`,
			});
		}
		const targetClassId = "target-starvation";
		await seedClassWithSessionAndMeeting({
			id: targetClassId,
			name: "Target Class",
			date: "2026-11-17",
			time: "10:00",
			dur: 60,
			zoomMeetingId: "zm-target",
		});

		const runAt = new Date("2026-11-18T05:00:00Z");
		const unscoped = await runRecordingSyncCron({
			db,
			getZoomClient: () => fake.client,
			recordingStore: store,
			now: () => runAt,
		});
		expect(unscoped).toEqual({
			checked: 0,
			updated: 0,
			failed: 0,
			expired: 0,
			trashed: 0,
		});
		expect(
			(await meetingRow(targetClassId, "2026-11-17"))?.recordingStorageKey,
		).toBeNull();

		const scoped = await runRecordingSyncCron(
			{
				db,
				getZoomClient: () => fake.client,
				recordingStore: store,
				now: () => runAt,
			},
			{ classId: targetClassId },
		);
		expect(scoped).toEqual({
			checked: 1,
			updated: 1,
			failed: 0,
			expired: 0,
			trashed: 1,
		});
		const targetRow = await meetingRow(targetClassId, "2026-11-17");
		expect(targetRow?.recordingStatus).toBe("ready");
		expect(targetRow?.recordingStorageKey).toBeTruthy();
		expect(targetRow?.recordingZoomTrashStatus).toBe("trashed");

		for (let i = 1; i <= 3; i += 1) {
			const decoyRow = await meetingRow(`decoy-due-${i}`, "2026-11-17");
			expect(decoyRow?.recordingStatus).toBe("pending");
			expect(decoyRow?.recordingStorageKey).toBeNull();
		}
	});

	test("lọc classId cô lập trash retry khi lớp khác có pending trash và lớp đích ghi nhiều đoạn", async () => {
		const fake = createFakeZoom();
		fake.setRecordingReady(true);
		fake.setHasMultipleSegments(true);
		const store = createMemoryRecordingStore();

		const decoyClassId = "decoy-pending-trash";
		await seedClassWithSessionAndMeeting({
			id: decoyClassId,
			name: "Decoy Trash",
			date: "2026-11-17",
			zoomMeetingId: "zm-decoy-trash",
			recordingStatus: "ready",
			recordingStorageKey: "org-1/decoy/2026-11-17/v.mp4",
			recordingUploadedAt: new Date("2026-11-17T12:00:00Z"),
			recordingExpiresAt: new Date("2027-02-15T12:00:00Z"),
			recordingZoomTrashStatus: "pending",
		});

		const targetClassId = "target-multi-seg";
		await seedClassWithSessionAndMeeting({
			id: targetClassId,
			name: "Target Multi Segment",
			date: "2026-11-17",
			time: "10:00",
			dur: 60,
			zoomMeetingId: "zm-target-multi",
		});

		const res = await runRecordingSyncCron(
			{
				db,
				getZoomClient: () => fake.client,
				recordingStore: store,
				now: () => new Date("2026-11-18T05:00:00Z"),
			},
			{ classId: targetClassId },
		);
		expect(res).toEqual({
			checked: 1,
			updated: 1,
			failed: 0,
			expired: 0,
			trashed: 0,
		});
		expect(fake.calls.filter((c) => c.method === "trash")).toHaveLength(0);
		expect(
			(await meetingRow(decoyClassId, "2026-11-17"))?.recordingZoomTrashStatus,
		).toBe("pending");
	});

	test("lọc classId cô lập dọn video hết hạn kể cả khi chưa cấu hình Zoom", async () => {
		const store = createMemoryRecordingStore();
		const decoyKey = "org-1/decoy-exp/2026-08-01/old.mp4";
		const targetKey = "org-1/target-exp/2026-08-02/old.mp4";
		const payload = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(new Uint8Array([1, 2, 3, 4]));
				controller.close();
			},
		});
		const payload2 = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(new Uint8Array([5, 6, 7, 8]));
				controller.close();
			},
		});
		await store.putStream(decoyKey, payload, { contentType: "video/mp4" });
		await store.putStream(targetKey, payload2, { contentType: "video/mp4" });

		const decoyClassId = "decoy-expiry";
		await seedClassWithSessionAndMeeting({
			id: decoyClassId,
			name: "Decoy Expiry",
			date: "2026-08-01",
			zoomMeetingId: "zm-decoy-exp",
			recordingStatus: "ready",
			recordingStorageKey: decoyKey,
			recordingUploadedAt: new Date("2026-07-03T00:00:00Z"),
			recordingExpiresAt: new Date("2026-10-01T00:00:00Z"),
			recordingZoomTrashStatus: "trashed",
		});

		const targetClassId = "target-expiry";
		await seedClassWithSessionAndMeeting({
			id: targetClassId,
			name: "Target Expiry",
			date: "2026-08-02",
			zoomMeetingId: "zm-target-exp",
			recordingStatus: "ready",
			recordingStorageKey: targetKey,
			recordingUploadedAt: new Date("2026-08-01T15:00:00Z"),
			recordingExpiresAt: new Date("2026-10-30T15:00:00Z"),
			recordingZoomTrashStatus: "trashed",
		});

		const checkAt = new Date("2026-11-26T00:00:00Z");
		const syncRes = await runRecordingSyncCron(
			{ db, recordingStore: store, now: () => checkAt },
			{ classId: targetClassId },
		);
		expect(syncRes).toEqual({
			checked: 0,
			updated: 0,
			failed: 0,
			expired: 1,
			trashed: 0,
		});
		expect(store.objects.has(targetKey)).toBe(false);
		expect(
			(await meetingRow(targetClassId, "2026-08-02"))?.recordingStatus,
		).toBe("expired");
		expect(store.objects.has(decoyKey)).toBe(true);
		expect(
			(await meetingRow(decoyClassId, "2026-08-01"))?.recordingStatus,
		).toBe("ready");

		const expRes = await runRecordingExpiryCron(
			{ db, recordingStore: store, now: () => checkAt },
			{ classId: decoyClassId },
		);
		expect(expRes).toEqual({ expired: 1, failed: 0 });
		expect(store.objects.has(decoyKey)).toBe(false);
		expect(
			(await meetingRow(decoyClassId, "2026-08-01"))?.recordingStatus,
		).toBe("expired");
	});

	test("lọc classId cô lập nhánh đánh dấu timeout 72 giờ của lớp khác", async () => {
		const fake = createFakeZoom();
		fake.setRecordingReady(true);
		const store = createMemoryRecordingStore();

		const decoyClassId = "decoy-72h-timeout";
		await seedClassWithSessionAndMeeting({
			id: decoyClassId,
			name: "Decoy Timeout",
			date: "2026-11-17",
			time: "10:00",
			dur: 60,
			zoomMeetingId: "zm-decoy-timeout",
		});

		const targetClassId = "target-fresh";
		await seedClassWithSessionAndMeeting({
			id: targetClassId,
			name: "Target Fresh",
			date: "2026-11-20",
			time: "10:00",
			dur: 60,
			zoomMeetingId: "zm-target-fresh",
		});

		const res = await runRecordingSyncCron(
			{
				db,
				getZoomClient: () => fake.client,
				recordingStore: store,
				now: () => new Date("2026-11-21T05:00:00Z"),
			},
			{ classId: targetClassId },
		);
		expect(res).toEqual({
			checked: 1,
			updated: 1,
			failed: 0,
			expired: 0,
			trashed: 1,
		});
		const decoyRow = await meetingRow(decoyClassId, "2026-11-17");
		expect(decoyRow?.recordingStatus).toBe("pending");
		expect(decoyRow?.recordingError).toBeNull();
	});

	test("truyền opts thiếu hoặc rỗng classId fail-closed toàn 0 và không đụng bản ghi đã seed", async () => {
		const fake = createFakeZoom();
		fake.setRecordingReady(true);
		const store = createMemoryRecordingStore();
		const expiredKey = "org-1/fail-closed/2026-08-01/old.mp4";
		await store.putStream(
			expiredKey,
			new ReadableStream<Uint8Array>({
				start(controller) {
					controller.enqueue(new Uint8Array([9, 8, 7]));
					controller.close();
				},
			}),
			{ contentType: "video/mp4" },
		);

		const classId = "seeded-fail-closed-class";
		await db.insert(schema.classTable).values({
			id: classId,
			orgId: "org-1",
			name: "Seeded Class",
			mode: "Online",
			schedulingMode: "manual",
		});
		await db.insert(schema.classSession).values([
			{
				id: "cs-fc-pending",
				orgId: "org-1",
				classId,
				date: "2026-11-17",
				time: "10:00",
				dur: 60,
				topic: "Pending",
				zoom: `${ZOOM_JOIN_PREFIX}fc1`,
			},
			{
				id: "cs-fc-trash",
				orgId: "org-1",
				classId,
				date: "2026-11-16",
				time: "10:00",
				dur: 60,
				topic: "Trash",
				zoom: `${ZOOM_JOIN_PREFIX}fc2`,
			},
			{
				id: "cs-fc-expired",
				orgId: "org-1",
				classId,
				date: "2026-08-01",
				time: "10:00",
				dur: 60,
				topic: "Expired",
				zoom: `${ZOOM_JOIN_PREFIX}fc3`,
			},
		]);
		await db.insert(schema.classSessionMeeting).values([
			{
				id: "m-fc-pending",
				orgId: "org-1",
				classId,
				date: "2026-11-17",
				joinUrl: `${ZOOM_JOIN_PREFIX}fc1`,
				zoomMeetingId: "fc1",
				recordingUrl: "",
				recordingStatus: "pending",
			},
			{
				id: "m-fc-trash",
				orgId: "org-1",
				classId,
				date: "2026-11-16",
				joinUrl: `${ZOOM_JOIN_PREFIX}fc2`,
				zoomMeetingId: "fc2",
				recordingUrl: "",
				recordingStatus: "ready",
				recordingStorageKey: "org-1/fail-closed/2026-11-16/live.mp4",
				recordingUploadedAt: new Date("2026-11-16T12:00:00Z"),
				recordingExpiresAt: new Date("2027-02-15T12:00:00Z"),
				recordingZoomTrashStatus: "pending",
			},
			{
				id: "m-fc-expired",
				orgId: "org-1",
				classId,
				date: "2026-08-01",
				joinUrl: `${ZOOM_JOIN_PREFIX}fc3`,
				zoomMeetingId: "fc3",
				recordingUrl: "",
				recordingStatus: "ready",
				recordingStorageKey: expiredKey,
				recordingUploadedAt: new Date("2026-08-01T12:00:00Z"),
				recordingExpiresAt: new Date("2026-10-30T12:00:00Z"),
				recordingZoomTrashStatus: "trashed",
			},
		]);

		const runAt = new Date("2026-11-18T05:00:00Z");
		for (const invalidOpts of [
			{ classId: "" },
			{ classId: "   " },
			{},
			{ classId: undefined },
		]) {
			await expect(
				runRecordingSyncCron(
					{
						db,
						getZoomClient: () => fake.client,
						recordingStore: store,
						now: () => runAt,
					},
					invalidOpts,
				),
			).resolves.toEqual({
				checked: 0,
				updated: 0,
				failed: 0,
				expired: 0,
				trashed: 0,
			});
			await expect(
				runRecordingExpiryCron(
					{ db, recordingStore: store, now: () => runAt },
					invalidOpts,
				),
			).resolves.toEqual({ expired: 0, failed: 0 });
		}

		expect(fake.calls).toHaveLength(0);
		expect(store.objects.has(expiredKey)).toBe(true);
		expect((await meetingRow(classId, "2026-11-17"))?.recordingStatus).toBe(
			"pending",
		);
		expect(
			(await meetingRow(classId, "2026-11-16"))?.recordingZoomTrashStatus,
		).toBe("pending");
		expect((await meetingRow(classId, "2026-08-01"))?.recordingStatus).toBe(
			"ready",
		);
	});

	test("vẫn giữ giới hạn tối đa 2 lượt reup mỗi tick ngay cả khi lọc theo classId", async () => {
		const fake = createFakeZoom();
		fake.setRecordingReady(true);
		const store = createMemoryRecordingStore();

		const classId = "target-cap-2";
		await db.insert(schema.classTable).values({
			id: classId,
			orgId: "org-1",
			name: "Cap 2 Class",
			mode: "Online",
			schedulingMode: "manual",
		});
		for (const date of ["2026-11-16", "2026-11-17", "2026-11-18"]) {
			await db.insert(schema.classSession).values({
				id: `cs-cap-${date}`,
				orgId: "org-1",
				classId,
				date,
				time: "10:00",
				dur: 60,
				topic: "Cap",
				zoom: `${ZOOM_JOIN_PREFIX}cap-${date}`,
			});
			await db.insert(schema.classSessionMeeting).values({
				id: `m-cap-${date}`,
				orgId: "org-1",
				classId,
				date,
				joinUrl: `${ZOOM_JOIN_PREFIX}cap-${date}`,
				zoomMeetingId: `cap-${date}`,
				recordingUrl: "",
				recordingStatus: "pending",
			});
		}

		const tick1 = await runRecordingSyncCron(
			{
				db,
				getZoomClient: () => fake.client,
				recordingStore: store,
				now: () => new Date("2026-11-18T05:00:00Z"),
			},
			{ classId },
		);
		expect(tick1).toEqual({
			checked: 2,
			updated: 2,
			failed: 0,
			expired: 0,
			trashed: 2,
		});
		expect(
			(await meetingRow(classId, "2026-11-18"))?.recordingStorageKey,
		).toBeTruthy();
		expect(
			(await meetingRow(classId, "2026-11-17"))?.recordingStorageKey,
		).toBeTruthy();
		expect(
			(await meetingRow(classId, "2026-11-16"))?.recordingStorageKey,
		).toBeNull();

		const tick2 = await runRecordingSyncCron(
			{
				db,
				getZoomClient: () => fake.client,
				recordingStore: store,
				now: () => new Date("2026-11-18T05:10:00Z"),
			},
			{ classId },
		);
		expect(tick2).toEqual({
			checked: 1,
			updated: 1,
			failed: 0,
			expired: 0,
			trashed: 1,
		});
		expect(
			(await meetingRow(classId, "2026-11-16"))?.recordingStorageKey,
		).toBeTruthy();
	});
});

describe("manual zoom reset & session zoom reset API (Đợt 2A)", () => {
	const POOL_SECRET = "route-test-pool-secret-0123456789abcdef012345";

	function createRoleApp(
		zoomClient?: ZoomClient,
		opts?: {
			recordingStore?: RecordingStore;
			now?: () => Date;
			zoom?: {
				accountId?: string;
				clientId?: string;
				clientSecret?: string;
				hostUser?: string;
			};
			zoomFetch?: typeof fetch;
			zoomCredentialsSecret?: string;
		},
	) {
		return buildApp({
			getDb: () => db,
			corsOrigin: [CORS_ORIGIN, STUDENT_ORIGIN],
			getSessionUser: async (headers) => {
				const k = headers.get("x-test-user");
				if (k === "teacher-1") {
					return {
						userId: "t-1",
						userName: "Cô Lan",
						email: "teacher@workspace.edu.vn",
						emailVerified: true,
						role: "teacher",
					};
				}
				if (k === "owner-1") {
					return {
						userId: "u-owner",
						userName: "Owner",
						email: "owner@workspace.edu.vn",
						emailVerified: true,
						role: "teacher",
					};
				}
				if (k === "org-admin-1") {
					return {
						userId: "u-org-admin",
						userName: "Org Admin",
						email: "org-admin@workspace.edu.vn",
						emailVerified: true,
						role: "teacher",
					};
				}
				if (k === "class-teacher-1") {
					return {
						userId: "u-ct",
						userName: "GV Lớp",
						email: "ct@workspace.edu.vn",
						emailVerified: true,
						role: "teacher",
					};
				}
				if (k === "ta-1") {
					return {
						userId: "u-ta",
						userName: "Trợ giảng",
						email: "ta@workspace.edu.vn",
						emailVerified: true,
						role: "teacher",
					};
				}
				if (k === "weird-role-1") {
					return {
						userId: "u-weird",
						userName: "Weird",
						email: "weird@workspace.edu.vn",
						emailVerified: true,
						role: "teacher",
					};
				}
				if (k === "teacher-2") {
					return {
						userId: "t-2",
						userName: "Thầy Nam",
						email: "teacher2@workspace.edu.vn",
						emailVerified: true,
						role: "teacher",
					};
				}
				if (k === "student-1") {
					return {
						userId: "u-s1",
						userName: "Minh Anh",
						email: "minhanh@example.com",
						emailVerified: true,
						role: "student",
					};
				}
				return null;
			},
			authHandler: async () => new Response(null, { status: 404 }),
			...(zoomClient ? { getZoomClient: () => zoomClient } : {}),
			...(opts?.zoom ? { zoom: opts.zoom } : {}),
			...(opts?.zoomFetch ? { zoomFetch: opts.zoomFetch } : {}),
			...(opts?.zoomCredentialsSecret
				? { zoomCredentialsSecret: opts.zoomCredentialsSecret }
				: {}),
			...(opts?.recordingStore
				? { getRecordingStore: () => opts.recordingStore }
				: {}),
			...(opts?.now ? { now: opts.now } : {}),
		});
	}

	async function seedOrgMembers() {
		await db.insert(schema.user).values([
			{
				id: "u-owner",
				name: "Owner",
				email: "owner@workspace.edu.vn",
				emailVerified: true,
				role: "teacher",
			},
			{
				id: "u-org-admin",
				name: "Org Admin",
				email: "org-admin@workspace.edu.vn",
				emailVerified: true,
				role: "teacher",
			},
			{
				id: "u-ct",
				name: "GV Lớp",
				email: "ct@workspace.edu.vn",
				emailVerified: true,
				role: "teacher",
			},
			{
				id: "u-ta",
				name: "Trợ giảng",
				email: "ta@workspace.edu.vn",
				emailVerified: true,
				role: "teacher",
			},
			{
				id: "u-weird",
				name: "Weird",
				email: "weird@workspace.edu.vn",
				emailVerified: true,
				role: "teacher",
			},
		]);
		await db.insert(schema.membership).values([
			{ id: "mem-owner", orgId: "org-1", userId: "u-owner", role: "owner" },
			{
				id: "mem-org-admin",
				orgId: "org-1",
				userId: "u-org-admin",
				role: "admin",
			},
			{ id: "mem-ct", orgId: "org-1", userId: "u-ct", role: "class_teacher" },
			{ id: "mem-ta", orgId: "org-1", userId: "u-ta", role: "ta" },
			{ id: "mem-weird", orgId: "org-1", userId: "u-weird", role: "guest" },
		]);
	}

	async function getMeeting(classId: string, date: string) {
		const [row] = await db
			.select()
			.from(schema.classSessionMeeting)
			.where(
				and(
					eq(schema.classSessionMeeting.orgId, "org-1"),
					eq(schema.classSessionMeeting.classId, classId),
					eq(schema.classSessionMeeting.date, date),
				),
			)
			.limit(1);
		return row;
	}

	test("CSRF, Content-Type, 401, RBAC fail-closed (kể cả role undefined) và Cache-Control: no-store", async () => {
		await seedOrgMembers();
		const fake = createFakeZoom();
		const app = createRoleApp(fake.client);
		const classId = await createManualOnlineClass(app, "RBAC Class");
		const date = futureDate(2);
		await addManualSession(app, classId, date, "");

		const paths = [
			"/api/zoom/manual-reset",
			`/api/classes/${classId}/sessions/${date}/zoom/reset`,
		];

		for (const path of paths) {
			// Bad Origin -> 403 + no-store
			const badOrigin = await app.request(path, {
				method: "POST",
				headers: {
					"x-test-user": "teacher-1",
					origin: "https://evil.example",
					"content-type": "application/json",
				},
				body: "{}",
			});
			expect(badOrigin.status).toBe(403);
			expect(badOrigin.headers.get("cache-control")).toBe("no-store");

			// Wrong Content-Type -> 415 + no-store
			const badType = await app.request(path, {
				method: "POST",
				headers: {
					"x-test-user": "teacher-1",
					origin: CORS_ORIGIN,
					"content-type": "text/plain",
				},
				body: "{}",
			});
			expect(badType.status).toBe(415);
			expect(badType.headers.get("cache-control")).toBe("no-store");

			// Unauthenticated -> 401 + no-store
			const unauth = await app.request(path, {
				method: "POST",
				headers: {
					origin: CORS_ORIGIN,
					"content-type": "application/json",
				},
				body: "{}",
			});
			expect(unauth.status).toBe(401);
			expect(unauth.headers.get("cache-control")).toBe("no-store");

			// Denied roles -> 403 FORBIDDEN (0 Zoom calls)
			for (const denied of ["ta-1", "weird-role-1"]) {
				const res = await app.request(path, {
					method: "POST",
					headers: {
						"x-test-user": denied,
						origin: CORS_ORIGIN,
						"content-type": "application/json",
					},
					body: "{}",
				});
				expect(res.status, `${path} ${denied}`).toBe(403);
				expect(res.headers.get("cache-control")).toBe("no-store");
				expect(await res.json()).toMatchObject({ code: "FORBIDDEN" });
			}

			// Student -> 403
			const stuRes = await app.request(path, {
				method: "POST",
				headers: STUDENT_HEADERS,
				body: "{}",
			});
			expect(stuRes.status).toBe(403);

			// Allowed roles -> 200 + no-store
			for (const allowed of [
				"teacher-1",
				"owner-1",
				"org-admin-1",
				"class-teacher-1",
			]) {
				const res = await app.request(path, {
					method: "POST",
					headers: {
						"x-test-user": allowed,
						origin: CORS_ORIGIN,
						"content-type": "application/json",
					},
					body: "{}",
				});
				expect(res.status, `${path} ${allowed}`).toBe(200);
				expect(res.headers.get("cache-control")).toBe("no-store");
			}
		}

		// Router mount trực tiếp với kernelCtx.role === undefined -> fail-closed 403 FORBIDDEN
		const { Hono } = await import("hono");
		const directApp = new Hono<{
			Variables: {
				kernelCtx: { orgId: string; userId: string; role?: string };
			};
		}>();
		directApp.use("/api/*", async (c, next) => {
			c.set("kernelCtx", { orgId: "org-1", userId: "t-1" });
			await next();
		});
		directApp.route(
			"/api",
			zoomMeetingRoutes({
				getDb: () => db,
				corsOrigin: [CORS_ORIGIN],
				getSessionUser: async () => null,
				authHandler: async () => new Response(null, { status: 404 }),
				getZoomClient: () => fake.client,
			}),
		);
		for (const path of paths) {
			const res = await directApp.request(path, {
				method: "POST",
				headers: { origin: CORS_ORIGIN, "content-type": "application/json" },
				body: "{}",
			});
			expect(res.status).toBe(403);
			expect(await res.json()).toMatchObject({ code: "FORBIDDEN" });
		}
	});

	test("validation 400 cho body JSON lỗi, topic/durMinutes ngoài biên, extra field và :date sai", async () => {
		const fake = createFakeZoom();
		const app = createRoleApp(fake.client);
		const classId = await createManualOnlineClass(app, "Val Class");

		for (const badBody of [
			"not-json",
			"[]",
			"null",
			JSON.stringify({ topic: "" }),
			JSON.stringify({ topic: "x".repeat(121) }),
			JSON.stringify({ topic: "Line1\nLine2" }),
			JSON.stringify({ durMinutes: 14 }),
			JSON.stringify({ durMinutes: 241 }),
			JSON.stringify({ extra: true }),
		]) {
			const res = await app.request("/api/zoom/manual-reset", {
				method: "POST",
				headers: TEACHER_HEADERS,
				body: badBody,
			});
			expect(res.status, badBody).toBe(400);
			expect(res.headers.get("cache-control")).toBe("no-store");
		}

		const badDate = await app.request(
			`/api/classes/${classId}/sessions/2026-02-31/zoom/reset`,
			{ method: "POST", headers: TEACHER_HEADERS, body: "{}" },
		);
		expect(badDate.status).toBe(400);

		const extraField = await app.request(
			`/api/classes/${classId}/sessions/${futureDate(2)}/zoom/reset`,
			{
				method: "POST",
				headers: TEACHER_HEADERS,
				body: JSON.stringify({ extra: 1 }),
			},
		);
		expect(extraField.status).toBe(400);
	});

	test("503 ZOOM_NOT_CONFIGURED khi chưa cấu hình hoặc toàn bộ pool tạm tắt, 404 org khác/buổi không tồn tại, 409 cancelled/holiday", async () => {
		const unconfiguredApp = createRoleApp(undefined);
		const classId = await createManualOnlineClass(unconfiguredApp, "Cfg Class");
		const date = futureDate(2);
		await addManualSession(unconfiguredApp, classId, date, "");

		const mUnconf = await unconfiguredApp.request("/api/zoom/manual-reset", {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: "{}",
		});
		expect(mUnconf.status).toBe(503);
		expect(mUnconf.headers.get("cache-control")).toBe("no-store");
		expect(await mUnconf.json()).toMatchObject({
			code: ZOOM_ERROR_CODES.NOT_CONFIGURED,
		});

		const sUnconf = await unconfiguredApp.request(
			`/api/classes/${classId}/sessions/${date}/zoom/reset`,
			{ method: "POST", headers: TEACHER_HEADERS, body: "{}" },
		);
		expect(sUnconf.status).toBe(503);
		expect(await sUnconf.json()).toMatchObject({
			code: ZOOM_ERROR_CODES.NOT_CONFIGURED,
		});

		// Pool có 1 acc enabled = false -> fail-closed 503 dù env có ZOOM_*
		await db.insert(schema.zoomAccount).values({
			id: "z-disabled-only",
			label: "Off",
			accountId: "acc-off",
			clientId: "cid-off",
			clientSecretEncrypted: await encryptZoomSecret("sec-off", POOL_SECRET),
			clientSecretHint: "••••1234",
			hostUser: "me",
			enabled: false,
		});
		const poolOffApp = createRoleApp(undefined, {
			zoomCredentialsSecret: POOL_SECRET,
			zoom: {
				accountId: "env-a",
				clientId: "env-c",
				clientSecret: "env-s",
			},
		});
		const poolOffRes = await poolOffApp.request("/api/zoom/manual-reset", {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: "{}",
		});
		expect(poolOffRes.status).toBe(503);
		expect(await poolOffRes.json()).toMatchObject({
			code: ZOOM_ERROR_CODES.NOT_CONFIGURED,
		});

		// 404 org khác / buổi không tồn tại và 409 cancelled/holiday
		const fake = createFakeZoom();
		const app = createRoleApp(fake.client);
		await db.insert(schema.organization).values({ id: "org-2", name: "Org 2" });
		await db.insert(schema.classTable).values({
			id: "cls-org-2",
			orgId: "org-2",
			name: "Other Org",
			mode: "Online",
			schedulingMode: "manual",
		});

		const otherOrg = await app.request(
			`/api/classes/cls-org-2/sessions/${date}/zoom/reset`,
			{ method: "POST", headers: TEACHER_HEADERS, body: "{}" },
		);
		expect(otherOrg.status).toBe(404);

		const missingOcc = await app.request(
			`/api/classes/${classId}/sessions/${futureDate(9)}/zoom/reset`,
			{ method: "POST", headers: TEACHER_HEADERS, body: "{}" },
		);
		expect(missingOcc.status).toBe(404);

		const cancelDate = futureDate(4);
		const holidayDate = futureDate(5);
		await addManualSession(unconfiguredApp, classId, cancelDate, "");
		await addManualSession(unconfiguredApp, classId, holidayDate, "");
		await db.insert(schema.enrollment).values({
			id: "enr-val-409",
			orgId: "org-1",
			classId,
			studentId: "s-1",
		});
		await db.insert(schema.lesson).values({
			id: "les-cancelled",
			orgId: "org-1",
			classId,
			enrollmentId: "enr-val-409",
			day: 1,
			date: cancelDate,
			time: "19:00",
			dur: 90,
			status: "cancelled",
		});
		const cancelledRes = await app.request(
			`/api/classes/${classId}/sessions/${cancelDate}/zoom/reset`,
			{ method: "POST", headers: TEACHER_HEADERS, body: "{}" },
		);
		expect(cancelledRes.status).toBe(409);

		await db.insert(schema.lesson).values({
			id: "les-holiday",
			orgId: "org-1",
			classId,
			enrollmentId: "enr-val-409",
			day: 1,
			date: holidayDate,
			time: "19:00",
			dur: 90,
			status: "holiday",
		});
		const holidayRes = await app.request(
			`/api/classes/${classId}/sessions/${holidayDate}/zoom/reset`,
			{ method: "POST", headers: TEACHER_HEADERS, body: "{}" },
		);
		expect(holidayRes.status).toBe(409);
		expect(fake.calls).toHaveLength(0);
	});

	test("POST /api/zoom/manual-reset: 0 vs >=1 live meeting, topic mặc định 00:05 giờ VN, durMinutes 90, 0 DB write, không deleteMeeting", async () => {
		const fake = createFakeZoom();
		const capturedBodies: Array<Record<string, unknown>> = [];
		const midnightUtc = new Date("2026-12-21T17:05:00Z"); // 22/12 00:05 VN
		let createSeq = 5000;
		let liveIds = ["live-1", "live-2"];
		const callOrder: string[] = [];

		const zoomFetch: typeof fetch = async (input, init) => {
			const url = String(input);
			const method = (init?.method ?? "GET").toUpperCase();
			if (url.includes("/oauth/token")) {
				return new Response(
					JSON.stringify({ access_token: "tok", expires_in: 3600 }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (method === "GET" && url.includes("type=live")) {
				callOrder.push("listLive");
				return new Response(
					JSON.stringify({
						meetings: liveIds.map((id) => ({ id })),
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (method === "PUT" && url.endsWith("/status")) {
				callOrder.push("end");
				return new Response(null, { status: 204 });
			}
			if (method === "DELETE") {
				callOrder.push("delete");
				return new Response(null, { status: 204 });
			}
			if (method === "POST" && url.endsWith("/meetings")) {
				callOrder.push("create");
				capturedBodies.push(JSON.parse(String(init?.body)));
				createSeq += 1;
				return new Response(
					JSON.stringify({
						id: createSeq,
						join_url: `https://zoom.us/j/${createSeq}`,
					}),
					{ status: 201, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(null, { status: 204 });
		};

		const app = createRoleApp(undefined, {
			now: () => midnightUtc,
			zoom: {
				accountId: "manual-acc-secret",
				clientId: "cid",
				clientSecret: "super-secret",
				hostUser: "me",
			},
			zoomFetch,
		});

		// 1. >= 1 live meetings
		const res1 = await app.request("/api/zoom/manual-reset", {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: "{}",
		});
		expect(res1.status).toBe(200);
		const body1 = zoomManualResetResponseSchema.parse(await res1.json());
		expect(body1.endedMeetingsCount).toBe(2);
		expect(body1.topic).toBe("Phòng học Zoom thủ công — 22/12 00:05");
		expect(body1.warning).toBeNull();
		expect(JSON.stringify(body1)).not.toContain("manual-acc-secret");
		expect(JSON.stringify(body1)).not.toContain("super-secret");
		expect(capturedBodies[0]?.duration).toBe(90);
		expect(capturedBodies[0]?.topic).toBe(
			"Phòng học Zoom thủ công — 22/12 00:05",
		);
		expect(callOrder).toEqual(["listLive", "end", "end", "create"]);
		expect(callOrder).not.toContain("delete");

		// 0 DB write lên class_session_meeting
		expect(await db.select().from(schema.classSessionMeeting)).toHaveLength(0);

		// 2. 0 live meetings + custom topic & durMinutes
		liveIds = [];
		const res2 = await app.request("/api/zoom/manual-reset", {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: JSON.stringify({ topic: "  Ôn tập nhanh  ", durMinutes: 45 }),
		});
		expect(res2.status).toBe(200);
		const body2 = zoomManualResetResponseSchema.parse(await res2.json());
		expect(body2.endedMeetingsCount).toBe(0);
		expect(body2.topic).toBe("Ôn tập nhanh");
		expect(capturedBodies[1]?.duration).toBe(45);
		expect(fake.calls).toHaveLength(0);
	});

	test("session reset: mirror class_session & lesson, end existing trên acc tắt, 4711 fallback warning, bảo toàn R2 (gồm race), đóng TD-25 (cả ensureSessionMeeting) và student zoom-join", async () => {
		const fixedNow = new Date("2026-12-22T18:45:00+07:00"); // trong cửa sổ [19:00 - 30p, 20:30)
		const classId = "cls-reset-full";
		const date = "2026-12-22";

		await db.insert(schema.classTable).values({
			id: classId,
			orgId: "org-1",
			name: "IELTS Speaking 7",
			mode: "Online",
			schedulingMode: "manual",
			status: "active",
		});
		await db.insert(schema.enrollment).values({
			id: "enr-reset-1",
			orgId: "org-1",
			classId,
			studentId: "s-1",
		});
		await db.insert(schema.classSession).values({
			id: "cs-reset-1",
			orgId: "org-1",
			classId,
			date,
			time: "19:00",
			dur: 90,
			topic: "Mock Test",
			zoom: "",
		});
		await db.insert(schema.lesson).values({
			id: "les-reset-1",
			orgId: "org-1",
			classId,
			enrollmentId: "enr-reset-1",
			day: 1,
			date,
			time: "19:00",
			dur: 90,
			topic: "Mock Test",
			status: "upcoming",
			zoom: "",
		});

		const store = createMemoryRecordingStore();
		const fake = createFakeZoom();
		fake.setLiveMeetings([{ meetingId: "live-old-1" }]);
		const app = createRoleApp(fake.client, {
			now: () => fixedNow,
			recordingStore: store,
		});

		// 1. Reset khi buổi chưa có class_session_meeting -> insert mới + mirror + student zoom-join
		const res1 = await app.request(
			`/api/classes/${classId}/sessions/${date}/zoom/reset`,
			{ method: "POST", headers: TEACHER_HEADERS, body: "{}" },
		);
		expect(res1.status).toBe(200);
		const body1 = zoomManualResetResponseSchema.parse(await res1.json());
		expect(body1.endedMeetingsCount).toBe(1);
		expect(body1.topic).toBe("IELTS Speaking 7 — Mock Test");
		expect(fake.calls.some((c) => c.method === "delete")).toBe(false);

		const [csAfter1] = await db
			.select()
			.from(schema.classSession)
			.where(eq(schema.classSession.id, "cs-reset-1"));
		const [lesAfter1] = await db
			.select()
			.from(schema.lesson)
			.where(eq(schema.lesson.id, "les-reset-1"));
		expect(csAfter1?.zoom).toBe(body1.joinUrl);
		expect(lesAfter1?.zoom).toBe(body1.joinUrl);

		// Học viên gọi zoom-join nhận đúng joinUrl mới
		const stuJoin1 = await app.request(
			`/api/student/classes/${classId}/sessions/${date}/zoom-join`,
			{ headers: STUDENT_HEADERS },
		);
		expect(stuJoin1.status).toBe(200);
		expect(await stuJoin1.json()).toMatchObject({ joinUrl: body1.joinUrl });

		// 2. Reset khi buổi đã có R2 recording còn hạn -> bảo toàn 100% + không xóa object
		const liveKey = "recordings/org-1/live.mp4";
		const uploadedAt = new Date("2026-12-20T00:00:00Z");
		const expiresAt = new Date("2027-03-20T00:00:00Z");
		store.objects.set(liveKey, {
			bytes: new Uint8Array([1, 2, 3]),
			contentType: "video/mp4",
		});
		await db
			.update(schema.classSessionMeeting)
			.set({
				recordingStorageKey: liveKey,
				recordingSizeBytes: 3,
				recordingMimeType: "video/mp4",
				recordingUploadedAt: uploadedAt,
				recordingExpiresAt: expiresAt,
				recordingUrl: "https://zoom.us/rec/share/keep-me",
				recordingPassword: "pw-keep",
				recordingStatus: "ready",
				recordingZoomTrashStatus: "trashed",
				recordingZoomTrashAttempts: 1,
				recordingReupAttempts: 1,
				recordingPartial: true,
				recordingZoomMeetingUuid: "uuid-keep",
				recordingError: "keep-err",
			})
			.where(eq(schema.classSessionMeeting.classId, classId));

		const res2 = await app.request(
			`/api/classes/${classId}/sessions/${date}/zoom/reset`,
			{ method: "POST", headers: TEACHER_HEADERS, body: "{}" },
		);
		expect(res2.status).toBe(200);
		const body2 = zoomManualResetResponseSchema.parse(await res2.json());
		expect(body2.joinUrl).not.toBe(body1.joinUrl);

		const rowLive = await getMeeting(classId, date);
		expect(rowLive?.joinUrl).toBe(body2.joinUrl);
		expect(rowLive?.recordingStorageKey).toBe(liveKey);
		expect(rowLive?.recordingSizeBytes).toBe(3);
		expect(rowLive?.recordingMimeType).toBe("video/mp4");
		expect(rowLive?.recordingUploadedAt?.getTime()).toBe(uploadedAt.getTime());
		expect(rowLive?.recordingExpiresAt?.getTime()).toBe(expiresAt.getTime());
		expect(rowLive?.recordingUrl).toBe("https://zoom.us/rec/share/keep-me");
		expect(rowLive?.recordingPassword).toBe("pw-keep");
		expect(rowLive?.recordingStatus).toBe("ready");
		expect(rowLive?.recordingZoomTrashStatus).toBe("trashed");
		expect(rowLive?.recordingZoomTrashAttempts).toBe(1);
		expect(rowLive?.recordingReupAttempts).toBe(1);
		expect(rowLive?.recordingPartial).toBe(true);
		expect(rowLive?.recordingZoomMeetingUuid).toBe("uuid-keep");
		expect(rowLive?.recordingError).toBe("keep-err");
		expect(store.deletedKeys).toHaveLength(0);

		// Student zoom-join sau lần reset thứ 2 cũng trả joinUrl mới
		const stuJoin2 = await app.request(
			`/api/student/classes/${classId}/sessions/${date}/zoom-join`,
			{ headers: STUDENT_HEADERS },
		);
		expect(stuJoin2.status).toBe(200);
		expect(await stuJoin2.json()).toMatchObject({ joinUrl: body2.joinUrl });

		// 3. Race condition: cron commit R2 còn hạn giữa lúc đọc existing và lúc UPDATE
		await db
			.update(schema.classSessionMeeting)
			.set({
				recordingStorageKey: null,
				recordingExpiresAt: null,
				recordingStatus: "pending",
				recordingReupAttempts: 3,
				recordingError: "old-err",
			})
			.where(eq(schema.classSessionMeeting.classId, classId));
		const racedKey = "recordings/org-1/raced.mp4";
		const racedExpires = new Date("2027-03-22T00:00:00Z");
		const raceRes = await forceResetSessionZoomMeeting(
			{
				db,
				now: () => fixedNow,
				getZoomClient: () => ({
					createMeeting: async () => {
						// Mô phỏng cron commit R2 còn hạn ngay trước khi updateRowAtomic chạy
						await db
							.update(schema.classSessionMeeting)
							.set({
								recordingStorageKey: racedKey,
								recordingExpiresAt: racedExpires,
								recordingStatus: "ready",
								recordingReupAttempts: 2,
								recordingError: null,
							})
							.where(eq(schema.classSessionMeeting.classId, classId));
						return {
							meetingId: "raced-new",
							joinUrl: "https://zoom.us/j/raced-new",
						};
					},
					updateMeeting: async () => {},
					deleteMeeting: async () => {},
					getRecording: async () => ({ status: "missing" }),
					listLiveMeetings: async () => [],
					endMeeting: async () => ({ ended: false }),
				}),
			},
			{ orgId: "org-1", classId, dateISO: date },
		);
		expect(raceRes.joinUrl).toBe("https://zoom.us/j/raced-new");
		const afterRace = await getMeeting(classId, date);
		expect(afterRace?.recordingStorageKey).toBe(racedKey);
		expect(afterRace?.recordingStatus).toBe("ready");
		expect(afterRace?.recordingReupAttempts).toBe(2);

		// 4. Đóng TD-25 (R2 đã hết hạn): reset sạch reup/lease/backoff/uuid/partial/error, giữ recordingStorageKey để cron dọn
		const expiredKey = "recordings/org-1/expired.mp4";
		const expiredAt = new Date("2026-12-21T00:00:00Z");
		await db
			.update(schema.classSessionMeeting)
			.set({
				recordingStorageKey: expiredKey,
				recordingExpiresAt: expiredAt,
				recordingUrl: "",
				recordingStatus: "expired",
				recordingReupAttempts: 3,
				recordingNextRetryAt: new Date("2026-12-23T00:00:00Z"),
				recordingReupLeaseUntil: new Date("2026-12-22T12:00:00Z"),
				recordingZoomMeetingUuid: "old-uuid",
				recordingPartial: true,
				recordingError: "old-reup-error",
				recordingZoomTrashStatus: "failed",
				recordingZoomTrashAttempts: 4,
			})
			.where(eq(schema.classSessionMeeting.classId, classId));

		await app.request(`/api/classes/${classId}/sessions/${date}/zoom/reset`, {
			method: "POST",
			headers: TEACHER_HEADERS,
			body: "{}",
		});
		const afterTd25Reset = await getMeeting(classId, date);
		expect(afterTd25Reset?.recordingStorageKey).toBe(expiredKey);
		expect(afterTd25Reset?.recordingStatus).toBe("pending");
		expect(afterTd25Reset?.recordingReupAttempts).toBe(0);
		expect(afterTd25Reset?.recordingNextRetryAt).toBeNull();
		expect(afterTd25Reset?.recordingReupLeaseUntil).toBeNull();
		expect(afterTd25Reset?.recordingZoomMeetingUuid).toBeNull();
		expect(afterTd25Reset?.recordingPartial).toBe(false);
		expect(afterTd25Reset?.recordingError).toBeNull();
		expect(afterTd25Reset?.recordingZoomTrashStatus).toBe("none");
		expect(afterTd25Reset?.recordingZoomTrashAttempts).toBe(0);

		// 5. Đóng TD-25 cho ensureSessionMeeting (re-claim row joinUrl = "" có recordingUrl tay)
		const claimDate = "2026-12-25";
		await db.insert(schema.classSession).values({
			id: "cs-td25-claim",
			orgId: "org-1",
			classId,
			date: claimDate,
			time: "19:00",
			dur: 90,
			topic: "Reclaim",
			zoom: "",
		});
		await db.insert(schema.classSessionMeeting).values({
			id: "m-td25-claim",
			orgId: "org-1",
			classId,
			date: claimDate,
			joinUrl: "",
			zoomMeetingId: null,
			recordingUrl: "https://zoom.us/rec/share/manual-keep",
			recordingStatus: "failed",
			recordingReupAttempts: 3,
			recordingNextRetryAt: new Date("2026-12-25T15:00:00Z"),
			recordingReupLeaseUntil: new Date("2026-12-25T14:00:00Z"),
			recordingZoomMeetingUuid: "stale-uuid",
			recordingPartial: true,
			recordingError: "stale-error",
			recordingZoomTrashStatus: "failed",
			recordingZoomTrashAttempts: 5,
		});

		await ensureSessionMeeting(
			{ db, getZoomClient: () => fake.client, now: () => fixedNow },
			{ orgId: "org-1", classId, dateISO: claimDate },
		);
		const afterClaim = await getMeeting(classId, claimDate);
		expect(afterClaim?.recordingUrl).toBe(
			"https://zoom.us/rec/share/manual-keep",
		);
		expect(afterClaim?.recordingStatus).toBe("ready");
		expect(afterClaim?.recordingReupAttempts).toBe(0);
		expect(afterClaim?.recordingNextRetryAt).toBeNull();
		expect(afterClaim?.recordingReupLeaseUntil).toBeNull();
		expect(afterClaim?.recordingZoomMeetingUuid).toBeNull();
		expect(afterClaim?.recordingPartial).toBe(false);
		expect(afterClaim?.recordingError).toBeNull();
		expect(afterClaim?.recordingZoomTrashStatus).toBe("none");
		expect(afterClaim?.recordingZoomTrashAttempts).toBe(0);

		// 6. 4711 scopeMissing fallback + end existing trên acc đang tạm tắt
		await db.insert(schema.zoomAccount).values([
			{
				id: "z-route-on",
				label: "On",
				accountId: "acc-route-on",
				clientId: "cid-on",
				clientSecretEncrypted: await encryptZoomSecret("sec-on", POOL_SECRET),
				clientSecretHint: "••••1111",
				hostUser: "me",
				enabled: true,
			},
			{
				id: "z-route-off",
				label: "Off",
				accountId: "acc-route-off",
				clientId: "cid-off",
				clientSecretEncrypted: await encryptZoomSecret("sec-off", POOL_SECRET),
				clientSecretHint: "••••2222",
				hostUser: "me",
				enabled: false,
			},
		]);
		await db
			.update(schema.classSessionMeeting)
			.set({
				zoomAccountId: "z-route-off",
				zoomMeetingId: "disabled-acc-meeting",
			})
			.where(eq(schema.classSessionMeeting.classId, classId));

		const endedOnOffAcc: string[] = [];
		const tokenMap = new Map<string, string>();
		let seqTok = 0;
		const poolApp = createRoleApp(undefined, {
			now: () => fixedNow,
			zoomCredentialsSecret: POOL_SECRET,
			zoomFetch: async (input, init) => {
				const url = String(input);
				const method = (init?.method ?? "GET").toUpperCase();
				if (url.includes("/oauth/token")) {
					const accId = new URL(url).searchParams.get("account_id") ?? "";
					const tok = `tok-${accId}-${++seqTok}`;
					tokenMap.set(tok, accId);
					return new Response(
						JSON.stringify({ access_token: tok, expires_in: 3600 }),
						{ status: 200, headers: { "Content-Type": "application/json" } },
					);
				}
				const bearer = (
					(init?.headers as Record<string, string> | undefined)
						?.Authorization ?? ""
				).replace(/^Bearer\s+/i, "");
				const accId = tokenMap.get(bearer) ?? "";
				if (method === "GET" && url.includes("type=live")) {
					return new Response(
						JSON.stringify({ code: 4711, message: "does not contain scopes" }),
						{ status: 400, headers: { "Content-Type": "application/json" } },
					);
				}
				if (method === "PUT" && url.endsWith("/status")) {
					if (accId === "acc-route-off") {
						endedOnOffAcc.push(url);
					}
					return new Response(null, { status: 204 });
				}
				if (method === "POST" && url.endsWith("/meetings")) {
					return new Response(
						JSON.stringify({
							id: 888999,
							join_url: "https://zoom.us/j/888999",
						}),
						{ status: 201, headers: { "Content-Type": "application/json" } },
					);
				}
				return new Response(null, { status: 204 });
			},
		});

		const scopeRes = await poolApp.request(
			`/api/classes/${classId}/sessions/${date}/zoom/reset`,
			{ method: "POST", headers: TEACHER_HEADERS, body: "{}" },
		);
		expect(scopeRes.status).toBe(200);
		const scopeBody = zoomManualResetResponseSchema.parse(
			await scopeRes.json(),
		);
		expect(scopeBody.scopeMissing).toBe(true);
		expect(scopeBody.warning).toContain("meeting:read:list_meetings:admin");
		expect(scopeBody.warning).toContain("meeting:update:status:admin");
		expect(scopeBody.warnings).toHaveLength(1);
		expect(endedOnOffAcc).toHaveLength(1);
		expect(endedOnOffAcc[0]).toContain("disabled-acc-meeting");
		expect(JSON.stringify(scopeBody)).not.toContain("z-route-on");
		expect(JSON.stringify(scopeBody)).not.toContain("acc-route-on");
	});
});
