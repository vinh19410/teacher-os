import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	COMMENT_SUGGESTION_ERROR_CODES,
	type CommentSuggestionResponse,
	QUIZ_FEEDBACK_MAX,
} from "@teacher-os/api/contracts";
import {
	buildPlacementSnapshot,
	PLACEMENT_TEACHER_FEEDBACK_MAX,
	type PlacementContent,
} from "@teacher-os/api/placement-test-contracts";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { beforeEach, describe, expect, test } from "vitest";
import { buildApp, type Db, type ServerApp } from "../app";
import {
	createFakeCommentSuggester,
	type FakeCommentSuggesterOptions,
} from "../lib/comment-suggestion/fake-comment-suggester";
import { createCommentSuggestionRateLimiter } from "../lib/comment-suggestion/rate-limit";
import type { CommentSuggestionContext } from "../lib/comment-suggestion/suggester";
import type { SessionUser } from "../session";

const CORS_ORIGIN = "http://localhost:8001";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

const SENSITIVE_PII = {
	leadName: "Nguyễn Bảo Ngọc PII",
	leadEmail: "baongoc.pii@example.com",
	leadPhone: "0909888777",
	studentName: "Trần Gia Huy PII",
	studentEmail: "giahuy.pii@example.com",
	studentPhone: "0912333444",
};

function makePlacementContent(): PlacementContent {
	return {
		bands: [
			{
				min: 0,
				max: 49,
				cefr: "A1",
				course: "comm-1",
				displayCourse: "Communication English Level 1",
				advice: "Học Level 1.",
			},
			{
				min: 50,
				max: 100,
				cefr: "B1",
				course: "ielts-foundation",
				displayCourse: "IELTS Foundation",
				advice: "Học IELTS Foundation.",
			},
		],
		parts: [
			{
				id: "listening",
				title: "Listening",
				clips: [
					{
						id: "clip-1",
						partLabel: "Part 1",
						instruction: "Listen.",
						title: "Clip 1",
						notesTitle: "",
						transcript: "",
						audioId: null,
						maxPlays: 2,
						level: "A1",
						questions: [
							{
								id: "l-1",
								type: "mcq",
								level: "A1",
								prompt: "What time?",
								options: ["7:00", "7:15"],
								answer: 1,
							},
						],
					},
				],
			},
			{
				id: "vocab-grammar",
				title: "Grammar & Vocabulary",
				questions: [
					{
						id: "gv-1",
						kind: "grammar",
						level: "A1",
						prompt: "She ___ happy.",
						options: ["am", "is"],
						answer: 1,
					},
				],
			},
			{
				id: "reading",
				title: "Reading",
				passages: [
					{
						id: "p-1",
						partLabel: "Part 1",
						kind: "passage",
						instruction: "Read.",
						title: "Note",
						body: "Library closes at 5pm.",
						questions: [
							{
								id: "r-1",
								level: "A1",
								prompt: "When?",
								options: ["4pm", "5pm"],
								answer: 1,
							},
						],
					},
				],
			},
			{
				id: "writing",
				title: "Writing",
				promptTitle: "Email",
				promptBody: "Write an email to your friend.",
				minWords: 50,
				maxWords: 120,
			},
			{
				id: "speaking",
				title: "Speaking",
				tasks: [
					{
						id: "s-01",
						partLabel: "Part 1",
						level: "A1",
						prompt: "What is your favorite hobby?",
						prepSeconds: 15,
						answerSeconds: 45,
					},
				],
			},
		],
	};
}

let db: Db;
let app: ServerApp;
let currentUser: SessionUser | null;
let capturedContexts: CommentSuggestionContext[];
let fakeNowMs: number;
let suggesterOptions: FakeCommentSuggesterOptions | null;

function createTestApp() {
	return buildApp({
		getDb: () => db,
		corsOrigin: CORS_ORIGIN,
		getSessionUser: async () => currentUser,
		authHandler: () => new Response("not used", { status: 404 }),
		getCommentSuggester: () =>
			suggesterOptions === null
				? undefined
				: createFakeCommentSuggester({
						...suggesterOptions,
						onSuggest: (ctx) => {
							capturedContexts.push(ctx);
							suggesterOptions?.onSuggest?.(ctx);
						},
					}),
		commentSuggestionRateLimiter: createCommentSuggestionRateLimiter({
			now: () => fakeNowMs,
		}),
		now: () => new Date(fakeNowMs),
	});
}

async function seedOrgAndUsers() {
	const now = new Date(fakeNowMs);
	await db.insert(schema.organization).values({
		id: "org-1",
		name: "Teacher OS Center",
		createdAt: now,
	});
	const members = [
		{ id: "u-teacher", role: "teacher", name: "Cô Mỹ", email: "my@test.dev" },
		{
			id: "u-class-teacher",
			role: "class_teacher",
			name: "Thầy Nam",
			email: "nam@test.dev",
		},
		{ id: "u-ta", role: "ta", name: "Trợ giảng Lan", email: "lan@test.dev" },
	];
	for (const m of members) {
		await db.insert(schema.user).values({
			id: m.id,
			name: m.name,
			email: m.email,
			emailVerified: true,
			role: "teacher",
			createdAt: now,
			updatedAt: now,
		});
		await db.insert(schema.membership).values({
			id: `mem-${m.id}`,
			orgId: "org-1",
			userId: m.id,
			role: m.role,
			createdAt: now,
		});
	}
}

async function seedPlacementData() {
	const now = new Date(fakeNowMs);
	const snapshot = buildPlacementSnapshot(makePlacementContent(), 2);
	const objectiveJson = JSON.stringify({
		listening: { correct: 1, total: 1, pct: 100 },
		vocabGrammar: { correct: 1, total: 1, pct: 100 },
		reading: { correct: 1, total: 1, pct: 100 },
		averagePct: 100,
		provisionalBand: snapshot.bands[1],
	});

	await db.insert(schema.lead).values({
		id: "lead-1",
		orgId: "org-1",
		name: SENSITIVE_PII.leadName,
		phone: SENSITIVE_PII.leadPhone,
		email: SENSITIVE_PII.leadEmail,
		birthDate: "",
		course: "",
		studyMode: "",
		studyDays: "",
		timeSlot: "",
		note: "",
		placement: "",
		teacherNote: "",
		source: "placement_test",
		status: "new",
		submitCount: 1,
		createdAt: now,
		updatedAt: now,
	});

	await db.insert(schema.student).values({
		id: "stu-1",
		orgId: "org-1",
		name: SENSITIVE_PII.studentName,
		email: SENSITIVE_PII.studentEmail,
		phone: SENSITIVE_PII.studentPhone,
		zalo: "",
		parentName: "",
		parentPhone: "",
		createdAt: now,
	});

	await db.insert(schema.placementTestSubmission).values({
		id: "sub-lead-1",
		orgId: "org-1",
		leadId: "lead-1",
		studentId: null,
		testVersion: 2,
		snapshotJson: JSON.stringify(snapshot),
		answersJson: JSON.stringify({
			listening: { "l-1": 1 },
			vocabGrammar: { "gv-1": 1 },
			reading: { "r-1": 1 },
		}),
		objectiveBreakdownJson: objectiveJson,
		writingText:
			"Hello friend, I went to school yesterday and studied English.",
		writingWordCount: 10,
		speakingStatus: "uploaded",
		speakingTranscript: "I love playing guitar in my free time.",
		teacherFeedback: "Nhận xét gốc chưa đụng",
		status: "pending_grading",
		submittedAt: now,
		updatedAt: now,
	});
	await db.insert(schema.placementTestSubmission).values({
		id: "sub-stu-1",
		orgId: "org-1",
		leadId: null,
		studentId: "stu-1",
		testVersion: 2,
		snapshotJson: JSON.stringify(snapshot),
		answersJson: JSON.stringify({
			listening: { "l-1": 1 },
			vocabGrammar: { "gv-1": 1 },
			reading: { "r-1": 1 },
		}),
		objectiveBreakdownJson: objectiveJson,
		writingText: "My favorite holiday is Tet because family gathers together.",
		writingWordCount: 9,
		speakingStatus: "skipped",
		speakingTranscript: "",
		teacherFeedback: "Nhận xét học viên ban đầu",
		status: "pending_grading",
		submittedAt: now,
		updatedAt: now,
	});
}

async function seedGradingAttempts() {
	const now = new Date(fakeNowMs);
	await db.insert(schema.classTable).values([
		{
			id: "cls-ielts",
			orgId: "org-1",
			name: "IELTS 6.5 - Trần Gia Huy PII",
			type: "ielts",
			level: "6.5",
			mode: "online",
			status: "active",
			createdAt: now,
		},
		{
			id: "cls-comm",
			orgId: "org-1",
			name: "Giao tiếp cơ bản",
			type: "communication",
			level: "A2",
			mode: "online",
			status: "active",
			createdAt: now,
		},
	]);

	await db.insert(schema.assignmentPrompt).values([
		{
			id: "prm-writing",
			orgId: "org-1",
			task: "task2",
			genre: "opinion",
			skill: "writing",
			part: "task2",
			type: "opinion",
			title: "Technology in Education",
			band: "6.5",
			source: "Internal",
			prompt: "<p>Discuss whether technology improves classroom learning.</p>",
			intro: "",
			passage: "",
			transcript: "",
			cueTopic: "",
			cuePoints: "",
			audioName: "",
			imageUrl: "",
			questions: "[]",
			optionBank: "[]",
			note: "",
			status: "published",
			createdAt: now,
		},
		{
			id: "prm-speaking",
			orgId: "org-1",
			task: "part2",
			genre: "cue-card",
			skill: "speaking",
			part: "part2",
			type: "speaking",
			title: "Ordering coffee",
			band: "A2",
			source: "Internal",
			prompt: "<p>Practice ordering a drink at a cafe.</p>",
			intro: "",
			passage: "",
			transcript: "",
			cueTopic: "At a coffee shop",
			cuePoints: "Greet the barista; ask for size and sugar level",
			audioName: "",
			imageUrl: "",
			questions: "[]",
			optionBank: "[]",
			note: "",
			status: "published",
			createdAt: now,
		},
	]);

	await db.insert(schema.classAssignment).values([
		{
			id: "ca-ielts",
			orgId: "org-1",
			classId: "cls-ielts",
			promptId: "prm-writing",
			title: "HW Writing Task 2",
			due: "2026-12-20",
			createdAt: now,
		},
		{
			id: "ca-comm",
			orgId: "org-1",
			classId: "cls-comm",
			promptId: "prm-speaking",
			title: "HW Speaking Role-play",
			due: "2026-12-20",
			createdAt: now,
		},
		{
			id: "ca-ielts-2",
			orgId: "org-1",
			classId: "cls-ielts",
			promptId: "prm-writing",
			title: "HW Writing Task 2 Draft",
			due: "2026-12-25",
			createdAt: now,
		},
	]);

	await db.insert(schema.quizAttempt).values([
		{
			id: "att-ielts-1",
			orgId: "org-1",
			assignmentId: "ca-ielts",
			studentId: "stu-1",
			mode: "assignment",
			status: "submitted",
			questionsSnapshot: "[]",
			answers: "{}",
			essay: "<p>Technology helps students access materials faster.</p>",
			gradeScores: null,
			gradeScale: "ielts",
			gradeFeedback: "Nhận xét cũ trước khi bấm AI",
			gradedAt: null,
			startedAt: now,
			submittedAt: now,
		},
		{
			id: "att-comm-1",
			orgId: "org-1",
			assignmentId: "ca-comm",
			studentId: "stu-1",
			mode: "assignment",
			status: "submitted",
			questionsSnapshot: "[]",
			answers: "{}",
			essay: "",
			mediaKey: "speaking/att-comm-1.webm",
			mediaName: "att-comm-1.webm",
			mediaType: "audio/webm",
			mediaSize: 1024,
			gradeScores: null,
			gradeScale: "communication_100",
			gradeFeedback: "",
			gradedAt: null,
			startedAt: now,
			submittedAt: now,
		},
		{
			id: "att-unsubmitted",
			orgId: "org-1",
			assignmentId: "ca-ielts-2",
			studentId: "stu-1",
			mode: "assignment",
			status: "in_progress",
			questionsSnapshot: "[]",
			answers: "{}",
			essay: "",
			gradeScores: null,
			gradeScale: "ielts",
			gradeFeedback: "",
			gradedAt: null,
			startedAt: now,
			submittedAt: null,
		},
	]);

	await db.insert(schema.quizAttemptAnnotation).values({
		id: "ann-1",
		orgId: "org-1",
		attemptId: "att-ielts-1",
		startOffset: 0,
		endOffset: 10,
		note: "Ý mở bài tốt, nên thêm ví dụ.",
		createdAt: now,
		updatedAt: now,
	});
}

function asUser(userId: string, role: SessionUser["role"] = "teacher") {
	currentUser = {
		userId,
		userName: userId,
		email: `${userId}@test.dev`,
		role,
	};
}

function postJson(path: string, body: unknown) {
	return app.request(path, {
		method: "POST",
		headers: {
			Origin: CORS_ORIGIN,
			"Content-Type": "application/json",
		},
		body: JSON.stringify(body),
	});
}

beforeEach(async () => {
	fakeNowMs = Date.parse("2026-12-11T09:00:00.000Z");
	capturedContexts = [];
	suggesterOptions = {};
	const client = createClient({ url: ":memory:" });
	db = drizzle(client, { schema }) as unknown as Db;
	await migrateTestDb(db as never, { migrationsFolder: MIGRATIONS_DIR });
	await seedOrgAndUsers();
	await seedPlacementData();
	await seedGradingAttempts();
	asUser("u-teacher");
	app = createTestApp();
});

describe("AI overall comment suggestion routes (#1180)", () => {
	test("POST /api/leads/:id/placement-submission/suggest-comment returns suggestion with draft snapshot, zero PII, and zero DB mutation", async () => {
		const [before] = await db
			.select()
			.from(schema.placementTestSubmission)
			.where(eq(schema.placementTestSubmission.id, "sub-lead-1"));

		const res = await postJson(
			"/api/leads/lead-1/placement-submission/suggest-comment",
			{
				tone: "encouraging",
				language: "bilingual",
				writingRubric: { task: 6, coherence: 6.5, lexical: 6, grammar: 5.5 },
				writingScore: 6,
				writingCriterionComments: { grammar: "Chú ý chia động từ." },
				includeSpeaking: true,
				speakingRubric: {
					fluency: 5.5,
					lexical: 5.5,
					grammar: 5,
					pronunciation: 6,
				},
				speakingScore: 5.5,
				recommendedCourse: "IELTS Foundation",
			},
		);

		expect(res.status).toBe(200);
		expect(res.headers.get("Cache-Control")).toBe("no-store");
		const data = (await res.json()) as CommentSuggestionResponse;
		expect(data.tone).toBe("encouraging");
		expect(data.language).toBe("bilingual");
		expect(data.truncated).toBe(false);
		expect(data.comment).toContain("IELTS Foundation");
		expect(data.comment).toContain("English summary:");

		// Verify zero PII reached suggester
		expect(capturedContexts).toHaveLength(1);
		const serialized = JSON.stringify(capturedContexts[0]);
		expect(serialized).not.toContain(SENSITIVE_PII.leadName);
		expect(serialized).not.toContain(SENSITIVE_PII.leadEmail);
		expect(serialized).not.toContain(SENSITIVE_PII.leadPhone);

		// Verify zero DB side effect
		const [after] = await db
			.select()
			.from(schema.placementTestSubmission)
			.where(eq(schema.placementTestSubmission.id, "sub-lead-1"));
		expect(after).toEqual(before);
	});

	test("POST /api/students/:id/placement-submission/suggest-comment allows teacher & class_teacher, blocks TA (403), zero DB mutation", async () => {
		// TA blocked on both lead & student placement routes
		asUser("u-ta");
		const taLeadRes = await postJson(
			"/api/leads/lead-1/placement-submission/suggest-comment",
			{},
		);
		expect(taLeadRes.status).toBe(403);
		const taStuRes = await postJson(
			"/api/students/stu-1/placement-submission/suggest-comment",
			{},
		);
		expect(taStuRes.status).toBe(403);

		// class_teacher allowed for a student of an assigned class (canPublishGrade)
		await db.insert(schema.classTable).values({
			id: "cls-ct-scope",
			orgId: "org-1",
			name: "IELTS 6.5",
			level: "Band 6.5",
			type: "ielts",
			skills: "[]",
			mode: "Online",
			schedule: '{"days":[2],"start":"19:00","end":"20:30"}',
			sessionsTotal: 12,
			startDate: "2026-01-01",
		});
		await db.insert(schema.enrollment).values({
			id: "enr-ct-scope",
			orgId: "org-1",
			classId: "cls-ct-scope",
			studentId: "stu-1",
			status: "active",
		});
		await db.insert(schema.classTeacherAssignment).values({
			id: "cta-ct-scope",
			orgId: "org-1",
			classId: "cls-ct-scope",
			userId: "u-class-teacher",
		});
		asUser("u-class-teacher");
		const [before] = await db
			.select()
			.from(schema.placementTestSubmission)
			.where(eq(schema.placementTestSubmission.id, "sub-stu-1"));

		const okRes = await postJson(
			"/api/students/stu-1/placement-submission/suggest-comment",
			{ tone: "concise", language: "vi", writingScore: 6.5 },
		);
		expect(okRes.status).toBe(200);
		const body = (await okRes.json()) as CommentSuggestionResponse;
		expect(body.tone).toBe("concise");
		expect(body.language).toBe("vi");
		expect(body.comment.length).toBeLessThanOrEqual(
			PLACEMENT_TEACHER_FEEDBACK_MAX,
		);

		const serialized = JSON.stringify(capturedContexts[0]);
		expect(serialized).not.toContain(SENSITIVE_PII.studentName);
		expect(serialized).not.toContain(SENSITIVE_PII.studentEmail);
		expect(serialized).not.toContain(SENSITIVE_PII.studentPhone);

		const [after] = await db
			.select()
			.from(schema.placementTestSubmission)
			.where(eq(schema.placementTestSubmission.id, "sub-stu-1"));
		expect(after).toEqual(before);
	});

	test("POST /api/grading/:attemptId/suggest-comment supports IELTS & communication_100, allows TA (canReviewGrade) while keeping TA publish locked, zero DB mutation", async () => {
		const [beforeIelts] = await db
			.select()
			.from(schema.quizAttempt)
			.where(eq(schema.quizAttempt.id, "att-ielts-1"));

		// TA allowed to suggest comment on IELTS writing attempt
		asUser("u-ta");
		const taIeltsRes = await postJson(
			"/api/grading/att-ielts-1/suggest-comment",
			{
				tone: "detailed",
				language: "vi",
				scores: { task: 6.5, coherence: 6.5, lexical: 6, grammar: 6 },
			},
		);
		expect(taIeltsRes.status).toBe(200);
		const ieltsData = (await taIeltsRes.json()) as CommentSuggestionResponse;
		expect(ieltsData.tone).toBe("detailed");
		expect(ieltsData.comment).toContain("thang IELTS");
		expect(ieltsData.comment).toContain("6.5");

		// TA STILL blocked from publishing grade
		const taPublishRes = await postJson("/api/grading/att-ielts-1/grade", {
			scores: { task: 6.5, coherence: 6.5, lexical: 6, grammar: 6 },
			feedback: ieltsData.comment,
		});
		expect(taPublishRes.status).toBe(403);

		// Verify zero PII (neither student name nor className containing student name)
		const ieltsCtxSerialized = JSON.stringify(capturedContexts[0]);
		expect(ieltsCtxSerialized).not.toContain(SENSITIVE_PII.studentName);
		expect(ieltsCtxSerialized).toContain("Ý mở bài tốt");

		// Communication 100 speaking attempt
		asUser("u-teacher");
		const commRes = await postJson("/api/grading/att-comm-1/suggest-comment", {
			tone: "encouraging",
			language: "bilingual",
			scores: { fluency: 82, lexical: 78, grammar: 75, pronunciation: 85 },
		});
		expect(commRes.status).toBe(200);
		const commData = (await commRes.json()) as CommentSuggestionResponse;
		expect(commData.comment).toContain("thang Giao tiếp 100");
		expect(commData.comment).toContain("80/100");
		expect(commData.comment).toContain("English summary:");

		// Zero DB mutation on quiz_attempt & ai_grading_draft
		const [afterIelts] = await db
			.select()
			.from(schema.quizAttempt)
			.where(eq(schema.quizAttempt.id, "att-ielts-1"));
		expect(afterIelts).toEqual(beforeIelts);
		const drafts = await db.select().from(schema.aiGradingDraft);
		expect(drafts).toHaveLength(0);
	});

	test("Speaking grading suggest-comment nạp transcript & ưu tiên ghi chú teacher trước ai, 0 PII và zero DB mutation kể cả khi row đang transcribed", async () => {
		const now = new Date(fakeNowMs);
		const transcript =
			"At a cafe, I would like order an iced latte with my friend Nguyen Bao Ngoc.";
		await db.insert(schema.speakingTranscriptAnalysis).values({
			attemptId: "att-comm-1",
			orgId: "org-1",
			mediaKey: "speaking/att-comm-1.webm",
			status: "ready",
			transcript,
			wordCount: 15,
			grammarIssuesJson: JSON.stringify([
				{
					id: "g-ai-1",
					category: "grammar",
					quote: "would like order",
					start: 13,
					end: 29,
					correction: "would like to order",
					explanation: "Thiếu to trước động từ nguyên thể.",
					source: "ai",
				},
				{
					id: "g-t-1",
					category: "lexical",
					quote: "iced latte",
					start: 33,
					end: 43,
					correction: "an iced latte with less sugar",
					explanation: "Ghi chú giáo viên ưu tiên.",
					source: "teacher",
				},
			]),
			ideaSuggestionsJson: JSON.stringify([
				{
					id: "i-ai-1",
					category: "expand",
					title: "Ý AI thông thường",
					currentGap: "",
					suggestion: "Nêu thêm kích cỡ đồ uống.",
					samplePhrase: "",
					targetQuote: null,
					start: null,
					end: null,
					source: "ai",
				},
				{
					id: "i-t-1",
					category: "follow_up",
					title: "Ý giáo viên ưu tiên",
					currentGap: "Chưa hỏi lại nhân viên",
					suggestion: "Hỏi thêm thời gian chờ hoặc thanh toán.",
					samplePhrase: "How much does it cost altogether?",
					targetQuote: null,
					start: null,
					end: null,
					source: "teacher",
				},
			]),
			startedAt: now,
			completedAt: now,
			updatedAt: now,
		});

		const [beforeRow] = await db
			.select()
			.from(schema.speakingTranscriptAnalysis)
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-comm-1"));

		const readyRes = await postJson("/api/grading/att-comm-1/suggest-comment", {
			tone: "detailed",
			language: "vi",
			scores: { fluency: 80, lexical: 80, grammar: 75, pronunciation: 85 },
		});
		expect(readyRes.status).toBe(200);
		expect(capturedContexts).toHaveLength(1);
		const ctx = capturedContexts[0];
		expect(ctx?.kind).toBe("grading");
		if (ctx?.kind === "grading") {
			expect(ctx.speakingTranscriptExcerpt).toContain("iced latte");
			expect(ctx.speakingGrammarIssues?.map((g) => g.explanation)).toEqual([
				"Ghi chú giáo viên ưu tiên.",
				"Thiếu to trước động từ nguyên thể.",
			]);
			expect(ctx.speakingIdeaSuggestions?.map((i) => i.title)).toEqual([
				"Ý giáo viên ưu tiên",
				"Ý AI thông thường",
			]);
		}
		const serialized = JSON.stringify(ctx);
		expect(serialized).not.toContain(SENSITIVE_PII.studentName);
		expect(serialized).not.toContain(SENSITIVE_PII.studentEmail);
		expect(serialized).not.toContain(SENSITIVE_PII.studentPhone);

		const [afterReadyRow] = await db
			.select()
			.from(schema.speakingTranscriptAnalysis)
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-comm-1"));
		expect(afterReadyRow).toEqual(beforeRow);

		// Ngay cả khi row đang ở trạng thái transcribed kèm aiResponseId, suggest-comment tuyệt đối không poll hay UPDATE DB
		await db
			.update(schema.speakingTranscriptAnalysis)
			.set({
				status: "transcribed",
				aiResponseId: "resp-in-flight",
			})
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-comm-1"));

		const [beforePendingRow] = await db
			.select()
			.from(schema.speakingTranscriptAnalysis)
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-comm-1"));

		const pendingRes = await postJson(
			"/api/grading/att-comm-1/suggest-comment",
			{ tone: "concise", language: "vi" },
		);
		expect(pendingRes.status).toBe(200);
		const [afterPendingRow] = await db
			.select()
			.from(schema.speakingTranscriptAnalysis)
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-comm-1"));
		expect(afterPendingRow).toEqual(beforePendingRow);
	});

	test("truncates overlong AI output to PLACEMENT_TEACHER_FEEDBACK_MAX (2000) and QUIZ_FEEDBACK_MAX (5000)", async () => {
		suggesterOptions = {
			overrideComment: "Nhận xét rất dài về kỹ năng ngôn ngữ. ".repeat(200),
		};

		const placementRes = await postJson(
			"/api/leads/lead-1/placement-submission/suggest-comment",
			{},
		);
		expect(placementRes.status).toBe(200);
		const placementBody =
			(await placementRes.json()) as CommentSuggestionResponse;
		expect(placementBody.truncated).toBe(true);
		expect(placementBody.comment.length).toBeLessThanOrEqual(
			PLACEMENT_TEACHER_FEEDBACK_MAX,
		);

		const gradingRes = await postJson(
			"/api/grading/att-ielts-1/suggest-comment",
			{},
		);
		expect(gradingRes.status).toBe(200);
		const gradingBody = (await gradingRes.json()) as CommentSuggestionResponse;
		expect(gradingBody.truncated).toBe(true);
		expect(gradingBody.comment.length).toBeLessThanOrEqual(QUIZ_FEEDBACK_MAX);
	});

	test("enforces 429 rate limit with Retry-After header (10/min/user & 30/hour/target)", async () => {
		for (let i = 0; i < 10; i += 1) {
			const res = await postJson(
				"/api/grading/att-ielts-1/suggest-comment",
				{},
			);
			expect(res.status).toBe(200);
		}

		// 11th request from same user within 1 minute -> 429 + Retry-After
		const limited = await postJson(
			"/api/leads/lead-1/placement-submission/suggest-comment",
			{},
		);
		expect(limited.status).toBe(429);
		const retryAfter = Number(limited.headers.get("Retry-After"));
		expect(Number.isFinite(retryAfter) && retryAfter > 0).toBe(true);
		const limitedBody = (await limited.json()) as { code: string };
		expect(limitedBody.code).toBe(COMMENT_SUGGESTION_ERROR_CODES.RATE_LIMITED);
	});

	test("POST /api/leads/:id/placement-submission/suggest-comment rejects body > 64 KiB with 413 without calling suggester or consuming rate limit (#864)", async () => {
		const overPayload = JSON.stringify({
			existingFeedback: "a".repeat(64 * 1024 + 100),
		});
		const overRes = await app.request(
			"/api/leads/lead-1/placement-submission/suggest-comment",
			{
				method: "POST",
				headers: {
					origin: CORS_ORIGIN,
					"content-type": "application/json",
				},
				body: overPayload,
			},
		);
		expect(overRes.status).toBe(413);
		expect(await overRes.json()).toEqual({
			error: "payload too large",
			code: "PAYLOAD_TOO_LARGE",
		});

		// Full 10-request/min quota remains intact after 413
		for (let i = 0; i < 10; i += 1) {
			const okRes = await postJson(
				"/api/leads/lead-1/placement-submission/suggest-comment",
				{},
			);
			expect(okRes.status, `call ${i + 1}`).toBe(200);
		}
	});

	test("handles disabled (503), timeout (504), upstream failure (502), invalid body (400), and unsubmitted (409)", async () => {
		// Unauthenticated -> 401
		currentUser = null;
		expect(
			(await postJson("/api/grading/att-ielts-1/suggest-comment", {})).status,
		).toBe(401);

		asUser("u-teacher");
		// Invalid body -> 400
		expect(
			(
				await postJson("/api/grading/att-ielts-1/suggest-comment", {
					tone: "invalid",
				})
			).status,
		).toBe(400);

		// Unsubmitted attempt -> 409
		expect(
			(await postJson("/api/grading/att-unsubmitted/suggest-comment", {}))
				.status,
		).toBe(409);

		// Missing target -> 404
		expect(
			(await postJson("/api/grading/missing-id/suggest-comment", {})).status,
		).toBe(404);

		// Disabled suggester -> 503
		suggesterOptions = null;
		const disabledRes = await postJson(
			"/api/grading/att-ielts-1/suggest-comment",
			{},
		);
		expect(disabledRes.status).toBe(503);
		expect(((await disabledRes.json()) as { code: string }).code).toBe(
			COMMENT_SUGGESTION_ERROR_CODES.DISABLED,
		);

		// Timeout -> 504
		suggesterOptions = { failWith: "timeout" };
		const timeoutRes = await postJson(
			"/api/grading/att-ielts-1/suggest-comment",
			{},
		);
		expect(timeoutRes.status).toBe(504);
		expect(((await timeoutRes.json()) as { code: string }).code).toBe(
			COMMENT_SUGGESTION_ERROR_CODES.TIMEOUT,
		);

		// Upstream error -> 502
		suggesterOptions = { failWith: "failed" };
		const failedRes = await postJson(
			"/api/grading/att-ielts-1/suggest-comment",
			{},
		);
		expect(failedRes.status).toBe(502);
		expect(((await failedRes.json()) as { code: string }).code).toBe(
			COMMENT_SUGGESTION_ERROR_CODES.FAILED,
		);
	});
});
