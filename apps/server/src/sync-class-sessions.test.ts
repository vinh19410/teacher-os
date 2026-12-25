import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import type {
	KernelSnapshot,
	SyncClassSessionsApplyResponse,
	SyncClassSessionsPreviewResponse,
	SyncCurriculumResponse,
} from "@teacher-os/api/contracts";
import { vietnamSessionEndMs } from "@teacher-os/api/vietnam-date";
import {
	session as authSession,
	user as authUser,
} from "@teacher-os/db/schema/auth";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { describe, expect, test, vi } from "vitest";
import { buildApp, type Db } from "./app";
import type { ZoomClient } from "./lib/zoom/zoom-client";

const CORS_ORIGIN = "http://localhost:8001";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../packages/db/src/migrations", import.meta.url).href,
);
const SCHEDULE_TUE_THU = JSON.stringify({
	days: [1, 3],
	start: "19:00",
	end: "20:30",
});

type StaffRole = "teacher" | "owner" | "admin" | "class_teacher" | "ta";

interface BatchAudit {
	statementCount: number;
	maxBindParams: number;
	sqls: string[];
}

async function setupSyncTestApp(opts?: {
	nowIso?: string;
	zoomClient?: ZoomClient;
}) {
	const rawClient = createClient({ url: "file::memory:" });
	await rawClient.execute("PRAGMA foreign_keys = ON");

	const batchAudits: BatchAudit[] = [];
	const client = new Proxy(rawClient, {
		get(target, prop, _receiver) {
			if (prop === "batch") {
				return async (stmts: unknown[], mode?: unknown) => {
					let maxBinds = 0;
					const sqls: string[] = [];
					for (const stmt of stmts) {
						if (stmt && typeof stmt === "object") {
							const rec = stmt as { sql?: string; args?: unknown[] };
							if (typeof rec.sql === "string") sqls.push(rec.sql);
							if (Array.isArray(rec.args) && rec.args.length > maxBinds) {
								maxBinds = rec.args.length;
							}
						}
					}
					batchAudits.push({
						statementCount: stmts.length,
						maxBindParams: maxBinds,
						sqls,
					});
					return (
						target.batch as (s: unknown[], m?: unknown) => Promise<unknown>
					)(stmts, mode);
				};
			}
			const val = Reflect.get(target, prop, target);
			return typeof val === "function" ? val.bind(target) : val;
		},
	});

	const libsql = drizzle(client as typeof rawClient, { schema });
	await migrateTestDb(libsql, { migrationsFolder: MIGRATIONS_DIR });
	const baseDb = libsql as unknown as Db;

	let dbWriteInterceptor:
		| ((op: "batch") => Promise<boolean | undefined>)
		| null = null;
	const db = new Proxy(baseDb as unknown as object, {
		get(target, prop, _receiver) {
			if (prop === "batch") {
				return async (stmts: unknown[]) => {
					const hook = dbWriteInterceptor;
					if (hook) {
						dbWriteInterceptor = null;
						const consume = await hook("batch");
						if (consume === false) dbWriteInterceptor = hook;
					}
					return (
						baseDb as { batch: (s: unknown[]) => Promise<unknown> }
					).batch(stmts);
				};
			}
			const val = Reflect.get(target, prop, target);
			return typeof val === "function" ? val.bind(target) : val;
		},
	}) as Db;

	let currentNow = new Date(opts?.nowIso ?? "2027-01-08T03:00:00.000Z"); // 2027-01-08 10:00 VN
	const staffByToken = new Map<
		string,
		{ userId: string; userName: string; role: "teacher" }
	>();

	async function getSessionUser(headers: Headers) {
		const cookie = headers.get("cookie") ?? "";
		const token = /better-auth\.session_token=([^;]+)/.exec(cookie)?.[1];
		if (!token) return null;
		const hit = staffByToken.get(token);
		if (!hit) return null;
		return hit;
	}

	const app = buildApp({
		getDb: () => db,
		corsOrigin: CORS_ORIGIN,
		getSessionUser,
		authHandler: () => new Response("auth stub", { status: 404 }),
		now: () => currentNow,
		...(opts?.zoomClient
			? {
					getZoomClient: () => opts.zoomClient as ZoomClient,
					zoom: {
						accountId: "acc-demo",
						clientId: "cid-demo",
						clientSecret: "csec-demo",
					},
				}
			: {}),
	});

	async function seedStaff(
		label: string,
		role: StaffRole,
		orgId: string,
	): Promise<{ userId: string; token: string }> {
		const userId = `u-${label}-${crypto.randomUUID().slice(0, 8)}`;
		const token = `tok-${label}-${crypto.randomUUID().slice(0, 8)}`;
		const existingOrg = await libsql
			.select({ id: schema.organization.id })
			.from(schema.organization)
			.where(eq(schema.organization.id, orgId));
		if (existingOrg.length === 0) {
			await libsql.insert(schema.organization).values({
				id: orgId,
				name: `Org ${orgId}`,
			});
		}
		await libsql.insert(authUser).values({
			id: userId,
			name: label,
			email: `${userId}@test.local`,
		});
		await libsql.insert(authSession).values({
			id: crypto.randomUUID(),
			expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000),
			token,
			userId,
		});
		await libsql.insert(schema.membership).values({
			id: crypto.randomUUID(),
			orgId,
			userId,
			role,
		});
		staffByToken.set(token, { userId, userName: label, role: "teacher" });
		return { userId, token };
	}

	function call(
		token: string | null,
		path: string,
		options: {
			method?: string;
			body?: unknown;
			origin?: string;
		} = {},
	) {
		const headers: Record<string, string> = {
			origin: options.origin ?? CORS_ORIGIN,
			...(token ? { cookie: `better-auth.session_token=${token}` } : {}),
			...(options.body !== undefined
				? { "content-type": "application/json" }
				: {}),
		};
		return app.request(path, {
			method: options.method ?? "POST",
			headers,
			body:
				options.body !== undefined ? JSON.stringify(options.body) : undefined,
		});
	}

	async function kernel(token: string): Promise<KernelSnapshot> {
		const res = await call(token, "/api/kernel", { method: "GET" });
		expect(res.status).toBe(200);
		return (await res.json()) as KernelSnapshot;
	}

	async function seedTemplate(
		orgId: string,
		id: string,
		name: string,
		lessonCount: number,
		optsTpl?: { materialIds?: string[]; moduleCount?: number },
	) {
		const modCount = optsTpl?.moduleCount ?? 1;
		await libsql.insert(schema.syllabus).values({
			id,
			orgId,
			name,
			level: "5.5",
			type: "ielts",
			skills: JSON.stringify(["Writing"]),
			description: `Desc ${name}`,
			totalLessons: lessonCount,
			classId: null,
			sourceTemplateId: null,
		});
		const modIds: string[] = [];
		for (let m = 0; m < modCount; m += 1) {
			const modId = `${id}-m-${m + 1}`;
			modIds.push(modId);
			await libsql.insert(schema.syllabusModule).values({
				id: modId,
				orgId,
				syllabusId: id,
				title: `Module ${m + 1}`,
				description: "",
				position: m,
			});
		}
		const lessonIds: string[] = [];
		for (let i = 0; i < lessonCount; i += 1) {
			const modId = modIds[i % modIds.length] as string;
			const lId = `${id}-l-${i + 1}`;
			lessonIds.push(lId);
			await libsql.insert(schema.syllabusLesson).values({
				id: lId,
				orgId,
				moduleId: modId,
				title: `${name} Bài ${i + 1}`,
				objectives: "",
				materials: "",
				kind: "lesson",
				status: "upcoming",
				position: Math.floor(i / modIds.length),
			});
		}
		if (optsTpl?.materialIds?.length && lessonIds.length > 0) {
			for (const [idx, matId] of optsTpl.materialIds.entries()) {
				await libsql.insert(schema.syllabusLessonMaterial).values({
					orgId,
					syllabusLessonId: lessonIds[idx % lessonIds.length] as string,
					materialId: matId,
					position: idx,
				});
			}
		}
		return { id, modIds, lessonIds };
	}

	async function seedClassWithCopy(input: {
		orgId: string;
		classId: string;
		sessionsTotal: number;
		lessonCount: number;
		sourceTemplateId?: string | null;
		startDate?: string;
		schedule?: string;
		status?: "active" | "paused";
		schedulingMode?: "auto" | "manual";
		copyId?: string;
	}) {
		const copyId = input.copyId ?? `${input.classId}-copy`;
		await libsql.insert(schema.classTable).values({
			id: input.classId,
			orgId: input.orgId,
			name: `Lớp mẫu ${input.classId}`,
			level: "5.5",
			type: "ielts",
			skills: JSON.stringify(["Writing"]),
			mode: "Trực tuyến",
			schedule: input.schedule ?? SCHEDULE_TUE_THU,
			startDate: input.startDate ?? "2027-01-05",
			sessionsTotal: input.sessionsTotal,
			schedulingMode: input.schedulingMode ?? "auto",
			status: input.status ?? "active",
			syllabusId: null,
		});
		await libsql.insert(schema.syllabus).values({
			id: copyId,
			orgId: input.orgId,
			name: `Giáo trình lớp ${input.classId}`,
			level: "5.5",
			type: "ielts",
			skills: JSON.stringify(["Writing"]),
			description: "",
			totalLessons: input.lessonCount,
			classId: input.classId,
			sourceTemplateId: input.sourceTemplateId ?? null,
		});
		await libsql.insert(schema.syllabusModule).values({
			id: `${copyId}-m1`,
			orgId: input.orgId,
			syllabusId: copyId,
			title: "Module 1",
			description: "",
			position: 0,
		});
		const copyLessonIds: string[] = [];
		for (let i = 0; i < input.lessonCount; i += 1) {
			const lid = `${copyId}-l-${i + 1}`;
			copyLessonIds.push(lid);
			await libsql.insert(schema.syllabusLesson).values({
				id: lid,
				orgId: input.orgId,
				moduleId: `${copyId}-m1`,
				title: `Copy Bài ${i + 1}`,
				objectives: "",
				materials: "",
				kind: "lesson",
				status: "upcoming",
				position: i,
			});
		}
		await libsql
			.update(schema.classTable)
			.set({ syllabusId: copyId })
			.where(eq(schema.classTable.id, input.classId));
		return { copyId, copyLessonIds };
	}

	async function seedStudentEnrollment(input: {
		orgId: string;
		classId: string;
		studentId: string;
		enrollmentId: string;
		status?: "active" | "invited" | "removed";
		packageTotal?: number;
		dates?: Array<{
			id: string;
			date: string | null;
			time?: string;
			dur?: number;
			status?: string;
			attendance?: string | null;
			attendanceNote?: string | null;
			topic?: string;
		}>;
	}) {
		const existingStu = await libsql
			.select({ id: schema.student.id })
			.from(schema.student)
			.where(eq(schema.student.id, input.studentId));
		if (existingStu.length === 0) {
			await libsql.insert(schema.student).values({
				id: input.studentId,
				orgId: input.orgId,
				name: `Học viên ${input.studentId}`,
				email: `${input.studentId}@test.local`,
				phone: "0900000000",
				zalo: "",
			});
		}
		await libsql.insert(schema.enrollment).values({
			id: input.enrollmentId,
			orgId: input.orgId,
			classId: input.classId,
			studentId: input.studentId,
			status: input.status ?? "active",
		});
		if (input.status !== "invited") {
			await libsql.insert(schema.sessionPackage).values({
				id: `pkg-${input.enrollmentId}`,
				orgId: input.orgId,
				enrollmentId: input.enrollmentId,
				studentId: input.studentId,
				total: input.packageTotal ?? input.dates?.length ?? 0,
				price: 0,
				mode: "Trực tuyến",
				start: "05/01",
				expiry: "",
				status: "active",
			});
		}
		for (const row of input.dates ?? []) {
			await libsql.insert(schema.lesson).values({
				id: row.id,
				orgId: input.orgId,
				classId: input.classId,
				enrollmentId: input.enrollmentId,
				day: 2,
				time: row.time ?? "19:00",
				dur: row.dur ?? 90,
				date: row.date,
				type: "1:1",
				status: row.status ?? "upcoming",
				attendance: row.attendance ?? null,
				attendanceNote: row.attendanceNote ?? null,
				topic: row.topic ?? "",
				zoom: "",
			});
		}
	}

	return {
		libsql,
		db,
		rawClient,
		batchAudits,
		app,
		call,
		kernel,
		seedStaff,
		seedTemplate,
		seedClassWithCopy,
		seedStudentEnrollment,
		setNow(iso: string) {
			currentNow = new Date(iso);
		},
		setDbWriteInterceptor(
			hook: ((op: "batch") => Promise<boolean | undefined>) | null,
		) {
			dbWriteInterceptor = hook;
		},
	};
}

describe("curriculum session sync — AC-1..AC-14, guardrails, races & D1 stress", () => {
	test("AC-1: Flow 1 grow skips org/class holidays and updates sessions_total + session_package.total", async () => {
		const t = await setupSyncTestApp();
		const teacher = await t.seedStaff("gv1", "teacher", "org-demo-1");
		await t.seedClassWithCopy({
			orgId: "org-demo-1",
			classId: "cl-grow",
			sessionsTotal: 2,
			lessonCount: 4,
		});
		await t.seedStudentEnrollment({
			orgId: "org-demo-1",
			classId: "cl-grow",
			studentId: "stu-a",
			enrollmentId: "enr-a",
			packageTotal: 2,
			dates: [
				{ id: "l-1", date: "2027-01-05", status: "completed" },
				{ id: "l-2", date: "2027-01-07", status: "completed" },
			],
		});
		await t.libsql.insert(schema.organizationHoliday).values({
			id: "hol-org",
			orgId: "org-demo-1",
			name: "Nghỉ tổ chức",
			fromDate: "2027-01-12",
			toDate: "2027-01-12",
			scope: "org",
			mode: "shift",
			createdByUserId: teacher.userId,
		});
		await t.libsql.insert(schema.organizationHoliday).values({
			id: "hol-cls",
			orgId: "org-demo-1",
			name: "Nghỉ riêng lớp",
			fromDate: "2027-01-14",
			toDate: "2027-01-14",
			scope: "classes",
			mode: "shift",
			createdByUserId: teacher.userId,
		});
		await t.libsql.insert(schema.organizationHolidayClass).values({
			id: "holc-1",
			holidayId: "hol-cls",
			classId: "cl-grow",
		});

		const preRes = await t.call(
			teacher.token,
			"/api/classes/cl-grow/curriculum/sync-sessions",
			{ body: { mode: "preview", source: "class-copy" } },
		);
		expect(preRes.status).toBe(200);
		const pre = (await preRes.json()) as SyncClassSessionsPreviewResponse;
		expect(pre.preview.direction).toBe("grow");
		expect(pre.preview.addedSessions.map((s) => [s.date, s.status])).toEqual([
			["2027-01-12", "holiday"],
			["2027-01-14", "holiday"],
			["2027-01-19", "upcoming"],
			["2027-01-21", "upcoming"],
		]);

		const applyRes = await t.call(
			teacher.token,
			"/api/classes/cl-grow/curriculum/sync-sessions",
			{
				body: {
					mode: "apply",
					source: "class-copy",
					syncHash: pre.syncHash,
				},
			},
		);
		expect(applyRes.status).toBe(200);
		const applied = (await applyRes.json()) as SyncClassSessionsApplyResponse;
		expect(applied.applied).toBe(true);
		expect(applied.sessionsTotal).toBe(4);
		expect(applied.addedTeachingCount).toBe(2);

		const [clsAfter] = await t.libsql
			.select()
			.from(schema.classTable)
			.where(eq(schema.classTable.id, "cl-grow"));
		expect(clsAfter?.sessionsTotal).toBe(4);
		const [pkgAfter] = await t.libsql
			.select()
			.from(schema.sessionPackage)
			.where(eq(schema.sessionPackage.enrollmentId, "enr-a"));
		expect(pkgAfter?.total).toBe(4);
	});

	test("AC-2 & TOS-13 Undo: shrink trims trailing future + cleans holiday_session_shift chain so holiday undo succeeds", async () => {
		const t = await setupSyncTestApp();
		const teacher = await t.seedStaff("gv1", "teacher", "org-demo-1");
		await t.seedClassWithCopy({
			orgId: "org-demo-1",
			classId: "cl-shrink",
			sessionsTotal: 4,
			lessonCount: 2,
		});
		await t.seedStudentEnrollment({
			orgId: "org-demo-1",
			classId: "cl-shrink",
			studentId: "stu-a",
			enrollmentId: "enr-a",
			packageTotal: 4,
			dates: [
				{ id: "l-1", date: "2027-01-05", status: "completed" },
				{ id: "l-2", date: "2027-01-12", status: "upcoming" },
				{ id: "l-h", date: "2027-01-14", status: "holiday" },
				{ id: "l-3", date: "2027-01-19", status: "upcoming" },
				{ id: "l-4", date: "2027-01-21", status: "upcoming" },
			],
		});
		await t.libsql.insert(schema.organizationHoliday).values({
			id: "hol-tail",
			orgId: "org-demo-1",
			name: "Nghỉ cuối khóa",
			fromDate: "2027-01-14",
			toDate: "2027-01-14",
			scope: "org",
			mode: "shift",
			createdByUserId: teacher.userId,
		});
		await t.libsql.insert(schema.holidaySessionShift).values({
			id: "sh-tail",
			orgId: "org-demo-1",
			holidayId: "hol-tail",
			classId: "cl-shrink",
			originalDate: "2027-01-14",
			makeupDate: "2027-01-21",
		});

		const preRes = await t.call(
			teacher.token,
			"/api/classes/cl-shrink/curriculum/sync-sessions",
			{ body: { mode: "preview", source: "class-copy" } },
		);
		const pre = (await preRes.json()) as SyncClassSessionsPreviewResponse;
		expect(pre.preview.trimmedTeachingDates).toEqual([
			"2027-01-19",
			"2027-01-21",
		]);
		expect(pre.preview.trimmedTrailingHolidayDates).toEqual(["2027-01-14"]);

		const applyRes = await t.call(
			teacher.token,
			"/api/classes/cl-shrink/curriculum/sync-sessions",
			{
				body: {
					mode: "apply",
					source: "class-copy",
					syncHash: pre.syncHash,
				},
			},
		);
		expect(applyRes.status).toBe(200);

		const shiftsAfter = await t.libsql
			.select()
			.from(schema.holidaySessionShift)
			.where(eq(schema.holidaySessionShift.classId, "cl-shrink"));
		expect(shiftsAfter).toHaveLength(0);

		const undoRes = await t.call(teacher.token, "/api/holidays/hol-tail", {
			method: "DELETE",
		});
		expect(undoRes.status).toBe(200);
	});

	test("AC-3 & AC-4: markPastCompleted=true mixed bucket, in-progress untouched, completed_at=endMs, no feedback trigger, and false keeps upcoming", async () => {
		const t = await setupSyncTestApp({ nowIso: "2027-01-08T12:30:00.000Z" }); // 2027-01-08 19:30 VN
		const teacher = await t.seedStaff("gv1", "teacher", "org-demo-1");
		await t.seedClassWithCopy({
			orgId: "org-demo-1",
			classId: "cl-past",
			sessionsTotal: 4,
			lessonCount: 4,
		});
		await t.seedStudentEnrollment({
			orgId: "org-demo-1",
			classId: "cl-past",
			studentId: "stu-a",
			enrollmentId: "enr-a",
			dates: [
				{
					id: "la-1",
					date: "2027-01-05",
					status: "absent",
					attendance: "excused",
					attendanceNote: "Nghỉ có phép",
				},
				{ id: "la-2", date: "2027-01-07", status: "upcoming" },
				{
					id: "la-3",
					date: "2027-01-08",
					time: "19:00",
					dur: 90,
					status: "upcoming",
				},
				{ id: "la-4", date: "2027-01-12", status: "upcoming" },
			],
		});
		await t.seedStudentEnrollment({
			orgId: "org-demo-1",
			classId: "cl-past",
			studentId: "stu-b",
			enrollmentId: "enr-b",
			dates: [
				{ id: "lb-1", date: "2027-01-05", status: "upcoming" },
				{ id: "lb-2", date: "2027-01-07", status: "upcoming" },
				{
					id: "lb-3",
					date: "2027-01-08",
					time: "19:00",
					dur: 90,
					status: "upcoming",
				},
				{ id: "lb-4", date: "2027-01-12", status: "upcoming" },
			],
		});

		// AC-4: markPastCompleted=false keeps upcoming & protects past sessions.
		const preFalse = await (
			await t.call(
				teacher.token,
				"/api/classes/cl-past/curriculum/sync-sessions",
				{
					body: {
						mode: "preview",
						source: "class-copy",
						markPastCompleted: false,
					},
				},
			)
		).json();
		expect(
			(preFalse as SyncClassSessionsPreviewResponse).preview
				.pastUpcomingSessions.length,
		).toBe(2);
		expect(
			(preFalse as SyncClassSessionsPreviewResponse).preview.syllabusProgress
				.doneAfter,
		).toBe(1);

		// AC-3: markPastCompleted=true marks only unmarked active upcoming rows with completed_at = endMs.
		const preTrue = (await (
			await t.call(
				teacher.token,
				"/api/classes/cl-past/curriculum/sync-sessions",
				{
					body: {
						mode: "preview",
						source: "class-copy",
						markPastCompleted: true,
					},
				},
			)
		).json()) as SyncClassSessionsPreviewResponse;
		await t.libsql.insert(schema.feedbackForm).values({
			id: "fb-form-1",
			title: "Khảo sát mẫu",
			description: "",
			status: "active",
			createdByUserId: teacher.userId,
			createdByEmail: "gv1@test.local",
			updatedByUserId: teacher.userId,
			updatedByEmail: "gv1@test.local",
		});
		await t.libsql.insert(schema.feedbackTriggerRule).values({
			id: "fb-rule-1",
			formId: "fb-form-1",
			triggerType: "session_milestone",
			milestoneSessionNumber: 2,
			scope: "class",
			orgId: "org-demo-1",
			classId: "cl-past",
			uniquenessKey:
				"fb-form-1:class:org-demo-1:cl-past:all:session_milestone:2",
			enabled: true,
			effectiveFrom: new Date("2027-01-08T00:00:00.000Z"),
			createdByUserId: teacher.userId,
			createdByEmail: "gv1@test.local",
		});

		const applyRes = await t.call(
			teacher.token,
			"/api/classes/cl-past/curriculum/sync-sessions",
			{
				body: {
					mode: "apply",
					source: "class-copy",
					markPastCompleted: true,
					syncHash: preTrue.syncHash,
				},
			},
		);
		expect(applyRes.status).toBe(200);

		const dispatches = await t.libsql
			.select()
			.from(schema.feedbackDispatch)
			.where(eq(schema.feedbackDispatch.classId, "cl-past"));
		expect(dispatches).toHaveLength(0);

		const rows = await t.libsql
			.select()
			.from(schema.lesson)
			.where(eq(schema.lesson.classId, "cl-past"));
		const byId = new Map(rows.map((r) => [r.id, r]));
		expect(byId.get("la-1")?.status).toBe("absent");
		expect(byId.get("la-1")?.attendance).toBe("excused");
		expect(byId.get("lb-1")?.status).toBe("completed");
		expect(byId.get("lb-1")?.attendance).toBeNull();
		expect(byId.get("lb-1")?.completedAt?.getTime()).toBe(
			vietnamSessionEndMs("2027-01-05", "19:00", 90),
		);
		expect(byId.get("la-2")?.status).toBe("completed");
		expect(byId.get("lb-2")?.status).toBe("completed");
		expect(byId.get("la-3")?.status).toBe("upcoming");
		expect(byId.get("lb-3")?.status).toBe("upcoming");

		const syLessons = await t.libsql
			.select()
			.from(schema.syllabusLesson)
			.where(eq(schema.syllabusLesson.moduleId, "cl-past-copy-m1"));
		const statuses = syLessons
			.sort((a, b) => a.position - b.position)
			.map((l) => l.status);
		expect(statuses).toEqual(["done", "done", "upcoming", "upcoming"]);
	});

	test("AC-5 & AC-6: Flow 2 switches template atomically while original exists, and keeps #700 pure sync on paused class", async () => {
		const t = await setupSyncTestApp();
		const teacher = await t.seedStaff("gv1", "teacher", "org-demo-1");
		await t.seedTemplate("org-demo-1", "tpl-orig", "Template Gốc", 4);
		await t.seedTemplate("org-demo-1", "tpl-new", "Template Mới", 6);
		await t.seedClassWithCopy({
			orgId: "org-demo-1",
			classId: "cl-flow2",
			sessionsTotal: 4,
			lessonCount: 4,
			sourceTemplateId: "tpl-orig",
		});
		await t.seedStudentEnrollment({
			orgId: "org-demo-1",
			classId: "cl-flow2",
			studentId: "stu-a",
			enrollmentId: "enr-a",
			dates: [
				{ id: "l-1", date: "2027-01-05", status: "completed" },
				{ id: "l-2", date: "2027-01-12", status: "upcoming" },
				{ id: "l-3", date: "2027-01-14", status: "upcoming" },
				{ id: "l-4", date: "2027-01-19", status: "upcoming" },
			],
		});

		const preRes = await t.call(
			teacher.token,
			"/api/classes/cl-flow2/curriculum/sync-sessions",
			{
				body: {
					mode: "preview",
					source: "template",
					templateId: "tpl-new",
				},
			},
		);
		expect(preRes.status).toBe(200);
		const pre = (await preRes.json()) as SyncClassSessionsPreviewResponse;

		const applyRes = await t.call(
			teacher.token,
			"/api/classes/cl-flow2/curriculum/sync",
			{
				body: {
					templateId: "tpl-new",
					syncSessions: true,
					markPastCompleted: true,
					syncHash: pre.syncHash,
				},
			},
		);
		expect(applyRes.status).toBe(200);
		const applied = (await applyRes.json()) as SyncCurriculumResponse;
		expect(applied.sessionSync?.sessionsTotal).toBe(6);
		expect(applied.sessionSync?.addedTeachingCount).toBe(2);

		const [copyAfter] = await t.libsql
			.select()
			.from(schema.syllabus)
			.where(eq(schema.syllabus.id, "cl-flow2-copy"));
		expect(copyAfter?.sourceTemplateId).toBe("tpl-new");
		expect(copyAfter?.totalLessons).toBe(6);

		// AC-6: pause class and run pure #700 sync without syncSessions -> still 200 and preserves lessons.
		await t.libsql
			.update(schema.classTable)
			.set({ status: "paused" })
			.where(eq(schema.classTable.id, "cl-flow2"));
		const pureRes = await t.call(
			teacher.token,
			"/api/classes/cl-flow2/curriculum/sync",
			{ body: { templateId: "tpl-orig" } },
		);
		expect(pureRes.status).toBe(200);
		const lessonsAfter = await t.libsql
			.select()
			.from(schema.lesson)
			.where(eq(schema.lesson.classId, "cl-flow2"));
		expect(lessonsAfter).toHaveLength(6);
	});

	test("AC-7: leaves invoices, removed enrollment history, and re-enrolled priorDates untouched", async () => {
		const t = await setupSyncTestApp();
		const teacher = await t.seedStaff("gv1", "teacher", "org-demo-1");
		await t.seedClassWithCopy({
			orgId: "org-demo-1",
			classId: "cl-inv",
			sessionsTotal: 2,
			lessonCount: 4,
		});
		await t.seedStudentEnrollment({
			orgId: "org-demo-1",
			classId: "cl-inv",
			studentId: "stu-re",
			enrollmentId: "enr-rem",
			status: "removed",
			packageTotal: 2,
			dates: [
				{ id: "lr-1", date: "2027-01-05", status: "completed" },
				{ id: "lr-2", date: "2027-01-19", status: "upcoming" },
			],
		});
		await t.seedStudentEnrollment({
			orgId: "org-demo-1",
			classId: "cl-inv",
			studentId: "stu-re",
			enrollmentId: "enr-act",
			status: "active",
			packageTotal: 1,
			dates: [{ id: "la-1", date: "2027-01-12", status: "upcoming" }],
		});
		await t.seedStudentEnrollment({
			orgId: "org-demo-1",
			classId: "cl-inv",
			studentId: "stu-other",
			enrollmentId: "enr-other",
			status: "active",
			packageTotal: 1,
			dates: [{ id: "lo-1", date: "2027-01-12", status: "upcoming" }],
		});
		await t.seedStudentEnrollment({
			orgId: "org-demo-1",
			classId: "cl-inv",
			studentId: "stu-inv",
			enrollmentId: "enr-inv",
			status: "invited",
		});
		await t.libsql.insert(schema.invoice).values({
			id: "inv-1",
			orgId: "org-demo-1",
			enrollmentId: "enr-act",
			studentId: "stu-re",
			amount: 5000000,
			status: "paid",
		});

		const pre = (await (
			await t.call(
				teacher.token,
				"/api/classes/cl-inv/curriculum/sync-sessions",
				{ body: { mode: "preview", source: "class-copy" } },
			)
		).json()) as SyncClassSessionsPreviewResponse;
		const applyRes = await t.call(
			teacher.token,
			"/api/classes/cl-inv/curriculum/sync-sessions",
			{
				body: {
					mode: "apply",
					source: "class-copy",
					syncHash: pre.syncHash,
				},
			},
		);
		expect(applyRes.status).toBe(200);

		const [invAfter] = await t.libsql
			.select()
			.from(schema.invoice)
			.where(eq(schema.invoice.id, "inv-1"));
		expect(invAfter?.amount).toBe(5000000);
		expect(invAfter?.status).toBe("paid");

		const remLessons = await t.libsql
			.select()
			.from(schema.lesson)
			.where(eq(schema.lesson.enrollmentId, "enr-rem"));
		expect(remLessons).toHaveLength(2);
		const [remPkg] = await t.libsql
			.select()
			.from(schema.sessionPackage)
			.where(eq(schema.sessionPackage.enrollmentId, "enr-rem"));
		expect(remPkg?.total).toBe(2);

		// Re-enrolled student skipped 2027-01-19 (occupied by removed enrollment), gets 2027-01-21, 2027-01-26, 2027-01-28.
		// Wait: allOccupiedDates also includes 2027-01-19, so both active enrollments get the 3 new future slots -> total 4.
		const [actPkg] = await t.libsql
			.select()
			.from(schema.sessionPackage)
			.where(eq(schema.sessionPackage.enrollmentId, "enr-act"));
		expect(actPkg?.total).toBe(4);
		const [otherPkg] = await t.libsql
			.select()
			.from(schema.sessionPackage)
			.where(eq(schema.sessionPackage.enrollmentId, "enr-other"));
		expect(otherPkg?.total).toBe(4);
		const actDates = (
			await t.libsql
				.select({ date: schema.lesson.date })
				.from(schema.lesson)
				.where(eq(schema.lesson.enrollmentId, "enr-act"))
		)
			.map((r) => r.date)
			.sort();
		expect(actDates).toEqual([
			"2027-01-12",
			"2027-01-21",
			"2027-01-26",
			"2027-01-28",
		]);
	});

	test("AC-8, AC-9, AC-10, AC-11: RBAC, Anti-IDOR, CSRF, and guardrails", async () => {
		const t = await setupSyncTestApp();
		const teacher = await t.seedStaff("gv1", "teacher", "org-demo-1");
		const ta = await t.seedStaff("ta1", "ta", "org-demo-1");
		const other = await t.seedStaff("gv2", "teacher", "org-demo-2");
		await t.seedClassWithCopy({
			orgId: "org-demo-1",
			classId: "cl-guard",
			sessionsTotal: 3,
			lessonCount: 1,
		});
		await t.seedStudentEnrollment({
			orgId: "org-demo-1",
			classId: "cl-guard",
			studentId: "stu-g",
			enrollmentId: "enr-g",
			dates: [
				{ id: "lg-1", date: "2027-01-05", status: "completed" },
				{ id: "lg-2", date: "2027-01-07", status: "completed" },
				{ id: "lg-3", date: "2027-01-12", status: "upcoming" },
			],
		});

		expect(
			(
				await t.call(null, "/api/classes/cl-guard/curriculum/sync-sessions", {
					body: { mode: "preview", source: "class-copy" },
				})
			).status,
		).toBe(401);
		expect(
			(
				await t.call(
					ta.token,
					"/api/classes/cl-guard/curriculum/sync-sessions",
					{
						body: { mode: "preview", source: "class-copy" },
					},
				)
			).status,
		).toBe(403);
		expect(
			(
				await t.call(
					teacher.token,
					"/api/classes/cl-guard/curriculum/sync-sessions",
					{
						origin: "https://evil.example",
						body: { mode: "preview", source: "class-copy" },
					},
				)
			).status,
		).toBe(403);
		expect(
			(
				await t.call(
					other.token,
					"/api/classes/cl-guard/curriculum/sync-sessions",
					{ body: { mode: "preview", source: "class-copy" } },
				)
			).status,
		).toBe(404);
		// Class copy passed as templateId -> 404.
		expect(
			(
				await t.call(
					teacher.token,
					"/api/classes/cl-guard/curriculum/sync-sessions",
					{
						body: {
							mode: "preview",
							source: "template",
							templateId: "cl-guard-copy",
						},
					},
				)
			).status,
		).toBe(404);

		// Target fewer than protected sessions -> 409 SYLLABUS_FEWER_THAN_PROTECTED_SESSIONS.
		const belowRes = await t.call(
			teacher.token,
			"/api/classes/cl-guard/curriculum/sync-sessions",
			{ body: { mode: "preview", source: "class-copy" } },
		);
		expect(belowRes.status).toBe(409);
		expect(((await belowRes.json()) as { code: string }).code).toBe(
			"SYLLABUS_FEWER_THAN_PROTECTED_SESSIONS",
		);

		// Pause class -> 409 CLASS_PAUSED.
		await t.libsql
			.update(schema.classTable)
			.set({ status: "paused" })
			.where(eq(schema.classTable.id, "cl-guard"));
		const pausedRes = await t.call(
			teacher.token,
			"/api/classes/cl-guard/curriculum/sync-sessions",
			{ body: { mode: "preview", source: "class-copy" } },
		);
		expect(pausedRes.status).toBe(409);
		expect(((await pausedRes.json()) as { code: string }).code).toBe(
			"CLASS_PAUSED",
		);

		// Remaining guardrails: manual mode, class_session rows, legacy undated, invalid schedule, empty/too-many/too-large/holiday-cap, assignments/materials/absence-shift.
		await t.seedClassWithCopy({
			orgId: "org-demo-1",
			classId: "cl-manual",
			sessionsTotal: 2,
			lessonCount: 2,
			schedulingMode: "manual",
		});
		expect(
			(
				(await (
					await t.call(
						teacher.token,
						"/api/classes/cl-manual/curriculum/sync-sessions",
						{ body: { mode: "preview", source: "class-copy" } },
					)
				).json()) as { code: string }
			).code,
		).toBe("MANUAL_CLASS_NOT_SUPPORTED");

		await t.seedClassWithCopy({
			orgId: "org-demo-1",
			classId: "cl-cs",
			sessionsTotal: 2,
			lessonCount: 2,
		});
		await t.libsql.insert(schema.classSession).values({
			id: "cs-1",
			orgId: "org-demo-1",
			classId: "cl-cs",
			date: "2027-01-12",
			time: "19:00",
			dur: 90,
		});
		expect(
			(
				(await (
					await t.call(
						teacher.token,
						"/api/classes/cl-cs/curriculum/sync-sessions",
						{ body: { mode: "preview", source: "class-copy" } },
					)
				).json()) as { code: string }
			).code,
		).toBe("MANUAL_CLASS_NOT_SUPPORTED");

		await t.seedClassWithCopy({
			orgId: "org-demo-1",
			classId: "cl-legacy",
			sessionsTotal: 1,
			lessonCount: 1,
		});
		await t.seedStudentEnrollment({
			orgId: "org-demo-1",
			classId: "cl-legacy",
			studentId: "stu-leg",
			enrollmentId: "enr-leg",
			dates: [{ id: "l-leg", date: null }],
		});
		const legRes = await t.call(
			teacher.token,
			"/api/classes/cl-legacy/curriculum/sync-sessions",
			{ body: { mode: "preview", source: "class-copy" } },
		);
		expect(legRes.status).toBe(422);
		expect(((await legRes.json()) as { code: string }).code).toBe(
			"LEGACY_UNDATED_CLASS",
		);

		await t.seedClassWithCopy({
			orgId: "org-demo-1",
			classId: "cl-badsched",
			sessionsTotal: 1,
			lessonCount: 3,
			schedule: "free text",
		});
		await t.seedStudentEnrollment({
			orgId: "org-demo-1",
			classId: "cl-badsched",
			studentId: "stu-bs",
			enrollmentId: "enr-bs",
			dates: [{ id: "l-bs", date: "2027-01-12" }],
		});
		const badSchedRes = await t.call(
			teacher.token,
			"/api/classes/cl-badsched/curriculum/sync-sessions",
			{ body: { mode: "preview", source: "class-copy" } },
		);
		expect(badSchedRes.status).toBe(422);
		expect(((await badSchedRes.json()) as { code: string }).code).toBe(
			"CURRICULUM_INVALID_CLASS_SCHEDULE",
		);

		await t.seedTemplate("org-demo-1", "tpl-empty", "Rỗng", 0);
		expect(
			(
				(await (
					await t.call(
						teacher.token,
						"/api/classes/cl-badsched/curriculum/sync-sessions",
						{
							body: {
								mode: "preview",
								source: "template",
								templateId: "tpl-empty",
							},
						},
					)
				).json()) as { code: string }
			).code,
		).toBe("CURRICULUM_EMPTY_TEMPLATE");

		await t.seedTemplate("org-demo-1", "tpl-53", "Quá 52", 53);
		expect(
			(
				(await (
					await t.call(
						teacher.token,
						"/api/classes/cl-badsched/curriculum/sync-sessions",
						{
							body: {
								mode: "preview",
								source: "template",
								templateId: "tpl-53",
							},
						},
					)
				).json()) as { code: string }
			).code,
		).toBe("CURRICULUM_TOO_MANY_LESSONS");

		await t.seedTemplate("org-demo-1", "tpl-huge", "Quá 500", 50, {
			moduleCount: 460,
		});
		expect(
			(
				(await (
					await t.call(
						teacher.token,
						"/api/classes/cl-badsched/curriculum/sync-sessions",
						{
							body: {
								mode: "preview",
								source: "template",
								templateId: "tpl-huge",
							},
						},
					)
				).json()) as { code: string }
			).code,
		).toBe("CURRICULUM_TEMPLATE_TOO_LARGE");

		await t.seedClassWithCopy({
			orgId: "org-demo-1",
			classId: "cl-holcap",
			sessionsTotal: 1,
			lessonCount: 3,
		});
		await t.seedStudentEnrollment({
			orgId: "org-demo-1",
			classId: "cl-holcap",
			studentId: "stu-hc",
			enrollmentId: "enr-hc",
			dates: [{ id: "l-hc", date: "2027-01-12" }],
		});
		await t.libsql.insert(schema.organizationHoliday).values({
			id: "hol-cap",
			orgId: "org-demo-1",
			name: "Nghỉ dài",
			fromDate: "2027-01-01",
			toDate: "2029-12-31",
			scope: "classes",
			mode: "shift",
			createdByUserId: teacher.userId,
		});
		await t.libsql.insert(schema.organizationHolidayClass).values({
			id: "holc-cap",
			holidayId: "hol-cap",
			classId: "cl-holcap",
		});
		const holCapRes = await t.call(
			teacher.token,
			"/api/classes/cl-holcap/curriculum/sync-sessions",
			{ body: { mode: "preview", source: "class-copy" } },
		);
		expect(holCapRes.status).toBe(422);
		expect(((await holCapRes.json()) as { code: string }).code).toBe(
			"CURRICULUM_HOLIDAY_SCAN_CAP",
		);

		// Trim guardrails: assignment, material, absence shift.
		await t.seedClassWithCopy({
			orgId: "org-demo-1",
			classId: "cl-trim",
			sessionsTotal: 2,
			lessonCount: 1,
		});
		await t.seedStudentEnrollment({
			orgId: "org-demo-1",
			classId: "cl-trim",
			studentId: "stu-tr",
			enrollmentId: "enr-tr",
			dates: [
				{ id: "lt-1", date: "2027-01-05", status: "completed" },
				{ id: "lt-2", date: "2027-01-12", status: "upcoming" },
			],
		});
		await t.libsql.insert(schema.material).values({
			id: "mat-tr",
			orgId: "org-demo-1",
			title: "Mat",
			kind: "link",
			url: "https://example.com/mat",
			createdBy: "teacher",
		});
		await t.libsql.insert(schema.lessonMaterial).values({
			orgId: "org-demo-1",
			classId: "cl-trim",
			date: "2027-01-12",
			materialId: "mat-tr",
		});
		expect(
			(
				(await (
					await t.call(
						teacher.token,
						"/api/classes/cl-trim/curriculum/sync-sessions",
						{ body: { mode: "preview", source: "class-copy" } },
					)
				).json()) as { code: string }
			).code,
		).toBe("TRIM_DATES_HAVE_MATERIALS");

		await t.libsql.insert(schema.assignmentPrompt).values({
			id: "pr-tr",
			orgId: "org-demo-1",
			task: "task2",
			genre: "essay",
			title: "Prompt mẫu",
			prompt: "Write",
		});
		await t.libsql.insert(schema.classAssignment).values({
			id: "ca-tr",
			orgId: "org-demo-1",
			classId: "cl-trim",
			promptId: "pr-tr",
			title: "BT mẫu",
			due: "2027-01-20",
			sessionDate: "2027-01-12",
		});
		expect(
			(
				(await (
					await t.call(
						teacher.token,
						"/api/classes/cl-trim/curriculum/sync-sessions",
						{ body: { mode: "preview", source: "class-copy" } },
					)
				).json()) as { code: string }
			).code,
		).toBe("TRIM_DATES_HAVE_ASSIGNMENTS");

		await t.libsql
			.update(schema.lesson)
			.set({ status: "absent", attendance: "excused_shift" })
			.where(eq(schema.lesson.id, "lt-1"));
		await t.libsql.insert(schema.lesson).values({
			id: "lt-3-grp",
			orgId: "org-demo-1",
			classId: "cl-trim",
			enrollmentId: "enr-tr",
			day: 4,
			time: "19:00",
			dur: 90,
			date: "2027-01-14",
			type: "1:1",
			status: "upcoming",
			topic: "",
			zoom: "",
		});
		await t.libsql.insert(schema.attendanceAbsenceShift).values({
			id: "aas-tr",
			orgId: "org-demo-1",
			classId: "cl-trim",
			enrollmentId: "enr-tr",
			sourceLessonId: "lt-1",
			makeupLessonId: "lt-3-grp",
			originalDate: "2027-01-05",
			makeupDate: "2027-01-14",
		});
		expect(
			(
				(await (
					await t.call(
						teacher.token,
						"/api/classes/cl-trim/curriculum/sync-sessions",
						{ body: { mode: "preview", source: "class-copy" } },
					)
				).json()) as { code: string }
			).code,
		).toBe("TRIM_DATES_HAVE_ABSENCE_SHIFT");
	});

	test("AC-12: preserves R2, external URL, and expired recordings; deletes non-recording meeting; calls Zoom delete post-commit", async () => {
		const deleteMeeting = vi.fn(async () => undefined);
		const updateMeeting = vi.fn(async () => undefined);
		const zoomStub = {
			deleteMeeting,
			updateMeeting,
		} as unknown as ZoomClient;

		const t = await setupSyncTestApp({ zoomClient: zoomStub });
		const teacher = await t.seedStaff("gv1", "teacher", "org-demo-1");
		await t.seedClassWithCopy({
			orgId: "org-demo-1",
			classId: "cl-rec",
			sessionsTotal: 5,
			lessonCount: 1,
		});
		await t.seedStudentEnrollment({
			orgId: "org-demo-1",
			classId: "cl-rec",
			studentId: "stu-r",
			enrollmentId: "enr-r",
			dates: [
				{ id: "lr-0", date: "2027-01-05", status: "completed" },
				{ id: "lr-a", date: "2027-01-12", status: "upcoming" },
				{ id: "lr-b", date: "2027-01-14", status: "upcoming" },
				{ id: "lr-c", date: "2027-01-19", status: "upcoming" },
				{ id: "lr-d", date: "2027-01-21", status: "upcoming" },
			],
		});
		await t.libsql.insert(schema.classSessionMeeting).values([
			{
				id: "m-a",
				orgId: "org-demo-1",
				classId: "cl-rec",
				date: "2027-01-12",
				joinUrl: "https://zoom.us/j/a",
				zoomMeetingId: "z-a",
				recordingStorageKey: "org/cl/a.mp4",
				recordingUrl: "",
				recordingStatus: "ready",
			},
			{
				id: "m-b",
				orgId: "org-demo-1",
				classId: "cl-rec",
				date: "2027-01-14",
				joinUrl: "https://zoom.us/j/b",
				zoomMeetingId: "z-b",
				recordingStorageKey: null,
				recordingUrl: "https://ext.example/b",
				recordingStatus: "ready",
			},
			{
				id: "m-c",
				orgId: "org-demo-1",
				classId: "cl-rec",
				date: "2027-01-19",
				joinUrl: "https://zoom.us/j/c",
				zoomMeetingId: "z-c",
				recordingStorageKey: null,
				recordingUrl: "",
				recordingStatus: "expired",
			},
			{
				id: "m-d",
				orgId: "org-demo-1",
				classId: "cl-rec",
				date: "2027-01-21",
				joinUrl: "https://zoom.us/j/d",
				zoomMeetingId: "z-d",
				recordingStorageKey: null,
				recordingUrl: "",
				recordingStatus: "none",
			},
		]);

		const pre = (await (
			await t.call(
				teacher.token,
				"/api/classes/cl-rec/curriculum/sync-sessions",
				{ body: { mode: "preview", source: "class-copy" } },
			)
		).json()) as SyncClassSessionsPreviewResponse;
		expect(pre.preview.preservedRecordingDates).toEqual([
			"2027-01-12",
			"2027-01-14",
			"2027-01-19",
		]);

		const applyRes = await t.call(
			teacher.token,
			"/api/classes/cl-rec/curriculum/sync-sessions",
			{
				body: {
					mode: "apply",
					source: "class-copy",
					syncHash: pre.syncHash,
				},
			},
		);
		expect(applyRes.status).toBe(200);

		const meetings = await t.libsql
			.select()
			.from(schema.classSessionMeeting)
			.where(eq(schema.classSessionMeeting.classId, "cl-rec"));
		const byDate = new Map(meetings.map((m) => [m.date, m]));
		expect(byDate.has("2027-01-21")).toBe(false);
		expect(byDate.get("2027-01-12")?.recordingStorageKey).toBe("org/cl/a.mp4");
		expect(byDate.get("2027-01-12")?.zoomMeetingId).toBeNull();
		expect(byDate.get("2027-01-12")?.joinUrl).toBe("");
		expect(byDate.get("2027-01-14")?.recordingUrl).toBe(
			"https://ext.example/b",
		);
		expect(byDate.get("2027-01-19")?.recordingStatus).toBe("expired");
		expect(deleteMeeting).toHaveBeenCalledTimes(4);

		// Verify updateMeeting called on Flow 2 future title change.
		await t.seedTemplate("org-demo-1", "tpl-zoom-title", "Template Zoom V2", 1);
		await t.libsql
			.update(schema.classSessionMeeting)
			.set({
				zoomMeetingId: "z-keep",
				joinUrl: "https://zoom.us/j/keep",
				recordingStorageKey: null,
				recordingUrl: "",
				recordingStatus: "none",
			})
			.where(eq(schema.classSessionMeeting.id, "m-a"));
		await t.libsql
			.update(schema.lesson)
			.set({ date: "2027-01-12", status: "upcoming" })
			.where(eq(schema.lesson.id, "lr-0"));
		const preUp = (await (
			await t.call(
				teacher.token,
				"/api/classes/cl-rec/curriculum/sync-sessions",
				{
					body: {
						mode: "preview",
						source: "template",
						templateId: "tpl-zoom-title",
					},
				},
			)
		).json()) as SyncClassSessionsPreviewResponse;
		expect(preUp.preview.zoomUpdatedCount).toBe(1);
		const upRes = await t.call(
			teacher.token,
			"/api/classes/cl-rec/curriculum/sync",
			{
				body: {
					templateId: "tpl-zoom-title",
					syncSessions: true,
					syncHash: preUp.syncHash,
				},
			},
		);
		expect(upRes.status).toBe(200);
		expect(updateMeeting).toHaveBeenCalledTimes(1);
	});

	test("AC-14: zero-lesson class updates sessions_total and re-run is idempotent no-op", async () => {
		const t = await setupSyncTestApp();
		const teacher = await t.seedStaff("gv1", "teacher", "org-demo-1");
		await t.seedClassWithCopy({
			orgId: "org-demo-1",
			classId: "cl-zero",
			sessionsTotal: 4,
			lessonCount: 6,
		});
		const pre1 = (await (
			await t.call(
				teacher.token,
				"/api/classes/cl-zero/curriculum/sync-sessions",
				{ body: { mode: "preview", source: "class-copy" } },
			)
		).json()) as SyncClassSessionsPreviewResponse;
		expect(pre1.preview.isZeroLessonClass).toBe(true);
		expect(pre1.preview.isNoOp).toBe(false);

		const app1 = (await (
			await t.call(
				teacher.token,
				"/api/classes/cl-zero/curriculum/sync-sessions",
				{
					body: {
						mode: "apply",
						source: "class-copy",
						syncHash: pre1.syncHash,
					},
				},
			)
		).json()) as SyncClassSessionsApplyResponse;
		expect(app1.applied).toBe(true);
		expect(app1.sessionsTotal).toBe(6);

		const pre2 = (await (
			await t.call(
				teacher.token,
				"/api/classes/cl-zero/curriculum/sync-sessions",
				{ body: { mode: "preview", source: "class-copy" } },
			)
		).json()) as SyncClassSessionsPreviewResponse;
		expect(pre2.preview.isNoOp).toBe(true);
		const app2 = (await (
			await t.call(
				teacher.token,
				"/api/classes/cl-zero/curriculum/sync-sessions",
				{
					body: {
						mode: "apply",
						source: "class-copy",
						syncHash: pre2.syncHash,
					},
				},
			)
		).json()) as SyncClassSessionsApplyResponse;
		expect(app2.applied).toBe(false);
	});

	test("AC-13: 7 race/CAS tests rollback atomically on concurrent state changes", async () => {
		const scenarios: Array<{
			name: string;
			mutate: (
				t: Awaited<ReturnType<typeof setupSyncTestApp>>,
			) => Promise<void>;
			expectedCode: string;
		}> = [
			{
				name: "1. concurrent attendance change",
				mutate: async (t) => {
					await t.libsql
						.update(schema.lesson)
						.set({ status: "absent", attendance: "excused" })
						.where(eq(schema.lesson.id, "lr-2"));
				},
				expectedCode: "SYNC_HASH_MISMATCH",
			},
			{
				name: "2. concurrent class pause",
				mutate: async (t) => {
					await t.libsql
						.update(schema.classTable)
						.set({ status: "paused" })
						.where(eq(schema.classTable.id, "cl-race"));
				},
				expectedCode: "CLASS_PAUSED",
			},
			{
				name: "3. concurrent schedule change",
				mutate: async (t) => {
					await t.libsql
						.update(schema.classTable)
						.set({ startDate: "2027-01-06" })
						.where(eq(schema.classTable.id, "cl-race"));
				},
				expectedCode: "SYNC_HASH_MISMATCH",
			},
			{
				name: "4. concurrent active enrollment added",
				mutate: async (t) => {
					await t.seedStudentEnrollment({
						orgId: "org-demo-1",
						classId: "cl-race",
						studentId: "stu-new",
						enrollmentId: "enr-new",
						dates: [],
					});
				},
				expectedCode: "SYNC_HASH_MISMATCH",
			},
			{
				name: "5. concurrent syllabus_lesson added",
				mutate: async (t) => {
					await t.libsql.insert(schema.syllabusLesson).values({
						id: "sl-extra",
						orgId: "org-demo-1",
						moduleId: "cl-race-copy-m1",
						title: "Extra",
						objectives: "",
						materials: "",
						kind: "lesson",
						status: "upcoming",
						position: 9,
					});
				},
				expectedCode: "SYNC_HASH_MISMATCH",
			},
			{
				name: "6. concurrent R2 recording synced on trimmed date",
				mutate: async (t) => {
					await t.libsql.insert(schema.classSessionMeeting).values({
						id: "m-race",
						orgId: "org-demo-1",
						classId: "cl-race",
						date: "2027-01-14",
						joinUrl: "",
						recordingStorageKey: "org/cl/race.mp4",
						recordingUrl: "",
						recordingStatus: "ready",
					});
				},
				expectedCode: "SYNC_HASH_MISMATCH",
			},
			{
				name: "7. concurrent lesson_material attached on trimmed date",
				mutate: async (t) => {
					await t.libsql.insert(schema.material).values({
						id: "mat-race",
						orgId: "org-demo-1",
						title: "Mat",
						kind: "link",
						url: "https://example.com/m",
						createdBy: "teacher",
					});
					await t.libsql.insert(schema.lessonMaterial).values({
						orgId: "org-demo-1",
						classId: "cl-race",
						date: "2027-01-14",
						materialId: "mat-race",
					});
				},
				expectedCode: "TRIM_DATES_HAVE_MATERIALS",
			},
		];

		for (const sc of scenarios) {
			const t = await setupSyncTestApp();
			const teacher = await t.seedStaff("gv1", "teacher", "org-demo-1");
			await t.seedClassWithCopy({
				orgId: "org-demo-1",
				classId: "cl-race",
				sessionsTotal: 3,
				lessonCount: 2,
			});
			await t.seedStudentEnrollment({
				orgId: "org-demo-1",
				classId: "cl-race",
				studentId: "stu-r",
				enrollmentId: "enr-r",
				dates: [
					{ id: "lr-1", date: "2027-01-05", status: "completed" },
					{ id: "lr-2", date: "2027-01-12", status: "upcoming" },
					{ id: "lr-3", date: "2027-01-14", status: "upcoming" },
				],
			});

			const pre = (await (
				await t.call(
					teacher.token,
					"/api/classes/cl-race/curriculum/sync-sessions",
					{ body: { mode: "preview", source: "class-copy" } },
				)
			).json()) as SyncClassSessionsPreviewResponse;

			t.setDbWriteInterceptor(async () => {
				await sc.mutate(t);
				return true;
			});

			const applyRes = await t.call(
				teacher.token,
				"/api/classes/cl-race/curriculum/sync-sessions",
				{
					body: {
						mode: "apply",
						source: "class-copy",
						syncHash: pre.syncHash,
					},
				},
			);
			expect(applyRes.status, sc.name).toBe(409);
			expect(((await applyRes.json()) as { code: string }).code, sc.name).toBe(
				sc.expectedCode,
			);
			// Ensure trimmed row lr-3 was rolled back.
			const lr3 = await t.libsql
				.select()
				.from(schema.lesson)
				.where(eq(schema.lesson.id, "lr-3"));
			expect(lr3, sc.name).toHaveLength(1);
		}
	});

	test("D1 stress test (ADR-9): 25 active students x 52 sessions with 500-node template stays <=100 binds/stmt and <500 stmts", async () => {
		const t = await setupSyncTestApp();
		const teacher = await t.seedStaff("gv1", "teacher", "org-demo-1");
		const matIds: string[] = [];
		for (let i = 0; i < 200; i += 1) {
			const matId = `mat-s-${i + 1}`;
			matIds.push(matId);
			await t.libsql.insert(schema.material).values({
				id: matId,
				orgId: "org-demo-1",
				title: `Material ${i + 1}`,
				kind: "link",
				url: `https://example.com/${i + 1}`,
				createdBy: "teacher",
			});
		}
		await t.seedTemplate("org-demo-1", "tpl-big", "Template 52", 52, {
			moduleCount: 10,
			materialIds: matIds,
		});
		await t.seedClassWithCopy({
			orgId: "org-demo-1",
			classId: "cl-big",
			sessionsTotal: 2,
			lessonCount: 2,
			sourceTemplateId: "tpl-big",
		});
		for (let s = 0; s < 25; s += 1) {
			await t.seedStudentEnrollment({
				orgId: "org-demo-1",
				classId: "cl-big",
				studentId: `stu-${s + 1}`,
				enrollmentId: `enr-${s + 1}`,
				packageTotal: 2,
				dates: [
					{ id: `l-${s + 1}-1`, date: "2027-01-05", status: "completed" },
					{ id: `l-${s + 1}-2`, date: "2027-01-07", status: "completed" },
				],
			});
		}

		const pre = (await (
			await t.call(
				teacher.token,
				"/api/classes/cl-big/curriculum/sync-sessions",
				{
					body: {
						mode: "preview",
						source: "template",
						templateId: "tpl-big",
					},
				},
			)
		).json()) as SyncClassSessionsPreviewResponse;

		t.batchAudits.length = 0;
		const applyRes = await t.call(
			teacher.token,
			"/api/classes/cl-big/curriculum/sync",
			{
				body: {
					templateId: "tpl-big",
					syncSessions: true,
					markPastCompleted: true,
					syncHash: pre.syncHash,
				},
			},
		);
		expect(applyRes.status).toBe(200);
		expect(t.batchAudits.length).toBeGreaterThan(0);
		for (const audit of t.batchAudits) {
			expect(audit.maxBindParams).toBeLessThanOrEqual(100);
			expect(audit.statementCount).toBeLessThan(500);
		}
		const [pkg] = await t.libsql
			.select()
			.from(schema.sessionPackage)
			.where(eq(schema.sessionPackage.enrollmentId, "enr-1"));
		expect(pkg?.total).toBe(52);
	});

	test("P0-1: counts legacy (absent, NULL) rows toward session_package.total matching preview", async () => {
		const t = await setupSyncTestApp();
		const teacher = await t.seedStaff("gv1", "teacher", "org-demo-1");
		await t.seedClassWithCopy({
			orgId: "org-demo-1",
			classId: "cl-3vl",
			sessionsTotal: 2,
			lessonCount: 4,
		});
		await t.seedStudentEnrollment({
			orgId: "org-demo-1",
			classId: "cl-3vl",
			studentId: "stu-3vl",
			enrollmentId: "enr-3vl",
			packageTotal: 2,
			dates: [
				{
					id: "l-3vl-1",
					date: "2027-01-05",
					status: "absent",
					attendance: null,
				},
				{ id: "l-3vl-2", date: "2027-01-12", status: "upcoming" },
			],
		});

		const preRes = await t.call(
			teacher.token,
			"/api/classes/cl-3vl/curriculum/sync-sessions",
			{ body: { mode: "preview", source: "class-copy" } },
		);
		expect(preRes.status).toBe(200);
		const pre = (await preRes.json()) as SyncClassSessionsPreviewResponse;
		expect(pre.preview.packageImpact.afterMin).toBe(4);

		const applyRes = await t.call(
			teacher.token,
			"/api/classes/cl-3vl/curriculum/sync-sessions",
			{
				body: {
					mode: "apply",
					source: "class-copy",
					syncHash: pre.syncHash,
				},
			},
		);
		expect(applyRes.status).toBe(200);

		const [clsAfter] = await t.libsql
			.select()
			.from(schema.classTable)
			.where(eq(schema.classTable.id, "cl-3vl"));
		expect(clsAfter?.sessionsTotal).toBe(4);
		const [pkgAfter] = await t.libsql
			.select()
			.from(schema.sessionPackage)
			.where(eq(schema.sessionPackage.enrollmentId, "enr-3vl"));
		expect(pkgAfter?.total).toBe(4);
	});

	test("P0-2: scattered multi-student absence shifts stay no-op on same count and preserve session_package.total on grow", async () => {
		const t = await setupSyncTestApp();
		const teacher = await t.seedStaff("gv1", "teacher", "org-demo-1");
		await t.seedClassWithCopy({
			orgId: "org-demo-1",
			classId: "cl-multi-abs",
			sessionsTotal: 3,
			lessonCount: 3,
		});
		await t.libsql
			.update(schema.syllabusLesson)
			.set({ status: "done" })
			.where(eq(schema.syllabusLesson.id, "cl-multi-abs-copy-l-1"));
		await t.seedStudentEnrollment({
			orgId: "org-demo-1",
			classId: "cl-multi-abs",
			studentId: "stu-a",
			enrollmentId: "enr-a",
			packageTotal: 3,
			dates: [
				{
					id: "ma-a1",
					date: "2027-01-05",
					status: "absent",
					attendance: "excused_shift",
				},
				{
					id: "ma-a2",
					date: "2027-01-07",
					status: "absent",
					attendance: "excused_shift",
				},
				{ id: "ma-a3", date: "2027-01-12", status: "upcoming" },
				{ id: "ma-a-mk1", date: "2027-01-14", status: "upcoming" },
				{ id: "ma-a-mk2", date: "2027-01-19", status: "upcoming" },
			],
		});
		await t.seedStudentEnrollment({
			orgId: "org-demo-1",
			classId: "cl-multi-abs",
			studentId: "stu-b",
			enrollmentId: "enr-b",
			packageTotal: 3,
			dates: [
				{
					id: "ma-b1",
					date: "2027-01-05",
					status: "completed",
					attendance: "present",
				},
				{
					id: "ma-b2",
					date: "2027-01-07",
					status: "absent",
					attendance: "excused_shift",
				},
				{ id: "ma-b3", date: "2027-01-12", status: "upcoming" },
				{ id: "ma-b-mk2", date: "2027-01-14", status: "upcoming" },
			],
		});
		await t.libsql.insert(schema.attendanceAbsenceShift).values([
			{
				id: "mas-1",
				orgId: "org-demo-1",
				classId: "cl-multi-abs",
				enrollmentId: "enr-a",
				sourceLessonId: "ma-a1",
				makeupLessonId: "ma-a-mk1",
				originalDate: "2027-01-05",
				makeupDate: "2027-01-14",
			},
			{
				id: "mas-2",
				orgId: "org-demo-1",
				classId: "cl-multi-abs",
				enrollmentId: "enr-b",
				sourceLessonId: "ma-b2",
				makeupLessonId: "ma-b-mk2",
				originalDate: "2027-01-07",
				makeupDate: "2027-01-14",
			},
			{
				id: "mas-3",
				orgId: "org-demo-1",
				classId: "cl-multi-abs",
				enrollmentId: "enr-a",
				sourceLessonId: "ma-a2",
				makeupLessonId: "ma-a-mk2",
				originalDate: "2027-01-07",
				makeupDate: "2027-01-19",
			},
		]);

		const samePreRes = await t.call(
			teacher.token,
			"/api/classes/cl-multi-abs/curriculum/sync-sessions",
			{ body: { mode: "preview", source: "class-copy" } },
		);
		expect(samePreRes.status).toBe(200);
		const samePre =
			(await samePreRes.json()) as SyncClassSessionsPreviewResponse;
		expect(samePre.preview.direction).toBe("same");
		expect(samePre.preview.beforeTeachingCount).toBe(3);
		expect(samePre.preview.isNoOp).toBe(true);

		await t.seedTemplate("org-demo-1", "tpl-multi-5", "Mẫu 5 bài", 5);
		const growPreRes = await t.call(
			teacher.token,
			"/api/classes/cl-multi-abs/curriculum/sync-sessions",
			{
				body: {
					mode: "preview",
					source: "template",
					templateId: "tpl-multi-5",
				},
			},
		);
		expect(growPreRes.status).toBe(200);
		const growPre =
			(await growPreRes.json()) as SyncClassSessionsPreviewResponse;
		expect(growPre.preview.beforeTeachingCount).toBe(3);
		expect(growPre.preview.afterTeachingCount).toBe(5);
		expect(growPre.preview.addedSessions).toHaveLength(2);

		const growApplyRes = await t.call(
			teacher.token,
			"/api/classes/cl-multi-abs/curriculum/sync",
			{
				body: {
					templateId: "tpl-multi-5",
					syncSessions: true,
					markPastCompleted: true,
					syncHash: growPre.syncHash,
				},
			},
		);
		expect(growApplyRes.status).toBe(200);
		const [clsAfter] = await t.libsql
			.select()
			.from(schema.classTable)
			.where(eq(schema.classTable.id, "cl-multi-abs"));
		expect(clsAfter?.sessionsTotal).toBe(5);
		for (const enrId of ["enr-a", "enr-b"]) {
			const [pkg] = await t.libsql
				.select()
				.from(schema.sessionPackage)
				.where(eq(schema.sessionPackage.enrollmentId, enrId));
			expect(pkg?.total).toBe(5);
		}
	});

	test("P1-2: removed enrollment absence shift does not block trimming active enrollment sessions", async () => {
		const t = await setupSyncTestApp();
		const teacher = await t.seedStaff("gv1", "teacher", "org-demo-1");
		await t.seedClassWithCopy({
			orgId: "org-demo-1",
			classId: "cl-rem-abs",
			sessionsTotal: 3,
			lessonCount: 2,
		});
		await t.seedStudentEnrollment({
			orgId: "org-demo-1",
			classId: "cl-rem-abs",
			studentId: "stu-rem",
			enrollmentId: "enr-rem",
			status: "removed",
			packageTotal: 2,
			dates: [
				{
					id: "ra-r1",
					date: "2027-01-14",
					status: "absent",
					attendance: "excused_shift",
				},
				{ id: "ra-r2", date: "2027-01-21", status: "upcoming" },
			],
		});
		await t.libsql.insert(schema.attendanceAbsenceShift).values({
			id: "ra-as-rem",
			orgId: "org-demo-1",
			classId: "cl-rem-abs",
			enrollmentId: "enr-rem",
			sourceLessonId: "ra-r1",
			makeupLessonId: "ra-r2",
			originalDate: "2027-01-14",
			makeupDate: "2027-01-21",
		});
		await t.seedStudentEnrollment({
			orgId: "org-demo-1",
			classId: "cl-rem-abs",
			studentId: "stu-act",
			enrollmentId: "enr-act",
			status: "active",
			packageTotal: 3,
			dates: [
				{
					id: "ra-a1",
					date: "2027-01-05",
					status: "completed",
					attendance: "present",
				},
				{ id: "ra-a2", date: "2027-01-12", status: "upcoming" },
				{ id: "ra-a3", date: "2027-01-14", status: "upcoming" },
			],
		});

		const preRes = await t.call(
			teacher.token,
			"/api/classes/cl-rem-abs/curriculum/sync-sessions",
			{ body: { mode: "preview", source: "class-copy" } },
		);
		expect(preRes.status).toBe(200);
		const pre = (await preRes.json()) as SyncClassSessionsPreviewResponse;
		expect(pre.preview.trimmedTeachingDates).toEqual(["2027-01-14"]);

		const applyRes = await t.call(
			teacher.token,
			"/api/classes/cl-rem-abs/curriculum/sync-sessions",
			{
				body: {
					mode: "apply",
					source: "class-copy",
					syncHash: pre.syncHash,
				},
			},
		);
		expect(applyRes.status).toBe(200);

		const actLessons = await t.libsql
			.select()
			.from(schema.lesson)
			.where(eq(schema.lesson.enrollmentId, "enr-act"));
		expect(actLessons.map((l) => l.date).sort()).toEqual([
			"2027-01-05",
			"2027-01-12",
		]);
		const [actPkg] = await t.libsql
			.select()
			.from(schema.sessionPackage)
			.where(eq(schema.sessionPackage.enrollmentId, "enr-act"));
		expect(actPkg?.total).toBe(2);

		const remLessons = await t.libsql
			.select()
			.from(schema.lesson)
			.where(eq(schema.lesson.enrollmentId, "enr-rem"));
		expect(remLessons).toHaveLength(2);
		const remShifts = await t.libsql
			.select()
			.from(schema.attendanceAbsenceShift)
			.where(eq(schema.attendanceAbsenceShift.id, "ra-as-rem"));
		expect(remShifts).toHaveLength(1);
	});

	test("P2-4: zero-lesson class preview reports currentAfter matching preserved DB status", async () => {
		const t = await setupSyncTestApp();
		const teacher = await t.seedStaff("gv1", "teacher", "org-demo-1");
		await t.seedClassWithCopy({
			orgId: "org-demo-1",
			classId: "cl-zero-cur",
			sessionsTotal: 2,
			lessonCount: 3,
		});
		await t.libsql
			.update(schema.syllabusLesson)
			.set({ status: "done" })
			.where(eq(schema.syllabusLesson.id, "cl-zero-cur-copy-l-1"));
		await t.libsql
			.update(schema.syllabusLesson)
			.set({ status: "current" })
			.where(eq(schema.syllabusLesson.id, "cl-zero-cur-copy-l-2"));

		const preRes = await t.call(
			teacher.token,
			"/api/classes/cl-zero-cur/curriculum/sync-sessions",
			{ body: { mode: "preview", source: "class-copy" } },
		);
		expect(preRes.status).toBe(200);
		const pre = (await preRes.json()) as SyncClassSessionsPreviewResponse;
		expect(pre.preview.syllabusProgress.currentBefore).toBe(1);
		expect(pre.preview.syllabusProgress.currentAfter).toBe(1);

		const applyRes = await t.call(
			teacher.token,
			"/api/classes/cl-zero-cur/curriculum/sync-sessions",
			{
				body: {
					mode: "apply",
					source: "class-copy",
					syncHash: pre.syncHash,
				},
			},
		);
		expect(applyRes.status).toBe(200);
		const [curLesson] = await t.libsql
			.select()
			.from(schema.syllabusLesson)
			.where(eq(schema.syllabusLesson.id, "cl-zero-cur-copy-l-2"));
		expect(curLesson?.status).toBe("current");
	});

	test("P2-6: race changing recording_status from none to pending rolls back with 409 without deleting Zoom meeting", async () => {
		const deleteMeeting = vi.fn(async () => undefined);
		const zoomStub = {
			deleteMeeting,
			updateMeeting: vi.fn(async () => undefined),
		} as unknown as ZoomClient;

		const t = await setupSyncTestApp({ zoomClient: zoomStub });
		const teacher = await t.seedStaff("gv1", "teacher", "org-demo-1");
		await t.seedClassWithCopy({
			orgId: "org-demo-1",
			classId: "cl-race-pending",
			sessionsTotal: 3,
			lessonCount: 2,
		});
		await t.seedStudentEnrollment({
			orgId: "org-demo-1",
			classId: "cl-race-pending",
			studentId: "stu-rp",
			enrollmentId: "enr-rp",
			dates: [
				{ id: "rp-1", date: "2027-01-05", status: "completed" },
				{ id: "rp-2", date: "2027-01-12", status: "upcoming" },
				{ id: "rp-3", date: "2027-01-14", status: "upcoming" },
			],
		});
		await t.libsql.insert(schema.classSessionMeeting).values({
			id: "m-rp",
			orgId: "org-demo-1",
			classId: "cl-race-pending",
			date: "2027-01-14",
			joinUrl: "https://zoom.us/j/pend",
			zoomMeetingId: "z-pend",
			recordingStorageKey: null,
			recordingUrl: "",
			recordingStatus: "none",
		});

		const preRes = await t.call(
			teacher.token,
			"/api/classes/cl-race-pending/curriculum/sync-sessions",
			{ body: { mode: "preview", source: "class-copy" } },
		);
		expect(preRes.status).toBe(200);
		const pre = (await preRes.json()) as SyncClassSessionsPreviewResponse;
		expect(pre.preview.zoomDeletedDates).toEqual(["2027-01-14"]);

		t.setDbWriteInterceptor(async () => {
			await t.libsql
				.update(schema.classSessionMeeting)
				.set({ recordingStatus: "pending" })
				.where(eq(schema.classSessionMeeting.id, "m-rp"));
			return true;
		});

		const applyRes = await t.call(
			teacher.token,
			"/api/classes/cl-race-pending/curriculum/sync-sessions",
			{
				body: {
					mode: "apply",
					source: "class-copy",
					syncHash: pre.syncHash,
				},
			},
		);
		expect(applyRes.status).toBe(409);
		expect(((await applyRes.json()) as { code: string }).code).toBe(
			"SYNC_HASH_MISMATCH",
		);
		const rp3 = await t.libsql
			.select()
			.from(schema.lesson)
			.where(eq(schema.lesson.id, "rp-3"));
		expect(rp3).toHaveLength(1);
		expect(deleteMeeting).not.toHaveBeenCalled();
	});
});
