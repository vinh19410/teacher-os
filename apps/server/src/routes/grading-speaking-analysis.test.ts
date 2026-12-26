import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	SPEAKING_ANALYSIS_ERROR_CODES,
	SPEAKING_GRAMMAR_ISSUES_MAX,
	SPEAKING_IDEA_SUGGESTIONS_MAX,
	SPEAKING_STT_MAX_BYTES,
	type TeacherSubmission,
} from "@teacher-os/api/contracts";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { beforeEach, describe, expect, test } from "vitest";
import {
	buildApp,
	type Db,
	type MediaByteRange,
	type MediaStore,
} from "../app";
import {
	createFakeSpeakingAnalyzer,
	FAKE_SPEAKING_TRANSCRIPT,
	type FakeSpeakingAnalyzerOptions,
} from "../lib/speaking-analysis/fake-analyzer";
import { SPEAKING_ANALYSIS_AUDIO_MAX_BYTES } from "../lib/speaking-analysis/media";
import { createSpeakingAnalysisRateLimiter } from "../lib/speaking-analysis/rate-limit";
import {
	minimalVideoMp4WithAacBytes,
	minimalVideoMp4WithoutAudioBytes,
	mp3Bytes,
} from "../lib/test-media-fixtures";
import type { SessionUser } from "../session";

const TEACHER_ORIGIN = "http://localhost:8001";
const STUDENT_ORIGIN = "http://localhost:8003";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

let db: Db;
let fakeNowMs: number;
let analyzerEnabled: boolean;
let fakeAnalyzerOpts: FakeSpeakingAnalyzerOptions;
let fakeAnalyzer: ReturnType<typeof createFakeSpeakingAnalyzer>;
let backgroundTasks: Promise<unknown>[];
let retryCooldownMs: number;

function createMemoryMediaStore() {
	const objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
	const store: MediaStore = {
		async put(key, body, { contentType }) {
			const bytes = new Uint8Array(await new Response(body).arrayBuffer());
			objects.set(key, { bytes, contentType });
		},
		async head(key) {
			const obj = objects.get(key);
			if (!obj) return null;
			return { contentType: obj.contentType, size: obj.bytes.byteLength };
		},
		async get(key, range?: MediaByteRange) {
			const obj = objects.get(key);
			if (!obj) return null;
			const validRange =
				range &&
				Number.isInteger(range.offset) &&
				Number.isInteger(range.length) &&
				range.offset >= 0 &&
				range.length > 0 &&
				range.offset < obj.bytes.byteLength
					? {
							offset: range.offset,
							length: Math.min(
								range.length,
								obj.bytes.byteLength - range.offset,
							),
						}
					: undefined;
			const slice = validRange
				? obj.bytes.subarray(
						validRange.offset,
						validRange.offset + validRange.length,
					)
				: obj.bytes;
			return {
				body: new Response(slice).body as ReadableStream<Uint8Array>,
				contentType: obj.contentType,
				size: obj.bytes.byteLength,
				...(validRange ? { range: validRange } : {}),
			};
		},
		async delete(key) {
			objects.delete(key);
		},
	};
	return { store, objects };
}

async function putSampleMedia(
	store: MediaStore,
	key: string,
	bytes: Uint8Array,
	contentType = "audio/mpeg",
) {
	await store.put(
		key,
		new ReadableStream<Uint8Array>({
			start(c) {
				c.enqueue(bytes);
				c.close();
			},
		}),
		{ contentType, size: bytes.byteLength },
	);
}

let memoryStore: ReturnType<typeof createMemoryMediaStore>;

async function flushBackground() {
	while (backgroundTasks.length > 0) {
		const batch = backgroundTasks.splice(0, backgroundTasks.length);
		await Promise.all(batch);
	}
}

const sessionFor = async (headers: Headers): Promise<SessionUser | null> => {
	const who = headers.get("x-test-user");
	if (who === "teacher-1") {
		return { userId: "u-teacher-1", userName: "Cô Lan", role: "teacher" };
	}
	if (who === "ta-1") {
		return { userId: "u-ta-1", userName: "TA Tuấn", role: "teacher" };
	}
	if (who === "other-org") {
		return { userId: "u-other", userName: "GV Org 2", role: "teacher" };
	}
	if (who === "student-1") {
		return {
			userId: "u-stu-1",
			userName: "Học viên Minh",
			email: "minh@test.local",
			emailVerified: true,
			role: "student",
		};
	}
	return null;
};

function createTestApp() {
	fakeAnalyzer = createFakeSpeakingAnalyzer(fakeAnalyzerOpts);
	return buildApp({
		getDb: () => db,
		corsOrigin: [TEACHER_ORIGIN, STUDENT_ORIGIN],
		getSessionUser: sessionFor,
		authHandler: () => new Response("not used", { status: 404 }),
		getMediaStore: () => memoryStore.store,
		getSpeakingTranscriptAnalyzer: () =>
			analyzerEnabled ? fakeAnalyzer : undefined,
		speakingAnalysisRateLimiter: createSpeakingAnalysisRateLimiter({
			now: () => fakeNowMs,
		}),
		speakingAnalysisRetryCooldownMs: retryCooldownMs,
		runInBackground: (promise) => {
			backgroundTasks.push(promise);
		},
		now: () => new Date(fakeNowMs),
	});
}

async function seedBaseData() {
	const now = new Date(fakeNowMs);
	await db.insert(schema.organization).values([
		{ id: "org-1", name: "Center 1", createdAt: now },
		{ id: "org-2", name: "Center 2", createdAt: now },
	]);
	await db.insert(schema.user).values([
		{
			id: "u-teacher-1",
			name: "Cô Lan",
			email: "lan@test.local",
			emailVerified: true,
			role: "teacher",
			createdAt: now,
			updatedAt: now,
		},
		{
			id: "u-ta-1",
			name: "TA Tuấn",
			email: "tuan@test.local",
			emailVerified: true,
			role: "teacher",
			createdAt: now,
			updatedAt: now,
		},
		{
			id: "u-other",
			name: "GV Org 2",
			email: "other@test.local",
			emailVerified: true,
			role: "teacher",
			createdAt: now,
			updatedAt: now,
		},
	]);
	await db.insert(schema.membership).values([
		{
			id: "mem-t1",
			orgId: "org-1",
			userId: "u-teacher-1",
			role: "teacher",
			createdAt: now,
		},
		{
			id: "mem-ta1",
			orgId: "org-1",
			userId: "u-ta-1",
			role: "ta",
			createdAt: now,
		},
		{
			id: "mem-other",
			orgId: "org-2",
			userId: "u-other",
			role: "teacher",
			createdAt: now,
		},
	]);
	await db.insert(schema.student).values({
		id: "stu-1",
		orgId: "org-1",
		name: "Học viên Minh",
		email: "minh@test.local",
		phone: "0901112223",
		createdAt: now,
	});
	await db.insert(schema.classTable).values({
		id: "cls-1",
		orgId: "org-1",
		name: "IELTS Speaking 6.5",
		type: "ielts",
		status: "active",
		createdAt: now,
	});
	await db.insert(schema.enrollment).values({
		id: "enr-1",
		orgId: "org-1",
		classId: "cls-1",
		studentId: "stu-1",
		status: "active",
		createdAt: now,
	});
	await db.insert(schema.assignmentPrompt).values([
		{
			id: "prm-spk",
			orgId: "org-1",
			task: "part2",
			genre: "cue-card",
			skill: "speaking",
			part: "part2",
			type: "speaking",
			title: "Free Time Activities",
			band: "6.5",
			source: "Internal",
			prompt: "<p>Describe what you like doing in your free time.</p>",
			intro: "",
			passage: "",
			transcript: "",
			cueTopic: "Free time activities",
			cuePoints: "What you do; Who you do it with",
			audioName: "",
			imageUrl: "",
			questions: "[]",
			optionBank: "[]",
			note: "",
			status: "ready",
			createdAt: now,
		},
		{
			id: "prm-wrt",
			orgId: "org-1",
			task: "task2",
			genre: "opinion",
			skill: "writing",
			part: "task2",
			type: "opinion",
			title: "Writing Task 2",
			band: "6.5",
			source: "Internal",
			prompt: "<p>Write an essay.</p>",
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
			status: "ready",
			createdAt: now,
		},
	]);
	await db.insert(schema.classAssignment).values([
		{
			id: "ca-spk",
			orgId: "org-1",
			classId: "cls-1",
			promptId: "prm-spk",
			title: "Speaking HW",
			due: "2026-12-30",
			createdAt: now,
		},
		{
			id: "ca-wrt",
			orgId: "org-1",
			classId: "cls-1",
			promptId: "prm-wrt",
			title: "Writing HW",
			due: "2026-12-30",
			createdAt: now,
		},
	]);
	await db.insert(schema.classAssignmentTarget).values([
		{
			id: "cat-spk",
			orgId: "org-1",
			assignmentId: "ca-spk",
			studentId: "stu-1",
		},
		{
			id: "cat-wrt",
			orgId: "org-1",
			assignmentId: "ca-wrt",
			studentId: "stu-1",
		},
	]);
	await db.insert(schema.assignmentTest).values({
		id: "test-prac-spk",
		orgId: "org-1",
		title: "Practice Speaking Full",
		description: "",
		skill: "speaking",
		status: "ready",
		createdAt: now,
		updatedAt: now,
	});
	await db.insert(schema.assignmentTestPart).values({
		id: "tp-spk-1",
		testId: "test-prac-spk",
		promptId: "prm-spk",
		part: "part2",
		position: 1,
	});
}

function studentReq(
	app: ReturnType<typeof buildApp>,
	method: "GET" | "POST" | "PUT",
	path: string,
	init?: { body?: BodyInit; headers?: Record<string, string> },
) {
	return app.request(path, {
		method,
		headers: {
			Origin: STUDENT_ORIGIN,
			"x-test-user": "student-1",
			...(method === "POST" ? { "Content-Type": "application/json" } : {}),
			...init?.headers,
		},
		body: init?.body,
	});
}

function teacherReq(
	app: ReturnType<typeof buildApp>,
	method: "GET" | "POST" | "PATCH" | "DELETE",
	path: string,
	options?: { user?: string; body?: unknown; headers?: Record<string, string> },
) {
	return app.request(path, {
		method,
		headers: {
			Origin: TEACHER_ORIGIN,
			"x-test-user": options?.user ?? "teacher-1",
			...(options?.body !== undefined
				? { "Content-Type": "application/json" }
				: {}),
			...options?.headers,
		},
		body:
			options?.body !== undefined ? JSON.stringify(options.body) : undefined,
	});
}

beforeEach(async () => {
	fakeNowMs = Date.parse("2026-12-14T10:00:00.000Z");
	analyzerEnabled = true;
	fakeAnalyzerOpts = {};
	retryCooldownMs = 30_000;
	backgroundTasks = [];
	memoryStore = createMemoryMediaStore();
	const client = createClient({ url: ":memory:" });
	db = drizzle(client, { schema }) as unknown as Db;
	await migrateTestDb(db as never, { migrationsFolder: MIGRATIONS_DIR });
	await seedBaseData();
});

describe("Speaking Transcript Analysis API integration", () => {
	test("auto-trigger khi học viên nộp Speaking (assignment & practice), double-submit idempotent, không tạo cho Writing hoặc khi thiếu OPENAI_API_KEY, và BR-001 zero student leak", async () => {
		const app = createTestApp();

		// 1. Start + upload + submit Speaking assignment
		const startAssign = await studentReq(
			app,
			"POST",
			"/api/student/assignments/ca-spk/quiz/start",
			{ body: "{}" },
		);
		expect(startAssign.status).toBe(201);
		const { attemptId: assignAttemptId } = (await startAssign.json()) as {
			attemptId: string;
		};

		const mp3 = mp3Bytes(128);
		const putRes = await studentReq(
			app,
			"PUT",
			`/api/student/attempts/${assignAttemptId}/media`,
			{
				headers: {
					"Content-Type": "audio/mpeg",
					"Content-Length": String(mp3.byteLength),
					"X-File-Name": "bai-noi.mp3",
				},
				body: mp3,
			},
		);
		expect(putRes.status).toBe(200);

		const submitRes = await studentReq(
			app,
			"POST",
			`/api/student/attempts/${assignAttemptId}/submit`,
			{ body: "{}" },
		);
		expect(submitRes.status).toBe(200);
		// Double-submit idempotent
		const submit2Res = await studentReq(
			app,
			"POST",
			`/api/student/attempts/${assignAttemptId}/submit`,
			{ body: "{}" },
		);
		expect(submit2Res.status).toBe(200);

		await flushBackground();

		// Teacher GET finalizes to ready
		const gradingGet = await teacherReq(
			app,
			"GET",
			`/api/grading/${assignAttemptId}`,
		);
		expect(gradingGet.status).toBe(200);
		const gradingBody = (await gradingGet.json()) as TeacherSubmission;
		expect(gradingBody.speakingAnalysis?.status).toBe("ready");
		expect(gradingBody.speakingAnalysis?.transcript).toBe(
			FAKE_SPEAKING_TRANSCRIPT,
		);
		expect(gradingBody.speakingAnalysis?.grammarIssues.length).toBeGreaterThan(
			0,
		);
		expect(
			gradingBody.speakingAnalysis?.ideaSuggestions.length,
		).toBeGreaterThan(0);

		// Teacher thêm ghi chú tay trước khi test BR-001
		const teacherNoteText = "Ghi chú riêng của GV về câu mở đầu";
		const patchRes = await teacherReq(
			app,
			"PATCH",
			`/api/grading/${assignAttemptId}/speaking-analysis`,
			{
				body: {
					ideaSuggestions: [
						...gradingBody.speakingAnalysis!.ideaSuggestions,
						{
							id: "i-teacher-secret",
							category: "expand",
							title: teacherNoteText,
							currentGap: "",
							suggestion: "Nêu cảm xúc cá nhân nhiều hơn.",
							samplePhrase: "It really energizes me.",
							targetQuote: null,
							start: null,
							end: null,
							source: "teacher",
						},
					],
				},
			},
		);
		expect(patchRes.status).toBe(200);

		// BR-001 TRƯỚC KHI CHẤM: Student GET summary & detail không bao giờ lộ transcript/analysis/teacher note
		for (const studentPath of [
			`/api/student/attempts/${assignAttemptId}`,
			`/api/student/attempts/${assignAttemptId}/detail`,
		]) {
			const sRes = await studentReq(app, "GET", studentPath);
			expect(sRes.status).toBe(200);
			const text = await sRes.text();
			for (const forbidden of [
				"speakingAnalysis",
				"speaking_transcript_analysis",
				"grammarIssues",
				"ideaSuggestions",
				FAKE_SPEAKING_TRANSCRIPT,
				teacherNoteText,
			]) {
				expect(text).not.toContain(forbidden);
			}
		}

		// Publish grade -> BR-001 SAU KHI CHẤM vẫn giữ tuyệt đối 0 leak
		const pubRes = await teacherReq(
			app,
			"POST",
			`/api/grading/${assignAttemptId}/grade`,
			{
				body: {
					scores: { fluency: 7, lexical: 6.5, grammar: 6.5, pronunciation: 7 },
					feedback: "Nhận xét chính thức gửi học viên.",
				},
			},
		);
		expect(pubRes.status).toBe(200);
		for (const studentPath of [
			`/api/student/attempts/${assignAttemptId}`,
			`/api/student/attempts/${assignAttemptId}/detail`,
		]) {
			const sRes = await studentReq(app, "GET", studentPath);
			expect(sRes.status).toBe(200);
			const text = await sRes.text();
			expect(text).toContain("Nhận xét chính thức gửi học viên.");
			for (const forbidden of [
				"speakingAnalysis",
				"grammarIssues",
				"ideaSuggestions",
				FAKE_SPEAKING_TRANSCRIPT,
				teacherNoteText,
			]) {
				expect(text).not.toContain(forbidden);
			}
		}

		// 2. Speaking practice submit cũng auto-trigger
		const startPrac = await studentReq(
			app,
			"POST",
			"/api/student/practice/test-prac-spk/attempts",
			{ body: "{}" },
		);
		expect(startPrac.status).toBe(201);
		const { attemptId: pracAttemptId } = (await startPrac.json()) as {
			attemptId: string;
		};
		await studentReq(
			app,
			"PUT",
			`/api/student/attempts/${pracAttemptId}/media`,
			{
				headers: {
					"Content-Type": "audio/mpeg",
					"Content-Length": String(mp3.byteLength),
					"X-File-Name": "practice.mp3",
				},
				body: mp3,
			},
		);
		const subPrac = await studentReq(
			app,
			"POST",
			`/api/student/attempts/${pracAttemptId}/submit`,
			{ body: "{}" },
		);
		expect(subPrac.status).toBe(200);
		await flushBackground();
		const pracGet = await teacherReq(
			app,
			"GET",
			`/api/grading/${pracAttemptId}`,
		);
		const pracBody = (await pracGet.json()) as TeacherSubmission;
		expect(pracBody.speakingAnalysis?.status).toBe("ready");

		// 3. Writing submit KHÔNG tạo speakingAnalysis & GET Writing không có key speakingAnalysis
		const startWrt = await studentReq(
			app,
			"POST",
			"/api/student/assignments/ca-wrt/quiz/start",
			{ body: "{}" },
		);
		const { attemptId: wrtAttemptId } = (await startWrt.json()) as {
			attemptId: string;
		};
		await studentReq(
			app,
			"POST",
			`/api/student/attempts/${wrtAttemptId}/submit`,
			{
				body: "{}",
			},
		);
		await flushBackground();
		const wrtGet = await teacherReq(app, "GET", `/api/grading/${wrtAttemptId}`);
		const wrtBody = (await wrtGet.json()) as Record<string, unknown>;
		expect("speakingAnalysis" in wrtBody).toBe(false);
	});

	async function insertSubmittedSpeakingAttempt(
		id: string,
		overrides?: Partial<typeof schema.quizAttempt.$inferInsert>,
	) {
		const now = new Date(fakeNowMs);
		const assignmentId = `ca-${id}`;
		await db.insert(schema.classAssignment).values({
			id: assignmentId,
			orgId: "org-1",
			classId: "cls-1",
			promptId: "prm-spk",
			title: `Speaking HW ${id}`,
			due: "2026-12-30",
			createdAt: now,
		});
		await db.insert(schema.quizAttempt).values({
			id,
			orgId: "org-1",
			assignmentId,
			studentId: "stu-1",
			mode: "assignment",
			status: "submitted",
			questionsSnapshot: "[]",
			answers: "{}",
			essay: "",
			mediaKey: `speaking/${id}.mp3`,
			mediaName: `${id}.mp3`,
			mediaType: "audio/mpeg",
			mediaSize: 128,
			startedAt: now,
			submittedAt: now,
			...overrides,
		});
	}

	test("submit khi thiếu OPENAI_API_KEY không ghi DB rác; GET bài chưa chốt trả DISABLED tổng hợp; GET bài lịch sử đã chốt không auto-trigger; in-flight sau publish vẫn finalize", async () => {
		const now = new Date(fakeNowMs);
		await insertSubmittedSpeakingAttempt("att-ungraded-legacy", {
			mediaKey: "speaking/legacy.mp3",
			mediaName: "legacy.mp3",
			gradedAt: null,
		});
		await insertSubmittedSpeakingAttempt("att-historical-published", {
			mediaKey: "speaking/published.mp3",
			mediaName: "published.mp3",
			gradeScores: { fluency: 7, lexical: 7, grammar: 7, pronunciation: 7 },
			gradeScale: "ielts",
			gradeFeedback: "Điểm cũ",
			gradedAt: now,
		});
		await insertSubmittedSpeakingAttempt("att-inflight-after-publish", {
			mediaKey: "speaking/inflight.mp3",
			mediaName: "inflight.mp3",
			gradeScores: { fluency: 6, lexical: 6, grammar: 6, pronunciation: 6 },
			gradeScale: "ielts",
			gradeFeedback: "Chốt sớm",
			gradedAt: now,
		});

		// Case A: thiếu OPENAI_API_KEY
		analyzerEnabled = false;
		let app = createTestApp();

		// Student submit khi disabled -> 0 DB row
		const mp3 = mp3Bytes(128);
		const sStart = await studentReq(
			app,
			"POST",
			"/api/student/practice/test-prac-spk/attempts",
			{ body: "{}" },
		);
		const { attemptId: sAttemptId } = (await sStart.json()) as {
			attemptId: string;
		};
		await studentReq(app, "PUT", `/api/student/attempts/${sAttemptId}/media`, {
			headers: {
				"Content-Type": "audio/mpeg",
				"Content-Length": String(mp3.byteLength),
				"X-File-Name": "disabled.mp3",
			},
			body: mp3,
		});
		await studentReq(
			app,
			"POST",
			`/api/student/attempts/${sAttemptId}/submit`,
			{
				body: "{}",
			},
		);
		expect(
			await db.select().from(schema.speakingTranscriptAnalysis),
		).toHaveLength(0);

		// GET bài chưa chốt khi disabled -> synthetic DISABLED view, 0 DB insert
		const disabledGet = await teacherReq(
			app,
			"GET",
			"/api/grading/att-ungraded-legacy",
		);
		expect(disabledGet.status).toBe(200);
		const disabledBody = (await disabledGet.json()) as TeacherSubmission;
		expect(disabledBody.speakingAnalysis?.status).toBe("failed");
		expect(disabledBody.speakingAnalysis?.errorCode).toBe(
			SPEAKING_ANALYSIS_ERROR_CODES.DISABLED,
		);
		expect(
			await db.select().from(schema.speakingTranscriptAnalysis),
		).toHaveLength(0);

		// Case B: bật analyzer
		analyzerEnabled = true;
		await putSampleMedia(memoryStore.store, "speaking/legacy.mp3", mp3);
		await putSampleMedia(memoryStore.store, "speaking/inflight.mp3", mp3);
		app = createTestApp();

		// Bài lịch sử đã chốt không auto-trigger
		const histGet = await teacherReq(
			app,
			"GET",
			"/api/grading/att-historical-published",
		);
		expect(histGet.status).toBe(200);
		const histBody = (await histGet.json()) as TeacherSubmission;
		expect(histBody.speakingAnalysis).toBeNull();
		const rowsAfterHist = await db
			.select()
			.from(schema.speakingTranscriptAnalysis)
			.where(
				eq(
					schema.speakingTranscriptAnalysis.attemptId,
					"att-historical-published",
				),
			);
		expect(rowsAfterHist).toHaveLength(0);

		// Bài cũ chưa chốt -> lazy trigger + Cache-Control: no-store khi processing -> background -> ready
		const lazyGet = await teacherReq(
			app,
			"GET",
			"/api/grading/att-ungraded-legacy",
		);
		expect(lazyGet.status).toBe(200);
		expect(lazyGet.headers.get("Cache-Control")).toBe("no-store");
		const lazyBody = (await lazyGet.json()) as TeacherSubmission;
		expect(lazyBody.speakingAnalysis?.status).toBe("processing");
		await flushBackground();
		const lazyGet2 = await teacherReq(
			app,
			"GET",
			"/api/grading/att-ungraded-legacy",
		);
		expect(
			((await lazyGet2.json()) as TeacherSubmission).speakingAnalysis?.status,
		).toBe("ready");

		// Bài đã có row in-flight sau khi publish -> vẫn finalize nốt nhưng không đụng grade_*
		const jobId = await fakeAnalyzer.startAnalysis({
			gradingScale: "ielts",
			title: "Free Time",
			part: "part2",
			promptParts: [],
			transcript: FAKE_SPEAKING_TRANSCRIPT,
		});
		await db.insert(schema.speakingTranscriptAnalysis).values({
			attemptId: "att-inflight-after-publish",
			orgId: "org-1",
			mediaKey: "speaking/inflight.mp3",
			status: "transcribed",
			transcript: FAKE_SPEAKING_TRANSCRIPT,
			wordCount: 27,
			aiResponseId: jobId,
			startedAt: now,
			updatedAt: now,
		});
		const inflightGet = await teacherReq(
			app,
			"GET",
			"/api/grading/att-inflight-after-publish",
		);
		const inflightBody = (await inflightGet.json()) as TeacherSubmission;
		expect(inflightBody.speakingAnalysis?.status).toBe("ready");
		expect(inflightBody.grade?.feedback).toBe("Chốt sớm");
	});

	test("validation POST/PATCH, lock 409 sau publish, ai_grading_draft.version không bị đụng, overlap rules, cooldown/429 & RBAC/IDOR", async () => {
		const now = new Date(fakeNowMs);
		const enjoyGoStart = FAKE_SPEAKING_TRANSCRIPT.indexOf("enjoy go");
		const enjoyGoEnd = enjoyGoStart + "enjoy go".length;
		const goToStart = FAKE_SPEAKING_TRANSCRIPT.indexOf("go to");
		const goToEnd = goToStart + "go to".length;
		await insertSubmittedSpeakingAttempt("att-spk-edit", {
			mediaKey: "speaking/edit.mp3",
			mediaName: "edit.mp3",
		});
		await db.insert(schema.aiGradingDraft).values({
			attemptId: "att-spk-edit",
			orgId: "org-1",
			skill: "speaking",
			status: "ai_drafted",
			aiScores: { fluency: 6.5, lexical: 6.5, grammar: 6, pronunciation: 6.5 },
			aiFeedback: "AI draft feedback",
			reviewedFeedback: "",
			gradingMode: "standard",
			creditCost: 1,
			version: 3,
			retryCount: 0,
			startedAt: now,
			draftedAt: now,
		});
		await db.insert(schema.speakingTranscriptAnalysis).values({
			attemptId: "att-spk-edit",
			orgId: "org-1",
			mediaKey: "speaking/edit.mp3",
			status: "ready",
			transcript: FAKE_SPEAKING_TRANSCRIPT,
			wordCount: 27,
			grammarIssuesJson: JSON.stringify([
				{
					id: "g-ai-1",
					category: "grammar",
					quote: "enjoy go",
					start: enjoyGoStart,
					end: enjoyGoEnd,
					correction: "enjoy going",
					explanation: "V-ing",
					source: "ai",
				},
			]),
			ideaSuggestionsJson: JSON.stringify([]),
			startedAt: new Date(fakeNowMs - 60_000),
			completedAt: new Date(fakeNowMs - 55_000),
			updatedAt: new Date(fakeNowMs - 55_000),
		});

		const app = createTestApp();

		// TA được GET, PATCH và POST speaking-analysis (canReviewGrade), nhưng bị 403 ở POST /grade
		const taGet = await teacherReq(app, "GET", "/api/grading/att-spk-edit", {
			user: "ta-1",
		});
		expect(taGet.status).toBe(200);

		// Cross-type overlap (idea phủ lên span "enjoy go to the" chứa "enjoy go" của grammar) -> 200 OK
		const crossOverlapIdx = FAKE_SPEAKING_TRANSCRIPT.indexOf("enjoy go to the");
		const taPatch = await teacherReq(
			app,
			"PATCH",
			"/api/grading/att-spk-edit/speaking-analysis",
			{
				user: "ta-1",
				body: {
					grammarIssues: [
						{
							id: "g-t-1",
							category: "grammar",
							quote: "enjoy go",
							start: enjoyGoStart,
							end: enjoyGoEnd,
							correction: "enjoy going",
							explanation: "Sửa theo TA",
							source: "teacher",
						},
					],
					ideaSuggestions: [
						{
							id: "i-t-1",
							category: "expand",
							title: "Chi tiết địa điểm",
							currentGap: "",
							suggestion: "Nêu tên quán cà phê yêu thích.",
							samplePhrase: "My go-to spot is a cozy cafe.",
							targetQuote: "enjoy go to the",
							start: crossOverlapIdx,
							end: crossOverlapIdx + "enjoy go to the".length,
							source: "teacher",
						},
					],
				},
			},
		);
		expect(taPatch.status).toBe(200);

		const taPublish = await teacherReq(
			app,
			"POST",
			"/api/grading/att-spk-edit/grade",
			{
				user: "ta-1",
				body: {
					scores: { fluency: 7, lexical: 7, grammar: 7, pronunciation: 7 },
					feedback: "TA không được chốt",
				},
			},
		);
		expect(taPublish.status).toBe(403);

		// Same-type overlap -> 409 OVERLAP
		const sameOverlapRes = await teacherReq(
			app,
			"PATCH",
			"/api/grading/att-spk-edit/speaking-analysis",
			{
				body: {
					grammarIssues: [
						{
							id: "g-t-1",
							category: "grammar",
							quote: "enjoy go",
							start: enjoyGoStart,
							end: enjoyGoEnd,
							correction: "enjoy going",
							explanation: "A",
							source: "teacher",
						},
						{
							id: "g-t-2",
							category: "grammar",
							quote: "go to",
							start: goToStart,
							end: goToEnd,
							correction: "going to",
							explanation: "B",
							source: "teacher",
						},
					],
				},
			},
		);
		expect(sameOverlapRes.status).toBe(409);
		expect(((await sameOverlapRes.json()) as { code: string }).code).toBe(
			"OVERLAP",
		);

		// Invalid span -> 400 INVALID_SPAN
		const badSpanRes = await teacherReq(
			app,
			"PATCH",
			"/api/grading/att-spk-edit/speaking-analysis",
			{
				body: {
					grammarIssues: [
						{
							id: "g-bad",
							category: "grammar",
							quote: "enjoy go",
							start: 0,
							end: 8,
							correction: "enjoy going",
							explanation: "",
							source: "teacher",
						},
					],
				},
			},
		);
		expect(badSpanRes.status).toBe(400);
		expect(((await badSpanRes.json()) as { code: string }).code).toBe(
			"INVALID_SPAN",
		);

		// Quá giới hạn array -> 400
		const tooManyRes = await teacherReq(
			app,
			"PATCH",
			"/api/grading/att-spk-edit/speaking-analysis",
			{
				body: {
					ideaSuggestions: Array.from(
						{ length: SPEAKING_IDEA_SUGGESTIONS_MAX + 1 },
						(_, i) => ({
							id: `i-${i}`,
							category: "expand",
							title: `Idea ${i}`,
							currentGap: "",
							suggestion: "Expand.",
							samplePhrase: "",
							targetQuote: null,
							start: null,
							end: null,
							source: "teacher",
						}),
					),
					grammarIssues: Array.from(
						{ length: SPEAKING_GRAMMAR_ISSUES_MAX },
						(_, i) => ({
							id: `g-${i}`,
							category: "grammar",
							quote: "go",
							start: null,
							end: null,
							correction: "going",
							explanation: "ok",
							source: "teacher",
						}),
					),
				},
			},
		);
		expect(tooManyRes.status).toBe(400);

		// POST reanalyze: lần 1 -> 202 & bảo toàn ghi chú teacher; lần 2 trong 30s -> 429 cooldown
		await putSampleMedia(memoryStore.store, "speaking/edit.mp3", mp3Bytes(64));
		const reanalyze1 = await teacherReq(
			app,
			"POST",
			"/api/grading/att-spk-edit/speaking-analysis",
			{ user: "ta-1", body: { mode: "reanalyze" } },
		);
		expect(reanalyze1.status).toBe(202);
		await flushBackground();
		// Finalize before next POST
		const finalized = await teacherReq(app, "GET", "/api/grading/att-spk-edit");
		const finalizedBody = (await finalized.json()) as TeacherSubmission;
		expect(finalizedBody.speakingAnalysis?.status).toBe("ready");
		expect(
			finalizedBody.speakingAnalysis?.grammarIssues.some(
				(g) => g.id === "g-t-1" && g.source === "teacher",
			),
		).toBe(true);
		expect(
			finalizedBody.speakingAnalysis?.ideaSuggestions.some(
				(i) => i.id === "i-t-1" && i.source === "teacher",
			),
		).toBe(true);

		const reanalyzeCooldown = await teacherReq(
			app,
			"POST",
			"/api/grading/att-spk-edit/speaking-analysis",
			{ body: { mode: "reanalyze" } },
		);
		expect(reanalyzeCooldown.status).toBe(429);
		expect(
			Number(reanalyzeCooldown.headers.get("Retry-After")),
		).toBeGreaterThan(0);

		// Isolation: ai_grading_draft.version vẫn giữ nguyên là 3!
		const [draftAfter] = await db
			.select()
			.from(schema.aiGradingDraft)
			.where(eq(schema.aiGradingDraft.attemptId, "att-spk-edit"));
		expect(draftAfter?.version).toBe(3);

		// IDOR & Student role check
		expect(
			(
				await teacherReq(app, "GET", "/api/grading/att-spk-edit", {
					user: "other-org",
				})
			).status,
		).toBe(404);
		expect(
			(
				await teacherReq(
					app,
					"POST",
					"/api/grading/att-spk-edit/speaking-analysis",
					{
						user: "student-1",
						body: { mode: "reanalyze" },
					},
				)
			).status,
		).toBe(403);

		// Chốt điểm (publish) -> POST & PATCH speaking-analysis trả 409 SPEAKING_ANALYSIS_LOCKED
		const publishRes = await teacherReq(
			app,
			"POST",
			"/api/grading/att-spk-edit/grade",
			{
				body: {
					scores: { fluency: 7, lexical: 6.5, grammar: 6.5, pronunciation: 7 },
					feedback: "Đã chốt điểm",
					version: 3,
				},
			},
		);
		expect(publishRes.status).toBe(200);

		fakeNowMs += 31_000;
		const lockedPost = await teacherReq(
			app,
			"POST",
			"/api/grading/att-spk-edit/speaking-analysis",
			{ body: { mode: "reanalyze" } },
		);
		expect(lockedPost.status).toBe(409);
		expect(((await lockedPost.json()) as { code: string }).code).toBe(
			SPEAKING_ANALYSIS_ERROR_CODES.LOCKED,
		);

		const lockedPatch = await teacherReq(
			app,
			"PATCH",
			"/api/grading/att-spk-edit/speaking-analysis",
			{ body: { grammarIssues: [] } },
		);
		expect(lockedPatch.status).toBe(409);
		expect(((await lockedPatch.json()) as { code: string }).code).toBe(
			SPEAKING_ANALYSIS_ERROR_CODES.LOCKED,
		);

		// Tắt analyzer trên POST (với bài chưa publish khác) -> 503 DISABLED
		analyzerEnabled = false;
		await insertSubmittedSpeakingAttempt("att-unlocked-503", {
			mediaKey: "speaking/503.mp3",
			mediaName: "503.mp3",
		});
		const disabledPost = await teacherReq(
			app,
			"POST",
			"/api/grading/att-unlocked-503/speaking-analysis",
			{ body: { mode: "full" } },
		);
		expect(disabledPost.status).toBe(503);
		expect(((await disabledPost.json()) as { code: string }).code).toBe(
			SPEAKING_ANALYSIS_ERROR_CODES.DISABLED,
		);
	});

	test("edge cases trên API: audio > 25MB -> MEDIA_TOO_LARGE, .mov hỏng -> AUDIO_EXTRACT_FAILED, < 15 từ -> ready không qua LLM, LLM lỗi giữ nguyên transcript", async () => {
		const mp3 = mp3Bytes(128);
		await putSampleMedia(memoryStore.store, "speaking/short.mp3", mp3);
		const corruptMov = new TextEncoder().encode("corrupt mov header bytes");
		await putSampleMedia(
			memoryStore.store,
			"speaking/clip.mov",
			corruptMov,
			"video/quicktime",
		);

		await insertSubmittedSpeakingAttempt("att-big", {
			mediaKey: "speaking/big.mp3",
			mediaType: "audio/mpeg",
			mediaSize: SPEAKING_ANALYSIS_AUDIO_MAX_BYTES + 10,
		});
		await insertSubmittedSpeakingAttempt("att-mov", {
			mediaKey: "speaking/clip.mov",
			mediaType: "video/quicktime",
			mediaSize: corruptMov.byteLength,
		});
		await insertSubmittedSpeakingAttempt("att-short", {
			mediaKey: "speaking/short.mp3",
			mediaType: "audio/mpeg",
			mediaSize: mp3.byteLength,
		});

		let app = createTestApp();

		await teacherReq(app, "GET", "/api/grading/att-big");
		await teacherReq(app, "GET", "/api/grading/att-mov");
		await flushBackground();

		const bigAfter = (await (
			await teacherReq(app, "GET", "/api/grading/att-big")
		).json()) as TeacherSubmission;
		expect(bigAfter.speakingAnalysis?.status).toBe("failed");
		expect(bigAfter.speakingAnalysis?.errorCode).toBe(
			SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_TOO_LARGE,
		);

		const movAfter = (await (
			await teacherReq(app, "GET", "/api/grading/att-mov")
		).json()) as TeacherSubmission;
		expect(movAfter.speakingAnalysis?.status).toBe("failed");
		expect(movAfter.speakingAnalysis?.errorCode).toBe(
			SPEAKING_ANALYSIS_ERROR_CODES.AUDIO_EXTRACT_FAILED,
		);

		// < 15 từ
		fakeAnalyzerOpts = { transcript: "Yes I like coffee." };
		app = createTestApp();
		await teacherReq(app, "GET", "/api/grading/att-short");
		await flushBackground();
		const shortAfter = (await (
			await teacherReq(app, "GET", "/api/grading/att-short")
		).json()) as TeacherSubmission;
		expect(shortAfter.speakingAnalysis?.status).toBe("ready");
		expect(shortAfter.speakingAnalysis?.wordCount).toBe(4);
		expect(shortAfter.speakingAnalysis?.grammarIssues).toEqual([]);

		// LLM fail sau STT -> vẫn giữ nguyên transcript
		await insertSubmittedSpeakingAttempt("att-llm-fail", {
			mediaKey: "speaking/short.mp3",
			mediaType: "audio/mpeg",
			mediaSize: mp3.byteLength,
		});
		fakeAnalyzerOpts = { failPoll: true };
		app = createTestApp();
		await teacherReq(app, "GET", "/api/grading/att-llm-fail");
		await flushBackground();
		const failAfter = (await (
			await teacherReq(app, "GET", "/api/grading/att-llm-fail")
		).json()) as TeacherSubmission;
		expect(failAfter.speakingAnalysis?.status).toBe("failed");
		expect(failAfter.speakingAnalysis?.transcript).toBe(
			FAKE_SPEAKING_TRANSCRIPT,
		);
		expect(failAfter.speakingAnalysis?.wordCount).toBe(27);
	});

	test("auto-recovery bài video cũ (MEDIA_TOO_LARGE / UNSUPPORTED_MEDIA) khi GV mở bài: tách audio, giữ ai_grading_draft.version, BR-001 zero student leak", async () => {
		const now = new Date(fakeNowMs);
		const uploadedAt = new Date("2026-12-09T09:30:00.000Z");

		// 1. Legacy video/mp4 từng lỗi MEDIA_TOO_LARGE + có sẵn ai_grading_draft version=3
		const mp4OldKey = "speaking/legacy-mp4.mp4";
		const mp4Bytes = minimalVideoMp4WithAacBytes({ videoPayloadSize: 2048 });
		await putSampleMedia(memoryStore.store, mp4OldKey, mp4Bytes, "video/mp4");
		await insertSubmittedSpeakingAttempt("att-legacy-mp4", {
			mediaKey: mp4OldKey,
			mediaName: "bai-noi.mp4",
			mediaType: "video/mp4",
			mediaSize: SPEAKING_ANALYSIS_AUDIO_MAX_BYTES + 100, // giả lập metadata > 25MB
			mediaUploadedAt: uploadedAt,
		});
		await db.insert(schema.speakingTranscriptAnalysis).values({
			attemptId: "att-legacy-mp4",
			orgId: "org-1",
			mediaKey: mp4OldKey,
			status: "failed",
			errorCode: SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_TOO_LARGE,
			startedAt: now,
			updatedAt: now,
		});
		await db.insert(schema.aiGradingDraft).values({
			attemptId: "att-legacy-mp4",
			orgId: "org-1",
			skill: "speaking",
			status: "manual_pending",
			creditCost: 1,
			version: 3,
		});

		// 2. Legacy video/quicktime từng lỗi UNSUPPORTED_MEDIA
		const movOldKey = "speaking/legacy-mov.mov";
		const movBytes = minimalVideoMp4WithAacBytes({
			brand: "qt  ",
			qtV1Wave: true,
		});
		await putSampleMedia(
			memoryStore.store,
			movOldKey,
			movBytes,
			"video/quicktime",
		);
		await insertSubmittedSpeakingAttempt("att-legacy-mov", {
			mediaKey: movOldKey,
			mediaName: "clip-iphone.mov",
			mediaType: "video/quicktime",
			mediaSize: movBytes.byteLength,
			mediaUploadedAt: uploadedAt,
		});
		await db.insert(schema.speakingTranscriptAnalysis).values({
			attemptId: "att-legacy-mov",
			orgId: "org-1",
			mediaKey: movOldKey,
			status: "failed",
			errorCode: SPEAKING_ANALYSIS_ERROR_CODES.UNSUPPORTED_MEDIA,
			startedAt: now,
			updatedAt: now,
		});

		const app = createTestApp();
		const res1 = await teacherReq(app, "GET", "/api/grading/att-legacy-mp4");
		const res2 = await teacherReq(app, "GET", "/api/grading/att-legacy-mov");
		expect(res1.status).toBe(200);
		expect(res2.status).toBe(200);
		expect(
			((await res1.json()) as TeacherSubmission).speakingAnalysis?.status,
		).toBe("processing");
		await flushBackground();

		const mp4After = (await (
			await teacherReq(app, "GET", "/api/grading/att-legacy-mp4")
		).json()) as TeacherSubmission;
		expect(mp4After.speakingAnalysis?.status).toBe("ready");
		expect(mp4After.media?.type).toBe("audio/mp4");
		expect(mp4After.media?.name).toBe("bai-noi.m4a");
		expect(mp4After.media?.uploadedAt).toBe(uploadedAt.toISOString());
		expect(memoryStore.objects.has(mp4OldKey)).toBe(false);

		const movAfter = (await (
			await teacherReq(app, "GET", "/api/grading/att-legacy-mov")
		).json()) as TeacherSubmission;
		expect(movAfter.speakingAnalysis?.status).toBe("ready");
		expect(movAfter.media?.type).toBe("audio/mp4");
		expect(movAfter.media?.name).toBe("clip-iphone.m4a");
		expect(memoryStore.objects.has(movOldKey)).toBe(false);

		// ai_grading_draft.version không bị đụng
		const [draft] = await db
			.select()
			.from(schema.aiGradingDraft)
			.where(eq(schema.aiGradingDraft.attemptId, "att-legacy-mp4"));
		expect(draft?.version).toBe(3);

		// BR-001: student GET detail không lộ speakingAnalysis sau auto-recovery
		const stuDetail = await studentReq(
			app,
			"GET",
			"/api/student/attempts/att-legacy-mp4/detail",
		);
		expect(stuDetail.status).toBe(200);
		const stuBody = (await stuDetail.json()) as Record<string, unknown>;
		expect("speakingAnalysis" in stuBody).toBe(false);
	});

	test("auto-recovery guardrails: concurrent GET chỉ tách 1 lần; 3 mã lỗi mới không lặp; audio > 25MB / video đã chốt điểm / autoAnalyze=0 / thiếu key không recovery", async () => {
		const now = new Date(fakeNowMs);
		const mp4Bytes = minimalVideoMp4WithAacBytes();

		// 1. Concurrent GETs chỉ chạy 1 lần
		const concKey = "speaking/concurrent.mp4";
		await putSampleMedia(memoryStore.store, concKey, mp4Bytes, "video/mp4");
		await insertSubmittedSpeakingAttempt("att-conc", {
			mediaKey: concKey,
			mediaName: "conc.mp4",
			mediaType: "video/mp4",
			mediaSize: mp4Bytes.byteLength,
		});
		await db.insert(schema.speakingTranscriptAnalysis).values({
			attemptId: "att-conc",
			orgId: "org-1",
			mediaKey: concKey,
			status: "failed",
			errorCode: SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_TOO_LARGE,
			startedAt: now,
			updatedAt: now,
		});
		const origPut = memoryStore.store.put.bind(memoryStore.store);
		let putCount = 0;
		memoryStore.store.put = async (...args) => {
			putCount += 1;
			return origPut(...args);
		};
		const app = createTestApp();
		await Promise.all([
			teacherReq(app, "GET", "/api/grading/att-conc"),
			teacherReq(app, "GET", "/api/grading/att-conc"),
		]);
		await flushBackground();
		expect(putCount).toBe(1);

		// 2. Video câm -> NO_AUDIO_TRACK & các GET sau không auto-retrigger
		const muteKey = "speaking/mute.mp4";
		const muteBytes = minimalVideoMp4WithoutAudioBytes();
		await putSampleMedia(memoryStore.store, muteKey, muteBytes, "video/mp4");
		await insertSubmittedSpeakingAttempt("att-mute", {
			mediaKey: muteKey,
			mediaName: "mute.mp4",
			mediaType: "video/mp4",
			mediaSize: muteBytes.byteLength,
		});
		await teacherReq(app, "GET", "/api/grading/att-mute");
		await flushBackground();
		const mute1 = (await (
			await teacherReq(app, "GET", "/api/grading/att-mute")
		).json()) as TeacherSubmission;
		expect(mute1.speakingAnalysis?.errorCode).toBe(
			SPEAKING_ANALYSIS_ERROR_CODES.NO_AUDIO_TRACK,
		);
		const updatedAt1 = mute1.speakingAnalysis?.updatedAt;
		fakeNowMs += 60_000;
		await teacherReq(app, "GET", "/api/grading/att-mute");
		await flushBackground();
		const mute2 = (await (
			await teacherReq(app, "GET", "/api/grading/att-mute")
		).json()) as TeacherSubmission;
		expect(mute2.speakingAnalysis?.errorCode).toBe(
			SPEAKING_ANALYSIS_ERROR_CODES.NO_AUDIO_TRACK,
		);
		expect(mute2.speakingAnalysis?.updatedAt).toBe(updatedAt1);

		// AUDIO_EXTRACT_FAILED và AUDIO_TOO_LARGE cũng không auto-retrigger
		for (const termCode of [
			SPEAKING_ANALYSIS_ERROR_CODES.AUDIO_EXTRACT_FAILED,
			SPEAKING_ANALYSIS_ERROR_CODES.AUDIO_TOO_LARGE,
		]) {
			const id = `att-term-${termCode}`;
			await insertSubmittedSpeakingAttempt(id, {
				mediaKey: `speaking/${id}.mp4`,
				mediaName: `${id}.mp4`,
				mediaType: "video/mp4",
				mediaSize: 2048,
			});
			await db.insert(schema.speakingTranscriptAnalysis).values({
				attemptId: id,
				orgId: "org-1",
				mediaKey: `speaking/${id}.mp4`,
				status: "failed",
				errorCode: termCode,
				startedAt: new Date(fakeNowMs),
				updatedAt: new Date(fakeNowMs),
			});
			const r = (await (
				await teacherReq(app, "GET", `/api/grading/${id}`)
			).json()) as TeacherSubmission;
			expect(r.speakingAnalysis?.status).toBe("failed");
			expect(r.speakingAnalysis?.errorCode).toBe(termCode);
			expect(backgroundTasks).toHaveLength(0);
		}

		// 3. Pure audio > 25MB (MEDIA_TOO_LARGE) KHÔNG auto-recover
		await insertSubmittedSpeakingAttempt("att-audio-big", {
			mediaKey: "speaking/audio-big.mp3",
			mediaName: "audio-big.mp3",
			mediaType: "audio/mpeg",
			mediaSize: SPEAKING_ANALYSIS_AUDIO_MAX_BYTES + 1024,
		});
		await db.insert(schema.speakingTranscriptAnalysis).values({
			attemptId: "att-audio-big",
			orgId: "org-1",
			mediaKey: "speaking/audio-big.mp3",
			status: "failed",
			errorCode: SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_TOO_LARGE,
			startedAt: now,
			updatedAt: now,
		});
		const audioBig = (await (
			await teacherReq(app, "GET", "/api/grading/att-audio-big")
		).json()) as TeacherSubmission;
		expect(audioBig.speakingAnalysis?.status).toBe("failed");
		expect(audioBig.speakingAnalysis?.errorCode).toBe(
			SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_TOO_LARGE,
		);
		expect(backgroundTasks).toHaveLength(0);

		// 4. BR-002: Graded legacy video KHÔNG auto-recover
		const gradedKey = "speaking/graded-legacy.mp4";
		await putSampleMedia(memoryStore.store, gradedKey, mp4Bytes, "video/mp4");
		await insertSubmittedSpeakingAttempt("att-graded-vid", {
			mediaKey: gradedKey,
			mediaName: "graded.mp4",
			mediaType: "video/mp4",
			mediaSize: mp4Bytes.byteLength,
			gradedAt: now,
		});
		await db.insert(schema.speakingTranscriptAnalysis).values({
			attemptId: "att-graded-vid",
			orgId: "org-1",
			mediaKey: gradedKey,
			status: "failed",
			errorCode: SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_TOO_LARGE,
			startedAt: now,
			updatedAt: now,
		});
		const gradedRes = (await (
			await teacherReq(app, "GET", "/api/grading/att-graded-vid")
		).json()) as TeacherSubmission;
		expect(gradedRes.speakingAnalysis?.status).toBe("failed");
		expect(gradedRes.speakingAnalysis?.errorCode).toBe(
			SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_TOO_LARGE,
		);
		expect(memoryStore.objects.has(gradedKey)).toBe(true);
		expect(backgroundTasks).toHaveLength(0);

		// 5. autoAnalyze=0 & analyzer disabled KHÔNG auto-recover
		const skipKey = "speaking/skip-recovery.mp4";
		await putSampleMedia(memoryStore.store, skipKey, mp4Bytes, "video/mp4");
		await insertSubmittedSpeakingAttempt("att-skip-rec", {
			mediaKey: skipKey,
			mediaName: "skip.mp4",
			mediaType: "video/mp4",
			mediaSize: mp4Bytes.byteLength,
		});
		await db.insert(schema.speakingTranscriptAnalysis).values({
			attemptId: "att-skip-rec",
			orgId: "org-1",
			mediaKey: skipKey,
			status: "failed",
			errorCode: SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_TOO_LARGE,
			startedAt: now,
			updatedAt: now,
		});
		const noAutoRes = (await (
			await teacherReq(app, "GET", "/api/grading/att-skip-rec?autoAnalyze=0")
		).json()) as TeacherSubmission;
		expect(noAutoRes.speakingAnalysis?.status).toBe("failed");
		expect(backgroundTasks).toHaveLength(0);

		analyzerEnabled = false;
		const appNoKey = createTestApp();
		const disabledRes = (await (
			await teacherReq(appNoKey, "GET", "/api/grading/att-skip-rec")
		).json()) as TeacherSubmission;
		expect(disabledRes.speakingAnalysis?.status).toBe("failed");
		expect(backgroundTasks).toHaveLength(0);
	});

	test("bài in_progress có sẵn video trước khi khóa PUT /media khi học viên POST /submit sẽ tự tách audio trong background", async () => {
		const app = createTestApp();
		const now = new Date(fakeNowMs);
		const preDeployKey = "quiz-media/org-1/att-predeploy/clip.mp4";
		const mp4Bytes = minimalVideoMp4WithAacBytes();
		await putSampleMedia(
			memoryStore.store,
			preDeployKey,
			mp4Bytes,
			"video/mp4",
		);
		await db.insert(schema.quizAttempt).values({
			id: "att-predeploy",
			orgId: "org-1",
			assignmentId: "ca-spk",
			studentId: "stu-1",
			mode: "assignment",
			status: "in_progress",
			questionsSnapshot: "[]",
			answers: "{}",
			essay: "",
			mediaKey: preDeployKey,
			mediaName: "predeploy.mp4",
			mediaType: "video/mp4",
			mediaSize: mp4Bytes.byteLength,
			mediaUploadedAt: now,
			startedAt: now,
		});

		const submitRes = await studentReq(
			app,
			"POST",
			"/api/student/attempts/att-predeploy/submit",
			{ body: "{}" },
		);
		expect(submitRes.status).toBe(200);
		await flushBackground();

		const subRes = await teacherReq(app, "GET", "/api/grading/att-predeploy");
		expect(subRes.status).toBe(200);
		const sub = (await subRes.json()) as TeacherSubmission;
		expect(sub.media?.type).toBe("audio/mp4");
		expect(sub.media?.name).toBe("predeploy.m4a");
		expect(memoryStore.objects.has(preDeployKey)).toBe(false);
		expect(sub.speakingAnalysis?.status).toBe("ready");
	});

	test("GET /api/grading/:attemptId/media/:mediaId supports 200, 206 Range, 416, cross-org IDOR 404, CORP same-site & Referrer-Policy no-referrer", async () => {
		const app = createTestApp();
		const now = new Date(fakeNowMs);
		const bytes1 = mp3Bytes(64, 1);
		const bytes2 = mp3Bytes(96, 8);
		await putSampleMedia(
			memoryStore.store,
			"speaking/att-g-range/1.mp3",
			bytes1,
		);
		await putSampleMedia(
			memoryStore.store,
			"speaking/att-g-range/2.mp3",
			bytes2,
		);
		await insertSubmittedSpeakingAttempt("att-g-range", {
			mediaKey: "speaking/att-g-range/1.mp3",
			mediaName: "first.mp3",
			mediaType: "audio/mpeg",
			mediaSize: bytes1.byteLength,
		});
		await db.insert(schema.quizAttemptMedia).values([
			{
				id: "gm-1",
				attemptId: "att-g-range",
				orgId: "org-1",
				position: 1,
				mediaKey: "speaking/att-g-range/1.mp3",
				mediaName: "first.mp3",
				mediaType: "audio/mpeg",
				mediaSize: bytes1.byteLength,
				uploadedAt: now,
			},
			{
				id: "gm-2",
				attemptId: "att-g-range",
				orgId: "org-1",
				position: 2,
				mediaKey: "speaking/att-g-range/2.mp3",
				mediaName: "second.mp3",
				mediaType: "audio/mpeg",
				mediaSize: bytes2.byteLength,
				uploadedAt: now,
			},
		]);

		// 200 full
		const fullRes = await teacherReq(
			app,
			"GET",
			"/api/grading/att-g-range/media/gm-2",
		);
		expect(fullRes.status).toBe(200);
		expect(fullRes.headers.get("cross-origin-resource-policy")).toBe(
			"same-site",
		);
		expect(fullRes.headers.get("referrer-policy")).toBe("no-referrer");
		expect(fullRes.headers.get("x-content-type-options")).toBe("nosniff");
		expect(fullRes.headers.get("accept-ranges")).toBe("bytes");
		expect(new Uint8Array(await fullRes.arrayBuffer())).toEqual(bytes2);

		// 206 Partial Content
		const partialRes = await teacherReq(
			app,
			"GET",
			"/api/grading/att-g-range/media/gm-2",
			{ headers: { Range: "bytes=0-9" } },
		);
		expect(partialRes.status).toBe(206);
		expect(partialRes.headers.get("content-range")).toBe(
			`bytes 0-9/${bytes2.byteLength}`,
		);
		expect(partialRes.headers.get("cross-origin-resource-policy")).toBe(
			"same-site",
		);
		expect(partialRes.headers.get("referrer-policy")).toBe("no-referrer");
		expect(new Uint8Array(await partialRes.arrayBuffer())).toEqual(
			bytes2.subarray(0, 10),
		);

		// 416 out of range
		const oobRes = await teacherReq(
			app,
			"GET",
			"/api/grading/att-g-range/media/gm-1",
			{ headers: { Range: "bytes=99999-" } },
		);
		expect(oobRes.status).toBe(416);

		// Cross-org teacher IDOR -> 404
		const idorRes = await teacherReq(
			app,
			"GET",
			"/api/grading/att-g-range/media/gm-2",
			{ user: "other-org" },
		);
		expect(idorRes.status).toBe(404);
	});

	test("GET /api/grading/:attemptId ?mediaV=2 deploy-skew serialization and skippedFiles with ordinal", async () => {
		const app = createTestApp();
		const now = new Date(fakeNowMs);
		const small = mp3Bytes(64, 2);
		await putSampleMedia(memoryStore.store, "speaking/att-g-one/1.mp3", small);
		await insertSubmittedSpeakingAttempt("att-g-one", {
			mediaKey: "speaking/att-g-one/1.mp3",
			mediaName: "one.mp3",
			mediaType: "audio/mpeg",
			mediaSize: small.byteLength,
		});

		const oneNoV2 = (await (
			await teacherReq(app, "GET", "/api/grading/att-g-one?autoAnalyze=0")
		).json()) as TeacherSubmission;
		expect("mediaItems" in oneNoV2).toBe(false);

		const oneWithV2 = (await (
			await teacherReq(
				app,
				"GET",
				"/api/grading/att-g-one?autoAnalyze=0&mediaV=2",
			)
		).json()) as TeacherSubmission;
		expect(oneWithV2.mediaItems).toHaveLength(1);
		expect(oneWithV2.mediaItems?.[0]?.id).toBe("qam_att-g-one");

		// Multi-file với 1 file > 25MB -> luôn serialize mediaItems (không cần ?mediaV=2) và trả skippedFiles kèm ordinal
		await putSampleMedia(
			memoryStore.store,
			"speaking/att-g-multi/1.mp3",
			small,
		);
		await putSampleMedia(
			memoryStore.store,
			"speaking/att-g-multi/3.mp3",
			small,
		);
		await insertSubmittedSpeakingAttempt("att-g-multi", {
			mediaKey: "speaking/att-g-multi/1.mp3",
			mediaName: "part1.mp3",
			mediaType: "audio/mpeg",
			mediaSize: small.byteLength,
		});
		const oversized = SPEAKING_STT_MAX_BYTES + 1024;
		await db.insert(schema.quizAttemptMedia).values([
			{
				id: "gmm-1",
				attemptId: "att-g-multi",
				orgId: "org-1",
				position: 1,
				mediaKey: "speaking/att-g-multi/1.mp3",
				mediaName: "part1.mp3",
				mediaType: "audio/mpeg",
				mediaSize: small.byteLength,
				uploadedAt: now,
			},
			{
				id: "gmm-2",
				attemptId: "att-g-multi",
				orgId: "org-1",
				position: 2,
				mediaKey: "speaking/att-g-multi/2-big.mp3",
				mediaName: "part2-big.mp3",
				mediaType: "audio/mpeg",
				mediaSize: oversized,
				uploadedAt: now,
			},
			{
				id: "gmm-3",
				attemptId: "att-g-multi",
				orgId: "org-1",
				position: 3,
				mediaKey: "speaking/att-g-multi/3.mp3",
				mediaName: "part3.mp3",
				mediaType: "audio/mpeg",
				mediaSize: small.byteLength,
				uploadedAt: now,
			},
		]);

		await teacherReq(app, "GET", "/api/grading/att-g-multi");
		await flushBackground();
		const multiRes = (await (
			await teacherReq(app, "GET", "/api/grading/att-g-multi")
		).json()) as TeacherSubmission;
		expect(multiRes.mediaItems).toHaveLength(3);
		expect(multiRes.speakingAnalysis?.status).toBe("ready");
		expect(multiRes.speakingAnalysis?.skippedFiles).toEqual([
			{
				mediaId: "gmm-2",
				position: 2,
				ordinal: 2,
				name: "part2-big.mp3",
				size: oversized,
				reason: "media_too_large",
			},
		]);
	});

	test("DELETE /api/grading/demo-sample cleans up quiz_attempt_media rows and their R2 objects", async () => {
		const app = createTestApp();
		const now = new Date(fakeNowMs);
		const createRes = await teacherReq(
			app,
			"POST",
			"/api/grading/demo-sample",
			{ body: {} },
		);
		expect(createRes.status).toBe(201);
		const { attemptId } = (await createRes.json()) as { attemptId: string };

		const k1 = "quiz-media/org-1/demo/f1.mp3";
		const k2 = "quiz-media/org-1/demo/f2.mp3";
		await putSampleMedia(memoryStore.store, k1, mp3Bytes(32, 1));
		await putSampleMedia(memoryStore.store, k2, mp3Bytes(32, 2));
		await db.insert(schema.quizAttemptMedia).values([
			{
				id: "demo-m1",
				attemptId,
				orgId: "org-1",
				position: 1,
				mediaKey: k1,
				mediaName: "f1.mp3",
				mediaType: "audio/mpeg",
				mediaSize: 32,
				uploadedAt: now,
			},
			{
				id: "demo-m2",
				attemptId,
				orgId: "org-1",
				position: 2,
				mediaKey: k2,
				mediaName: "f2.mp3",
				mediaType: "audio/mpeg",
				mediaSize: 32,
				uploadedAt: now,
			},
		]);

		const delRes = await teacherReq(app, "DELETE", "/api/grading/demo-sample");
		expect(delRes.status).toBe(200);
		await flushBackground();

		expect(
			await db
				.select()
				.from(schema.quizAttemptMedia)
				.where(eq(schema.quizAttemptMedia.attemptId, attemptId)),
		).toHaveLength(0);
		expect(memoryStore.objects.has(k1)).toBe(false);
		expect(memoryStore.objects.has(k2)).toBe(false);
	});
});
