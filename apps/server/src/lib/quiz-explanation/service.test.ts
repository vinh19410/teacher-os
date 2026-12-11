import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import type { AssignmentQuestion } from "@teacher-os/api/contracts";
import { htmlToPlainText } from "@teacher-os/api/rich-text";
import * as schema from "@teacher-os/db/schema/index";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { beforeEach, describe, expect, test } from "vitest";
import type { Db } from "../../app";
import { createFakeQuizExplanationGenerator } from "./fake-generator";
import type {
	QuizExplanationGenerator,
	QuizExplanationPartInput,
} from "./generator";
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

	test("scopeKey dùng libraryRef (bỏ hậu tố @superseded:<id>) cho đề thư viện và prompt:<id> cho đề tự soạn", () => {
		expect(
			resolveExplanationScopeKey({
				promptId: "p-1",
				libraryRef: "library_test_part:ltp-42",
			}),
		).toBe("library_test_part:ltp-42");
		expect(
			resolveExplanationScopeKey({
				promptId: "p-1",
				libraryRef: "library_test_part:ltp-42@superseded:p-old-9",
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
		let releaseStart = () => {};
		const startGate = new Promise<void>((resolve) => {
			releaseStart = resolve;
		});
		const baseGenerator = createFakeQuizExplanationGenerator({ calls });
		const generator: QuizExplanationGenerator = {
			model: baseGenerator.model,
			async start(input, signal) {
				await startGate;
				return baseGenerator.start(input, signal);
			},
			poll: baseGenerator.poll.bind(baseGenerator),
		};
		const pending: Promise<unknown>[] = [];
		const deps = {
			getDb: () => db,
			getQuizExplanationGenerator: () => generator,
			runInBackground: (p: Promise<unknown>) => {
				pending.push(p);
			},
		};

		const part = makePart();
		let a: Awaited<ReturnType<typeof resolveAttemptExplanations>>;
		let b: Awaited<ReturnType<typeof resolveAttemptExplanations>>;
		try {
			[a, b] = await Promise.all([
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
		} finally {
			releaseStart();
			await Promise.all(pending);
		}
		expect(a.explanationStatus).toBe("generating");
		expect(b.explanationStatus).toBe("generating");
		expect(calls.start).toBe(1);
		expect(calls.poll).toBe(0);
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

	test("bản @superseded:<id> và bản active dùng chung cache kèm explanationRefs đã grounded", async () => {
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

		const activePart = makePart({
			promptId: "p-new",
			libraryRef: "library_test_part:ltp-superseded-shared",
		});
		const supersededPart = makePart({
			promptId: "p-old",
			libraryRef: "library_test_part:ltp-superseded-shared@superseded:p-old",
		});

		await resolveAttemptExplanations(deps, {
			parts: [activePart],
			snapshotQuestions: activePart.questions,
			triggerIfMissing: true,
		});
		await Promise.all(pending);

		const activeReady = await resolveAttemptExplanations(deps, {
			parts: [activePart],
			snapshotQuestions: activePart.questions,
			triggerIfMissing: true,
		});
		expect(activeReady.questions[0]?.explanationRefs).toEqual([
			{ quote: "Film sound shapes audience mood.", source: "passage" },
		]);

		const supersededReady = await resolveAttemptExplanations(deps, {
			parts: [supersededPart],
			snapshotQuestions: supersededPart.questions,
			triggerIfMissing: true,
		});
		expect(calls.start).toBe(1);
		expect(supersededReady.questions[0]?.explanation).toBe(
			activeReady.questions[0]?.explanation,
		);
		expect(supersededReady.questions[0]?.explanationRefs).toEqual(
			activeReady.questions[0]?.explanationRefs,
		);
	});

	test("triggerIfMissing=false fallback về cache v:2 (cả scope @superseded: lẫn khi v:3 đang processing) và trả generating=false", async () => {
		const part = makePart({
			promptId: "p-legacy",
			libraryRef: "library_test_part:ltp-legacy@superseded:p-legacy",
			passage: "<p>Author&rsquo;s note on comedy.</p>",
		});
		const encoder = new TextEncoder();
		const v2Payload = JSON.stringify({
			v: 2,
			skill: part.skill,
			type: part.type,
			intro: htmlToPlainText(part.intro),
			passage: htmlToPlainText(part.passage),
			transcript: htmlToPlainText(part.transcript),
			optionBank: part.optionBank,
			groups: [],
			missingIndices: [0, 1],
			questions: part.questions.map((q) => ({
				stem: htmlToPlainText(q.stem),
				opts: q.opts,
				answer: q.answer,
				alts: q.alts,
				type: q.type ?? null,
			})),
		});
		const digest = await crypto.subtle.digest(
			"SHA-256",
			encoder.encode(v2Payload),
		);
		const v2Hash = Array.from(new Uint8Array(digest))
			.map((b) => b.toString(16).padStart(2, "0"))
			.join("");
		const v3Hash = await computePartContentHash(part, [0, 1]);
		expect(v3Hash).not.toBe(v2Hash);

		// Chèn row v:2 lưu dưới raw libraryRef @superseded: cùng row v:3 đang processing
		await db.insert(schema.quizExplanationCache).values([
			{
				id: "cache-v2-legacy",
				scopeKey: "library_test_part:ltp-legacy@superseded:p-legacy",
				contentHash: v2Hash,
				status: "ready",
				model: "gpt-6-luna",
				explanationsJson: JSON.stringify({
					"0": "Giải thích v2 cũ câu 1",
					"1": "Giải thích v2 cũ câu 2",
				}),
				startedAt: new Date(1000),
				completedAt: new Date(2000),
				updatedAt: new Date(2000),
			},
			{
				id: "cache-v3-processing",
				scopeKey: resolveExplanationScopeKey(part),
				contentHash: v3Hash,
				status: "processing",
				model: "gpt-6-luna",
				startedAt: new Date(3000),
				updatedAt: new Date(3000),
			},
		]);

		const res = await resolveAttemptExplanations(
			{
				getDb: () => db,
				now: () => new Date(3500),
			},
			{
				parts: [part],
				snapshotQuestions: part.questions,
				triggerIfMissing: false,
			},
		);
		expect(res.explanationStatus).toBeUndefined();
		expect(res.questions[0]?.explanation).toBe("Giải thích v2 cũ câu 1");
		expect(res.questions[1]?.explanation).toBe("Giải thích v2 cũ câu 2");
	});

	test("ground + sanitize URL/HTML trước khi lưu cache và khi đọc cache; multi-part chỉ lọc passage/transcript ở output của partIndex > 0", async () => {
		const customGenerator: QuizExplanationGenerator = {
			model: "gpt-6-luna",
			async start() {
				return "resp-sanitize";
			},
			async poll() {
				return {
					state: "ready",
					explanations: {
						"0": {
							explanation:
								'Đáp án đúng vì <strong>nội dung</strong> <a href="https://evil.example">mini-ielts.com</a> khớp "Part one passage evidence".',
							refs: [
								{ quote: "part one passage evidence", source: "passage" },
								{ quote: "fabricated quote", source: "passage" },
								{ quote: "Question 1 stem", source: "question" },
							],
						},
					},
				};
			},
		};
		const pending: Promise<unknown>[] = [];
		const deps = {
			getDb: () => db,
			getQuizExplanationGenerator: () => customGenerator,
			runInBackground: (p: Promise<unknown>) => {
				pending.push(p);
			},
		};
		const part1 = makePart({
			promptId: "mp-1",
			libraryRef: "library_test_part:ltp-mp1",
			passage: "<p>Part one passage evidence is here.</p>",
			questions: [
				{
					stem: "Question 1 stem",
					opts: ["A", "B"],
					answer: "A",
					alts: "",
					type: "mcq",
					pin: null,
				},
			],
		});
		const part2 = makePart({
			promptId: "mp-2",
			libraryRef: "library_test_part:ltp-mp2",
			passage: "<p>Part one passage evidence is here.</p>",
			questions: [
				{
					stem: "Question 1 stem",
					opts: ["A", "B"],
					answer: "A",
					alts: "",
					type: "mcq",
					pin: null,
				},
			],
		});

		await resolveAttemptExplanations(deps, {
			parts: [part1, part2],
			snapshotQuestions: [...part1.questions, ...part2.questions],
			triggerIfMissing: true,
		});
		await Promise.all(pending);

		const multiReady = await resolveAttemptExplanations(deps, {
			parts: [part1, part2],
			snapshotQuestions: [...part1.questions, ...part2.questions],
			triggerIfMissing: true,
		});
		expect(multiReady.questions[0]?.explanation).not.toContain("<a");
		expect(multiReady.questions[0]?.explanation).not.toContain("evil.example");
		expect(multiReady.questions[0]?.explanationRefs).toEqual([
			{ quote: "Part one passage evidence", source: "passage" },
			{ quote: "Question 1 stem", source: "question" },
		]);
		// partIndex > 0 trong đề nhiều phần chỉ còn question refs khi emit
		expect(multiReady.questions[1]?.explanationRefs).toEqual([
			{ quote: "Question 1 stem", source: "question" },
		]);

		// Khi part2 được dùng độc lập (1 part) cùng libraryRef, DB vẫn còn nguyên passage ref!
		const soloPart2Ready = await resolveAttemptExplanations(deps, {
			parts: [part2],
			snapshotQuestions: part2.questions,
			triggerIfMissing: true,
		});
		expect(soloPart2Ready.questions[0]?.explanationRefs).toEqual([
			{ quote: "Part one passage evidence", source: "passage" },
			{ quote: "Question 1 stem", source: "question" },
		]);
	});

	test("loại bỏ tag mã hóa entity (&lt;script&gt;/&lt;b&gt;) khỏi explanation và refs khi đọc cache", async () => {
		const part = makePart({
			promptId: "encoded-cache-1",
			libraryRef: "library_test_part:ltp-encoded-cache-1",
		});
		const v3Hash = await computePartContentHash(part, [0, 1]);
		await db.insert(schema.quizExplanationCache).values({
			id: "cache-encoded-tags",
			scopeKey: resolveExplanationScopeKey(part),
			contentHash: v3Hash,
			status: "ready",
			model: "gpt-6-luna",
			explanationsJson: JSON.stringify({
				"0": {
					explanation:
						"Giải thích &lt;script&gt;alert(1)&lt;/script&gt; với &lt;strong&gt;chứng cứ&lt;/strong&gt; khi 5 &lt; 10.",
					refs: [
						{ quote: "&lt;b&gt;bad quote&lt;/b&gt;", source: "passage" },
						{ quote: "Film sound shapes audience mood.", source: "passage" },
					],
				},
			}),
			startedAt: new Date(1000),
			completedAt: new Date(2000),
			updatedAt: new Date(2000),
		});

		const res = await resolveAttemptExplanations(
			{ getDb: () => db },
			{
				parts: [part],
				snapshotQuestions: part.questions,
				triggerIfMissing: false,
			},
		);
		expect(res.questions[0]?.explanation).not.toContain("<script");
		expect(res.questions[0]?.explanation).not.toContain("<strong>");
		expect(res.questions[0]?.explanation).toContain("chứng cứ");
		expect(res.questions[0]?.explanation).toContain("5 < 10.");
		expect(res.questions[0]?.explanationRefs).toEqual([
			{ quote: "Film sound shapes audience mood.", source: "passage" },
		]);
	});
});
