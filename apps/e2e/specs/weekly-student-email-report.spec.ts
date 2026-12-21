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
	type: "tfng";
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

		const correctAnswer = "TRUE";
		const wrongAnswer = "FALSE";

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
		const studentStableId = crypto.randomUUID();
		const studentRemovedId = crypto.randomUUID();
		const studentDemoId = `demo-student:${runToken}`;

		const enrAttentionId = crypto.randomUUID();
		const enrStableId = crypto.randomUUID();
		const enrRemovedId = crypto.randomUUID();
		const enrDemoId = crypto.randomUUID();

		const promptReadingTfngId = crypto.randomUUID();
		const caOverdueId = crypto.randomUUID();
		const caQuizId = crypto.randomUUID();

		const context = await browser.newContext({
			baseURL: WEB_ORIGIN,
			viewport: { width: 1440, height: 900 },
		});
		const page = await context.newPage();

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
					wrong: 4,
					skipped: 0,
					prefix: "Attention TFNG",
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
					// 4 students (2 active, 1 removed, 1 demo-student:*)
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
					// 4 enrollments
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
						args: [enrStableId, orgId, classActiveId, studentStableId, now],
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
					// 4 lessons on weekStartISO (Mon)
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
					// 1 reading TFNG prompt + 2 class assignments due in window
					{
						sql: `INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, band, prompt, status, created_at)
							VALUES (?,?, 'task1', 'tfng', 'reading', 'p1', 'tfng', 'Reading P1: Weekly TFNG', '6.5', 'Read passage and answer TFNG.', 'ready', ?)`,
						args: [promptReadingTfngId, orgId, now],
					},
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
							caQuizId,
							orgId,
							classActiveId,
							promptReadingTfngId,
							"HW Reading Quiz TFNG",
							weekStartISO,
							inWindowMs,
							now,
						],
					},
					// Targets: attention student has 1 overdue + 1 quiz submitted; stable has 1 quiz submitted; removed/demo excluded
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
							caQuizId,
							studentAttentionId,
							new Date(earlyInWindowMs).toISOString(),
						],
					},
					{
						sql: `INSERT INTO class_assignment_target (id, org_id, assignment_id, student_id, submitted_at)
							VALUES (?,?,?,?,?)`,
						args: [
							crypto.randomUUID(),
							orgId,
							caQuizId,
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
					// Quiz attempts on caQuizId
					{
						sql: `INSERT INTO quiz_attempt (id, org_id, assignment_id, student_id, test_id, mode, status, questions_snapshot, answers, essay, correct_count, total_questions, started_at, submitted_at)
							VALUES (?,?,?,?, NULL, 'assignment', 'submitted', ?, ?, '', ?, ?, ?, ?)`,
						args: [
							crypto.randomUUID(),
							orgId,
							caQuizId,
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
							caQuizId,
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
							caQuizId,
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
							caQuizId,
							studentDemoId,
							excludedQuiz.questionsSnapshot,
							excludedQuiz.answers,
							excludedQuiz.correctCount,
							excludedQuiz.totalQuestions,
							earlyInWindowMs - 60_000,
							earlyInWindowMs,
						],
					},
					// 4 vocab reviews for stable student (3 good + 1 again -> 75% retention)
					...(
						[
							{ grade: "good", word: "resilient", translation: "kiên cường" },
							{ grade: "good", word: "pragmatic", translation: "thực dụng" },
							{ grade: "good", word: "coherent", translation: "mạch lạc" },
							{ grade: "again", word: "mitigate", translation: "giảm nhẹ" },
						] as const
					).map((v) => ({
						sql: `INSERT INTO vocab_review_log (id, student_id, card_id, deck_id, session_kind, grade, duration_ms, reviewed_at, word, translation)
							VALUES (?,?,?,?, 'review', ?, 2500, ?, ?, ?)`,
						args: [
							crypto.randomUUID(),
							studentStableId,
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
			// 2 & 3. Preview KPIs, removed/demo exclusion, filter chips, email modal
			// =====================================================================
			await expect(
				page.getByTestId("weekly-report-kpi-total-students"),
			).toContainText("2");
			await expect(
				page.getByTestId("weekly-report-kpi-total-students"),
			).toContainText("2 có hoạt động tuần này");
			await expect(
				page.getByTestId("weekly-report-kpi-attention"),
			).toContainText("1");
			await expect(
				page.getByTestId("weekly-report-kpi-attention"),
			).toContainText("1 quá hạn · 1 vắng");
			await expect(
				page.getByTestId("weekly-report-kpi-submissions"),
			).toContainText("2");
			await expect(
				page.getByTestId("weekly-report-kpi-submissions"),
			).toContainText("1 bài quá hạn chưa nộp");
			await expect(
				page.getByTestId("weekly-report-kpi-attendance"),
			).toContainText("1 / 2");
			await expect(
				page.getByTestId("weekly-report-kpi-attendance"),
			).toContainText("0 đi muộn · 1 vắng");

			const attentionCard = page.getByTestId(
				`weekly-report-student-card-${studentAttentionId}`,
			);
			const stableCard = page.getByTestId(
				`weekly-report-student-card-${studentStableId}`,
			);
			await expect(attentionCard).toContainText("Học viên Minh An");
			await expect(attentionCard).toContainText("Cần chú ý");
			await expect(attentionCard).toContainText("1 vắng không bù");
			await expect(attentionCard).toContainText("1 quá hạn");
			await expect(attentionCard).toContainText("True / False / Not Given");
			await expect(attentionCard).toContainText("4/6 chưa đúng (66,7%)");

			await expect(stableCard).toContainText("Học viên Bảo Châu");
			await expect(stableCard).toContainText("Ổn định");
			await expect(stableCard).toContainText("1/1 buổi có mặt (100%)");
			await expect(stableCard).toContainText("4 lượt ôn · 75% nhớ");
			await expect(stableCard).toContainText("Không có câu sai (100% đúng)");

			const studentList = page.getByTestId("weekly-report-student-list");
			await expect(studentList).not.toContainText("Học viên Gia Huy");
			await expect(studentList).not.toContainText("Học viên Demo Ẩn");
			await expect(
				page.getByTestId(`weekly-report-student-card-${studentRemovedId}`),
			).toHaveCount(0);
			await expect(
				page.getByTestId(`weekly-report-student-card-${studentDemoId}`),
			).toHaveCount(0);

			// Filter chip: Cần chú ý -> 1 card, clear -> 2 cards
			await page
				.getByRole("group", { name: "Trạng thái học viên" })
				.getByRole("button", { name: "Cần chú ý", exact: true })
				.click();
			await expect(page).toHaveURL(/filter=attention/);
			await expect(attentionCard).toBeVisible();
			await expect(stableCard).toHaveCount(0);

			await page.getByTestId("weekly-report-filter-clear").click();
			await expect(page).not.toHaveURL(/filter=attention/);
			await expect(attentionCard).toBeVisible();
			await expect(stableCard).toBeVisible();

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
			expect(srcdoc).toContain("Học viên Bảo Châu");
			expect(srcdoc).toContain(`/teacher/students/${studentAttentionId}`);
			expect(srcdoc).toContain("/teacher/analytics?tab=weekly-report");
			expect(srcdoc).not.toContain("Học viên Gia Huy");
			expect(srcdoc).not.toContain("Học viên Demo Ẩn");

			await assertNoOverflow(page, 1440, 900);
			await capturePot(
				page,
				"weekly-report-modal-email-preview-1440-light.png",
			);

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
			expect(previewTextContent).toContain("Học viên Bảo Châu");
			expect(previewTextContent).toContain("Cần chú ý");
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
			).toContainText("2 học viên đang học (1 cần chú ý)");

			await assertNoOverflow(page, 1440, 900);
			await capturePot(page, "weekly-report-modal-send-now-1440-light.png");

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
			await expect(firstHistoryRow).toContainText("2");

			const firstMail = await waitForLoggedEmail(
				(entry) => entry.to.trim().toLowerCase() === destEmail && !entry.failed,
			);
			expect(firstMail.idempotencyKey).toBe(`wsr:${sendNowJson.runId}:e0:p1`);
			const firstMailText = firstMail.text ?? "";
			expect(firstMailText).toContain("Học viên Minh An");
			expect(firstMailText).toContain("Học viên Bảo Châu");
			expect(firstMailText).toContain("Cần chú ý");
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
			// 8. Responsive 3 viewports x Light & Dark + optional POT screenshots
			// =====================================================================
			await waitForToastsToClear(page);
			for (const mode of ["light", "dark"] as const) {
				await setTheme(page, mode);

				await assertNoOverflow(page, 1440, 900);
				await expect(
					page.getByTestId("weekly-report-history-table"),
				).toBeVisible();
				await page.evaluate(() => window.scrollTo(0, 0));
				await capturePot(page, `weekly-report-1440-${mode}.png`);

				await assertNoOverflow(page, 768, 1024);
				const tabletToggle = page.getByTestId("weekly-report-filter-toggle");
				await expect(tabletToggle).toBeVisible();
				await expect(tabletToggle).toHaveAttribute("aria-expanded", "false");
				await page.evaluate(() => window.scrollTo(0, 0));
				await capturePot(page, `weekly-report-768-${mode}.png`);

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
				await page.evaluate(() => window.scrollTo(0, 0));
				await capturePot(page, `weekly-report-375-${mode}.png`);
			}
			await setTheme(page, "light");

			// =====================================================================
			// 7. RBAC Read-Only (ta)
			// =====================================================================
			const taContext = await browser.newContext({
				baseURL: WEB_ORIGIN,
				viewport: { width: 1440, height: 900 },
			});
			const taPage = await taContext.newPage();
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

				// Academic preview remains visible
				await expect(
					taPage.getByTestId("weekly-report-kpi-total-students"),
				).toContainText("2");
				await expect(
					taPage.getByTestId(
						`weekly-report-student-card-${studentAttentionId}`,
					),
				).toBeVisible();
				await expect(
					taPage.getByTestId(`weekly-report-student-card-${studentStableId}`),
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
				expect(taSrcdoc).not.toContain(fixedEmail);
				expect(taSrcdoc).not.toContain(teacherEmail);
				await expect(
					taPage
						.locator('[role="dialog"]')
						.getByRole("button", { name: "Gửi báo cáo ngay" }),
				).toHaveCount(0);
			} finally {
				await taContext.close();
			}
		} finally {
			await context.close();
		}
	});
});
