import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import type {
	QuizAttemptDetail,
	TeacherAutoSubmission,
} from "@teacher-os/api/contracts";
import {
	quizAttemptDetailSchema,
	teacherAutoSubmissionSchema,
} from "@teacher-os/api/contracts";
import * as schema from "@teacher-os/db/schema/index";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { beforeAll, beforeEach, describe, expect, test } from "vitest";
import { buildApp, type Db, type ServerApp } from "../app";
import { createFakeQuizExplanationGenerator } from "../lib/quiz-explanation/fake-generator";
import type {
	QuizExplanationGenerator,
	QuizExplanationPartInput,
} from "../lib/quiz-explanation/generator";
import type { SessionUser } from "../session";

const CORS_ORIGINS = ["http://localhost:8001", "http://localhost:8003"];
const STUDENT_ORIGIN = "http://localhost:8003";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

const USERS: Record<string, SessionUser> = {
	teacher: {
		userId: "u-teacher",
		userName: "Cô Mỹ",
		email: "teacher@test.local",
		emailVerified: true,
		role: "teacher",
	},
	s1: {
		userId: "u-s1",
		userName: "Học viên 1",
		email: "s1@test.local",
		emailVerified: true,
		role: "student",
	},
	s2: {
		userId: "u-s2",
		userName: "Học viên 2",
		email: "s2@test.local",
		emailVerified: true,
		role: "student",
	},
	s3: {
		userId: "u-s3",
		userName: "Học viên Org 2",
		email: "s3@test.local",
		emailVerified: true,
		role: "student",
	},
};

function headersFor(
	userKey: keyof typeof USERS,
	orgId?: string,
): Record<string, string> {
	return {
		"x-test-user": userKey,
		Origin: STUDENT_ORIGIN,
		"Content-Type": "application/json",
		...(orgId ? { "x-student-org-id": orgId } : {}),
	};
}

const QUESTIONS_SHARED = [
	{
		stem: "What does the writer suggest about Bringing Up Baby?",
		opts: ["Option A", "Option B", "Option C", "Option D"],
		answer: "D",
		alts: "",
		pin: null,
	},
	{
		stem: "The writer refers to the click of a door to show that sounds",
		opts: ["Option A", "Option B", "Option C", "Option D"],
		answer: "C",
		alts: "",
		pin: null,
	},
];

describe("student & grading AI quiz explanations (shared cache)", () => {
	let libsql: ReturnType<typeof drizzle<typeof schema>>;
	let app: ServerApp;
	let pendingTasks: Promise<unknown>[];
	let calls: {
		start: number;
		poll: number;
		inputs: QuizExplanationPartInput[];
	};

	beforeAll(async () => {
		const client = createClient({ url: ":memory:" });
		libsql = drizzle(client, { schema });
		await migrate(libsql, { migrationsFolder: MIGRATIONS_DIR });

		await libsql.insert(schema.organization).values([
			{ id: "org-1", name: "Org 1" },
			{ id: "org-2", name: "Org 2" },
		]);
		await libsql.insert(schema.user).values([
			{
				id: "u-teacher",
				name: "Cô Mỹ",
				email: "teacher@test.local",
				emailVerified: true,
			},
			{
				id: "u-s1",
				name: "Học viên 1",
				email: "s1@test.local",
				emailVerified: true,
			},
			{
				id: "u-s2",
				name: "Học viên 2",
				email: "s2@test.local",
				emailVerified: true,
			},
			{
				id: "u-s3",
				name: "Học viên Org 2",
				email: "s3@test.local",
				emailVerified: true,
			},
		]);
		await libsql.insert(schema.membership).values({
			id: "m-teacher-1",
			orgId: "org-1",
			userId: "u-teacher",
			role: "owner",
		});

		await libsql.insert(schema.student).values([
			{
				id: "st-1",
				orgId: "org-1",
				name: "Học viên 1",
				email: "s1@test.local",
			},
			{
				id: "st-2",
				orgId: "org-1",
				name: "Học viên 2",
				email: "s2@test.local",
			},
			{
				id: "st-3",
				orgId: "org-2",
				name: "Học viên Org 2",
				email: "s3@test.local",
			},
		]);
		await libsql.insert(schema.classTable).values([
			{
				id: "class-1",
				orgId: "org-1",
				name: "IELTS 1",
				schedule: "T2",
				startDate: "2026-01-01",
			},
			{
				id: "class-2",
				orgId: "org-2",
				name: "IELTS 2",
				schedule: "T3",
				startDate: "2026-01-01",
			},
		]);
		await libsql.insert(schema.enrollment).values([
			{
				id: "en-1",
				orgId: "org-1",
				classId: "class-1",
				studentId: "st-1",
				status: "active",
			},
			{
				id: "en-2",
				orgId: "org-1",
				classId: "class-1",
				studentId: "st-2",
				status: "active",
			},
			{
				id: "en-3",
				orgId: "org-2",
				classId: "class-2",
				studentId: "st-3",
				status: "active",
			},
		]);

		const promptBase = {
			task: "task1",
			genre: "",
			part: "p1",
			type: "mcq",
			prompt: "Read the passage.",
			passage:
				"<p>In Bringing Up Baby, the dialogue underscores key elements.</p>",
			optionBank: "[]",
			status: "ready",
		} as const;

		await libsql.insert(schema.assignmentPrompt).values([
			{
				...promptBase,
				id: "p-lib-org1",
				orgId: "org-1",
				skill: "reading",
				title: "Film Sound Org 1",
				note: "Nguồn: https://mini-ielts.com/408/reading/an-introduction-to-film-sound",
				libraryRef: "library_test_part:ltp-film-408",
				questions: JSON.stringify(QUESTIONS_SHARED),
			},
			{
				...promptBase,
				id: "p-lib-org2",
				orgId: "org-2",
				skill: "reading",
				title: "Film Sound Org 2",
				note: "Nguồn: https://mini-ielts.com/408/reading/an-introduction-to-film-sound",
				libraryRef: "library_test_part:ltp-film-408",
				questions: JSON.stringify(QUESTIONS_SHARED),
			},
			{
				...promptBase,
				id: "p-teacher-custom",
				orgId: "org-1",
				skill: "reading",
				title: "Custom Prompt",
				note: "Nguồn: https://mini-ielts.com/custom-external",
				libraryRef: null,
				questions: JSON.stringify([
					{
						...QUESTIONS_SHARED[0],
						explanation: "<p>Giải thích thủ công từ giáo viên.</p>",
					},
					QUESTIONS_SHARED[1],
				]),
			},
			{
				...promptBase,
				id: "p-listen-no-transcript",
				orgId: "org-1",
				skill: "listening",
				part: "s1",
				title: "Listening No Transcript",
				passage: "",
				transcript: "",
				note: "Nguồn: https://mini-ielts.com/audio-only",
				libraryRef: "library_test_part:ltp-listen-empty",
				questions: JSON.stringify(QUESTIONS_SHARED),
			},
			{
				...promptBase,
				id: "p-listen-with-transcript",
				orgId: "org-1",
				skill: "listening",
				part: "s2",
				title: "Listening With Transcript",
				passage: "",
				transcript: "<p>Speaker: Realistic sounds can be modified in film.</p>",
				note: "",
				libraryRef: "library_test_part:ltp-listen-ok",
				questions: JSON.stringify(QUESTIONS_SHARED),
			},
			{
				...promptBase,
				id: "p-race",
				orgId: "org-1",
				skill: "reading",
				title: "Concurrent Quiz",
				note: "",
				libraryRef: null,
				questions: JSON.stringify(QUESTIONS_SHARED),
			},
			{
				...promptBase,
				id: "p-prac-p2",
				orgId: "org-1",
				skill: "reading",
				part: "p2",
				title: "Practice Part 2",
				note: "",
				libraryRef: "library_test_part:ltp-prac-p2",
				questions: JSON.stringify([QUESTIONS_SHARED[1]]),
			},
		]);

		await libsql.insert(schema.assignmentTest).values({
			id: "test-2parts",
			orgId: "org-1",
			title: "Full Reading Practice",
			skill: "reading",
			status: "ready",
		});
		await libsql.insert(schema.assignmentTestPart).values([
			{
				id: "atp-1",
				testId: "test-2parts",
				promptId: "p-lib-org1",
				part: "p1",
				position: 1,
			},
			{
				id: "atp-2",
				testId: "test-2parts",
				promptId: "p-prac-p2",
				part: "p2",
				position: 2,
			},
		]);

		const assignments = [
			{
				id: "ca-lib-org1",
				orgId: "org-1",
				classId: "class-1",
				promptId: "p-lib-org1",
				studentIds: ["st-1", "st-2"],
			},
			{
				id: "ca-lib-org2",
				orgId: "org-2",
				classId: "class-2",
				promptId: "p-lib-org2",
				studentIds: ["st-3"],
			},
			{
				id: "ca-custom",
				orgId: "org-1",
				classId: "class-1",
				promptId: "p-teacher-custom",
				studentIds: ["st-1", "st-2"],
			},
			{
				id: "ca-listen-empty",
				orgId: "org-1",
				classId: "class-1",
				promptId: "p-listen-no-transcript",
				studentIds: ["st-1"],
			},
			{
				id: "ca-listen-ok",
				orgId: "org-1",
				classId: "class-1",
				promptId: "p-listen-with-transcript",
				studentIds: ["st-1"],
			},
			{
				id: "ca-race",
				orgId: "org-1",
				classId: "class-1",
				promptId: "p-race",
				studentIds: ["st-1", "st-2"],
			},
		];
		for (const item of assignments) {
			await libsql.insert(schema.classAssignment).values({
				id: item.id,
				orgId: item.orgId,
				classId: item.classId,
				promptId: item.promptId,
				title: `Assign ${item.id}`,
				due: "2099-01-10",
			});
			for (const sid of item.studentIds) {
				await libsql.insert(schema.classAssignmentTarget).values({
					id: `cat-${item.id}-${sid}`,
					orgId: item.orgId,
					assignmentId: item.id,
					studentId: sid,
					submittedAt: null,
				});
			}
		}

		pendingTasks = [];
		calls = { start: 0, poll: 0, inputs: [] };
		const generator = createFakeQuizExplanationGenerator({ calls });

		app = buildApp({
			getDb: () => libsql as unknown as Db,
			corsOrigin: CORS_ORIGINS,
			getSessionUser: async (headers) => {
				const key = headers.get("x-test-user");
				return key ? (USERS[key] ?? null) : null;
			},
			authHandler: () => new Response("auth OK"),
			getQuizExplanationGenerator: () => generator,
			runInBackground: (promise) => {
				pendingTasks.push(promise);
			},
		});
	});

	beforeEach(async () => {
		await libsql.delete(schema.quizExplanationCache);
		await libsql.delete(schema.quizAttempt);
		pendingTasks.length = 0;
		calls.start = 0;
		calls.poll = 0;
		calls.inputs.length = 0;
	});

	async function startAndSubmit(
		userKey: keyof typeof USERS,
		orgId: string,
		assignmentId: string,
	): Promise<string> {
		const startRes = await app.request(
			`/api/student/assignments/${assignmentId}/quiz/start`,
			{ method: "POST", headers: headersFor(userKey, orgId), body: "{}" },
		);
		expect(startRes.status).toBe(201);
		const { attemptId } = (await startRes.json()) as { attemptId: string };

		// Lúc đang làm bài: GET /quiz tuyệt đối không lộ giải thích, /detail trả 409
		const takeRes = await app.request(
			`/api/student/assignments/${assignmentId}/quiz`,
			{ headers: headersFor(userKey, orgId) },
		);
		expect(takeRes.status).toBe(200);
		const takeBody = await takeRes.text();
		expect(takeBody).not.toContain('"explanation"');
		expect(takeBody).not.toContain("explanationStatus");

		const earlyDetail = await app.request(
			`/api/student/attempts/${attemptId}/detail`,
			{ headers: headersFor(userKey, orgId) },
		);
		expect(earlyDetail.status).toBe(409);

		const submitRes = await app.request(
			`/api/student/attempts/${attemptId}/submit`,
			{ method: "POST", headers: headersFor(userKey, orgId), body: "{}" },
		);
		expect(submitRes.status).toBe(200);
		return attemptId;
	}

	async function drainBackground() {
		while (pendingTasks.length > 0) {
			const batch = pendingTasks.splice(0, pendingTasks.length);
			await Promise.all(batch);
		}
	}

	test("đề thư viện được nhiều học viên ở nhiều org khác nhau làm chỉ gọi gpt-6-luna đúng 1 lần và hiển thị cho cả giáo viên", async () => {
		const att1 = await startAndSubmit("s1", "org-1", "ca-lib-org1");
		await drainBackground();
		expect(calls.start).toBe(1);

		// Lần GET đầu tiên sau khi start xong: poll và lưu cache ready
		const detail1Res = await app.request(
			`/api/student/attempts/${att1}/detail`,
			{ headers: headersFor("s1", "org-1") },
		);
		expect(detail1Res.status).toBe(200);
		const detail1 = quizAttemptDetailSchema.parse(await detail1Res.json());
		expect(detail1.explanationStatus).toBeUndefined();
		expect(detail1.questions[0]?.explanation).toContain("câu 1");
		expect(detail1.questions[1]?.explanation).toContain("câu 2");
		expect(calls.poll).toBe(1);

		// Học viên ở Org 2 làm đề có cùng libraryRef → 0 lần gọi OpenAI thêm
		const att3 = await startAndSubmit("s3", "org-2", "ca-lib-org2");
		await drainBackground();
		const detail3Res = await app.request(
			`/api/student/attempts/${att3}/detail`,
			{ headers: headersFor("s3", "org-2") },
		);
		expect(detail3Res.status).toBe(200);
		const detail3 = (await detail3Res.json()) as QuizAttemptDetail;
		expect(detail3.questions[0]?.explanation).toBe(
			detail1.questions[0]?.explanation,
		);
		expect(calls.start).toBe(1);
		expect(calls.poll).toBe(1);

		// Giáo viên xem bài tự chấm ở /api/grading/:attemptId?v=2 cũng nhận giải thích từ cache
		const teacherRes = await app.request(`/api/grading/${att1}?v=2`, {
			headers: { "x-test-user": "teacher" },
		});
		expect(teacherRes.status).toBe(200);
		const graded = teacherAutoSubmissionSchema.parse(await teacherRes.json());
		expect((graded as TeacherAutoSubmission).questions[0]?.explanation).toBe(
			detail1.questions[0]?.explanation,
		);
		expect(calls.start).toBe(1);
	});

	test("đề giáo viên tự soạn giữ giải thích thủ công, không gửi note nguồn ra AI, và tái sử dụng giữa học viên", async () => {
		const att1 = await startAndSubmit("s1", "org-1", "ca-custom");
		await drainBackground();
		expect(calls.start).toBe(1);
		expect(calls.inputs[0]?.missingIndices).toEqual([1]);
		expect(JSON.stringify(calls.inputs[0])).not.toContain("mini-ielts.com");

		const d1 = (await (
			await app.request(`/api/student/attempts/${att1}/detail`, {
				headers: headersFor("s1", "org-1"),
			})
		).json()) as QuizAttemptDetail;
		expect(d1.questions[0]?.explanation).toBe(
			"<p>Giải thích thủ công từ giáo viên.</p>",
		);
		expect(d1.questions[1]?.explanation).toContain("câu 2");

		const att2 = await startAndSubmit("s2", "org-1", "ca-custom");
		await drainBackground();
		const d2 = (await (
			await app.request(`/api/student/attempts/${att2}/detail`, {
				headers: headersFor("s2", "org-1"),
			})
		).json()) as QuizAttemptDetail;
		expect(d2.questions[1]?.explanation).toBe(d1.questions[1]?.explanation);
		expect(calls.start).toBe(1);
	});

	test("bỏ qua Listening thiếu transcript; Listening có transcript tạo bình thường", async () => {
		const attEmpty = await startAndSubmit("s1", "org-1", "ca-listen-empty");
		await drainBackground();
		const emptyDetail = (await (
			await app.request(`/api/student/attempts/${attEmpty}/detail`, {
				headers: headersFor("s1", "org-1"),
			})
		).json()) as QuizAttemptDetail;
		expect(emptyDetail.explanationStatus).toBeUndefined();
		expect(emptyDetail.questions[0]?.explanation).toBeUndefined();
		expect(calls.start).toBe(0);

		const attOk = await startAndSubmit("s1", "org-1", "ca-listen-ok");
		await drainBackground();
		const okDetail = (await (
			await app.request(`/api/student/attempts/${attOk}/detail`, {
				headers: headersFor("s1", "org-1"),
			})
		).json()) as QuizAttemptDetail;
		expect(okDetail.questions[0]?.explanation).toContain("câu 1");
		expect(calls.start).toBe(1);
	});

	test("hai lượt mở detail đồng thời khi chưa có cache chỉ kích hoạt 1 job AI", async () => {
		const start1 = await app.request(
			"/api/student/assignments/ca-race/quiz/start",
			{ method: "POST", headers: headersFor("s1", "org-1"), body: "{}" },
		);
		const start2 = await app.request(
			"/api/student/assignments/ca-race/quiz/start",
			{ method: "POST", headers: headersFor("s2", "org-1"), body: "{}" },
		);
		const { attemptId: att1 } = (await start1.json()) as { attemptId: string };
		const { attemptId: att2 } = (await start2.json()) as { attemptId: string };

		// Đưa về submitted trực tiếp để kiểm tra race ở GET /detail
		await app.request(`/api/student/attempts/${att1}/submit`, {
			method: "POST",
			headers: headersFor("s1", "org-1"),
			body: "{}",
		});
		await app.request(`/api/student/attempts/${att2}/submit`, {
			method: "POST",
			headers: headersFor("s2", "org-1"),
			body: "{}",
		});
		// Xóa cache nếu submit vừa tạo để thử race trực tiếp tại GET /detail
		await drainBackground();
		await libsql.delete(schema.quizExplanationCache);
		calls.start = 0;

		// Giữ job nền ở pha `start()` bằng barrier xác định thay vì sleep ngắn
		// (`delayMs`), tránh race khi CI chậm khiến lượt 1 xong `start()` trước
		// lúc lượt 2 đọc cache và poll ra `ready` ngay lập tức.
		const localPending: Promise<unknown>[] = [];
		const localCalls = {
			start: 0,
			poll: 0,
			inputs: [] as QuizExplanationPartInput[],
		};
		let releaseStart = () => {};
		const startGate = new Promise<void>((resolve) => {
			releaseStart = resolve;
		});
		const baseGenerator = createFakeQuizExplanationGenerator({
			calls: localCalls,
		});
		const gatedGenerator: QuizExplanationGenerator = {
			model: baseGenerator.model,
			async start(input, signal) {
				await startGate;
				return baseGenerator.start(input, signal);
			},
			poll: baseGenerator.poll.bind(baseGenerator),
		};
		const localApp = buildApp({
			getDb: () => libsql as unknown as Db,
			corsOrigin: CORS_ORIGINS,
			getSessionUser: async (headers) => {
				const key = headers.get("x-test-user");
				return key ? (USERS[key] ?? null) : null;
			},
			authHandler: () => new Response("auth OK"),
			getQuizExplanationGenerator: () => gatedGenerator,
			runInBackground: (promise) => {
				localPending.push(promise);
			},
		});

		try {
			const [res1, res2] = await Promise.all([
				localApp.request(`/api/student/attempts/${att1}/detail`, {
					headers: headersFor("s1", "org-1"),
				}),
				localApp.request(`/api/student/attempts/${att2}/detail`, {
					headers: headersFor("s2", "org-1"),
				}),
			]);
			expect(res1.status).toBe(200);
			expect(res2.status).toBe(200);
			const body1 = (await res1.json()) as QuizAttemptDetail;
			const body2 = (await res2.json()) as QuizAttemptDetail;
			expect(body1.explanationStatus).toBe("generating");
			expect(body2.explanationStatus).toBe("generating");
		} finally {
			releaseStart();
			while (localPending.length > 0) {
				const batch = localPending.splice(0, localPending.length);
				await Promise.all(batch);
			}
		}

		expect(localCalls.start).toBe(1);
		expect(localCalls.poll).toBe(0);
	});

	test("tự luyện nhiều part (practice) gọi AI 1 lần cho mỗi part và tái sử dụng khi làm lại", async () => {
		const start1 = await app.request(
			"/api/student/practice/test-2parts/attempts",
			{ method: "POST", headers: headersFor("s1", "org-1"), body: "{}" },
		);
		expect(start1.status).toBe(201);
		const { attemptId: att1 } = (await start1.json()) as { attemptId: string };

		const take1 = await app.request("/api/student/practice/test-2parts/quiz", {
			headers: headersFor("s1", "org-1"),
		});
		expect(take1.status).toBe(200);
		expect(await take1.text()).not.toContain('"explanation"');

		await app.request(`/api/student/attempts/${att1}/submit`, {
			method: "POST",
			headers: headersFor("s1", "org-1"),
			body: "{}",
		});
		await drainBackground();
		expect(calls.start).toBe(2);

		const d1 = quizAttemptDetailSchema.parse(
			await (
				await app.request(`/api/student/attempts/${att1}/detail`, {
					headers: headersFor("s1", "org-1"),
				})
			).json(),
		);
		expect(d1.questions).toHaveLength(3);
		expect(d1.questions[0]?.explanation).toContain("câu 1");
		expect(d1.questions[1]?.explanation).toContain("câu 2");
		expect(d1.questions[2]?.explanation).toContain("câu 1");

		// Lượt làm lại của học viên khác ở cùng đề practice → tái sử dụng toàn bộ
		const start2 = await app.request(
			"/api/student/practice/test-2parts/attempts",
			{ method: "POST", headers: headersFor("s2", "org-1"), body: "{}" },
		);
		expect(start2.status).toBe(201);
		const { attemptId: att2 } = (await start2.json()) as { attemptId: string };
		await app.request(`/api/student/attempts/${att2}/submit`, {
			method: "POST",
			headers: headersFor("s2", "org-1"),
			body: "{}",
		});
		await drainBackground();
		const d2 = quizAttemptDetailSchema.parse(
			await (
				await app.request(`/api/student/attempts/${att2}/detail`, {
					headers: headersFor("s2", "org-1"),
				})
			).json(),
		);
		expect(d2.questions.map((q) => q.explanation)).toEqual(
			d1.questions.map((q) => q.explanation),
		);
		expect(calls.start).toBe(2);
	});

	test("GET /api/grading/:attemptId?v=2 trả explanationStatus='generating' khi đang chờ và hiện giải thích ngay khi xong", async () => {
		const localPending: Promise<unknown>[] = [];
		const localCalls = {
			start: 0,
			poll: 0,
			inputs: [] as QuizExplanationPartInput[],
		};
		const fake = createFakeQuizExplanationGenerator({
			calls: localCalls,
			pendingPolls: 1,
		});
		const localApp = buildApp({
			getDb: () => libsql as unknown as Db,
			corsOrigin: CORS_ORIGINS,
			getSessionUser: async (headers) => {
				const key = headers.get("x-test-user");
				return key ? (USERS[key] ?? null) : null;
			},
			authHandler: () => new Response("auth OK"),
			getQuizExplanationGenerator: () => fake,
			runInBackground: (promise) => {
				localPending.push(promise);
			},
		});

		const startRes = await localApp.request(
			"/api/student/assignments/ca-lib-org1/quiz/start",
			{ method: "POST", headers: headersFor("s1", "org-1"), body: "{}" },
		);
		expect(startRes.status).toBe(201);
		const { attemptId } = (await startRes.json()) as { attemptId: string };

		await localApp.request(`/api/student/attempts/${attemptId}/submit`, {
			method: "POST",
			headers: headersFor("s1", "org-1"),
			body: "{}",
		});
		while (localPending.length > 0) {
			const batch = localPending.splice(0);
			await Promise.all(batch);
		}
		expect(localCalls.start).toBe(1);

		const gradingPending = teacherAutoSubmissionSchema.parse(
			await (
				await localApp.request(`/api/grading/${attemptId}?v=2`, {
					headers: headersFor("teacher"),
				})
			).json(),
		) as TeacherAutoSubmission;
		expect(gradingPending.explanationStatus).toBe("generating");
		expect(gradingPending.questions[0]?.explanation).toBeUndefined();

		const gradingReady = teacherAutoSubmissionSchema.parse(
			await (
				await localApp.request(`/api/grading/${attemptId}?v=2`, {
					headers: headersFor("teacher"),
				})
			).json(),
		) as TeacherAutoSubmission;
		expect(gradingReady.explanationStatus).toBeUndefined();
		expect(gradingReady.questions[0]?.explanation).toContain("câu 1");
		expect(gradingReady.questions[1]?.explanation).toContain("câu 2");
		expect(gradingReady.questions[0]?.explanation).not.toContain(
			"mini-ielts.com",
		);
		expect(gradingReady.questions[0]?.explanationRefs).toBeUndefined();

		const gradingWithRefs = teacherAutoSubmissionSchema.parse(
			await (
				await localApp.request(`/api/grading/${attemptId}?v=2&includeRefs=1`, {
					headers: headersFor("teacher"),
				})
			).json(),
		) as TeacherAutoSubmission;
		expect(gradingWithRefs.questions[0]?.explanationRefs).toEqual([
			{
				quote: "In Bringing Up Baby, the dialogue underscores key elements.",
				source: "passage",
			},
		]);
	});

	test("opt-in ?includeRefs=1 phát explanationRefs cho detail & practice part 1, ẩn khi thiếu cờ và cắt passage ref ở practice part 2", async () => {
		const startRes = await app.request(
			"/api/student/practice/test-2parts/attempts",
			{
				method: "POST",
				headers: headersFor("s1", "org-1"),
				body: "{}",
			},
		);
		const { attemptId } = (await startRes.json()) as { attemptId: string };
		await app.request(`/api/student/attempts/${attemptId}/submit`, {
			method: "POST",
			headers: headersFor("s1", "org-1"),
			body: "{}",
		});
		await drainBackground();

		const withoutRefs = quizAttemptDetailSchema.parse(
			await (
				await app.request(`/api/student/attempts/${attemptId}/detail`, {
					headers: headersFor("s1", "org-1"),
				})
			).json(),
		);
		expect(withoutRefs.questions[0]?.explanationRefs).toBeUndefined();
		expect(withoutRefs.questions[2]?.explanationRefs).toBeUndefined();

		const withRefs = quizAttemptDetailSchema.parse(
			await (
				await app.request(
					`/api/student/attempts/${attemptId}/detail?includeRefs=1`,
					{ headers: headersFor("s1", "org-1") },
				)
			).json(),
		);
		expect(withRefs.questions[0]?.explanationRefs).toEqual([
			{
				quote: "In Bringing Up Baby, the dialogue underscores key elements.",
				source: "passage",
			},
		]);
		// Practice part 2 (index 2) không có UI passage riêng nên bị cắt passage ref ở wire
		expect(withRefs.questions[2]?.explanation).toContain("câu 1");
		expect(withRefs.questions[2]?.explanationRefs).toBeUndefined();
	});

	test("?includeRefs=1 giữ nguyên giải thích thủ công của giáo viên không gắn explanationRefs", async () => {
		const attId = await startAndSubmit("s1", "org-1", "ca-custom");
		await drainBackground();

		const withRefs = quizAttemptDetailSchema.parse(
			await (
				await app.request(
					`/api/student/attempts/${attId}/detail?includeRefs=1`,
					{
						headers: headersFor("s1", "org-1"),
					},
				)
			).json(),
		);
		expect(withRefs.questions[0]?.explanation).toBe(
			"<p>Giải thích thủ công từ giáo viên.</p>",
		);
		expect(withRefs.questions[0]?.explanationRefs).toBeUndefined();
		expect(withRefs.questions[1]?.explanationRefs).toEqual([
			{
				quote: "In Bringing Up Baby, the dialogue underscores key elements.",
				source: "passage",
			},
		]);
	});
});
