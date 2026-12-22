import { mkdirSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import { expect, type Page, test } from "@playwright/test";
import {
	addDaysISO,
	mondayWeekStartISO,
	orgIdForTeacherEmail,
	readVerificationEmails,
	seedOrgMember,
	signUpViaApi,
	type VerificationEmailEntry,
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
	type: "tfng" | "headings" | "form" | "gap";
	correct: number;
	wrong: number;
	skipped: number;
	prefix: string;
}): BuiltQuizPayload {
	const total = spec.correct + spec.wrong + spec.skipped;
	const questions: QuizQuestionSeed[] = [];
	const answers: Record<string, string> = {};

	for (let i = 0; i < total; i += 1) {
		const isCorrect = i < spec.correct;
		const isWrong = i >= spec.correct && i < spec.correct + spec.wrong;

		let correctAnswer = "TRUE";
		let wrongAnswer = "FALSE";
		if (spec.type === "headings") {
			correctAnswer = "i";
			wrongAnswer = "ii";
		} else if (spec.type === "form") {
			correctAnswer = `code${i + 1}`;
			wrongAnswer = `wrong${i + 1}`;
		} else if (spec.type === "gap") {
			correctAnswer = `verb${i + 1}`;
			wrongAnswer = `bad${i + 1}`;
		}

		questions.push({
			stem: `${spec.prefix} Q${i + 1}`,
			opts: null,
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
					const issues: string[] = [];

					if (sw > vw) {
						const offenders: string[] = [];
						for (const el of document.querySelectorAll("*")) {
							const rect = el.getBoundingClientRect();
							if (rect.right > vw) {
								const tag = el.tagName.toLowerCase();
								const tid = el.getAttribute("data-testid") ?? "";
								const cls =
									typeof el.className === "string"
										? el.className.split(/\s+/).slice(0, 4).join(".")
										: "";
								offenders.push(
									`${tag}${tid ? `[${tid}]` : ""}${cls ? `.${cls}` : ""}:right=${Math.round(rect.right)}`,
								);
								if (offenders.length >= 10) break;
							}
						}
						issues.push(
							`document sw=${sw} > vw=${vw} (${offenders.join(", ")})`,
						);
					}

					const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
					if (dialog && dialog.scrollWidth > dialog.clientWidth) {
						issues.push(
							`dialog sw=${dialog.scrollWidth} > cw=${dialog.clientWidth}`,
						);
					}

					return issues.length > 0 ? issues.join("; ") : null;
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

async function capturePot(
	page: Page,
	filename: string,
	opts?: { fullPage?: boolean },
): Promise<void> {
	if (!CAPTURE_POT_DIR) return;
	mkdirSync(CAPTURE_POT_DIR, { recursive: true });
	await page.screenshot({
		path: resolve(CAPTURE_POT_DIR, filename),
		fullPage: opts?.fullPage ?? false,
		animations: "disabled",
	});
}

const CHART_CARD_TEST_IDS = [
	"weekly-report-chart-status",
	"weekly-report-chart-metrics",
	"weekly-report-chart-weak-types",
	"weekly-report-chart-student-progress",
] as const;

const CHART_IMG_TEST_IDS = [
	"weekly-report-chart-status-img",
	"weekly-report-chart-metrics-img",
	"weekly-report-chart-weak-types-img",
	"weekly-report-chart-student-progress-img",
] as const;

async function assertChartSvgRendered(
	page: Page,
	testId: string,
	viewportWidth?: number,
): Promise<void> {
	const container = page.getByTestId(testId);
	await expect(container).toBeVisible({ timeout: 15_000 });
	await expect
		.poll(
			async () => {
				const svg = container.locator("svg").first();
				if ((await svg.count()) === 0) return "missing-svg";
				const box = await svg.boundingBox();
				if (!box) return "no-box";
				if (box.width <= 0 || box.height <= 0) {
					return `empty-box:${box.width}x${box.height}`;
				}
				if (
					viewportWidth !== undefined &&
					box.x + box.width > viewportWidth + 1
				) {
					return `overflow-svg:${Math.round(box.x + box.width)}>${viewportWidth}`;
				}
				return "ok";
			},
			{
				timeout: 10_000,
				message: `expected rendered SVG inside ${testId}`,
			},
		)
		.toBe("ok");
}

async function assertChartsRendered(
	page: Page,
	viewportWidth?: number,
): Promise<void> {
	const section = page.getByTestId("weekly-report-charts-section");
	await expect(section).toBeVisible({ timeout: 15_000 });
	for (const cardId of CHART_CARD_TEST_IDS) {
		await expect(page.getByTestId(cardId)).toBeVisible({ timeout: 15_000 });
	}
	for (const imgId of CHART_IMG_TEST_IDS) {
		await assertChartSvgRendered(page, imgId, viewportWidth);
	}
	const chartsText = (await section.textContent()) ?? "";
	expect(chartsText).not.toContain("NaN");
}

function isPlaywrightSandboxedIframeSwError(message: string): boolean {
	// Playwright's global `serviceWorkers: "block"` initScript reads navigator.serviceWorker
	// inside the intentionally sandboxed email preview iframe (`sandbox=""` with no
	// allow-same-origin), raising Chromium's SecurityError unrelated to app code.
	return message.includes(
		"Failed to read the 'serviceWorker' property from 'Navigator': Service worker is disabled because the context is sandboxed",
	);
}

async function assertStudentMiniBar(
	page: Page,
	studentId: string,
	metric: "attendance" | "assignments" | "quiz",
	expectedValueNow: string,
): Promise<void> {
	const bar = page.getByTestId(
		`weekly-report-student-bar-${metric}-${studentId}`,
	);
	await expect(bar).toBeVisible();
	const progressbar = bar.locator('[role="progressbar"]');
	await expect(progressbar).toHaveCount(1);
	await expect(progressbar).toHaveAttribute("aria-valuenow", expectedValueNow);
}

async function waitForToastsToClear(page: Page): Promise<void> {
	await expect(page.locator("[data-sonner-toast]"))
		.toHaveCount(0, { timeout: 8_000 })
		.catch(() => {});
}

async function waitForLoggedEmail(
	predicate: (entry: VerificationEmailEntry) => boolean,
	timeoutMs = 15_000,
): Promise<VerificationEmailEntry> {
	let matched: VerificationEmailEntry | undefined;
	await expect
		.poll(
			async () => {
				const emails = await readVerificationEmails();
				matched = emails.find(predicate);
				return Boolean(matched);
			},
			{
				timeout: timeoutMs,
				message: "expected matching entry in .mail-log.jsonl",
			},
		)
		.toBe(true);
	if (!matched) {
		throw new Error("waitForLoggedEmail resolved without matching entry");
	}
	return matched;
}

test.describe("weekly student email report", () => {
	test("covers /analytics tab compatibility, preview KPIs & filters, email preview modal, config persistence, send now, bounce/retry, RBAC read-only, and responsive POT", async ({
		browser,
	}) => {
		test.setTimeout(180_000);

		const runToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
		const teacherEmail = `weekly.teacher.${runToken}@test.local`;
		const destEmail = `weekly.dest.${runToken}@test.local`;
		const failEmail = `weekly.fail.${runToken}@bounce.test`;
		const fixedEmail = `weekly.fixed.${runToken}@test.local`;
		const taEmail = `weekly.ta.${runToken}@test.local`;

		// Safe timestamps inside [periodStartAt, periodEndAt) on any day Mon..Sun (VN time)
		const todayISO = vietnamTodayISO();
		const weekStartISO = mondayWeekStartISO(todayISO);
		const periodStartMs = new Date(
			`${weekStartISO}T00:00:00.000+07:00`,
		).getTime();
		const sundayStartMs = new Date(
			`${addDaysISO(weekStartISO, 6)}T00:00:00.000+07:00`,
		).getTime();
		const windowEndMs = Math.min(Date.now(), sundayStartMs);
		const inWindowMs = Math.max(
			periodStartMs + 1_000,
			Math.min(windowEndMs - 5_000, periodStartMs + 60_000),
		);
		const earlyInWindowMs = Math.max(periodStartMs + 500, inWindowMs - 2_000);
		const now = Date.now();

		const classActiveId = crypto.randomUUID();
		const classActiveName = `IELTS 6.5 Tối ${runToken}`;

		const studentAttentionId = crypto.randomUUID();
		const studentWatchId = crypto.randomUUID();
		const studentStableId = crypto.randomUUID();
		const studentInactiveId = crypto.randomUUID();
		const studentRemovedId = crypto.randomUUID();
		const studentDemoId = `demo-student:${runToken}`;

		const enrAttentionId = crypto.randomUUID();
		const enrWatchId = crypto.randomUUID();
		const enrStableId = crypto.randomUUID();
		const enrInactiveId = crypto.randomUUID();
		const enrRemovedId = crypto.randomUUID();
		const enrDemoId = crypto.randomUUID();

		const promptReadingTfngId = crypto.randomUUID();
		const promptReadingHeadingsId = crypto.randomUUID();
		const promptListeningFormId = crypto.randomUUID();
		const promptGrammarGapId = crypto.randomUUID();
		const caOverdueId = crypto.randomUUID();
		const caQuizTfngId = crypto.randomUUID();
		const caQuizHeadingsId = crypto.randomUUID();
		const caQuizFormId = crypto.randomUUID();
		const caQuizGapId = crypto.randomUUID();

		const context = await browser.newContext({
			baseURL: WEB_ORIGIN,
			viewport: { width: 1440, height: 900 },
		});
		const page = await context.newPage();
		const pageErrors: string[] = [];
		const consoleErrors: string[] = [];
		page.on("pageerror", (err) => {
			if (!isPlaywrightSandboxedIframeSwError(err.message)) {
				pageErrors.push(err.message);
			}
		});
		page.on("console", (msg) => {
			if (msg.type() === "error") consoleErrors.push(msg.text());
		});

		try {
			await signUpViaApi(page, {
				name: "GV Báo Cáo E2E",
				email: teacherEmail,
				password: PASSWORD,
			});
			const orgId = await orgIdForTeacherEmail(teacherEmail);

			const db = await openDb();
			try {
				const schedule = JSON.stringify({
					days: [0, 2],
					start: "09:00",
					end: "10:30",
				});
				const attentionQuiz = buildAutoQuizPayload({
					type: "tfng",
					correct: 2,
					wrong: 3,
					skipped: 1,
					prefix: "Attention TFNG",
				});
				const watchHeadingsQuiz = buildAutoQuizPayload({
					type: "headings",
					correct: 5,
					wrong: 1,
					skipped: 0,
					prefix: "Watch Headings",
				});
				const watchFormQuiz = buildAutoQuizPayload({
					type: "form",
					correct: 4,
					wrong: 1,
					skipped: 1,
					prefix: "Watch Form",
				});
				const watchGapQuiz = buildAutoQuizPayload({
					type: "gap",
					correct: 2,
					wrong: 0,
					skipped: 1,
					prefix: "Watch Gap",
				});
				const stableQuiz = buildAutoQuizPayload({
					type: "tfng",
					correct: 6,
					wrong: 0,
					skipped: 0,
					prefix: "Stable TFNG",
				});
				const excludedQuiz = buildAutoQuizPayload({
					type: "tfng",
					correct: 0,
					wrong: 6,
					skipped: 0,
					prefix: "Excluded TFNG",
				});

				await db.batch([
					// 1 active class
					{
						sql: `INSERT INTO class (id, org_id, name, type, mode, schedule, sessions_total, sessions_done, status, start_date, created_at)
							VALUES (?,?,?, 'ielts', 'Online', ?, 12, 0, 'active', ?, ?)`,
						args: [
							classActiveId,
							orgId,
							classActiveName,
							schedule,
							weekStartISO,
							now,
						],
					},
					// 6 students (4 active across urgent/watch/stable/inactive, 1 removed, 1 demo-student:*)
					{
						sql: `INSERT INTO student (id, org_id, name, phone, email, zalo, parent_name, parent_phone, onboarding_completed_at, created_at)
							VALUES (?,?,?,?,?,?,?,?,?,?)`,
						args: [
							studentAttentionId,
							orgId,
							"Học viên Minh An",
							"0900000201",
							`minhan.${runToken}@test.local`,
							"0900000201",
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
							studentWatchId,
							orgId,
							"Học viên Lan Phương",
							"0900000205",
							`lanphuong.${runToken}@test.local`,
							"0900000205",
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
							studentStableId,
							orgId,
							"Học viên Bảo Châu",
							"0900000202",
							`baochau.${runToken}@test.local`,
							"0900000202",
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
							studentInactiveId,
							orgId,
							"Học viên Thảo Nhi",
							"0900000206",
							`thaonhi.${runToken}@test.local`,
							"0900000206",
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
							"0900000203",
							`giahuy.${runToken}@test.local`,
							"0900000203",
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
							studentDemoId,
							orgId,
							"Học viên Demo Ẩn",
							"0900000204",
							`demo.${runToken}@test.local`,
							"0900000204",
							"",
							"",
							now,
							now,
						],
					},
					// 6 enrollments
					{
						sql: `INSERT INTO enrollment (id, org_id, class_id, student_id, status, removed_at, created_at)
							VALUES (?,?,?,?, 'active', NULL, ?)`,
						args: [
							enrAttentionId,
							orgId,
							classActiveId,
							studentAttentionId,
							now,
						],
					},
					{
						sql: `INSERT INTO enrollment (id, org_id, class_id, student_id, status, removed_at, created_at)
							VALUES (?,?,?,?, 'active', NULL, ?)`,
						args: [enrWatchId, orgId, classActiveId, studentWatchId, now],
					},
					{
						sql: `INSERT INTO enrollment (id, org_id, class_id, student_id, status, removed_at, created_at)
							VALUES (?,?,?,?, 'active', NULL, ?)`,
						args: [enrStableId, orgId, classActiveId, studentStableId, now],
					},
					{
						sql: `INSERT INTO enrollment (id, org_id, class_id, student_id, status, removed_at, created_at)
							VALUES (?,?,?,?, 'active', NULL, ?)`,
						args: [enrInactiveId, orgId, classActiveId, studentInactiveId, now],
					},
					{
						sql: `INSERT INTO enrollment (id, org_id, class_id, student_id, status, removed_at, created_at)
							VALUES (?,?,?,?, 'removed', ?, ?)`,
						args: [
							enrRemovedId,
							orgId,
							classActiveId,
							studentRemovedId,
							now,
							now,
						],
					},
					{
						sql: `INSERT INTO enrollment (id, org_id, class_id, student_id, status, removed_at, created_at)
							VALUES (?,?,?,?, 'active', NULL, ?)`,
						args: [enrDemoId, orgId, classActiveId, studentDemoId, now],
					},
					// 7 lessons on weekStartISO (Mon) — 0 lessons for inactive student
					{
						sql: `INSERT INTO lesson (id, org_id, class_id, enrollment_id, day, time, dur, date, status, attendance, attendance_note, created_at)
							VALUES (?,?,?,?, 1, '09:00', 90, ?, 'completed', 'unexcused', 'Nghỉ không báo trước', ?)`,
						args: [
							crypto.randomUUID(),
							orgId,
							classActiveId,
							enrAttentionId,
							weekStartISO,
							now,
						],
					},
					{
						sql: `INSERT INTO lesson (id, org_id, class_id, enrollment_id, day, time, dur, date, status, attendance, created_at)
							VALUES (?,?,?,?, 1, '09:00', 90, ?, 'completed', 'present', ?)`,
						args: [
							crypto.randomUUID(),
							orgId,
							classActiveId,
							enrWatchId,
							weekStartISO,
							now,
						],
					},
					{
						sql: `INSERT INTO lesson (id, org_id, class_id, enrollment_id, day, time, dur, date, status, attendance, created_at)
							VALUES (?,?,?,?, 1, '10:30', 90, ?, 'completed', 'late', ?)`,
						args: [
							crypto.randomUUID(),
							orgId,
							classActiveId,
							enrWatchId,
							weekStartISO,
							now,
						],
					},
					{
						sql: `INSERT INTO lesson (id, org_id, class_id, enrollment_id, day, time, dur, date, status, attendance, created_at)
							VALUES (?,?,?,?, 1, '14:00', 90, ?, 'completed', 'excused', ?)`,
						args: [
							crypto.randomUUID(),
							orgId,
							classActiveId,
							enrWatchId,
							weekStartISO,
							now,
						],
					},
					{
						sql: `INSERT INTO lesson (id, org_id, class_id, enrollment_id, day, time, dur, date, status, attendance, created_at)
							VALUES (?,?,?,?, 1, '09:00', 90, ?, 'completed', 'present', ?)`,
						args: [
							crypto.randomUUID(),
							orgId,
							classActiveId,
							enrStableId,
							weekStartISO,
							now,
						],
					},
					{
						sql: `INSERT INTO lesson (id, org_id, class_id, enrollment_id, day, time, dur, date, status, attendance, created_at)
							VALUES (?,?,?,?, 1, '09:00', 90, ?, 'completed', 'unexcused', ?)`,
						args: [
							crypto.randomUUID(),
							orgId,
							classActiveId,
							enrRemovedId,
							weekStartISO,
							now,
						],
					},
					{
						sql: `INSERT INTO lesson (id, org_id, class_id, enrollment_id, day, time, dur, date, status, attendance, created_at)
							VALUES (?,?,?,?, 1, '09:00', 90, ?, 'completed', 'unexcused', ?)`,
						args: [
							crypto.randomUUID(),
							orgId,
							classActiveId,
							enrDemoId,
							weekStartISO,
							now,
						],
					},
					// 4 assignment prompts across 3 skills
					{
						sql: `INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, band, prompt, status, created_at)
							VALUES (?,?, 'task1', 'tfng', 'reading', 'p1', 'tfng', 'Reading P1: Weekly TFNG', '6.5', 'Read passage and answer TFNG.', 'ready', ?)`,
						args: [promptReadingTfngId, orgId, now],
					},
					{
						sql: `INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, band, prompt, status, created_at)
							VALUES (?,?, 'task1', 'headings', 'reading', 'p2', 'headings', 'Reading P2: Matching Headings', '6.5', 'Match headings to paragraphs.', 'ready', ?)`,
						args: [promptReadingHeadingsId, orgId, now],
					},
					{
						sql: `INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, band, prompt, status, created_at)
							VALUES (?,?, 'task1', 'form', 'listening', 's1', 'form', 'Listening S1: Form Completion', '6.0', 'Complete the form.', 'ready', ?)`,
						args: [promptListeningFormId, orgId, now],
					},
					{
						sql: `INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, band, prompt, status, created_at)
							VALUES (?,?, 'task1', 'gap', 'grammar', 'g1', 'gap', 'Grammar: Verb Tenses Gap-fill', '6.0', 'Fill the verb tense gaps.', 'ready', ?)`,
						args: [promptGrammarGapId, orgId, now],
					},
					// 5 class assignments due in window
					{
						sql: `INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due, due_at, class_study_pack_id, created_at)
							VALUES (?,?,?,?,?,?,?, NULL, ?)`,
						args: [
							caOverdueId,
							orgId,
							classActiveId,
							promptReadingTfngId,
							"HW Reading Overdue",
							weekStartISO,
							inWindowMs,
							now,
						],
					},
					{
						sql: `INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due, due_at, class_study_pack_id, created_at)
							VALUES (?,?,?,?,?,?,?, NULL, ?)`,
						args: [
							caQuizTfngId,
							orgId,
							classActiveId,
							promptReadingTfngId,
							"HW Reading Quiz TFNG",
							weekStartISO,
							inWindowMs,
							now,
						],
					},
					{
						sql: `INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due, due_at, class_study_pack_id, created_at)
							VALUES (?,?,?,?,?,?,?, NULL, ?)`,
						args: [
							caQuizHeadingsId,
							orgId,
							classActiveId,
							promptReadingHeadingsId,
							"HW Reading Headings",
							weekStartISO,
							inWindowMs,
							now,
						],
					},
					{
						sql: `INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due, due_at, class_study_pack_id, created_at)
							VALUES (?,?,?,?,?,?,?, NULL, ?)`,
						args: [
							caQuizFormId,
							orgId,
							classActiveId,
							promptListeningFormId,
							"HW Listening Form",
							weekStartISO,
							inWindowMs,
							now,
						],
					},
					{
						sql: `INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due, due_at, class_study_pack_id, created_at)
							VALUES (?,?,?,?,?,?,?, NULL, ?)`,
						args: [
							caQuizGapId,
							orgId,
							classActiveId,
							promptGrammarGapId,
							"HW Grammar Gap",
							weekStartISO,
							inWindowMs,
							now,
						],
					},
					// Targets: attention=1/2 (1 overdue), watch=3/4 (1 overdue), stable=1/1, inactive=0, removed/demo excluded
					{
						sql: `INSERT INTO class_assignment_target (id, org_id, assignment_id, student_id, submitted_at)
							VALUES (?,?,?,?, NULL)`,
						args: [crypto.randomUUID(), orgId, caOverdueId, studentAttentionId],
					},
					{
						sql: `INSERT INTO class_assignment_target (id, org_id, assignment_id, student_id, submitted_at)
							VALUES (?,?,?,?,?)`,
						args: [
							crypto.randomUUID(),
							orgId,
							caQuizTfngId,
							studentAttentionId,
							new Date(earlyInWindowMs).toISOString(),
						],
					},
					{
						sql: `INSERT INTO class_assignment_target (id, org_id, assignment_id, student_id, submitted_at)
							VALUES (?,?,?,?, NULL)`,
						args: [crypto.randomUUID(), orgId, caOverdueId, studentWatchId],
					},
					{
						sql: `INSERT INTO class_assignment_target (id, org_id, assignment_id, student_id, submitted_at)
							VALUES (?,?,?,?,?)`,
						args: [
							crypto.randomUUID(),
							orgId,
							caQuizHeadingsId,
							studentWatchId,
							new Date(earlyInWindowMs).toISOString(),
						],
					},
					{
						sql: `INSERT INTO class_assignment_target (id, org_id, assignment_id, student_id, submitted_at)
							VALUES (?,?,?,?,?)`,
						args: [
							crypto.randomUUID(),
							orgId,
							caQuizFormId,
							studentWatchId,
							new Date(earlyInWindowMs).toISOString(),
						],
					},
					{
						sql: `INSERT INTO class_assignment_target (id, org_id, assignment_id, student_id, submitted_at)
							VALUES (?,?,?,?,?)`,
						args: [
							crypto.randomUUID(),
							orgId,
							caQuizGapId,
							studentWatchId,
							new Date(earlyInWindowMs).toISOString(),
						],
					},
					{
						sql: `INSERT INTO class_assignment_target (id, org_id, assignment_id, student_id, submitted_at)
							VALUES (?,?,?,?,?)`,
						args: [
							crypto.randomUUID(),
							orgId,
							caQuizTfngId,
							studentStableId,
							new Date(earlyInWindowMs).toISOString(),
						],
					},
					{
						sql: `INSERT INTO class_assignment_target (id, org_id, assignment_id, student_id, submitted_at)
							VALUES (?,?,?,?, NULL)`,
						args: [crypto.randomUUID(), orgId, caOverdueId, studentRemovedId],
					},
					{
						sql: `INSERT INTO class_assignment_target (id, org_id, assignment_id, student_id, submitted_at)
							VALUES (?,?,?,?, NULL)`,
						args: [crypto.randomUUID(), orgId, caOverdueId, studentDemoId],
					},
					// Quiz attempts
					{
						sql: `INSERT INTO quiz_attempt (id, org_id, assignment_id, student_id, test_id, mode, status, questions_snapshot, answers, essay, correct_count, total_questions, started_at, submitted_at)
							VALUES (?,?,?,?, NULL, 'assignment', 'submitted', ?, ?, '', ?, ?, ?, ?)`,
						args: [
							crypto.randomUUID(),
							orgId,
							caQuizTfngId,
							studentAttentionId,
							attentionQuiz.questionsSnapshot,
							attentionQuiz.answers,
							attentionQuiz.correctCount,
							attentionQuiz.totalQuestions,
							earlyInWindowMs - 60_000,
							earlyInWindowMs,
						],
					},
					{
						sql: `INSERT INTO quiz_attempt (id, org_id, assignment_id, student_id, test_id, mode, status, questions_snapshot, answers, essay, correct_count, total_questions, started_at, submitted_at)
							VALUES (?,?,?,?, NULL, 'assignment', 'submitted', ?, ?, '', ?, ?, ?, ?)`,
						args: [
							crypto.randomUUID(),
							orgId,
							caQuizHeadingsId,
							studentWatchId,
							watchHeadingsQuiz.questionsSnapshot,
							watchHeadingsQuiz.answers,
							watchHeadingsQuiz.correctCount,
							watchHeadingsQuiz.totalQuestions,
							earlyInWindowMs - 60_000,
							earlyInWindowMs,
						],
					},
					{
						sql: `INSERT INTO quiz_attempt (id, org_id, assignment_id, student_id, test_id, mode, status, questions_snapshot, answers, essay, correct_count, total_questions, started_at, submitted_at)
							VALUES (?,?,?,?, NULL, 'assignment', 'submitted', ?, ?, '', ?, ?, ?, ?)`,
						args: [
							crypto.randomUUID(),
							orgId,
							caQuizFormId,
							studentWatchId,
							watchFormQuiz.questionsSnapshot,
							watchFormQuiz.answers,
							watchFormQuiz.correctCount,
							watchFormQuiz.totalQuestions,
							earlyInWindowMs - 60_000,
							earlyInWindowMs,
						],
					},
					{
						sql: `INSERT INTO quiz_attempt (id, org_id, assignment_id, student_id, test_id, mode, status, questions_snapshot, answers, essay, correct_count, total_questions, started_at, submitted_at)
							VALUES (?,?,?,?, NULL, 'assignment', 'submitted', ?, ?, '', ?, ?, ?, ?)`,
						args: [
							crypto.randomUUID(),
							orgId,
							caQuizGapId,
							studentWatchId,
							watchGapQuiz.questionsSnapshot,
							watchGapQuiz.answers,
							watchGapQuiz.correctCount,
							watchGapQuiz.totalQuestions,
							earlyInWindowMs - 60_000,
							earlyInWindowMs,
						],
					},
					{
						sql: `INSERT INTO quiz_attempt (id, org_id, assignment_id, student_id, test_id, mode, status, questions_snapshot, answers, essay, correct_count, total_questions, started_at, submitted_at)
							VALUES (?,?,?,?, NULL, 'assignment', 'submitted', ?, ?, '', ?, ?, ?, ?)`,
						args: [
							crypto.randomUUID(),
							orgId,
							caQuizTfngId,
							studentStableId,
							stableQuiz.questionsSnapshot,
							stableQuiz.answers,
							stableQuiz.correctCount,
							stableQuiz.totalQuestions,
							earlyInWindowMs - 60_000,
							earlyInWindowMs,
						],
					},
					{
						sql: `INSERT INTO quiz_attempt (id, org_id, assignment_id, student_id, test_id, mode, status, questions_snapshot, answers, essay, correct_count, total_questions, started_at, submitted_at)
							VALUES (?,?,?,?, NULL, 'assignment', 'submitted', ?, ?, '', ?, ?, ?, ?)`,
						args: [
							crypto.randomUUID(),
							orgId,
							caQuizTfngId,
							studentRemovedId,
							excludedQuiz.questionsSnapshot,
							excludedQuiz.answers,
							excludedQuiz.correctCount,
							excludedQuiz.totalQuestions,
							earlyInWindowMs - 60_000,
							earlyInWindowMs,
						],
					},
					{
						sql: `INSERT INTO quiz_attempt (id, org_id, assignment_id, student_id, test_id, mode, status, questions_snapshot, answers, essay, correct_count, total_questions, started_at, submitted_at)
							VALUES (?,?,?,?, NULL, 'assignment', 'submitted', ?, ?, '', ?, ?, ?, ?)`,
						args: [
							crypto.randomUUID(),
							orgId,
							caQuizTfngId,
							studentDemoId,
							excludedQuiz.questionsSnapshot,
							excludedQuiz.answers,
							excludedQuiz.correctCount,
							excludedQuiz.totalQuestions,
							earlyInWindowMs - 60_000,
							earlyInWindowMs,
						],
					},
					// 8 vocab reviews: stable (3 good + 1 again -> 75%), watch (4 good -> 100%)
					...(
						[
							{
								studentId: studentStableId,
								grade: "good",
								word: "resilient",
								translation: "kiên cường",
							},
							{
								studentId: studentStableId,
								grade: "good",
								word: "pragmatic",
								translation: "thực dụng",
							},
							{
								studentId: studentStableId,
								grade: "good",
								word: "coherent",
								translation: "mạch lạc",
							},
							{
								studentId: studentStableId,
								grade: "again",
								word: "mitigate",
								translation: "giảm nhẹ",
							},
							{
								studentId: studentWatchId,
								grade: "good",
								word: "nuanced",
								translation: "tinh tế",
							},
							{
								studentId: studentWatchId,
								grade: "good",
								word: "substantiate",
								translation: "chứng minh",
							},
							{
								studentId: studentWatchId,
								grade: "good",
								word: "bolster",
								translation: "củng cố",
							},
							{
								studentId: studentWatchId,
								grade: "good",
								word: "concise",
								translation: "súc tích",
							},
						] as const
					).map((v) => ({
						sql: `INSERT INTO vocab_review_log (id, student_id, card_id, deck_id, session_kind, grade, duration_ms, reviewed_at, word, translation)
							VALUES (?,?,?,?, 'review', ?, 2500, ?, ?, ?)`,
						args: [
							crypto.randomUUID(),
							v.studentId,
							crypto.randomUUID(),
							`deck-${runToken}`,
							v.grade,
							inWindowMs,
							v.word,
							v.translation,
						],
					})),
				]);
			} finally {
				db.close();
			}

			// Reload dashboard so kernel snapshot includes seeded records
			const kernelReload = page.waitForResponse(
				(res) => res.url().includes("/api/kernel") && res.ok(),
				{ timeout: 30_000 },
			);
			await page.goto(`${TEACHER_BASE_URL}/dashboard`);
			await kernelReload;

			// =====================================================================
			// 1. Backward compatibility on /analytics + switch to weekly-report tab
			// =====================================================================
			await page.goto(`${TEACHER_BASE_URL}/analytics`);
			await expect(page).toHaveURL(/\/teacher\/analytics$/, {
				timeout: 15_000,
			});
			await expect(
				page.getByRole("heading", { level: 1, name: "Thống kê dạng bài" }),
			).toBeVisible({ timeout: 15_000 });

			const configResPromise = page.waitForResponse(
				(res) => res.url().includes("/api/weekly-reports/config") && res.ok(),
				{ timeout: 20_000 },
			);
			const previewResPromise = page.waitForResponse(
				(res) => res.url().includes("/api/weekly-reports/preview") && res.ok(),
				{ timeout: 20_000 },
			);
			await page.getByTestId("analytics-tab-weekly-report").click();
			await Promise.all([configResPromise, previewResPromise]);

			await expect(page).toHaveURL(/\/teacher\/analytics\?tab=weekly-report/, {
				timeout: 15_000,
			});
			await expect(
				page.getByRole("heading", {
					level: 1,
					name: "Báo cáo học tập hằng tuần",
				}),
			).toBeVisible({ timeout: 15_000 });

			// =====================================================================
			// 2 & 3. Preview KPIs, 4 charts, mini bars, removed/demo exclusion,
			//        filter chips, email preview modal
			// =====================================================================
			await expect(
				page.getByTestId("weekly-report-kpi-total-students"),
			).toContainText("4");
			await expect(
				page.getByTestId("weekly-report-kpi-total-students"),
			).toContainText("3 có hoạt động tuần này");
			await expect(
				page.getByTestId("weekly-report-kpi-attention"),
			).toContainText("2");
			await expect(
				page.getByTestId("weekly-report-kpi-attention"),
			).toContainText("2 quá hạn · 2 vắng");
			await expect(
				page.getByTestId("weekly-report-kpi-submissions"),
			).toContainText("5");
			await expect(
				page.getByTestId("weekly-report-kpi-submissions"),
			).toContainText("2 bài quá hạn chưa nộp");
			await expect(
				page.getByTestId("weekly-report-kpi-attendance"),
			).toContainText("3 / 5");
			await expect(
				page.getByTestId("weekly-report-kpi-attendance"),
			).toContainText("1 đi muộn · 2 vắng");

			// 4 Recharts overview cards + legend + weak-types deep-link + BD4 metric switch
			await assertChartsRendered(page, 1440);
			const statusLegend = page.getByTestId(
				"weekly-report-chart-status-legend",
			);
			await expect(statusLegend).toContainText("Cần chú ý ngay");
			await expect(statusLegend).toContainText("Cần theo dõi");
			await expect(statusLegend).toContainText("Ổn định");
			await expect(statusLegend).toContainText("Chưa có hoạt động");
			await expect(statusLegend).toContainText("1 HV (25%)");

			const weakTypesLink = page.getByTestId(
				"weekly-report-chart-weak-types-link",
			);
			await expect(weakTypesLink).toBeVisible();
			const weakTypesHref = (await weakTypesLink.getAttribute("href")) ?? "";
			expect(weakTypesHref).toContain("/analytics");
			expect(weakTypesHref).toContain("period=7d");

			const completionMetricBtn = page.getByTestId(
				"weekly-report-chart-student-progress-metric-completion",
			);
			const attendanceMetricBtn = page.getByTestId(
				"weekly-report-chart-student-progress-metric-attendance",
			);
			const quizMetricBtn = page.getByTestId(
				"weekly-report-chart-student-progress-metric-quiz",
			);
			await expect(completionMetricBtn).toHaveAttribute("aria-pressed", "true");

			await attendanceMetricBtn.click();
			await expect(attendanceMetricBtn).toHaveAttribute("aria-pressed", "true");
			await expect(completionMetricBtn).toHaveAttribute(
				"aria-pressed",
				"false",
			);
			await assertChartSvgRendered(
				page,
				"weekly-report-chart-student-progress-img",
				1440,
			);
			expect(
				(await page
					.getByTestId("weekly-report-chart-student-progress")
					.textContent()) ?? "",
			).not.toContain("NaN");
			expect(pageErrors).toEqual([]);
			expect(consoleErrors).toEqual([]);

			await quizMetricBtn.click();
			await expect(quizMetricBtn).toHaveAttribute("aria-pressed", "true");
			await expect(attendanceMetricBtn).toHaveAttribute(
				"aria-pressed",
				"false",
			);
			await assertChartSvgRendered(
				page,
				"weekly-report-chart-student-progress-img",
				1440,
			);
			expect(
				(await page
					.getByTestId("weekly-report-chart-student-progress")
					.textContent()) ?? "",
			).not.toContain("NaN");
			expect(pageErrors).toEqual([]);
			expect(consoleErrors).toEqual([]);

			await completionMetricBtn.click();
			await expect(completionMetricBtn).toHaveAttribute("aria-pressed", "true");
			await assertChartSvgRendered(
				page,
				"weekly-report-chart-student-progress-img",
				1440,
			);

			const attentionCard = page.getByTestId(
				`weekly-report-student-card-${studentAttentionId}`,
			);
			const watchCard = page.getByTestId(
				`weekly-report-student-card-${studentWatchId}`,
			);
			const stableCard = page.getByTestId(
				`weekly-report-student-card-${studentStableId}`,
			);
			const inactiveCard = page.getByTestId(
				`weekly-report-student-card-${studentInactiveId}`,
			);
			await expect(attentionCard).toContainText("Học viên Minh An");
			await expect(attentionCard).toContainText("Cần chú ý");
			await expect(attentionCard).toContainText("1 vắng không bù");
			await expect(attentionCard).toContainText("1 quá hạn");
			await expect(attentionCard).toContainText("True / False / Not Given");
			await expect(attentionCard).toContainText("4/6 chưa đúng (66,7%)");
			await assertStudentMiniBar(page, studentAttentionId, "attendance", "0");
			await assertStudentMiniBar(page, studentAttentionId, "assignments", "50");
			await assertStudentMiniBar(page, studentAttentionId, "quiz", "33");

			await expect(watchCard).toContainText("Học viên Lan Phương");
			await expect(watchCard).toContainText("Cần chú ý");
			await expect(watchCard).toContainText("1 quá hạn");
			await assertStudentMiniBar(page, studentWatchId, "attendance", "67");
			await assertStudentMiniBar(page, studentWatchId, "assignments", "75");
			await assertStudentMiniBar(page, studentWatchId, "quiz", "73");

			await expect(stableCard).toContainText("Học viên Bảo Châu");
			await expect(stableCard).toContainText("Ổn định");
			await expect(stableCard).toContainText("1/1 buổi có mặt (100%)");
			await expect(stableCard).toContainText("4 lượt ôn · 75% nhớ");
			await expect(stableCard).toContainText("Không có câu sai (100% đúng)");
			await assertStudentMiniBar(page, studentStableId, "attendance", "100");
			await assertStudentMiniBar(page, studentStableId, "assignments", "100");
			await assertStudentMiniBar(page, studentStableId, "quiz", "100");

			await expect(inactiveCard).toContainText("Học viên Thảo Nhi");
			await expect(inactiveCard).toContainText("Chưa có hoạt động");
			await expect(
				page.getByTestId(
					`weekly-report-student-bar-attendance-${studentInactiveId}`,
				),
			).toHaveCount(0);
			await expect(
				page.getByTestId(
					`weekly-report-student-bar-assignments-${studentInactiveId}`,
				),
			).toHaveCount(0);
			await expect(
				page.getByTestId(`weekly-report-student-bar-quiz-${studentInactiveId}`),
			).toHaveCount(0);
			await expect(inactiveCard.locator('[role="progressbar"]')).toHaveCount(0);

			const studentList = page.getByTestId("weekly-report-student-list");
			await expect(studentList).not.toContainText("Học viên Gia Huy");
			await expect(studentList).not.toContainText("Học viên Demo Ẩn");
			await expect(
				page.getByTestId(`weekly-report-student-card-${studentRemovedId}`),
			).toHaveCount(0);
			await expect(
				page.getByTestId(`weekly-report-student-card-${studentDemoId}`),
			).toHaveCount(0);

			// Filter chip: Cần chú ý -> 2 cards, clear -> 4 cards
			await page
				.getByRole("group", { name: "Trạng thái học viên" })
				.getByRole("button", { name: "Cần chú ý", exact: true })
				.click();
			await expect(page).toHaveURL(/filter=attention/);
			await expect(attentionCard).toBeVisible();
			await expect(watchCard).toBeVisible();
			await expect(stableCard).toHaveCount(0);
			await expect(inactiveCard).toHaveCount(0);

			await page.getByTestId("weekly-report-filter-clear").click();
			await expect(page).not.toHaveURL(/filter=attention/);
			await expect(attentionCard).toBeVisible();
			await expect(watchCard).toBeVisible();
			await expect(stableCard).toBeVisible();
			await expect(inactiveCard).toBeVisible();

			// Email preview modal (<iframe sandbox="">)
			await waitForToastsToClear(page);
			const emailPreviewResPromise = page.waitForResponse(
				(res) =>
					res.url().includes("/api/weekly-reports/preview") &&
					res.url().includes("includeHtml=1") &&
					res.ok(),
				{ timeout: 20_000 },
			);
			await page.getByTestId("weekly-report-open-email-preview-btn").click();
			await emailPreviewResPromise;

			await expect(
				page.getByTestId("weekly-report-email-preview-modal"),
			).toBeVisible();
			const iframe = page.getByTestId("weekly-report-email-preview-iframe");
			await expect(iframe).toBeVisible();
			await expect(iframe).toHaveAttribute("sandbox", "");

			const srcdoc = (await iframe.getAttribute("srcdoc")) ?? "";
			expect(srcdoc).toContain("Học viên Minh An");
			expect(srcdoc).toContain("Học viên Lan Phương");
			expect(srcdoc).toContain("Học viên Bảo Châu");
			expect(srcdoc).toContain("Học viên Thảo Nhi");
			expect(srcdoc).toContain(`/teacher/students/${studentAttentionId}`);
			expect(srcdoc).toContain("/teacher/analytics?tab=weekly-report");
			expect(srcdoc).toContain(".chart-card");
			expect(srcdoc).toContain(".chart-track");
			expect(srcdoc).toContain("PHÂN BỐ TRẠNG THÁI");
			expect(srcdoc).toContain("TỶ LỆ THỰC HIỆN TUẦN");
			expect(srcdoc).toContain("TOP DẠNG BÀI HAY SAI");
			expect(srcdoc).toContain(".chart-bar-urgent");
			expect(srcdoc.match(/\/analytics\?period=7d/g) ?? []).toHaveLength(1);
			expect(srcdoc.toLowerCase()).not.toContain("<svg");
			expect(srcdoc.toLowerCase()).not.toContain("<script");
			expect(srcdoc.toLowerCase()).not.toContain("<img");
			expect(srcdoc.toLowerCase()).not.toContain("url(");
			expect(srcdoc).not.toContain("NaN");
			expect(srcdoc).not.toContain("Học viên Gia Huy");
			expect(srcdoc).not.toContain("Học viên Demo Ẩn");

			await assertNoOverflow(page, 1440, 900);

			// Viewport mobile toggle MUST be clicked while format === "html"
			const mobileViewportBtn = page.getByTestId(
				"weekly-report-email-viewport-mobile",
			);
			await mobileViewportBtn.click();
			await expect(mobileViewportBtn).toHaveAttribute("aria-pressed", "true");
			await expect(iframe).toHaveClass(/max-w-\[375px\]/);

			// Switch to plain-text tab
			const textTabBtn = page.getByTestId("weekly-report-email-format-text");
			await textTabBtn.click();
			await expect(textTabBtn).toHaveAttribute("aria-pressed", "true");
			const textPreview = page.getByTestId("weekly-report-email-preview-text");
			await expect(textPreview).toBeVisible();
			const previewTextContent = (await textPreview.textContent()) ?? "";
			expect(previewTextContent).toContain("Học viên Minh An");
			expect(previewTextContent).toContain("Học viên Lan Phương");
			expect(previewTextContent).toContain("Học viên Bảo Châu");
			expect(previewTextContent).toContain("Học viên Thảo Nhi");
			expect(previewTextContent).toContain("Cần chú ý");
			expect(previewTextContent).toContain("PHÂN BỐ TRẠNG THÁI HỌC VIÊN");
			expect(previewTextContent).toContain("TỶ LỆ THỰC HIỆN TUẦN");
			expect(previewTextContent).toContain("TOP DẠNG BÀI HAY SAI TUẦN");
			expect(previewTextContent).toMatch(/\[[#-]{10}\]/);
			expect(previewTextContent).not.toContain("NaN");
			expect(previewTextContent).not.toContain("Học viên Gia Huy");
			expect(previewTextContent).not.toContain("Học viên Demo Ẩn");

			await page
				.locator('[role="dialog"]')
				.getByRole("button", { name: "Đóng", exact: true })
				.filter({ hasText: "Đóng" })
				.click();
			await expect(
				page.getByTestId("weekly-report-email-preview-modal"),
			).toHaveCount(0);

			// =====================================================================
			// 4. Save config & verify reload persistence
			// =====================================================================
			const recipientInput = page.getByTestId("weekly-report-recipient-input");
			const hourSelect = page.getByTestId("weekly-report-send-hour-select");
			const enabledSwitch = page.getByTestId("weekly-report-enabled-switch");
			const saveConfigBtn = page.getByTestId("weekly-report-config-save-btn");

			await recipientInput.fill(destEmail);
			await hourSelect.selectOption("19:00");
			await enabledSwitch.click();
			await expect(enabledSwitch).toHaveAttribute("aria-checked", "true");

			const save1Promise = page.waitForResponse(
				(res) =>
					res.url().includes("/api/weekly-reports/config") &&
					res.request().method() === "PUT" &&
					res.ok(),
				{ timeout: 15_000 },
			);
			await saveConfigBtn.click();
			await save1Promise;
			await expect(saveConfigBtn).toBeDisabled();

			const reloadRes = await page.reload();
			expect(reloadRes?.status()).toBe(200);
			await expect(recipientInput).toHaveValue(destEmail);
			await expect(hourSelect).toHaveValue("19:00");
			await expect(enabledSwitch).toHaveAttribute("aria-checked", "true");
			await expect(
				page.getByTestId("weekly-report-status-badge"),
			).toContainText("Đang bật · Thứ 7 19:00");

			// =====================================================================
			// 5. Send Now + verify .mail-log.jsonl via readVerificationEmails()
			// =====================================================================
			await waitForToastsToClear(page);
			const sendNowBtn = page.getByTestId("weekly-report-send-now-btn");
			await expect(sendNowBtn).toBeEnabled();
			await sendNowBtn.click();

			await expect(page.getByTestId("weekly-report-send-modal")).toBeVisible();
			await expect(
				page.getByTestId("weekly-report-send-modal-recipient"),
			).toContainText(destEmail);
			await expect(
				page.getByTestId("weekly-report-send-modal-recipient"),
			).toContainText("Email tùy chỉnh");
			await expect(
				page.getByTestId("weekly-report-send-modal-period"),
			).toContainText("Giờ VN");
			await expect(
				page.getByTestId("weekly-report-send-modal-mode"),
			).toContainText("1 email tổng hợp (1 phần)");
			await expect(
				page.getByTestId("weekly-report-send-modal-count"),
			).toContainText("4 học viên đang học (2 cần chú ý)");

			await assertNoOverflow(page, 1440, 900);

			const sendNowPromise = page.waitForResponse(
				(res) =>
					res.url().includes("/api/weekly-reports/send-now") &&
					res.request().method() === "POST" &&
					res.ok(),
				{ timeout: 20_000 },
			);
			await page.getByTestId("weekly-report-send-confirm-btn").click();
			const sendNowRes = await sendNowPromise;
			const sendNowJson = (await sendNowRes.json()) as {
				runId: string;
				status: string;
			};
			expect(sendNowJson.status).toBe("sent");

			await expect(page.getByTestId("weekly-report-send-modal")).toHaveCount(0);
			const firstHistoryRow = page.getByTestId(
				`weekly-report-history-row-${sendNowJson.runId}`,
			);
			await expect(firstHistoryRow).toBeVisible();
			await expect(firstHistoryRow).toContainText("Đã gửi");
			await expect(firstHistoryRow).toContainText("Thủ công");
			await expect(firstHistoryRow).toContainText(destEmail);
			await expect(firstHistoryRow).toContainText("4");

			const firstMail = await waitForLoggedEmail(
				(entry) => entry.to.trim().toLowerCase() === destEmail && !entry.failed,
			);
			expect(firstMail.idempotencyKey).toBe(`wsr:${sendNowJson.runId}:e0:p1`);
			const firstMailText = firstMail.text ?? "";
			expect(firstMailText).toContain("Học viên Minh An");
			expect(firstMailText).toContain("Học viên Lan Phương");
			expect(firstMailText).toContain("Học viên Bảo Châu");
			expect(firstMailText).toContain("Học viên Thảo Nhi");
			expect(firstMailText).toContain("Cần chú ý");
			expect(firstMailText).toContain("PHÂN BỐ TRẠNG THÁI HỌC VIÊN");
			expect(firstMailText).toContain("TỶ LỆ THỰC HIỆN TUẦN");
			expect(firstMailText).toContain("TOP DẠNG BÀI HAY SAI TUẦN");
			expect(firstMailText).toMatch(/\[[#-]{10}\]/);
			expect(firstMailText).toContain(
				`/teacher/students/${studentAttentionId}`,
			);
			expect(firstMailText).toContain(`/teacher/students/${studentStableId}`);
			expect(firstMailText).toContain("/teacher/analytics?tab=weekly-report");
			expect(firstMailText).not.toContain("Học viên Gia Huy");
			expect(firstMailText).not.toContain("Học viên Demo Ẩn");

			// =====================================================================
			// 6. Bounce error -> Fix email -> Retry (:e1:)
			// =====================================================================
			await recipientInput.fill(failEmail);
			const saveFailPromise = page.waitForResponse(
				(res) =>
					res.url().includes("/api/weekly-reports/config") &&
					res.request().method() === "PUT" &&
					res.ok(),
				{ timeout: 15_000 },
			);
			await saveConfigBtn.click();
			await saveFailPromise;
			await expect(saveConfigBtn).toBeDisabled();

			await waitForToastsToClear(page);
			await sendNowBtn.click();
			await expect(
				page.getByTestId("weekly-report-send-modal-recipient"),
			).toContainText(failEmail);

			const sendFailPromise = page.waitForResponse(
				(res) =>
					res.url().includes("/api/weekly-reports/send-now") &&
					res.request().method() === "POST" &&
					res.ok(),
				{ timeout: 20_000 },
			);
			await page.getByTestId("weekly-report-send-confirm-btn").click();
			const sendFailRes = await sendFailPromise;
			const sendFailJson = (await sendFailRes.json()) as {
				runId: string;
				status: string;
			};
			expect(sendFailJson.status).toBe("failed");

			const failedRow = page.getByTestId(
				`weekly-report-history-row-${sendFailJson.runId}`,
			);
			await expect(failedRow).toBeVisible();
			await expect(failedRow).toContainText("Lỗi gửi");
			await expect(failedRow).toContainText(failEmail);

			const errorTextEl = page.getByTestId(
				`weekly-report-history-error-${sendFailJson.runId}`,
			);
			await expect(errorTextEl).toBeVisible();
			const errorText = (await errorTextEl.textContent()) ?? "";
			expect(errorText.trim().length).toBeGreaterThan(0);
			expect(errorText).toContain("mailbox unavailable");
			expect(errorText).not.toMatch(/Bearer|\bre_/i);

			const retryBtn = page.getByTestId(
				`weekly-report-history-retry-${sendFailJson.runId}`,
			);
			await expect(retryBtn).toBeVisible();

			await waitForLoggedEmail(
				(entry) =>
					entry.to.trim().toLowerCase() === failEmail && entry.failed === true,
			);

			// Update recipient to valid email & save
			await recipientInput.fill(fixedEmail);
			const saveFixedPromise = page.waitForResponse(
				(res) =>
					res.url().includes("/api/weekly-reports/config") &&
					res.request().method() === "PUT" &&
					res.ok(),
				{ timeout: 15_000 },
			);
			await saveConfigBtn.click();
			await saveFixedPromise;
			await expect(saveConfigBtn).toBeDisabled();

			// Open retry confirmation dialog
			await retryBtn.click();
			const retryDialog = page.locator('[role="dialog"]');
			await expect(retryDialog).toBeVisible();
			await expect(retryDialog).toContainText(fixedEmail);
			await expect(retryDialog).toContainText("Đã cập nhật từ email cũ");
			await expect(retryDialog).toContainText(failEmail);

			const retryPromise = page.waitForResponse(
				(res) =>
					res
						.url()
						.includes(`/api/weekly-reports/runs/${sendFailJson.runId}/retry`) &&
					res.request().method() === "POST" &&
					res.ok(),
				{ timeout: 20_000 },
			);
			await page.getByTestId("weekly-report-retry-confirm-btn").click();
			const retryRes = await retryPromise;
			const retryJson = (await retryRes.json()) as {
				status: string;
				retryEpoch: number;
			};
			expect(retryJson.status).toBe("sent");
			expect(retryJson.retryEpoch).toBe(1);

			await expect(retryDialog).toHaveCount(0);
			await expect(failedRow).toContainText("Đã gửi");
			await expect(failedRow).toContainText(fixedEmail);
			await expect(retryBtn).toHaveCount(0);

			const fixedMail = await waitForLoggedEmail(
				(entry) =>
					entry.to.trim().toLowerCase() === fixedEmail && !entry.failed,
			);
			expect(fixedMail.idempotencyKey).toContain(":e1:");
			expect(fixedMail.idempotencyKey).toBe(`wsr:${sendFailJson.runId}:e1:p1`);
			const fixedMailText = fixedMail.text ?? "";
			expect(fixedMailText).toContain("Học viên Minh An");
			expect(fixedMailText).toContain("Học viên Bảo Châu");
			expect(fixedMailText).not.toContain("Học viên Gia Huy");
			expect(fixedMailText).not.toContain("Học viên Demo Ẩn");

			// =====================================================================
			// 8. Responsive 3 viewports (+320px reflow) x Light & Dark + 10 POT PNGs
			// =====================================================================
			await waitForToastsToClear(page);
			try {
				for (const mode of ["light", "dark"] as const) {
					await setTheme(page, mode);
					await page.emulateMedia({ colorScheme: mode });

					await assertNoOverflow(page, 1440, 900);
					await expect(
						page.getByTestId("weekly-report-history-table"),
					).toBeVisible();
					await assertChartsRendered(page, 1440);
					await page.evaluate(() => window.scrollTo(0, 0));
					await capturePot(page, `weekly-report-1440-${mode}.png`, {
						fullPage: true,
					});

					await assertNoOverflow(page, 768, 1024);
					const tabletToggle = page.getByTestId("weekly-report-filter-toggle");
					await expect(tabletToggle).toBeVisible();
					await expect(tabletToggle).toHaveAttribute("aria-expanded", "false");
					await assertChartsRendered(page, 768);
					await page.evaluate(() => window.scrollTo(0, 0));
					await capturePot(page, `weekly-report-768-${mode}.png`, {
						fullPage: true,
					});

					await assertNoOverflow(page, 375, 812);
					const mobileToggle = page.getByTestId("weekly-report-filter-toggle");
					await expect(mobileToggle).toBeVisible();
					await expect(mobileToggle).toHaveAttribute("aria-expanded", "false");
					await expect(
						page.getByTestId("weekly-report-history-mobile-list"),
					).toBeVisible();
					await expect(
						page.getByTestId("weekly-report-history-table"),
					).toBeHidden();
					await assertChartsRendered(page, 375);
					await page.evaluate(() => window.scrollTo(0, 0));
					await capturePot(page, `weekly-report-375-${mode}.png`, {
						fullPage: true,
					});

					await assertNoOverflow(page, 320, 812);

					// Email preview modal (<iframe sandbox="">) — Desktop 600px & Mobile 375px
					await page.setViewportSize({ width: 1440, height: 900 });
					await waitForToastsToClear(page);
					await page
						.getByTestId("weekly-report-open-email-preview-btn")
						.click();
					const modalIframe = page.getByTestId(
						"weekly-report-email-preview-iframe",
					);
					await expect(modalIframe).toBeVisible();
					await expect
						.poll(async () => (await modalIframe.getAttribute("srcdoc")) ?? "")
						.toContain(".chart-card");
					await page.evaluate(
						() =>
							new Promise<void>((r) =>
								requestAnimationFrame(() => requestAnimationFrame(() => r())),
							),
					);
					await expect(
						page.getByTestId("weekly-report-email-viewport-desktop"),
					).toHaveAttribute("aria-pressed", "true");
					await assertNoOverflow(page, 1440, 900);
					// Scroll iframe past header/KPIs so all 3 email chart blocks are visible in POT.
					await modalIframe.hover();
					await page.mouse.wheel(0, 210);
					await page.evaluate(
						() =>
							new Promise<void>((r) =>
								requestAnimationFrame(() => requestAnimationFrame(() => r())),
							),
					);
					await capturePot(
						page,
						`weekly-report-email-modal-desktop-${mode}.png`,
					);

					const modalMobileBtn = page.getByTestId(
						"weekly-report-email-viewport-mobile",
					);
					await modalMobileBtn.click();
					await expect(modalMobileBtn).toHaveAttribute("aria-pressed", "true");
					await expect(modalIframe).toHaveClass(/max-w-\[375px\]/);
					await expect
						.poll(async () => (await modalIframe.boundingBox())?.width ?? 999)
						.toBeLessThanOrEqual(380);
					await modalIframe.hover();
					await page.mouse.wheel(0, 60);
					await page.evaluate(
						() =>
							new Promise<void>((r) =>
								requestAnimationFrame(() => requestAnimationFrame(() => r())),
							),
					);
					await assertNoOverflow(page, 1440, 900);
					await capturePot(
						page,
						`weekly-report-email-modal-mobile-${mode}.png`,
					);

					await page
						.locator('[role="dialog"]')
						.getByRole("button", { name: "Đóng", exact: true })
						.filter({ hasText: "Đóng" })
						.click();
					await expect(
						page.getByTestId("weekly-report-email-preview-modal"),
					).toHaveCount(0);
				}
			} finally {
				await page.emulateMedia({ colorScheme: "light" });
				await setTheme(page, "light");
			}

			// =====================================================================
			// 7. RBAC Read-Only (ta)
			// =====================================================================
			const taContext = await browser.newContext({
				baseURL: WEB_ORIGIN,
				viewport: { width: 1440, height: 900 },
			});
			const taPage = await taContext.newPage();
			const taPageErrors: string[] = [];
			const taConsoleErrors: string[] = [];
			taPage.on("pageerror", (err) => {
				if (!isPlaywrightSandboxedIframeSwError(err.message)) {
					taPageErrors.push(err.message);
				}
			});
			taPage.on("console", (msg) => {
				if (msg.type() === "error") taConsoleErrors.push(msg.text());
			});
			try {
				await seedOrgMember(taPage, {
					teacherEmail,
					role: "ta",
					name: "Trợ Giảng E2E",
					email: taEmail,
				});

				const taConfigPromise = taPage.waitForResponse(
					(res) => res.url().includes("/api/weekly-reports/config") && res.ok(),
					{ timeout: 20_000 },
				);
				const taPreviewPromise = taPage.waitForResponse(
					(res) =>
						res.url().includes("/api/weekly-reports/preview") && res.ok(),
					{ timeout: 20_000 },
				);
				await taPage.goto(`${TEACHER_BASE_URL}/analytics?tab=weekly-report`);
				await Promise.all([taConfigPromise, taPreviewPromise]);

				await expect(
					taPage.getByTestId("weekly-report-permission-banner"),
				).toBeVisible();

				const taRecipientInput = taPage.getByTestId(
					"weekly-report-recipient-input",
				);
				await expect(taRecipientInput).toBeDisabled();
				await expect(taRecipientInput).toHaveValue("");

				const taConfigCard = taPage.getByTestId("weekly-report-config-card");
				await expect(taConfigCard).not.toContainText(fixedEmail);
				await expect(taConfigCard).not.toContainText(destEmail);
				await expect(taConfigCard).not.toContainText(failEmail);
				await expect(taConfigCard).not.toContainText(teacherEmail);

				await expect(
					taPage.getByTestId("weekly-report-config-save-btn"),
				).toHaveCount(0);
				await expect(
					taPage.getByTestId("weekly-report-send-now-btn"),
				).toHaveCount(0);
				await expect(
					taPage.getByTestId("weekly-report-history-section"),
				).toHaveCount(0);

				// Academic preview & charts remain visible
				await expect(
					taPage.getByTestId("weekly-report-kpi-total-students"),
				).toContainText("4");
				await expect(
					taPage.getByTestId("weekly-report-charts-section"),
				).toBeVisible();
				await expect(
					taPage.getByTestId(
						`weekly-report-student-card-${studentAttentionId}`,
					),
				).toBeVisible();
				await expect(
					taPage.getByTestId(`weekly-report-student-card-${studentWatchId}`),
				).toBeVisible();
				await expect(
					taPage.getByTestId(`weekly-report-student-card-${studentStableId}`),
				).toBeVisible();
				await expect(
					taPage.getByTestId(`weekly-report-student-card-${studentInactiveId}`),
				).toBeVisible();

				// Email preview modal omits recipient email and send button for TA
				const taEmailPreviewPromise = taPage.waitForResponse(
					(res) =>
						res.url().includes("/api/weekly-reports/preview") &&
						res.url().includes("includeHtml=1") &&
						res.ok(),
					{ timeout: 20_000 },
				);
				await taPage
					.getByTestId("weekly-report-open-email-preview-btn")
					.click();
				await taEmailPreviewPromise;

				const taIframe = taPage.getByTestId(
					"weekly-report-email-preview-iframe",
				);
				await expect(taIframe).toBeVisible();
				await expect(taIframe).toHaveAttribute("sandbox", "");
				const taSrcdoc = (await taIframe.getAttribute("srcdoc")) ?? "";
				expect(taSrcdoc).toContain(".chart-card");
				expect(taSrcdoc).not.toContain(fixedEmail);
				expect(taSrcdoc).not.toContain(teacherEmail);
				await expect(
					taPage
						.locator('[role="dialog"]')
						.getByRole("button", { name: "Gửi báo cáo ngay" }),
				).toHaveCount(0);

				expect(taPageErrors).toEqual([]);
				expect(taConsoleErrors).toEqual([]);
			} finally {
				await taContext.close();
			}

			expect(pageErrors).toEqual([]);
			expect(consoleErrors).toEqual([]);
		} finally {
			await context.close();
		}
	});
});
