import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import {
	ASSIGNMENT_PROMPT_ERROR_CODES,
	type HistoryListResponse,
	type PracticeCatalogResponse,
	type QuizAttemptDetail,
	type QuizAttemptSummary,
	quizAttemptDetailSchema,
	quizAttemptSummarySchema,
	type StudentQuizDetail,
	studentQuizDetailSchema,
	type TeacherAutoSubmission,
	teacherAutoSubmissionSchema,
} from "@teacher-os/api/contracts";
import { mcpTokenCreateResponseSchema } from "@teacher-os/api/mcp-token-contracts";
import * as schema from "@teacher-os/db/schema/index";
import { and, eq, like } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { beforeAll, describe, expect, test } from "vitest";
import { buildApp, type Db, type ServerApp } from "../app";
import {
	createAssignmentPrompt,
	updateAssignmentPrompt,
} from "../lib/assignments/assignment-service";
import {
	materializePrompts,
	SUPERSEDED_LIBRARY_REF_MARKER,
} from "../lib/study-pack-clone";
import type { SessionUser } from "../session";

const ORIGIN = "http://localhost:8001";
const STUDENT_ORIGIN = "http://localhost:8003";
const CORS_ORIGINS = [ORIGIN, STUDENT_ORIGIN];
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

const VOWEL_COLUMNS = ["/eɪ/\tplace", "/ɒ/\thot", "/ɪ/\tquick", "/ʌ/\tup"];

const VOWEL_QUESTIONS = [
	{
		stem: "built",
		opts: null,
		answer: "C",
		alts: "",
		type: "classify",
		pin: null,
	},
	{
		stem: "hundreds",
		opts: null,
		answer: "D",
		alts: "",
		type: "classify",
		pin: null,
	},
	{
		stem: "long",
		opts: null,
		answer: "B",
		alts: "",
		type: "classify",
		pin: null,
	},
	{
		stem: "say",
		opts: null,
		answer: "A",
		alts: "",
		type: "classify",
		pin: null,
	},
	{
		stem: "under",
		opts: null,
		answer: "D",
		alts: "",
		type: "classify",
		pin: null,
	},
	{
		stem: "space",
		opts: null,
		answer: "A",
		alts: "",
		type: "classify",
		pin: null,
	},
	{
		stem: "rock",
		opts: null,
		answer: "B",
		alts: "",
		type: "classify",
		pin: null,
	},
	{
		stem: "bridge",
		opts: null,
		answer: "C",
		alts: "",
		type: "classify",
		pin: null,
	},
	{
		stem: "lunch",
		opts: null,
		answer: "D",
		alts: "",
		type: "classify",
		pin: null,
	},
	{
		stem: "strange",
		opts: null,
		answer: "A",
		alts: "",
		type: "classify",
		pin: null,
	},
];

describe("classify end-to-end backend: CRUD, lock, student flow, snapshot immutability, study-pack & MCP", () => {
	let app: ServerApp;
	let libsql: Db;
	let mcpToken = "";

	beforeAll(async () => {
		const client = createClient({ url: "file::memory:" });
		const db = drizzle(client, { schema });
		await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
		libsql = db as unknown as Db;

		await libsql.insert(schema.organization).values([
			{ id: "org-1", name: "Communication Academy" },
			{ id: "org-clone", name: "Clone Academy" },
		]);
		await libsql.insert(schema.user).values({
			id: "u-t1",
			name: "Cô Lan",
			email: "teacher@classify.test",
			role: "teacher",
			emailVerified: true,
		});
		await libsql.insert(schema.membership).values({
			id: "mem-1",
			orgId: "org-1",
			userId: "u-t1",
			role: "teacher",
		});
		await libsql.insert(schema.student).values({
			id: "student-1",
			orgId: "org-1",
			name: "Minh Anh",
			email: "minhanh@classify.test",
			phone: "0901112233",
		});
		await libsql.insert(schema.classTable).values({
			id: "class-comm-1",
			orgId: "org-1",
			name: "Giao tiếp A1",
			level: "A1",
			type: "communication",
			mode: "Online",
			schedule: "T2 & T5",
			sessionsDone: 1,
			sessionsTotal: 20,
			status: "active",
		});
		await libsql.insert(schema.enrollment).values({
			id: "enr-1",
			orgId: "org-1",
			classId: "class-comm-1",
			studentId: "student-1",
			status: "active",
		});

		await libsql.insert(schema.assignmentPrompt).values([
			{
				id: "prompt-vowel-live",
				orgId: "org-1",
				task: "task2",
				genre: "",
				skill: "listening",
				part: "s1",
				type: "classify",
				title: "4.2 Vowel sounds /eɪ/ /ɒ/ /ɪ/ /ʌ/",
				band: "6.0",
				source: "Track 1.1",
				prompt: "",
				intro: "<p>Listen and sort each word into the correct column.</p>",
				passage: "",
				transcript: "<p>Secret transcript: built, hundreds...</p>",
				audioName: "Track 1.1.mp3",
				audioUrl: "https://listenaminute.com/a/track-1.1.mp3",
				questions: JSON.stringify(VOWEL_QUESTIONS),
				optionBank: JSON.stringify(VOWEL_COLUMNS),
				note: "Teacher answer notes",
				status: "ready",
			},
			{
				id: "prompt-non-classify-mcq",
				orgId: "org-1",
				task: "task2",
				genre: "",
				skill: "listening",
				part: "s1",
				type: "mcq1",
				title: "Plain MCQ Quiz",
				band: "6.0",
				source: "",
				prompt: "",
				intro: "<p>Choose A, B or C.</p>",
				passage: "",
				transcript: "",
				audioName: "plain.mp3",
				audioUrl: "https://listenaminute.com/a/plain.mp3",
				questions: JSON.stringify([
					{
						stem: "Where is the station?",
						opts: ["Left", "Right", "Ahead"],
						answer: "B",
						alts: "",
						type: "mcq1",
						pin: null,
					},
				]),
				optionBank: "[]",
				note: "",
				status: "ready",
			},
		]);

		for (const [assignmentId, promptId, title] of [
			["ca-vowel-1", "prompt-vowel-live", "4.2 Vowel sounds /eɪ/ /ɒ/ /ɪ/ /ʌ/"],
			["ca-mcq-1", "prompt-non-classify-mcq", "Plain MCQ Quiz"],
		] as const) {
			await libsql.insert(schema.classAssignment).values({
				id: assignmentId,
				orgId: "org-1",
				classId: "class-comm-1",
				promptId,
				title,
				due: "2026-12-25",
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
			teacherEmails: ["teacher@classify.test"],
			getSessionUser: async (headers: Headers): Promise<SessionUser | null> => {
				const key = headers.get("x-test-user");
				if (key === "student-1") {
					return {
						userId: "u-stu-1",
						userName: "Minh Anh",
						email: "minhanh@classify.test",
						emailVerified: true,
						role: "student",
					};
				}
				if (key === "teacher-1") {
					return {
						userId: "u-t1",
						userName: "Cô Lan",
						email: "teacher@classify.test",
						emailVerified: true,
						role: "teacher",
					};
				}
				return null;
			},
			authHandler: () => new Response("auth stub", { status: 404 }),
		});

		const tokenRes = await app.request("/api/mcp-tokens", {
			method: "POST",
			headers: writeHeaders("teacher-1", ORIGIN),
			body: JSON.stringify({ name: "Classify Test Token", expiresInDays: 30 }),
		});
		expect(tokenRes.status).toBe(201);
		mcpToken = mcpTokenCreateResponseSchema.parse(
			await tokenRes.json(),
		).rawToken;
	});

	test("CRUD & updateAssignmentPrompt validates draft->ready, AC-8 isolation, and locks optionBank (including tab example edits) with 409 PROMPT_CONTENT_LOCKED", async () => {
		// Create across all 4 auto-gradable skills
		for (const [skill, part, extra] of [
			[
				"listening",
				"s1",
				{
					audioName: "Track.mp3",
					audioUrl: "https://listenaminute.com/a/track.mp3",
					passage: "",
				},
			],
			["vocabulary", "v1", { audioName: "", passage: "" }],
			["grammar", "g1", { audioName: "", passage: "" }],
			["reading", "p1", { audioName: "", passage: "<p>Passage</p>" }],
		] as const) {
			const created = await createAssignmentPrompt(libsql, "org-1", {
				skill,
				part,
				type: "classify",
				title: `Classify ${skill}`,
				band: "6.0",
				source: "",
				prompt: "",
				passage: extra.passage,
				intro: "<p>Sort items.</p>",
				transcript: "",
				cueTopic: "",
				cuePoints: "",
				audioName: extra.audioName,
				...("audioUrl" in extra ? { audioUrl: extra.audioUrl } : {}),
				imageUrl: "",
				optionBank: ["Col A\texA", "Col B\texB"],
				questions: [
					{ stem: "item 1", opts: null, answer: "A", alts: "B", pin: null },
					{ stem: "item 2", opts: null, answer: "A", alts: "", pin: null },
				],
				note: "",
				status: "ready",
			});
			expect(created.ok, skill).toBe(true);
		}

		// Draft -> ready validation on updateAssignmentPrompt
		const draftRes = await createAssignmentPrompt(libsql, "org-1", {
			skill: "vocabulary",
			part: "v1",
			type: "classify",
			title: "Draft Classify",
			band: "6.0",
			source: "",
			prompt: "",
			passage: "",
			intro: "",
			transcript: "",
			cueTopic: "",
			cuePoints: "",
			audioName: "",
			imageUrl: "",
			optionBank: ["Col A\texA"],
			questions: [
				{ stem: "word", opts: null, answer: "A", alts: "", pin: null },
			],
			note: "",
			status: "draft",
		});
		expect(draftRes.ok).toBe(true);
		if (!draftRes.ok) return;
		const draftId = draftRes.data.id;

		// Only 1 column -> cannot mark ready
		const failOneCol = await updateAssignmentPrompt(libsql, "org-1", draftId, {
			status: "ready",
		});
		expect(failOneCol.ok).toBe(false);

		// Leading empty title before tab rejected
		const failLeadingTab = await updateAssignmentPrompt(
			libsql,
			"org-1",
			draftId,
			{
				optionBank: ["\texA", "Col B"],
			},
		);
		expect(failLeadingTab.ok).toBe(false);

		// Duplicate NFC column titles rejected when ready
		const failDupCols = await updateAssignmentPrompt(libsql, "org-1", draftId, {
			optionBank: ["Tie\u0302\u0301ng Việt", "tiếng việt"],
			status: "ready",
		});
		expect(failDupCols.ok).toBe(false);

		// Out-of-range alts rejected when ready
		const failBadAlt = await updateAssignmentPrompt(libsql, "org-1", draftId, {
			optionBank: ["Col A", "Col B"],
			questions: [
				{ stem: "word", opts: null, answer: "A", alts: "C", pin: null },
			],
			status: "ready",
		});
		expect(failBadAlt.ok).toBe(false);

		// Mixed-type AC-8 rejected on update
		const failMix = await updateAssignmentPrompt(libsql, "org-1", draftId, {
			questions: [
				{
					stem: "word",
					opts: ["A", "B"],
					answer: "A",
					alts: "",
					type: "mcq",
					pin: null,
				},
			],
		});
		expect(failMix.ok).toBe(false);

		// Valid ready update succeeds
		const okReady = await updateAssignmentPrompt(libsql, "org-1", draftId, {
			optionBank: ["Col A\texA", "Col B\texB"],
			questions: [
				{ stem: "word", opts: null, answer: "A", alts: "B", pin: null },
			],
			status: "ready",
		});
		expect(okReady.ok).toBe(true);

		// Assign and start attempt -> optionBank (including example-only edit) is locked with 409
		await libsql.insert(schema.classAssignment).values({
			id: "ca-lock-cls",
			orgId: "org-1",
			classId: "class-comm-1",
			promptId: draftId,
			title: "Draft Classify",
			due: "2026-12-25",
		});
		await libsql.insert(schema.classAssignmentTarget).values({
			id: "target-ca-lock-cls",
			orgId: "org-1",
			assignmentId: "ca-lock-cls",
			studentId: "student-1",
		});
		const startLockRes = await app.request(
			"/api/student/assignments/ca-lock-cls/quiz/start",
			{ method: "POST", headers: writeHeaders(), body: "{}" },
		);
		expect(startLockRes.status).toBe(201);

		const lockedExampleEdit = await updateAssignmentPrompt(
			libsql,
			"org-1",
			draftId,
			{
				optionBank: ["Col A\texChanged", "Col B\texB"],
			},
		);
		expect(lockedExampleEdit).toMatchObject({
			ok: false,
			status: 409,
			code: ASSIGNMENT_PROMPT_ERROR_CODES.CONTENT_LOCKED,
		});

		const metadataEdit = await updateAssignmentPrompt(
			libsql,
			"org-1",
			draftId,
			{
				title: "Renamed Classify Metadata",
				band: "6.5",
				source: "Unit 4",
			},
		);
		expect(metadataEdit.ok).toBe(true);
	});

	test("student quiz lifecycle (4.2 Vowel sounds), non-classify summary with question text, and assignment snapshot immutability", async () => {
		// 1. Non-classify attempt baseline: items carry stem, no optionBank / groups
		const mcqStart = await app.request(
			"/api/student/assignments/ca-mcq-1/quiz/start",
			{ method: "POST", headers: writeHeaders(), body: "{}" },
		);
		expect(mcqStart.status).toBe(201);
		const { attemptId: mcqAttemptId } = (await mcqStart.json()) as {
			attemptId: string;
		};
		expect(
			(
				await app.request(`/api/student/attempts/${mcqAttemptId}/answer`, {
					method: "PATCH",
					headers: writeHeaders(),
					body: JSON.stringify({ q: 0, value: "B" }),
				})
			).status,
		).toBe(200);
		expect(
			(
				await app.request(`/api/student/attempts/${mcqAttemptId}/submit`, {
					method: "POST",
					headers: writeHeaders(),
					body: "{}",
				})
			).status,
		).toBe(200);

		const mcqSummaryRes = await app.request(
			`/api/student/attempts/${mcqAttemptId}`,
			{ headers: STUDENT_HEADERS },
		);
		const mcqSummaryRaw = (await mcqSummaryRes.json()) as Record<
			string,
			unknown
		>;
		expect(quizAttemptSummarySchema.safeParse(mcqSummaryRaw).success).toBe(
			true,
		);
		expect("type" in mcqSummaryRaw).toBe(false);
		const mcqItem = (mcqSummaryRaw.items as Array<Record<string, unknown>>)[0];
		expect(mcqItem?.stem).toBe("Where is the station?");

		// Cột bên của màn chấm nằm cạnh toàn bộ đề nên không lặp lại câu hỏi.
		const mcqGrading = teacherAutoSubmissionSchema.parse(
			await (
				await app.request(`/api/grading/${mcqAttemptId}?v=2`, {
					headers: TEACHER_HEADERS,
				})
			).json(),
		) as TeacherAutoSubmission;
		expect("stem" in (mcqGrading.items[0] ?? {})).toBe(false);

		const mcqDetailRes = await app.request(
			`/api/student/attempts/${mcqAttemptId}/detail`,
			{ headers: STUDENT_HEADERS },
		);
		const mcqDetailRaw = (await mcqDetailRes.json()) as Record<string, unknown>;
		expect(quizAttemptDetailSchema.safeParse(mcqDetailRaw).success).toBe(true);
		expect("optionBank" in mcqDetailRaw).toBe(false);
		expect("groups" in mcqDetailRaw).toBe(false);

		// 2. Classify quiz take (no leak) -> start (snapshot saved) -> autosave -> submit
		const quizRes = await app.request(
			"/api/student/assignments/ca-vowel-1/quiz",
			{ headers: STUDENT_HEADERS },
		);
		expect(quizRes.status).toBe(200);
		const quizRawText = await quizRes.text();
		expect(quizRawText).not.toContain("Secret transcript");
		expect(quizRawText).not.toContain("Teacher answer notes");
		const quizBody = studentQuizDetailSchema.parse(
			JSON.parse(quizRawText),
		) as StudentQuizDetail;
		expect(quizBody.type).toBe("classify");
		expect(quizBody.optionBank).toEqual(VOWEL_COLUMNS);
		expect(quizBody.questions).toHaveLength(10);
		for (const q of quizBody.questions) {
			expect("answer" in q).toBe(false);
			expect("alts" in q).toBe(false);
		}

		const startRes = await app.request(
			"/api/student/assignments/ca-vowel-1/quiz/start",
			{ method: "POST", headers: writeHeaders(), body: "{}" },
		);
		expect(startRes.status).toBe(201);
		const { attemptId } = (await startRes.json()) as { attemptId: string };

		const [dbAttempt] = await libsql
			.select({ optionBankSnapshot: schema.quizAttempt.optionBankSnapshot })
			.from(schema.quizAttempt)
			.where(eq(schema.quizAttempt.id, attemptId));
		expect(dbAttempt?.optionBankSnapshot).toBe(
			JSON.stringify({ optionBank: VOWEL_COLUMNS }),
		);

		// Autosave moves + unassign ""
		await app.request(`/api/student/attempts/${attemptId}/answer`, {
			method: "PATCH",
			headers: writeHeaders(),
			body: JSON.stringify({ q: 9, value: "A" }),
		});
		await app.request(`/api/student/attempts/${attemptId}/answer`, {
			method: "PATCH",
			headers: writeHeaders(),
			body: JSON.stringify({ q: 9, value: "" }),
		});
		// Scenario A: 7 correct, 2 wrong (q4 -> B instead of D, q6 -> D instead of B), 1 skipped (q9 -> "")
		for (const [q, value] of [
			[0, "C"],
			[1, "D"],
			[2, "B"],
			[3, "A"],
			[4, "B"],
			[5, "A"],
			[6, "D"],
			[7, "C"],
			[8, "D"],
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
			{ method: "POST", headers: writeHeaders(), body: "{}" },
		);
		expect(submitRes.status).toBe(200);
		expect(await submitRes.json()).toEqual({
			correctCount: 7,
			wrongCount: 2,
			skippedCount: 1,
			totalCount: 10,
		});

		// 3. Mutate live prompt columns, swap A<->B, and rewrite examples AFTER submit
		await libsql
			.update(schema.assignmentPrompt)
			.set({
				optionBank: JSON.stringify([
					"/ɒ/\tdog",
					"/eɪ/\tmake",
					"/iː/\tsee",
					"/æ/\tcat",
				]),
			})
			.where(eq(schema.assignmentPrompt.id, "prompt-vowel-live"));

		// Summary must read frozen optionBankSnapshot -> clean column titles + stem, zero \t or examples
		const summaryRes = await app.request(`/api/student/attempts/${attemptId}`, {
			headers: STUDENT_HEADERS,
		});
		expect(summaryRes.status).toBe(200);
		const summary = quizAttemptSummarySchema.parse(
			await summaryRes.json(),
		) as QuizAttemptSummary;
		expect(summary.type).toBe("classify");
		expect(summary.classType).toBe("communication");
		expect(summary.items[0]).toEqual({
			verdict: "correct",
			key: "/ɪ/",
			answer: "/ɪ/",
			stem: "built",
		});
		expect(summary.items[4]).toEqual({
			verdict: "wrong",
			key: "/ʌ/",
			answer: "/ɒ/",
			stem: "under",
		});
		expect(summary.items[9]).toEqual({
			verdict: "skipped",
			key: "/eɪ/",
			answer: null,
			stem: "strange",
		});
		for (const item of summary.items) {
			expect(item.key).not.toContain("\t");
			expect(item.answer ?? "").not.toContain("\t");
			expect(item.key).not.toContain("place");
			expect(item.key).not.toContain("make");
		}

		// Detail must preserve original 4 frozen columns + examples
		const detailRes = await app.request(
			`/api/student/attempts/${attemptId}/detail`,
			{ headers: STUDENT_HEADERS },
		);
		expect(detailRes.status).toBe(200);
		const detail = quizAttemptDetailSchema.parse(
			await detailRes.json(),
		) as QuizAttemptDetail;
		expect(detail.type).toBe("classify");
		expect(detail.optionBank).toEqual(VOWEL_COLUMNS);

		// Teacher grading review v=2 must also read frozen snapshot
		const gradingRes = await app.request(`/api/grading/${attemptId}?v=2`, {
			headers: TEACHER_HEADERS,
		});
		expect(gradingRes.status).toBe(200);
		const gradingBody = teacherAutoSubmissionSchema.parse(
			await gradingRes.json(),
		) as TeacherAutoSubmission;
		expect(gradingBody.detail.optionBank).toEqual(VOWEL_COLUMNS);
		expect(gradingBody.items[4]).toEqual({
			verdict: "wrong",
			key: "/ʌ/",
			answer: "/ɒ/",
			stem: "under",
		});
	});

	test("practice classify (single-part & multi-part offset), deleted test snapshot immutability, and Band suppression", async () => {
		// Seed single-part classify practice test & 2-part mixed practice test
		await libsql.insert(schema.assignmentPrompt).values([
			{
				id: "pr-p-single",
				orgId: "org-1",
				task: "task2",
				genre: "",
				skill: "listening",
				part: "s1",
				type: "classify",
				title: "Practice Classify Single",
				band: "6.0",
				prompt: "",
				intro: "<p>Sort words</p>",
				audioName: "p1.mp3",
				audioUrl: "https://listenaminute.com/a/p1.mp3",
				questions: JSON.stringify([
					{ stem: "say", opts: null, answer: "A", alts: "", type: "classify" },
					{ stem: "hot", opts: null, answer: "B", alts: "", type: "classify" },
				]),
				optionBank: JSON.stringify(["/eɪ/\tplace", "/ɒ/\thot"]),
				status: "ready",
			},
			{
				id: "pr-p-part1",
				orgId: "org-1",
				task: "task2",
				genre: "",
				skill: "listening",
				part: "s1",
				type: "mcq1",
				title: "Practice Part 1",
				band: "6.0",
				prompt: "",
				intro: "",
				audioName: "p2a.mp3",
				audioUrl: "https://listenaminute.com/a/p2a.mp3",
				questions: JSON.stringify([
					{
						stem: "Q1",
						opts: ["X", "Y", "Z"],
						answer: "A",
						alts: "",
						type: "mcq1",
					},
				]),
				optionBank: "[]",
				status: "ready",
			},
			{
				id: "pr-p-part2",
				orgId: "org-1",
				task: "task2",
				genre: "",
				skill: "listening",
				part: "s2",
				type: "classify",
				title: "Practice Part 2 Classify",
				band: "6.0",
				prompt: "",
				intro: "",
				audioName: "p2b.mp3",
				audioUrl: "https://listenaminute.com/a/p2b.mp3",
				questions: JSON.stringify([
					{
						stem: "wordA",
						opts: null,
						answer: "A",
						alts: "",
						type: "classify",
					},
					{
						stem: "wordB",
						opts: null,
						answer: "B",
						alts: "",
						type: "classify",
					},
				]),
				optionBank: JSON.stringify(["Group One\tex1", "Group Two\tex2"]),
				status: "ready",
			},
		]);

		await libsql.insert(schema.assignmentTest).values([
			{
				id: "pt-single-cls",
				orgId: "org-1",
				title: "Practice Single Classify",
				skill: "listening",
				status: "ready",
			},
			{
				id: "pt-multi-cls",
				orgId: "org-1",
				title: "Practice Multi Classify",
				skill: "listening",
				status: "ready",
			},
		]);
		await libsql.insert(schema.assignmentTestPart).values([
			{
				id: "ptp-single-1",
				testId: "pt-single-cls",
				promptId: "pr-p-single",
				part: "s1",
				position: 0,
			},
			{
				id: "ptp-multi-1",
				testId: "pt-multi-cls",
				promptId: "pr-p-part1",
				part: "s1",
				position: 0,
			},
			{
				id: "ptp-multi-2",
				testId: "pt-multi-cls",
				promptId: "pr-p-part2",
				part: "s2",
				position: 1,
			},
		]);

		// Multi-part pre-start quiz GET exposes flattened groups with offset startIndex=1
		const preStartMultiRes = await app.request(
			"/api/student/practice/pt-multi-cls/quiz",
			{ headers: STUDENT_HEADERS },
		);
		expect(preStartMultiRes.status).toBe(200);
		const preStartMulti = studentQuizDetailSchema.parse(
			await preStartMultiRes.json(),
		);
		expect(preStartMulti.groups).toEqual([
			{
				id: "part-1",
				type: "mcq1",
				instruction: "",
				startIndex: 0,
				count: 1,
				optionBank: [],
			},
			{
				id: "part-2",
				type: "classify",
				instruction: "",
				startIndex: 1,
				count: 2,
				optionBank: ["Group One\tex1", "Group Two\tex2"],
			},
		]);

		// Start & submit single-part and multi-part attempts
		const startSingleRes = await app.request(
			"/api/student/practice/pt-single-cls/attempts",
			{ method: "POST", headers: writeHeaders(), body: "{}" },
		);
		expect(startSingleRes.status).toBe(201);
		const { attemptId: singleAttId } = (await startSingleRes.json()) as {
			attemptId: string;
		};

		await app.request(`/api/student/attempts/${singleAttId}/answer`, {
			method: "PATCH",
			headers: writeHeaders(),
			body: JSON.stringify({ q: 0, value: "A" }),
		});
		await app.request(`/api/student/attempts/${singleAttId}/answer`, {
			method: "PATCH",
			headers: writeHeaders(),
			body: JSON.stringify({ q: 1, value: "B" }),
		});
		await app.request(`/api/student/attempts/${singleAttId}/submit`, {
			method: "POST",
			headers: writeHeaders(),
			body: "{}",
		});

		const startMultiRes = await app.request(
			"/api/student/practice/pt-multi-cls/attempts",
			{ method: "POST", headers: writeHeaders(), body: "{}" },
		);
		expect(startMultiRes.status).toBe(201);
		const { attemptId: multiAttId } = (await startMultiRes.json()) as {
			attemptId: string;
		};
		await app.request(`/api/student/attempts/${multiAttId}/answer`, {
			method: "PATCH",
			headers: writeHeaders(),
			body: JSON.stringify({ q: 0, value: "A" }),
		});
		await app.request(`/api/student/attempts/${multiAttId}/answer`, {
			method: "PATCH",
			headers: writeHeaders(),
			body: JSON.stringify({ q: 1, value: "A" }),
		});
		await app.request(`/api/student/attempts/${multiAttId}/answer`, {
			method: "PATCH",
			headers: writeHeaders(),
			body: JSON.stringify({ q: 2, value: "B" }),
		});
		await app.request(`/api/student/attempts/${multiAttId}/submit`, {
			method: "POST",
			headers: writeHeaders(),
			body: "{}",
		});

		// Verify practice catalog & history suppress IELTS Band for pure classify
		const catalogRes = await app.request(
			"/api/student/practice?skill=listening&facets=1",
			{ headers: STUDENT_HEADERS },
		);
		expect(catalogRes.status).toBe(200);
		const catalog = (await catalogRes.json()) as PracticeCatalogResponse;
		expect(catalog.facets?.types).toContain("classify");
		const singleItem = catalog.items.find((i) => i.testId === "pt-single-cls");
		expect(singleItem?.lastAttempt?.score).toBe("2/2");

		const historyRes = await app.request(
			"/api/student/history?view=list&skill=listening",
			{ headers: STUDENT_HEADERS },
		);
		expect(historyRes.status).toBe(200);
		const history = (await historyRes.json()) as HistoryListResponse;
		const singleHist = history.entries.find((e) => e.attemptId === singleAttId);
		expect(singleHist?.score).toBe("2/2");

		// Mutate prompt banks AND delete both practice tests (test_id becomes NULL)
		await libsql
			.update(schema.assignmentPrompt)
			.set({ optionBank: JSON.stringify(["Mutated 1", "Mutated 2"]) })
			.where(eq(schema.assignmentPrompt.id, "pr-p-single"));
		await libsql
			.update(schema.assignmentPrompt)
			.set({ optionBank: JSON.stringify(["Mutated G1", "Mutated G2"]) })
			.where(eq(schema.assignmentPrompt.id, "pr-p-part2"));
		await libsql
			.delete(schema.assignmentTest)
			.where(eq(schema.assignmentTest.id, "pt-single-cls"));
		await libsql
			.delete(schema.assignmentTest)
			.where(eq(schema.assignmentTest.id, "pt-multi-cls"));

		// Even with deleted test_id = NULL and mutated live prompts, frozen snapshot remains intact!
		const singleSummary = quizAttemptSummarySchema.parse(
			await (
				await app.request(`/api/student/attempts/${singleAttId}`, {
					headers: STUDENT_HEADERS,
				})
			).json(),
		);
		expect(singleSummary.type).toBe("classify");
		expect(singleSummary.items).toEqual([
			{ verdict: "correct", key: "/eɪ/", answer: "/eɪ/", stem: "say" },
			{ verdict: "correct", key: "/ɒ/", answer: "/ɒ/", stem: "hot" },
		]);

		const singleDetail = quizAttemptDetailSchema.parse(
			await (
				await app.request(`/api/student/attempts/${singleAttId}/detail`, {
					headers: STUDENT_HEADERS,
				})
			).json(),
		);
		expect(singleDetail.optionBank).toEqual(["/eɪ/\tplace", "/ɒ/\thot"]);

		const multiSummary = quizAttemptSummarySchema.parse(
			await (
				await app.request(`/api/student/attempts/${multiAttId}`, {
					headers: STUDENT_HEADERS,
				})
			).json(),
		);
		expect(multiSummary.items[0]).toEqual({
			verdict: "correct",
			key: "A",
			answer: "A",
			stem: "Q1",
		});
		expect(multiSummary.items[1]).toEqual({
			verdict: "correct",
			key: "Group One",
			answer: "Group One",
			stem: "wordA",
		});
		expect(multiSummary.items[2]).toEqual({
			verdict: "correct",
			key: "Group Two",
			answer: "Group Two",
			stem: "wordB",
		});

		const multiDetail = quizAttemptDetailSchema.parse(
			await (
				await app.request(`/api/student/attempts/${multiAttId}/detail`, {
					headers: STUDENT_HEADERS,
				})
			).json(),
		);
		expect(multiDetail.groups?.[1]).toMatchObject({
			id: "part-2",
			type: "classify",
			startIndex: 1,
			count: 2,
			optionBank: ["Group One\tex1", "Group Two\tex2"],
		});
	});

	test("study-pack-clone materializes classify with tab examples and supersedes attempted prompts on edit", async () => {
		const exId = "lex-classify-clone-1";
		await libsql.insert(schema.libraryExercise).values({
			id: exId,
			skill: "vocabulary",
			part: "v1",
			type: "classify",
			title: "Vowel Sort Pack",
			band: "6.0",
			intro: "<p>Sort words</p>",
			passage: "",
			questions: JSON.stringify([
				{ stem: "say", opts: null, answer: "A", alts: "" },
				{ stem: "hot", opts: null, answer: "B", alts: "" },
			]),
			optionBank: JSON.stringify(["/eɪ/\tplace", "/ɒ/\thot"]),
			note: "",
			status: "ready",
		});

		const mat1 = await materializePrompts(libsql, "org-clone", [
			{ sourceKind: "library_exercise", sourceId: exId },
		]);
		expect(mat1.ok).toBe(true);
		if (!mat1.ok) return;
		const promptId1 = mat1.promptIdBySourceKey.get(`library_exercise:${exId}`);
		expect(promptId1).toBeTruthy();

		const [cloned1] = await libsql
			.select()
			.from(schema.assignmentPrompt)
			.where(eq(schema.assignmentPrompt.id, promptId1 ?? ""));
		expect(JSON.parse(cloned1?.optionBank ?? "[]")).toEqual([
			"/eɪ/\tplace",
			"/ɒ/\thot",
		]);

		// Reference promptId1 in a class_assignment so re-materialization supersedes rather than mutating it
		await libsql.insert(schema.classTable).values({
			id: "cls-clone-1",
			orgId: "org-clone",
			name: "Comm Clone",
			level: "A1",
			type: "communication",
			mode: "Online",
			schedule: "T3",
			sessionsDone: 0,
			sessionsTotal: 10,
			status: "active",
		});
		await libsql.insert(schema.classAssignment).values({
			id: "ca-clone-1",
			orgId: "org-clone",
			classId: "cls-clone-1",
			promptId: promptId1 ?? "",
			title: "Vowel Sort Pack",
			due: "2026-12-30",
		});

		// Edit only the example after \t on library_exercise
		await libsql
			.update(schema.libraryExercise)
			.set({ optionBank: JSON.stringify(["/eɪ/\tmake", "/ɒ/\tdog"]) })
			.where(eq(schema.libraryExercise.id, exId));

		const mat2 = await materializePrompts(libsql, "org-clone", [
			{ sourceKind: "library_exercise", sourceId: exId },
		]);
		expect(mat2.ok).toBe(true);
		if (!mat2.ok) return;
		const promptId2 = mat2.promptIdBySourceKey.get(`library_exercise:${exId}`);
		expect(promptId2).toBeTruthy();
		expect(promptId2).not.toBe(promptId1);

		const [retired] = await libsql
			.select()
			.from(schema.assignmentPrompt)
			.where(eq(schema.assignmentPrompt.id, promptId1 ?? ""));
		expect(retired?.libraryRef).toBe(
			`library_exercise:${exId}${SUPERSEDED_LIBRARY_REF_MARKER}${promptId1}`,
		);
		expect(JSON.parse(retired?.optionBank ?? "[]")).toEqual([
			"/eɪ/\tplace",
			"/ɒ/\thot",
		]);

		const [fresh] = await libsql
			.select()
			.from(schema.assignmentPrompt)
			.where(
				and(
					eq(schema.assignmentPrompt.orgId, "org-clone"),
					eq(schema.assignmentPrompt.libraryRef, `library_exercise:${exId}`),
				),
			);
		expect(fresh?.id).toBe(promptId2);
		expect(JSON.parse(fresh?.optionBank ?? "[]")).toEqual([
			"/eɪ/\tmake",
			"/ɒ/\tdog",
		]);

		const supersededRows = await libsql
			.select()
			.from(schema.assignmentPrompt)
			.where(
				and(
					eq(schema.assignmentPrompt.orgId, "org-clone"),
					like(
						schema.assignmentPrompt.libraryRef,
						`library_exercise:${exId}${SUPERSEDED_LIBRARY_REF_MARKER}%`,
					),
				),
			);
		expect(supersededRows).toHaveLength(1);
	});

	test("MCP get_assignment_catalog & create_assignment_prompt support classify and reject leading empty title before tab", async () => {
		const mcpClient = new Client({
			name: "classify-mcp-test",
			version: "1.0.0",
		});
		const transport = new StreamableHTTPClientTransport(
			new URL("http://localhost:8000/mcp"),
			{
				fetch: async (input, init) => {
					const req =
						input instanceof Request ? input : new Request(input, init);
					return app.fetch(req);
				},
				requestInit: {
					headers: { Authorization: `Bearer ${mcpToken}` },
				},
			},
		);
		await mcpClient.connect(transport);
		try {
			const catRes = await mcpClient.callTool({
				name: "get_assignment_catalog",
			});
			const catData = (
				catRes as {
					structuredContent?: {
						rules: { classifyOptionBankFormat: string };
						skills: Array<{
							skill: string;
							parts: Array<{
								types: Array<{
									id: string;
									requiresOptionBank: boolean;
									answerKind: string | null;
								}>;
							}>;
						}>;
					};
				}
			).structuredContent;
			expect(catData?.rules.classifyOptionBankFormat).toContain("\\tExample");
			for (const skill of ["reading", "listening", "grammar", "vocabulary"]) {
				const s = catData?.skills.find((item) => item.skill === skill);
				const hasClassify = s?.parts.some((p) =>
					p.types.some(
						(t) =>
							t.id === "classify" &&
							t.requiresOptionBank &&
							t.answerKind === "letter",
					),
				);
				expect(hasClassify, skill).toBe(true);
			}

			const okCreate = await mcpClient.callTool({
				name: "create_assignment_prompt",
				arguments: {
					skill: "grammar",
					part: "g1",
					type: "classify",
					title: "MCP Classify Grammar",
					optionBank: ["-ed /t/\tworked", "-ed /d/\tplayed"],
					questions: [
						{ stem: "watched", answer: "A" },
						{ stem: "cleaned", answer: "B" },
					],
					status: "ready",
				},
			});
			expect((okCreate as { isError?: boolean }).isError).not.toBe(true);

			const badLeadingTab = await mcpClient.callTool({
				name: "create_assignment_prompt",
				arguments: {
					skill: "grammar",
					part: "g1",
					type: "classify",
					title: "MCP Classify Invalid Tab",
					optionBank: ["\tworked", "-ed /d/\tplayed"],
					questions: [{ stem: "watched", answer: "A" }],
					status: "draft",
				},
			});
			expect((badLeadingTab as { isError?: boolean }).isError).toBe(true);
		} finally {
			await mcpClient.close();
		}
	});
});
