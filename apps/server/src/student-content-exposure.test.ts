import type { PracticeCatalogResponse } from "@teacher-os/api/contracts";
import * as schema from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
	type ScopeHarness,
	SESSION_DATE,
	STUDENT_ORIGIN,
	setupScopeHarness,
} from "./class-teacher-scope.test-support";
import { createFakeDictionaryUpstream } from "./lib/dictionary/upstream";

/**
 * Nội dung mà học viên của lớp A không được thấy: bộ đề, đề, tài liệu riêng của
 * giáo viên, và mọi thứ gắn với lớp B hoặc trung tâm khác.
 */
const HIDDEN =
	/-own-[abx]\b|tst-mixed|\b(?:cls|stu|enr|ses|les|syl|mod|sll|ca|cat|att|asg|rep|sug|deck|word|inv)-[bx]\b|-secret-b|Lớp [BX]\b|Học viên [BX]\b|ngựa vằn|Riêng tư/;

/** Giá trị của từng tham số path, luôn trỏ tới thứ học viên không được mở. */
const HIDDEN_IDS: Readonly<Record<string, string>> = {
	classId: "cls-b",
	date: SESSION_DATE,
	materialId: "mat-own-b",
	assignmentId: "ca-b",
	attemptId: "att-b",
	mediaId: "media-b",
	testId: "tst-own-a",
	wordId: "word-secret-b",
	deckId: "deck-b",
	courseId: "libcourse-khac",
	deliveryKey: "giao-lop-b",
	id: "inv-b",
};

/** Route danh sách cần tham số lọc mới trả dữ liệu. */
const LIST_QUERIES: Readonly<Record<string, readonly string[]>> = {
	"/api/student/practice": [
		"skill=writing&facets=1",
		"skill=reading&facets=1",
		"skill=listening&facets=1",
		"skill=speaking&facets=1",
	],
	"/api/student/dictionary": ["word=zebra", "word=apple"],
};

let h: ScopeHarness;

beforeEach(async () => {
	vi.spyOn(console, "error").mockImplementation(() => undefined);
	h = await setupScopeHarness({
		dictionaryUpstream: createFakeDictionaryUpstream({}),
	});
	const { db } = h;
	await h.addUser("hv", "student");
	await db
		.update(schema.student)
		.set({ email: "hv@test.local" })
		.where(eq(schema.student.id, "stu-a"));

	// Mọi bộ đề đều "ready": trạng thái không được quyết định ai nhìn thấy.
	await db.insert(schema.assignmentTest).values({
		id: "tst-mixed",
		orgId: "org-1",
		title: "Bộ chung có đề riêng",
		skill: "writing",
	});
	for (const [id, collection] of [
		["tst-a", "Kho chung"],
		["tst-own-a", "Riêng tư 1"],
		["tst-mixed", "Riêng tư 2"],
	] as const) {
		await db
			.update(schema.assignmentTest)
			.set({ status: "ready", collection })
			.where(eq(schema.assignmentTest.id, id));
	}
	await db.insert(schema.assignmentTestPart).values(
		[
			["tst-a", "prm-a"],
			["tst-own-a", "prm-library-a"],
			["tst-mixed", "prm-own-a"],
		].map(([testId = "", promptId = ""]) => ({
			id: `part-${testId}`,
			testId,
			promptId,
			part: "task2",
			position: 0,
		})),
	);
	await db
		.update(schema.assignmentPrompt)
		.set({ band: "Riêng tư 3", audioUrl: "https://example.com/a.mp3" })
		.where(eq(schema.assignmentPrompt.id, "prm-own-a"));
	await db
		.update(schema.assignmentPrompt)
		.set({ band: "Riêng tư 4", audioUrl: "https://example.com/b.mp3" })
		.where(eq(schema.assignmentPrompt.id, "prm-library-a"));
	await db
		.update(schema.classAssignment)
		.set({
			testDeliveryKey: "giao-lop-b",
			testTitle: "Riêng tư 5",
			testPosition: 0,
		})
		.where(eq(schema.classAssignment.id, "ca-b"));
	await db.insert(schema.vocabWord).values({
		id: "word-secret-b",
		deckId: "deck-b",
		word: "zebra",
		translation: "ngựa vằn",
		audioKey: "vocab/org-1/word-secret-b/a.mp3",
	});
});
afterEach(() => {
	vi.restoreAllMocks();
});

function asStudent(path: string, method = "GET") {
	return h.app.request(path, {
		method,
		headers: {
			"x-test-user": "hv",
			origin: STUDENT_ORIGIN,
			"content-type": "application/json",
		},
		...(method === "GET" ? {} : { body: "{}" }),
	});
}

const share = (kind: string, itemId: string) =>
	h.call("owner", "/api/content-bank/share", { body: { kind, itemId } });

const catalog = async () => {
	const res = await asStudent("/api/student/practice?skill=writing&facets=1");
	expect(res.status).toBe(200);
	return (await res.json()) as PracticeCatalogResponse;
};
const catalogIds = async () =>
	(await catalog()).items.map((item) => item.testId).sort();

describe("mọi route đọc của ứng dụng học viên", () => {
	test("không route nào trả nội dung riêng hay dữ liệu lớp khác", async () => {
		const paths = [
			...new Set(
				h.app.routes
					.filter(
						(route) =>
							route.method === "GET" && route.path.startsWith("/api/student/"),
					)
					.map((route) => route.path),
			),
		];
		expect(paths.length).toBeGreaterThan(30);

		const leaks: string[] = [];
		const opened: string[] = [];
		const unread: string[] = [];
		for (const path of paths) {
			const names = [...path.matchAll(/:(\w+)/g)].map(
				(match) => match[1] ?? "",
			);
			const unknown = names.filter((name) => !Object.hasOwn(HIDDEN_IDS, name));
			// Tham số mới phải có một id mẫu ở `HIDDEN_IDS`.
			expect(unknown, path).toEqual([]);
			const url = path.replaceAll(
				/:(\w+)/g,
				(_, name: string) => HIDDEN_IDS[name] ?? "",
			);
			const queries = LIST_QUERIES[path];
			for (const target of queries?.map((q) => `${url}?${q}`) ?? [url]) {
				const res = await asStudent(target);
				const text = await res.text();
				const leaked = HIDDEN.exec(text)?.[0];
				if (leaked) leaks.push(`${target}: ${leaked}`);
				if (names.length > 0 && res.status < 400) {
					opened.push(`${res.status} ${target}`);
				}
				if (names.length === 0 && !res.ok) {
					unread.push(`${res.status} ${target}`);
				}
			}
		}
		expect(leaks).toEqual([]);
		expect(opened).toEqual([]);
		expect(unread).toEqual([]);
	});
});

describe("tự luyện chỉ có nội dung của kho chung", () => {
	test("danh mục, bộ đếm và bộ lọc bỏ qua bộ đề riêng và bộ đề có đề riêng", async () => {
		const result = await catalog();
		expect(result.items.map((item) => item.testId)).toEqual(["tst-a"]);
		expect(result.total).toBe(1);
		expect(result.facets?.collections).toEqual(["Kho chung"]);
		expect(JSON.stringify(result.facets)).not.toContain("Riêng tư");
	});

	test.each(["tst-own-a", "tst-mixed"])(
		"không mở, nghe hay làm được %s",
		async (testId) => {
			const base = `/api/student/practice/${testId}`;
			expect((await asStudent(`${base}/quiz`)).status).toBe(404);
			expect((await asStudent(`${base}/audio`)).status).toBe(404);
			expect((await asStudent(`${base}/attempts`, "POST")).status).toBe(404);
			expect(
				await h.db
					.select()
					.from(schema.quizAttempt)
					.where(eq(schema.quizAttempt.testId, testId)),
			).toEqual([]);
		},
	);

	test("bộ đề kho chung vẫn làm được", async () => {
		const base = "/api/student/practice/tst-a";
		expect((await asStudent(`${base}/quiz`)).status).toBe(200);
		expect((await asStudent(`${base}/attempts`, "POST")).status).toBe(201);
	});

	test("chia sẻ vào kho chung thì xuất hiện; đề riêng trong bộ phải được chia sẻ nữa", async () => {
		expect((await share("test", "tst-own-a")).status).toBe(200);
		expect(await catalogIds()).toEqual(["tst-a", "tst-own-a"]);
		expect((await share("prompt", "prm-own-a")).status).toBe(200);
		expect(await catalogIds()).toEqual(["tst-a", "tst-mixed", "tst-own-a"]);
	});

	test("học viên làm nốt lượt đang dở và xem lại được, nhưng không mở lượt mới", async () => {
		const attempt = {
			orgId: "org-1",
			testId: "tst-own-a",
			studentId: "stu-a",
			mode: "practice",
			questionsSnapshot: "[]",
		};
		await h.db.insert(schema.quizAttempt).values([
			{
				...attempt,
				id: "att-cu",
				status: "submitted",
				submittedAt: new Date("2026-12-19T03:00:00Z"),
			},
			{ ...attempt, id: "att-dang-lam", status: "in_progress" },
		]);
		const base = "/api/student/practice/tst-own-a";
		const quiz = await asStudent(`${base}/quiz`);
		expect(quiz.status).toBe(200);
		expect(await quiz.json()).toMatchObject({
			attempt: { id: "att-dang-lam" },
		});
		const resumed = await asStudent(`${base}/attempts`, "POST");
		expect(resumed.status).toBe(200);
		expect(await resumed.json()).toEqual({ attemptId: "att-dang-lam" });

		await h.db
			.update(schema.quizAttempt)
			.set({ status: "submitted", submittedAt: new Date() })
			.where(eq(schema.quizAttempt.id, "att-dang-lam"));
		expect(await (await asStudent(`${base}/quiz`)).json()).toMatchObject({
			attempt: null,
		});
		expect((await asStudent("/api/student/attempts/att-cu")).status).toBe(200);
		expect((await asStudent(`${base}/attempts`, "POST")).status).toBe(404);
		expect(await catalogIds()).toEqual(["tst-a"]);
	});
});

describe("từ điển của học viên", () => {
	const lookUp = async (word: string) =>
		(await (
			await asStudent(`/api/student/dictionary?word=${word}`)
		).json()) as { found: boolean; translation: string | null };
	const AUDIO = "/api/student/dictionary/audio/word-secret-b";

	test("từ của lớp khác không tra được, từ kho chung thì tra được", async () => {
		expect(await lookUp("zebra")).toMatchObject({ found: false });
		expect((await asStudent(AUDIO)).status).toBe(404);
		expect(await lookUp("apple")).toMatchObject({
			found: true,
			translation: "táo",
		});
	});

	test("học viên của lớp tra được từ trong bộ của lớp mình", async () => {
		await h.db.insert(schema.enrollment).values({
			id: "enr-hv-b",
			orgId: "org-1",
			classId: "cls-b",
			studentId: "stu-a",
			status: "active",
		});
		expect(await lookUp("zebra")).toMatchObject({
			found: true,
			translation: "ngựa vằn",
		});
		// Kho file không cấu hình trong test: qua được bước kiểm quyền là 503.
		expect((await asStudent(AUDIO)).status).toBe(503);
	});
});
