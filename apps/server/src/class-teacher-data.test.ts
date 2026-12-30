import {
	type ContentBankShareResponse,
	type KernelSnapshot,
	type TeacherNotificationInboxResponse,
	type TeacherNotificationReadAllResponse,
	type VocabProgressOverviewResponse,
	type VocabStudentProgressResponse,
	zoomManualResetResponseSchema,
} from "@teacher-os/api/contracts";
import type { MaterialView } from "@teacher-os/api/material-contracts";
import * as schema from "@teacher-os/db/schema/index";
import type { PromptOwnerKind } from "@teacher-os/db/schema/prompt-owner";
import { and, eq, isNull, notInArray, type SQLWrapper } from "drizzle-orm";
import {
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
	vi,
} from "vitest";
import {
	buildRequest,
	openRoutes,
} from "./class-teacher-requests.test-support";
import {
	type ScopeHarness,
	SECRET_AMOUNTS,
	SESSION_DATE,
	STUDENT_ORIGIN,
	seedLeftClassContent,
	seedSharedStudent,
	setupScopeHarness,
} from "./class-teacher-scope.test-support";
import { createMcpToken } from "./lib/mcp/token-service";
import {
	buildAssignmentSubmissionNotification,
	buildPublicPlacementNotification,
	emitTeacherSubmissionNotification,
} from "./lib/notifications/teacher-submission-notify";
import { createFakeZoom } from "./lib/zoom/fake-zoom-client";

/** Quét gần trăm route, vài route cần dựng lại dữ liệu mẫu. */
const SWEEP_TIMEOUT_MS = 60_000;
const DENIED = { error: "forbidden", code: "CLASS_SCOPE_FORBIDDEN" };

function ids(rows: readonly { id: string }[] | undefined): string[] {
	return (rows ?? []).map((row) => row.id).sort();
}

beforeEach(() => {
	vi.spyOn(console, "warn").mockImplementation(() => undefined);
	vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
	vi.restoreAllMocks();
});

describe("snapshot của giáo viên đứng lớp", () => {
	let h: ScopeHarness;
	beforeAll(async () => {
		h = await setupScopeHarness();
	});

	test("chỉ có dữ liệu của lớp được phân công và kho chung", async () => {
		const snap = await h.getJson<KernelSnapshot>("ct", "/api/kernel");
		expect(ids(snap.classes)).toEqual(["cls-a"]);
		expect(ids(snap.students)).toEqual(["stu-a"]);
		expect(ids(snap.enrollments)).toEqual(["enr-a"]);
		expect(ids(snap.packages)).toEqual(["pkg-a"]);
		expect(ids(snap.lessons)).toEqual(["les-a"]);
		expect(ids(snap.syllabi)).toEqual(["syl-a", "tpl-a", "tpl-b", "tpl-own-a"]);
		expect(ids(snap.classAssignments)).toEqual(["ca-a"]);
		expect(ids(snap.assignments)).toEqual(["asg-a"]);
		expect(ids(snap.reports)).toEqual(["rep-a"]);
		expect(ids(snap.vocabSuggestions)).toEqual(["sug-a"]);
		expect(ids(snap.vocabDecks)).toEqual([
			"deck-a",
			"deck-org-a",
			"deck-org-b",
			"deck-own-a",
		]);
		expect(ids(snap.assignmentPrompts)).toEqual([
			"prm-a",
			"prm-b",
			"prm-library-a",
			"prm-library-b",
			"prm-own-a",
		]);
		expect(ids(snap.assignmentTests)).toEqual(["tst-a", "tst-b", "tst-own-a"]);
	});

	test("học viên học cả hai lớp không kéo theo dữ liệu của lớp kia", async () => {
		const own = await setupScopeHarness();
		await seedSharedStudent(own);
		const text = await (await own.call("ct", "/api/kernel")).text();
		expect(text).not.toContain("-shared-b");
		const snap = JSON.parse(text) as KernelSnapshot;
		expect(ids(snap.vocabSuggestions)).toEqual(["sug-a"]);
		// Vai trò `teacher` vẫn thấy cả hai gợi ý của học viên.
		const all = await own.getJson<KernelSnapshot>("teacher", "/api/kernel");
		expect(ids(all.vocabSuggestions)).toContain("sug-shared-b");
	});

	test("sự kiện của trung tâm còn tiêu đề, không kèm ghi chú", async () => {
		const events = async (key: string) =>
			(await h.getJson<KernelSnapshot>(key, "/api/kernel")).events;
		expect(await events("ct")).toMatchObject([
			{ id: "evt-1", title: "Họp giáo viên", note: "" },
		]);
		expect(await events("teacher")).toMatchObject([
			{ id: "evt-1", note: "Lương tháng này 3.456.789đ" },
		]);
	});

	test("không phân công lớp nào thì không thấy lớp hay học viên nào", async () => {
		const snap = await h.getJson<KernelSnapshot>("ct-none", "/api/kernel");
		for (const rows of [
			snap.classes,
			snap.students,
			snap.enrollments,
			snap.packages,
			snap.lessons,
			snap.classAssignments,
			snap.reports,
		]) {
			expect(rows).toEqual([]);
		}
	});

	test("không có số tiền; các vai trò cũ vẫn như trước", async () => {
		const snap = await h.getJson<KernelSnapshot>("ct", "/api/kernel");
		expect(snap.invoices).toEqual([]);
		expect(snap.notifs).toEqual([]);
		expect(snap.classes[0]?.tuitionFee).toBeNull();
		expect(snap.packages[0]?.price).toBe(0);

		const teacher = await h.getJson<KernelSnapshot>("teacher", "/api/kernel");
		expect(ids(teacher.classes)).toEqual(["cls-a", "cls-b"]);
		expect(ids(teacher.invoices)).toEqual(["inv-a", "inv-b"]);
		expect(teacher.classes[0]?.tuitionFee).toBe(SECRET_AMOUNTS.tuitionFee);
		expect(teacher.packages[0]?.price).toBe(SECRET_AMOUNTS.packagePrice);
		expect(teacher.enrollments[0]).not.toHaveProperty("paymentStatus");
	});

	test("nhãn học phí theo cặp học viên và lớp, đóng thiếu là chưa đóng", async () => {
		const labels = async () => {
			const snap = await h.getJson<KernelSnapshot>("ct", "/api/kernel");
			return snap.enrollments.map((row) => row.paymentStatus);
		};
		// Hóa đơn mẫu đã thu một phần.
		expect(await labels()).toEqual(["unpaid"]);

		await h.db
			.update(schema.invoice)
			.set({ status: "paid", paidAmount: SECRET_AMOUNTS.invoice })
			.where(eq(schema.invoice.id, "inv-a"));
		expect(await labels()).toEqual(["paid"]);

		await h.db.delete(schema.invoice).where(eq(schema.invoice.id, "inv-a"));
		const snap = await h.getJson<KernelSnapshot>("ct", "/api/kernel");
		expect(snap.enrollments[0]).not.toHaveProperty("paymentStatus");
	});

	test("đổi phân công có hiệu lực ở request kế tiếp", async () => {
		const path = "/api/classes/cls-a/materials";
		expect((await h.call("ct-a2", path)).status).toBe(200);
		await h.db
			.delete(schema.classTeacherAssignment)
			.where(eq(schema.classTeacherAssignment.id, "cta-a2"));
		expect((await h.call("ct-a2", path)).status).toBe(403);
	});
});

describe("các route danh sách khác", () => {
	let h: ScopeHarness;
	beforeAll(async () => {
		h = await setupScopeHarness();
	});

	const LISTS = [
		"/api/students",
		"/api/classes",
		"/api/assignments",
		"/api/reports",
		"/api/grading",
		"/api/teacher-notifications",
		`/api/attendance/daily?date=${SESSION_DATE}`,
	];

	test.each(LISTS)("%s: có dữ liệu lớp A, không có lớp B", async (path) => {
		const mine = await (await h.call("ct", path)).text();
		expect(mine).toMatch(/(cls|stu|asg|rep|att|ntf)-a\b/);
		expect(mine).not.toMatch(/(cls|stu|asg|rep|att|ntf)-b\b/);
		// Vai trò `teacher` vẫn thấy cả hai lớp.
		const all = await (await h.call("teacher", path)).text();
		expect(all).toMatch(/(cls|stu|asg|rep|att|ntf)-b\b/);
	});

	test("hàng chờ chấm bỏ bài tự luyện vì không thuộc lớp nào", async () => {
		const mine = await (await h.call("ct", "/api/grading")).text();
		expect(mine).toContain("att-a");
		expect(mine).not.toContain("att-practice");
	});

	test("học viên học cả hai lớp chỉ hiện phần của lớp được phân công", async () => {
		const own = await setupScopeHarness();
		await own.db.insert(schema.enrollment).values({
			id: "enr-a-in-b",
			orgId: "org-1",
			classId: "cls-b",
			studentId: "stu-a",
			status: "active",
		});
		const answered = {
			orgId: "org-1",
			studentId: "stu-a",
			status: "submitted",
			submittedAt: new Date("2026-12-20T05:00:00Z"),
			questionsSnapshot: JSON.stringify([
				{ stem: "Q", opts: null, answer: "TRUE", alts: "", type: "tfng" },
			]),
			answers: JSON.stringify({ "0": "FALSE" }),
		};
		await own.db
			.update(schema.assignmentPrompt)
			.set({ skill: "reading", part: "p1", type: "tfng" })
			.where(eq(schema.assignmentPrompt.orgId, "org-1"));
		await own.db
			.delete(schema.quizAttempt)
			.where(eq(schema.quizAttempt.id, "att-a"));
		await own.db.insert(schema.quizAttempt).values([
			{ ...answered, id: "stat-a", assignmentId: "ca-a", mode: "assignment" },
			{ ...answered, id: "stat-b", assignmentId: "ca-b", mode: "assignment" },
		]);
		const stats = async (key: string) =>
			JSON.stringify(
				await own.getJson<unknown>(key, "/api/analytics/question-types"),
			);
		const mine = await stats("ct");
		expect(mine).toContain("stat-a");
		expect(mine).not.toContain("stat-b");
		expect(mine).not.toContain("Lớp B");
		expect(await stats("teacher")).toContain("stat-b");

		const snap = await own.getJson<KernelSnapshot>("ct", "/api/kernel");
		expect(ids(snap.enrollments)).toEqual(["enr-a"]);
		expect(ids(snap.classAssignments)).toEqual(["ca-a"]);
	});

	test("gợi ý từ vựng lọc theo học viên", async () => {
		await h.db.insert(schema.vocabSuggestion).values({
			id: "sug-b-on-a",
			orgId: "org-1",
			teacherId: "u-teacher",
			studentId: "stu-b",
			deckId: "deck-org-a",
		});
		const path = "/api/kernel/vocab/decks/deck-org-a/suggestions";
		const mine = await h.getJson<{ suggestions: { id: string }[] }>("ct", path);
		expect(ids(mine.suggestions)).toEqual(["sug-a"]);
		const all = await h.getJson<{ suggestions: { id: string }[] }>(
			"teacher",
			path,
		);
		expect(ids(all.suggestions)).toEqual(["sug-a", "sug-b-on-a"]);
	});
});

describe("tiến độ từ vựng của học viên học hai lớp", () => {
	const DAY_MS = 86_400_000;
	let h: ScopeHarness;
	let latestInB: number;

	beforeAll(async () => {
		h = await setupScopeHarness();
		await seedSharedStudent(h);
		await h.db.insert(schema.vocabLibraryCourse).values({
			id: "libcourse-1",
			name: "Thư viện",
		});
		await h.db.insert(schema.vocabLibraryDeck).values({
			id: "libdeck-1",
			courseId: "libcourse-1",
			title: "Bộ thư viện",
		});
		// Mỗi ngày một lượt ở bộ lớp B; bộ lớp A và thư viện chỉ có lượt cũ hơn.
		const now = Date.now();
		latestInB = now;
		await h.db.insert(schema.vocabReviewLog).values(
			[
				...Array.from({ length: 40 }, (_, day) => ["deck-b", day] as const),
				["deck-a", 2] as const,
				["libdeck-1", 2] as const,
			].map(([deckId, daysAgo], index) => ({
				id: `log-${index}`,
				studentId: "stu-a",
				cardId: `card-${index}`,
				deckId,
				sessionKind: "review" as const,
				grade: "good" as const,
				durationMs: 1000,
				reviewedAt: new Date(now - daysAgo * DAY_MS),
				word: "apple",
			})),
		);
	});

	const total = (days: readonly { sessions: number }[]) =>
		days.reduce((sum, day) => sum + day.sessions, 0);

	test("GET /progress chỉ đếm lượt ôn của bộ từ đọc được", async () => {
		const progress = (key: string) =>
			h.getJson<VocabStudentProgressResponse>(
				key,
				"/api/kernel/vocab/progress?studentId=stu-a",
			);
		const mine = await progress("ct");
		expect(mine.decks.map((deck) => deck.deckId)).toEqual(["deck-a"]);
		expect(total(mine.activity7Days)).toBe(2);
		expect(total((await progress("teacher")).activity7Days)).toBe(9);
	});

	test("GET /progress/overview chỉ đếm lượt ôn của bộ từ đọc được", async () => {
		const overview = async (key: string) => {
			const { students } = await h.getJson<VocabProgressOverviewResponse>(
				key,
				"/api/kernel/vocab/progress/overview?studentId=stu-a",
			);
			const [row] = students;
			if (!row) throw new Error("thiếu học viên");
			return row;
		};
		const mine = await overview("ct");
		expect(mine.decks.map((deck) => deck.deckId)).toEqual(["deck-a"]);
		expect(total(mine.activity30Days)).toBe(2);
		expect(mine.streak).toBe(0);
		expect(Date.parse(mine.lastActivityAt ?? "")).toBe(latestInB - 2 * DAY_MS);

		const all = await overview("teacher");
		expect(total(all.activity30Days)).toBe(32);
		expect(all.streak).toBe(40);
		expect(Date.parse(all.lastActivityAt ?? "")).toBe(latestInB);
	});

	test("chuỗi ngày học kéo dài quá 30 ngày cũng chỉ tính bộ từ đọc được", async () => {
		// Bộ lớp A ôn đủ 30 ngày gần nhất; ngày thứ 31 trở đi chỉ có ở lớp B.
		const now = Date.now();
		await h.db.insert(schema.vocabReviewLog).values(
			Array.from({ length: 30 }, (_, day) => ({
				id: `log-a-${day}`,
				studentId: "stu-a",
				cardId: `card-a-${day}`,
				deckId: "deck-a",
				sessionKind: "review" as const,
				grade: "good" as const,
				durationMs: 1000,
				reviewedAt: new Date(now - day * DAY_MS),
				word: "apple",
			})),
		);
		const { students } = await h.getJson<VocabProgressOverviewResponse>(
			"ct",
			"/api/kernel/vocab/progress/overview?studentId=stu-a",
		);
		expect(students[0]?.streak).toBe(30);
	});
});

describe("không lộ số tiền hay dữ liệu lớp khác", () => {
	const MONEY_FIELD =
		/tuition|price|amount|invoice|wallet|discount|balance|credit|revenue|payment/i;
	/** Nhãn đã đóng hoặc chưa đóng, không kèm số tiền. */
	const PAYMENT_LABEL_FIELD = "paymentStatus";
	const MONEY_TEXT =
		/\d[\d.,\s]*(?:đ|₫|vnđ|vnd)(?!\p{L})|1[.,]?234[.,]?567|2[.,]?345[.,]?678|3[.,]?456[.,]?789|456[.,]?789/iu;
	const OTHER_CLASS =
		/\b(?:cls|stu|enr|pkg|inv|ses|les|syl|mod|sll|ca|cat|att|asg|rep|sug|ntf|rec|deck|word)-[bx]\b|\batt-practice|-own-[bx]\b|-shared-b\b|-x\b|Lớp [BX]\b|Học viên [BX]\b/;

	function isEmptyValue(value: unknown): boolean {
		return (
			value === null ||
			value === 0 ||
			value === "" ||
			value === false ||
			(Array.isArray(value) && value.length === 0)
		);
	}

	function findMoneyFields(value: unknown, path = ""): string[] {
		if (Array.isArray(value)) {
			return value.flatMap((item, i) => findMoneyFields(item, `${path}[${i}]`));
		}
		if (typeof value !== "object" || value === null) return [];
		return Object.entries(value).flatMap(([key, item]) => {
			const here = `${path}.${key}`;
			const leaked =
				MONEY_FIELD.test(key) &&
				key !== PAYMENT_LABEL_FIELD &&
				!isEmptyValue(item);
			return [...(leaked ? [here] : []), ...findMoneyFields(item, here)];
		});
	}

	/** Thao tác ghi với body hợp lệ, để phản hồi thành công cũng được quét. */
	const WRITES: readonly [method: string, path: string, body: unknown][] = [
		["POST", "/api/classes/cls-a/notes", { notes: "Ghi chú" }],
		[
			"POST",
			"/api/classes/cls-a/assignments",
			{ promptId: "prm-library-a", due: "2026-12-30", studentIds: ["stu-a"] },
		],
		[
			"POST",
			"/api/classes/cls-a/assignments/bulk",
			{ promptIds: ["prm-own-a"], due: "2026-12-30", studentIds: ["stu-a"] },
		],
		["PATCH", "/api/classes/cls-a/assignments/ca-a", { due: "2026-12-31" }],
		[
			"POST",
			"/api/classes/cls-a/materials/links",
			{ title: "Link", url: "https://example.com/a" },
		],
		[
			"POST",
			"/api/classes/cls-a/curriculum/modules/mod-a",
			{ title: "Học phần sửa" },
		],
		["POST", "/api/classes/cls-a/curriculum/modules", { title: "Học phần 2" }],
		[
			"POST",
			"/api/classes/cls-a/curriculum/modules/mod-a/lessons",
			{ title: "Bài 2" },
		],
		["PUT", "/api/lessons/les-a/attendance", { attendance: "present" }],
		[
			"PUT",
			`/api/classes/cls-a/sessions/${SESSION_DATE}/attendance`,
			{ entries: [{ lessonId: "les-a", attendance: "late" }] },
		],
		[
			"PUT",
			`/api/classes/cls-a/sessions/${SESSION_DATE}/recording`,
			{ recordingUrl: "https://example.com/rec" },
		],
		[
			"POST",
			"/api/grading/att-a/annotations",
			{ start: 0, end: 3, note: "Sửa" },
		],
		[
			"POST",
			"/api/reports",
			{
				studentId: "stu-a",
				period: "Tuần 2",
				content: "Tốt",
				channel: "Email",
				status: "draft",
			},
		],
		[
			"POST",
			"/api/assignments/tests",
			{ title: "Bộ mới", skill: "writing", timeLimitSeconds: null },
		],
		[
			"PUT",
			"/api/assignments/tests/tst-own-a/parts",
			[{ part: "task2", promptId: "prm-a" }],
		],
		["POST", "/api/kernel/vocab/decks", { title: "Bộ từ", classId: "cls-a" }],
		[
			"POST",
			"/api/kernel/vocab/words/upsert",
			{ deckId: "deck-a", word: "pear", translation: "lê" },
		],
	];

	/**
	 * Route đọc không có dữ liệu trong bộ mẫu: file trên R2, bài kiểm tra đầu vào,
	 * thư viện chung. Phản hồi của chúng không chứa số tiền theo thiết kế.
	 */
	const READS_WITHOUT_DATA =
		/\/(?:audio|media|file|image|video|feedback-audio)(?:\/|$)|placement-submission$|vocab-library|\/study-packs\/|\/submissions$/;

	/** Route chỉ nhận đúng một kiểu lọc, hoặc cần tham số không phải ID. */
	const QUERIES: Readonly<Record<string, string>> = {
		"GET /api/courses": "/api/courses?activeOnly=true",
		"GET /api/kernel/vocab/progress/overview":
			"/api/kernel/vocab/progress/overview?classId=cls-a",
	};

	function leaksIn(label: string, res: Response, text: string): string[] {
		const other = OTHER_CLASS.exec(text)?.[0];
		const money = MONEY_TEXT.exec(text)?.[0];
		const json =
			text !== "" && res.headers.get("content-type")?.includes("json")
				? findMoneyFields(JSON.parse(text))
				: [];
		return [other, money, ...json]
			.filter((found) => found !== undefined)
			.map((found) => `${label}: ${found}`);
	}

	test("thao tác ghi thành công trong lớp được phân công", async () => {
		const h = await setupScopeHarness();
		await seedSharedStudent(h);
		const failed: string[] = [];
		const leaks: string[] = [];
		for (const [method, path, body] of WRITES) {
			const res = await h.call("ct", path, { method, body });
			const text = await res.text();
			if (!res.ok) failed.push(`${res.status} ${method} ${path}: ${text}`);
			leaks.push(...leaksIn(`${method} ${path}`, res, text));
		}
		expect(failed).toEqual([]);
		expect(leaks).toEqual([]);
	});

	test("đồng bộ buổi học từ giáo trình của lớp", async () => {
		const h = await setupScopeHarness();
		// Bỏ buổi thêm tay, vì lớp có buổi thêm tay không đồng bộ được.
		await h.db
			.delete(schema.classSession)
			.where(eq(schema.classSession.id, "ses-a"));
		const path = "/api/classes/cls-a/curriculum/sync-sessions";
		const res = await h.call("ct", path, { body: { mode: "preview" } });
		const text = await res.text();
		expect(res.status, text).toBe(200);
		expect(leaksIn(path, res, text)).toEqual([]);
	});

	test(
		"mọi route mà giáo viên đứng lớp gọi được",
		async () => {
			const leaks: string[] = [];
			const denied: string[] = [];
			const unread: string[] = [];
			const fresh = async () => {
				const next = await setupScopeHarness();
				await seedSharedStudent(next);
				return next;
			};
			let h = await fresh();
			// Đọc trước; mỗi thao tác xóa dùng dữ liệu mới để ID vẫn còn.
			const isGet = (key: string) => key.startsWith("GET ");
			const destructive = (key: string) =>
				key.startsWith("DELETE ") || /\/(?:delete|remove)/.test(key);
			const ordered = [
				...openRoutes.filter(([key]) => isGet(key)),
				...openRoutes.filter(([key]) => !isGet(key) && !destructive(key)),
				...openRoutes.filter(([key]) => destructive(key)),
			];
			for (const [key, rule] of ordered) {
				if (destructive(key)) h = await fresh();
				const request = buildRequest(key, rule);
				const path = QUERIES[key] ?? request.path;
				const res = await h.call("ct", path, request);
				const text = await res.text();
				leaks.push(...leaksIn(key, res, text));
				if (res.status === 403 || res.status === 500) denied.push(key);
				if (isGet(key) && !res.ok && !READS_WITHOUT_DATA.test(key)) {
					unread.push(`${res.status} ${key}`);
				}
			}
			expect(leaks).toEqual([]);
			expect(denied).toEqual([]);
			expect(unread).toEqual([]);
		},
		SWEEP_TIMEOUT_MS,
	);

	test("bộ quét nhận ra số tiền và lớp khác ở vai trò không bị giới hạn", async () => {
		const h = await setupScopeHarness();
		const text = await (await h.call("teacher", "/api/kernel")).text();
		expect(MONEY_TEXT.test(text)).toBe(true);
		expect(OTHER_CLASS.test(text)).toBe(true);
		expect(findMoneyFields(JSON.parse(text)).join()).toContain("tuitionFee");
	});
});

describe("thông báo", () => {
	let h: ScopeHarness;
	beforeEach(async () => {
		h = await setupScopeHarness();
	});
	const inbox = (key: string) =>
		h.getJson<TeacherNotificationInboxResponse>(
			key,
			"/api/teacher-notifications",
		);
	const sharedReadAt = async (id: string) => {
		const [row] = await h.db
			.select({ readAt: schema.teacherNotification.readAt })
			.from(schema.teacherNotification)
			.where(eq(schema.teacherNotification.id, id));
		return row?.readAt ?? null;
	};

	test("mỗi giáo viên đứng lớp có trạng thái đã đọc riêng", async () => {
		expect(await inbox("ct")).toMatchObject({
			unread: 1,
			items: [{ id: "ntf-a", readAt: null }],
		});
		const read = await h.call("ct", "/api/teacher-notifications/ntf-a/read", {
			method: "POST",
		});
		expect(read.status).toBe(200);
		expect((await inbox("ct")).unread).toBe(0);
		expect((await inbox("ct")).items[0]?.readAt).not.toBeNull();

		expect((await inbox("ct-a2")).unread).toBe(1);
		expect((await inbox("teacher")).unread).toBe(2);
		expect(await sharedReadAt("ntf-a")).toBeNull();
	});

	test("đọc tất cả chỉ chạm thông báo của lớp được phân công", async () => {
		const readAll = async (key: string) => {
			const res = await h.call(key, "/api/teacher-notifications/read-all", {
				method: "POST",
			});
			expect(res.status).toBe(200);
			return ((await res.json()) as TeacherNotificationReadAllResponse).updated;
		};
		expect(await readAll("ct")).toBe(1);
		expect(await readAll("ct")).toBe(0);
		expect((await inbox("ct")).unread).toBe(0);
		expect((await inbox("ct-b")).unread).toBe(1);
		expect((await inbox("teacher")).unread).toBe(2);

		// Các vai trò cũ vẫn dùng chung một trạng thái đã đọc.
		expect(await readAll("teacher")).toBe(2);
		expect((await inbox("owner")).unread).toBe(0);
		expect((await inbox("ct-b")).unread).toBe(1);
	});

	test("không đọc được thông báo của lớp khác", async () => {
		const res = await h.call("ct", "/api/teacher-notifications/ntf-b/read", {
			method: "POST",
		});
		expect(res.status).toBe(404);
	});

	test("email chỉ tới giáo viên được phân công lớp có bài nộp", async () => {
		const deps = {
			getDb: () => h.db,
			mailer: {
				async send(input: (typeof h.sentEmails)[number]) {
					h.sentEmails.push(input);
				},
			},
		};
		await h.db
			.delete(schema.teacherNotification)
			.where(eq(schema.teacherNotification.id, "ntf-a"));
		await emitTeacherSubmissionNotification(
			deps,
			buildAssignmentSubmissionNotification({
				orgId: "org-1",
				attemptId: "att-a",
				studentId: "stu-a",
				studentName: "Học viên A",
				assignmentTitle: "Bài giao a",
				className: "Lớp A",
				isStudyPack: false,
				needsManualGrading: true,
				correctCount: 0,
				totalCount: 0,
			}),
		);
		const recipients = h.sentEmails.map((mail) => mail.to);
		for (const key of ["ct", "ct-a2", "teacher", "owner"]) {
			expect(recipients).toContain(`${key}@test.local`);
		}
		for (const key of ["ct-b", "ct-none", "teacher-x"]) {
			expect(recipients).not.toContain(`${key}@test.local`);
		}

		h.sentEmails.length = 0;
		await emitTeacherSubmissionNotification(
			deps,
			buildPublicPlacementNotification({
				orgId: "org-1",
				submissionId: "pub-1",
				leadId: "lead-1",
				leadName: "Khách",
				leadStatus: "new",
			}),
		);
		expect(
			h.sentEmails.filter((mail) => String(mail.to).startsWith("ct")),
		).toEqual([]);
	});
});

const PROMPT_BODY = {
	skill: "writing",
	part: "task2",
	type: "opinion",
	title: "Đề của lớp A",
	band: "6.5",
	source: "",
	prompt: "Discuss both views.",
	passage: "",
	intro: "",
	transcript: "",
	cueTopic: "",
	cuePoints: "",
	audioName: "",
	questions: [],
	optionBank: [],
	wordBank: [],
	note: "",
	status: "draft",
};

describe("nội dung riêng và kho chung", () => {
	let h: ScopeHarness;
	beforeEach(async () => {
		h = await setupScopeHarness();
	});
	const prompts = async (key: string) =>
		(await h.getJson<KernelSnapshot>(key, "/api/kernel")).assignmentPrompts;
	const promptIds = async (key: string) => ids(await prompts(key));

	test("đề soạn cho một lớp hiện với giáo viên cùng lớp, ẩn với lớp khác", async () => {
		const res = await h.call("ct", "/api/assignments/prompts", {
			body: {
				...PROMPT_BODY,
				classId: "cls-a",
			},
		});
		expect(res.status, await res.clone().text()).toBe(201);
		const [owner] = await h.db
			.select()
			.from(schema.promptOwner)
			.where(
				and(
					eq(schema.promptOwner.kind, "prompt"),
					eq(schema.promptOwner.classId, "cls-a"),
				),
			);
		expect(owner).toMatchObject({ ownerUserId: "u-ct", sharedAt: null });
		const id = owner?.itemId ?? "";

		for (const key of ["ct", "ct-a2", "teacher", "owner"]) {
			expect(await promptIds(key), key).toContain(id);
		}
		for (const key of ["ct-b", "ct-none"]) {
			expect(await promptIds(key), key).not.toContain(id);
			const edit = await h.call(key, `/api/assignments/prompts/${id}`, {
				method: "PATCH",
				body: { title: "Sửa lén" },
			});
			expect(edit.status, key).toBe(403);
		}
	});

	test("đề không gắn lớp chỉ người soạn và trung tâm thấy", async () => {
		expect(await promptIds("ct")).toContain("prm-own-a");
		expect(await promptIds("ct-a2")).not.toContain("prm-own-a");
		expect(await promptIds("teacher")).toContain("prm-own-a");
	});

	test("nội dung do các vai trò khác soạn vẫn vào thẳng kho chung", async () => {
		const before = await h.db.select().from(schema.promptOwner);
		const res = await h.call("teacher", "/api/assignments/tests", {
			body: {
				title: "Bộ của trung tâm",
				skill: "writing",
				timeLimitSeconds: null,
			},
		});
		expect(res.status, await res.clone().text()).toBe(201);
		expect(await h.db.select().from(schema.promptOwner)).toEqual(before);
	});

	test("quyền sửa trong snapshot theo người xem", async () => {
		const ownership = async (key: string) =>
			(await prompts(key)).find((row) => row.id === "prm-own-a")?.ownership;
		expect(await ownership("ct")).toEqual({
			ownerName: "Tên ct",
			isMine: true,
			classId: null,
			shared: false,
			canEdit: true,
		});
		expect(await ownership("teacher")).toMatchObject({
			isMine: false,
			canEdit: true,
		});
	});

	test("rời lớp thì vẫn xem bài mình soạn nhưng không sửa được", async () => {
		await seedLeftClassContent(h);
		const readable = async (key: string) => {
			const snap = await h.getJson<KernelSnapshot>(key, "/api/kernel");
			const { items } = await h.getJson<{ items: MaterialView[] }>(
				key,
				"/api/materials",
			);
			return [
				...snap.assignmentPrompts,
				...(snap.assignmentTests ?? []),
				...items,
			].filter((row) => row.id.includes("-left-"));
		};
		const flags = async (key: string) =>
			Object.fromEntries(
				(await readable(key)).map((row) => [row.id, row.ownership?.canEdit]),
			);
		const edit = (id: string, title: string) => {
			const base = {
				prm: "/api/assignments/prompts",
				tst: "/api/assignments/tests",
				mat: "/api/materials",
			}[id.slice(0, 3)];
			return h.call("ct", `${base}/${id}`, {
				method: "PATCH",
				body: { title },
			});
		};

		const away = await flags("ct");
		expect(Object.keys(away)).toHaveLength(9);
		expect(new Set(Object.values(away))).toEqual(new Set([false]));
		for (const id of Object.keys(away)) {
			expect((await edit(id, "Sửa sau khi rời lớp")).status, id).toBe(403);
		}
		expect(new Set(Object.values(await flags("teacher")))).toEqual(
			new Set([true]),
		);

		// Được phân công lại lớp B thì sửa được như trước.
		await h.db.insert(schema.classTeacherAssignment).values({
			id: "cta-back",
			orgId: "org-1",
			classId: "cls-b",
			userId: "u-ct",
		});
		const back = await flags("ct");
		expect(new Set(Object.values(back))).toEqual(new Set([true]));
		for (const id of Object.keys(back)) {
			const res = await edit(id, "Tên mới");
			expect(res.status, `${id} ${await res.clone().text()}`).toBe(200);
		}
	});

	test("người chưa có lớp vẫn sửa được nội dung riêng không gắn lớp nào", async () => {
		const orgId = "org-1";
		await h.db
			.update(schema.promptOwner)
			.set({ ownerUserId: "u-ct-none" })
			.where(eq(schema.promptOwner.ownerUserId, "u-ct"));
		await h.db.insert(schema.assignmentTestPart).values({
			id: "tsp-own-a",
			testId: "tst-own-a",
			promptId: "prm-own-a",
			part: "task2",
			position: 0,
		});
		// Giáo trình mẫu của trung tâm, không gắn lớp.
		await h.db
			.insert(schema.syllabus)
			.values({ id: "syl-org", orgId, name: "Giáo trình mẫu" });
		await h.db.insert(schema.syllabusModule).values({
			id: "mod-org",
			orgId,
			syllabusId: "syl-org",
			title: "Học phần 1",
			position: 0,
		});
		await h.db.insert(schema.syllabusLesson).values({
			id: "sll-org",
			orgId,
			moduleId: "mod-org",
			title: "Bài 1",
			position: 0,
		});
		await h.db.insert(schema.syllabusLessonMaterial).values({
			orgId,
			syllabusLessonId: "sll-org",
			materialId: "mat-own-a",
		});

		const snap = await h.getJson<KernelSnapshot>("ct-none", "/api/kernel");
		const { items } = await h.getJson<{ items: MaterialView[] }>(
			"ct-none",
			"/api/materials",
		);
		const own = [
			...snap.assignmentPrompts,
			...(snap.assignmentTests ?? []),
			...items,
		].filter((row) => row.id.endsWith("-own-a"));
		expect(own.map((row) => [row.id, row.ownership?.canEdit])).toEqual([
			["prm-own-a", true],
			["tst-own-a", true],
			["mat-own-a", true],
		]);
		for (const path of [
			"/api/assignments/prompts/prm-own-a",
			"/api/assignments/tests/tst-own-a",
			"/api/materials/mat-own-a",
		]) {
			const res = await h.call("ct-none", path, {
				method: "PATCH",
				body: { title: "Tên mới" },
			});
			expect(res.status, `${path} ${await res.clone().text()}`).toBe(200);
		}
	});

	test("đề kho chung được giao ở lớp khác không khóa bộ đề của mình", async () => {
		await h.db.insert(schema.assignmentTestPart).values({
			id: "tsp-own-a",
			testId: "tst-own-a",
			promptId: "prm-b",
			part: "task2",
			position: 0,
		});
		const res = await h.call("ct", "/api/assignments/tests/tst-own-a", {
			method: "PATCH",
			body: { title: "Tên mới" },
		});
		expect(res.status, await res.clone().text()).toBe(200);
	});

	test("tài liệu kèm người soạn mà không thêm lượt gọi DB", async () => {
		await h.db.insert(schema.classMaterial).values({
			orgId: "org-1",
			classId: "cls-a",
			materialId: "mat-own-a",
		});
		const now = Date.now();
		vi.spyOn(Date, "now").mockReturnValue(now);
		const select = vi.spyOn(h.db, "select");
		const list = await h.getJson<{ items: MaterialView[] }>(
			"teacher",
			"/api/materials",
		);
		// Tư cách thành viên, tài liệu và trạng thái bảo trì; lượt sau đã nhớ trạng thái.
		expect(select).toHaveBeenCalledTimes(3);
		select.mockClear();
		const detail = await h.getJson<{ material: MaterialView }>(
			"teacher",
			"/api/materials/mat-own-a",
		);
		expect(select).toHaveBeenCalledTimes(2);
		const inClass = await h.getJson<{ items: MaterialView[] }>(
			"ct",
			"/api/classes/cls-a/materials",
		);

		const owner = { ownerName: "Tên ct", classId: null, shared: false };
		const byId = new Map(list.items.map((row) => [row.id, row]));
		expect(byId.get("mat-own-a")?.ownership).toMatchObject(owner);
		expect(byId.get("mat-a")).not.toHaveProperty("ownership");
		expect(detail.material.ownership).toMatchObject(owner);
		expect(inClass.items[0]?.ownership).toMatchObject({
			...owner,
			isMine: true,
			canEdit: true,
		});
	});

	test("tài liệu riêng không lộ qua danh sách", async () => {
		const list = async (key: string) =>
			ids(
				(await h.getJson<{ items: MaterialView[] }>(key, "/api/materials"))
					.items,
			);
		expect(await list("ct")).toEqual(["mat-a", "mat-b", "mat-own-a"]);
		expect(await list("ct-b")).toEqual(["mat-a", "mat-b", "mat-own-b"]);
		expect(await list("teacher")).toEqual([
			"mat-a",
			"mat-b",
			"mat-own-a",
			"mat-own-b",
		]);
	});

	describe("xóa hẳn nội dung", () => {
		const ownerIds = async () =>
			(await h.db.select().from(schema.promptOwner)).map((row) => row.itemId);
		const makeDraft = (id: string) =>
			h.db
				.update(schema.assignmentPrompt)
				.set({ status: "draft" })
				.where(eq(schema.assignmentPrompt.id, id));
		const drop = (key: string, path: string) =>
			h.call(key, path, { method: "DELETE" });

		test("dòng sở hữu mất cùng đề, bộ đề và tài liệu", async () => {
			await h.db.insert(schema.assignmentPrompt).values({
				id: "prm-own-draft",
				orgId: "org-1",
				title: "Bản nháp",
				task: "task2",
				genre: "opinion",
				skill: "writing",
				part: "task2",
				type: "opinion",
				prompt: "Discuss.",
				status: "draft",
			});
			await h.db.insert(schema.promptOwner).values({
				kind: "prompt",
				itemId: "prm-own-draft",
				orgId: "org-1",
				ownerUserId: "u-ct",
			});
			for (const [path, id] of [
				["/api/assignments/prompts", "prm-own-draft"],
				["/api/assignments/tests", "tst-own-a"],
				["/api/materials", "mat-own-a"],
			]) {
				expect(await ownerIds(), id).toContain(id);
				const res = await drop("ct", `${path}/${id}`);
				expect(res.status, await res.clone().text()).toBe(200);
				expect(await ownerIds(), id).not.toContain(id);
			}
			expect(await ownerIds()).toEqual(
				expect.arrayContaining(["prm-own-b", "tst-own-b", "mat-own-b"]),
			);
		});

		test("đề còn đang dùng thì giữ cả đề lẫn dòng sở hữu", async () => {
			await seedLeftClassContent(h);
			await makeDraft("prm-left-used");
			const res = await drop("owner", "/api/assignments/prompts/prm-left-used");
			expect(res.status).toBe(409);
			expect(await ownerIds()).toContain("prm-left-used");
		});

		test("thay đề rồi xóa bản nháp cũng xóa dòng sở hữu", async () => {
			await seedLeftClassContent(h);
			await makeDraft("prm-left-used");
			const res = await h.call(
				"owner",
				"/api/assignments/prompts/prm-left-used/replace",
				{ body: { replacementId: "prm-a", confirmedInProgressCount: 0 } },
			);
			expect(res.status, await res.clone().text()).toBe(200);
			expect(await res.json()).toMatchObject({ deleted: 1 });
			expect(await ownerIds()).not.toContain("prm-left-used");
		});

		test("xóa nội dung kho chung không thêm lượt gọi DB", async () => {
			await seedLeftClassContent(h);
			await makeDraft("prm-left-class");
			await h.db.delete(schema.promptOwner);
			const batch = vi.spyOn(h.db, "batch");
			const select = vi.spyOn(h.db, "select");
			const remove = vi.spyOn(h.db, "delete");
			// Số lượt đọc là của trạng thái bảo trì, tư cách thành viên và các bước kiểm có sẵn.
			for (const [path, selects] of [
				["/api/assignments/prompts/prm-left-class", 2],
				["/api/assignments/tests/tst-left-class", 3],
				["/api/materials/mat-left-class", 6],
			] as const) {
				batch.mockClear();
				select.mockClear();
				remove.mockClear();
				const res = await drop("teacher", path);
				expect(res.status, await res.clone().text()).toBe(200);
				expect(batch, path).toHaveBeenCalledTimes(1);
				expect(remove, path).toHaveBeenCalledTimes(
					batch.mock.calls[0]?.[0].length ?? 0,
				);
				expect(select, path).toHaveBeenCalledTimes(selects);
			}
		});
	});

	describe("POST /api/content-bank/share", () => {
		const share = (key: string, kind: string, itemId: string) =>
			h.call(key, "/api/content-bank/share", { body: { kind, itemId } });

		test("chia sẻ xong thì cả trung tâm thấy, người soạn hết quyền sửa", async () => {
			const res = await share("owner", "prompt", "prm-own-a");
			expect(res.status).toBe(200);
			expect((await res.json()) as ContentBankShareResponse).toEqual({
				kind: "prompt",
				id: "prm-own-a",
				shared: true,
			});
			expect(await promptIds("ct-b")).toContain("prm-own-a");
			const edit = await h.call("ct", "/api/assignments/prompts/prm-own-a", {
				method: "PATCH",
				body: { title: "Sửa sau khi chia sẻ" },
			});
			expect(edit.status).toBe(403);
		});

		test("gọi lại không đổi người và lúc chia sẻ", async () => {
			const row = async () =>
				(
					await h.db
						.select()
						.from(schema.promptOwner)
						.where(eq(schema.promptOwner.itemId, "tst-own-a"))
				)[0];
			expect((await share("owner", "test", "tst-own-a")).status).toBe(200);
			const first = await row();
			expect(first).toMatchObject({ sharedBy: "u-owner" });
			expect((await share("teacher", "test", "tst-own-a")).status).toBe(200);
			expect(await row()).toEqual(first);
		});

		test("chặn vai trò không đủ quyền, mục của trung tâm khác và body sai", async () => {
			for (const key of ["ct", "ct-b", "ta"]) {
				expect((await share(key, "prompt", "prm-own-a")).status, key).toBe(403);
			}
			expect((await share("owner", "material", "mat-own-x")).status).toBe(404);
			expect((await share("owner", "deck", "deck-a")).status).toBe(400);
		});
	});
});

describe("nhóm từ vựng dùng chung của trung tâm", () => {
	let h: ScopeHarness;
	beforeEach(async () => {
		h = await setupScopeHarness();
		await h.db.insert(schema.vocabGroup).values({
			id: "grp-1",
			orgId: "org-1",
			name: "Giao tiếp",
			normalizedName: "giao tiếp",
		});
		await h.db.insert(schema.vocabLibraryCourse).values({
			id: "libcourse-1",
			name: "Khóa thư viện",
		});
		await h.db.insert(schema.vocabLibraryDeck).values({
			id: "libdeck-1",
			courseId: "libcourse-1",
			title: "Bài 1",
		});
	});
	const groups = () => h.db.select().from(schema.vocabGroup);
	const clone = (key: string, extra: Record<string, unknown>) =>
		h.call(key, "/api/kernel/vocab-library/clone", {
			body: { classId: "cls-a", deckIds: ["libdeck-1"], ...extra },
		});
	const clonedDecks = () =>
		h.db
			.select()
			.from(schema.vocabDeck)
			.where(eq(schema.vocabDeck.sourceLibraryDeckId, "libdeck-1"));

	test("giáo viên đứng lớp không tạo được nhóm khi lấy bộ từ thư viện", async () => {
		const before = await groups();
		const res = await clone("ct", { groupByCourse: true });
		expect(res.status).toBe(403);
		expect(await res.json()).toEqual(DENIED);
		expect(await clonedDecks()).toEqual([]);

		for (const extra of [{ groupByCourse: false }, {}]) {
			const ok = await clone("ct", extra);
			expect(ok.status, await ok.clone().text()).toBe(201);
		}
		const decks = await clonedDecks();
		expect(decks.map((deck) => [deck.classId, deck.groupId])).toEqual([
			["cls-a", null],
			["cls-a", null],
		]);
		expect(await groups()).toEqual(before);
	});

	test("vai trò khác vẫn gom được theo khóa", async () => {
		expect((await clone("teacher", { groupByCourse: true })).status).toBe(201);
		expect((await groups()).map((row) => row.name).sort()).toEqual([
			"Giao tiếp",
			"Khóa thư viện",
		]);
	});

	/** Giáo viên đứng lớp thêm và xóa được nội dung riêng, nên chỉ xét kho chung. */
	const inBank = (kind: PromptOwnerKind, id: SQLWrapper) =>
		notInArray(
			id,
			h.db
				.select({ id: schema.promptOwner.itemId })
				.from(schema.promptOwner)
				.where(eq(schema.promptOwner.kind, kind)),
		);

	test(
		"mọi route mở cho giáo viên đứng lớp không đổi danh mục chung",
		async () => {
			const catalog = () =>
				Promise.all([
					groups(),
					h.db.select().from(schema.course),
					h.db.select().from(schema.courseCategory),
					h.db.select().from(schema.materialFolder),
					h.db.select().from(schema.commentBank),
					h.db
						.select()
						.from(schema.studyPack)
						.where(inBank("study_pack", schema.studyPack.id)),
					h.db
						.select()
						.from(schema.syllabus)
						.where(
							and(
								isNull(schema.syllabus.classId),
								inBank("syllabus", schema.syllabus.id),
							),
						),
				]);
			// Lần đọc đầu tiên tạo danh mục khóa học mặc định, giống nhau với mọi vai trò.
			expect((await h.call("teacher", "/api/courses")).status).toBe(200);
			await h.db
				.insert(schema.materialFolder)
				.values({ id: "folder-1", orgId: "org-1", name: "Thư mục" });
			const before = await catalog();
			expect(before[1].length).toBeGreaterThan(0);
			for (const [key, rule] of openRoutes) {
				if (key.startsWith("GET ")) continue;
				const request = buildRequest(key, rule);
				await h.call("ct", request.path, request);
			}
			for (const [path, body] of [
				["/api/kernel/vocab/groups", { name: "Nhóm mới" }],
				["/api/kernel/vocab/groups/rename", { groupId: "grp-1", name: "Khác" }],
				["/api/kernel/vocab/groups/delete", { groupId: "grp-1" }],
				["/api/courses/categories", { name: "Nhóm khóa mới" }],
				["/api/materials/folders", { name: "Thư mục mới" }],
			] as const) {
				expect((await h.call("ct", path, { body })).status, path).toBe(403);
			}
			expect(await catalog()).toEqual(before);
		},
		SWEEP_TIMEOUT_MS,
	);
});

describe("tạo lại phòng Zoom", () => {
	const RESET = `/api/classes/cls-a/sessions/${SESSION_DATE}/zoom/reset`;
	const PINNED = { a: "8001", b: "8002", x: "8003" } as const;
	/** Phòng mở tay trên cùng tài khoản Zoom, không gắn buổi học nào. */
	const UNPINNED = "8009";

	async function resetAs(key: string) {
		const zoom = createFakeZoom();
		const h = await setupScopeHarness({ getZoomClient: () => zoom.client });
		await h.db.insert(schema.classSessionMeeting).values(
			(["a", "b", "x"] as const).map((side) => ({
				id: `meet-${side}`,
				orgId: side === "x" ? "org-2" : "org-1",
				classId: `cls-${side}`,
				date: SESSION_DATE,
				joinUrl: `https://zoom.us/j/${PINNED[side]}`,
				zoomMeetingId: PINNED[side],
			})),
		);
		zoom.setLiveMeetings(
			[...Object.values(PINNED), UNPINNED].map((meetingId) => ({ meetingId })),
		);
		const res = await h.call(key, RESET, { method: "POST" });
		expect(res.status, await res.clone().text()).toBe(200);
		const body = zoomManualResetResponseSchema.parse(await res.json());
		return {
			leftRunning: body.outOfScopeLiveCount,
			ended: zoom.calls
				.filter((call) => call.method === "end")
				.map((call) => call.meetingId)
				.sort(),
		};
	}

	test("giáo viên đứng lớp chỉ kết thúc phòng của đúng buổi đó", async () => {
		expect(await resetAs("ct")).toEqual({
			ended: [PINNED.a],
			leftRunning: undefined,
		});
	});

	test("chủ trung tâm chỉ kết thúc phòng của trung tâm mình", async () => {
		expect(await resetAs("owner")).toEqual({
			ended: [PINNED.a, PINNED.b],
			leftRunning: 2,
		});
	});

	test("vai trò teacher giữ nguyên hành vi trên toàn tài khoản Zoom", async () => {
		expect(await resetAs("teacher")).toEqual({
			ended: [...Object.values(PINNED), UNPINNED],
			leftRunning: undefined,
		});
	});

	test("giáo viên đứng lớp tạo lại phòng mà không liệt kê phòng đang chạy", async () => {
		const zoom = createFakeZoom();
		let listed = 0;
		const h = await setupScopeHarness({
			getZoomClient: () => ({
				...zoom.client,
				listLiveMeetings: () => {
					listed += 1;
					return Promise.resolve([]);
				},
			}),
		});
		const res = await h.call("ct", RESET, { method: "POST" });
		expect(res.status, await res.clone().text()).toBe(200);
		expect(listed).toBe(0);
	});

	test("chủ trung tâm tạo phòng nhanh cũng biết còn phòng ngoài trung tâm", async () => {
		const zoom = createFakeZoom();
		const h = await setupScopeHarness({ getZoomClient: () => zoom.client });
		zoom.setLiveMeetings([{ meetingId: UNPINNED }]);
		const res = await h.call("owner", "/api/zoom/manual-reset", { body: {} });
		expect(res.status, await res.clone().text()).toBe(200);
		expect(await res.json()).toMatchObject({
			endedMeetingsCount: 0,
			outOfScopeLiveCount: 1,
		});
	});
});

describe("MCP", () => {
	test("giáo viên đứng lớp không tạo được token, token có từ trước cũng bị từ chối", async () => {
		const h = await setupScopeHarness();
		const create = await h.call("ct", "/api/mcp-tokens", {
			body: { name: "Máy của tôi", expiresInDays: 30 },
		});
		expect(create.status).toBe(403);
		expect(await create.json()).toEqual(DENIED);

		// Token tạo khi còn là `teacher`, sau đó vai trò đổi.
		const created = await createMcpToken(
			h.db,
			{ orgId: "org-1", userId: "u-teacher" },
			{ name: "Token cũ", expiresInDays: 30 },
		);
		if (!created.ok) throw new Error(created.error);
		const callMcp = () =>
			h.app.request("/mcp", {
				method: "POST",
				headers: {
					authorization: `Bearer ${created.rawToken}`,
					"content-type": "application/json",
					accept: "application/json, text/event-stream",
				},
				body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
			});
		expect((await callMcp()).status).toBe(200);
		await h.db
			.update(schema.membership)
			.set({ role: "class_teacher" })
			.where(eq(schema.membership.id, "mem-teacher"));
		expect((await callMcp()).status).toBe(403);
	});
});

describe("giáo viên hiện ở ứng dụng học viên", () => {
	test("lớp có phân công hiện người được phân công, lớp khác giữ cách cũ", async () => {
		const h = await setupScopeHarness();
		await h.addUser("hv", "student");
		await h.db
			.update(schema.student)
			.set({ email: "hv@test.local" })
			.where(eq(schema.student.id, "stu-a"));
		await h.db.insert(schema.classTable).values({
			id: "cls-c",
			orgId: "org-1",
			name: "Lớp C",
			mode: "Online",
			startDate: "2026-12-01",
		});
		await h.db.insert(schema.enrollment).values(
			["cls-b", "cls-c"].map((classId) => ({
				id: `enr-a-${classId}`,
				orgId: "org-1",
				classId,
				studentId: "stu-a",
				status: "active",
			})),
		);
		const teacherNames = async () => {
			const res = await h.app.request("/api/student/overview", {
				headers: { "x-test-user": "hv", origin: STUDENT_ORIGIN },
			});
			expect(res.status).toBe(200);
			const text = await res.text();
			for (const key of ["ct", "ct-a2", "ct-b", "teacher"]) {
				expect(text).not.toContain(`${key}@test.local`);
			}
			const { classes } = JSON.parse(text) as {
				classes: { id: string; teacher: { name: string } | null }[];
			};
			return Object.fromEntries(
				classes.map((row) => [row.id, row.teacher?.name]),
			);
		};
		expect(await teacherNames()).toEqual({
			"cls-a": "Tên ct, Tên ct-a2",
			"cls-b": "Tên ct-b",
			"cls-c": "Tên teacher",
		});

		// Rời vai trò đứng lớp thì phân công cũ không còn hiện.
		await h.db
			.update(schema.membership)
			.set({ role: "ta" })
			.where(eq(schema.membership.id, "mem-ct-b"));
		expect(await teacherNames()).toMatchObject({ "cls-b": "Tên teacher" });
	});
});
