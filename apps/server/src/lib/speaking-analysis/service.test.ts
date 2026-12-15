import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { SPEAKING_ANALYSIS_ERROR_CODES } from "@teacher-os/api/contracts";
import * as schema from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { Db, MediaStore } from "../../app";
import { mp3Bytes } from "../test-media-fixtures";
import {
	createFakeSpeakingAnalyzer,
	FAKE_SPEAKING_TRANSCRIPT,
} from "./fake-analyzer";
import { SPEAKING_ANALYSIS_AUDIO_MAX_BYTES } from "./media";
import {
	finalizeSpeakingAnalysis,
	retriggerSpeakingAnalysis,
	runClaimedSpeakingAnalysis,
	SPEAKING_ANALYSIS_HARD_TIMEOUT_MS,
	SPEAKING_ANALYSIS_MISSING_ID_STALE_MS,
	SPEAKING_ANALYSIS_STALE_AFTER_MS,
	type SpeakingAnalysisServiceDeps,
	triggerSpeakingAnalysisOnSubmit,
} from "./service";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../../packages/db/src/migrations", import.meta.url).href,
);

let db: Db;
let fakeNowMs: number;

async function seedSpeakingAttempt(opts?: {
	mediaKey?: string | null;
	mediaType?: string | null;
	mediaSize?: number | null;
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
		mediaType: opts && "mediaType" in opts ? opts.mediaType : "audio/mpeg",
		mediaSize: opts && "mediaSize" in opts ? opts.mediaSize : 1024,
		startedAt: now,
		submittedAt: now,
		gradedAt: opts?.gradedAt ?? null,
	});
}

beforeEach(async () => {
	fakeNowMs = Date.parse("2026-12-14T10:00:00.000Z");
	const client = createClient({ url: ":memory:" });
	db = drizzle(client, { schema }) as unknown as Db;
	await migrate(db as never, { migrationsFolder: MIGRATIONS_DIR });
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
	test("media guard 3 tầng: > 25MB hoặc .mov chặn trước store.get; fallback hủy stream khi metadata DB null", async () => {
		let storeGetCalls = 0;
		let streamCancelled = false;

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
					contentType: "video/quicktime",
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

		// Case 2: video/quicktime (.mov) ở metadata DB -> chặn trước store.get
		await db
			.update(schema.quizAttempt)
			.set({ mediaSize: 1024, mediaType: "video/quicktime" })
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
			SPEAKING_ANALYSIS_ERROR_CODES.UNSUPPORTED_MEDIA,
		);

		// Case 3: DB mediaType null, object.contentType = video/quicktime -> hủy stream & failed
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
});
