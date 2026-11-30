import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import type { AssignmentQuestion } from "@teacher-os/api/contracts";
import * as schema from "@teacher-os/db/schema/index";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { beforeEach, describe, expect, test } from "vitest";
import type { Db } from "../../app";
import { createFakeQuizExplanationGenerator } from "./fake-generator";
import type { QuizExplanationPartInput } from "./generator";
import {
	computePartContentHash,
	EXPLANATION_MISSING_ID_STALE_MS,
	type ExplanationPartSource,
	isPartEligibleForAiExplanation,
	resolveAttemptExplanations,
	resolveExplanationScopeKey,
} from "./service";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../../packages/db/src/migrations", import.meta.url).href,
);

async function makeTestDb(): Promise<Db> {
	const client = createClient({ url: ":memory:" });
	const db = drizzle(client, { schema }) as unknown as Db;
	await migrate(db as never, { migrationsFolder: MIGRATIONS_DIR });
	return db;
}

function makePart(
	overrides: Partial<ExplanationPartSource> = {},
): ExplanationPartSource {
	return {
		promptId: "prompt-1",
		libraryRef: "library_test_part:ltp-1",
		skill: "reading",
		part: "p1",
		type: "mcq",
		title: "Film Sound",
		intro: "<p>Choose the correct answer.</p>",
		passage: "<p>Film sound shapes audience mood.</p>",
		transcript: "",
		optionBank: [],
		questions: [
			{
				stem: "Question 1",
				opts: ["A", "B", "C", "D"],
				answer: "D",
				alts: "",
				type: "mcq",
				pin: null,
			},
			{
				stem: "Question 2",
				opts: ["A", "B", "C", "D"],
				answer: "C",
				alts: "",
				type: "mcq",
				pin: null,
			},
		],
		...overrides,
	};
}

describe("quiz-explanation service", () => {
	let db: Db;

	beforeEach(async () => {
		db = await makeTestDb();
	});

	test("scopeKey dùng libraryRef cho đề thư viện và prompt:<id> cho đề tự soạn", () => {
		expect(
			resolveExplanationScopeKey({
				promptId: "p-1",
				libraryRef: "library_test_part:ltp-42",
			}),
		).toBe("library_test_part:ltp-42");
		expect(
			resolveExplanationScopeKey({ promptId: "p-1", libraryRef: null }),
		).toBe("prompt:p-1");
		expect(
			resolveExplanationScopeKey({ promptId: "p-1", libraryRef: "   " }),
		).toBe("prompt:p-1");
	});

	test("bỏ qua Listening thiếu transcript, cho phép Listening có transcript và Reading/Grammar/Vocab", () => {
		expect(
			isPartEligibleForAiExplanation(
				{ skill: "listening", transcript: "<p>   </p>" },
				[0],
			),
		).toBe(false);
		expect(
			isPartEligibleForAiExplanation(
				{ skill: "listening", transcript: "<p>Speaker A: Welcome.</p>" },
				[0],
			),
		).toBe(true);
		expect(
			isPartEligibleForAiExplanation({ skill: "grammar", transcript: "" }, [0]),
		).toBe(true);
		expect(
			isPartEligibleForAiExplanation({ skill: "reading", transcript: "" }, []),
		).toBe(false);
		expect(
			isPartEligibleForAiExplanation(
				{
					skill: "listening",
					type: "shadowing",
					transcript: "Excuse me.",
					questions: [{ type: "shadowing" }],
				},
				[0],
			),
		).toBe(false);
	});

	test("tạo 1 lần duy nhất cho đề thư viện và tái sử dụng cho các học viên/org khác", async () => {
		const calls = {
			start: 0,
			poll: 0,
			inputs: [] as QuizExplanationPartInput[],
		};
		const generator = createFakeQuizExplanationGenerator({ calls });
		const pending: Promise<unknown>[] = [];
		const deps = {
			getDb: () => db,
			getQuizExplanationGenerator: () => generator,
			runInBackground: (p: Promise<unknown>) => {
				pending.push(p);
			},
		};

		const org1Part = makePart({
			promptId: "org1-prompt",
			libraryRef: "library_test_part:ltp-shared",
		});
		const first = await resolveAttemptExplanations(deps, {
			parts: [org1Part],
			snapshotQuestions: org1Part.questions,
			triggerIfMissing: true,
		});
		expect(first.explanationStatus).toBe("generating");
		expect(calls.start).toBe(1);

		await Promise.all(pending);

		// Lần GET kế tiếp của học viên 1 poll xong và lưu ready
		const secondPoll = await resolveAttemptExplanations(deps, {
			parts: [org1Part],
			snapshotQuestions: org1Part.questions,
			triggerIfMissing: true,
		});
		expect(secondPoll.explanationStatus).toBeUndefined();
		expect(secondPoll.questions[0]?.explanation).toContain("câu 1");
		expect(secondPoll.questions[1]?.explanation).toContain("câu 2");
		expect(calls.poll).toBe(1);

		// Học viên ở org 2 dùng promptId khác nhưng cùng libraryRef → lấy thẳng cache, 0 start/poll thêm
		const org2Part = makePart({
			promptId: "org2-prompt",
			libraryRef: "library_test_part:ltp-shared",
		});
		const third = await resolveAttemptExplanations(deps, {
			parts: [org2Part],
			snapshotQuestions: org2Part.questions,
			triggerIfMissing: true,
		});
		expect(third.explanationStatus).toBeUndefined();
		expect(third.questions[0]?.explanation).toBe(
			secondPoll.questions[0]?.explanation,
		);
		expect(calls.start).toBe(1);
		expect(calls.poll).toBe(1);
	});

	test("giữ nguyên giải thích thủ công và chỉ gửi các câu còn thiếu cho AI", async () => {
		const calls = {
			start: 0,
			poll: 0,
			inputs: [] as QuizExplanationPartInput[],
		};
		const generator = createFakeQuizExplanationGenerator({ calls });
		const pending: Promise<unknown>[] = [];
		const deps = {
			getDb: () => db,
			getQuizExplanationGenerator: () => generator,
			runInBackground: (p: Promise<unknown>) => {
				pending.push(p);
			},
		};

		const manualQ1 = "<p>Giải thích thủ công từ giáo viên.</p>";
		const questions: AssignmentQuestion[] = [
			{
				stem: "Q1",
				opts: ["A", "B"],
				answer: "A",
				alts: "",
				explanation: manualQ1,
			},
			{
				stem: "Q2",
				opts: ["A", "B"],
				answer: "B",
				alts: "",
			},
		];
		const part = makePart({ libraryRef: null, questions });
		await resolveAttemptExplanations(deps, {
			parts: [part],
			snapshotQuestions: questions,
			triggerIfMissing: true,
		});
		await Promise.all(pending);

		expect(calls.inputs[0]?.missingIndices).toEqual([1]);

		const resolved = await resolveAttemptExplanations(deps, {
			parts: [part],
			snapshotQuestions: questions,
			triggerIfMissing: true,
		});
		expect(resolved.questions[0]?.explanation).toBe(manualQ1);
		expect(resolved.questions[1]?.explanation).toContain("câu 2");
	});

	test("chống race condition khi gọi song song: chỉ 1 lượt thắng CAS gọi start", async () => {
		const calls = {
			start: 0,
			poll: 0,
			inputs: [] as QuizExplanationPartInput[],
		};
		const generator = createFakeQuizExplanationGenerator({
			calls,
			delayMs: 10,
		});
		const pending: Promise<unknown>[] = [];
		const deps = {
			getDb: () => db,
			getQuizExplanationGenerator: () => generator,
			runInBackground: (p: Promise<unknown>) => {
				pending.push(p);
			},
		};

		const part = makePart();
		const [a, b] = await Promise.all([
			resolveAttemptExplanations(deps, {
				parts: [part],
				snapshotQuestions: part.questions,
				triggerIfMissing: true,
			}),
			resolveAttemptExplanations(deps, {
				parts: [part],
				snapshotQuestions: part.questions,
				triggerIfMissing: true,
			}),
		]);
		await Promise.all(pending);
		expect(a.explanationStatus).toBe("generating");
		expect(b.explanationStatus).toBe("generating");
		expect(calls.start).toBe(1);
	});

	test("tự phục hồi khi job processing mất responseId quá ngưỡng stale hoặc failed qua cooldown", async () => {
		let currentMs = 1_000_000;
		const calls = {
			start: 0,
			poll: 0,
			inputs: [] as QuizExplanationPartInput[],
		};
		const generator = createFakeQuizExplanationGenerator({ calls });
		const pending: Promise<unknown>[] = [];
		const deps = {
			getDb: () => db,
			getQuizExplanationGenerator: () => generator,
			runInBackground: (p: Promise<unknown>) => {
				pending.push(p);
			},
			now: () => new Date(currentMs),
			retryCooldownMs: 10_000,
		};

		const part = makePart();
		const hash = await computePartContentHash(part, [0, 1]);
		// Chèn row mồ côi bị giết giữa waitUntil (chưa có openaiResponseId)
		await db.insert(schema.quizExplanationCache).values({
			id: "orphan-job",
			scopeKey: resolveExplanationScopeKey(part),
			contentHash: hash,
			status: "processing",
			model: "gpt-6-luna",
			startedAt: new Date(currentMs),
			updatedAt: new Date(currentMs),
		});

		// Quá ngưỡng missingId stale → đánh failed trước
		currentMs += EXPLANATION_MISSING_ID_STALE_MS + 1000;
		const afterStale = await resolveAttemptExplanations(deps, {
			parts: [part],
			snapshotQuestions: part.questions,
			triggerIfMissing: true,
		});
		expect(afterStale.explanationStatus).toBeUndefined();
		expect(calls.start).toBe(0);

		// Qua cooldown → claim lại và tạo mới thành công
		currentMs += 10_000;
		const retried = await resolveAttemptExplanations(deps, {
			parts: [part],
			snapshotQuestions: part.questions,
			triggerIfMissing: true,
		});
		expect(retried.explanationStatus).toBe("generating");
		await Promise.all(pending);
		expect(calls.start).toBe(1);

		const ready = await resolveAttemptExplanations(deps, {
			parts: [part],
			snapshotQuestions: part.questions,
			triggerIfMissing: true,
		});
		expect(ready.explanationStatus).toBeUndefined();
		expect(ready.questions[0]?.explanation).toContain("câu 1");
	});

	test("computePartContentHash đổi khi intro hoặc groups thay đổi, giữ ổn định khi chỉ đổi title wrapper", async () => {
		const base = makePart();
		const hBase = await computePartContentHash(base, [0, 1]);
		const renamedPart: ExplanationPartSource = {
			...base,
			title: "Film Sound Copy Org 2",
		};
		const hRenamed = await computePartContentHash(renamedPart, [0, 1]);
		expect(hRenamed).toBe(hBase);
		const hIntro = await computePartContentHash(
			{ ...base, intro: "<p>Updated instructions</p>" },
			[0, 1],
		);
		const hGroups = await computePartContentHash(
			{
				...base,
				groups: [
					{
						id: "grp-1",
						startIndex: 0,
						count: 2,
						type: "matching",
						instruction: "<p>Match options</p>",
						optionBank: ["Alpha", "Beta"],
					},
				],
			},
			[0, 1],
		);
		expect(hIntro).not.toBe(hBase);
		expect(hGroups).not.toBe(hBase);
	});
});
