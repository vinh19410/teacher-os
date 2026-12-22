import { mkdirSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import { expect, type Page, test } from "@playwright/test";
import {
	addDaysISO,
	orgIdForTeacherEmail,
	signUpViaApi,
	vietnamTodayISO,
} from "./helpers";
import { TEACHER_BASE_URL, WEB_ORIGIN } from "./origins";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const LOCAL_DB_PATH = fileURLToPath(
	new URL("../local.db", import.meta.url).href,
);
const RAW_POT_DIR = process.env.CAPTURE_POT_DIR?.trim() ?? "";
const CAPTURE_POT_DIR = RAW_POT_DIR
	? isAbsolute(RAW_POT_DIR)
		? RAW_POT_DIR
		: resolve(REPO_ROOT, RAW_POT_DIR)
	: "";

const PASSWORD = "password-8chars";

type QuizQuestionSeed = {
	stem: string;
	opts: string[] | null;
	answer: string;
	alts: string;
	type: string;
	pin: null;
};

type BuiltQuizPayload = {
	questionsSnapshot: string;
	answers: string;
	correctCount: number;
	totalQuestions: number;
};

function buildAutoQuizPayload(spec: {
	type: "tfng" | "headings" | "mcq" | "form" | "classify" | "gap";
	correct: number;
	wrong: number;
	skipped: number;
	prefix: string;
}): BuiltQuizPayload {
	const total = spec.correct + spec.wrong + spec.skipped;
	const questions: QuizQuestionSeed[] = [];
	const answers: Record<string, string> = {};

	for (let i = 0; i < total; i++) {
		const isCorrect = i < spec.correct;
		const isWrong = i >= spec.correct && i < spec.correct + spec.wrong;

		let opts: string[] | null = null;
		let correctAnswer = "TRUE";
		let wrongAnswer = "FALSE";

		if (spec.type === "tfng") {
			correctAnswer = "TRUE";
			wrongAnswer = "FALSE";
		} else if (spec.type === "headings") {
			correctAnswer = "i";
			wrongAnswer = "ii";
		} else if (spec.type === "mcq") {
			opts = ["Option A", "Option B", "Option C", "Option D"];
			correctAnswer = "A";
			wrongAnswer = "B";
		} else if (spec.type === "form") {
			correctAnswer = `code${i + 1}`;
			wrongAnswer = `wrong${i + 1}`;
		} else if (spec.type === "classify") {
			correctAnswer = "ColA";
			wrongAnswer = "ColB";
		} else {
			correctAnswer = `verb${i + 1}`;
			wrongAnswer = `bad${i + 1}`;
		}

		questions.push({
			stem: `${spec.prefix} Q${i + 1}`,
			opts,
			answer: correctAnswer,
			alts: "",
			type: spec.type,
			pin: null,
		});

		if (isCorrect) {
			answers[String(i)] = correctAnswer;
		} else if (isWrong) {
			answers[String(i)] = wrongAnswer;
		}
	}

	return {
		questionsSnapshot: JSON.stringify(questions),
		answers: JSON.stringify(answers),
		correctCount: spec.correct,
		totalQuestions: total,
	};
}

function buildShadowingPayload(count: number): BuiltQuizPayload {
	const questions: QuizQuestionSeed[] = Array.from(
		{ length: count },
		(_, i) => ({
			stem: `Shadowing line ${i + 1}`,
			opts: null,
			answer: "PASS",
			alts: "",
			type: "shadowing",
			pin: null,
		}),
	);
	return {
		questionsSnapshot: JSON.stringify(questions),
		answers: "{}",
		correctCount: 0,
		totalQuestions: count,
	};
}

async function openDb(): Promise<Client> {
	const client = createClient({
		url: `file:${LOCAL_DB_PATH}`,
	});
	await client.execute("PRAGMA busy_timeout = 5000;");
	return client;
}

async function assertNoOverflow(
	page: Page,
	width: number,
	height: number,
): Promise<void> {
	await page.setViewportSize({ width, height });
	await expect
		.poll(
			async () =>
				page.evaluate(() => {
					const vw = window.innerWidth;
					const sw = document.documentElement.scrollWidth;
					if (sw <= vw + 1) return null;

					const offenders: string[] = [];
					for (const el of document.querySelectorAll("*")) {
						const rect = el.getBoundingClientRect();
						if (rect.right > vw + 1) {
							const tag = el.tagName.toLowerCase();
							const tid = el.getAttribute("data-testid") ?? "";
							const cls =
								typeof el.className === "string"
									? el.className.split(/\s+/).slice(0, 4).join(".")
									: "";
							offenders.push(
								`${tag}${tid ? `[${tid}]` : ""}${cls ? `.${cls}` : ""}:right=${Math.round(rect.right)}`,
							);
							if (offenders.length >= 12) break;
						}
					}
					return `document sw=${sw} > vw=${vw} (${offenders.join(", ")})`;
				}),
			{
				timeout: 5_000,
				message: `horizontal overflow at ${width}x${height}`,
			},
		)
		.toBeNull();
}

async function setTheme(page: Page, mode: "light" | "dark"): Promise<void> {
	await page.setViewportSize({ width: 1440, height: 900 });
	const isDark = await page.evaluate(() =>
		document.documentElement.classList.contains("dark"),
	);
	const wantDark = mode === "dark";
	if (isDark !== wantDark) {
		await page.getByRole("switch", { name: "Giao diện tối" }).click();
	}
	if (wantDark) {
		await expect(page.locator("html")).toHaveClass(/dark/);
	} else {
		await expect(page.locator("html")).not.toHaveClass(/dark/);
	}
}

async function capturePot(page: Page, filename: string): Promise<void> {
	if (!CAPTURE_POT_DIR) return;
	mkdirSync(CAPTURE_POT_DIR, { recursive: true });
	await page.screenshot({
		path: resolve(CAPTURE_POT_DIR, filename),
		animations: "disabled",
	});
}

async function waitForToastsToClear(page: Page): Promise<void> {
	await expect(page.locator("[data-sonner-toast]"))
		.toHaveCount(0, { timeout: 8_000 })
		.catch(() => {});
}

async function getChartOrderedTitles(page: Page): Promise<string[]> {
	return page.locator('[data-testid="stats-chart-img"]').evaluate((root) => {
		const nodes = Array.from(root.querySelectorAll("svg g > title"));
		return nodes
			.map((titleEl) => {
				const parent = titleEl.parentElement;
				const top = parent ? parent.getBoundingClientRect().top : 0;
				return {
					text: titleEl.textContent?.trim() ?? "",
					top,
				};
			})
			.filter((entry) => entry.text.length > 0)
			.sort((a, b) => a.top - b.top)
			.map((entry) => entry.text);
	});
}

async function getDesktopTableOrderedEntries(
	page: Page,
): Promise<Array<{ key: string; display: string }>> {
	return page
		.locator(
			'[data-testid="stats-detail-table"] tbody tr[data-testid^="stats-detail-row-"]',
		)
		.evaluateAll((rows) =>
			rows.map((row) => {
				const tid = row.getAttribute("data-testid") ?? "";
				const key = tid.replace(/^stats-detail-row-/, "");
				const spans = Array.from(
					row.querySelectorAll("td:first-child button span span"),
				);
				const label = spans[0]?.textContent?.trim() ?? "";
				const skillLabel = spans[1]?.textContent?.trim() ?? "";
				return {
					key,
					display: skillLabel ? `${label} (${skillLabel})` : label,
				};
			}),
		);
}

async function verifyResponsiveAndPot(
	page: Page,
	prefix: string,
): Promise<void> {
	await waitForToastsToClear(page);
	await expect(page.getByTestId("stats-chart-img")).toBeVisible({
		timeout: 15_000,
	});

	for (const mode of ["light", "dark"] as const) {
		await setTheme(page, mode);

		await assertNoOverflow(page, 1440, 900);
		await expect(page.getByTestId("stats-detail-table")).toBeVisible();
		await page.evaluate(() => window.scrollTo(0, 0));
		await capturePot(page, `${prefix}-1440-${mode}.png`);

		await assertNoOverflow(page, 768, 1024);
		const tabletToggle = page.getByTestId("stats-filter-toggle");
		await expect(tabletToggle).toBeVisible();
		await expect(tabletToggle).toHaveAttribute("aria-expanded", "false");
		await page.evaluate(() => window.scrollTo(0, 0));
		await capturePot(page, `${prefix}-768-${mode}.png`);

		await assertNoOverflow(page, 375, 812);
		const mobileToggle = page.getByTestId("stats-filter-toggle");
		await expect(mobileToggle).toBeVisible();
		await expect(mobileToggle).toHaveAttribute("aria-expanded", "false");
		await expect(page.getByTestId("stats-detail-mobile-list")).toBeVisible();
		await expect(page.getByTestId("stats-detail-table")).toBeHidden();
		await page.evaluate(() => window.scrollTo(0, 0));
		await capturePot(page, `${prefix}-375-${mode}.png`);
	}

	await setTheme(page, "light");
}

function isQuestionTypeStatsResponse(
	urlStr: string,
	expectedParams?: Record<string, string>,
): boolean {
	if (!urlStr.includes("/api/analytics/question-types")) return false;
	if (!expectedParams) return true;
	const parsed = new URL(urlStr);
	for (const [k, v] of Object.entries(expectedParams)) {
		if (parsed.searchParams.get(k) !== v) return false;
	}
	return true;
}

test.describe("question-type accuracy stats & early intervention charts", () => {
	test("covers /analytics, /classes/$classId?tab=stats, /students/$studentId?tab=stats, drill-down, /assignments CTA, and responsive POT", async ({
		browser,
	}) => {
		test.setTimeout(180_000);

		const runToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
		const teacherEmail = `analytics.teacher.${runToken}@test.local`;
		const todayISO = vietnamTodayISO();
		const recent1Ms = new Date(
			`${addDaysISO(todayISO, -1)}T12:00:00+07:00`,
		).getTime();
		const recent2Ms = new Date(
			`${addDaysISO(todayISO, -2)}T12:00:00+07:00`,
		).getTime();
		const recent3Ms = new Date(
			`${addDaysISO(todayISO, -3)}T12:00:00+07:00`,
		).getTime();
		const older15dMs = new Date(
			`${addDaysISO(todayISO, -15)}T12:00:00+07:00`,
		).getTime();
		const dueISO = addDaysISO(todayISO, 5);
		const now = Date.now();

		const class1Id = crypto.randomUUID();
		const class2Id = crypto.randomUUID();
		const class1Name = `IELTS Intensive A ${runToken}`;
		const class2Name = `IELTS Foundation B ${runToken}`;

		const studentWeakId = crypto.randomUUID();
		const studentNormalId = crypto.randomUUID();
		const studentRemovedId = crypto.randomUUID();

		const studyPackId = crypto.randomUUID();
		const testPracticeMcqId = crypto.randomUUID();

		const promptReadingTfngHybridId = crypto.randomUUID();
		const promptReadingHeadingsId = crypto.randomUUID();
		const promptReadingMcqId = crypto.randomUUID();
		const promptListeningFormPackId = crypto.randomUUID();
		const promptGrammarClassifyId = crypto.randomUUID();
		const promptGrammarGapId = crypto.randomUUID();
		const promptShadowingId = crypto.randomUUID();

		const ca1TfngHybridId = crypto.randomUUID();
		const ca1HeadingsId = crypto.randomUUID();
		const ca1FormPackId = crypto.randomUUID();
		const ca1GrammarClassifyId = crypto.randomUUID();
		const ca2GrammarGapId = crypto.randomUUID();
		const ca1ShadowingId = crypto.randomUUID();

		const attWeakTfngHybridId = crypto.randomUUID();
		const attNormalTfngHybridId = crypto.randomUUID();
		const attRemovedTfngId = crypto.randomUUID();
		const attWeakFormPackId = crypto.randomUUID();
		const attWeakHeadingsId = crypto.randomUUID();
		const attWeakClassifyId = crypto.randomUUID();
		const attNormalGapClass2Id = crypto.randomUUID();
		const attWeakPracticeMcqId = crypto.randomUUID();
		const attRemovedPracticeMcqId = crypto.randomUUID();
		const attShadowingId = crypto.randomUUID();

		const context = await browser.newContext({
			baseURL: WEB_ORIGIN,
			viewport: { width: 1440, height: 900 },
		});
		const page = await context.newPage();

		try {
			await signUpViaApi(page, {
				name: "Cô Mỹ Analytics E2E",
				email: teacherEmail,
				password: PASSWORD,
			});
			const orgId = await orgIdForTeacherEmail(teacherEmail);

			const db = await openDb();
			try {
				const schedule = JSON.stringify({
					days: [0, 2],
					start: "19:00",
					end: "20:30",
				});

				await db.batch([
					// 2 classes
					{
						sql: `INSERT INTO class (id, org_id, name, type, mode, schedule, sessions_total, sessions_done, status, start_date, created_at)
							VALUES (?,?,?, 'ielts', 'Online', ?, 12, 0, 'active', ?, ?)`,
						args: [class1Id, orgId, class1Name, schedule, todayISO, now],
					},
					{
						sql: `INSERT INTO class (id, org_id, name, type, mode, schedule, sessions_total, sessions_done, status, start_date, created_at)
							VALUES (?,?,?, 'ielts', 'Online', ?, 12, 0, 'active', ?, ?)`,
						args: [class2Id, orgId, class2Name, schedule, todayISO, now],
					},
					// 3 students (synthetic, no PII)
					{
						sql: `INSERT INTO student (id, org_id, name, phone, email, zalo, parent_name, parent_phone, onboarding_completed_at, created_at)
							VALUES (?,?,?,?,?,?,?,?,?,?)`,
						args: [
							studentWeakId,
							orgId,
							"Học viên Minh An",
							"0900000101",
							`minhan.${runToken}@test.local`,
							"0900000101",
							"",
							"",
							now,
							now,
						],
					},
					{
						sql: `INSERT INTO student (id, org_id, name, phone, email, zalo, parent_name, parent_phone, onboarding_completed_at, created_at)
							VALUES (?,?,?,?,?,?,?,?,?,?)`,
						args: [
							studentNormalId,
							orgId,
							"Học viên Bảo Châu",
							"0900000102",
							`baochau.${runToken}@test.local`,
							"0900000102",
							"",
							"",
							now,
							now,
						],
					},
					{
						sql: `INSERT INTO student (id, org_id, name, phone, email, zalo, parent_name, parent_phone, onboarding_completed_at, created_at)
							VALUES (?,?,?,?,?,?,?,?,?,?)`,
						args: [
							studentRemovedId,
							orgId,
							"Học viên Gia Huy",
							"0900000103",
							`giahuy.${runToken}@test.local`,
							"0900000103",
							"",
							"",
							now,
							now,
						],
					},
					// 4 enrollments
					{
						sql: `INSERT INTO enrollment (id, org_id, class_id, student_id, status, removed_at, created_at)
							VALUES (?,?,?,?, 'active', NULL, ?)`,
						args: [crypto.randomUUID(), orgId, class1Id, studentWeakId, now],
					},
					{
						sql: `INSERT INTO enrollment (id, org_id, class_id, student_id, status, removed_at, created_at)
							VALUES (?,?,?,?, 'active', NULL, ?)`,
						args: [crypto.randomUUID(), orgId, class1Id, studentNormalId, now],
					},
					{
						sql: `INSERT INTO enrollment (id, org_id, class_id, student_id, status, removed_at, created_at)
							VALUES (?,?,?,?, 'active', NULL, ?)`,
						args: [crypto.randomUUID(), orgId, class2Id, studentNormalId, now],
					},
					{
						sql: `INSERT INTO enrollment (id, org_id, class_id, student_id, status, removed_at, created_at)
							VALUES (?,?,?,?, 'removed', ?, ?)`,
						args: [
							crypto.randomUUID(),
							orgId,
							class1Id,
							studentRemovedId,
							now,
							now,
						],
					},
					// 7 assignment prompts
					{
						sql: `INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, band, prompt, writing_part, writing_type, writing_prompt, status, created_at)
							VALUES (?,?, 'task1', 'tfng', 'reading', 'p1', 'tfng', ?, '6.5', 'Read passage and answer TFNG.', 'task2', 'discuss', 'Discuss urban transport in detail.', 'ready', ?)`,
						args: [
							promptReadingTfngHybridId,
							orgId,
							"Reading P1: Urban Parks (TFNG Hybrid)",
							now,
						],
					},
					{
						sql: `INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, band, prompt, status, created_at)
							VALUES (?,?, 'task1', 'headings', 'reading', 'p2', 'headings', ?, '6.5', 'Match headings to paragraphs.', 'ready', ?)`,
						args: [
							promptReadingHeadingsId,
							orgId,
							"Reading P2: Ancient Trade (Matching Headings)",
							now,
						],
					},
					{
						sql: `INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, band, prompt, status, created_at)
							VALUES (?,?, 'task1', 'mcq', 'reading', 'p3', 'mcq', ?, '6.5', 'Choose the correct letter.', 'ready', ?)`,
						args: [
							promptReadingMcqId,
							orgId,
							"Reading P3: Climate Models (MCQ)",
							now,
						],
					},
					{
						sql: `INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, band, prompt, status, created_at)
							VALUES (?,?, 'task1', 'form', 'listening', 's1', 'form', ?, '6.0', 'Complete the form.', 'ready', ?)`,
						args: [
							promptListeningFormPackId,
							orgId,
							"Listening S1: Library Registration (Form)",
							now,
						],
					},
					{
						sql: `INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, band, prompt, status, created_at)
							VALUES (?,?, 'task1', 'classify', 'grammar', 'g1', 'classify', ?, '6.0', 'Classify the clauses.', 'ready', ?)`,
						args: [
							promptGrammarClassifyId,
							orgId,
							"Grammar: Clause Types (Classify)",
							now,
						],
					},
					{
						sql: `INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, band, prompt, status, created_at)
							VALUES (?,?, 'task1', 'gap', 'grammar', 'g1', 'gap', ?, '6.0', 'Fill the verb tense gaps.', 'ready', ?)`,
						args: [
							promptGrammarGapId,
							orgId,
							"Grammar: Verb Tenses (Gap-fill)",
							now,
						],
					},
					{
						sql: `INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, band, prompt, status, created_at)
							VALUES (?,?, 'task1', 'shadowing', 'listening', 's1', 'shadowing', ?, '6.0', 'Shadow the sentences aloud.', 'ready', ?)`,
						args: [
							promptShadowingId,
							orgId,
							"Listening Shadowing Drill (Excluded)",
							now,
						],
					},
					// 1 practice test + part
					{
						sql: `INSERT INTO assignment_test (id, org_id, title, skill, status, created_at, updated_at)
							VALUES (?,?, 'Self-Practice Reading MCQ', 'reading', 'ready', ?, ?)`,
						args: [testPracticeMcqId, orgId, now, now],
					},
					{
						sql: `INSERT INTO assignment_test_part (id, test_id, prompt_id, part, position)
							VALUES (?,?,?, 'p3', 0)`,
						args: [crypto.randomUUID(), testPracticeMcqId, promptReadingMcqId],
					},
					// 6 class assignments
					{
						sql: `INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due, class_study_pack_id, created_at)
							VALUES (?,?,?,?,?,?, NULL, ?)`,
						args: [
							ca1TfngHybridId,
							orgId,
							class1Id,
							promptReadingTfngHybridId,
							"HW Reading TFNG Hybrid",
							dueISO,
							now,
						],
					},
					{
						sql: `INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due, class_study_pack_id, created_at)
							VALUES (?,?,?,?,?,?, NULL, ?)`,
						args: [
							ca1HeadingsId,
							orgId,
							class1Id,
							promptReadingHeadingsId,
							"HW Reading Headings",
							dueISO,
							now,
						],
					},
					{
						sql: `INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due, class_study_pack_id, created_at)
							VALUES (?,?,?,?,?,?,?,?)`,
						args: [
							ca1FormPackId,
							orgId,
							class1Id,
							promptListeningFormPackId,
							"Self Study Listening Form",
							dueISO,
							studyPackId,
							now,
						],
					},
					{
						sql: `INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due, class_study_pack_id, created_at)
							VALUES (?,?,?,?,?,?, NULL, ?)`,
						args: [
							ca1GrammarClassifyId,
							orgId,
							class1Id,
							promptGrammarClassifyId,
							"HW Grammar Classify",
							dueISO,
							now,
						],
					},
					{
						sql: `INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due, class_study_pack_id, created_at)
							VALUES (?,?,?,?,?,?, NULL, ?)`,
						args: [
							ca2GrammarGapId,
							orgId,
							class2Id,
							promptGrammarGapId,
							"HW Class 2 Grammar Gap",
							dueISO,
							now,
						],
					},
					{
						sql: `INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due, class_study_pack_id, created_at)
							VALUES (?,?,?,?,?,?, NULL, ?)`,
						args: [
							ca1ShadowingId,
							orgId,
							class1Id,
							promptShadowingId,
							"HW Shadowing Excluded",
							dueISO,
							now,
						],
					},
				]);

				const targetRows = [
					{
						assignmentId: ca1TfngHybridId,
						studentId: studentWeakId,
						submittedAt: new Date(recent1Ms).toISOString(),
					},
					{
						assignmentId: ca1TfngHybridId,
						studentId: studentNormalId,
						submittedAt: new Date(recent2Ms).toISOString(),
					},
					{
						assignmentId: ca1TfngHybridId,
						studentId: studentRemovedId,
						submittedAt: new Date(recent1Ms).toISOString(),
					},
					{
						assignmentId: ca1FormPackId,
						studentId: studentWeakId,
						submittedAt: new Date(recent2Ms).toISOString(),
					},
					{
						assignmentId: ca1HeadingsId,
						studentId: studentWeakId,
						submittedAt: new Date(recent3Ms).toISOString(),
					},
					{
						assignmentId: ca1GrammarClassifyId,
						studentId: studentWeakId,
						submittedAt: new Date(older15dMs).toISOString(),
					},
					{
						assignmentId: ca2GrammarGapId,
						studentId: studentNormalId,
						submittedAt: new Date(recent2Ms).toISOString(),
					},
					{
						assignmentId: ca1ShadowingId,
						studentId: studentWeakId,
						submittedAt: new Date(recent1Ms).toISOString(),
					},
				];

				for (const target of targetRows) {
					await db.execute({
						sql: `INSERT INTO class_assignment_target (id, org_id, assignment_id, student_id, submitted_at)
							VALUES (?,?,?,?,?)`,
						args: [
							crypto.randomUUID(),
							orgId,
							target.assignmentId,
							target.studentId,
							target.submittedAt,
						],
					});
				}

				const attemptSeeds: Array<{
					id: string;
					assignmentId: string | null;
					studentId: string;
					testId: string | null;
					mode: "assignment" | "practice";
					payload: BuiltQuizPayload;
					essay: string;
					submittedAtMs: number;
				}> = [
					{
						id: attWeakTfngHybridId,
						assignmentId: ca1TfngHybridId,
						studentId: studentWeakId,
						testId: null,
						mode: "assignment",
						payload: buildAutoQuizPayload({
							type: "tfng",
							correct: 3,
							wrong: 6,
							skipped: 1,
							prefix: "Weak TFNG",
						}),
						essay: "Hybrid essay ignored by stats.",
						submittedAtMs: recent1Ms,
					},
					{
						id: attNormalTfngHybridId,
						assignmentId: ca1TfngHybridId,
						studentId: studentNormalId,
						testId: null,
						mode: "assignment",
						payload: buildAutoQuizPayload({
							type: "tfng",
							correct: 8,
							wrong: 2,
							skipped: 0,
							prefix: "Normal TFNG",
						}),
						essay: "Normal student essay.",
						submittedAtMs: recent2Ms,
					},
					{
						id: attRemovedTfngId,
						assignmentId: ca1TfngHybridId,
						studentId: studentRemovedId,
						testId: null,
						mode: "assignment",
						payload: buildAutoQuizPayload({
							type: "tfng",
							correct: 0,
							wrong: 6,
							skipped: 0,
							prefix: "Removed TFNG",
						}),
						essay: "",
						submittedAtMs: recent1Ms,
					},
					{
						id: attWeakFormPackId,
						assignmentId: ca1FormPackId,
						studentId: studentWeakId,
						testId: null,
						mode: "assignment",
						payload: buildAutoQuizPayload({
							type: "form",
							correct: 1,
							wrong: 1,
							skipped: 4,
							prefix: "Weak Form",
						}),
						essay: "",
						submittedAtMs: recent2Ms,
					},
					{
						id: attWeakHeadingsId,
						assignmentId: ca1HeadingsId,
						studentId: studentWeakId,
						testId: null,
						mode: "assignment",
						payload: buildAutoQuizPayload({
							type: "headings",
							correct: 2,
							wrong: 3,
							skipped: 1,
							prefix: "Weak Headings",
						}),
						essay: "",
						submittedAtMs: recent3Ms,
					},
					{
						id: attWeakClassifyId,
						assignmentId: ca1GrammarClassifyId,
						studentId: studentWeakId,
						testId: null,
						mode: "assignment",
						payload: buildAutoQuizPayload({
							type: "classify",
							correct: 3,
							wrong: 2,
							skipped: 0,
							prefix: "Weak Classify",
						}),
						essay: "",
						submittedAtMs: older15dMs,
					},
					{
						id: attNormalGapClass2Id,
						assignmentId: ca2GrammarGapId,
						studentId: studentNormalId,
						testId: null,
						mode: "assignment",
						payload: buildAutoQuizPayload({
							type: "gap",
							correct: 9,
							wrong: 1,
							skipped: 0,
							prefix: "Normal Gap",
						}),
						essay: "",
						submittedAtMs: recent2Ms,
					},
					{
						id: attWeakPracticeMcqId,
						assignmentId: null,
						studentId: studentWeakId,
						testId: testPracticeMcqId,
						mode: "practice",
						payload: buildAutoQuizPayload({
							type: "mcq",
							correct: 3,
							wrong: 3,
							skipped: 0,
							prefix: "Weak Practice MCQ",
						}),
						essay: "",
						submittedAtMs: recent1Ms,
					},
					{
						id: attRemovedPracticeMcqId,
						assignmentId: null,
						studentId: studentRemovedId,
						testId: testPracticeMcqId,
						mode: "practice",
						payload: buildAutoQuizPayload({
							type: "mcq",
							correct: 0,
							wrong: 4,
							skipped: 0,
							prefix: "Removed Practice MCQ",
						}),
						essay: "",
						submittedAtMs: recent2Ms,
					},
					{
						id: attShadowingId,
						assignmentId: ca1ShadowingId,
						studentId: studentWeakId,
						testId: null,
						mode: "assignment",
						payload: buildShadowingPayload(8),
						essay: "",
						submittedAtMs: recent1Ms,
					},
				];

				for (const attempt of attemptSeeds) {
					await db.execute({
						sql: `INSERT INTO quiz_attempt (id, org_id, assignment_id, student_id, test_id, mode, status, questions_snapshot, answers, essay, correct_count, total_questions, started_at, submitted_at)
							VALUES (?,?,?,?,?,?, 'submitted', ?, ?, ?, ?, ?, ?, ?)`,
						args: [
							attempt.id,
							orgId,
							attempt.assignmentId,
							attempt.studentId,
							attempt.testId,
							attempt.mode,
							attempt.payload.questionsSnapshot,
							attempt.payload.answers,
							attempt.essay,
							attempt.payload.correctCount,
							attempt.payload.totalQuestions,
							attempt.submittedAtMs - 60_000,
							attempt.submittedAtMs,
						],
					});
				}
			} finally {
				db.close();
			}

			// Reload /teacher/dashboard so kernel snapshot picks up seeded classes, students & assignments
			const kernelReload = page.waitForResponse(
				(res) => res.url().includes("/api/kernel") && res.ok(),
				{ timeout: 30_000 },
			);
			await page.goto(`${TEACHER_BASE_URL}/dashboard`);
			await kernelReload;

			// =========================================================================
			// Flow 1: /analytics (Sidebar "Thống kê" under IELTS)
			// =========================================================================
			const firstOrgStatsResPromise = page.waitForResponse(
				(res) =>
					isQuestionTypeStatsResponse(res.url()) &&
					new URL(res.url()).search === "" &&
					res.ok(),
				{ timeout: 20_000 },
			);
			await page.getByRole("link", { name: "Thống kê", exact: true }).click();
			await expect(page).toHaveURL(/\/teacher\/analytics$/, {
				timeout: 15_000,
			});
			const firstOrgStatsRes = await firstOrgStatsResPromise;
			const firstOrgBody = (await firstOrgStatsRes.json()) as {
				excludedAttempts: { shadowing: number };
				summary: { totalQuestions: number; totalAttempts: number };
			};
			expect(firstOrgBody.excludedAttempts.shadowing).toBe(1);
			expect(firstOrgBody.summary.totalQuestions).toBe(63);
			expect(firstOrgBody.summary.totalAttempts).toBe(9);

			// Breadcrumb & 4 KPIs
			await expect(page.locator('nav[aria-label="Breadcrumb"]')).toContainText(
				"Thống kê",
			);
			await expect(page.getByTestId("stats-kpi-total-questions")).toContainText(
				"63",
			);
			await expect(page.getByTestId("stats-kpi-total-questions")).toContainText(
				"9 bài làm · 6 dạng bài",
			);
			await expect(page.getByTestId("stats-kpi-accuracy")).toContainText(
				"46,0%",
			);
			await expect(page.getByTestId("stats-kpi-accuracy")).toContainText(
				"29 đúng · 28 sai · 6 trống",
			);
			await expect(page.getByTestId("stats-kpi-top-weakness")).toContainText(
				"True / False / Not Given",
			);
			await expect(page.getByTestId("stats-kpi-priority")).toContainText(
				"5 dạng",
			);
			await expect(page.getByTestId("stats-kpi-priority")).toContainText(
				"2 HV cần hỗ trợ sớm",
			);

			// Shadowing excluded from chart and detail table
			const chartImg = page.getByTestId("stats-chart-img");
			await expect(chartImg).toBeVisible({ timeout: 15_000 });
			await expect(chartImg).not.toContainText(/shadowing/i);
			await expect(page.getByTestId("stats-detail-table")).not.toContainText(
				/shadowing/i,
			);

			// Default sort incorrect_desc: chart order === table order 100%
			const expectedIncorrectOrder = [
				"reading:tfng",
				"reading:mcq",
				"listening:form",
				"reading:headings",
				"grammar:classify",
				"grammar:gap",
			];
			const defaultTableEntries = await getDesktopTableOrderedEntries(page);
			expect(defaultTableEntries.map((entry) => entry.key)).toEqual(
				expectedIncorrectOrder,
			);
			await expect
				.poll(() => getChartOrderedTitles(page))
				.toEqual(defaultTableEntries.map((entry) => entry.display));

			// Self Study Plan badge present in drill-down for listening:form
			await page.getByTestId("stats-detail-expand-listening:form").click();
			await expect(
				page.getByTestId("stats-detail-attempts-listening:form"),
			).toContainText("Self Study Plan");
			await page.getByTestId("stats-detail-expand-listening:form").click();

			// Insights panel & attention students block
			const insightsPanel = page.getByTestId("stats-insights-panel");
			await expect(insightsPanel).toContainText(
				"Nhận định nhanh & Gợi ý giải pháp sớm",
			);
			await expect(insightsPanel).toContainText("Sai đáp án / vướng bẫy");
			await expect(insightsPanel).toContainText("Lỗi bỏ trống / thiếu giờ");

			const attentionBlock = page.getByTestId("stats-students-attention");
			await expect(attentionBlock).toContainText("Học viên cần hỗ trợ sớm");
			await expect(
				page.getByTestId(`stats-attention-student-${studentWeakId}`),
			).toContainText("Học viên Minh An");
			await expect(
				page.getByTestId(`stats-attention-student-${studentWeakId}`),
			).toContainText(class1Name);

			// Switch sortBy -> error_rate_desc & metric -> percent
			const sortResPromise = page.waitForResponse(
				(res) =>
					isQuestionTypeStatsResponse(res.url(), {
						sortBy: "error_rate_desc",
					}) && res.ok(),
			);
			await page.getByTestId("stats-sort-error-rate-desc").click();
			await sortResPromise;
			await page.getByTestId("stats-metric-percent").click();
			await expect(page).toHaveURL(/sortBy=error_rate_desc/);
			await expect(page).toHaveURL(/metric=percent/);

			const expectedRateOrder = [
				"listening:form",
				"reading:mcq",
				"reading:headings",
				"reading:tfng",
				"grammar:classify",
				"grammar:gap",
			];
			const rateTableEntries = await getDesktopTableOrderedEntries(page);
			expect(rateTableEntries.map((entry) => entry.key)).toEqual(
				expectedRateOrder,
			);
			await expect
				.poll(() => getChartOrderedTitles(page))
				.toEqual(rateTableEntries.map((entry) => entry.display));
			await expect(chartImg).toContainText("83,3% sai");

			// Filter skill, mode, period
			const readingResPromise = page.waitForResponse(
				(res) =>
					isQuestionTypeStatsResponse(res.url(), { skill: "reading" }) &&
					res.ok(),
			);
			await page
				.getByTestId("stats-filter-skill")
				.getByRole("button", { name: "Reading", exact: true })
				.click();
			await readingResPromise;
			await expect(page).toHaveURL(/skill=reading/);
			await expect(page.getByTestId("stats-kpi-total-questions")).toContainText(
				"42",
			);

			const practiceResPromise = page.waitForResponse(
				(res) =>
					isQuestionTypeStatsResponse(res.url(), {
						skill: "reading",
						mode: "practice",
					}) && res.ok(),
			);
			await page
				.getByTestId("stats-filter-mode")
				.getByRole("button", { name: "Luyện tập", exact: true })
				.click();
			await practiceResPromise;
			await expect(page).toHaveURL(/mode=practice/);
			await expect(page.getByTestId("stats-kpi-total-questions")).toContainText(
				"10",
			);

			// Switch back to all skill/mode (served from 60s React Query cache), then test period=7d drops older15d grammar:classify
			await page.getByTestId("stats-filter-reset").click();
			await expect(page).not.toHaveURL(/skill=/);
			await expect(page).not.toHaveURL(/mode=/);
			await expect(page.getByTestId("stats-kpi-total-questions")).toContainText(
				"63",
			);

			const sevenDaysPromise = page.waitForResponse(
				(res) =>
					isQuestionTypeStatsResponse(res.url(), { period: "7d" }) && res.ok(),
			);
			await page
				.getByTestId("stats-filter-period")
				.getByRole("button", { name: "7 ngày", exact: true })
				.click();
			await sevenDaysPromise;
			await expect(page).toHaveURL(/period=7d/);
			await expect(page.getByTestId("stats-kpi-total-questions")).toContainText(
				"58",
			);
			await expect(
				page.getByTestId("stats-detail-row-grammar:classify"),
			).toHaveCount(0);

			// Select class1 -> studentWeak -> switch class2 -> studentId auto-resets
			await page.getByTestId("stats-filter-class").selectOption(class1Id);
			await expect(page).toHaveURL(new RegExp(`classId=${class1Id}`));
			await page
				.getByTestId("stats-filter-student")
				.selectOption(studentWeakId);
			await expect(page).toHaveURL(new RegExp(`studentId=${studentWeakId}`));
			await page.getByTestId("stats-filter-class").selectOption(class2Id);
			await expect(page).toHaveURL(new RegExp(`classId=${class2Id}`));
			await expect(page).not.toHaveURL(/studentId=/);
			await expect(page.getByTestId("stats-filter-student")).toHaveValue("");

			// Reload persistence check for URL filter params (also guards apps/lms /teacher/analytics 200)
			await page.getByTestId("stats-filter-class").selectOption(class1Id);
			await page
				.getByTestId("stats-filter-skill")
				.getByRole("button", { name: "Reading", exact: true })
				.click();
			await page
				.getByTestId("stats-filter-mode")
				.getByRole("button", { name: "Bài tập lớp", exact: true })
				.click();
			await expect(page).toHaveURL(new RegExp(`classId=${class1Id}`));
			await expect(page).toHaveURL(/period=7d/);
			await expect(page).toHaveURL(/skill=reading/);
			await expect(page).toHaveURL(/mode=assignment/);
			await expect(page).toHaveURL(/sortBy=error_rate_desc/);
			await expect(page).toHaveURL(/metric=percent/);

			const reloadStatsPromise = page.waitForResponse(
				(res) =>
					isQuestionTypeStatsResponse(res.url(), {
						classId: class1Id,
						period: "7d",
						skill: "reading",
						mode: "assignment",
						sortBy: "error_rate_desc",
					}) && res.ok(),
			);
			const reloadResponse = await page.reload();
			expect(reloadResponse?.status()).toBe(200);
			await reloadStatsPromise;
			await expect(page).toHaveURL(new RegExp(`classId=${class1Id}`));
			await expect(page).toHaveURL(/period=7d/);
			await expect(page).toHaveURL(/skill=reading/);
			await expect(page).toHaveURL(/mode=assignment/);
			await expect(page).toHaveURL(/sortBy=error_rate_desc/);
			await expect(page).toHaveURL(/metric=percent/);
			await expect(page.getByTestId("stats-filter-class")).toHaveValue(
				class1Id,
			);
			await expect(page.getByTestId("stats-kpi-total-questions")).toContainText(
				"26",
			);

			// Reset to default view & verify responsive + Light/Dark POT
			await page.getByTestId("stats-filter-reset").click();
			await page.getByTestId("stats-sort-incorrect-desc").click();
			await page.getByTestId("stats-metric-count").click();
			await expect(page).toHaveURL(/\/teacher\/analytics$/);
			await expect(page.getByTestId("stats-kpi-total-questions")).toContainText(
				"63",
			);
			await verifyResponsiveAndPot(page, "analytics");

			// =========================================================================
			// Flow 2: /classes/$classId?tab=stats (lazy request + removed excluded)
			// =========================================================================
			let classTabRequests = 0;
			const countClassRequests = (req: { url(): string }) => {
				if (req.url().includes("/api/analytics/question-types")) {
					classTabRequests += 1;
				}
			};
			page.on("request", countClassRequests);
			await page.goto(`${TEACHER_BASE_URL}/classes/${class1Id}`);
			await expect(page.getByRole("heading", { name: class1Name })).toBeVisible(
				{ timeout: 15_000 },
			);
			await expect(page.getByTestId("class-tab-stats")).toBeVisible();
			expect(classTabRequests).toBe(0);
			page.off("request", countClassRequests);

			const classStatsResPromise = page.waitForResponse(
				(res) =>
					isQuestionTypeStatsResponse(res.url(), {
						classId: class1Id,
						mode: "assignment",
					}) && res.ok(),
				{ timeout: 20_000 },
			);
			await page.getByTestId("class-tab-stats").click();
			await expect(page).toHaveURL(
				new RegExp(`/teacher/classes/${class1Id}\\?tab=stats`),
			);
			await classStatsResPromise;

			// Default mode="assignment", removed student excluded completely
			await expect(
				page
					.getByTestId("stats-filter-mode")
					.getByRole("button", { name: "Bài tập lớp", exact: true }),
			).toHaveAttribute("aria-pressed", "true");
			await expect(page.getByTestId("stats-kpi-total-questions")).toContainText(
				"37",
			);
			await expect(
				page.getByTestId("stats-detail-row-reading:tfng"),
			).toContainText("20");
			await expect(
				page.getByTestId("stats-detail-row-reading:mcq"),
			).toHaveCount(0);
			await expect(page.getByTestId("stats-filter-student")).not.toContainText(
				"Học viên Gia Huy",
			);
			await expect(
				page.getByTestId("stats-students-attention"),
			).not.toContainText("Học viên Gia Huy");

			await verifyResponsiveAndPot(page, "class-stats");

			// Click "Lọc tại đây" on attention student -> narrows to 1 student (27 questions)
			const filterWeakResPromise = page.waitForResponse(
				(res) =>
					isQuestionTypeStatsResponse(res.url(), {
						classId: class1Id,
						mode: "assignment",
						studentId: studentWeakId,
					}) && res.ok(),
			);
			await page.getByTestId(`stats-attention-filter-${studentWeakId}`).click();
			await filterWeakResPromise;
			await expect(page).toHaveURL(new RegExp(`studentId=${studentWeakId}`));
			await expect(page.getByTestId("stats-students-attention")).toHaveCount(0);
			await expect(page.getByTestId("stats-kpi-total-questions")).toContainText(
				"27",
			);

			// Clear student filter (served from 60s React Query cache) & switch mode="all" (API omits default mode param)
			await page.getByTestId("stats-filter-student").selectOption("");
			await expect(page).not.toHaveURL(/studentId=/);
			await expect(page.getByTestId("stats-kpi-total-questions")).toContainText(
				"37",
			);

			const classAllModePromise = page.waitForResponse(
				(res) =>
					isQuestionTypeStatsResponse(res.url(), { classId: class1Id }) &&
					!new URL(res.url()).searchParams.has("mode") &&
					res.ok(),
			);
			await page
				.getByTestId("stats-filter-mode")
				.getByRole("button", {
					name: "Tất cả (gồm tự luyện HV lớp)",
					exact: true,
				})
				.click();
			await classAllModePromise;
			await expect(page).toHaveURL(/mode=all/);
			await expect(page.getByTestId("stats-kpi-total-questions")).toContainText(
				"43",
			);
			await expect(
				page.getByTestId("stats-detail-row-reading:mcq").locator("td").nth(1),
			).toHaveText("6");

			// =========================================================================
			// Flow 3: /students/$studentId?tab=stats + Drill-down + CTA /assignments
			// =========================================================================
			let studentTabRequests = 0;
			const countStudentRequests = (req: { url(): string }) => {
				if (req.url().includes("/api/analytics/question-types")) {
					studentTabRequests += 1;
				}
			};
			page.on("request", countStudentRequests);
			await page.goto(`${TEACHER_BASE_URL}/students/${studentWeakId}`);
			await expect(
				page.getByRole("heading", { name: "Học viên Minh An" }),
			).toBeVisible({ timeout: 15_000 });
			await expect(page.getByTestId("student-tab-stats")).toBeVisible();
			expect(studentTabRequests).toBe(0);
			page.off("request", countStudentRequests);

			const studentStatsResPromise = page.waitForResponse(
				(res) =>
					isQuestionTypeStatsResponse(res.url(), {
						studentId: studentWeakId,
					}) && res.ok(),
				{ timeout: 20_000 },
			);
			await page.getByTestId("student-tab-stats").click();
			await expect(page).toHaveURL(
				new RegExp(`/teacher/students/${studentWeakId}\\?tab=stats`),
			);
			await studentStatsResPromise;

			// Attention block & scope dropdowns hidden on single-student scope
			await expect(page.getByTestId("stats-students-attention")).toHaveCount(0);
			await expect(page.getByTestId("stats-filter-class")).toHaveCount(0);
			await expect(page.getByTestId("stats-filter-student")).toHaveCount(0);
			await expect(page.getByTestId("stats-kpi-total-questions")).toContainText(
				"33",
			);

			await verifyResponsiveAndPot(page, "student-stats");

			// Drill-down weakest row (reading:tfng) -> /grading/$attemptId?from=student-stats -> Back
			await page.getByTestId("stats-detail-expand-reading:tfng").click();
			const reviewLink = page.getByTestId(
				`stats-attempt-link-${attWeakTfngHybridId}`,
			);
			await expect(reviewLink).toBeVisible();
			await reviewLink.click();
			await expect(page).toHaveURL(
				new RegExp(
					`/teacher/grading/${attWeakTfngHybridId}\\?from=student-stats`,
				),
				{ timeout: 15_000 },
			);
			const backToStudentStats = page.getByRole("link", {
				name: "Về thống kê học viên",
			});
			await expect(backToStudentStats).toBeVisible({ timeout: 15_000 });
			await backToStudentStats.click();
			await expect(page).toHaveURL(
				new RegExp(`/teacher/students/${studentWeakId}\\?tab=stats`),
				{ timeout: 15_000 },
			);
			await expect(page.getByTestId("stats-dashboard")).toBeVisible({
				timeout: 15_000,
			});

			// CTA "Giao bài bổ trợ" -> /assignments with skill & q (no status=ready)
			await page.getByTestId("stats-practice-link-reading:tfng").click();
			await expect(page).toHaveURL(/\/teacher\/assignments\?/, {
				timeout: 15_000,
			});
			const assignSearch = new URL(page.url()).searchParams;
			expect(assignSearch.get("skill")).toBe("reading");
			expect(assignSearch.get("q")).toBe("True / False / NG");
			expect(assignSearch.get("status")).toBeNull();
			await expect(
				page.getByText("Reading P1: Urban Parks (TFNG Hybrid)").first(),
			).toBeVisible({ timeout: 15_000 });
		} finally {
			await context.close();
		}
	});
});
