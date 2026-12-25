import { fileURLToPath } from "node:url";
import { createClient, type Client as LibsqlClient } from "@libsql/client";
import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { studentSessionDetailResponseSchema } from "@teacher-os/api/contracts";
import { mcpTokenCreateResponseSchema } from "@teacher-os/api/mcp-token-contracts";
import type { Mailer, MailInput } from "@teacher-os/auth/mail/mailer";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { and, eq } from "drizzle-orm";
import { drizzle as drizzleD1 } from "drizzle-orm/d1";
import { drizzle } from "drizzle-orm/libsql";
import { describe, expect, test } from "vitest";
import { buildApp, type Db, type ServerApp } from "../app";
import type { SessionUser } from "../session";

const TEACHER_ORIGIN = "http://localhost:8001";
const STUDENT_ORIGIN = "http://localhost:8003";
const APP_ORIGIN = "http://localhost:8001/teacher";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

const USERS: Record<string, SessionUser> = {
	"teacher-1": {
		userId: "u-t1",
		userName: "Cô Mỹ",
		email: "my@test.local",
		emailVerified: true,
		role: "teacher",
	},
	"teacher-2": {
		userId: "u-t2",
		userName: "Thầy Nam",
		email: "nam@test.local",
		emailVerified: true,
		role: "teacher",
	},
	"ta-1": {
		userId: "u-ta1",
		userName: "Trợ giảng",
		email: "ta@test.local",
		emailVerified: true,
		role: "teacher",
	},
	"student-1": {
		userId: "u-stu-1",
		userName: "Minh Anh",
		email: "minhanh@student.local",
		emailVerified: true,
		role: "student",
	},
};

function parseStructured<T>(result: {
	isError?: boolean;
	content: Array<{ type: string; text?: string }>;
	structuredContent?: Record<string, unknown>;
}): T {
	expect(result.isError).not.toBe(true);
	if (result.structuredContent) return result.structuredContent as T;
	const textBlock = result.content.find((c) => c.type === "text");
	expect(textBlock?.text).toBeTruthy();
	return JSON.parse(textBlock?.text ?? "{}") as T;
}

function errorText(result: {
	isError?: boolean;
	content: Array<{ type: string; text?: string }>;
}): string {
	expect(result.isError).toBe(true);
	return result.content.find((c) => c.type === "text")?.text ?? "";
}

async function createTestHarness(initialNowIso = "2026-11-18T03:00:00.000Z") {
	const client = createClient({ url: "file::memory:" });
	await client.execute("PRAGMA foreign_keys = ON");
	const rawDb = drizzle(client, { schema });
	await migrateTestDb(rawDb, { migrationsFolder: MIGRATIONS_DIR });
	const baseDb = rawDb as unknown as Db;

	let dbWriteInterceptor: (() => Promise<void>) | null = null;
	const db = new Proxy(baseDb as unknown as object, {
		get(target, prop, receiver) {
			if (prop === "batch") {
				return async (stmts: unknown[]) => {
					if (dbWriteInterceptor) {
						const hook = dbWriteInterceptor;
						dbWriteInterceptor = null;
						await hook();
					}
					return (
						baseDb as { batch: (s: unknown[]) => Promise<unknown> }
					).batch(stmts);
				};
			}
			const val = Reflect.get(target, prop, receiver);
			return typeof val === "function" ? val.bind(baseDb) : val;
		},
	}) as Db;

	const sentMails: MailInput[] = [];
	const backgroundTasks: Promise<unknown>[] = [];
	let mailerAccessCount = 0;
	const mailer: Mailer = {
		async send(mail) {
			sentMails.push(mail);
		},
	};

	let now = new Date(initialNowIso);
	const app: ServerApp = buildApp({
		getDb: () => db,
		corsOrigin: [TEACHER_ORIGIN, STUDENT_ORIGIN],
		teacherEmails: ["my@test.local", "nam@test.local", "ta@test.local"],
		appOrigin: APP_ORIGIN,
		studentOrigin: STUDENT_ORIGIN,
		notificationRetryDelaysMs: [0, 0],
		notificationSendIntervalMs: 0,
		runInBackground: (promise) => {
			backgroundTasks.push(promise);
		},
		get mailer() {
			mailerAccessCount += 1;
			return mailer;
		},
		getSessionUser: async (headers) => {
			const key = headers.get("x-test-user");
			return key ? (USERS[key] ?? null) : null;
		},
		authHandler: () => new Response("auth stub", { status: 404 }),
		now: () => now,
	});

	await db.insert(schema.organization).values([
		{ id: "org-1", name: "Academy 1" },
		{ id: "org-2", name: "Academy 2" },
	]);
	await db.insert(schema.user).values([
		{
			id: "u-t1",
			name: "Cô Mỹ",
			email: "my@test.local",
			emailVerified: true,
			role: "teacher",
		},
		{
			id: "u-t2",
			name: "Thầy Nam",
			email: "nam@test.local",
			emailVerified: true,
			role: "teacher",
		},
		{
			id: "u-ta1",
			name: "Trợ giảng",
			email: "ta@test.local",
			emailVerified: true,
			role: "teacher",
		},
		{
			id: "u-stu-1",
			name: "Minh Anh",
			email: "minhanh@student.local",
			emailVerified: true,
			role: "student",
		},
	]);
	await db.insert(schema.membership).values([
		{ id: "m-1", orgId: "org-1", userId: "u-t1", role: "teacher" },
		{ id: "m-2", orgId: "org-2", userId: "u-t2", role: "teacher" },
		{ id: "m-ta", orgId: "org-1", userId: "u-ta1", role: "ta" },
	]);

	await db.insert(schema.student).values([
		{
			id: "st-1",
			orgId: "org-1",
			name: "Minh Anh",
			email: "minhanh@student.local",
			phone: "0901000001",
		},
		{
			id: "st-2",
			orgId: "org-1",
			name: "Bảo Châu",
			email: "baochau@student.local",
			phone: "0901000002",
		},
		{
			id: "st-invited",
			orgId: "org-1",
			name: "Chờ Duyệt",
			email: "invited@student.local",
		},
		{
			id: "st-removed",
			orgId: "org-1",
			name: "Đã Rời Lớp",
			email: "removed@student.local",
		},
		{
			id: "demo-student:1",
			orgId: "org-1",
			name: "Demo Student",
			email: "demo@student.local",
		},
		{
			id: "st-org2",
			orgId: "org-2",
			name: "Org2 Student",
			email: "org2@student.local",
		},
	]);

	await db.insert(schema.classTable).values([
		{
			id: "cls-dated",
			orgId: "org-1",
			name: "Đề IELTS 6.5 Tối 2-4",
			level: "IELTS 6.5",
			type: "ielts",
			mode: "Online",
			schedule: "T2 & T4 19:00",
			sessionsTotal: 8,
			startDate: "2026-11-16",
			status: "active",
			tuitionFee: 4500000,
			notes: "Secret teacher class note",
			openingNote: "Secret opening note",
		},
		{
			id: "cls-manual",
			orgId: "org-1",
			name: "Lớp Kèm 1-1 Linh Hoạt",
			level: "IELTS 7.0",
			type: "ielts",
			mode: "Online",
			schedule: "",
			schedulingMode: "manual",
			sessionsTotal: 0,
			startDate: "",
			status: "active",
		},
		{
			id: "cls-paused",
			orgId: "org-1",
			name: "Lớp Tạm Dừng",
			level: "IELTS 5.5",
			type: "ielts",
			mode: "Offline",
			schedule: "T3 18:00",
			sessionsTotal: 8,
			startDate: "2026-11-17",
			status: "paused",
		},
		{
			id: "cls-legacy",
			orgId: "org-1",
			name: "Lớp Legacy Không Ngày",
			level: "IELTS 6.0",
			type: "ielts",
			mode: "Online",
			schedule: "T5 19:00",
			sessionsTotal: 4,
			startDate: "",
			status: "active",
		},
		{
			id: "cls-empty",
			orgId: "org-1",
			name: "Lớp Dự Kiến Chưa Có HV",
			level: "IELTS 6.0",
			type: "ielts",
			mode: "Online",
			schedule: "T6 19:00",
			sessionsTotal: 6,
			startDate: "2026-11-20",
			status: "active",
		},
		{
			id: "cls-manual-empty",
			orgId: "org-1",
			name: "Lớp Manual 0 Học Viên",
			level: "IELTS 6.0",
			type: "ielts",
			mode: "Online",
			schedule: "",
			schedulingMode: "manual",
			sessionsTotal: 0,
			startDate: "",
			status: "active",
		},
		{
			id: "cls-org2",
			orgId: "org-2",
			name: "Org 2 Private Class",
			level: "IELTS 7.5",
			type: "ielts",
			mode: "Online",
			schedule: "T2 20:00",
			sessionsTotal: 8,
			startDate: "2026-11-16",
			status: "active",
		},
	]);

	await db.insert(schema.enrollment).values([
		{
			id: "en-1",
			orgId: "org-1",
			classId: "cls-dated",
			studentId: "st-1",
			status: "active",
		},
		{
			id: "en-2",
			orgId: "org-1",
			classId: "cls-dated",
			studentId: "st-2",
			status: "active",
		},
		{
			id: "en-inv",
			orgId: "org-1",
			classId: "cls-dated",
			studentId: "st-invited",
			status: "invited",
		},
		{
			id: "en-rem",
			orgId: "org-1",
			classId: "cls-dated",
			studentId: "st-removed",
			status: "removed",
		},
		{
			id: "en-demo",
			orgId: "org-1",
			classId: "cls-dated",
			studentId: "demo-student:1",
			status: "active",
		},
		{
			id: "en-manual-1",
			orgId: "org-1",
			classId: "cls-manual",
			studentId: "st-1",
			status: "active",
		},
		{
			id: "en-paused-1",
			orgId: "org-1",
			classId: "cls-paused",
			studentId: "st-1",
			status: "active",
		},
		{
			id: "en-legacy-1",
			orgId: "org-1",
			classId: "cls-legacy",
			studentId: "st-1",
			status: "active",
		},
		{
			id: "en-org2-1",
			orgId: "org-2",
			classId: "cls-org2",
			studentId: "st-org2",
			status: "active",
		},
	]);

	// Curriculum copy for cls-dated
	await db.insert(schema.syllabus).values({
		id: "sy-dated",
		orgId: "org-1",
		classId: "cls-dated",
		name: "Giáo trình IELTS 6.5",
		description: "",
	});
	await db.insert(schema.syllabusModule).values({
		id: "mod-1",
		orgId: "org-1",
		syllabusId: "sy-dated",
		title: "Module 1: Foundation",
		description: "",
		position: 0,
	});
	await db.insert(schema.syllabusLesson).values([
		{
			id: "sl-1",
			orgId: "org-1",
			moduleId: "mod-1",
			title: "Task 2 Opinion Essays",
			objectives: "Structure opinion paragraphs",
			materials: "INTERNAL_SECRET_TEACHER_GUIDE",
			kind: "lesson",
			position: 0,
		},
		{
			id: "sl-2",
			orgId: "org-1",
			moduleId: "mod-1",
			title: "Reading TFNG Mastery",
			objectives: "Locate evidence accurately",
			materials: "INTERNAL_SECRET_2",
			kind: "lesson",
			position: 1,
		},
		{
			id: "sl-3",
			orgId: "org-1",
			moduleId: "mod-1",
			title: "Listening Form Completion",
			objectives: "Predict word types",
			materials: "",
			kind: "lesson",
			position: 2,
		},
	]);

	// Dated lessons for cls-dated:
	// - 2026-11-16: completed (teaching #1 -> sl-1)
	// - 2026-11-18: holiday (skipped in sessionIndex, non-assignable)
	// - 2026-11-20: excused_shift for all active students (skipped in sessionIndex)
	// - 2026-11-23: upcoming (teaching #2 -> sl-2, assignable)
	// - 2026-11-25: cancelled (teaching #3 -> sl-3, non-assignable)
	// - 2026-11-27: upcoming (teaching #4 -> no curriculum, assignable)
	await db.insert(schema.lesson).values([
		{
			id: "l-16-1",
			orgId: "org-1",
			classId: "cls-dated",
			enrollmentId: "en-1",
			day: 1,
			time: "19:00",
			dur: 90,
			date: "2026-11-16",
			status: "completed",
			topic: "Mở bài Writing",
			zoom: "https://zoom.us/secret-1",
		},
		{
			id: "l-16-2",
			orgId: "org-1",
			classId: "cls-dated",
			enrollmentId: "en-2",
			day: 1,
			time: "19:00",
			dur: 90,
			date: "2026-11-16",
			status: "completed",
			topic: "Mở bài Writing",
			zoom: "https://zoom.us/secret-1",
		},
		{
			id: "l-18-1",
			orgId: "org-1",
			classId: "cls-dated",
			enrollmentId: "en-1",
			day: 3,
			time: "19:00",
			dur: 90,
			date: "2026-11-18",
			status: "holiday",
		},
		{
			id: "l-18-2",
			orgId: "org-1",
			classId: "cls-dated",
			enrollmentId: "en-2",
			day: 3,
			time: "19:00",
			dur: 90,
			date: "2026-11-18",
			status: "holiday",
		},
		{
			id: "l-20-1",
			orgId: "org-1",
			classId: "cls-dated",
			enrollmentId: "en-1",
			day: 5,
			time: "19:00",
			dur: 90,
			date: "2026-11-20",
			status: "absent",
			attendance: "excused_shift",
			attendanceNote: "Private student absence note",
		},
		{
			id: "l-20-2",
			orgId: "org-1",
			classId: "cls-dated",
			enrollmentId: "en-2",
			day: 5,
			time: "19:00",
			dur: 90,
			date: "2026-11-20",
			status: "absent",
			attendance: "excused_shift",
		},
		{
			id: "l-23-1",
			orgId: "org-1",
			classId: "cls-dated",
			enrollmentId: "en-1",
			day: 1,
			time: "19:00",
			dur: 90,
			date: "2026-11-23",
			status: "upcoming",
		},
		{
			id: "l-23-2",
			orgId: "org-1",
			classId: "cls-dated",
			enrollmentId: "en-2",
			day: 1,
			time: "19:00",
			dur: 90,
			date: "2026-11-23",
			status: "upcoming",
		},
		{
			id: "l-25-1",
			orgId: "org-1",
			classId: "cls-dated",
			enrollmentId: "en-1",
			day: 3,
			time: "19:00",
			dur: 90,
			date: "2026-11-25",
			status: "cancelled",
		},
		{
			id: "l-25-2",
			orgId: "org-1",
			classId: "cls-dated",
			enrollmentId: "en-2",
			day: 3,
			time: "19:00",
			dur: 90,
			date: "2026-11-25",
			status: "cancelled",
		},
		{
			id: "l-27-1",
			orgId: "org-1",
			classId: "cls-dated",
			enrollmentId: "en-1",
			day: 5,
			time: "19:00",
			dur: 90,
			date: "2026-11-27",
			status: "upcoming",
		},
		{
			id: "l-27-2",
			orgId: "org-1",
			classId: "cls-dated",
			enrollmentId: "en-2",
			day: 5,
			time: "19:00",
			dur: 90,
			date: "2026-11-27",
			status: "upcoming",
		},
		// Paused class has a dated session
		{
			id: "l-paused-1",
			orgId: "org-1",
			classId: "cls-paused",
			enrollmentId: "en-paused-1",
			day: 2,
			time: "18:00",
			dur: 90,
			date: "2026-11-24",
			status: "upcoming",
		},
		// Legacy class has NULL date lesson
		{
			id: "l-legacy-1",
			orgId: "org-1",
			classId: "cls-legacy",
			enrollmentId: "en-legacy-1",
			day: 4,
			time: "19:00",
			dur: 90,
			date: null,
			status: "upcoming",
		},
		// Org 2 class session
		{
			id: "l-org2-1",
			orgId: "org-2",
			classId: "cls-org2",
			enrollmentId: "en-org2-1",
			day: 1,
			time: "20:00",
			dur: 90,
			date: "2026-11-23",
			status: "upcoming",
		},
	]);

	// Manual class sessions for cls-manual (one active, one shifted holiday) & cls-manual-empty
	await db.insert(schema.classSession).values([
		{
			id: "cs-manual-1",
			orgId: "org-1",
			classId: "cls-manual",
			date: "2026-11-21",
			time: "14:00",
			dur: 60,
			topic: "Speaking Part 2 Cue Cards",
			zoom: "https://zoom.us/secret-manual",
		},
		{
			id: "cs-manual-shifted",
			orgId: "org-1",
			classId: "cls-manual",
			date: "2026-11-28",
			time: "14:00",
			dur: 60,
			topic: "Buổi nghỉ dời",
		},
		{
			id: "cs-manual-empty-1",
			orgId: "org-1",
			classId: "cls-manual-empty",
			date: "2026-11-22",
			time: "10:00",
			dur: 60,
			topic: "Empty class session",
		},
	]);
	await db.insert(schema.organizationHoliday).values({
		id: "hol-manual-1",
		orgId: "org-1",
		name: "Nghỉ lễ test",
		fromDate: "2026-11-28",
		toDate: "2026-11-28",
		scope: "classes",
		mode: "shift",
		notify: false,
		createdByUserId: "u-t1",
	});
	await db.insert(schema.holidaySessionShift).values({
		id: "hss-manual-1",
		orgId: "org-1",
		holidayId: "hol-manual-1",
		classId: "cls-manual",
		originalDate: "2026-11-28",
		makeupDate: "2026-12-05",
	});

	await db.insert(schema.assignmentPrompt).values([
		{
			id: "pr-ready-1",
			orgId: "org-1",
			task: "task2",
			genre: "",
			skill: "writing",
			part: "task2",
			type: "discuss",
			title: "Solar Microgrids Essay",
			prompt: "<p>Discuss solar microgrids in rural communities.</p>",
			status: "ready",
		},
		{
			id: "pr-ready-2",
			orgId: "org-1",
			task: "p1",
			genre: "",
			skill: "reading",
			part: "p1",
			type: "tfng",
			title: "Reading TFNG Practice",
			prompt: "",
			passage: "<p>Passage text</p>",
			questions: JSON.stringify([
				{ stem: "Statement 1", answer: "TRUE", alts: "", type: "tfng" },
			]),
			status: "ready",
		},
		{
			id: "pr-draft-1",
			orgId: "org-1",
			task: "task2",
			genre: "",
			skill: "writing",
			part: "task2",
			type: "opinion",
			title: "Draft Unready Prompt",
			prompt: "<p>Draft only</p>",
			status: "draft",
		},
		{
			id: "pr-org2",
			orgId: "org-2",
			task: "task2",
			genre: "",
			skill: "writing",
			part: "task2",
			type: "discuss",
			title: "Org 2 Secret Prompt",
			prompt: "<p>Private</p>",
			status: "ready",
		},
	]);

	// Existing study pack assignment on 2026-11-23 using pr-ready-1 (must NOT be listed or block normal assign)
	await db.insert(schema.classAssignment).values({
		id: "ca-pack-1",
		orgId: "org-1",
		classId: "cls-dated",
		promptId: "pr-ready-1",
		title: "Study Pack Item",
		due: "2026-11-30",
		sessionDate: "2026-11-23",
		classStudyPackId: "csp-1",
		targetScope: "class",
	});

	const t1Res = await app.request("/api/mcp-tokens", {
		method: "POST",
		headers: {
			"x-test-user": "teacher-1",
			origin: TEACHER_ORIGIN,
			"content-type": "application/json",
		},
		body: JSON.stringify({ name: "Claude Desktop", expiresInDays: 90 }),
	});
	expect(t1Res.status).toBe(201);
	const teacher1Token = mcpTokenCreateResponseSchema.parse(
		await t1Res.json(),
	).rawToken;

	const t2Res = await app.request("/api/mcp-tokens", {
		method: "POST",
		headers: {
			"x-test-user": "teacher-2",
			origin: TEACHER_ORIGIN,
			"content-type": "application/json",
		},
		body: JSON.stringify({ name: "Org 2 Desktop", expiresInDays: 90 }),
	});
	expect(t2Res.status).toBe(201);
	const teacher2Token = mcpTokenCreateResponseSchema.parse(
		await t2Res.json(),
	).rawToken;

	async function connectMcp(token: string) {
		const mcpClient = new Client({
			name: "vitest-class-assign-client",
			version: "1.0.0",
		});
		const transport = new StreamableHTTPClientTransport(
			new URL("http://localhost:8000/mcp"),
			{
				fetch: async (input, init) => {
					const req =
						input instanceof Request ? input : new Request(input, init);
					return app.fetch(req);
				},
				requestInit: {
					headers: { Authorization: `Bearer ${token}` },
				},
			},
		);
		await mcpClient.connect(transport);
		return {
			client: mcpClient,
			close: async () => {
				await mcpClient.close();
			},
		};
	}

	async function flushBackground() {
		while (backgroundTasks.length > 0) {
			const batch = backgroundTasks.splice(0, backgroundTasks.length);
			await Promise.all(batch);
		}
	}

	return {
		app,
		db,
		teacher1Token,
		teacher2Token,
		connectMcp,
		flushBackground,
		sentMails,
		getMailerAccessCount: () => mailerAccessCount,
		setNow(iso: string) {
			now = new Date(iso);
		},
		armNextBatchHook(hook: () => Promise<void>) {
			dbWriteInterceptor = hook;
		},
	};
}

describe("Remote MCP class-session assignment tools (/mcp)", () => {
	test("list_classes supports active/paused/all filter, Vietnamese NFC search, pagination, org isolation, and leaks zero PII or secrets", async () => {
		const h = await createTestHarness();
		const { client, close } = await h.connectMcp(h.teacher1Token);
		try {
			// Default active filter excludes cls-paused and cls-org2
			const activeRes = parseStructured<{
				todayVN: string;
				timezone: string;
				classes: Array<{
					id: string;
					name: string;
					status: string;
					activeStudentCount: number;
					hasAssignableSessions: boolean;
					classUrl: string;
				}>;
				total: number;
				has_more: boolean;
			}>(
				(await client.callTool({
					name: "list_classes",
					arguments: {},
				})) as never,
			);
			expect(activeRes.todayVN).toBe("2026-11-18");
			expect(activeRes.timezone).toBe("Asia/Ho_Chi_Minh");
			const ids = activeRes.classes.map((c) => c.id);
			expect(ids).not.toContain("cls-paused");
			expect(ids).not.toContain("cls-org2");

			const dated = activeRes.classes.find((c) => c.id === "cls-dated");
			expect(dated?.activeStudentCount).toBe(2); // excludes invited, removed, demo-student:1
			expect(dated?.hasAssignableSessions).toBe(true);
			expect(dated?.classUrl).toBe(`${APP_ORIGIN}/classes/cls-dated`);

			expect(
				activeRes.classes.find((c) => c.id === "cls-manual")
					?.hasAssignableSessions,
			).toBe(true);
			expect(
				activeRes.classes.find((c) => c.id === "cls-legacy")
					?.hasAssignableSessions,
			).toBe(false);
			expect(
				activeRes.classes.find((c) => c.id === "cls-empty")
					?.hasAssignableSessions,
			).toBe(false);
			expect(
				activeRes.classes.find((c) => c.id === "cls-manual-empty")
					?.hasAssignableSessions,
			).toBe(false);

			// Must not expose tuitionFee, notes, openingNote, or any student PII
			const rawJson = JSON.stringify(activeRes);
			expect(rawJson).not.toContain("4500000");
			expect(rawJson).not.toContain("Secret teacher class note");
			expect(rawJson).not.toContain("Secret opening note");
			expect(rawJson).not.toContain("Minh Anh");
			expect(rawJson).not.toContain("minhanh@student.local");
			expect(rawJson).not.toContain("0901000001");

			// Vietnamese NFC / NFD search for Đề
			const nfdQuery = "Đề".normalize("NFD");
			const searchRes = parseStructured<{
				classes: Array<{ id: string }>;
				total: number;
			}>(
				(await client.callTool({
					name: "list_classes",
					arguments: { query: nfdQuery, status: "all" },
				})) as never,
			);
			expect(searchRes.classes.map((c) => c.id)).toEqual(["cls-dated"]);

			// Pagination + status="all" includes paused class with hasAssignableSessions=false
			const page1 = parseStructured<{
				classes: Array<{ id: string }>;
				total: number;
				has_more: boolean;
				next_offset?: number;
			}>(
				(await client.callTool({
					name: "list_classes",
					arguments: { status: "all", limit: 2, offset: 0 },
				})) as never,
			);
			expect(page1.classes).toHaveLength(2);
			expect(page1.total).toBe(6);
			expect(page1.has_more).toBe(true);
			expect(page1.next_offset).toBe(2);

			// Lazy mailer MUST NOT be evaluated for read tools
			expect(h.getMailerAccessCount()).toBe(0);
		} finally {
			await close();
		}
	});

	test("list_class_sessions matches syllabus sessionIndex, manual sessions, assignabilityStatus variants, and filters", async () => {
		const h = await createTestHarness();
		const { client, close } = await h.connectMcp(h.teacher1Token);
		try {
			// All sessions (only_assignable: false) on cls-dated
			const allRes = parseStructured<{
				classId: string;
				assignabilityStatus: string;
				activeStudentCount: number;
				sessions: Array<{
					date: string;
					sessionIndex: number | null;
					status: string;
					assignable: boolean;
					curriculumTitle: string | null;
					moduleTitle: string | null;
					assignedCount: number;
				}>;
			}>(
				(await client.callTool({
					name: "list_class_sessions",
					arguments: { class_id: "cls-dated", only_assignable: false },
				})) as never,
			);
			expect(allRes.assignabilityStatus).toBe("ok");
			expect(allRes.activeStudentCount).toBe(2);
			const byDate = new Map(allRes.sessions.map((s) => [s.date, s]));
			expect(byDate.get("2026-11-16")).toMatchObject({
				sessionIndex: 1,
				status: "completed",
				assignable: true,
				curriculumTitle: "Task 2 Opinion Essays",
				moduleTitle: "Module 1: Foundation",
			});
			expect(byDate.get("2026-11-18")).toMatchObject({
				sessionIndex: null,
				status: "holiday",
				assignable: false,
				curriculumTitle: null,
			});
			expect(byDate.get("2026-11-20")).toMatchObject({
				sessionIndex: null,
				assignable: true, // active absent/excused_shift row is not holiday/cancelled
			});
			expect(byDate.get("2026-11-23")).toMatchObject({
				sessionIndex: 2,
				status: "upcoming",
				assignable: true,
				curriculumTitle: "Reading TFNG Mastery",
				assignedCount: 0, // Study pack row is excluded
			});
			expect(byDate.get("2026-11-25")).toMatchObject({
				sessionIndex: 3,
				status: "cancelled",
				assignable: false,
				curriculumTitle: "Listening Form Completion",
			});
			expect(byDate.get("2026-11-27")).toMatchObject({
				sessionIndex: 4,
				status: "upcoming",
				assignable: true,
				curriculumTitle: null,
			});
			const serialized = JSON.stringify(allRes);
			expect(serialized).not.toContain("zoom.us");
			expect(serialized).not.toContain("INTERNAL_SECRET");
			expect(serialized).not.toContain("Private student absence note");

			// Default only_assignable=true + date filter
			const filteredRes = parseStructured<{
				sessions: Array<{ date: string }>;
			}>(
				(await client.callTool({
					name: "list_class_sessions",
					arguments: {
						class_id: "cls-dated",
						from_date: "2026-11-17",
						to_date: "2026-11-26",
					},
				})) as never,
			);
			expect(filteredRes.sessions.map((s) => s.date)).toEqual([
				"2026-11-20",
				"2026-11-23",
			]);

			// Manual class excludes shifted holiday session when only_assignable=true
			const manualRes = parseStructured<{
				assignabilityStatus: string;
				sessions: Array<{ date: string; topic: string }>;
			}>(
				(await client.callTool({
					name: "list_class_sessions",
					arguments: { class_id: "cls-manual" },
				})) as never,
			);
			expect(manualRes.assignabilityStatus).toBe("ok");
			expect(manualRes.sessions.map((s) => s.date)).toEqual(["2026-11-21"]);
			expect(manualRes.sessions[0]?.topic).toBe("Speaking Part 2 Cue Cards");

			// Assignability statuses: paused, legacy, no_persisted_sessions, no_active_students
			const pausedRes = parseStructured<{
				assignabilityStatus: string;
				sessions: Array<{ date: string; assignable: boolean }>;
			}>(
				(await client.callTool({
					name: "list_class_sessions",
					arguments: { class_id: "cls-paused" },
				})) as never,
			);
			expect(pausedRes.assignabilityStatus).toBe("class_paused");
			expect(pausedRes.sessions.map((s) => s.date)).toEqual(["2026-11-24"]);

			const legacyRes = parseStructured<{
				assignabilityStatus: string;
				sessions: unknown[];
			}>(
				(await client.callTool({
					name: "list_class_sessions",
					arguments: { class_id: "cls-legacy" },
				})) as never,
			);
			expect(legacyRes.assignabilityStatus).toBe("legacy_undated_class");
			expect(legacyRes.sessions).toHaveLength(0);

			const emptyRes = parseStructured<{ assignabilityStatus: string }>(
				(await client.callTool({
					name: "list_class_sessions",
					arguments: { class_id: "cls-empty" },
				})) as never,
			);
			expect(emptyRes.assignabilityStatus).toBe("no_persisted_sessions");

			const manualEmptyRes = parseStructured<{
				assignabilityStatus: string;
				sessions: Array<{ date: string }>;
			}>(
				(await client.callTool({
					name: "list_class_sessions",
					arguments: { class_id: "cls-manual-empty" },
				})) as never,
			);
			expect(manualEmptyRes.assignabilityStatus).toBe("no_active_students");
			expect(manualEmptyRes.sessions.map((s) => s.date)).toEqual([
				"2026-11-22",
			]);

			// Cross-org IDOR rejected
			const org2Res = await client.callTool({
				name: "list_class_sessions",
				arguments: { class_id: "cls-org2" },
			});
			expect(errorText(org2Res as never)).toContain("not found");
			expect(h.getMailerAccessCount()).toBe(0);
		} finally {
			await close();
		}
	});

	test("assign_prompt_to_class_session assigns whole class (future & past sessions, manual class), notifies in-app + email, lists assignments without PII, and appears on student portal", async () => {
		const h = await createTestHarness("2026-11-18T03:00:00.000Z");
		const { client, close } = await h.connectMcp(h.teacher1Token);
		try {
			// 1. Assign to future dated session (2026-11-23)
			const futureAssign = parseStructured<{
				id: string;
				classId: string;
				className: string;
				sessionDate: string;
				promptId: string;
				title: string;
				due: string;
				dueAt: string;
				targetScope: string;
				assignedStudentCount: number;
				notifiedStudentCount: number;
				warnings: string[];
				classUrl: string;
			}>(
				(await client.callTool({
					name: "assign_prompt_to_class_session",
					arguments: {
						class_id: "cls-dated",
						session_date: "2026-11-23",
						prompt_id: "pr-ready-1",
						due: "2026-11-26",
						due_time: "21:30",
						note: "Làm đầy đủ trước buổi kế tiếp.",
					},
				})) as never,
			);
			expect(futureAssign.targetScope).toBe("class");
			expect(futureAssign.sessionDate).toBe("2026-11-23");
			expect(futureAssign.assignedStudentCount).toBe(2);
			expect(futureAssign.notifiedStudentCount).toBe(2);
			expect(futureAssign.warnings).toEqual([]);
			expect(futureAssign.classUrl).toBe(
				`${APP_ORIGIN}/classes/cls-dated?tab=assignments`,
			);

			await h.flushBackground();
			expect(h.getMailerAccessCount()).toBe(1);
			expect(h.sentMails).toHaveLength(2);
			expect(h.sentMails[0]?.html).toContain(
				`${STUDENT_ORIGIN}/learn/quizzes/${futureAssign.id}`,
			);

			// Verify DB rows + notification_record
			const [caRow] = await h.db
				.select()
				.from(schema.classAssignment)
				.where(eq(schema.classAssignment.id, futureAssign.id));
			expect(caRow?.sessionDate).toBe("2026-11-23");
			expect(caRow?.targetScope).toBe("class");

			const notifRows = await h.db
				.select()
				.from(schema.notificationRecord)
				.where(eq(schema.notificationRecord.refId, futureAssign.id));
			expect(notifRows).toHaveLength(2);

			// Verify Student Portal session detail sees the new assignment
			const studentRes = await h.app.request(
				"/api/student/classes/cls-dated/sessions/2026-11-23",
				{ headers: { "x-test-user": "student-1" } },
			);
			expect(studentRes.status).toBe(200);
			const sessionDetail = studentSessionDetailResponseSchema.parse(
				await studentRes.json(),
			);
			expect(sessionDetail.assignments.map((a) => a.id)).toContain(
				futureAssign.id,
			);

			// 2. Assign to past session (2026-11-16 < todayVN 2026-11-18) with different prompt succeeds
			const pastAssign = parseStructured<{
				id: string;
				sessionDate: string;
				assignedStudentCount: number;
			}>(
				(await client.callTool({
					name: "assign_prompt_to_class_session",
					arguments: {
						class_id: "cls-dated",
						session_date: "2026-11-16",
						prompt_id: "pr-ready-2",
						due: "2026-11-20",
					},
				})) as never,
			);
			expect(pastAssign.sessionDate).toBe("2026-11-16");
			expect(pastAssign.assignedStudentCount).toBe(2);

			// 3. Assign same prompt (pr-ready-1) to a different session (2026-11-27) succeeds with warning
			const crossSessionAssign = parseStructured<{
				id: string;
				warnings: string[];
			}>(
				(await client.callTool({
					name: "assign_prompt_to_class_session",
					arguments: {
						class_id: "cls-dated",
						session_date: "2026-11-27",
						prompt_id: "pr-ready-1",
						due: "2026-11-30",
					},
				})) as never,
			);
			expect(crossSessionAssign.warnings.length).toBeGreaterThan(0);

			// 4. Manual class session succeeds
			const manualAssign = parseStructured<{
				id: string;
				assignedStudentCount: number;
			}>(
				(await client.callTool({
					name: "assign_prompt_to_class_session",
					arguments: {
						class_id: "cls-manual",
						session_date: "2026-11-21",
						prompt_id: "pr-ready-1",
						due: "2026-11-25",
					},
				})) as never,
			);
			expect(manualAssign.assignedStudentCount).toBe(1);

			// 5. Simulate 1 submitted target + 1 submitted attempt and check list_class_assignments
			await h.db
				.update(schema.classAssignmentTarget)
				.set({ submittedAt: "2026-11-18T09:00:00.000Z" })
				.where(
					and(
						eq(schema.classAssignmentTarget.assignmentId, futureAssign.id),
						eq(schema.classAssignmentTarget.studentId, "st-1"),
					),
				);
			await h.db.insert(schema.quizAttempt).values({
				id: "qa-sub-2",
				orgId: "org-1",
				assignmentId: futureAssign.id,
				studentId: "st-2",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: "[]",
				submittedAt: new Date("2026-11-18T10:00:00.000Z"),
			});

			const listRes = parseStructured<{
				assignments: Array<{
					id: string;
					sessionDate: string | null;
					assignedStudentCount: number;
					submittedCount: number;
				}>;
				total: number;
			}>(
				(await client.callTool({
					name: "list_class_assignments",
					arguments: { class_id: "cls-dated", session_date: "2026-11-23" },
				})) as never,
			);
			expect(listRes.total).toBe(1); // excludes ca-pack-1 (study pack)
			expect(listRes.assignments[0]).toMatchObject({
				id: futureAssign.id,
				sessionDate: "2026-11-23",
				assignedStudentCount: 2,
				submittedCount: 2,
			});
			const listJson = JSON.stringify(listRes);
			expect(listJson).not.toContain("st-1");
			expect(listJson).not.toContain("Minh Anh");

			// Cross-org IDOR & invalid calendar date on list_class_assignments
			expect(
				errorText(
					(await client.callTool({
						name: "list_class_assignments",
						arguments: { class_id: "cls-org2" },
					})) as never,
				),
			).toContain("not found");
			expect(
				errorText(
					(await client.callTool({
						name: "list_class_assignments",
						arguments: { class_id: "cls-dated", session_date: "2026-02-30" },
					})) as never,
				),
			).toContain("invalid session_date filter");
		} finally {
			await close();
		}
	});

	test("enforces guards: duplicate + allow_duplicate, paused, invalid sessions, draft prompt, due/due_time, roster 0 & >100, cap 200, IDOR, TA 403, lazy mailer, and TOCTOU races", async () => {
		const h = await createTestHarness("2026-11-18T03:00:00.000Z"); // 10:00 VN
		const { client, close } = await h.connectMcp(h.teacher1Token);
		try {
			// Draft prompt rejected with editUrl
			const draftErr = errorText(
				(await client.callTool({
					name: "assign_prompt_to_class_session",
					arguments: {
						class_id: "cls-dated",
						session_date: "2026-11-23",
						prompt_id: "pr-draft-1",
						due: "2026-11-26",
					},
				})) as never,
			);
			expect(draftErr).toContain(
				`${APP_ORIGIN}/assignments/new?promptId=pr-draft-1`,
			);

			// Ready bankable prompt with empty optionBank rejected with editPrompt URL
			await h.db.insert(schema.assignmentPrompt).values({
				id: "pr-headings-broken-mcp",
				orgId: "org-1",
				task: "p2",
				genre: "",
				skill: "reading",
				part: "p2",
				type: "headings",
				title: "Broken Headings MCP",
				prompt: "",
				passage: "<p>Passage text</p>",
				questions: JSON.stringify([
					{ stem: "Para A", opts: null, answer: "i", alts: "" },
				]),
				optionBank: "[]",
				status: "ready",
			});
			const bankErr = errorText(
				(await client.callTool({
					name: "assign_prompt_to_class_session",
					arguments: {
						class_id: "cls-dated",
						session_date: "2026-11-23",
						prompt_id: "pr-headings-broken-mcp",
						due: "2026-11-26",
					},
				})) as never,
			);
			expect(bankErr).toContain("option bank");
			expect(bankErr).toContain(
				`${APP_ORIGIN}/assignments/new?promptId=pr-headings-broken-mcp`,
			);

			// Paused class rejected with classUrl
			const pausedErr = errorText(
				(await client.callTool({
					name: "assign_prompt_to_class_session",
					arguments: {
						class_id: "cls-paused",
						session_date: "2026-11-24",
						prompt_id: "pr-ready-1",
						due: "2026-11-26",
					},
				})) as never,
			);
			expect(pausedErr).toContain("paused");
			expect(pausedErr).toContain(`${APP_ORIGIN}/classes/cls-paused`);

			// Holiday, cancelled, shifted manual, nonexistent, and invalid calendar date rejected
			for (const [clsId, badDate] of [
				["cls-dated", "2026-11-18"], // holiday
				["cls-dated", "2026-11-25"], // cancelled
				["cls-dated", "2026-12-31"], // nonexistent
				["cls-dated", "2026-02-30"], // invalid calendar
				["cls-manual", "2026-11-28"], // holiday-shifted manual
			] as const) {
				const res = await client.callTool({
					name: "assign_prompt_to_class_session",
					arguments: {
						class_id: clsId,
						session_date: badDate,
						prompt_id: "pr-ready-1",
						due: "2026-12-01",
					},
				});
				expect((res as { isError?: boolean }).isError).toBe(true);
			}

			// Past due & today's past due_time rejected
			expect(
				(
					(await client.callTool({
						name: "assign_prompt_to_class_session",
						arguments: {
							class_id: "cls-dated",
							session_date: "2026-11-23",
							prompt_id: "pr-ready-1",
							due: "2026-11-17",
						},
					})) as { isError?: boolean }
				).isError,
			).toBe(true);
			expect(
				(
					(await client.callTool({
						name: "assign_prompt_to_class_session",
						arguments: {
							class_id: "cls-dated",
							session_date: "2026-11-23",
							prompt_id: "pr-ready-1",
							due: "2026-11-18",
							due_time: "09:30", // < 10:00 VN
						},
					})) as { isError?: boolean }
				).isError,
			).toBe(true);

			// 0 active students rejected
			const zeroErr = errorText(
				(await client.callTool({
					name: "assign_prompt_to_class_session",
					arguments: {
						class_id: "cls-manual-empty",
						session_date: "2026-11-22",
						prompt_id: "pr-ready-1",
						due: "2026-11-25",
					},
				})) as never,
			);
			expect(zeroErr).toContain("no active");

			// Cross-org IDOR class & prompt rejected
			expect(
				(
					(await client.callTool({
						name: "assign_prompt_to_class_session",
						arguments: {
							class_id: "cls-org2",
							session_date: "2026-11-23",
							prompt_id: "pr-ready-1",
							due: "2026-11-25",
						},
					})) as { isError?: boolean }
				).isError,
			).toBe(true);
			expect(
				(
					(await client.callTool({
						name: "assign_prompt_to_class_session",
						arguments: {
							class_id: "cls-dated",
							session_date: "2026-11-23",
							prompt_id: "pr-org2",
							due: "2026-11-25",
						},
					})) as { isError?: boolean }
				).isError,
			).toBe(true);

			// >100 active students rejected cleanly (0 rows created)
			await h.db.insert(schema.classTable).values({
				id: "cls-big",
				orgId: "org-1",
				name: "Big Class",
				schedule: "T2 19:00",
				sessionsTotal: 4,
				startDate: "2026-11-16",
				status: "active",
			});
			await h.db.insert(schema.classSession).values({
				id: "cs-big-1",
				orgId: "org-1",
				classId: "cls-big",
				date: "2026-11-23",
				time: "19:00",
				dur: 90,
			});
			const bigStudents = Array.from({ length: 101 }, (_, i) => ({
				id: `st-big-${i + 1}`,
				orgId: "org-1",
				name: `HV ${i + 1}`,
			}));
			const bigEnrolls = bigStudents.map((s, i) => ({
				id: `en-big-${i + 1}`,
				orgId: "org-1",
				classId: "cls-big",
				studentId: s.id,
				status: "active",
			}));
			for (let i = 0; i < bigStudents.length; i += 25) {
				await h.db.insert(schema.student).values(bigStudents.slice(i, i + 25));
				await h.db
					.insert(schema.enrollment)
					.values(bigEnrolls.slice(i, i + 25));
			}
			const bigSessionRes = parseStructured<{ assignabilityStatus: string }>(
				(await client.callTool({
					name: "list_class_sessions",
					arguments: { class_id: "cls-big" },
				})) as never,
			);
			expect(bigSessionRes.assignabilityStatus).toBe("roster_limit_exceeded");
			const bigErr = errorText(
				(await client.callTool({
					name: "assign_prompt_to_class_session",
					arguments: {
						class_id: "cls-big",
						session_date: "2026-11-23",
						prompt_id: "pr-ready-1",
						due: "2026-11-25",
					},
				})) as never,
			);
			expect(bigErr).toContain("100");
			const bigRows = await h.db
				.select()
				.from(schema.classAssignment)
				.where(eq(schema.classAssignment.classId, "cls-big"));
			expect(bigRows).toHaveLength(0);

			// Lazy mailer MUST STILL be 0 after all failed writes above!
			expect(h.getMailerAccessCount()).toBe(0);
			expect(h.sentMails).toHaveLength(0);

			// TOCTOU race 1: session cancelled right before db.batch -> fails cleanly, 0 rows, 0 emails
			h.armNextBatchHook(async () => {
				await h.db
					.update(schema.lesson)
					.set({ status: "cancelled" })
					.where(
						and(
							eq(schema.lesson.classId, "cls-dated"),
							eq(schema.lesson.date, "2026-11-27"),
						),
					);
			});
			const toctouCancelErr = errorText(
				(await client.callTool({
					name: "assign_prompt_to_class_session",
					arguments: {
						class_id: "cls-dated",
						session_date: "2026-11-27",
						prompt_id: "pr-ready-2",
						due: "2026-11-30",
					},
				})) as never,
			);
			expect(toctouCancelErr).toContain("not assignable");
			expect(toctouCancelErr).toContain("list_class_sessions");
			expect(h.getMailerAccessCount()).toBe(0);
			const cancelledLessonsAfter = await h.db
				.select({ status: schema.lesson.status })
				.from(schema.lesson)
				.where(
					and(
						eq(schema.lesson.classId, "cls-dated"),
						eq(schema.lesson.date, "2026-11-27"),
					),
				);
			expect(
				cancelledLessonsAfter.every((row) => row.status === "cancelled"),
			).toBe(true);
			const cancelRaceRows = await h.db
				.select({ id: schema.classAssignment.id })
				.from(schema.classAssignment)
				.where(
					and(
						eq(schema.classAssignment.classId, "cls-dated"),
						eq(schema.classAssignment.promptId, "pr-ready-2"),
					),
				);
			expect(cancelRaceRows).toHaveLength(0);

			// TOCTOU race 2: class paused right before db.batch -> fails cleanly with paused error, 0 rows, 0 emails
			h.armNextBatchHook(async () => {
				await h.db
					.update(schema.classTable)
					.set({ status: "paused" })
					.where(eq(schema.classTable.id, "cls-dated"));
			});
			const toctouPauseErr = errorText(
				(await client.callTool({
					name: "assign_prompt_to_class_session",
					arguments: {
						class_id: "cls-dated",
						session_date: "2026-11-23",
						prompt_id: "pr-ready-2",
						due: "2026-11-30",
					},
				})) as never,
			);
			expect(toctouPauseErr).toContain("paused");
			expect(h.getMailerAccessCount()).toBe(0);
			const pauseRaceRows = await h.db
				.select({ id: schema.classAssignment.id })
				.from(schema.classAssignment)
				.where(
					and(
						eq(schema.classAssignment.classId, "cls-dated"),
						eq(schema.classAssignment.promptId, "pr-ready-2"),
					),
				);
			expect(pauseRaceRows).toHaveLength(0);
			// Restore cls-dated to active
			await h.db
				.update(schema.classTable)
				.set({ status: "active" })
				.where(eq(schema.classTable.id, "cls-dated"));

			// Concurrent double-call on same (class, session, prompt) -> exactly 1 succeeds, 1 rejected
			const [raceA, raceB] = await Promise.all([
				client.callTool({
					name: "assign_prompt_to_class_session",
					arguments: {
						class_id: "cls-dated",
						session_date: "2026-11-23",
						prompt_id: "pr-ready-1",
						due: "2026-11-26",
					},
				}),
				client.callTool({
					name: "assign_prompt_to_class_session",
					arguments: {
						class_id: "cls-dated",
						session_date: "2026-11-23",
						prompt_id: "pr-ready-1",
						due: "2026-11-26",
					},
				}),
			]);
			const raceErrors = [raceA, raceB].filter(
				(r) => (r as { isError?: boolean }).isError === true,
			);
			expect(raceErrors).toHaveLength(1);
			expect(errorText(raceErrors[0] as never)).toContain("already assigned");

			// allow_duplicate=true permits re-assigning same prompt on same session with warning
			const dupOk = parseStructured<{ id: string; warnings: string[] }>(
				(await client.callTool({
					name: "assign_prompt_to_class_session",
					arguments: {
						class_id: "cls-dated",
						session_date: "2026-11-23",
						prompt_id: "pr-ready-1",
						due: "2026-11-26",
						allow_duplicate: true,
					},
				})) as never,
			);
			expect(dupOk.warnings.length).toBeGreaterThan(0);

			// Cap 200 non-study-pack assignments per class blocks the 201st
			const existingCount = (
				await h.db
					.select({ id: schema.classAssignment.id })
					.from(schema.classAssignment)
					.where(eq(schema.classAssignment.classId, "cls-manual"))
			).length;
			const toSeed = 200 - existingCount;
			const seedRows = Array.from({ length: toSeed }, (_, i) => ({
				id: `ca-cap-${i + 1}`,
				orgId: "org-1",
				classId: "cls-manual",
				promptId: "pr-ready-1",
				title: `Cap ${i + 1}`,
				due: "2026-11-30",
				targetScope: "class",
			}));
			for (let i = 0; i < seedRows.length; i += 10) {
				await h.db
					.insert(schema.classAssignment)
					.values(seedRows.slice(i, i + 10));
			}
			const capErr = errorText(
				(await client.callTool({
					name: "assign_prompt_to_class_session",
					arguments: {
						class_id: "cls-manual",
						session_date: "2026-11-21",
						prompt_id: "pr-ready-2",
						due: "2026-11-25",
					},
				})) as never,
			);
			expect(capErr).toContain("limit reached");

			// TA role PAT is rejected with HTTP 403 forbidden_membership
			const { hashMcpToken } = await import("../lib/mcp/token-service");
			const taRawToken = "tos_mcp_ta_forbidden_token_001";
			await h.db.insert(schema.mcpToken).values({
				id: "tok-ta-1",
				orgId: "org-1",
				userId: "u-ta1",
				name: "TA Device",
				tokenPrefix: taRawToken.slice(0, 14),
				tokenHash: await hashMcpToken(taRawToken),
				createdAt: new Date(),
			});
			const taRes = await h.app.request("/mcp", {
				method: "POST",
				headers: {
					authorization: `Bearer ${taRawToken}`,
					"content-type": "application/json",
				},
				body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
			});
			expect(taRes.status).toBe(403);
			expect(await taRes.json()).toEqual({ error: "forbidden_membership" });
		} finally {
			await h.flushBackground();
			await close();
		}
	});

	test("assign_prompt_to_class_session runs cleanly on drizzle-orm/d1 adapter with transaction rollback", async () => {
		const sqlite = createClient({ url: "file::memory:" });
		await sqlite.execute("PRAGMA foreign_keys = ON");
		const libsql = drizzle(sqlite, { schema });
		await migrateTestDb(libsql, { migrationsFolder: MIGRATIONS_DIR });

		function makeD1Shim(conn: LibsqlClient): D1Database {
			const makePrepared = (query: string, bound: unknown[] = []) => {
				const execObj = async () => {
					const rs = await conn.execute({
						sql: query,
						args: bound as Parameters<LibsqlClient["execute"]>[0] extends {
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
					const rs = await conn.execute({
						sql: query,
						args: bound as Parameters<LibsqlClient["execute"]>[0] extends {
							args?: infer A;
						}
							? A
							: never,
					});
					const rows = rs.rows.map((row) => rs.columns.map((_, i) => row[i]));
					return opts?.columnNames ? [rs.columns, ...rows] : rows;
				};
				return {
					__query: query,
					__bound: bound,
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
					await conn.execute("BEGIN");
					try {
						const out: unknown[] = [];
						for (const stmt of stmts) {
							out.push(await stmt.all());
						}
						await conn.execute("COMMIT");
						return out;
					} catch (err) {
						await conn.execute("ROLLBACK").catch(() => {});
						throw err;
					}
				},
			} as unknown as D1Database;
		}

		const rawD1Db = drizzleD1(makeD1Shim(sqlite), { schema }) as unknown as Db;
		let d1BatchHook: (() => Promise<void>) | null = null;
		const d1Db = new Proxy(rawD1Db as unknown as object, {
			get(target, prop, receiver) {
				if (prop === "batch") {
					return async (stmts: unknown[]) => {
						if (d1BatchHook) {
							const hook = d1BatchHook;
							d1BatchHook = null;
							await hook();
						}
						return (
							rawD1Db as { batch: (s: unknown[]) => Promise<unknown> }
						).batch(stmts);
					};
				}
				const val = Reflect.get(target, prop, receiver);
				return typeof val === "function" ? val.bind(rawD1Db) : val;
			},
		}) as Db;
		await d1Db.insert(schema.organization).values({ id: "org-1", name: "Org" });
		await d1Db.insert(schema.user).values({
			id: "u-t1",
			name: "Cô Mỹ",
			email: "my@test.local",
			emailVerified: true,
			role: "teacher",
		});
		await d1Db.insert(schema.membership).values({
			id: "mem-1",
			orgId: "org-1",
			userId: "u-t1",
			role: "teacher",
		});
		await d1Db.insert(schema.classTable).values({
			id: "cls-d1",
			orgId: "org-1",
			name: "D1 Class",
			schedule: "T2 19:00",
			sessionsTotal: 4,
			startDate: "2026-11-16",
			status: "active",
		});
		const d1Students = Array.from({ length: 20 }, (_, i) => ({
			id: `st-d1-${i + 1}`,
			orgId: "org-1",
			name: `HV D1 ${i + 1}`,
		}));
		const d1Enrolls = d1Students.map((s, i) => ({
			id: `en-d1-${i + 1}`,
			orgId: "org-1",
			classId: "cls-d1",
			studentId: s.id,
			status: "active",
		}));
		await d1Db.insert(schema.student).values(d1Students);
		await d1Db.insert(schema.enrollment).values(d1Enrolls);
		await d1Db.insert(schema.classSession).values({
			id: "cs-d1-1",
			orgId: "org-1",
			classId: "cls-d1",
			date: "2026-11-23",
			time: "19:00",
			dur: 90,
		});
		await d1Db.insert(schema.assignmentPrompt).values([
			{
				id: "pr-d1",
				orgId: "org-1",
				task: "task2",
				genre: "",
				skill: "writing",
				part: "task2",
				type: "discuss",
				title: "D1 Essay Prompt",
				prompt: "<p>Write essay</p>",
				status: "ready",
			},
			{
				id: "pr-d1-2",
				orgId: "org-1",
				task: "task2",
				genre: "",
				skill: "writing",
				part: "task2",
				type: "discuss",
				title: "D1 Essay Prompt 2",
				prompt: "<p>Write essay 2</p>",
				status: "ready",
			},
		]);

		const d1App = buildApp({
			getDb: () => d1Db,
			corsOrigin: TEACHER_ORIGIN,
			appOrigin: APP_ORIGIN,
			studentOrigin: STUDENT_ORIGIN,
			getSessionUser: async () => USERS["teacher-1"] ?? null,
			authHandler: () => new Response("auth stub", { status: 404 }),
			now: () => new Date("2026-11-18T03:00:00.000Z"),
		});
		const tokRes = await d1App.request("/api/mcp-tokens", {
			method: "POST",
			headers: { origin: TEACHER_ORIGIN, "content-type": "application/json" },
			body: JSON.stringify({ name: "D1 Device", expiresInDays: 30 }),
		});
		const rawToken = mcpTokenCreateResponseSchema.parse(
			await tokRes.json(),
		).rawToken;

		const mcpClient = new Client({ name: "d1-client", version: "1.0.0" });
		const transport = new StreamableHTTPClientTransport(
			new URL("http://localhost:8000/mcp"),
			{
				fetch: async (input, init) => {
					const req =
						input instanceof Request ? input : new Request(input, init);
					return d1App.fetch(req);
				},
				requestInit: { headers: { Authorization: `Bearer ${rawToken}` } },
			},
		);
		await mcpClient.connect(transport);
		try {
			// Multi-chunk target inserts (20 > TARGET_INSERT_CHUNK_SIZE 15) on drizzle-orm/d1
			const res = parseStructured<{
				id: string;
				assignedStudentCount: number;
				notifiedStudentCount: number;
			}>(
				(await mcpClient.callTool({
					name: "assign_prompt_to_class_session",
					arguments: {
						class_id: "cls-d1",
						session_date: "2026-11-23",
						prompt_id: "pr-d1",
						due: "2026-11-25",
					},
				})) as never,
			);
			expect(res.assignedStudentCount).toBe(20);
			expect(res.notifiedStudentCount).toBe(20);
			const targets = await d1Db
				.select()
				.from(schema.classAssignmentTarget)
				.where(eq(schema.classAssignmentTarget.assignmentId, res.id));
			expect(targets).toHaveLength(20);

			// Exercise actual DrizzleQueryError + ROLLBACK on drizzle-orm/d1 when class pauses concurrently
			d1BatchHook = async () => {
				await rawD1Db
					.update(schema.classTable)
					.set({ status: "paused" })
					.where(eq(schema.classTable.id, "cls-d1"));
			};
			const d1RollbackErr = errorText(
				(await mcpClient.callTool({
					name: "assign_prompt_to_class_session",
					arguments: {
						class_id: "cls-d1",
						session_date: "2026-11-23",
						prompt_id: "pr-d1-2",
						due: "2026-11-25",
					},
				})) as never,
			);
			expect(d1RollbackErr).toContain("paused");
			const rolledBackRows = await d1Db
				.select({ id: schema.classAssignment.id })
				.from(schema.classAssignment)
				.where(eq(schema.classAssignment.promptId, "pr-d1-2"));
			expect(rolledBackRows).toHaveLength(0);

			// Exercise atomic 200-cap race guard when 199 non-study-pack assignments exist
			d1BatchHook = null;
			const capFill = Array.from({ length: 198 }, (_, idx) => ({
				id: `ca-cap-d1-${idx + 1}`,
				orgId: "org-1",
				classId: "cls-d1",
				promptId: "pr-d1",
				title: `Cap Fill ${idx + 1}`,
				due: "2026-11-30",
				targetScope: "class",
				sessionDate: "2026-11-23",
			}));
			for (let i = 0; i < capFill.length; i += 25) {
				await rawD1Db
					.insert(schema.classAssignment)
					.values(capFill.slice(i, i + 25));
			}
			await rawD1Db
				.update(schema.classTable)
				.set({ status: "active" })
				.where(eq(schema.classTable.id, "cls-d1"));
			const raceResults = await Promise.all([
				mcpClient.callTool({
					name: "assign_prompt_to_class_session",
					arguments: {
						class_id: "cls-d1",
						session_date: "2026-11-23",
						prompt_id: "pr-d1-2",
						due: "2026-11-25",
						allow_duplicate: true,
					},
				}),
				mcpClient.callTool({
					name: "assign_prompt_to_class_session",
					arguments: {
						class_id: "cls-d1",
						session_date: "2026-11-23",
						prompt_id: "pr-d1-2",
						due: "2026-11-25",
						allow_duplicate: true,
					},
				}),
			]);
			const succeeded = raceResults.filter((r) => !r.isError);
			const rejected = raceResults.filter((r) => r.isError);
			expect(succeeded).toHaveLength(1);
			expect(rejected).toHaveLength(1);
			expect(errorText(rejected[0] as never)).toContain("limit");
			const totalRows = await d1Db
				.select({ id: schema.classAssignment.id })
				.from(schema.classAssignment)
				.where(eq(schema.classAssignment.classId, "cls-d1"));
			expect(totalRows).toHaveLength(200);
		} finally {
			await mcpClient.close();
		}
	});
});
