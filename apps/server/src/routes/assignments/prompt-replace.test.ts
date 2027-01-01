import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	ASSIGNMENT_PROMPT_ERROR_CODES,
	type AssignmentPromptReplaceResponse,
	type AssignmentPromptUsage,
	CLASS_ASSIGNMENT_ERROR_CODES,
} from "@teacher-os/api/contracts";
import * as schema from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { beforeEach, describe, expect, test } from "vitest";
import { buildApp, type Db, type ServerApp } from "../../app";
import { createFakeAiGrader } from "../../lib/ai-grading/fake-grader";
import type { MediaStore } from "../../lib/media-store";
import type { SessionUser } from "../../session";

const CORS_ORIGINS = ["http://localhost:8001", "http://localhost:8003"];
const TEACHER_ORIGIN = "http://localhost:8001";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../../packages/db/src/migrations", import.meta.url).href,
);

const TEACHER_1 = { "x-test-user": "teacher-1" };
const TA_1 = { "x-test-user": "ta-1" };
const TEACHER_2 = { "x-test-user": "teacher-2" };

const sessionFor = async (headers: Headers): Promise<SessionUser | null> => {
	const key = headers.get("x-test-user");
	if (key === "teacher-1") {
		return { userId: "t-1", userName: "Cô Mỹ", role: "teacher" };
	}
	if (key === "ta-1") {
		return { userId: "ta-1", userName: "Trợ giảng", role: "teacher" };
	}
	if (key === "teacher-2") {
		return { userId: "t-2", userName: "Thầy An", role: "teacher" };
	}
	if (key === "student-1") {
		return {
			userId: "u-st-1",
			userName: "Minh",
			email: "minh@test.local",
			emailVerified: true,
			role: "student",
		};
	}
	return null;
};

const STUDENT_1 = { "x-test-user": "student-1" };
const STUDENT_ORIGIN = "http://localhost:8003";
const OLD = "p-old";
const NEW = "p-new";
const CODES = ASSIGNMENT_PROMPT_ERROR_CODES;

type PromptRow = typeof schema.assignmentPrompt.$inferInsert;

function promptRow(overrides: Partial<PromptRow> & { id: string }): PromptRow {
	return {
		orgId: "org-1",
		task: "p1",
		genre: "",
		skill: "reading",
		part: "p1",
		type: "tfng",
		title: `Đề ${overrides.id}`,
		prompt: "",
		passage: `<p>${overrides.id}</p>`,
		questions: JSON.stringify([
			{ stem: `Câu ${overrides.id}`, opts: null, answer: "TRUE", alts: "" },
		]),
		status: "ready",
		...overrides,
	};
}

describe("thay thế bản nháp đang được dùng", () => {
	let app: ServerApp;
	let db: Db;
	let deletedMediaKeys: string[];

	beforeEach(async () => {
		const client = createClient({ url: "file::memory:" });
		await client.execute("PRAGMA foreign_keys = ON");
		const rawDb = drizzle(client, { schema });
		await migrate(rawDb, { migrationsFolder: MIGRATIONS_DIR });
		db = rawDb as unknown as Db;
		deletedMediaKeys = [];
		const mediaStore: MediaStore = {
			async put() {},
			async get() {
				return null;
			},
			async delete(key) {
				deletedMediaKeys.push(key);
			},
		};

		await db.insert(schema.organization).values([
			{ id: "org-1", name: "Ms My IELTS" },
			{ id: "org-2", name: "Other Org" },
		]);
		await db.insert(schema.user).values([
			{ id: "t-1", name: "Cô Mỹ", email: "my@test.local", role: "teacher" },
			{ id: "ta-1", name: "TA", email: "ta@test.local", role: "teacher" },
			{ id: "t-2", name: "Thầy An", email: "an@test.local", role: "teacher" },
			{ id: "u-st-1", name: "Minh", email: "minh@test.local", role: "student" },
		]);
		await db.insert(schema.membership).values([
			{ id: "mem-1", orgId: "org-1", userId: "t-1", role: "teacher" },
			{ id: "mem-ta", orgId: "org-1", userId: "ta-1", role: "ta" },
			{ id: "mem-2", orgId: "org-2", userId: "t-2", role: "teacher" },
		]);
		await db.insert(schema.student).values([
			{
				id: "st-1",
				orgId: "org-1",
				name: "Minh",
				email: "minh@test.local",
			},
			{ id: "st-2", orgId: "org-1", name: "Lan", email: "lan@test.local" },
		]);
		await db.insert(schema.classTable).values([
			{ id: "cls-1", orgId: "org-1", name: "IELTS A", schedule: "T3 19:00" },
			{ id: "cls-2", orgId: "org-1", name: "IELTS B", schedule: "T4 19:00" },
		]);
		await db.insert(schema.enrollment).values([
			{
				id: "enr-1",
				orgId: "org-1",
				classId: "cls-1",
				studentId: "st-1",
				status: "active",
			},
		]);
		await db
			.insert(schema.assignmentPrompt)
			.values([
				promptRow({ id: OLD, status: "draft" }),
				promptRow({ id: NEW }),
			]);

		app = buildApp({
			getDb: () => db,
			corsOrigin: CORS_ORIGINS,
			getSessionUser: sessionFor,
			authHandler: () => new Response("ok"),
			getAiGrader: () => createFakeAiGrader(),
			getMediaStore: () => mediaStore,
		});
	});

	function callAs(
		user: Record<string, string>,
		path: string,
		method = "GET",
		body?: unknown,
		origin = TEACHER_ORIGIN,
	) {
		return app.request(path, {
			method,
			headers: { ...user, origin, "content-type": "application/json" },
			body: body === undefined ? undefined : JSON.stringify(body),
		});
	}

	async function replace(
		overrides: Record<string, unknown> = {},
		user: Record<string, string> = TEACHER_1,
	) {
		const res = await callAs(
			user,
			`/api/assignments/prompts/${OLD}/replace`,
			"POST",
			{ replacementId: NEW, confirmedInProgressCount: 0, ...overrides },
		);
		return {
			status: res.status,
			body: (await res.json()) as AssignmentPromptReplaceResponse & {
				code?: string;
			},
		};
	}

	async function usage(): Promise<AssignmentPromptUsage> {
		const res = await callAs(
			TEACHER_1,
			`/api/assignments/prompts/${OLD}/usage`,
		);
		expect(res.status).toBe(200);
		return (await res.json()) as AssignmentPromptUsage;
	}

	async function assign(
		id: string,
		classId = "cls-1",
		overrides: Partial<typeof schema.classAssignment.$inferInsert> = {},
	) {
		await db.insert(schema.classAssignment).values({
			id,
			orgId: "org-1",
			classId,
			promptId: OLD,
			title: "Tên cũ",
			due: "2099-12-20",
			dueAt: new Date("2099-12-20T10:00:00.000Z"),
			note: "Ghi chú",
			sessionDate: "2099-12-18",
			...overrides,
		});
		await db.insert(schema.classAssignmentTarget).values({
			id: `cat-${id}`,
			orgId: "org-1",
			assignmentId: id,
			studentId: "st-1",
		});
	}

	async function attempt(
		id: string,
		link: { assignmentId?: string; testId?: string },
		overrides: Partial<typeof schema.quizAttempt.$inferInsert> = {},
	) {
		await db.insert(schema.quizAttempt).values({
			id,
			orgId: "org-1",
			studentId: "st-1",
			mode: link.testId ? "practice" : "assignment",
			questionsSnapshot: "[]",
			...link,
			...overrides,
		});
	}

	async function addTest(id = "test-1") {
		await db.insert(schema.assignmentTest).values({
			id,
			orgId: "org-1",
			title: "Bộ đề Reading",
			skill: "reading",
			status: "ready",
		});
		await db.insert(schema.assignmentTestPart).values({
			id: `atp-${id}`,
			testId: id,
			promptId: OLD,
			part: "p1",
			position: 0,
		});
	}

	/** Bộ đề Other: bản nháp cũ ở phần đầu, thêm đề khác ở phần sau nếu có. */
	async function addOtherTest(second?: string) {
		await db.insert(schema.assignmentTest).values({
			id: "test-other",
			orgId: "org-1",
			title: "Bộ tự do",
			skill: "other",
		});
		await db.insert(schema.assignmentTestPart).values(
			[OLD, ...(second ? [second] : [])].map((promptId, position) => ({
				id: `atp-other-${position}`,
				testId: "test-other",
				promptId,
				part: `o${position + 1}`,
				position,
			})),
		);
	}

	async function addPack(id = "pack-1", orgId: string | null = "org-1") {
		await db
			.insert(schema.studyPack)
			.values({ id, orgId, title: "Lộ trình 14 ngày", status: "ready" });
		await db.insert(schema.studyPackItem).values({
			id: `item-${id}`,
			packId: id,
			dayIndex: 3,
			sourceKind: "org_prompt",
			sourceId: OLD,
		});
	}

	/** Chụp toàn bộ dữ liệu có thể bị đổi để chứng minh lỗi không ghi gì. */
	async function dump() {
		return {
			prompts: await db.select().from(schema.assignmentPrompt),
			assignments: await db.select().from(schema.classAssignment),
			targets: await db.select().from(schema.classAssignmentTarget),
			parts: await db.select().from(schema.assignmentTestPart),
			items: await db.select().from(schema.studyPackItem),
			attempts: await db.select().from(schema.quizAttempt),
			media: await db.select().from(schema.quizAttemptMedia),
		};
	}

	async function promptIdOf(assignmentId: string) {
		const [row] = await db
			.select({ promptId: schema.classAssignment.promptId })
			.from(schema.classAssignment)
			.where(eq(schema.classAssignment.id, assignmentId));
		return row?.promptId;
	}

	test("chuyển lớp học, bộ đề và Self Study Plan sang bài mới rồi xóa bản nháp", async () => {
		await assign("ca-1");
		await addTest();
		await addPack();
		expect(await usage()).toEqual({
			classAssignments: [
				{
					id: "ca-1",
					classId: "cls-1",
					className: "IELTS A",
					sessionDate: "2099-12-18",
					due: "2099-12-20",
					studyPackTitle: null,
					locked: false,
					inProgressCount: 0,
				},
			],
			tests: [
				{ id: "atp-test-1", title: "Bộ đề Reading", part: "p1", locked: false },
			],
			studyPacks: [
				{ id: "item-pack-1", title: "Lộ trình 14 ngày", dayIndex: 3 },
			],
		});
		const before = await dump();

		const res = await replace();
		expect(res).toEqual({
			status: 200,
			body: {
				id: OLD,
				updated: 3,
				skipped: 0,
				deleted: 1,
				deletedDraftCount: 0,
			},
		});

		const after = await dump();
		expect(after.prompts.map((row) => row.id)).toEqual([NEW]);
		expect(after.assignments).toEqual(
			before.assignments.map((row) => ({
				...row,
				promptId: NEW,
				title: `Đề ${NEW}`,
			})),
		);
		expect(after.targets).toEqual(before.targets);
		expect(after.parts).toEqual(
			before.parts.map((row) => ({ ...row, promptId: NEW })),
		);
		expect(after.items).toEqual(
			before.items.map((row) => ({ ...row, sourceId: NEW })),
		);
	});

	test("giữ lượt giao đã nộp, thay lượt giao chỉ có bản làm dở và dọn file của nó", async () => {
		await db.insert(schema.studyPack).values({
			id: "pack-x",
			orgId: "org-1",
			title: "Bộ đã gán",
			status: "ready",
		});
		await db.insert(schema.classStudyPack).values({
			id: "csp-1",
			orgId: "org-1",
			classId: "cls-1",
			packId: "pack-x",
			title: "Bộ đã gán",
			startDate: "2099-12-01",
		});
		await assign("ca-draft", "cls-1", { classStudyPackId: "csp-1" });
		await assign("ca-done", "cls-2");
		await attempt(
			"qa-draft",
			{ assignmentId: "ca-draft" },
			{ mediaKey: "media/draft-1" },
		);
		await db.insert(schema.quizAttemptMedia).values(
			["media/draft-1", "media/draft-2"].map((mediaKey, index) => ({
				id: `qam-${index}`,
				attemptId: "qa-draft",
				orgId: "org-1",
				position: index + 1,
				mediaKey,
				mediaName: "a.mp3",
				mediaType: "audio/mpeg",
				mediaSize: 1,
			})),
		);
		await attempt(
			"qa-done",
			{ assignmentId: "ca-done" },
			{ status: "submitted", mediaKey: "media/done" },
		);
		// Bản làm dở của học viên khác trong lượt giao đã khóa phải còn nguyên.
		await attempt(
			"qa-done-draft",
			{ assignmentId: "ca-done" },
			{ studentId: "st-2" },
		);
		const locks = (await usage()).classAssignments.map((row) => [
			row.id,
			row.locked,
			row.inProgressCount,
			row.studyPackTitle,
		]);
		expect(locks).toEqual([
			["ca-draft", false, 1, "Bộ đã gán"],
			["ca-done", true, 1, null],
		]);

		const res = await replace({ confirmedInProgressCount: 1 });
		expect(res.body).toEqual({
			id: OLD,
			updated: 1,
			skipped: 1,
			deleted: 0,
			deletedDraftCount: 1,
		});
		expect(await promptIdOf("ca-draft")).toBe(NEW);
		expect(await promptIdOf("ca-done")).toBe(OLD);
		const after = await dump();
		expect(after.attempts.map((row) => row.id).sort()).toEqual([
			"qa-done",
			"qa-done-draft",
		]);
		expect(after.media).toEqual([]);
		expect(after.prompts.map((row) => row.id).sort()).toEqual([NEW, OLD]);
		expect(deletedMediaKeys.sort()).toEqual(["media/draft-1", "media/draft-2"]);
	});

	test("từ chối khi số bản làm dở nhiều hơn số đã cảnh báo", async () => {
		await assign("ca-1");
		await attempt("qa-1", { assignmentId: "ca-1" });
		const before = await dump();
		const res = await replace({ confirmedInProgressCount: 0 });
		expect(res.status).toBe(409);
		expect(res.body.code).toBe(CODES.REPLACEMENT_IN_PROGRESS);
		expect(await dump()).toEqual(before);
	});

	test("từ chối khi mọi nơi đang dùng đã có bài làm", async () => {
		await assign("ca-1");
		await db
			.update(schema.classAssignmentTarget)
			.set({ submittedAt: "2026-12-01T00:00:00.000Z" });
		await addTest();
		await attempt("qa-practice", { testId: "test-1" });
		const before = await dump();
		const res = await replace();
		expect(res.status).toBe(409);
		expect(res.body.code).toBe(CODES.REPLACEMENT_LOCKED);
		expect(await dump()).toEqual(before);
	});

	test.each([
		["khác kỹ năng", { skill: "listening", part: "s1", type: "form" }],
		["còn là bản nháp", { status: "draft" }],
		["thuộc trung tâm khác", { orgId: "org-2" }],
		["là bản sao thư viện", { libraryRef: "lib-1" }],
		["khác part của bộ đề", { part: "p2" }],
		["kèm phần Writing", { writingPart: "task2", writingType: "discuss" }],
	] satisfies [string, Partial<PromptRow>][])(
		"từ chối bài thay thế %s",
		async (_label, overrides) => {
			await db
				.insert(schema.assignmentPrompt)
				.values(promptRow({ id: "p-bad", ...overrides }));
			await assign("ca-1");
			await addTest();
			await attempt("qa-1", { assignmentId: "ca-1" });
			const before = await dump();
			const res = await replace({
				replacementId: "p-bad",
				confirmedInProgressCount: 1,
			});
			expect(res.status).toBe(400);
			expect(res.body.code).toBe(CODES.REPLACEMENT_INVALID);
			expect(await dump()).toEqual(before);
		},
	);

	test("từ chối thay bằng chính nó hoặc đề kèm Writing cho Self Study Plan", async () => {
		await addPack();
		await db.insert(schema.assignmentPrompt).values(
			promptRow({
				id: "p-hybrid",
				writingPart: "task2",
				writingType: "discuss",
			}),
		);
		for (const replacementId of [OLD, "p-hybrid"]) {
			const res = await replace({ replacementId });
			expect(res.body.code).toBe(CODES.REPLACEMENT_INVALID);
		}
	});

	test("bộ đề Other nhận bài khác part và đề kèm Writing", async () => {
		await addOtherTest();
		await db.insert(schema.assignmentPrompt).values(
			promptRow({
				id: "p-free",
				part: "p2",
				writingPart: "task2",
				writingType: "discuss",
			}),
		);
		const res = await replace({ replacementId: "p-free" });
		expect(res.body).toMatchObject({ updated: 1, deleted: 1 });
		const [part] = (await dump()).parts;
		expect(part?.promptId).toBe("p-free");
	});

	test("có thêm bộ theo kỹ năng thì bộ Other không nới luật của bộ đó", async () => {
		await addOtherTest();
		await addTest();
		await db
			.insert(schema.assignmentPrompt)
			.values(promptRow({ id: "p-free", part: "p2" }));
		const before = await dump();
		const res = await replace({ replacementId: "p-free" });
		expect(res.body.code).toBe(CODES.REPLACEMENT_INVALID);
		expect(await dump()).toEqual(before);
	});

	test("từ chối bài thay thế đã nằm trong cùng bộ đề Other", async () => {
		await addOtherTest(NEW);
		const before = await dump();
		const res = await replace();
		expect(res.status).toBe(400);
		expect(res.body.code).toBe(CODES.REPLACEMENT_INVALID);
		expect(await dump()).toEqual(before);
	});

	test("bài thay thế vào cùng bộ đề Other ngay trước khi ghi thì không đổi nơi nào", async () => {
		await addOtherTest();
		await assign("ca-1");
		runBeforeBatch(() =>
			db.insert(schema.assignmentTestPart).values({
				id: "atp-late",
				testId: "test-other",
				promptId: NEW,
				part: "o2",
				position: 1,
			}),
		);
		const res = await replace();
		expect(res.body.code).toBe(CODES.REPLACEMENT_INVALID);
		expect(await promptIdOf("ca-1")).toBe(OLD);
	});

	test("chỉ dùng ở lớp học thì nhận bài khác part và đề kèm Writing", async () => {
		await assign("ca-1");
		await db.insert(schema.assignmentPrompt).values(
			promptRow({
				id: "p-other",
				part: "p2",
				writingPart: "task2",
				writingType: "discuss",
			}),
		);
		const res = await replace({ replacementId: "p-other" });
		expect(res.body).toMatchObject({ updated: 1, deleted: 1 });
	});

	test("từ chối đề matching thiếu ngân hàng lựa chọn", async () => {
		await assign("ca-1");
		await db.insert(schema.assignmentPrompt).values(
			promptRow({
				id: "p-headings",
				type: "headings",
				questions: JSON.stringify([
					{ stem: "Đoạn A", opts: null, answer: "ii", alts: "" },
				]),
			}),
		);
		const res = await replace({ replacementId: "p-headings" });
		expect(res.status).toBe(400);
		expect(res.body.code).toBe(
			CLASS_ASSIGNMENT_ERROR_CODES.PROMPT_OPTION_BANK_INVALID,
		);
	});

	test("bài mới đã có trong cùng ngày của Self Study Plan thì hoàn tác toàn bộ", async () => {
		await assign("ca-1");
		await attempt("qa-1", { assignmentId: "ca-1" }, { mediaKey: "media/x" });
		await addTest();
		await addPack();
		await db.insert(schema.studyPackItem).values({
			id: "item-dup",
			packId: "pack-1",
			dayIndex: 3,
			position: 1,
			sourceKind: "org_prompt",
			sourceId: NEW,
		});
		const before = await dump();
		const res = await replace({ confirmedInProgressCount: 1 });
		expect(res.status).toBe(409);
		expect(res.body.code).toBe(CODES.REPLACEMENT_CONFLICT);
		expect(await dump()).toEqual(before);
		expect(deletedMediaKeys).toEqual([]);
	});

	test("thay được trong bộ hệ thống và ẩn tên bộ của trung tâm khác", async () => {
		await addPack("pack-sys", null);
		await addPack("pack-other", "org-2");
		expect((await usage()).studyPacks.map((row) => row.title).sort()).toEqual([
			"Lộ trình 14 ngày",
			null,
		]);
		expect((await replace()).body).toMatchObject({ updated: 2, deleted: 1 });
	});

	test("giới hạn theo trạng thái, trung tâm và vai trò", async () => {
		await assign("ca-1");
		const usagePath = `/api/assignments/prompts/${OLD}/usage`;
		expect((await callAs(TA_1, usagePath)).status).toBe(403);
		expect((await callAs(TEACHER_2, usagePath)).status).toBe(404);
		expect((await replace({}, TA_1)).status).toBe(403);
		expect((await replace({}, TEACHER_2)).status).toBe(404);

		await db
			.update(schema.assignmentPrompt)
			.set({ status: "ready" })
			.where(eq(schema.assignmentPrompt.id, OLD));
		const res = await replace();
		expect(res.status).toBe(409);
		expect(res.body.code).toBe(CODES.DELETE_NOT_DRAFT);
		expect(await promptIdOf("ca-1")).toBe(OLD);
	});

	/** Chen một thao tác của học viên vào giữa lúc kiểm và lúc ghi. */
	function runBeforeBatch(action: () => Promise<unknown>) {
		const realBatch = db.batch.bind(db);
		let armed = true;
		db.batch = (async (statements: Parameters<Db["batch"]>[0]) => {
			if (armed) {
				armed = false;
				await action();
			}
			return realBatch(statements);
		}) as unknown as Db["batch"];
	}

	test("bộ đề đã có lượt làm giữ bài cũ, lượt giao còn mở vẫn được thay", async () => {
		await assign("ca-1");
		await addTest();
		await attempt("qa-practice", { testId: "test-1" });
		const res = await replace();
		expect(res.body).toMatchObject({ updated: 1, skipped: 1, deleted: 0 });
		const after = await dump();
		expect(after.parts[0]?.promptId).toBe(OLD);
		expect(after.attempts).toHaveLength(1);
		expect(await promptIdOf("ca-1")).toBe(NEW);
	});

	test("học viên bắt đầu làm ngay trước khi ghi thì không xóa bản chưa được cảnh báo", async () => {
		await assign("ca-1");
		await addTest();
		await addPack();
		let before: unknown;
		runBeforeBatch(async () => {
			await attempt("qa-late", { assignmentId: "ca-1" });
			before = await dump();
		});
		const res = await replace();
		expect(res.status).toBe(409);
		expect(res.body.code).toBe(CODES.REPLACEMENT_IN_PROGRESS);
		expect(await dump()).toEqual(before);
	});

	test("học viên nộp bài ngay trước khi ghi thì bài nộp và đề cũ được giữ", async () => {
		await assign("ca-1");
		await attempt("qa-1", { assignmentId: "ca-1" });
		let before: unknown;
		runBeforeBatch(async () => {
			await db.update(schema.quizAttempt).set({ status: "submitted" });
			before = await dump();
		});
		const res = await replace({ confirmedInProgressCount: 1 });
		expect(res.status).toBe(409);
		expect(res.body.code).toBe(CODES.REPLACEMENT_LOCKED);
		expect(await dump()).toEqual(before);
	});

	test("bài thay thế bị hạ về nháp ngay trước khi ghi thì không đổi nơi nào", async () => {
		await assign("ca-1");
		await addTest();
		await addPack();
		let before: unknown;
		runBeforeBatch(async () => {
			await db
				.update(schema.assignmentPrompt)
				.set({ status: "draft" })
				.where(eq(schema.assignmentPrompt.id, NEW));
			before = await dump();
		});
		const res = await replace();
		expect(res.status).toBe(400);
		expect(res.body.code).toBe(CODES.REPLACEMENT_INVALID);
		expect(await dump()).toEqual(before);
	});

	/** Đổi đề ngay trước câu INSERT đầu tiên để dựng lại race với học viên. */
	function swapBeforeInsert(swap: () => Promise<unknown>) {
		const realInsert = db.insert.bind(db);
		let armed = true;
		db.insert = ((table: Parameters<Db["insert"]>[0]) => {
			const builder = realInsert(table);
			if (!armed) return builder;
			armed = false;
			const realValues = builder.values.bind(builder) as (
				value: unknown,
			) => PromiseLike<unknown>;
			return {
				values: (value: unknown) => swap().then(() => realValues(value)),
			};
		}) as unknown as Db["insert"];
	}

	test("học viên bắt đầu làm bài đúng lúc đổi đề nhận 409, lần sau chụp đề mới", async () => {
		await assign("ca-1");
		const start = () =>
			callAs(
				STUDENT_1,
				"/api/student/assignments/ca-1/quiz/start",
				"POST",
				{},
				STUDENT_ORIGIN,
			);
		swapBeforeInsert(() =>
			db
				.update(schema.classAssignment)
				.set({ promptId: NEW })
				.where(eq(schema.classAssignment.id, "ca-1")),
		);
		expect((await start()).status).toBe(409);
		expect(await db.select().from(schema.quizAttempt)).toEqual([]);

		expect((await start()).status).toBe(201);
		const [row] = await db.select().from(schema.quizAttempt);
		expect(row?.questionsSnapshot).toContain(`Câu ${NEW}`);
	});

	test("tự luyện bắt đầu đúng lúc đổi part nhận 409, lần sau chụp đề mới", async () => {
		await addTest();
		const start = () =>
			callAs(
				STUDENT_1,
				"/api/student/practice/test-1/attempts",
				"POST",
				{},
				STUDENT_ORIGIN,
			);
		swapBeforeInsert(() =>
			db.update(schema.assignmentTestPart).set({ promptId: NEW }),
		);
		expect((await start()).status).toBe(409);
		expect(await db.select().from(schema.quizAttempt)).toEqual([]);

		expect((await start()).status).toBe(201);
		const [row] = await db.select().from(schema.quizAttempt);
		expect(row?.mode).toBe("practice");
		expect(row?.questionsSnapshot).toContain(`Câu ${NEW}`);
	});
});
