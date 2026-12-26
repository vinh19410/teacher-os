import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	QUIZ_MEDIA_MAX_BYTES,
	SPEAKING_ANALYSIS_ERROR_CODES,
	SPEAKING_STT_MAX_BYTES,
	SPEAKING_TRANSCRIPT_MAX,
} from "@teacher-os/api/contracts";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { Db, MediaStore } from "../../app";
import {
	computeSpeakingMediaFingerprint,
	loadAttemptMediaList,
} from "../attempt-media";
import {
	minimalFmp4WithAacBytes,
	minimalVideoMp4WithAacBytes,
	minimalVideoMp4WithoutAudioBytes,
	minimalVideoWebmWithOpusBytes,
	mp3Bytes,
} from "../test-media-fixtures";
import {
	createFakeSpeakingAnalyzer,
	FAKE_SPEAKING_TRANSCRIPT,
} from "./fake-analyzer";
import { SPEAKING_ANALYSIS_AUDIO_MAX_BYTES } from "./media";
import {
	finalizeSpeakingAnalysis,
	mergeSpeakingFileTranscripts,
	parseFileAnalysisProgress,
	resolveSpeakingAnalysisForGrading,
	retriggerSpeakingAnalysis,
	runClaimedSpeakingAnalysis,
	SPEAKING_ANALYSIS_HARD_TIMEOUT_MS,
	SPEAKING_ANALYSIS_MISSING_ID_STALE_MS,
	SPEAKING_ANALYSIS_STALE_AFTER_MS,
	type SpeakingAnalysisServiceDeps,
	toSpeakingAnalysisView,
	triggerSpeakingAnalysisOnSubmit,
} from "./service";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../../packages/db/src/migrations", import.meta.url).href,
);

let db: Db;
let fakeNowMs: number;

async function seedSpeakingAttempt(opts?: {
	mediaKey?: string | null;
	mediaName?: string;
	mediaType?: string | null;
	mediaSize?: number | null;
	mediaUploadedAt?: Date | null;
	gradedAt?: Date | null;
}) {
	const now = new Date(fakeNowMs);
	await db.insert(schema.organization).values({
		id: "org-1",
		name: "Org Test",
		createdAt: now,
	});
	await db.insert(schema.student).values({
		id: "stu-1",
		orgId: "org-1",
		name: "HS 1",
		createdAt: now,
	});
	await db.insert(schema.classTable).values({
		id: "cls-1",
		orgId: "org-1",
		name: "IELTS Speaking",
		type: "ielts",
		status: "active",
		createdAt: now,
	});
	await db.insert(schema.assignmentPrompt).values({
		id: "prm-1",
		orgId: "org-1",
		task: "part2",
		genre: "cue-card",
		skill: "speaking",
		part: "part2",
		type: "speaking",
		title: "A hobby",
		band: "6.5",
		source: "Internal",
		prompt: "<p>Talk about your favorite hobby.</p>",
		intro: "",
		passage: "",
		transcript: "",
		cueTopic: "A hobby",
		cuePoints: "What it is; Why you like it",
		audioName: "",
		imageUrl: "",
		questions: "[]",
		optionBank: "[]",
		note: "",
		status: "published",
		createdAt: now,
	});
	await db.insert(schema.classAssignment).values({
		id: "ca-1",
		orgId: "org-1",
		classId: "cls-1",
		promptId: "prm-1",
		title: "HW Speaking",
		due: "2026-12-30",
		createdAt: now,
	});
	await db.insert(schema.quizAttempt).values({
		id: "att-1",
		orgId: "org-1",
		assignmentId: "ca-1",
		studentId: "stu-1",
		mode: "assignment",
		status: "submitted",
		questionsSnapshot: "[]",
		answers: "{}",
		essay: "",
		mediaKey: opts && "mediaKey" in opts ? opts.mediaKey : "speaking/att-1.mp3",
		mediaName: opts?.mediaName ?? "att-1.mp3",
		mediaType: opts && "mediaType" in opts ? opts.mediaType : "audio/mpeg",
		mediaSize: opts && "mediaSize" in opts ? opts.mediaSize : 1024,
		mediaUploadedAt:
			opts && "mediaUploadedAt" in opts ? opts.mediaUploadedAt : now,
		startedAt: now,
		submittedAt: now,
		gradedAt: opts?.gradedAt ?? null,
	});
}

beforeEach(async () => {
	fakeNowMs = Date.parse("2026-12-14T10:00:00.000Z");
	const client = createClient({ url: ":memory:" });
	db = drizzle(client, { schema }) as unknown as Db;
	await migrateTestDb(db as never, { migrationsFolder: MIGRATIONS_DIR });
});

function wrapDbInsertReturning(
	realDb: Db,
	onReturning: (execute: () => Promise<unknown>) => Promise<unknown>,
): Db {
	const wrapBuilder = <T extends object>(builder: T): T =>
		new Proxy(builder, {
			get(obj, prop) {
				const value = Reflect.get(obj, prop, obj);
				if (prop === "returning" && typeof value === "function") {
					return (...args: unknown[]) =>
						onReturning(() =>
							Promise.resolve(
								(value as (...a: unknown[]) => unknown).apply(obj, args),
							),
						);
				}
				if (typeof value === "function") {
					return (...args: unknown[]) => {
						const next = (value as (...a: unknown[]) => unknown).apply(
							obj,
							args,
						);
						return next !== null && typeof next === "object"
							? wrapBuilder(next)
							: next;
					};
				}
				return value;
			},
		});

	return new Proxy(realDb as unknown as object, {
		get(obj, prop) {
			const value = Reflect.get(obj, prop, obj);
			if (prop === "insert" && typeof value === "function") {
				return (...args: unknown[]) =>
					wrapBuilder((value as (...a: unknown[]) => object).apply(obj, args));
			}
			if (typeof value === "function") {
				return (...args: unknown[]) =>
					(value as (...a: unknown[]) => unknown).apply(obj, args);
			}
			return value;
		},
	}) as Db;
}

describe("speaking-analysis service", () => {
	test("media guard 3 tầng: audio > 25MB -> MEDIA_TOO_LARGE, video không hỗ trợ -> AUDIO_EXTRACT_FAILED, non-video -> UNSUPPORTED_MEDIA", async () => {
		let storeGetCalls = 0;
		let streamCancelled = false;
		let streamContentType = "video/x-msvideo";

		const fakeStore: MediaStore = {
			async put() {},
			async get() {
				storeGetCalls += 1;
				return {
					body: new ReadableStream<Uint8Array>({
						cancel() {
							streamCancelled = true;
						},
					}),
					contentType: streamContentType,
					size: 100,
				};
			},
			async delete() {},
		};
		const analyzer = createFakeSpeakingAnalyzer();
		const deps: SpeakingAnalysisServiceDeps = {
			getDb: () => db,
			getMediaStore: () => fakeStore,
			getSpeakingTranscriptAnalyzer: () => analyzer,
			now: () => new Date(fakeNowMs),
		};

		// Case 1: mediaSize > 25MB -> chặn trước store.get
		await seedSpeakingAttempt({
			mediaSize: SPEAKING_ANALYSIS_AUDIO_MAX_BYTES + 1,
			mediaType: "audio/mpeg",
		});
		const startedAt = new Date(fakeNowMs);
		await db.insert(schema.speakingTranscriptAnalysis).values({
			attemptId: "att-1",
			orgId: "org-1",
			mediaKey: "speaking/att-1.mp3",
			status: "processing",
			startedAt,
			updatedAt: startedAt,
		});
		await runClaimedSpeakingAnalysis(deps, {
			attemptId: "att-1",
			orgId: "org-1",
			startedAt,
			mode: "full",
		});
		expect(storeGetCalls).toBe(0);
		let [row] = await db
			.select()
			.from(schema.speakingTranscriptAnalysis)
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
		expect(row?.status).toBe("failed");
		expect(row?.errorCode).toBe(SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_TOO_LARGE);

		// Case 2: video/x-msvideo không hỗ trợ ở metadata DB -> AUDIO_EXTRACT_FAILED trước store.get
		await db
			.update(schema.quizAttempt)
			.set({ mediaSize: 1024, mediaType: "video/x-msvideo" })
			.where(eq(schema.quizAttempt.id, "att-1"));
		const t2 = new Date(fakeNowMs + 60_000);
		await db
			.update(schema.speakingTranscriptAnalysis)
			.set({ status: "processing", errorCode: null, startedAt: t2 })
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
		await runClaimedSpeakingAnalysis(deps, {
			attemptId: "att-1",
			orgId: "org-1",
			startedAt: t2,
			mode: "full",
		});
		expect(storeGetCalls).toBe(0);
		[row] = await db
			.select()
			.from(schema.speakingTranscriptAnalysis)
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
		expect(row?.errorCode).toBe(
			SPEAKING_ANALYSIS_ERROR_CODES.AUDIO_EXTRACT_FAILED,
		);

		// Case 2b: non-video (application/pdf) -> UNSUPPORTED_MEDIA trước store.get
		await db
			.update(schema.quizAttempt)
			.set({ mediaSize: 1024, mediaType: "application/pdf" })
			.where(eq(schema.quizAttempt.id, "att-1"));
		const t2b = new Date(fakeNowMs + 90_000);
		await db
			.update(schema.speakingTranscriptAnalysis)
			.set({ status: "processing", errorCode: null, startedAt: t2b })
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
		await runClaimedSpeakingAnalysis(deps, {
			attemptId: "att-1",
			orgId: "org-1",
			startedAt: t2b,
			mode: "full",
		});
		expect(storeGetCalls).toBe(0);
		[row] = await db
			.select()
			.from(schema.speakingTranscriptAnalysis)
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
		expect(row?.errorCode).toBe(
			SPEAKING_ANALYSIS_ERROR_CODES.UNSUPPORTED_MEDIA,
		);

		// Case 3: DB mediaType null, object.contentType = video/x-msvideo -> hủy stream & AUDIO_EXTRACT_FAILED
		streamContentType = "video/x-msvideo";
		streamCancelled = false;
		await db
			.update(schema.quizAttempt)
			.set({ mediaSize: null, mediaType: null })
			.where(eq(schema.quizAttempt.id, "att-1"));
		const t3 = new Date(fakeNowMs + 120_000);
		await db
			.update(schema.speakingTranscriptAnalysis)
			.set({ status: "processing", errorCode: null, startedAt: t3 })
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
		await runClaimedSpeakingAnalysis(deps, {
			attemptId: "att-1",
			orgId: "org-1",
			startedAt: t3,
			mode: "full",
		});
		expect(storeGetCalls).toBe(1);
		expect(streamCancelled).toBe(true);
		[row] = await db
			.select()
			.from(schema.speakingTranscriptAnalysis)
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
		expect(row?.errorCode).toBe(
			SPEAKING_ANALYSIS_ERROR_CODES.AUDIO_EXTRACT_FAILED,
		);

		// Case 3b: DB mediaType null, object.contentType = application/pdf -> hủy stream & UNSUPPORTED_MEDIA
		streamContentType = "application/pdf";
		streamCancelled = false;
		const t3b = new Date(fakeNowMs + 150_000);
		await db
			.update(schema.speakingTranscriptAnalysis)
			.set({ status: "processing", errorCode: null, startedAt: t3b })
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
		await runClaimedSpeakingAnalysis(deps, {
			attemptId: "att-1",
			orgId: "org-1",
			startedAt: t3b,
			mode: "full",
		});
		expect(storeGetCalls).toBe(2);
		expect(streamCancelled).toBe(true);
		[row] = await db
			.select()
			.from(schema.speakingTranscriptAnalysis)
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
		expect(row?.errorCode).toBe(
			SPEAKING_ANALYSIS_ERROR_CODES.UNSUPPORTED_MEDIA,
		);
	});

	test("bài < 15 từ bỏ qua LLM và đánh dấu ready ngay với wordCount chính xác", async () => {
		await seedSpeakingAttempt();
		const bytes = mp3Bytes(64);
		const calls = { transcribe: 0, start: 0, poll: 0 };
		const analyzer = createFakeSpeakingAnalyzer({
			transcript: "Hello my name is Minh.",
			calls,
		});
		const store: MediaStore = {
			async put() {},
			async get() {
				return {
					body: new Response(bytes).body as ReadableStream<Uint8Array>,
					contentType: "audio/mpeg",
					size: bytes.byteLength,
				};
			},
			async delete() {},
		};
		const startedAt = new Date(fakeNowMs);
		await db.insert(schema.speakingTranscriptAnalysis).values({
			attemptId: "att-1",
			orgId: "org-1",
			mediaKey: "speaking/att-1.mp3",
			status: "processing",
			startedAt,
			updatedAt: startedAt,
		});

		await runClaimedSpeakingAnalysis(
			{
				getDb: () => db,
				getMediaStore: () => store,
				getSpeakingTranscriptAnalyzer: () => analyzer,
				now: () => new Date(fakeNowMs),
			},
			{ attemptId: "att-1", orgId: "org-1", startedAt, mode: "full" },
		);

		expect(calls.transcribe).toBe(1);
		expect(calls.start).toBe(0);
		expect(calls.poll).toBe(0);

		const [row] = await db
			.select()
			.from(schema.speakingTranscriptAnalysis)
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
		expect(row?.status).toBe("ready");
		expect(row?.wordCount).toBe(5);
		expect(row?.transcript).toBe("Hello my name is Minh.");
		expect(JSON.parse(row?.grammarIssuesJson ?? "null")).toEqual([]);
		expect(JSON.parse(row?.ideaSuggestionsJson ?? "null")).toEqual([]);
	});

	test("lưu transcript trước khi gọi startAnalysis và bảo toàn transcript khi LLM lỗi", async () => {
		await seedSpeakingAttempt();
		const bytes = mp3Bytes(64);
		const analyzer = createFakeSpeakingAnalyzer({ failStart: true });
		const store: MediaStore = {
			async put() {},
			async get() {
				return {
					body: new Response(bytes).body as ReadableStream<Uint8Array>,
					contentType: "audio/mpeg",
					size: bytes.byteLength,
				};
			},
			async delete() {},
		};
		const startedAt = new Date(fakeNowMs);
		await db.insert(schema.speakingTranscriptAnalysis).values({
			attemptId: "att-1",
			orgId: "org-1",
			mediaKey: "speaking/att-1.mp3",
			status: "processing",
			startedAt,
			updatedAt: startedAt,
		});

		await runClaimedSpeakingAnalysis(
			{
				getDb: () => db,
				getMediaStore: () => store,
				getSpeakingTranscriptAnalyzer: () => analyzer,
				now: () => new Date(fakeNowMs),
			},
			{ attemptId: "att-1", orgId: "org-1", startedAt, mode: "full" },
		);

		const [row] = await db
			.select()
			.from(schema.speakingTranscriptAnalysis)
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
		expect(row?.status).toBe("failed");
		expect(row?.errorCode).toBe(SPEAKING_ANALYSIS_ERROR_CODES.FAILED);
		expect(row?.transcript).toBe(FAKE_SPEAKING_TRANSCRIPT);
		expect(row?.wordCount).toBe(27);
	});

	test("startedAt CAS fencing ngăn worker cũ ghi đè lượt chạy mới & reanalyze giữ lại ghi chú teacher", async () => {
		await seedSpeakingAttempt();
		const bytes = mp3Bytes(64);
		const store: MediaStore = {
			async put() {},
			async get() {
				return {
					body: new Response(bytes).body as ReadableStream<Uint8Array>,
					contentType: "audio/mpeg",
					size: bytes.byteLength,
				};
			},
			async delete() {},
		};

		const staleStartedAt = new Date(fakeNowMs);
		const newerStartedAt = new Date(fakeNowMs + 60_000);
		await db.insert(schema.speakingTranscriptAnalysis).values({
			attemptId: "att-1",
			orgId: "org-1",
			mediaKey: "speaking/att-1.mp3",
			status: "transcribed",
			transcript: FAKE_SPEAKING_TRANSCRIPT,
			wordCount: 27,
			grammarIssuesJson: JSON.stringify([
				{
					id: "g-t-1",
					category: "grammar",
					quote: "enjoy go",
					start: 27,
					end: 35,
					correction: "enjoy going",
					explanation: "GV sửa",
					source: "teacher",
				},
			]),
			ideaSuggestionsJson: JSON.stringify([
				{
					id: "i-t-1",
					category: "expand",
					title: "Ý của GV",
					currentGap: "",
					suggestion: "Mở rộng thêm cảm xúc.",
					samplePhrase: "I felt thrilled.",
					targetQuote: null,
					start: null,
					end: null,
					source: "teacher",
				},
			]),
			startedAt: newerStartedAt,
			updatedAt: newerStartedAt,
		});

		const calls = { transcribe: 0, start: 0, poll: 0 };
		const analyzer = createFakeSpeakingAnalyzer({ calls });
		const deps: SpeakingAnalysisServiceDeps = {
			getDb: () => db,
			getMediaStore: () => store,
			getSpeakingTranscriptAnalyzer: () => analyzer,
			now: () => new Date(fakeNowMs + 61_000),
		};

		// Worker cũ mang staleStartedAt -> không khớp casWhere -> 0 lần gọi STT/LLM
		await runClaimedSpeakingAnalysis(deps, {
			attemptId: "att-1",
			orgId: "org-1",
			startedAt: staleStartedAt,
			mode: "reanalyze",
		});
		expect(calls.transcribe).toBe(0);
		expect(calls.start).toBe(0);

		// Worker đúng startedAt ở mode reanalyze -> không gọi STT, giữ ghi chú teacher khi finalize
		await runClaimedSpeakingAnalysis(deps, {
			attemptId: "att-1",
			orgId: "org-1",
			startedAt: newerStartedAt,
			mode: "reanalyze",
		});
		expect(calls.transcribe).toBe(0);
		expect(calls.start).toBe(1);

		const [transcribedRow] = await db
			.select()
			.from(schema.speakingTranscriptAnalysis)
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
		expect(transcribedRow?.aiResponseId).toBeTruthy();

		if (!transcribedRow) throw new Error("missing row");
		const finalized = await finalizeSpeakingAnalysis(
			deps,
			"att-1",
			"org-1",
			transcribedRow,
		);
		expect(finalized.status).toBe("ready");
		const savedGrammar = JSON.parse(
			finalized.grammarIssuesJson ?? "[]",
		) as Array<{
			id: string;
			source: string;
		}>;
		const savedIdeas = JSON.parse(
			finalized.ideaSuggestionsJson ?? "[]",
		) as Array<{
			id: string;
			source: string;
		}>;
		expect(
			savedGrammar.some((g) => g.id === "g-t-1" && g.source === "teacher"),
		).toBe(true);
		expect(savedGrammar.some((g) => g.source === "ai")).toBe(true);
		expect(
			savedIdeas.some((i) => i.id === "i-t-1" && i.source === "teacher"),
		).toBe(true);
		expect(savedIdeas.some((i) => i.source === "ai")).toBe(true);
	});

	test("timeout thresholds: missing aiResponseId > 90s, stale non-transient > 15m, hard timeout > 2h", async () => {
		await seedSpeakingAttempt();
		const t0 = new Date(fakeNowMs);
		const analyzer = createFakeSpeakingAnalyzer({ transientPoll: false });
		// Tạo row không có aiResponseId -> <= 90s vẫn pending; > 90s -> TIMEOUT
		await db.insert(schema.speakingTranscriptAnalysis).values({
			attemptId: "att-1",
			orgId: "org-1",
			mediaKey: "speaking/att-1.mp3",
			status: "processing",
			aiResponseId: null,
			startedAt: t0,
			updatedAt: t0,
		});

		const [rowNoId] = await db
			.select()
			.from(schema.speakingTranscriptAnalysis)
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
		if (!rowNoId) throw new Error("missing");

		const stillWithin90s = await finalizeSpeakingAnalysis(
			{
				getDb: () => db,
				getSpeakingTranscriptAnalyzer: () => analyzer,
				now: () => new Date(fakeNowMs + SPEAKING_ANALYSIS_MISSING_ID_STALE_MS),
			},
			"att-1",
			"org-1",
			rowNoId,
		);
		expect(stillWithin90s.status).toBe("processing");

		const timedOut90s = await finalizeSpeakingAnalysis(
			{
				getDb: () => db,
				getSpeakingTranscriptAnalyzer: () => analyzer,
				now: () =>
					new Date(fakeNowMs + SPEAKING_ANALYSIS_MISSING_ID_STALE_MS + 1),
			},
			"att-1",
			"org-1",
			rowNoId,
		);
		expect(timedOut90s.status).toBe("failed");
		expect(timedOut90s.errorCode).toBe(SPEAKING_ANALYSIS_ERROR_CODES.TIMEOUT);

		// Có aiResponseId + poll trả pending (non-transient) > 15m -> TIMEOUT
		const pendingPollSpy = vi.fn(async () => ({ state: "pending" as const }));
		await db
			.update(schema.speakingTranscriptAnalysis)
			.set({
				status: "transcribed",
				transcript: FAKE_SPEAKING_TRANSCRIPT,
				wordCount: 27,
				aiResponseId: "resp-stuck",
				errorCode: null,
				startedAt: t0,
			})
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
		const [rowStuck] = await db
			.select()
			.from(schema.speakingTranscriptAnalysis)
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
		if (!rowStuck) throw new Error("missing");

		const timedOut15m = await finalizeSpeakingAnalysis(
			{
				getDb: () => db,
				getSpeakingTranscriptAnalyzer: () => ({
					...analyzer,
					poll: pendingPollSpy,
				}),
				now: () => new Date(fakeNowMs + SPEAKING_ANALYSIS_STALE_AFTER_MS + 1),
			},
			"att-1",
			"org-1",
			rowStuck,
		);
		expect(timedOut15m.status).toBe("failed");
		expect(timedOut15m.errorCode).toBe(SPEAKING_ANALYSIS_ERROR_CODES.TIMEOUT);

		// Hard timeout > 2h -> cắt thẳng không cần poll
		await db
			.update(schema.speakingTranscriptAnalysis)
			.set({
				status: "transcribed",
				aiResponseId: "resp-hard",
				errorCode: null,
				startedAt: t0,
			})
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
		const [rowHard] = await db
			.select()
			.from(schema.speakingTranscriptAnalysis)
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
		if (!rowHard) throw new Error("missing");

		pendingPollSpy.mockClear();
		const hardTimedOut = await finalizeSpeakingAnalysis(
			{
				getDb: () => db,
				getSpeakingTranscriptAnalyzer: () => ({
					...analyzer,
					poll: pendingPollSpy,
				}),
				now: () => new Date(fakeNowMs + SPEAKING_ANALYSIS_HARD_TIMEOUT_MS + 1),
			},
			"att-1",
			"org-1",
			rowHard,
		);
		expect(pendingPollSpy).not.toHaveBeenCalled();
		expect(hardTimedOut.status).toBe("failed");
		expect(hardTimedOut.errorCode).toBe(SPEAKING_ANALYSIS_ERROR_CODES.TIMEOUT);
	});

	test("triggerSpeakingAnalysisOnSubmit không ghi DB rác khi thiếu OPENAI_API_KEY và full mode reset transcript", async () => {
		await seedSpeakingAttempt();
		await triggerSpeakingAnalysisOnSubmit(
			{
				getDb: () => db,
				getSpeakingTranscriptAnalyzer: () => undefined,
			},
			{ attemptId: "att-1", orgId: "org-1", mediaKey: "speaking/att-1.mp3" },
		);
		const emptyRows = await db.select().from(schema.speakingTranscriptAnalysis);
		expect(emptyRows).toHaveLength(0);

		const analyzer = createFakeSpeakingAnalyzer();
		const bytes = mp3Bytes(64);
		const store: MediaStore = {
			async put() {},
			async get() {
				return {
					body: new Response(bytes).body as ReadableStream<Uint8Array>,
					contentType: "audio/mpeg",
					size: bytes.byteLength,
				};
			},
			async delete() {},
		};
		await db.insert(schema.speakingTranscriptAnalysis).values({
			attemptId: "att-1",
			orgId: "org-1",
			mediaKey: "speaking/att-1.mp3",
			status: "ready",
			transcript: "Old transcript",
			wordCount: 2,
			grammarIssuesJson: "[]",
			ideaSuggestionsJson: "[]",
			startedAt: new Date(fakeNowMs - 60_000),
			updatedAt: new Date(fakeNowMs - 60_000),
		});

		const tasks: Promise<unknown>[] = [];
		const retriggerRes = await retriggerSpeakingAnalysis(
			{
				getDb: () => db,
				getMediaStore: () => store,
				getSpeakingTranscriptAnalyzer: () => analyzer,
				runInBackground: (p) => {
					tasks.push(p);
				},
				now: () => new Date(fakeNowMs),
			},
			{
				id: "att-1",
				mediaKey: "speaking/att-1.mp3",
				gradedAt: null,
				gradeScores: null,
			},
			"org-1",
			"teacher-1",
			"full",
		);
		expect(retriggerRes.ok).toBe(true);
		if (retriggerRes.ok) {
			expect(retriggerRes.view.status).toBe("processing");
			expect(retriggerRes.view.transcript).toBe("");
		}
		await Promise.all(tasks);
	});

	test("triggerSpeakingAnalysisOnSubmit đăng ký đồng bộ 1 promise duy nhất vào runInBackground trước khi db.insert hoàn tất và bọc cả runClaimedSpeakingAnalysis", async () => {
		await seedSpeakingAttempt();

		const disabledTasks: Promise<unknown>[] = [];
		await triggerSpeakingAnalysisOnSubmit(
			{
				getDb: () => db,
				getSpeakingTranscriptAnalyzer: () => undefined,
				runInBackground: (p) => {
					disabledTasks.push(p);
				},
			},
			{ attemptId: "att-1", orgId: "org-1", mediaKey: "speaking/att-1.mp3" },
		);
		expect(disabledTasks).toHaveLength(0);

		const bytes = mp3Bytes(64);
		const store: MediaStore = {
			async put() {},
			async get() {
				return {
					body: new Response(bytes).body as ReadableStream<Uint8Array>,
					contentType: "audio/mpeg",
					size: bytes.byteLength,
				};
			},
			async delete() {},
		};
		const calls = { transcribe: 0, start: 0, poll: 0 };
		const analyzer = createFakeSpeakingAnalyzer({ calls });

		let insertStarted = false;
		let insertSettled = false;
		let releaseInsert!: () => void;
		const insertGate = new Promise<void>((resolve) => {
			releaseInsert = resolve;
		});

		const gatedDb = wrapDbInsertReturning(db, async (execute) => {
			insertStarted = true;
			await insertGate;
			const result = await execute();
			insertSettled = true;
			return result;
		});

		const registered: Promise<unknown>[] = [];
		const returnedPromise = triggerSpeakingAnalysisOnSubmit(
			{
				getDb: () => gatedDb,
				getMediaStore: () => store,
				getSpeakingTranscriptAnalyzer: () => analyzer,
				runInBackground: (p) => {
					registered.push(p);
				},
				now: () => new Date(fakeNowMs),
			},
			{ attemptId: "att-1", orgId: "org-1", mediaKey: "speaking/att-1.mp3" },
		);

		// Đồng bộ ngay trong cùng tick: db.insert đã bắt đầu nhưng chưa xong,
		// và 1 promise duy nhất đã được đăng ký vào runInBackground.
		expect(insertStarted).toBe(true);
		expect(insertSettled).toBe(false);
		expect(registered).toHaveLength(1);
		expect(registered[0]).toBe(returnedPromise);
		expect(calls.transcribe).toBe(0);
		expect(calls.start).toBe(0);

		const raceState = await Promise.race([
			registered[0]?.then(() => "settled"),
			Promise.resolve("pending"),
		]);
		expect(raceState).toBe("pending");

		releaseInsert();
		await registered[0];

		expect(insertSettled).toBe(true);
		expect(registered).toHaveLength(1);
		expect(calls.transcribe).toBe(1);
		expect(calls.start).toBe(1);

		const [row] = await db
			.select()
			.from(schema.speakingTranscriptAnalysis)
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
		expect(row?.status).toBe("transcribed");
		expect(row?.transcript).toBe(FAKE_SPEAKING_TRANSCRIPT);
		expect(row?.aiResponseId).toBeTruthy();
	});

	test("triggerSpeakingAnalysisOnSubmit bắt lỗi db.insert không gây unhandled rejection và log cảnh báo an toàn không lộ PII/secret", async () => {
		const analyzer = createFakeSpeakingAnalyzer();
		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

		try {
			const rejectingDb = wrapDbInsertReturning(db, async () => {
				throw new Error("D1_ERROR: sk-secret-token-12345 minh@test.local");
			});
			const registeredReject: Promise<unknown>[] = [];
			const rejectPromise = triggerSpeakingAnalysisOnSubmit(
				{
					getDb: () => rejectingDb,
					getSpeakingTranscriptAnalyzer: () => analyzer,
					runInBackground: (p) => {
						registeredReject.push(p);
					},
					now: () => new Date(fakeNowMs),
				},
				{ attemptId: "att-1", orgId: "org-1", mediaKey: "speaking/att-1.mp3" },
			);

			expect(registeredReject).toHaveLength(1);
			await expect(rejectPromise).resolves.toBeUndefined();

			const throwingDb = new Proxy(db as unknown as object, {
				get(obj, prop) {
					if (prop === "insert") {
						return () => {
							throw new Error(
								"D1_SYNC_ERROR: sk-secret-token-12345 minh@test.local",
							);
						};
					}
					const value = Reflect.get(obj, prop, obj);
					return typeof value === "function"
						? (...args: unknown[]) =>
								(value as (...a: unknown[]) => unknown).apply(obj, args)
						: value;
				},
			}) as Db;
			const registeredThrow: Promise<unknown>[] = [];
			const throwPromise = triggerSpeakingAnalysisOnSubmit(
				{
					getDb: () => throwingDb,
					getSpeakingTranscriptAnalyzer: () => analyzer,
					runInBackground: (p) => {
						registeredThrow.push(p);
					},
					now: () => new Date(fakeNowMs),
				},
				{ attemptId: "att-1", orgId: "org-1", mediaKey: "speaking/att-1.mp3" },
			);

			expect(registeredThrow).toHaveLength(1);
			await expect(throwPromise).resolves.toBeUndefined();

			expect(warnSpy).toHaveBeenCalledTimes(2);
			expect(warnSpy).toHaveBeenNthCalledWith(
				1,
				"[speaking-analysis] background submit task failed",
				{
					attemptId: "att-1",
					code: SPEAKING_ANALYSIS_ERROR_CODES.FAILED,
				},
			);
			expect(warnSpy).toHaveBeenNthCalledWith(
				2,
				"[speaking-analysis] background submit task failed",
				{
					attemptId: "att-1",
					code: SPEAKING_ANALYSIS_ERROR_CODES.FAILED,
				},
			);
			const serializedLogs = JSON.stringify(warnSpy.mock.calls);
			expect(serializedLogs).not.toContain("sk-secret-token-12345");
			expect(serializedLogs).not.toContain("minh@test.local");
		} finally {
			warnSpy.mockRestore();
		}
	});

	test("server streaming tách audio cho MP4/MOV/fMP4/WebM -> put R2 key mới, CAS DB giữ mediaUploadedAt, xóa key cũ & gọi thẳng STT", async () => {
		const originalUploadedAt = new Date("2026-12-10T08:15:30.000Z");
		const cases = [
			{
				label: "MP4 AAC",
				bytes: minimalVideoMp4WithAacBytes({ videoPayloadSize: 2048 }),
				name: "speaking-clip.mp4",
				mime: "video/mp4",
				expectedMime: "audio/mp4",
				expectedExt: ".m4a",
			},
			{
				label: "MOV QT v1+wave",
				bytes: minimalVideoMp4WithAacBytes({ brand: "qt  ", qtV1Wave: true }),
				name: "speaking-clip.mov",
				mime: "video/quicktime",
				expectedMime: "audio/mp4",
				expectedExt: ".m4a",
			},
			{
				label: "fMP4 AAC",
				bytes: minimalFmp4WithAacBytes(),
				name: "speaking-frag.mp4",
				mime: "video/mp4",
				expectedMime: "audio/mp4",
				expectedExt: ".m4a",
			},
			{
				label: "WebM Opus",
				bytes: minimalVideoWebmWithOpusBytes(),
				name: "speaking-rec.webm",
				mime: "video/webm",
				expectedMime: "audio/webm",
				expectedExt: ".webm",
			},
		];

		for (const item of cases) {
			// Reset DB tables per iteration cleanly
			const client = createClient({ url: ":memory:" });
			db = drizzle(client, { schema }) as unknown as Db;
			await migrateTestDb(db as never, { migrationsFolder: MIGRATIONS_DIR });

			const oldKey = `quiz-media/org-1/att-1/old-${item.label}`;
			await seedSpeakingAttempt({
				mediaKey: oldKey,
				mediaName: item.name,
				mediaType: item.mime,
				mediaSize: item.bytes.byteLength,
				mediaUploadedAt: originalUploadedAt,
			});
			const startedAt = new Date(fakeNowMs);
			await db.insert(schema.speakingTranscriptAnalysis).values({
				attemptId: "att-1",
				orgId: "org-1",
				mediaKey: oldKey,
				status: "processing",
				startedAt,
				updatedAt: startedAt,
			});

			const objects = new Map<
				string,
				{ bytes: Uint8Array; contentType: string }
			>([[oldKey, { bytes: item.bytes, contentType: item.mime }]]);
			const getKeys: string[] = [];
			const putKeys: string[] = [];
			const deletedKeys: string[] = [];
			const bg: Promise<unknown>[] = [];

			const store: MediaStore = {
				async head(key) {
					const o = objects.get(key);
					return o
						? { size: o.bytes.byteLength, contentType: o.contentType }
						: null;
				},
				async put(key, body, { contentType }) {
					putKeys.push(key);
					const b = new Uint8Array(await new Response(body).arrayBuffer());
					objects.set(key, { bytes: b, contentType });
				},
				async get(key, range) {
					getKeys.push(key);
					const o = objects.get(key);
					if (!o) return null;
					const start = range?.offset ?? 0;
					const end =
						range?.length !== undefined
							? Math.min(o.bytes.byteLength, start + range.length)
							: o.bytes.byteLength;
					const slice = o.bytes.subarray(start, end);
					return {
						body: new Response(slice).body as ReadableStream<Uint8Array>,
						contentType: o.contentType,
						size: o.bytes.byteLength,
						range: range
							? { offset: start, length: slice.byteLength }
							: undefined,
					};
				},
				async delete(key) {
					deletedKeys.push(key);
					objects.delete(key);
				},
			};

			let transcribedAudioBytes = 0;
			let transcribedMime = "";
			const baseAnalyzer = createFakeSpeakingAnalyzer({
				transcript: "Short reply under fifteen words.",
			});
			const analyzer = {
				...baseAnalyzer,
				async transcribe(
					audio: Parameters<typeof baseAnalyzer.transcribe>[0],
					signal?: AbortSignal,
				) {
					transcribedAudioBytes = audio.bytes.byteLength;
					transcribedMime = audio.mime;
					return baseAnalyzer.transcribe(audio, signal);
				},
			};

			await runClaimedSpeakingAnalysis(
				{
					getDb: () => db,
					getMediaStore: () => store,
					getSpeakingTranscriptAnalyzer: () => analyzer,
					runInBackground: (p) => {
						bg.push(p);
					},
					now: () => new Date(fakeNowMs),
				},
				{ attemptId: "att-1", orgId: "org-1", startedAt, mode: "full" },
			);
			await Promise.all(bg);

			expect(putKeys, item.label).toHaveLength(1);
			const newKey = putKeys[0] ?? "";
			expect(newKey, item.label).not.toBe("");
			expect(newKey, item.label).not.toBe(oldKey);
			// Không tải lại newKey từ R2 trước STT
			expect(getKeys.includes(newKey), item.label).toBe(false);
			expect(deletedKeys, item.label).toEqual([oldKey]);
			expect(objects.has(oldKey), item.label).toBe(false);
			expect(objects.has(newKey), item.label).toBe(true);
			expect(transcribedMime, item.label).toBe(item.expectedMime);
			expect(transcribedAudioBytes, item.label).toBeGreaterThan(0);

			const [attemptRow] = await db
				.select()
				.from(schema.quizAttempt)
				.where(eq(schema.quizAttempt.id, "att-1"));
			expect(attemptRow?.mediaKey, item.label).toBe(newKey);
			expect(
				attemptRow?.mediaName?.endsWith(item.expectedExt),
				item.label,
			).toBe(true);
			expect(attemptRow?.mediaType, item.label).toBe(item.expectedMime);
			expect(attemptRow?.mediaSize, item.label).toBe(transcribedAudioBytes);
			expect(attemptRow?.mediaUploadedAt?.toISOString(), item.label).toBe(
				originalUploadedAt.toISOString(),
			);

			const [analysisRow] = await db
				.select()
				.from(schema.speakingTranscriptAnalysis)
				.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
			expect(analysisRow?.mediaKey, item.label).toBe(newKey);
			expect(analysisRow?.status, item.label).toBe("ready");
		}
	});

	test("BR-002 early guard: video đã chốt điểm -> LOCKED, 0 R2/DB mutation", async () => {
		const videoBytes = minimalVideoMp4WithAacBytes();
		const oldKey = "quiz-media/org-1/att-1/graded.mp4";
		await seedSpeakingAttempt({
			mediaKey: oldKey,
			mediaName: "graded.mp4",
			mediaType: "video/mp4",
			mediaSize: videoBytes.byteLength,
			gradedAt: new Date("2026-12-12T10:00:00.000Z"),
		});
		const startedAt = new Date(fakeNowMs);
		await db.insert(schema.speakingTranscriptAnalysis).values({
			attemptId: "att-1",
			orgId: "org-1",
			mediaKey: oldKey,
			status: "processing",
			startedAt,
			updatedAt: startedAt,
		});

		let storeReads = 0;
		let storePuts = 0;
		let storeDeletes = 0;
		const store: MediaStore = {
			async put() {
				storePuts += 1;
			},
			async get() {
				storeReads += 1;
				return null;
			},
			async delete() {
				storeDeletes += 1;
			},
		};
		let transcribeCalls = 0;
		const baseAnalyzer = createFakeSpeakingAnalyzer();
		await runClaimedSpeakingAnalysis(
			{
				getDb: () => db,
				getMediaStore: () => store,
				getSpeakingTranscriptAnalyzer: () => ({
					...baseAnalyzer,
					async transcribe(audio, signal) {
						transcribeCalls += 1;
						return baseAnalyzer.transcribe(audio, signal);
					},
				}),
				now: () => new Date(fakeNowMs),
			},
			{ attemptId: "att-1", orgId: "org-1", startedAt, mode: "full" },
		);

		expect(storeReads).toBe(0);
		expect(storePuts).toBe(0);
		expect(storeDeletes).toBe(0);
		expect(transcribeCalls).toBe(0);
		const [att] = await db
			.select()
			.from(schema.quizAttempt)
			.where(eq(schema.quizAttempt.id, "att-1"));
		expect(att?.mediaKey).toBe(oldKey);
		expect(att?.mediaType).toBe("video/mp4");
		const [an] = await db
			.select()
			.from(schema.speakingTranscriptAnalysis)
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
		expect(an?.status).toBe("failed");
		expect(an?.errorCode).toBe(SPEAKING_ANALYSIS_ERROR_CODES.LOCKED);
	});

	test("BR-002 race & CAS loss: chốt điểm hoặc worker khác thắng CAS giữa lúc tách -> xóa bù newKey, giữ oldKey, 0 STT", async () => {
		// Case A: GV chốt điểm đúng lúc worker đang put(newKey)
		const videoBytes = minimalVideoMp4WithAacBytes();
		const oldKey = "quiz-media/org-1/att-1/race.mp4";
		await seedSpeakingAttempt({
			mediaKey: oldKey,
			mediaName: "race.mp4",
			mediaType: "video/mp4",
			mediaSize: videoBytes.byteLength,
		});
		const startedAt = new Date(fakeNowMs);
		await db.insert(schema.speakingTranscriptAnalysis).values({
			attemptId: "att-1",
			orgId: "org-1",
			mediaKey: oldKey,
			status: "processing",
			startedAt,
			updatedAt: startedAt,
		});

		const objects = new Map<string, { bytes: Uint8Array; contentType: string }>(
			[[oldKey, { bytes: videoBytes, contentType: "video/mp4" }]],
		);
		const deleted: string[] = [];
		const bg: Promise<unknown>[] = [];
		let putKey = "";
		let transcribeCalls = 0;

		const store: MediaStore = {
			async put(key, body, { contentType }) {
				putKey = key;
				objects.set(key, {
					bytes: new Uint8Array(await new Response(body).arrayBuffer()),
					contentType,
				});
				// Simulate teacher publishing grade concurrently right as put completes
				await db
					.update(schema.quizAttempt)
					.set({ gradedAt: new Date(fakeNowMs + 500) })
					.where(eq(schema.quizAttempt.id, "att-1"));
			},
			async get(key) {
				const o = objects.get(key);
				if (!o) return null;
				return {
					body: new Response(o.bytes).body as ReadableStream<Uint8Array>,
					contentType: o.contentType,
					size: o.bytes.byteLength,
				};
			},
			async delete(key) {
				deleted.push(key);
				objects.delete(key);
			},
		};
		const baseAnalyzer = createFakeSpeakingAnalyzer();
		await runClaimedSpeakingAnalysis(
			{
				getDb: () => db,
				getMediaStore: () => store,
				getSpeakingTranscriptAnalyzer: () => ({
					...baseAnalyzer,
					async transcribe(audio, signal) {
						transcribeCalls += 1;
						return baseAnalyzer.transcribe(audio, signal);
					},
				}),
				runInBackground: (p) => {
					bg.push(p);
				},
				now: () => new Date(fakeNowMs),
			},
			{ attemptId: "att-1", orgId: "org-1", startedAt, mode: "full" },
		);
		await Promise.all(bg);

		expect(transcribeCalls).toBe(0);
		expect(deleted).toEqual([putKey]);
		expect(objects.has(oldKey)).toBe(true);
		const [att] = await db
			.select()
			.from(schema.quizAttempt)
			.where(eq(schema.quizAttempt.id, "att-1"));
		expect(att?.mediaKey).toBe(oldKey);
		const [an] = await db
			.select()
			.from(schema.speakingTranscriptAnalysis)
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
		expect(an?.status).toBe("failed");
		expect(an?.errorCode).toBe(SPEAKING_ANALYSIS_ERROR_CODES.LOCKED);

		// Case B: CAS thua do worker khác đã đổi mediaKey trước
		const client2 = createClient({ url: ":memory:" });
		db = drizzle(client2, { schema }) as unknown as Db;
		await migrateTestDb(db as never, { migrationsFolder: MIGRATIONS_DIR });
		await seedSpeakingAttempt({
			mediaKey: oldKey,
			mediaName: "race.mp4",
			mediaType: "video/mp4",
			mediaSize: videoBytes.byteLength,
		});
		await db.insert(schema.speakingTranscriptAnalysis).values({
			attemptId: "att-1",
			orgId: "org-1",
			mediaKey: oldKey,
			status: "processing",
			startedAt,
			updatedAt: startedAt,
		});
		const objects2 = new Map<
			string,
			{ bytes: Uint8Array; contentType: string }
		>([[oldKey, { bytes: videoBytes, contentType: "video/mp4" }]]);
		const deleted2: string[] = [];
		const bg2: Promise<unknown>[] = [];
		let putKey2 = "";
		let transcribeCalls2 = 0;

		await runClaimedSpeakingAnalysis(
			{
				getDb: () => db,
				getMediaStore: () => ({
					async put(key, body, { contentType }) {
						putKey2 = key;
						objects2.set(key, {
							bytes: new Uint8Array(await new Response(body).arrayBuffer()),
							contentType,
						});
						await db
							.update(schema.quizAttempt)
							.set({ mediaKey: "quiz-media/org-1/att-1/winner-key" })
							.where(eq(schema.quizAttempt.id, "att-1"));
					},
					async get(key) {
						const o = objects2.get(key);
						if (!o) return null;
						return {
							body: new Response(o.bytes).body as ReadableStream<Uint8Array>,
							contentType: o.contentType,
							size: o.bytes.byteLength,
						};
					},
					async delete(key) {
						deleted2.push(key);
						objects2.delete(key);
					},
				}),
				getSpeakingTranscriptAnalyzer: () => ({
					...baseAnalyzer,
					async transcribe(audio, signal) {
						transcribeCalls2 += 1;
						return baseAnalyzer.transcribe(audio, signal);
					},
				}),
				runInBackground: (p) => {
					bg2.push(p);
				},
				now: () => new Date(fakeNowMs),
			},
			{ attemptId: "att-1", orgId: "org-1", startedAt, mode: "full" },
		);
		await Promise.all(bg2);
		expect(transcribeCalls2).toBe(0);
		expect(deleted2).toEqual([putKey2]);
		expect(objects2.has(oldKey)).toBe(true);
	});

	test("error mapping server extraction: video câm -> NO_AUDIO_TRACK, corrupt -> AUDIO_EXTRACT_FAILED, audio > 25MB hoặc raw > 50MB -> AUDIO_TOO_LARGE", async () => {
		const analyzer = createFakeSpeakingAnalyzer();
		const runWithMedia = async (opts: {
			bytes: Uint8Array;
			mime: string;
			declaredSize?: number;
		}) => {
			const client = createClient({ url: ":memory:" });
			db = drizzle(client, { schema }) as unknown as Db;
			await migrateTestDb(db as never, { migrationsFolder: MIGRATIONS_DIR });
			const key = "quiz-media/org-1/att-1/test.mp4";
			await seedSpeakingAttempt({
				mediaKey: key,
				mediaName: "test.mp4",
				mediaType: opts.mime,
				mediaSize: opts.declaredSize ?? opts.bytes.byteLength,
			});
			const startedAt = new Date(fakeNowMs);
			await db.insert(schema.speakingTranscriptAnalysis).values({
				attemptId: "att-1",
				orgId: "org-1",
				mediaKey: key,
				status: "processing",
				startedAt,
				updatedAt: startedAt,
			});
			let storeGetCalls = 0;
			const store: MediaStore = {
				async put() {},
				async get() {
					storeGetCalls += 1;
					return {
						body: new Response(opts.bytes).body as ReadableStream<Uint8Array>,
						contentType: opts.mime,
						size: opts.bytes.byteLength,
					};
				},
				async delete() {},
			};
			await runClaimedSpeakingAnalysis(
				{
					getDb: () => db,
					getMediaStore: () => store,
					getSpeakingTranscriptAnalyzer: () => analyzer,
					now: () => new Date(fakeNowMs),
				},
				{ attemptId: "att-1", orgId: "org-1", startedAt, mode: "full" },
			);
			const [an] = await db
				.select()
				.from(schema.speakingTranscriptAnalysis)
				.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
			return { code: an?.errorCode ?? null, storeGetCalls };
		};

		// Video không có audio track
		expect(
			(
				await runWithMedia({
					bytes: minimalVideoMp4WithoutAudioBytes(),
					mime: "video/mp4",
				})
			).code,
		).toBe(SPEAKING_ANALYSIS_ERROR_CODES.NO_AUDIO_TRACK);

		// Video corrupt container
		expect(
			(
				await runWithMedia({
					bytes: new TextEncoder().encode("not a valid mp4 container"),
					mime: "video/mp4",
				})
			).code,
		).toBe(SPEAKING_ANALYSIS_ERROR_CODES.AUDIO_EXTRACT_FAILED);

		// Video có audio track vượt 25 MB (fake stsz size > 25 MB)
		expect(
			(
				await runWithMedia({
					bytes: minimalVideoMp4WithAacBytes({
						audioPayloadSize: SPEAKING_ANALYSIS_AUDIO_MAX_BYTES + 1024,
						videoPayloadSize: 64,
					}),
					mime: "video/mp4",
				})
			).code,
		).toBe(SPEAKING_ANALYSIS_ERROR_CODES.AUDIO_TOO_LARGE);

		// Raw legacy video > 50 MB bị chặn trước khi đọc store
		const oversizedRaw = await runWithMedia({
			bytes: new Uint8Array(64),
			mime: "video/mp4",
			declaredSize: QUIZ_MEDIA_MAX_BYTES + 1,
		});
		expect(oversizedRaw.code).toBe(
			SPEAKING_ANALYSIS_ERROR_CODES.AUDIO_TOO_LARGE,
		);
		expect(oversizedRaw.storeGetCalls).toBe(0);
	});

	test("multi-file happy path: [File 1..3] Zero-PII, wordCount excludes labels, omitted skippedFiles, and v2 fingerprint", async () => {
		const objects = new Map<
			string,
			{ bytes: Uint8Array; contentType: string }
		>();
		const now = new Date(fakeNowMs);
		const mediaSpecs = [
			{
				id: "m-1",
				position: 1,
				key: "quiz-media/org-1/att-1/m-1.mp3",
				name: "NguyenVanA_0901234567_Part1.mp3",
				bytes: mp3Bytes(64, 1),
			},
			{
				id: "m-2",
				position: 2,
				key: "quiz-media/org-1/att-1/m-2.mp3",
				name: "NguyenVanA_0901234567_Part2.mp3",
				bytes: mp3Bytes(80, 2),
			},
			{
				id: "m-3",
				position: 3,
				key: "quiz-media/org-1/att-1/m-3.mp3",
				name: "NguyenVanA_0901234567_Part3.mp3",
				bytes: mp3Bytes(96, 3),
			},
		];

		await seedSpeakingAttempt({
			mediaKey: mediaSpecs[0]?.key ?? null,
			mediaName: mediaSpecs[0]?.name,
			mediaType: "audio/mpeg",
			mediaSize: mediaSpecs[0]?.bytes.byteLength ?? 0,
		});
		for (const item of mediaSpecs) {
			objects.set(item.key, { bytes: item.bytes, contentType: "audio/mpeg" });
			await db.insert(schema.quizAttemptMedia).values({
				id: item.id,
				attemptId: "att-1",
				orgId: "org-1",
				position: item.position,
				mediaKey: item.key,
				mediaName: item.name,
				mediaType: "audio/mpeg",
				mediaSize: item.bytes.byteLength,
				uploadedAt: now,
			});
		}

		const fingerprint = await computeSpeakingMediaFingerprint(
			mediaSpecs.map((m) => ({ mediaKey: m.key })),
		);
		expect(fingerprint.startsWith("v2:")).toBe(true);

		const store: MediaStore = {
			async put() {},
			async get(key) {
				const o = objects.get(key);
				if (!o) return null;
				return {
					body: new Response(o.bytes).body as ReadableStream<Uint8Array>,
					contentType: o.contentType,
					size: o.bytes.byteLength,
				};
			},
			async delete() {},
		};

		const baseAnalyzer = createFakeSpeakingAnalyzer();
		let analyzedTranscript = "";
		let callIdx = 0;
		const perFileTexts = [
			"I really enjoy reading books in my spare time.",
			"Reading helps me relax after working hours and learn vocabulary.",
			"My favorite author writes mystery novels set in London.",
		];
		const analyzer = {
			...baseAnalyzer,
			async transcribe() {
				const text = perFileTexts[callIdx] ?? "";
				callIdx += 1;
				return text;
			},
			async startAnalysis(
				input: Parameters<typeof baseAnalyzer.startAnalysis>[0],
				signal: AbortSignal,
			) {
				analyzedTranscript = input.transcript;
				return baseAnalyzer.startAnalysis(input, signal);
			},
		};

		const startedAt = new Date(fakeNowMs);
		await db.insert(schema.speakingTranscriptAnalysis).values({
			attemptId: "att-1",
			orgId: "org-1",
			mediaKey: fingerprint,
			status: "processing",
			startedAt,
			updatedAt: startedAt,
		});

		const deps: SpeakingAnalysisServiceDeps = {
			getDb: () => db,
			getMediaStore: () => store,
			getSpeakingTranscriptAnalyzer: () => analyzer,
			now: () => new Date(fakeNowMs),
		};

		await runClaimedSpeakingAnalysis(deps, {
			attemptId: "att-1",
			orgId: "org-1",
			startedAt,
			mode: "full",
		});

		const [transcribedRow] = await db
			.select()
			.from(schema.speakingTranscriptAnalysis)
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
		expect(transcribedRow?.status).toBe("transcribed");
		if (!transcribedRow) throw new Error("missing row");

		const finalized = await finalizeSpeakingAnalysis(
			deps,
			"att-1",
			"org-1",
			transcribedRow,
		);
		const view = toSpeakingAnalysisView(finalized);
		expect(view.status).toBe("ready");
		expect("skippedFiles" in view).toBe(false);
		expect(analyzedTranscript).toContain("[File 1]");
		expect(analyzedTranscript).toContain("[File 2]");
		expect(analyzedTranscript).toContain("[File 3]");
		// Zero-PII: tên file chứa họ tên + SĐT tuyệt đối không xuất hiện trong transcript hay LLM input
		expect(analyzedTranscript).not.toContain("NguyenVanA");
		expect(analyzedTranscript).not.toContain("0901234567");
		// wordCount đếm 28 từ nói thật (9 + 10 + 9), không đếm nhãn [File 1..3]
		expect(view.wordCount).toBe(28);
	});

	test("mergeSpeakingFileTranscripts splits 40,000-char budget fairly and excludes [File N] from wordCount", () => {
		const shortText = "Short part one answer.";
		const longTwo = Array.from({ length: 5000 }, () => "alpha").join(" ");
		const longThree = Array.from({ length: 5000 }, () => "bravo").join(" ");

		const merged = mergeSpeakingFileTranscripts(
			[
				{
					mediaId: "1",
					position: 1,
					ordinal: 1,
					mediaKey: "k1",
					name: "1.mp3",
					size: 100,
					status: "transcribed",
					transcript: shortText,
				},
				{
					mediaId: "2",
					position: 2,
					ordinal: 2,
					mediaKey: "k2",
					name: "2.mp3",
					size: 100,
					status: "transcribed",
					transcript: longTwo,
				},
				{
					mediaId: "3",
					position: 3,
					ordinal: 3,
					mediaKey: "k3",
					name: "3.mp3",
					size: 100,
					status: "transcribed",
					transcript: longThree,
				},
			],
			3,
			SPEAKING_TRANSCRIPT_MAX,
		);

		expect(merged.transcript.length).toBeLessThanOrEqual(
			SPEAKING_TRANSCRIPT_MAX,
		);
		expect(merged.transcript).toContain(`[File 1]\n${shortText}`);
		expect(merged.transcript).toContain("[File 2]\nalpha");
		expect(merged.transcript).toContain("[File 3]\nbravo");
		expect(merged.wordCount).toBeGreaterThan(1000);
	});

	test("mixed sizes (3 MB + 35 MB + 4 MB) skips 35 MB with 0 RAM (ordinal 2) and succeeds to ready", async () => {
		const now = new Date(fakeNowMs);
		const bigSize = 35 * 1024 * 1024;
		await seedSpeakingAttempt({
			mediaKey: "k-1",
			mediaName: "ok1.mp3",
			mediaType: "audio/mpeg",
			mediaSize: 3 * 1024 * 1024,
		});
		await db.insert(schema.quizAttemptMedia).values([
			{
				id: "m-1",
				attemptId: "att-1",
				orgId: "org-1",
				position: 1,
				mediaKey: "k-1",
				mediaName: "ok1.mp3",
				mediaType: "audio/mpeg",
				mediaSize: 3 * 1024 * 1024,
				uploadedAt: now,
			},
			{
				id: "m-2",
				attemptId: "att-1",
				orgId: "org-1",
				position: 2,
				mediaKey: "k-big",
				mediaName: "huge-audio.mp3",
				mediaType: "audio/mpeg",
				mediaSize: bigSize,
				uploadedAt: now,
			},
			{
				id: "m-3",
				attemptId: "att-1",
				orgId: "org-1",
				position: 3,
				mediaKey: "k-3",
				mediaName: "ok3.mp3",
				mediaType: "audio/mpeg",
				mediaSize: 4 * 1024 * 1024,
				uploadedAt: now,
			},
		]);

		const fetchedKeys: string[] = [];
		const sampleBytes = mp3Bytes(64, 5);
		const store: MediaStore = {
			async put() {},
			async get(key) {
				fetchedKeys.push(key);
				return {
					body: new Response(sampleBytes).body as ReadableStream<Uint8Array>,
					contentType: "audio/mpeg",
					size: sampleBytes.byteLength,
				};
			},
			async delete() {},
		};
		const startedAt = new Date(fakeNowMs);
		await db.insert(schema.speakingTranscriptAnalysis).values({
			attemptId: "att-1",
			orgId: "org-1",
			mediaKey: "v2:mixed",
			status: "processing",
			startedAt,
			updatedAt: startedAt,
		});

		const analyzer = createFakeSpeakingAnalyzer();
		const deps: SpeakingAnalysisServiceDeps = {
			getDb: () => db,
			getMediaStore: () => store,
			getSpeakingTranscriptAnalyzer: () => analyzer,
			now: () => new Date(fakeNowMs),
		};

		await runClaimedSpeakingAnalysis(deps, {
			attemptId: "att-1",
			orgId: "org-1",
			startedAt,
			mode: "full",
		});

		// File #2 (> 25 MB) bị pre-skip không bao giờ chạm store.get
		expect(fetchedKeys).not.toContain("k-big");
		expect(fetchedKeys.sort()).toEqual(["k-1", "k-3"]);

		const [row] = await db
			.select()
			.from(schema.speakingTranscriptAnalysis)
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
		expect(row?.status).toBe("transcribed");
		if (!row) throw new Error("missing row");

		const finalized = await finalizeSpeakingAnalysis(
			deps,
			"att-1",
			"org-1",
			row,
		);
		const view = toSpeakingAnalysisView(finalized);
		expect(view.status).toBe("ready");
		expect(view.transcript).toContain("[File 1]");
		expect(view.transcript).not.toContain("[File 2]");
		expect(view.transcript).toContain("[File 3]");
		expect(view.skippedFiles).toEqual([
			{
				mediaId: "m-2",
				position: 2,
				ordinal: 2,
				name: "huge-audio.mp3",
				size: bigSize,
				reason: "media_too_large",
			},
		]);
	});

	test("all files > 25 MB -> status failed (MEDIA_TOO_LARGE), 0 store.get calls, skippedFiles populated", async () => {
		const now = new Date(fakeNowMs);
		await seedSpeakingAttempt({
			mediaKey: "k-b1",
			mediaName: "big1.mp3",
			mediaType: "audio/mpeg",
			mediaSize: SPEAKING_STT_MAX_BYTES + 100,
		});
		await db.insert(schema.quizAttemptMedia).values([
			{
				id: "mb-1",
				attemptId: "att-1",
				orgId: "org-1",
				position: 1,
				mediaKey: "k-b1",
				mediaName: "big1.mp3",
				mediaType: "audio/mpeg",
				mediaSize: SPEAKING_STT_MAX_BYTES + 100,
				uploadedAt: now,
			},
			{
				id: "mb-2",
				attemptId: "att-1",
				orgId: "org-1",
				position: 2,
				mediaKey: "k-b2",
				mediaName: "big2.mp3",
				mediaType: "audio/mpeg",
				mediaSize: SPEAKING_STT_MAX_BYTES + 200,
				uploadedAt: now,
			},
		]);

		let storeGetCalls = 0;
		const store: MediaStore = {
			async put() {},
			async get() {
				storeGetCalls += 1;
				return null;
			},
			async delete() {},
		};
		const startedAt = new Date(fakeNowMs);
		await db.insert(schema.speakingTranscriptAnalysis).values({
			attemptId: "att-1",
			orgId: "org-1",
			mediaKey: "v2:allbig",
			status: "processing",
			startedAt,
			updatedAt: startedAt,
		});

		await runClaimedSpeakingAnalysis(
			{
				getDb: () => db,
				getMediaStore: () => store,
				getSpeakingTranscriptAnalyzer: () => createFakeSpeakingAnalyzer(),
				now: () => new Date(fakeNowMs),
			},
			{ attemptId: "att-1", orgId: "org-1", startedAt, mode: "full" },
		);

		expect(storeGetCalls).toBe(0);
		const [row] = await db
			.select()
			.from(schema.speakingTranscriptAnalysis)
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
		expect(row).toBeDefined();
		if (!row) throw new Error("missing row");
		const view = toSpeakingAnalysisView(row);
		expect(view.status).toBe("failed");
		expect(view.errorCode).toBe(SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_TOO_LARGE);
		expect(view.skippedFiles).toEqual([
			{
				mediaId: "mb-1",
				position: 1,
				ordinal: 1,
				name: "big1.mp3",
				size: SPEAKING_STT_MAX_BYTES + 100,
				reason: "media_too_large",
			},
			{
				mediaId: "mb-2",
				position: 2,
				ordinal: 2,
				name: "big2.mp3",
				size: SPEAKING_STT_MAX_BYTES + 200,
				reason: "media_too_large",
			},
		]);
	});

	test("multi-pass soft budget yields checkpoint and resumes via finalizeSpeakingAnalysis without re-transcribing pass 1", async () => {
		const now = new Date(fakeNowMs);
		const fileIds = ["mp-1", "mp-2", "mp-3", "mp-4", "mp-5"];
		await seedSpeakingAttempt({
			mediaKey: "k-mp-1",
			mediaName: "p1.mp3",
			mediaType: "audio/mpeg",
			mediaSize: 1024,
		});
		for (let i = 0; i < fileIds.length; i += 1) {
			await db.insert(schema.quizAttemptMedia).values({
				id: fileIds[i] ?? "",
				attemptId: "att-1",
				orgId: "org-1",
				position: i + 1,
				mediaKey: `k-mp-${i + 1}`,
				mediaName: `p${i + 1}.mp3`,
				mediaType: "audio/mpeg",
				mediaSize: 1024,
				uploadedAt: now,
			});
		}

		const sampleBytes = mp3Bytes(64, 1);
		const getCalls: string[] = [];
		const store: MediaStore = {
			async put() {},
			async get(key) {
				getCalls.push(key);
				return {
					body: new Response(sampleBytes).body as ReadableStream<Uint8Array>,
					contentType: "audio/mpeg",
					size: sampleBytes.byteLength,
				};
			},
			async delete() {},
		};

		const baseAnalyzer = createFakeSpeakingAnalyzer();
		let transcribeCount = 0;
		const analyzer = {
			...baseAnalyzer,
			async transcribe() {
				transcribeCount += 1;
				fakeNowMs += 700;
				return `Spoken segment number ${transcribeCount} is very clear.`;
			},
		};

		const bgTasks: Promise<unknown>[] = [];
		const deps: SpeakingAnalysisServiceDeps = {
			getDb: () => db,
			getMediaStore: () => store,
			getSpeakingTranscriptAnalyzer: () => analyzer,
			speakingAnalysisSoftSttBudgetMs: 1000,
			runInBackground: (p) => {
				bgTasks.push(p);
			},
			now: () => new Date(fakeNowMs),
		};

		const startedAt = new Date(fakeNowMs);
		await db.insert(schema.speakingTranscriptAnalysis).values({
			attemptId: "att-1",
			orgId: "org-1",
			mediaKey: "v2:multipass",
			status: "processing",
			startedAt,
			updatedAt: startedAt,
		});

		// Pass 1: vượt soft budget 1000ms sau khi xong 2-3 file đầu -> lưu checkpoint "yielded"
		await runClaimedSpeakingAnalysis(deps, {
			attemptId: "att-1",
			orgId: "org-1",
			startedAt,
			mode: "full",
		});

		const [afterPass1] = await db
			.select()
			.from(schema.speakingTranscriptAnalysis)
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
		expect(afterPass1?.status).toBe("processing");
		const parsedPass1 = parseFileAnalysisProgress(afterPass1?.fileResultsJson);
		expect(parsedPass1?.passState).toBe("yielded");
		expect(parsedPass1?.passCount).toBe(1);
		const doneInPass1 =
			parsedPass1?.files.filter((f) => f.status === "transcribed").length ?? 0;
		expect(doneInPass1).toBeGreaterThanOrEqual(2);
		expect(doneInPass1).toBeLessThan(5);
		const getsInPass1 = getCalls.length;
		expect(getsInPass1).toBe(doneInPass1);

		// Resume Pass 2 qua finalizeSpeakingAnalysis -> chỉ transcribe các file còn pending
		deps.speakingAnalysisSoftSttBudgetMs = 60_000;
		if (!afterPass1) throw new Error("missing pass1 row");
		await finalizeSpeakingAnalysis(deps, "att-1", "org-1", afterPass1);
		await Promise.all(bgTasks.splice(0));

		// Tổng số lần transcribe + store.get đúng bằng 5 (không xử lý lại file đã xong ở pass 1)
		expect(transcribeCount).toBe(5);
		expect(getCalls).toHaveLength(5);

		const [afterPass2] = await db
			.select()
			.from(schema.speakingTranscriptAnalysis)
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
		expect(afterPass2?.status).toBe("transcribed");
		if (!afterPass2) throw new Error("missing pass2 row");

		const finalized = await finalizeSpeakingAnalysis(
			deps,
			"att-1",
			"org-1",
			afterPass2,
		);
		expect(finalized.status).toBe("ready");
		expect(finalized.transcript).toContain("[File 1]");
		expect(finalized.transcript).toContain("[File 5]");
	});

	test("retriggerSpeakingAnalysis detects v2 fingerprint change across mediaItems", async () => {
		const now = new Date(fakeNowMs);
		await seedSpeakingAttempt({
			mediaKey: "k-1",
			mediaName: "one.mp3",
			mediaType: "audio/mpeg",
			mediaSize: 512,
		});
		await db.insert(schema.quizAttemptMedia).values([
			{
				id: "mr-1",
				attemptId: "att-1",
				orgId: "org-1",
				position: 1,
				mediaKey: "k-1",
				mediaName: "one.mp3",
				mediaType: "audio/mpeg",
				mediaSize: 512,
				uploadedAt: now,
			},
			{
				id: "mr-2",
				attemptId: "att-1",
				orgId: "org-1",
				position: 2,
				mediaKey: "k-2",
				mediaName: "two.mp3",
				mediaType: "audio/mpeg",
				mediaSize: 512,
				uploadedAt: now,
			},
		]);

		// Row phân tích cũ chỉ khớp mediaKey file #1 -> khi truyền đủ 2 mediaItems, fingerprint đổi sang v2:...
		await db.insert(schema.speakingTranscriptAnalysis).values({
			attemptId: "att-1",
			orgId: "org-1",
			mediaKey: "k-1",
			status: "ready",
			transcript: "Old single file transcript that should be replaced.",
			wordCount: 8,
			startedAt: new Date(fakeNowMs - 60_000),
			completedAt: new Date(fakeNowMs - 55_000),
			updatedAt: new Date(fakeNowMs - 55_000),
		});

		const mediaItems = await loadAttemptMediaList(db, "org-1", {
			id: "att-1",
			mediaKey: "k-1",
			mediaName: "one.mp3",
			mediaType: "audio/mpeg",
			mediaSize: 512,
			mediaUploadedAt: now,
			startedAt: now,
		});
		const bg: Promise<unknown>[] = [];
		const result = await retriggerSpeakingAnalysis(
			{
				getDb: () => db,
				getMediaStore: () => ({
					async put() {},
					async get() {
						return null;
					},
					async delete() {},
				}),
				getSpeakingTranscriptAnalyzer: () => createFakeSpeakingAnalyzer(),
				speakingAnalysisRetryCooldownMs: 0,
				runInBackground: (p) => {
					bg.push(p);
				},
				now: () => new Date(fakeNowMs),
			},
			{
				id: "att-1",
				mediaKey: "k-1",
				gradedAt: null,
				gradeScores: null,
				mediaItems,
			},
			"org-1",
			"u-teacher-1",
			"reanalyze",
		);
		await Promise.all(bg);

		expect(result.ok).toBe(true);
		// Yêu cầu ban đầu là "reanalyze" nhưng vì fingerprint đổi từ "k-1" -> "v2:..." nên chuyển về mode "full" (status processing, transcript rỗng)
		if (result.ok) {
			expect(result.view.status).toBe("processing");
			expect(result.view.transcript).toBe("");
		}
		const [row] = await db
			.select()
			.from(schema.speakingTranscriptAnalysis)
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
		expect(row?.mediaKey.startsWith("v2:")).toBe(true);
	});

	test("P1 regression: intermediate checkpoint D1 failure keeps transcribed file, avoids unhandledRejection, and completes remaining files", async () => {
		const now = new Date(fakeNowMs);
		await seedSpeakingAttempt({
			mediaKey: "k-p1-1",
			mediaName: "p1.mp3",
			mediaType: "audio/mpeg",
			mediaSize: 1024,
		});
		await db.insert(schema.quizAttemptMedia).values([
			{
				id: "m-p1-1",
				attemptId: "att-1",
				orgId: "org-1",
				position: 1,
				mediaKey: "k-p1-1",
				mediaName: "p1.mp3",
				mediaType: "audio/mpeg",
				mediaSize: 1024,
				uploadedAt: now,
			},
			{
				id: "m-p1-2",
				attemptId: "att-1",
				orgId: "org-1",
				position: 2,
				mediaKey: "k-p1-2",
				mediaName: "p2.mp3",
				mediaType: "audio/mpeg",
				mediaSize: 1024,
				uploadedAt: now,
			},
		]);

		const sampleBytes = mp3Bytes(64, 1);
		const store: MediaStore = {
			async put() {},
			async get() {
				return {
					body: new Response(sampleBytes).body as ReadableStream<Uint8Array>,
					contentType: "audio/mpeg",
					size: sampleBytes.byteLength,
				};
			},
			async delete() {},
		};

		const startedAt = new Date(fakeNowMs);
		const fp = await computeSpeakingMediaFingerprint([
			{ mediaKey: "k-p1-1" },
			{ mediaKey: "k-p1-2" },
		]);
		await db.insert(schema.speakingTranscriptAnalysis).values({
			attemptId: "att-1",
			orgId: "org-1",
			mediaKey: fp,
			status: "processing",
			startedAt,
			updatedAt: startedAt,
		});

		// Giả lập D1 lỗi đúng ở lần ghi checkpoint trung gian đầu tiên sau khi STT file #1 thành công.
		let injectedCheckpointError = false;
		const wrapSetBuilder = <T extends object>(builder: T): T =>
			new Proxy(builder, {
				get(obj, prop) {
					const value = Reflect.get(obj, prop, obj);
					if (prop === "set" && typeof value === "function") {
						return (payload: unknown) => {
							const next = (value as (p: unknown) => object).call(obj, payload);
							const rec =
								payload && typeof payload === "object"
									? (payload as Record<string, unknown>)
									: null;
							const isIntermediateCheckpoint =
								!injectedCheckpointError &&
								rec !== null &&
								typeof rec.fileResultsJson === "string" &&
								rec.fileResultsJson.includes('"passState":"running"') &&
								!("status" in rec);
							if (!isIntermediateCheckpoint) return next;
							injectedCheckpointError = true;
							return new Proxy(next, {
								get(setObj, setProp) {
									if (setProp === "where") {
										return () =>
											Promise.reject(
												new Error("D1 transient checkpoint failure"),
											);
									}
									const inner = Reflect.get(setObj, setProp, setObj);
									return typeof inner === "function"
										? (...args: unknown[]) =>
												(inner as (...a: unknown[]) => unknown).apply(
													setObj,
													args,
												)
										: inner;
								},
							});
						};
					}
					if (typeof value === "function") {
						return (...args: unknown[]) => {
							const next = (value as (...a: unknown[]) => unknown).apply(
								obj,
								args,
							);
							return next !== null && typeof next === "object"
								? wrapSetBuilder(next)
								: next;
						};
					}
					return value;
				},
			});

		const flakyDb = new Proxy(db as unknown as object, {
			get(obj, prop) {
				const value = Reflect.get(obj, prop, obj);
				if (prop === "update" && typeof value === "function") {
					return (...args: unknown[]) =>
						wrapSetBuilder(
							(value as (...a: unknown[]) => object).apply(obj, args),
						);
				}
				return typeof value === "function"
					? (...args: unknown[]) =>
							(value as (...a: unknown[]) => unknown).apply(obj, args)
					: value;
			},
		}) as Db;

		const unhandled: unknown[] = [];
		const onUnhandled = (reason: unknown) => {
			unhandled.push(reason);
		};
		process.on("unhandledRejection", onUnhandled);
		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

		try {
			const baseAnalyzer = createFakeSpeakingAnalyzer();
			let idx = 0;
			const texts = [
				"First file speech has enough clear vocabulary and grammar.",
				"Second file speech also provides clear details for grading.",
			];
			const deps: SpeakingAnalysisServiceDeps = {
				getDb: () => flakyDb,
				getMediaStore: () => store,
				getSpeakingTranscriptAnalyzer: () => ({
					...baseAnalyzer,
					async transcribe() {
						const out = texts[idx] ?? "";
						idx += 1;
						return out;
					},
				}),
				now: () => new Date(fakeNowMs),
			};

			await runClaimedSpeakingAnalysis(deps, {
				attemptId: "att-1",
				orgId: "org-1",
				startedAt,
				mode: "full",
			});

			const [transcribedRow] = await db
				.select()
				.from(schema.speakingTranscriptAnalysis)
				.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
			expect(injectedCheckpointError).toBe(true);
			expect(unhandled).toHaveLength(0);
			expect(warnSpy).toHaveBeenCalled();
			expect(transcribedRow?.status).toBe("transcribed");
			if (!transcribedRow) throw new Error("missing transcribed row");

			const progress = parseFileAnalysisProgress(
				transcribedRow.fileResultsJson,
			);
			expect(progress?.files.map((f) => f.status)).toEqual([
				"transcribed",
				"transcribed",
			]);

			const finalized = await finalizeSpeakingAnalysis(
				deps,
				"att-1",
				"org-1",
				transcribedRow,
			);
			const view = toSpeakingAnalysisView(finalized);
			expect(view.status).toBe("ready");
			expect(view.skippedFiles).toBeUndefined();
			expect(view.transcript).toContain("[File 1]");
			expect(view.transcript).toContain("[File 2]");
		} finally {
			process.off("unhandledRejection", onUnhandled);
			warnSpy.mockRestore();
		}
	});

	test("P2 regression: file #2 with mediaSize = 0 does not inherit > 25 MB mirror from file #1", async () => {
		const now = new Date(fakeNowMs);
		const bigSize = SPEAKING_STT_MAX_BYTES + 1024;
		await seedSpeakingAttempt({
			mediaKey: "k-big-1",
			mediaName: "big1.mp3",
			mediaType: "audio/mpeg",
			mediaSize: bigSize,
		});
		await db.insert(schema.quizAttemptMedia).values([
			{
				id: "m-big-1",
				attemptId: "att-1",
				orgId: "org-1",
				position: 1,
				mediaKey: "k-big-1",
				mediaName: "big1.mp3",
				mediaType: "audio/mpeg",
				mediaSize: bigSize,
				uploadedAt: now,
			},
			{
				id: "m-zero-2",
				attemptId: "att-1",
				orgId: "org-1",
				position: 2,
				mediaKey: "k-zero-2",
				mediaName: "small2.mp3",
				mediaType: "audio/mpeg",
				mediaSize: 0,
				uploadedAt: now,
			},
		]);

		const fetchedKeys: string[] = [];
		const sampleBytes = mp3Bytes(64, 1);
		const store: MediaStore = {
			async put() {},
			async get(key) {
				fetchedKeys.push(key);
				if (key !== "k-zero-2") return null;
				return {
					body: new Response(sampleBytes).body as ReadableStream<Uint8Array>,
					contentType: "audio/mpeg",
					size: 2 * 1024 * 1024,
				};
			},
			async delete() {},
		};
		const startedAt = new Date(fakeNowMs);
		await db.insert(schema.speakingTranscriptAnalysis).values({
			attemptId: "att-1",
			orgId: "org-1",
			mediaKey: "v2:mirror-size",
			status: "processing",
			startedAt,
			updatedAt: startedAt,
		});

		const analyzer = createFakeSpeakingAnalyzer();
		const deps: SpeakingAnalysisServiceDeps = {
			getDb: () => db,
			getMediaStore: () => store,
			getSpeakingTranscriptAnalyzer: () => analyzer,
			now: () => new Date(fakeNowMs),
		};

		await runClaimedSpeakingAnalysis(deps, {
			attemptId: "att-1",
			orgId: "org-1",
			startedAt,
			mode: "full",
		});

		expect(fetchedKeys).not.toContain("k-big-1");
		expect(fetchedKeys).toEqual(["k-zero-2"]);

		const [row] = await db
			.select()
			.from(schema.speakingTranscriptAnalysis)
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
		expect(row?.status).toBe("transcribed");
		if (!row) throw new Error("missing row");

		const finalized = await finalizeSpeakingAnalysis(
			deps,
			"att-1",
			"org-1",
			row,
		);
		const view = toSpeakingAnalysisView(finalized);
		expect(view.status).toBe("ready");
		expect(view.transcript).toContain("[File 2]");
		expect(view.skippedFiles).toEqual([
			{
				mediaId: "m-big-1",
				position: 1,
				ordinal: 1,
				name: "big1.mp3",
				size: bigSize,
				reason: "media_too_large",
			},
		]);
	});

	test("P2 regression: mixed multi-file (corrupt legacy video + > 25 MB audio) does not loop auto-recovery on reopen", async () => {
		const now = new Date(fakeNowMs);
		const corruptBytes = new Uint8Array([0x00, 0x01, 0x02, 0x03]);
		const bigAudioSize = SPEAKING_STT_MAX_BYTES + 1024;
		await seedSpeakingAttempt({
			mediaKey: "k-corrupt-vid",
			mediaName: "corrupt.mp4",
			mediaType: "video/mp4",
			mediaSize: corruptBytes.byteLength,
		});
		await db.insert(schema.quizAttemptMedia).values([
			{
				id: "mv-corrupt",
				attemptId: "att-1",
				orgId: "org-1",
				position: 1,
				mediaKey: "k-corrupt-vid",
				mediaName: "corrupt.mp4",
				mediaType: "video/mp4",
				mediaSize: corruptBytes.byteLength,
				uploadedAt: now,
			},
			{
				id: "ma-big",
				attemptId: "att-1",
				orgId: "org-1",
				position: 2,
				mediaKey: "k-big-aud",
				mediaName: "big.mp3",
				mediaType: "audio/mpeg",
				mediaSize: bigAudioSize,
				uploadedAt: now,
			},
		]);

		const mediaItems = await loadAttemptMediaList(db, "org-1", {
			id: "att-1",
			mediaKey: "k-corrupt-vid",
			mediaName: "corrupt.mp4",
			mediaType: "video/mp4",
			mediaSize: corruptBytes.byteLength,
			mediaUploadedAt: now,
			startedAt: now,
		});
		const store: MediaStore = {
			async put() {},
			async head(key) {
				if (key !== "k-corrupt-vid") return null;
				return {
					contentType: "video/mp4",
					size: corruptBytes.byteLength,
				};
			},
			async get(key) {
				if (key !== "k-corrupt-vid") return null;
				return {
					body: new Response(corruptBytes).body as ReadableStream<Uint8Array>,
					contentType: "video/mp4",
					size: corruptBytes.byteLength,
				};
			},
			async delete() {},
		};
		const analyzer = createFakeSpeakingAnalyzer();

		const bg1: Promise<unknown>[] = [];
		const firstView = await resolveSpeakingAnalysisForGrading(
			{
				getDb: () => db,
				getMediaStore: () => store,
				getSpeakingTranscriptAnalyzer: () => analyzer,
				runInBackground: (p) => {
					bg1.push(p);
				},
				now: () => new Date(fakeNowMs),
			},
			{
				id: "att-1",
				mediaKey: "k-corrupt-vid",
				mediaType: "video/mp4",
				gradedAt: null,
				mediaItems,
			},
			"org-1",
		);
		expect(firstView?.status).toBe("processing");
		await Promise.all(bg1);

		const [afterFirst] = await db
			.select()
			.from(schema.speakingTranscriptAnalysis)
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
		expect(afterFirst?.status).toBe("failed");
		expect(afterFirst?.errorCode).toBe(
			SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_TOO_LARGE,
		);
		expect(afterFirst?.fileResultsJson).not.toBeNull();

		// Mở lại lần 2: fileResultsJson !== null nên KHÔNG reset về processing để chạy lại vô hạn.
		const bg2: Promise<unknown>[] = [];
		const secondView = await resolveSpeakingAnalysisForGrading(
			{
				getDb: () => db,
				getMediaStore: () => store,
				getSpeakingTranscriptAnalyzer: () => analyzer,
				runInBackground: (p) => {
					bg2.push(p);
				},
				now: () => new Date(fakeNowMs),
			},
			{
				id: "att-1",
				mediaKey: "k-corrupt-vid",
				mediaType: "video/mp4",
				gradedAt: null,
				mediaItems,
			},
			"org-1",
		);
		expect(bg2).toHaveLength(0);
		expect(secondView?.status).toBe("failed");
		expect(secondView?.errorCode).toBe(
			SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_TOO_LARGE,
		);

		const [afterSecond] = await db
			.select()
			.from(schema.speakingTranscriptAnalysis)
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
		expect(afterSecond?.status).toBe("failed");
	});

	test("P2 regression: concurrent legacy video replacements preserve combined final mediaKey fingerprint", async () => {
		const now = new Date(fakeNowMs);
		const v1Bytes = minimalVideoMp4WithAacBytes();
		const v2Bytes = minimalVideoMp4WithAacBytes({ audioPayloadSize: 160 });
		await seedSpeakingAttempt({
			mediaKey: "k-vid-1",
			mediaName: "clip1.mp4",
			mediaType: "video/mp4",
			mediaSize: v1Bytes.byteLength,
		});
		await db.insert(schema.quizAttemptMedia).values([
			{
				id: "mv-1",
				attemptId: "att-1",
				orgId: "org-1",
				position: 1,
				mediaKey: "k-vid-1",
				mediaName: "clip1.mp4",
				mediaType: "video/mp4",
				mediaSize: v1Bytes.byteLength,
				uploadedAt: now,
			},
			{
				id: "mv-2",
				attemptId: "att-1",
				orgId: "org-1",
				position: 2,
				mediaKey: "k-vid-2",
				mediaName: "clip2.mp4",
				mediaType: "video/mp4",
				mediaSize: v2Bytes.byteLength,
				uploadedAt: now,
			},
		]);

		const objects = new Map<string, { bytes: Uint8Array; contentType: string }>(
			[
				["k-vid-1", { bytes: v1Bytes, contentType: "video/mp4" }],
				["k-vid-2", { bytes: v2Bytes, contentType: "video/mp4" }],
			],
		);
		const deletedKeys: string[] = [];
		const store: MediaStore = {
			async put(key, body, { contentType }) {
				objects.set(key, {
					bytes: new Uint8Array(await new Response(body).arrayBuffer()),
					contentType,
				});
			},
			async head(key) {
				const o = objects.get(key);
				if (!o) return null;
				return { contentType: o.contentType, size: o.bytes.byteLength };
			},
			async get(key, range) {
				const o = objects.get(key);
				if (!o) return null;
				const slice = range
					? o.bytes.slice(range.offset, range.offset + range.length)
					: o.bytes;
				return {
					body: new Response(slice).body as ReadableStream<Uint8Array>,
					contentType: o.contentType,
					size: o.bytes.byteLength,
					...(range ? { range } : {}),
				};
			},
			async delete(key) {
				deletedKeys.push(key);
				objects.delete(key);
			},
		};

		const startedAt = new Date(fakeNowMs);
		const initialFp = await computeSpeakingMediaFingerprint([
			{ mediaKey: "k-vid-1" },
			{ mediaKey: "k-vid-2" },
		]);
		await db.insert(schema.speakingTranscriptAnalysis).values({
			attemptId: "att-1",
			orgId: "org-1",
			mediaKey: initialFp,
			status: "processing",
			startedAt,
			updatedAt: startedAt,
		});

		const bg: Promise<unknown>[] = [];
		const analyzer = createFakeSpeakingAnalyzer();
		const deps: SpeakingAnalysisServiceDeps = {
			getDb: () => db,
			getMediaStore: () => store,
			getSpeakingTranscriptAnalyzer: () => analyzer,
			runInBackground: (p) => {
				bg.push(p);
			},
			now: () => new Date(fakeNowMs),
		};

		await runClaimedSpeakingAnalysis(deps, {
			attemptId: "att-1",
			orgId: "org-1",
			startedAt,
			mode: "full",
		});
		await Promise.all(bg);

		const reloaded = await loadAttemptMediaList(db, "org-1", {
			id: "att-1",
			mediaKey: "k-vid-1",
			mediaName: "clip1.mp4",
			mediaType: "video/mp4",
			mediaSize: v1Bytes.byteLength,
			mediaUploadedAt: now,
			startedAt,
		});
		expect(reloaded).toHaveLength(2);
		expect(reloaded.every((m) => m.mediaType.startsWith("audio/"))).toBe(true);
		const expectedFp = await computeSpeakingMediaFingerprint(reloaded);

		const [row] = await db
			.select()
			.from(schema.speakingTranscriptAnalysis)
			.where(eq(schema.speakingTranscriptAnalysis.attemptId, "att-1"));
		expect(row?.mediaKey).toBe(expectedFp);
		expect(row?.status).toBe("transcribed");
		if (!row) throw new Error("missing row");

		const finalized = await finalizeSpeakingAnalysis(
			deps,
			"att-1",
			"org-1",
			row,
		);
		expect(finalized.status).toBe("ready");
		expect(finalized.mediaKey).toBe(expectedFp);
		expect(finalized.transcript).toContain("[File 1]");
		expect(finalized.transcript).toContain("[File 2]");
		expect(deletedKeys.sort()).toEqual(["k-vid-1", "k-vid-2"]);
	});
});
