import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import type {
	QuizAttemptDetail,
	QuizAttemptSummary,
	StudentQuizDetail,
	TeacherAutoSubmission,
} from "@teacher-os/api/contracts";
import {
	commitShadowingAttempt,
	commitShadowingSelfAssessment,
	isShadowingQuiz,
	SHADOWING_MAX_SERIALIZED_LENGTH,
	serializeShadowingProgress,
} from "@teacher-os/api/lib/shadowing";
import * as schema from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { beforeAll, describe, expect, test } from "vitest";
import { buildApp, type Db, type ServerApp } from "../app";
import type { SessionUser } from "../session";

const CORS_ORIGINS = ["http://localhost:8001", "http://localhost:8003"];
const STUDENT_ORIGIN = "http://localhost:8003";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

const STUDENT_HEADERS = { "x-test-user": "student-1" };
const TEACHER_HEADERS = { "x-test-user": "teacher-1" };

const writeHeaders = (
	userHeader = "student-1",
	origin: string = STUDENT_ORIGIN,
) => ({
	"x-test-user": userHeader,
	Origin: origin,
	"Content-Type": "application/json",
});

const SHADOWING_QUESTIONS = [
	{
		stem: "Excuse me. Do you speak English?",
		opts: null,
		answer: "PASS",
		alts: "",
		type: "shadowing",
		translation: "Xin lỗi. Bạn có nói tiếng Anh không?",
	},
	{
		stem: "No, I don't. Sorry.",
		opts: null,
		answer: "PASS",
		alts: "",
		type: "shadowing",
		translation: "Không, tôi không nói. Xin lỗi nhé.",
	},
	{
		stem: "My car's broken down.",
		opts: null,
		answer: "PASS",
		alts: "",
		type: "shadowing",
		translation: "Xe tôi bị hỏng rồi.",
	},
	{
		stem: "So can I.",
		opts: null,
		answer: "PASS",
		alts: "",
		type: "shadowing",
		translation: "Tôi cũng vậy.",
	},
];

describe("student shadowing lifecycle & snapshot isolation (libsql)", () => {
	let app: ServerApp;
	let libsql: Db;

	beforeAll(async () => {
		const client = createClient({ url: "file::memory:" });
		const db = drizzle(client, { schema });
		await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
		libsql = db as unknown as Db;

		await libsql
			.insert(schema.organization)
			.values({ id: "org-1", name: "Academy 1" });
		await libsql.insert(schema.user).values({
			id: "t-1",
			name: "Cô Lan",
			email: "teacher@example.com",
			role: "teacher",
		});
		await libsql.insert(schema.membership).values({
			id: "mem-1",
			orgId: "org-1",
			userId: "t-1",
			role: "teacher",
		});
		await libsql.insert(schema.student).values({
			id: "student-1",
			orgId: "org-1",
			name: "Minh Tran",
			email: "minh@gmail.com",
			phone: "0901234567",
		});
		await libsql.insert(schema.classTable).values({
			id: "class-1",
			orgId: "org-1",
			name: "IELTS First Step",
			level: "IELTS First Step",
			mode: "Online",
			schedule: "T2 & T5",
			sessionsDone: 1,
			sessionsTotal: 20,
			status: "active",
		});
		await libsql.insert(schema.enrollment).values({
			id: "enr-1",
			orgId: "org-1",
			classId: "class-1",
			studentId: "student-1",
			status: "active",
		});

		await libsql.insert(schema.assignmentPrompt).values([
			{
				id: "prompt-shadowing",
				orgId: "org-1",
				task: "task2",
				genre: "",
				skill: "listening",
				part: "s1",
				type: "shadowing",
				level: "IELTS First Step",
				title: "Buổi 2 — Do You Speak English?",
				prompt: "",
				intro: "Listen and shadow.",
				audioName: "parroto-do-you-speak-english.mp3",
				audioKey: "study-packs/first-step-gt2/parroto-do-you-speak-english.mp3",
				transcript: "Excuse me. Do you speak English?",
				questions: JSON.stringify(SHADOWING_QUESTIONS),
				optionBank: "[]",
				note: "Nguồn: Parroto",
				status: "ready",
			},
			{
				id: "prompt-legacy-mcq",
				orgId: "org-1",
				task: "task2",
				genre: "",
				skill: "listening",
				part: "s1",
				type: "mcq1",
				level: "IELTS First Step",
				title: "Legacy Listening Quiz",
				prompt: "",
				intro: "Listen and choose.",
				audioName: "legacy.mp3",
				audioKey: "study-packs/first-step-gt2/legacy.mp3",
				transcript: "Legacy transcript",
				questions: JSON.stringify([
					{
						stem: "Old MCQ Q1",
						opts: ["Option A", "Option B", "Option C"],
						answer: "B",
						alts: "",
						type: "mcq1",
						pin: null,
					},
				]),
				optionBank: "[]",
				note: "Legacy note",
				status: "ready",
			},
		]);

		for (const [assignmentId, promptId, title] of [
			["ca-shadow-1", "prompt-shadowing", "Shadowing Lesson 2"],
			["ca-legacy-1", "prompt-legacy-mcq", "Legacy Listening"],
		] as const) {
			await libsql.insert(schema.classAssignment).values({
				id: assignmentId,
				orgId: "org-1",
				classId: "class-1",
				promptId,
				title,
				due: "2026-12-10",
			});
			await libsql.insert(schema.classAssignmentTarget).values({
				id: `target-${assignmentId}`,
				orgId: "org-1",
				assignmentId,
				studentId: "student-1",
			});
		}

		app = buildApp({
			getDb: () => libsql,
			corsOrigin: CORS_ORIGINS,
			getSessionUser: async (headers: Headers): Promise<SessionUser | null> => {
				const user = headers.get("x-test-user");
				if (user === "student-1") {
					return {
						userId: "u-student-1",
						userName: "Minh Tran",
						email: "minh@gmail.com",
						emailVerified: true,
						role: "student",
					};
				}
				if (user === "teacher-1") {
					return {
						userId: "t-1",
						userName: "Cô Lan",
						email: "teacher@example.com",
						emailVerified: true,
						role: "teacher",
					};
				}
				return null;
			},
			authHandler: () => new Response("auth OK"),
		});
	});

	test("Invariant #1: roundtrips <=500-char serialized JSON v1 with quotes/backslashes/Vietnamese/emojis, reset '', submit, summary/detail & grading review", async () => {
		const quizRes = await app.request(
			"/api/student/assignments/ca-shadow-1/quiz",
			{ headers: STUDENT_HEADERS },
		);
		expect(quizRes.status).toBe(200);
		const quizBody = (await quizRes.json()) as StudentQuizDetail;
		expect(quizBody.type).toBe("shadowing");
		expect(quizBody.hasAudio).toBe(true);
		expect(quizBody.questions).toHaveLength(4);
		expect(quizBody.questions[0]?.translation).toBe(
			"Xin lỗi. Bạn có nói tiếng Anh không?",
		);
		expect(isShadowingQuiz(quizBody.questions, quizBody.type)).toBe(true);

		const startRes = await app.request(
			"/api/student/assignments/ca-shadow-1/quiz/start",
			{
				method: "POST",
				headers: writeHeaders(),
				body: "{}",
			},
		);
		expect(startRes.status).toBe(201);
		const { attemptId } = (await startRes.json()) as { attemptId: string };

		const longSpoken =
			'Excuse me "friend" \\ thử dấu tiếng Việt 😀🎉👍🏽 ' +
			"extra words repeated ".repeat(35);
		const p0 = serializeShadowingProgress(
			commitShadowingAttempt(null, {
				mode: "speech",
				text: longSpoken,
				score: 100,
			}),
		);
		expect(p0.length).toBeLessThanOrEqual(SHADOWING_MAX_SERIALIZED_LENGTH);

		const p1 = serializeShadowingProgress(
			commitShadowingSelfAssessment(null, false),
		);
		const p2 = serializeShadowingProgress(
			commitShadowingAttempt(null, {
				mode: "typed",
				text: "My car broken",
				score: 60,
			}),
		);

		for (const [q, value] of [
			[0, p0],
			[1, p1],
			[2, p2],
			[2, ""], // reset q=2 back to blank
		] as const) {
			const patchRes = await app.request(
				`/api/student/attempts/${attemptId}/answer`,
				{
					method: "PATCH",
					headers: writeHeaders(),
					body: JSON.stringify({ q, value }),
				},
			);
			expect(patchRes.status).toBe(200);
		}

		const submitRes = await app.request(
			`/api/student/attempts/${attemptId}/submit`,
			{
				method: "POST",
				headers: writeHeaders(),
				body: "{}",
			},
		);
		expect(submitRes.status).toBe(200);
		expect(await submitRes.json()).toEqual({
			correctCount: 1,
			wrongCount: 1,
			skippedCount: 2,
			totalCount: 4,
		});

		const summaryRes = await app.request(`/api/student/attempts/${attemptId}`, {
			headers: STUDENT_HEADERS,
		});
		expect(summaryRes.status).toBe(200);
		const summary = (await summaryRes.json()) as QuizAttemptSummary;
		expect(summary.type).toBe("shadowing");
		expect(summary.correctCount).toBe(1);
		expect(summary.wrongCount).toBe(1);
		expect(summary.skippedCount).toBe(2);
		expect(summary.items[0]?.answer).toBe(p0);
		expect(summary.items[1]?.answer).toBe(p1);
		expect(summary.items[2]?.answer).toBeNull();
		expect(summary.items[3]?.answer).toBeNull();

		const detailRes = await app.request(
			`/api/student/attempts/${attemptId}/detail`,
			{ headers: STUDENT_HEADERS },
		);
		expect(detailRes.status).toBe(200);
		const detail = (await detailRes.json()) as QuizAttemptDetail;
		expect(detail.type).toBe("shadowing");
		expect(detail.hasAudio).toBe(true);
		expect(detail.questions[0]?.translation).toBe(
			"Xin lỗi. Bạn có nói tiếng Anh không?",
		);
		expect(detail.questions[0]?.answer).toBe(p0);
		expect(isShadowingQuiz(detail.questions, detail.type)).toBe(true);

		const gradingRes = await app.request(`/api/grading/${attemptId}?v=2`, {
			headers: TEACHER_HEADERS,
		});
		expect(gradingRes.status).toBe(200);
		const gradingBody = (await gradingRes.json()) as TeacherAutoSubmission;
		expect(gradingBody.detail.type).toBe("shadowing");
		expect(gradingBody.questions[0]?.translation).toBe(
			"Xin lỗi. Bạn có nói tiếng Anh không?",
		);
		expect(gradingBody.questions[0]?.verdict).toBe("correct");
		expect(gradingBody.questions[1]?.verdict).toBe("wrong");
		expect(gradingBody.questions[2]?.verdict).toBe("skipped");
	});

	test("Invariant #2: historical mcq1 attempt stays mcq1 on summary/detail & grading even if live prompt switches to shadowing", async () => {
		const startRes = await app.request(
			"/api/student/assignments/ca-legacy-1/quiz/start",
			{
				method: "POST",
				headers: writeHeaders(),
				body: "{}",
			},
		);
		expect(startRes.status).toBe(201);
		const { attemptId } = (await startRes.json()) as { attemptId: string };

		await app.request(`/api/student/attempts/${attemptId}/answer`, {
			method: "PATCH",
			headers: writeHeaders(),
			body: JSON.stringify({ q: 0, value: "B" }),
		});
		const submitRes = await app.request(
			`/api/student/attempts/${attemptId}/submit`,
			{
				method: "POST",
				headers: writeHeaders(),
				body: "{}",
			},
		);
		expect(submitRes.status).toBe(200);
		expect(await submitRes.json()).toEqual({
			correctCount: 1,
			wrongCount: 0,
			skippedCount: 0,
			totalCount: 1,
		});

		// Simulate live prompt migration/update to type="shadowing" (e.g. study-pack update)
		await libsql
			.update(schema.assignmentPrompt)
			.set({ type: "shadowing" })
			.where(eq(schema.assignmentPrompt.id, "prompt-legacy-mcq"));

		const summaryRes = await app.request(`/api/student/attempts/${attemptId}`, {
			headers: STUDENT_HEADERS,
		});
		expect(summaryRes.status).toBe(200);
		const summary = (await summaryRes.json()) as QuizAttemptSummary;
		expect(summary.type).toBeUndefined();
		expect(summary.correctCount).toBe(1);

		const detailRes = await app.request(
			`/api/student/attempts/${attemptId}/detail`,
			{ headers: STUDENT_HEADERS },
		);
		expect(detailRes.status).toBe(200);
		const detail = (await detailRes.json()) as QuizAttemptDetail;
		expect(detail.type).toBeUndefined();
		expect(detail.questions[0]?.type).toBe("mcq1");
		expect(isShadowingQuiz(detail.questions, detail.type)).toBe(false);

		const gradingRes = await app.request(`/api/grading/${attemptId}?v=2`, {
			headers: TEACHER_HEADERS,
		});
		expect(gradingRes.status).toBe(200);
		const gradingBody = (await gradingRes.json()) as TeacherAutoSubmission;
		// Notice detail.type comes from live header.type ("shadowing"),
		// yet questions[0].type is still "mcq1" so isShadowingQuiz is false!
		expect(gradingBody.questions[0]?.type).toBe("mcq1");
		expect(gradingBody.questions[0]?.verdict).toBe("correct");
		expect(
			isShadowingQuiz(gradingBody.questions, gradingBody.detail.type),
		).toBe(false);
	});

	test("sends the video with marks, keeps marks and video from the same live prompt, and leaves attempts started without marks unchanged", async () => {
		const marked = (offset: number) =>
			SHADOWING_QUESTIONS.map((question, index) => ({
				...question,
				startMs: offset + index * 1000,
				endMs: offset + index * 1000 + 800,
			}));
		const addAssignment = async (key: string, questions: unknown) => {
			await libsql.insert(schema.assignmentPrompt).values({
				id: `prompt-${key}`,
				orgId: "org-1",
				task: "task2",
				genre: "",
				skill: "listening",
				part: "s1",
				type: "shadowing",
				title: key,
				prompt: "",
				youtubeId: "t6-fT0hjTvc",
				questions: JSON.stringify(questions),
				status: "ready",
			});
			await libsql.insert(schema.classAssignment).values({
				id: `ca-${key}`,
				orgId: "org-1",
				classId: "class-1",
				promptId: `prompt-${key}`,
				title: key,
				due: "2026-12-10",
			});
			await libsql.insert(schema.classAssignmentTarget).values({
				id: `target-${key}`,
				orgId: "org-1",
				assignmentId: `ca-${key}`,
				studentId: "student-1",
			});
		};
		const readQuiz = async (key: string) => {
			const res = await app.request(`/api/student/assignments/ca-${key}/quiz`, {
				headers: STUDENT_HEADERS,
			});
			expect(res.status).toBe(200);
			return (await res.json()) as StudentQuizDetail;
		};
		const start = async (key: string) => {
			const res = await app.request(
				`/api/student/assignments/ca-${key}/quiz/start`,
				{ method: "POST", headers: writeHeaders(), body: "{}" },
			);
			expect(res.status).toBe(201);
		};
		const setPrompt = (
			key: string,
			values: { youtubeId?: string; questions: unknown },
		) =>
			libsql
				.update(schema.assignmentPrompt)
				.set({ ...values, questions: JSON.stringify(values.questions) })
				.where(eq(schema.assignmentPrompt.id, `prompt-${key}`));

		await addAssignment("timed", marked(0));
		const before = await readQuiz("timed");
		expect(before.youtubeId).toBe("t6-fT0hjTvc");
		expect(before.questions[1]).toMatchObject({ startMs: 1000, endMs: 1800 });

		// Đổi video giữa chừng: mốc phải đi theo video mới, câu đổi chữ thì mất mốc.
		await start("timed");
		const moved = marked(5000).map((question, index) =>
			index === 0 ? { ...question, stem: "Rewritten." } : question,
		);
		await setPrompt("timed", { youtubeId: "rxUm-2x-2dM", questions: moved });
		const during = await readQuiz("timed");
		expect(during.youtubeId).toBe("rxUm-2x-2dM");
		expect(during.questions[0]?.stem).toBe(SHADOWING_QUESTIONS[0]?.stem);
		expect("startMs" in (during.questions[0] ?? {})).toBe(false);
		expect(during.questions[1]).toMatchObject({ startMs: 6000, endMs: 6800 });

		// Lượt làm bắt đầu khi bài chưa có mốc thì chạy như trước.
		await addAssignment("untimed", SHADOWING_QUESTIONS);
		const plain = await readQuiz("untimed");
		expect("youtubeId" in plain).toBe(false);
		await start("untimed");
		await setPrompt("untimed", { questions: marked(0) });
		const resumed = await readQuiz("untimed");
		expect("youtubeId" in resumed).toBe(false);
		expect(resumed.questions.some((question) => "startMs" in question)).toBe(
			false,
		);
	});
});
