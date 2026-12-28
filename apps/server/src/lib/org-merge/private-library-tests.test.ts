import * as schema from "@teacher-os/db/schema/index";
import { and, eq, type SQL } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { syncLibraryTestsToOrg } from "../library-test-sync";
import { dryRunOrgMerge } from "./dry-run";
import { finishOrgMerge, SETTLE_MS } from "./merge-run";
import {
	asStudent,
	PENDING,
	SURVEYED,
	seedLiveClass,
} from "./merge-scenario-fixtures";
import {
	applyMerge,
	compare,
	createMergeHarness,
	daysAgo,
	environmentAt,
	type MergeHarness,
	makeOld,
	merge,
	openCenter,
	SOURCE,
	scopeOf,
	snapshot,
	succeeded,
	TARGET,
	TEACHER,
	undo,
} from "./merge-test-fixtures";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const COLLEAGUE = "colleague";
const LIBRARY = "library-reading";
const SECRET = "Đoạn văn của riêng giáo viên";

let h: MergeHarness;
/** Đề mà giáo viên viết để thay phần một của bản sao thư viện. */
let own: string;
let testId: string;

const copiesAt = (orgId: string) =>
	h.db
		.select()
		.from(schema.assignmentTest)
		.where(
			and(
				eq(schema.assignmentTest.orgId, orgId),
				eq(schema.assignmentTest.title, "Đề thư viện"),
			),
		);

async function call(
	who: string,
	path: string,
	init?: Parameters<MergeHarness["request"]>[2],
) {
	const res = await h.request(who, path, init);
	return { status: res.status, body: await res.text() };
}

const content = (title: string) => ({
	skill: "reading",
	part: "p1",
	type: "tfng",
	title,
	band: "6.5",
	source: "",
	prompt: "",
	passage: SECRET,
	intro: "",
	transcript: "",
	cueTopic: "",
	cuePoints: "",
	audioName: "",
	imageUrl: "",
	questions: [{ stem: "Đúng không?", opts: null, answer: "TRUE", alts: "" }],
	optionBank: [],
	note: "",
	status: "ready",
});

async function writePrompt(title: string): Promise<string> {
	const saved = await call(TEACHER, "/api/assignments/prompts", {
		body: content(title),
	});
	expect(saved.status, saved.body).toBe(201);
	return JSON.parse(saved.body).id;
}

const usePrompt = (promptId: string) =>
	call(TEACHER, `/api/assignments/tests/${testId}/parts`, {
		method: "PUT",
		body: [{ part: "p1", promptId }],
	});

beforeEach(async () => {
	h = await createMergeHarness();
	await openCenter(h);
	await seedLiveClass(h);
	await h.addUser(COLLEAGUE);
	await h.addMember(COLLEAGUE, TARGET, "class_teacher");
	await h.db
		.insert(schema.classTable)
		.values({ id: "colleague-class", orgId: TARGET, name: "Lớp khác" });
	await h.db.insert(schema.classTeacherAssignment).values({
		id: "colleague-assignment",
		orgId: TARGET,
		classId: "colleague-class",
		userId: COLLEAGUE,
	});
	await h.db.insert(schema.student).values({
		id: "colleague-student",
		orgId: TARGET,
		name: "Học viên lớp khác",
	});
	await h.db.insert(schema.enrollment).values({
		id: "colleague-enrollment",
		orgId: TARGET,
		classId: "colleague-class",
		studentId: "colleague-student",
	});
	await h.db.insert(schema.libraryTest).values({
		id: LIBRARY,
		title: "Đề thư viện",
		skill: "reading",
		status: "ready",
	});
	await h.db.insert(schema.libraryTestPart).values(
		["p1", "p2"].map((part) => ({
			id: `library-${part}`,
			testId: LIBRARY,
			part,
			title: `Thư viện ${part}`,
			passage: "Đoạn văn của thư viện",
			questions: JSON.stringify([{ stem: "Hỏi", answer: "TRUE" }]),
		})),
	);
	const opened = await asStudent(h, SURVEYED, "/practice?skill=reading");
	expect(opened.status).toBe(200);
	const [copy] = await copiesAt(SOURCE);
	if (!copy) throw new Error("the library test was not copied");
	testId = copy.id;
	own = await writePrompt("Đề của tôi");
	const replaced = await usePrompt(own);
	expect(replaced.status, replaced.body).toBe(200);
});
afterEach(() => h.close());

const assign = (who: string, classId: string) =>
	call(who, `/api/classes/${classId}/assignments`, {
		body: {
			promptId: own,
			studentIds: ["colleague-student"],
			due: "2026-07-01",
		},
	});

describe("a library test in which the teacher replaced a part", () => {
	test("stays private at the center, and comes back unchanged", async () => {
		await makeOld(h);
		const before = await snapshot(h);
		const batchId = await merge(h);

		const seen = await call(COLLEAGUE, "/api/kernel");
		expect(seen.status).toBe(200);
		for (const text of [SECRET, own, testId]) {
			expect(seen.body).not.toContain(text);
		}
		expect((await assign(COLLEAGUE, "colleague-class")).status).toBe(403);
		const [mine] = await copiesAt(TARGET);
		expect(mine).toMatchObject({
			id: testId,
			status: "ready",
			libraryRef: `${LIBRARY}@superseded:${testId}`,
		});
		const kernel = await call(TEACHER, "/api/kernel");
		expect(kernel.body).toContain(own);

		await undo(h, batchId);
		expect(compare(before, await snapshot(h))).toEqual({
			changed: [],
			added: {},
			removed: {},
		});
	});

	test("leaves room for a clean copy, and its author may still edit the part", async () => {
		await merge(h);
		await syncLibraryTestsToOrg(h.db, TARGET, "reading");
		const copies = await copiesAt(TARGET);
		expect(
			copies.map(({ id, status, libraryRef }) => [
				id === testId ? "own" : "clean",
				status,
				libraryRef,
			]),
		).toEqual(
			expect.arrayContaining([
				["own", "ready", `${LIBRARY}@superseded:${testId}`],
				["clean", "ready", LIBRARY],
			]),
		);
		const listed = await asStudent(h, SURVEYED, "/practice?skill=reading", {
			orgId: TARGET,
		});
		const page = await listed.text();
		expect(page).toContain(copies.find(({ id }) => id !== testId)?.id);
		expect(page).not.toContain(testId);

		const saved = await call(TEACHER, `/api/assignments/prompts/${own}`, {
			method: "PATCH",
			body: { title: "Tên mới" },
		});
		expect(saved.status, saved.body).toBe(200);
	});

	test("lets a student finish the attempt that was open, and start no other", async () => {
		const path = `/practice/${testId}`;
		const practise = async (
			studentId: string,
			orgId: string,
			action: string,
			options: { method?: string; body?: unknown } = {},
		) => {
			const res = await asStudent(h, studentId, `${path}/${action}`, {
				orgId,
				...options,
			});
			return { status: res.status, body: await res.json() };
		};
		const start = (studentId: string, orgId: string) =>
			practise(studentId, orgId, "attempts", { body: {} });

		const attemptsBefore = (await h.db.select().from(schema.quizAttempt))
			.length;
		const started = await start(SURVEYED, SOURCE);
		expect(started.status).toBe(201);
		const { attemptId } = started.body as { attemptId: string };
		// Lượt làm phải nghỉ đủ lâu thì mới gộp được.
		await h.db
			.update(schema.quizAttempt)
			.set({ startedAt: daysAgo(3) })
			.where(eq(schema.quizAttempt.id, attemptId));
		await merge(h);

		const resumed = await practise(SURVEYED, TARGET, "quiz");
		expect(resumed.status).toBe(200);
		expect(resumed.body).toMatchObject({
			attempt: { id: attemptId, status: "in_progress" },
		});
		expect(await start(SURVEYED, TARGET)).toEqual({
			status: 200,
			body: { attemptId },
		});
		// Bạn cùng lớp chưa làm bài này thì không mở được.
		for (const action of ["quiz", "audio"]) {
			expect((await practise(PENDING, TARGET, action)).status).toBe(404);
		}
		expect((await start(PENDING, TARGET)).status).toBe(404);

		// Lượt làm được nộp ở nơi khác đúng lúc đang mở lại thì không sinh lượt mới.
		const setStatus = (status: "in_progress" | "submitted") =>
			h.db
				.update(schema.quizAttempt)
				.set({ status })
				.where(eq(schema.quizAttempt.id, attemptId));
		const selectDistinct = h.db.selectDistinct.bind(h.db);
		const raced = vi
			.spyOn(h.db, "selectDistinct")
			.mockImplementation(((fields: { status: never }) => ({
				from: (table: typeof schema.quizAttempt) => ({
					where: async (condition: SQL) => {
						const rows = await selectDistinct(fields)
							.from(table)
							.where(condition);
						await setStatus("submitted");
						return rows;
					},
				}),
			})) as never);
		expect((await start(SURVEYED, TARGET)).status).toBe(404);
		expect(raced).toHaveBeenCalledOnce();
		raced.mockRestore();
		await setStatus("in_progress");

		const submitted = await asStudent(
			h,
			SURVEYED,
			`/attempts/${attemptId}/submit`,
			{ orgId: TARGET, body: {} },
		);
		expect(submitted.status, await submitted.clone().text()).toBe(200);
		expect((await start(SURVEYED, TARGET)).status).toBe(404);
		expect((await practise(SURVEYED, TARGET, "quiz")).body).toMatchObject({
			attempt: null,
		});
		expect(await h.db.select().from(schema.quizAttempt)).toHaveLength(
			attemptsBefore + 1,
		);
	});

	test("is counted before the merge", async () => {
		const report = await dryRunOrgMerge(h.db, scopeOf(), environmentAt(h));
		expect(report).toMatchObject({
			notices: { libraryTestsWithOwnPrompts: 1 },
		});
	});

	test("is also private when the part arrives while the merge waits", async () => {
		// Trả lại phần của thư viện, để lúc gộp bộ đề còn là bản sạch.
		const [clean] = await h.db
			.select({ id: schema.assignmentPrompt.id })
			.from(schema.assignmentPrompt)
			.where(eq(schema.assignmentPrompt.title, "Thư viện p1"));
		if (!clean) throw new Error("no library prompt");
		expect((await usePrompt(clean.id)).status).toBe(200);

		const batchId = await applyMerge(h);
		expect((await copiesAt(TARGET))[0]?.libraryRef).toBe(LIBRARY);
		// Lệnh ghép đề bắt đầu trước lúc gộp nên không bị chặn.
		await h.db
			.update(schema.assignmentTestPart)
			.set({ promptId: own })
			.where(eq(schema.assignmentTestPart.promptId, clean.id));
		h.clock.now += SETTLE_MS;
		succeeded(await finishOrgMerge(h.db, batchId, new Date(h.clock.now)));

		expect((await copiesAt(TARGET))[0]?.libraryRef).toBe(
			`${LIBRARY}@superseded:${testId}`,
		);
		expect((await call(COLLEAGUE, "/api/kernel")).body).not.toContain(SECRET);
		expect((await assign(COLLEAGUE, "colleague-class")).status).toBe(403);
		await undo(h, batchId);
		expect((await copiesAt(SOURCE))[0]?.libraryRef).toBe(LIBRARY);
	});

	test("verification refuses a shared test with a private part", async () => {
		const batchId = await applyMerge(h);
		await h.db.insert(schema.assignmentTest).values({
			id: "shared-test",
			orgId: TARGET,
			title: "Bộ đề chung",
			skill: "reading",
		});
		await h.db.insert(schema.assignmentTestPart).values({
			id: "shared-part",
			testId: "shared-test",
			promptId: own,
			part: "p1",
			position: 0,
		});
		h.clock.now += SETTLE_MS;
		expect(
			await finishOrgMerge(h.db, batchId, new Date(h.clock.now)),
		).toMatchObject({
			ok: false,
			verification: {
				differences: [{ check: "exposed:test", rows: 1, direction: "changed" }],
			},
		});
	});
});
