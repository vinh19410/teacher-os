import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import {
	CLASS_ASSIGNMENT_BULK_MAX_PROMPTS,
	CLASS_ASSIGNMENT_ERROR_CODES,
	type KernelSnapshot,
} from "@teacher-os/api/contracts";
import type { Mailer, MailInput } from "@teacher-os/auth/mail/mailer";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { and, eq, inArray } from "drizzle-orm";
import { drizzle as drizzleD1 } from "drizzle-orm/d1";
import { drizzle } from "drizzle-orm/libsql";
import { describe, expect, test } from "vitest";
import { buildApp, type Db, type ServerApp } from "../app";
import {
	CLASS_ASSIGNMENT_LIMIT_PER_CLASS,
	createClassAssignmentsBulk,
} from "../lib/assignments/class-assignment-service";
import type { SessionUser } from "../session";

const TEACHER_ORIGIN = "http://localhost:8001";
const STUDENT_ORIGIN = "https://lms.msmy.io.vn/student";
const CORS_ORIGINS = [TEACHER_ORIGIN, "http://localhost:8003"];
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

const USERS: Record<string, SessionUser> = {
	"teacher-1": {
		userId: "t-1",
		userName: "Cô Lan",
		email: "lan@test.local",
		emailVerified: true,
		role: "teacher",
	},
	"teacher-2": {
		userId: "t-2",
		userName: "Thầy Nam",
		email: "nam@test.local",
		emailVerified: true,
		role: "teacher",
	},
	"ta-1": {
		userId: "ta-1",
		userName: "Trợ giảng Tuấn",
		email: "tuan@test.local",
		emailVerified: true,
		role: "teacher",
	},
};

async function createTestHarness(initialNowIso = "2026-10-10T03:00:00.000Z") {
	const client = createClient({ url: "file::memory:" });
	await client.execute("PRAGMA foreign_keys = ON");
	const libsql = drizzle(client, { schema });
	await migrateTestDb(libsql, { migrationsFolder: MIGRATIONS_DIR });
	const db = libsql as unknown as Db;

	const sentMails: MailInput[] = [];
	const mailer: Mailer = {
		async send(input) {
			sentMails.push(input);
		},
	};
	const now = new Date(initialNowIso);
	const app: ServerApp = buildApp({
		getDb: () => db,
		corsOrigin: CORS_ORIGINS,
		getSessionUser: async (headers) => {
			const key = headers.get("x-test-user");
			return key ? (USERS[key] ?? null) : null;
		},
		authHandler: () => new Response("auth stub", { status: 404 }),
		mailer,
		studentOrigin: STUDENT_ORIGIN,
		notificationRetryDelaysMs: [0, 0],
		notificationSendIntervalMs: 0,
		now: () => now,
	});

	await db.insert(schema.organization).values([
		{ id: "org-1", name: "Academy 1" },
		{ id: "org-2", name: "Academy 2" },
	]);
	await db.insert(schema.user).values([
		{ id: "t-1", name: "Cô Lan", email: "lan@test.local", role: "teacher" },
		{ id: "t-2", name: "Thầy Nam", email: "nam@test.local", role: "teacher" },
		{
			id: "ta-1",
			name: "Trợ giảng Tuấn",
			email: "tuan@test.local",
			role: "teacher",
		},
	]);
	await db.insert(schema.membership).values([
		{ id: "mem-1", orgId: "org-1", userId: "t-1", role: "teacher" },
		{ id: "mem-2", orgId: "org-2", userId: "t-2", role: "teacher" },
		{ id: "mem-ta", orgId: "org-1", userId: "ta-1", role: "ta" },
	]);

	await db.insert(schema.classTable).values([
		{
			id: "cl-1",
			orgId: "org-1",
			name: "IELTS Foundation",
			schedule: "T2 19:00",
			sessionsTotal: 8,
			startDate: "2026-10-12",
			status: "active",
		},
		{
			id: "cl-org2",
			orgId: "org-2",
			name: "Org 2 Class",
			schedule: "T6 19:00",
			sessionsTotal: 8,
			startDate: "2026-10-16",
			status: "active",
		},
	]);

	await db.insert(schema.classSession).values([
		{
			id: "cs-1",
			orgId: "org-1",
			classId: "cl-1",
			date: "2026-10-12",
			time: "19:00",
			dur: 90,
			topic: "Buổi 1",
		},
	]);

	await db.insert(schema.assignmentPrompt).values([
		{
			id: "pr-1",
			orgId: "org-1",
			task: "p1",
			genre: "tfng",
			skill: "reading",
			part: "p1",
			type: "tfng",
			title: "Reading Passage 1",
			prompt: "Read the passage.",
			status: "ready",
		},
		{
			id: "pr-2",
			orgId: "org-1",
			task: "task2",
			genre: "opinion",
			skill: "writing",
			part: "task2",
			type: "opinion",
			title: "Writing Task 2",
			prompt: "Discuss both views.",
			status: "ready",
		},
		{
			id: "pr-3",
			orgId: "org-1",
			task: "s1",
			genre: "form",
			skill: "listening",
			part: "s1",
			type: "form",
			title: "Listening Section 1",
			prompt: "Listen and fill in.",
			status: "ready",
		},
		{
			id: "pr-draft",
			orgId: "org-1",
			task: "task1",
			genre: "chart",
			skill: "writing",
			part: "task1",
			type: "chart",
			title: "Draft Prompt",
			prompt: "Draft only.",
			status: "draft",
		},
		{
			id: "pr-org2",
			orgId: "org-2",
			task: "task2",
			genre: "opinion",
			skill: "writing",
			part: "task2",
			type: "opinion",
			title: "Org 2 Prompt",
			prompt: "Foreign org prompt.",
			status: "ready",
		},
	]);

	await db.insert(schema.student).values([
		{
			id: "st-1",
			orgId: "org-1",
			name: "Học viên 1",
			email: "st1@student.local",
		},
		{
			id: "st-2",
			orgId: "org-1",
			name: "Học viên 2",
			email: "st2@student.local",
		},
		{
			id: "st-invited",
			orgId: "org-1",
			name: "Học viên Chờ",
			email: "invited@student.local",
		},
	]);

	await db.insert(schema.enrollment).values([
		{
			id: "en-1",
			orgId: "org-1",
			classId: "cl-1",
			studentId: "st-1",
			status: "active",
		},
		{
			id: "en-2",
			orgId: "org-1",
			classId: "cl-1",
			studentId: "st-2",
			status: "active",
		},
		{
			id: "en-invited",
			orgId: "org-1",
			classId: "cl-1",
			studentId: "st-invited",
			status: "invited",
		},
	]);

	const req = (
		method: string,
		path: string,
		opts: { user?: string; origin?: string; body?: unknown } = {},
	) => {
		const headers: Record<string, string> = {};
		if (opts.origin !== "") {
			headers.origin = opts.origin ?? TEACHER_ORIGIN;
		}
		if (opts.user) headers["x-test-user"] = opts.user;
		if (
			opts.body !== undefined ||
			method === "POST" ||
			method === "PUT" ||
			method === "PATCH"
		) {
			headers["content-type"] = "application/json";
		}
		return app.request(path, {
			method,
			headers,
			body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
		});
	};

	return { client, db, app, req, sentMails, now };
}

describe("POST /api/classes/:id/assignments/bulk", () => {
	test("enforces auth (401), TA role guard (403), CSRF origin (403), and strict schema (400)", async () => {
		const { req } = await createTestHarness();

		const unauth = await req("POST", "/api/classes/cl-1/assignments/bulk", {
			body: {
				promptIds: ["pr-1", "pr-2"],
				due: "2026-10-20",
				studentIds: ["st-1"],
			},
		});
		expect(unauth.status).toBe(401);

		const badOrigin = await req("POST", "/api/classes/cl-1/assignments/bulk", {
			user: "teacher-1",
			origin: "https://evil.example",
			body: {
				promptIds: ["pr-1", "pr-2"],
				due: "2026-10-20",
				studentIds: ["st-1"],
			},
		});
		expect(badOrigin.status).toBe(403);

		const taRes = await req("POST", "/api/classes/cl-1/assignments/bulk", {
			user: "ta-1",
			body: {
				promptIds: ["pr-1", "pr-2"],
				due: "2026-10-20",
				studentIds: ["st-1"],
			},
		});
		expect(taRes.status).toBe(403);

		const tooMany = await req("POST", "/api/classes/cl-1/assignments/bulk", {
			user: "teacher-1",
			body: {
				promptIds: Array.from(
					{ length: CLASS_ASSIGNMENT_BULK_MAX_PROMPTS + 1 },
					(_, i) => `pr-${i}`,
				),
				due: "2026-10-20",
				studentIds: ["st-1"],
			},
		});
		expect(tooMany.status).toBe(400);

		const extraKey = await req("POST", "/api/classes/cl-1/assignments/bulk", {
			user: "teacher-1",
			body: {
				promptIds: ["pr-1", "pr-2"],
				due: "2026-10-20",
				studentIds: ["st-1"],
				extra: "nope",
			},
		});
		expect(extraKey.status).toBe(400);
	});

	test("assigns multiple prompts in exact selection order, creates targets, and sends 1 grouped notification + email digest per student", async () => {
		const { db, req, sentMails, now } = await createTestHarness();

		const res = await req("POST", "/api/classes/cl-1/assignments/bulk", {
			user: "teacher-1",
			body: {
				promptIds: ["pr-3", "pr-1", "pr-2"],
				due: "2026-10-20",
				dueTime: "21:00",
				note: "Làm cả 3 bài trước buổi tới",
				studentIds: ["st-1", "st-2"],
				targetScope: "class",
			},
		});
		expect(res.status).toBe(201);
		const body = (await res.json()) as { ids: string[]; count: number };
		expect(body.count).toBe(3);
		expect(body.ids).toHaveLength(3);

		// Snapshot keeps exact selection order (pr-3, pr-1, pr-2) and createdAt <= now
		const snapRes = await req("GET", "/api/kernel", { user: "teacher-1" });
		expect(snapRes.status).toBe(200);
		const snap = (await snapRes.json()) as KernelSnapshot;
		expect(snap.classAssignments.map((ca) => ca.promptId)).toEqual([
			"pr-3",
			"pr-1",
			"pr-2",
		]);
		expect(snap.classAssignments.map((ca) => ca.id)).toEqual(body.ids);
		for (const ca of snap.classAssignments) {
			expect(Date.parse(ca.createdAt)).toBeLessThanOrEqual(now.getTime());
			expect(ca.note).toBe("Làm cả 3 bài trước buổi tới");
			expect(ca.targetScope).toBe("class");
			expect(ca.targets.map((t) => t.studentId).sort()).toEqual([
				"st-1",
				"st-2",
			]);
		}

		// 1 grouped notification per student (total 2 rows, NOT 3 * 2 = 6)
		const notifs = await db
			.select()
			.from(schema.notificationRecord)
			.where(eq(schema.notificationRecord.orgId, "org-1"));
		expect(notifs).toHaveLength(2);
		for (const n of notifs) {
			expect(n.eventType).toBe("assignment_published");
			expect(n.refType).toBe("class_assignment_batch");
			expect(n.linkPath).toBe("/assignments");
			expect(n.title).toBe("3 bài tập mới");
			expect(n.body).toContain("Listening Section 1");
			expect(n.body).toContain("Reading Passage 1");
			expect(n.body).toContain("Writing Task 2");
		}

		// 1 email digest per student with direct links for all 3 assignments
		expect(sentMails).toHaveLength(2);
		for (const mail of sentMails) {
			expect(mail.subject).toBe("3 bài tập mới");
			for (const id of body.ids) {
				expect(mail.html).toContain(
					`https://lms.msmy.io.vn/student/learn/quizzes/${id}`,
				);
				expect(mail.text).toContain(
					`https://lms.msmy.io.vn/student/learn/quizzes/${id}`,
				);
			}
			expect(mail.html).toContain("https://lms.msmy.io.vn/student/assignments");
		}
	});

	test("links grouped notification to session page when sessionDate is provided", async () => {
		const { db, req, sentMails } = await createTestHarness();

		const res = await req("POST", "/api/classes/cl-1/assignments/bulk", {
			user: "teacher-1",
			body: {
				promptIds: ["pr-1", "pr-2"],
				due: "2026-10-20",
				sessionDate: "2026-10-12",
				studentIds: ["st-1"],
				targetScope: "selected",
			},
		});
		expect(res.status).toBe(201);

		const notifs = await db
			.select()
			.from(schema.notificationRecord)
			.where(eq(schema.notificationRecord.orgId, "org-1"));
		expect(notifs).toHaveLength(1);
		expect(notifs[0]?.linkPath).toBe("/classes/cl-1/sessions/2026-10-12");
		expect(sentMails[0]?.html).toContain(
			"https://lms.msmy.io.vn/student/classes/cl-1/sessions/2026-10-12",
		);
	});

	test("all-or-nothing rollback on duplicate prompts, missing prompt, draft prompt, cross-org IDOR, and class 200 cap", async () => {
		const { db, req } = await createTestHarness();

		const dupRes = await req("POST", "/api/classes/cl-1/assignments/bulk", {
			user: "teacher-1",
			body: {
				promptIds: ["pr-1", "pr-1"],
				due: "2026-10-20",
				studentIds: ["st-1"],
			},
		});
		expect(dupRes.status).toBe(400);
		expect(((await dupRes.json()) as { code?: string }).code).toBe(
			CLASS_ASSIGNMENT_ERROR_CODES.DUPLICATE_PROMPTS,
		);

		const missingRes = await req("POST", "/api/classes/cl-1/assignments/bulk", {
			user: "teacher-1",
			body: {
				promptIds: ["pr-1", "pr-missing"],
				due: "2026-10-20",
				studentIds: ["st-1"],
			},
		});
		expect(missingRes.status).toBe(404);
		expect(((await missingRes.json()) as { code?: string }).code).toBe(
			CLASS_ASSIGNMENT_ERROR_CODES.PROMPT_NOT_FOUND,
		);

		const draftRes = await req("POST", "/api/classes/cl-1/assignments/bulk", {
			user: "teacher-1",
			body: {
				promptIds: ["pr-1", "pr-draft"],
				due: "2026-10-20",
				studentIds: ["st-1"],
			},
		});
		expect(draftRes.status).toBe(400);
		expect(((await draftRes.json()) as { code?: string }).code).toBe(
			CLASS_ASSIGNMENT_ERROR_CODES.PROMPT_NOT_READY,
		);

		const idorRes = await req("POST", "/api/classes/cl-1/assignments/bulk", {
			user: "teacher-1",
			body: {
				promptIds: ["pr-1", "pr-org2"],
				due: "2026-10-20",
				studentIds: ["st-1"],
			},
		});
		expect(idorRes.status).toBe(404);
		expect(((await idorRes.json()) as { code?: string }).code).toBe(
			CLASS_ASSIGNMENT_ERROR_CODES.PROMPT_NOT_FOUND,
		);

		expect(
			await db
				.select()
				.from(schema.classAssignment)
				.where(eq(schema.classAssignment.classId, "cl-1")),
		).toHaveLength(0);

		// Seed 198 assignments -> adding 3 exceeds 200 (0 rows written)
		const existingRows = Array.from(
			{ length: CLASS_ASSIGNMENT_LIMIT_PER_CLASS - 2 },
			(_, i) => ({
				id: `ca-seed-${i}`,
				orgId: "org-1",
				classId: "cl-1",
				promptId: "pr-1",
				title: `Seed ${i}`,
				due: "2026-10-20",
				note: "",
			}),
		);
		for (let i = 0; i < existingRows.length; i += 10) {
			await db
				.insert(schema.classAssignment)
				.values(existingRows.slice(i, i + 10));
		}

		const capRes = await req("POST", "/api/classes/cl-1/assignments/bulk", {
			user: "teacher-1",
			body: {
				promptIds: ["pr-1", "pr-2", "pr-3"],
				due: "2026-10-20",
				studentIds: ["st-1"],
			},
		});
		expect(capRes.status).toBe(400);
		expect(((await capRes.json()) as { code?: string }).code).toBe(
			CLASS_ASSIGNMENT_ERROR_CODES.ASSIGNMENT_LIMIT_REACHED,
		);
		expect(
			await db
				.select()
				.from(schema.classAssignment)
				.where(eq(schema.classAssignment.classId, "cl-1")),
		).toHaveLength(198);

		// 199 existing + 2 new via Batch #1 SQL guard -> 0 rows added (stays 199)
		await db.insert(schema.classAssignment).values({
			id: "ca-seed-199",
			orgId: "org-1",
			classId: "cl-1",
			promptId: "pr-1",
			title: "Seed 199",
			due: "2026-10-20",
			note: "",
		});
		const exactCapRes = await req(
			"POST",
			"/api/classes/cl-1/assignments/bulk",
			{
				user: "teacher-1",
				body: {
					promptIds: ["pr-1", "pr-2"],
					due: "2026-10-20",
					studentIds: ["st-1"],
				},
			},
		);
		expect(exactCapRes.status).toBe(400);
		expect(((await exactCapRes.json()) as { code?: string }).code).toBe(
			CLASS_ASSIGNMENT_ERROR_CODES.ASSIGNMENT_LIMIT_REACHED,
		);
		expect(
			await db
				.select()
				.from(schema.classAssignment)
				.where(eq(schema.classAssignment.classId, "cl-1")),
		).toHaveLength(199);
	});

	test("handles multi-batch 20 prompts x 40 students (>50 statements) cleanly and runs compensating cleanup if Batch #2 fails", async () => {
		const { db, now } = await createTestHarness();

		// Seed 17 more ready prompts (total 20 in org-1) and 38 more active students (total 40)
		const extraPrompts = Array.from({ length: 17 }, (_, i) => ({
			id: `pr-extra-${i + 1}`,
			orgId: "org-1",
			task: "task2",
			genre: "opinion",
			skill: "writing",
			part: "task2",
			type: "opinion",
			title: `Extra Prompt ${i + 1}`,
			prompt: `Prompt body ${i + 1}`,
			status: "ready" as const,
		}));
		await db.insert(schema.assignmentPrompt).values(extraPrompts);

		const extraStudents = Array.from({ length: 38 }, (_, i) => ({
			id: `st-extra-${i + 1}`,
			orgId: "org-1",
			name: `Extra Student ${i + 1}`,
			email: `extra-${i + 1}@student.local`,
		}));
		for (let i = 0; i < extraStudents.length; i += 20) {
			await db.insert(schema.student).values(extraStudents.slice(i, i + 20));
		}
		const extraEnrollments = extraStudents.map((s, i) => ({
			id: `en-extra-${i + 1}`,
			orgId: "org-1",
			classId: "cl-1",
			studentId: s.id,
			status: "active" as const,
		}));
		for (let i = 0; i < extraEnrollments.length; i += 15) {
			await db
				.insert(schema.enrollment)
				.values(extraEnrollments.slice(i, i + 15));
		}

		const allPromptIds = [
			"pr-1",
			"pr-2",
			"pr-3",
			...extraPrompts.map((p) => p.id),
		];
		const allStudentIds = ["st-1", "st-2", ...extraStudents.map((s) => s.id)];
		expect(allPromptIds).toHaveLength(20);
		expect(allStudentIds).toHaveLength(40);

		// 20 assignment inserts + ceil(800/15) = 20 + 54 = 74 statements across 2 batches
		const result = await createClassAssignmentsBulk(
			db,
			"org-1",
			"cl-1",
			{
				promptIds: allPromptIds,
				due: "2026-10-20",
				dueTime: "23:59",
				note: "",
				sessionDate: null,
				studentIds: allStudentIds,
				targetScope: "class",
			},
			{
				getNotificationDeps: () => ({ db, sendIntervalMs: 0 }),
				now: () => now,
			},
		);
		expect(result.ok).toBe(true);
		if (!result.ok) throw new Error("expected ok");
		expect(result.data.ids).toHaveLength(20);

		const createdAssignments = await db
			.select()
			.from(schema.classAssignment)
			.where(
				and(
					eq(schema.classAssignment.orgId, "org-1"),
					inArray(schema.classAssignment.id, result.data.ids),
				),
			);
		expect(createdAssignments).toHaveLength(20);

		const createdTargets = await db
			.select()
			.from(schema.classAssignmentTarget)
			.where(
				and(
					eq(schema.classAssignmentTarget.orgId, "org-1"),
					inArray(schema.classAssignmentTarget.assignmentId, result.data.ids),
				),
			);
		expect(createdTargets).toHaveLength(800);

		// Batch #2 failure -> compensating cleanup removes all Batch #1 rows and notifications are NOT emitted
		let batchCall = 0;
		const wrappedDb = new Proxy(db, {
			get(target, prop, receiver) {
				if (prop === "batch") {
					return async (statements: Parameters<Db["batch"]>[0]) => {
						batchCall += 1;
						if (batchCall === 2) {
							throw new Error("simulated batch 2 D1 transient error");
						}
						return target.batch(statements);
					};
				}
				return Reflect.get(target, prop, receiver);
			},
		});

		await expect(
			createClassAssignmentsBulk(
				wrappedDb,
				"org-1",
				"cl-1",
				{
					promptIds: allPromptIds,
					due: "2026-10-21",
					dueTime: "23:59",
					note: "",
					sessionDate: null,
					studentIds: allStudentIds,
					targetScope: "selected",
				},
				{
					getNotificationDeps: () => ({ db, sendIntervalMs: 0 }),
					now: () => now,
				},
			),
		).rejects.toThrow("simulated batch 2 D1 transient error");

		// Only the first 20 assignments and 800 targets exist; 0 leaked rows from the failed call
		const afterFailAssignments = await db
			.select()
			.from(schema.classAssignment)
			.where(eq(schema.classAssignment.classId, "cl-1"));
		expect(afterFailAssignments).toHaveLength(20);
		const afterFailTargets = await db
			.select()
			.from(schema.classAssignmentTarget)
			.where(eq(schema.classAssignmentTarget.orgId, "org-1"));
		expect(afterFailTargets).toHaveLength(800);
	});

	test("runs cleanly on drizzle-orm/d1 adapter including TOCTOU catch-up with targetScope='class'", async () => {
		const client = createClient({ url: "file::memory:" });
		await client.execute("PRAGMA foreign_keys = ON");
		const libsql = drizzle(client, { schema });
		await migrateTestDb(libsql, { migrationsFolder: MIGRATIONS_DIR });

		function makeD1Shim(sqlite: Client): D1Database {
			const makePrepared = (query: string, bound: unknown[] = []) => {
				const execObj = async () => {
					const rs = await sqlite.execute({
						sql: query,
						args: bound as Parameters<Client["execute"]>[0] extends {
							args?: infer A;
						}
							? A
							: never,
					});
					const results = rs.rows.map((row) => {
						const obj: Record<string, unknown> = {};
						for (let i = 0; i < rs.columns.length; i++) {
							const col = rs.columns[i];
							if (col !== undefined) obj[col] = row[i];
						}
						return obj;
					});
					return { results, success: true, meta: { changes: rs.rowsAffected } };
				};
				const execRaw = async (opts?: { columnNames?: boolean }) => {
					const rs = await sqlite.execute({
						sql: query,
						args: bound as Parameters<Client["execute"]>[0] extends {
							args?: infer A;
						}
							? A
							: never,
					});
					const rows = rs.rows.map((row) => rs.columns.map((_, i) => row[i]));
					return opts?.columnNames ? [rs.columns, ...rows] : rows;
				};
				return {
					bind: (...params: unknown[]) => makePrepared(query, params),
					all: execObj,
					run: execObj,
					raw: execRaw,
					first: async (col?: string) => {
						const res = await execObj();
						const row = res.results[0];
						if (!row) return null;
						return col ? (row[col] ?? null) : row;
					},
				};
			};
			return {
				prepare: (query: string) => makePrepared(query),
				batch: async (stmts: Array<{ all: () => Promise<unknown> }>) => {
					const out: unknown[] = [];
					for (const stmt of stmts) {
						out.push(await stmt.all());
					}
					return out;
				},
			} as unknown as D1Database;
		}

		const d1Db = drizzleD1(makeD1Shim(client), { schema }) as unknown as Db;
		await d1Db.insert(schema.organization).values({ id: "org-1", name: "Org" });
		await d1Db.insert(schema.user).values({
			id: "t-1",
			name: "Cô Lan",
			email: "lan@test.local",
			role: "teacher",
		});
		await d1Db.insert(schema.membership).values({
			id: "mem-1",
			orgId: "org-1",
			userId: "t-1",
			role: "teacher",
		});
		await d1Db.insert(schema.classTable).values({
			id: "cl-d1",
			orgId: "org-1",
			name: "D1 Class",
			schedule: "T2 19:00",
			sessionsTotal: 8,
			startDate: "2026-10-12",
			status: "active",
		});
		await d1Db.insert(schema.assignmentPrompt).values([
			{
				id: "pr-d1-1",
				orgId: "org-1",
				task: "task2",
				genre: "",
				skill: "writing",
				part: "t2",
				type: "essay",
				title: "D1 Prompt 1",
				prompt: "Write essay 1",
				status: "ready",
			},
			{
				id: "pr-d1-2",
				orgId: "org-1",
				task: "task2",
				genre: "",
				skill: "reading",
				part: "p1",
				type: "tfng",
				title: "D1 Prompt 2",
				prompt: "Read passage 2",
				status: "ready",
			},
		]);
		await d1Db.insert(schema.student).values([
			{ id: "st-1", orgId: "org-1", name: "HV 1" },
			{ id: "st-2", orgId: "org-1", name: "HV 2" },
		]);
		await d1Db.insert(schema.enrollment).values([
			{
				id: "en-1",
				orgId: "org-1",
				classId: "cl-d1",
				studentId: "st-1",
				status: "active",
			},
			{
				id: "en-2",
				orgId: "org-1",
				classId: "cl-d1",
				studentId: "st-2",
				status: "active",
			},
		]);

		const d1App = buildApp({
			getDb: () => d1Db,
			corsOrigin: CORS_ORIGINS,
			getSessionUser: async (headers) => {
				const key = headers.get("x-test-user");
				return key ? (USERS[key] ?? null) : null;
			},
			authHandler: () => new Response("auth stub", { status: 404 }),
			now: () => new Date("2026-10-10T03:00:00.000Z"),
		});

		const res = await d1App.request("/api/classes/cl-d1/assignments/bulk", {
			method: "POST",
			headers: {
				origin: TEACHER_ORIGIN,
				"content-type": "application/json",
				"x-test-user": "teacher-1",
			},
			body: JSON.stringify({
				promptIds: ["pr-d1-1", "pr-d1-2"],
				due: "2026-10-20",
				studentIds: ["st-1"],
				targetScope: "class",
			}),
		});
		expect(res.status).toBe(201);
		const body = (await res.json()) as { ids: string[]; count: number };
		expect(body.count).toBe(2);

		const targets = await d1Db
			.select()
			.from(schema.classAssignmentTarget)
			.where(inArray(schema.classAssignmentTarget.assignmentId, body.ids));
		expect(targets).toHaveLength(4);
	});

	test("bulk assign rejects incomplete bankable prompts atomically, exempts library clones, and enforces classify bounds", async () => {
		const { db, req } = await createTestHarness();
		await db.insert(schema.assignmentPrompt).values([
			{
				id: "pr-bulk-head-empty",
				orgId: "org-1",
				task: "p2",
				genre: "",
				skill: "reading",
				part: "p2",
				type: "headings",
				title: "Broken Headings",
				prompt: "",
				passage: "<p>Passage</p>",
				questions: JSON.stringify([
					{ stem: "Para A", opts: null, answer: "i", alts: "" },
				]),
				optionBank: "[]",
				status: "ready",
			},
			{
				id: "pr-bulk-head-short",
				orgId: "org-1",
				task: "p2",
				genre: "",
				skill: "reading",
				part: "p2",
				type: "headings",
				title: "Short Headings",
				prompt: "",
				passage: "<p>Passage</p>",
				questions: JSON.stringify([
					{ stem: "P1", opts: null, answer: "i", alts: "" },
					{ stem: "P2", opts: null, answer: "ii", alts: "" },
					{ stem: "P3", opts: null, answer: "iii", alts: "" },
				]),
				optionBank: JSON.stringify(["H1", "H2"]),
				status: "ready",
			},
			{
				id: "pr-bulk-lib",
				orgId: "org-1",
				task: "p2",
				genre: "",
				skill: "reading",
				part: "p2",
				type: "headings",
				title: "Library Clone",
				prompt: "",
				passage: "<p>Passage</p>",
				questions: JSON.stringify([
					{ stem: "Para A", opts: null, answer: "i", alts: "" },
				]),
				optionBank: "[]",
				libraryRef: "lib-clone-1",
				status: "ready",
			},
			{
				id: "pr-bulk-classify-1",
				orgId: "org-1",
				task: "g1",
				genre: "",
				skill: "grammar",
				part: "g1",
				type: "classify",
				title: "Classify 1 col",
				prompt: "",
				questions: JSON.stringify([
					{ stem: "say", opts: null, answer: "A", alts: "", type: "classify" },
				]),
				optionBank: JSON.stringify(["C1"]),
				status: "ready",
			},
			{
				id: "pr-bulk-classify-9",
				orgId: "org-1",
				task: "g1",
				genre: "",
				skill: "grammar",
				part: "g1",
				type: "classify",
				title: "Classify 9 cols",
				prompt: "",
				questions: JSON.stringify([
					{ stem: "say", opts: null, answer: "A", alts: "", type: "classify" },
				]),
				optionBank: JSON.stringify([
					"C1",
					"C2",
					"C3",
					"C4",
					"C5",
					"C6",
					"C7",
					"C8",
					"C9",
				]),
				status: "ready",
			},
			{
				id: "pr-bulk-classify-2",
				orgId: "org-1",
				task: "g1",
				genre: "",
				skill: "grammar",
				part: "g1",
				type: "classify",
				title: "Classify 2 cols reuse",
				prompt: "",
				questions: JSON.stringify([
					{ stem: "w1", opts: null, answer: "A", alts: "", type: "classify" },
					{ stem: "w2", opts: null, answer: "B", alts: "", type: "classify" },
					{ stem: "w3", opts: null, answer: "A", alts: "", type: "classify" },
				]),
				optionBank: JSON.stringify(["/eɪ/\tplace", "/ɒ/\thot"]),
				status: "ready",
			},
		]);

		for (const badId of [
			"pr-bulk-head-empty",
			"pr-bulk-head-short",
			"pr-bulk-classify-1",
			"pr-bulk-classify-9",
		]) {
			const res = await req("POST", "/api/classes/cl-1/assignments/bulk", {
				user: "teacher-1",
				body: {
					promptIds: ["pr-1", badId],
					due: "2026-10-20",
					studentIds: ["st-1"],
				},
			});
			expect(res.status, badId).toBe(400);
			expect(await res.json(), badId).toEqual({
				error: "prompt option bank incomplete",
				code: CLASS_ASSIGNMENT_ERROR_CODES.PROMPT_OPTION_BANK_INVALID,
			});
		}

		// Atomic: zero rows written when any prompt in the batch fails
		expect(
			await db
				.select()
				.from(schema.classAssignment)
				.where(eq(schema.classAssignment.classId, "cl-1")),
		).toHaveLength(0);

		const okRes = await req("POST", "/api/classes/cl-1/assignments/bulk", {
			user: "teacher-1",
			body: {
				promptIds: ["pr-bulk-lib", "pr-bulk-classify-2"],
				due: "2026-10-20",
				studentIds: ["st-1"],
			},
		});
		expect(okRes.status).toBe(201);
		expect(((await okRes.json()) as { count: number }).count).toBe(2);
	});

	test("bulk assign atomically rejects legacy ready prompts with out-of-range answers, sentend duplicates, invalid classify, corrupt/blank/non-string banks", async () => {
		const { db, req } = await createTestHarness();
		await db.insert(schema.assignmentPrompt).values([
			{
				id: "pr-bulk-head-oob",
				orgId: "org-1",
				task: "p2",
				genre: "",
				skill: "reading",
				part: "p2",
				type: "headings",
				title: "Headings OOB",
				prompt: "",
				passage: "<p>Passage</p>",
				questions: JSON.stringify([
					{ stem: "Para A", opts: null, answer: "viii", alts: "" },
				]),
				optionBank: JSON.stringify(["H1", "H2"]),
				status: "ready",
			},
			{
				id: "pr-bulk-sentend-dup",
				orgId: "org-1",
				task: "p2",
				genre: "",
				skill: "reading",
				part: "p2",
				type: "sentend",
				title: "Sentend Dup",
				prompt: "",
				passage: "<p>Passage</p>",
				questions: JSON.stringify([
					{ stem: "S1", opts: null, answer: "A", alts: "" },
					{ stem: "S2", opts: null, answer: "A", alts: "" },
				]),
				optionBank: JSON.stringify(["Opt A", "Opt B", "Opt C"]),
				status: "ready",
			},
			{
				id: "pr-bulk-classify-leading-tab",
				orgId: "org-1",
				task: "g1",
				genre: "",
				skill: "grammar",
				part: "g1",
				type: "classify",
				title: "Classify Leading Tab",
				prompt: "",
				questions: JSON.stringify([
					{ stem: "w1", opts: null, answer: "A", alts: "", type: "classify" },
				]),
				optionBank: JSON.stringify(["\texample", "Col B"]),
				status: "ready",
			},
			{
				id: "pr-bulk-classify-oob",
				orgId: "org-1",
				task: "g1",
				genre: "",
				skill: "grammar",
				part: "g1",
				type: "classify",
				title: "Classify OOB",
				prompt: "",
				questions: JSON.stringify([
					{ stem: "w1", opts: null, answer: "C", alts: "", type: "classify" },
				]),
				optionBank: JSON.stringify(["Col A", "Col B"]),
				status: "ready",
			},
			{
				id: "pr-bulk-classify-bad-alts",
				orgId: "org-1",
				task: "g1",
				genre: "",
				skill: "grammar",
				part: "g1",
				type: "classify",
				title: "Classify Bad Alts",
				prompt: "",
				questions: JSON.stringify([
					{ stem: "w1", opts: null, answer: "A", alts: "C", type: "classify" },
				]),
				optionBank: JSON.stringify(["Col A", "Col B"]),
				status: "ready",
			},
			{
				id: "pr-bulk-bank-blank-item",
				orgId: "org-1",
				task: "p2",
				genre: "",
				skill: "reading",
				part: "p2",
				type: "headings",
				title: "Bank Blank Item",
				prompt: "",
				passage: "<p>Passage</p>",
				questions: JSON.stringify([
					{ stem: "Para A", opts: null, answer: "i", alts: "" },
				]),
				optionBank: JSON.stringify(["H1", "   ", "H2"]),
				status: "ready",
			},
			{
				id: "pr-bulk-bank-non-string",
				orgId: "org-1",
				task: "p2",
				genre: "",
				skill: "reading",
				part: "p2",
				type: "headings",
				title: "Bank Non String",
				prompt: "",
				passage: "<p>Passage</p>",
				questions: JSON.stringify([
					{ stem: "Para A", opts: null, answer: "i", alts: "" },
				]),
				optionBank: JSON.stringify(["H1", 123, "H2"]),
				status: "ready",
			},
			{
				id: "pr-bulk-bank-malformed-json",
				orgId: "org-1",
				task: "p2",
				genre: "",
				skill: "reading",
				part: "p2",
				type: "headings",
				title: "Bank Malformed JSON",
				prompt: "",
				passage: "<p>Passage</p>",
				questions: JSON.stringify([
					{ stem: "Para A", opts: null, answer: "i", alts: "" },
				]),
				optionBank: "not-json",
				status: "ready",
			},
		]);

		for (const badId of [
			"pr-bulk-head-oob",
			"pr-bulk-sentend-dup",
			"pr-bulk-classify-leading-tab",
			"pr-bulk-classify-oob",
			"pr-bulk-classify-bad-alts",
			"pr-bulk-bank-blank-item",
			"pr-bulk-bank-non-string",
			"pr-bulk-bank-malformed-json",
		]) {
			const res = await req("POST", "/api/classes/cl-1/assignments/bulk", {
				user: "teacher-1",
				body: {
					promptIds: ["pr-1", badId],
					due: "2026-10-20",
					studentIds: ["st-1"],
				},
			});
			expect(res.status, badId).toBe(400);
			expect(await res.json(), badId).toEqual({
				error: "prompt option bank incomplete",
				code: CLASS_ASSIGNMENT_ERROR_CODES.PROMPT_OPTION_BANK_INVALID,
			});
		}

		expect(
			await db
				.select()
				.from(schema.classAssignment)
				.where(eq(schema.classAssignment.classId, "cl-1")),
		).toHaveLength(0);
	});
});
