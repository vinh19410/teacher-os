import { mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import {
	addDaysISO,
	orgIdForTeacherEmail,
	seedOrgMember,
	signUpViaApi,
	verifyStudentEmailFromMailLog,
	vietnamTodayISO,
} from "./helpers";
import { seedQuizFixture, seedSubmittedEssay } from "./helpers-quiz";
import {
	API_ORIGIN,
	LMS_ORIGIN,
	STUDENT_BASE_URL,
	TEACHER_BASE_URL,
	WEB_ORIGIN,
} from "./origins";

const PASSWORD = "password-8chars";
const runToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const studentEmail = `audio.feedback.st.${runToken}@test.local`;
const speakingTitle = `Speaking Audio Feedback ${runToken}`;
const writing1Title = `Writing Both Feedback ${runToken}`;
const writing2Title = `Writing Audio Only ${runToken}`;
const writing3Title = `Writing TA RBAC ${runToken}`;
const hybridTitle = `Hybrid Writing Audio Feedback ${runToken}`;

const SPEAKING_SAMPLE = readFileSync(
	new URL("../fixtures/speaking-sample.mp3", import.meta.url),
);
const LOCAL_DB_PATH = fileURLToPath(new URL("../local.db", import.meta.url));
const REPORT_DIR = fileURLToPath(
	new URL("../../../plans/reports", import.meta.url),
);

test.describe.configure({ mode: "serial" });

let teacherContext: BrowserContext;
let teacherPage: Page;
let teacherEmail = "";
let orgId = "";
let classId = "";
let studentId = "";
let speakingAttemptId = "";
let writingAttempt1Id = "";
let writingAttempt2Id = "";
let writingAttempt3Id = "";
let hybridAttemptId = "";

async function installSyntheticMediaRecorder(page: Page): Promise<void> {
	await page.addInitScript(() => {
		const createSyntheticAudioStream = async (
			constraints?: MediaStreamConstraints,
		) => {
			if (constraints?.video) {
				throw new Error("Audio-only recorder must not request video track");
			}
			const audioCtx = new AudioContext();
			if (audioCtx.state === "suspended") {
				await audioCtx.resume();
			}
			const osc = audioCtx.createOscillator();
			const gain = audioCtx.createGain();
			gain.gain.value = 0.02;
			osc.connect(gain);
			const dest = audioCtx.createMediaStreamDestination();
			gain.connect(dest);
			osc.start();

			const tracks = [...dest.stream.getAudioTracks()];
			const combined = new MediaStream(tracks);
			for (const track of tracks) {
				const origStop = track.stop.bind(track);
				track.stop = () => {
					audioCtx.close().catch(() => {});
					origStop();
				};
			}
			return combined;
		};

		Object.defineProperty(navigator, "mediaDevices", {
			configurable: true,
			value: {
				getUserMedia: (constraints?: MediaStreamConstraints) =>
					createSyntheticAudioStream(constraints),
			},
		});
	});
}

async function installDeniedMic(page: Page): Promise<void> {
	await page.addInitScript(() => {
		Object.defineProperty(navigator, "mediaDevices", {
			configurable: true,
			value: {
				getUserMedia: async () => {
					throw new DOMException("Permission denied", "NotAllowedError");
				},
			},
		});
	});
}

async function signInStudent(page: Page): Promise<void> {
	await page.goto(`${LMS_ORIGIN}/login`);
	await page.locator("#tab-signin").click();
	await page.locator("#signin-email").fill(studentEmail);
	await page.locator("#signin-password").fill(PASSWORD);
	await page.locator("#panel-signin button[type='submit']").click();
	await expect(page).toHaveURL(new RegExp(`^${STUDENT_BASE_URL}/?$`), {
		timeout: 30_000,
	});
	await expect(page.getByRole("heading", { name: "Bài tập" })).toBeVisible();
}

async function openPaper(page: Page, title: string): Promise<void> {
	await page.getByRole("link", { name: `Làm bài: ${title}` }).click();
	const paper = page.getByTestId("navigator-progress");
	const startDialog = page.getByRole("alertdialog", {
		name: "Bắt đầu làm bài",
	});
	await expect(paper.or(startDialog)).toBeVisible();
	if (await startDialog.isVisible()) {
		await startDialog.getByRole("button", { name: "Bắt đầu" }).click();
	}
	await expect(paper).toBeVisible();
}

async function setBand(page: Page, label: string, band: string): Promise<void> {
	await page.getByLabel(label).evaluate((el, value) => {
		const input = el as HTMLInputElement;
		const setter = Object.getOwnPropertyDescriptor(
			HTMLInputElement.prototype,
			"value",
		)?.set;
		if (!setter) throw new Error("HTMLInputElement value setter unavailable");
		setter.call(input, value);
		input.dispatchEvent(new Event("input", { bubbles: true }));
		input.dispatchEvent(new Event("change", { bubbles: true }));
	}, band);
}

async function setWritingBands(page: Page, band: string): Promise<void> {
	await setBand(page, "Task Response", band);
	await setBand(page, "Coherence & Cohesion", band);
	await setBand(page, "Lexical Resource", band);
	await setBand(page, "Grammatical Range & Accuracy", band);
}

async function setSpeakingBands(page: Page, band: string): Promise<void> {
	await setBand(page, "Fluency & Coherence", band);
	await setBand(page, "Lexical Resource", band);
	await setBand(page, "Grammatical Range & Accuracy", band);
	await setBand(page, "Pronunciation", band);
}

async function recordAudioFeedback(
	page: Page,
	triggerTestId:
		| "audio-feedback-record-btn"
		| "audio-feedback-re-record-btn" = "audio-feedback-record-btn",
	durationMs = 1_400,
): Promise<void> {
	await page.getByTestId(triggerTestId).click();
	const stopBtn = page.getByTestId("audio-feedback-stop-btn");
	await expect(stopBtn).toBeVisible({ timeout: 10_000 });
	await page.waitForTimeout(durationMs);
	await stopBtn.click();
	await expect(page.getByTestId("audio-feedback-recorder")).toHaveAttribute(
		"data-state",
		"ready",
		{ timeout: 15_000 },
	);
}

async function seedSubmittedHybridAttempt(opts: {
	orgId: string;
	classId: string;
	studentId: string;
	title: string;
	essay: string;
}): Promise<string> {
	const db = createClient({ url: `file:${LOCAL_DB_PATH}` });
	await db.execute("PRAGMA busy_timeout = 5000;");
	try {
		const now = Date.now();
		const due = addDaysISO(vietnamTodayISO(), 30);
		const promptId = crypto.randomUUID();
		const assignmentId = crypto.randomUUID();
		const attemptId = crypto.randomUUID();
		const questions = [
			{
				stem: "Choose the correct word.",
				opts: ["Alpha", "Beta"],
				answer: "Alpha",
				alts: "",
			},
		];

		await db.execute({
			sql: `INSERT INTO assignment_prompt (
					id, org_id, task, genre, skill, part, type, title, band, source,
					prompt, intro, passage, transcript, cue_topic, cue_points,
					audio_name, audio_key, image_url, questions, option_bank, groups, note,
					status, writing_part, writing_type, writing_prompt, created_at
				) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'ready',?,?,?,?)`,
			args: [
				promptId,
				opts.orgId,
				"task2",
				"",
				"reading",
				"passage1",
				"mcq",
				opts.title,
				"7.0",
				"",
				"",
				"",
				"<p>Short reading passage for hybrid check.</p>",
				"",
				"",
				"",
				"",
				null,
				"",
				JSON.stringify(questions),
				"[]",
				"[]",
				"",
				"task2",
				"opinion",
				"<p>Discuss the role of technology in classrooms.</p>",
				now,
			],
		});
		await db.execute({
			sql: `INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due, note, session_date, created_at)
				VALUES (?,?,?,?,?,?,'',NULL,?)`,
			args: [
				assignmentId,
				opts.orgId,
				opts.classId,
				promptId,
				opts.title,
				due,
				now,
			],
		});
		await db.execute({
			sql: `INSERT INTO class_assignment_target (id, org_id, assignment_id, student_id, submitted_at)
				VALUES (?,?,?,?,?)`,
			args: [
				crypto.randomUUID(),
				opts.orgId,
				assignmentId,
				opts.studentId,
				new Date(now).toISOString(),
			],
		});
		await db.execute({
			sql: `INSERT INTO quiz_attempt (
					id, org_id, assignment_id, student_id, status, questions_snapshot,
					answers, essay, correct_count, started_at, submitted_at
				) VALUES (?,?,?,?,'submitted',?,?,?,1,?,?)`,
			args: [
				attemptId,
				opts.orgId,
				assignmentId,
				opts.studentId,
				JSON.stringify(questions),
				'{"0":"Alpha"}',
				opts.essay,
				now - 600_000,
				now,
			],
		});
		return attemptId;
	} finally {
		db.close();
	}
}

async function assertViewportAndMaybeCapture(
	page: Page,
	slug: "teacher" | "student",
	focusLocator?: ReturnType<Page["locator"]>,
): Promise<void> {
	const cases: Array<{
		label: string;
		width: number;
		height: number;
		theme: "light" | "dark";
	}> = [
		{ label: "1440-light", width: 1440, height: 900, theme: "light" },
		{ label: "1440-dark", width: 1440, height: 900, theme: "dark" },
		{ label: "768-light", width: 768, height: 1024, theme: "light" },
		{ label: "375-light", width: 375, height: 812, theme: "light" },
	];
	const capture = process.env.CAPTURE_POT === "1";
	if (capture) {
		mkdirSync(REPORT_DIR, { recursive: true });
	}
	for (const c of cases) {
		await page.setViewportSize({ width: c.width, height: c.height });
		await page.evaluate((theme) => {
			localStorage.setItem("theme", theme);
			document.documentElement.classList.toggle("dark", theme === "dark");
		}, c.theme);
		if (focusLocator) {
			await focusLocator.scrollIntoViewIfNeeded();
		}
		const overflow = await page.evaluate(
			() =>
				document.documentElement.scrollWidth >
				document.documentElement.clientWidth,
		);
		expect(overflow, `horizontal overflow on ${slug} (${c.label})`).toBe(false);
		if (capture) {
			await page.screenshot({
				path: `${REPORT_DIR}/grading-audio-feedback-${slug}-${c.label}.png`,
				animations: "disabled",
			});
		}
	}
	await page.evaluate(() => {
		localStorage.setItem("theme", "light");
		document.documentElement.classList.remove("dark");
	});
	await page.setViewportSize({ width: 1440, height: 900 });
}

test.beforeAll(async ({ browser }) => {
	test.setTimeout(120_000);
	teacherContext = await browser.newContext({ baseURL: WEB_ORIGIN });
	teacherPage = await teacherContext.newPage();
	await installSyntheticMediaRecorder(teacherPage);

	teacherEmail = await signUpViaApi(teacherPage, {
		name: "Cô Ghi Âm E2E",
	});
	orgId = await orgIdForTeacherEmail(teacherEmail);

	const fixture = await seedQuizFixture({
		orgId,
		orgName: "unused",
		className: `Lớp Ghi Âm ${runToken}`,
		studentName: "Học Viên Ghi Âm",
		studentEmail,
		prompts: [
			{
				title: speakingTitle,
				skill: "speaking",
				part: "part2",
				type: "speaking",
				cueTopic: "Describe a useful skill you learned",
				cuePoints: "what it is\nwho taught you\nwhy it is useful",
				note: "",
				passage: "",
				questions: [],
			},
			{
				title: writing1Title,
				skill: "writing",
				part: "task2",
				type: "opinion",
				note: "",
				passage: "",
				prompt: "<p>Public libraries should focus on digital resources.</p>",
				questions: [],
			},
			{
				title: writing2Title,
				skill: "writing",
				part: "task2",
				type: "opinion",
				note: "",
				passage: "",
				prompt: "<p>Urban transport should receive more funding.</p>",
				questions: [],
			},
			{
				title: writing3Title,
				skill: "writing",
				part: "task2",
				type: "opinion",
				note: "",
				passage: "",
				prompt: "<p>Schools should teach practical money skills.</p>",
				questions: [],
			},
		],
	});
	classId = fixture.classId;
	studentId = fixture.studentId;

	const signupContext = await browser.newContext();
	const signupPage = await signupContext.newPage();
	await signupPage.goto(`${LMS_ORIGIN}/login`);
	await signupPage.locator("#tab-signup").click();
	await signupPage.locator("#signup-name").fill("Học Viên Ghi Âm");
	await signupPage.locator("#signup-email").fill(studentEmail);
	await signupPage.locator("#signup-password").fill(PASSWORD);
	await signupPage.locator("#signup-confirm-password").fill(PASSWORD);
	await signupPage.locator("#signup-accept-terms").check();
	await signupPage.locator("#panel-signup button[type='submit']").click();
	await expect(signupPage.getByText("Email chưa được xác thực")).toBeVisible({
		timeout: 15_000,
	});
	await verifyStudentEmailFromMailLog(signupPage, studentEmail);
	await expect(signupPage).toHaveURL(new RegExp(`^${STUDENT_BASE_URL}/?$`), {
		timeout: 30_000,
	});
	await signupContext.close();

	writingAttempt1Id = await seedSubmittedEssay({
		orgId,
		assignmentId: fixture.assignmentIds[1] ?? "",
		studentId,
		essay:
			"Libraries play a vital role in communities by giving everyone access to books and reliable digital learning tools.",
		submittedAtMs: Date.now() - 120_000,
	});
	writingAttempt2Id = await seedSubmittedEssay({
		orgId,
		assignmentId: fixture.assignmentIds[2] ?? "",
		studentId,
		essay:
			"Investing in reliable public buses and trains reduces traffic congestion and lowers daily commuting costs.",
		submittedAtMs: Date.now() - 90_000,
	});
	writingAttempt3Id = await seedSubmittedEssay({
		orgId,
		assignmentId: fixture.assignmentIds[3] ?? "",
		studentId,
		essay:
			"Financial literacy helps teenagers budget wisely and avoid common debt traps after graduation.",
		submittedAtMs: Date.now() - 60_000,
	});
	hybridAttemptId = await seedSubmittedHybridAttempt({
		orgId,
		classId,
		studentId,
		title: hybridTitle,
		essay:
			"Classroom technology boosts student engagement when teachers combine interactive exercises with guided discussion.",
	});

	const sc = await browser.newContext();
	const sp = await sc.newPage();
	sp.on("dialog", (dialog) => void dialog.accept());
	await signInStudent(sp);
	await openPaper(sp, speakingTitle);
	await sp.getByTestId("media-dropzone-input").setInputFiles({
		name: "speaking-sample.mp3",
		mimeType: "audio/mpeg",
		buffer: SPEAKING_SAMPLE,
	});
	await expect(sp.getByTestId("speaking-media-name")).toHaveText(
		"speaking-sample.mp3",
	);
	await sp.getByRole("button", { name: "Nộp bài" }).click();
	const confirmDialog = sp.getByRole("alertdialog", {
		name: "Xác nhận nộp bài",
	});
	await expect(confirmDialog).toBeVisible();
	await confirmDialog.getByRole("button", { name: "Nộp bài" }).click();
	await expect(sp).toHaveURL(/\/learn\/quizzes\/attempt\//, {
		timeout: 30_000,
	});
	speakingAttemptId = new URL(sp.url()).pathname.split("/").pop() ?? "";
	expect(speakingAttemptId).not.toBe("");
	await sc.close();
});

test.afterAll(async () => {
	await teacherContext?.close();
});

test("1. Tổ hợp (c) Cả ghi âm + text trên Writing split, Speaking, Hybrid Writing & WritingReview + BR-AUDIO-01", async ({
	browser,
}) => {
	test.setTimeout(90_000);
	const sc = await browser.newContext();
	const sp = await sc.newPage();
	await signInStudent(sp);

	const gradingDocRes = await teacherPage.goto(
		`${TEACHER_BASE_URL}/grading/${writingAttempt1Id}`,
	);
	const permissionsPolicy = gradingDocRes?.headers()["permissions-policy"];
	if (permissionsPolicy) {
		expect(permissionsPolicy).toContain("microphone=(self)");
		expect(permissionsPolicy).not.toContain("microphone=()");
	}
	const micAllowedByDocumentPolicy = await teacherPage.evaluate(() => {
		const docWithPolicy = document as Document & {
			featurePolicy?: { allowsFeature?: (feature: string) => boolean };
		};
		return docWithPolicy.featurePolicy?.allowsFeature?.("microphone") !== false;
	});
	expect(micAllowedByDocumentPolicy).toBe(true);
	await setWritingBands(teacherPage, "6.5");
	const w1Feedback =
		"Lập luận rõ ràng, mở rộng thêm ví dụ thực tế để nâng điểm Task Response.";
	await teacherPage.locator("#grade-feedback").fill(w1Feedback);
	await recordAudioFeedback(teacherPage, "audio-feedback-record-btn");

	await expect(
		teacherPage.getByTestId("audio-feedback-status-badge"),
	).toContainText("Nháp · Chưa gửi học viên");
	await expect(
		teacherPage.getByTestId("audio-feedback-both-hint"),
	).toBeVisible();

	await teacherPage.getByTestId("save-draft").click();
	await expect(teacherPage.getByTestId("grade-saved")).toContainText(
		"Đã lưu nháp",
	);

	// Reload F5: bản ghi nháp + điểm/text còn nguyên trên cổng GV
	await teacherPage.reload();
	await expect(
		teacherPage.getByTestId("audio-feedback-status-badge"),
	).toContainText("Nháp · Chưa gửi học viên");
	await expect(teacherPage.locator("#grade-feedback")).toHaveValue(w1Feedback);
	await teacherPage.getByTestId("audio-feedback-play-btn").click();
	await expect(
		teacherPage.getByTestId("audio-feedback-player"),
	).toHaveAttribute("src", /^blob:/);

	// BR-AUDIO-01: trước khi chốt điểm, học viên tuyệt đối không thấy grade hoặc audio nháp
	const draftSummaryRes = await sp.request.get(
		`${API_ORIGIN}/api/student/attempts/${writingAttempt1Id}`,
	);
	expect(draftSummaryRes.status()).toBe(200);
	const draftSummaryJson = (await draftSummaryRes.json()) as {
		grade?: unknown;
	};
	expect(draftSummaryJson.grade ?? null).toBeNull();
	expect(JSON.stringify(draftSummaryJson)).not.toContain("feedbackAudio");
	const draftAudioRes = await sp.request.get(
		`${API_ORIGIN}/api/student/attempts/${writingAttempt1Id}/feedback-audio`,
	);
	expect(draftAudioRes.status()).toBe(404);

	// Gửi điểm -> Modal xác nhận hiện cả 2
	await teacherPage.getByTestId("publish-grade").click();
	await expect(
		teacherPage.getByTestId("confirm-publish-audio-feedback"),
	).toBeVisible();
	await expect(
		teacherPage.getByTestId("confirm-publish-text-feedback"),
	).toContainText(w1Feedback);
	await teacherPage.getByTestId("confirm-publish-grade").click();
	await expect(teacherPage.getByTestId("grade-saved")).toContainText(
		"Đã gửi điểm",
	);

	// Học viên xem Writing split-screen (AttemptGradeCard scrollable): audio trên, text dưới
	await sp.goto(
		`${STUDENT_BASE_URL}/learn/quizzes/attempt/${writingAttempt1Id}`,
	);
	const studentPlayer = sp.getByTestId("student-audio-feedback-player");
	const studentTextLabel = sp.getByTestId("student-text-feedback-label");
	const studentText = sp.getByTestId("grade-feedback");
	await expect(studentPlayer).toBeVisible();
	await expect(studentTextLabel).toHaveText("Nhận xét văn bản");
	await expect(studentText).toHaveText(w1Feedback);
	const audioBox = await studentPlayer.boundingBox();
	const textBox = await studentText.boundingBox();
	expect(audioBox).not.toBeNull();
	expect(textBox).not.toBeNull();
	expect((audioBox?.y ?? 0) < (textBox?.y ?? 0)).toBe(true);
	await sp.getByTestId("student-audio-feedback-play-btn").click();
	await expect(sp.getByTestId("student-audio-feedback-audio")).toHaveAttribute(
		"src",
		/^blob:/,
	);

	// Học viên mở /history -> WritingReview cũng hiển thị đồng thời cả 2
	await sp.goto(`${STUDENT_BASE_URL}/history`);
	const historyRow1 = sp.locator("tr[data-testid='history-entry-row']", {
		hasText: writing1Title,
	});
	await expect(historyRow1).toBeVisible();
	await historyRow1.getByRole("button", { name: "Xem nhận xét" }).click();
	const review = sp.getByTestId("writing-review");
	await expect(review).toBeVisible();
	await expect(
		review.getByTestId("student-audio-feedback-player"),
	).toBeVisible();
	await expect(review.getByTestId("student-text-feedback-label")).toHaveText(
		"Nhận xét văn bản",
	);
	await expect(review.getByTestId("grade-feedback")).toContainText(w1Feedback);

	// Chấm Speaking kèm cả ghi âm + text
	await teacherPage.goto(`${TEACHER_BASE_URL}/grading/${speakingAttemptId}`);
	await setSpeakingBands(teacherPage, "7.0");
	const spkFeedback = "Phát âm tự nhiên, nối âm khá ổn ở phần trả lời chính.";
	await teacherPage.locator("#grade-feedback").fill(spkFeedback);
	await recordAudioFeedback(teacherPage, "audio-feedback-record-btn");
	await teacherPage.getByTestId("publish-grade").click();
	await expect(
		teacherPage.getByTestId("confirm-publish-audio-feedback"),
	).toBeVisible();
	await expect(
		teacherPage.getByTestId("confirm-publish-text-feedback"),
	).toContainText(spkFeedback);
	await teacherPage.getByTestId("confirm-publish-grade").click();
	await expect(teacherPage.getByTestId("grade-saved")).toContainText(
		"Đã gửi điểm",
	);

	await sp.goto(
		`${STUDENT_BASE_URL}/learn/quizzes/attempt/${speakingAttemptId}`,
	);
	await expect(
		sp.getByRole("heading", { name: "Bài nói của bạn" }),
	).toBeVisible();
	const gradeCard = sp.getByTestId("attempt-grade");
	await expect(
		gradeCard.getByTestId("student-audio-feedback-player"),
	).toBeVisible();
	await expect(gradeCard.getByTestId("student-text-feedback-label")).toHaveText(
		"Nhận xét văn bản",
	);
	await expect(gradeCard.getByTestId("grade-feedback")).toHaveText(spkFeedback);

	// Chấm Hybrid Writing kèm cả ghi âm + text -> kiểm tra trang /detail
	await teacherPage.goto(`${TEACHER_BASE_URL}/grading/${hybridAttemptId}`);
	await setWritingBands(teacherPage, "7.0");
	const hybFeedback = "Phần Writing đáp ứng đúng câu hỏi và mạch lạc.";
	await teacherPage.locator("#grade-feedback").fill(hybFeedback);
	await recordAudioFeedback(teacherPage, "audio-feedback-record-btn");
	await teacherPage.getByTestId("publish-grade").click();
	await teacherPage.getByTestId("confirm-publish-grade").click();
	await expect(teacherPage.getByTestId("grade-saved")).toContainText(
		"Đã gửi điểm",
	);

	await sp.goto(
		`${STUDENT_BASE_URL}/learn/quizzes/attempt/${hybridAttemptId}/detail`,
	);
	const hybridSection = sp.getByTestId("detail-hybrid-writing-section");
	await expect(hybridSection).toBeVisible();
	await expect(
		hybridSection.getByTestId("student-audio-feedback-player"),
	).toBeVisible();
	await expect(
		hybridSection.getByTestId("student-text-feedback-label"),
	).toHaveText("Nhận xét văn bản");
	await expect(hybridSection.getByTestId("grade-feedback")).toHaveText(
		hybFeedback,
	);

	await sc.close();
});

test("2. Tổ hợp (b) Chỉ ghi âm không hiện text rỗng hay ngoặc kép trống", async ({
	browser,
}) => {
	test.setTimeout(60_000);
	const sc = await browser.newContext();
	const sp = await sc.newPage();
	await signInStudent(sp);

	await teacherPage.goto(`${TEACHER_BASE_URL}/grading/${writingAttempt2Id}`);
	await setWritingBands(teacherPage, "6.0");
	await recordAudioFeedback(teacherPage, "audio-feedback-record-btn");
	await teacherPage.getByTestId("publish-grade").click();

	await expect(
		teacherPage.getByTestId("confirm-publish-audio-feedback"),
	).toBeVisible();
	await expect(
		teacherPage.getByTestId("confirm-publish-text-feedback"),
	).toHaveCount(0);
	await expect(
		teacherPage.getByText("Chưa có nhận xét tổng cho học viên."),
	).toHaveCount(0);

	await teacherPage.getByTestId("confirm-publish-grade").click();
	await expect(teacherPage.getByTestId("grade-saved")).toContainText(
		"Đã gửi điểm",
	);

	await sp.goto(
		`${STUDENT_BASE_URL}/learn/quizzes/attempt/${writingAttempt2Id}`,
	);
	await expect(sp.getByTestId("student-audio-feedback-player")).toBeVisible();
	await expect(sp.getByTestId("student-text-feedback-label")).toHaveCount(0);
	await expect(sp.getByTestId("grade-feedback")).toHaveCount(0);

	await sp.goto(`${STUDENT_BASE_URL}/history`);
	const historyRow2 = sp.locator("tr[data-testid='history-entry-row']", {
		hasText: writing2Title,
	});
	await historyRow2.getByRole("button", { name: "Xem nhận xét" }).click();
	const review = sp.getByTestId("writing-review");
	await expect(
		review.getByTestId("student-audio-feedback-player"),
	).toBeVisible();
	await expect(review.getByTestId("grade-feedback")).toHaveCount(0);
	expect((await review.textContent()) ?? "").not.toContain("“”");

	await sc.close();
});

test("3. Post-publish staging: Huỷ/F5 giữ Audio v1, Cập nhật điểm đổi Audio v2 (Range 206), và Xoá", async ({
	browser,
}) => {
	test.setTimeout(90_000);
	const sc = await browser.newContext();
	const sp = await sc.newPage();
	await signInStudent(sp);

	const resV1 = await sp.request.get(
		`${API_ORIGIN}/api/student/attempts/${writingAttempt2Id}`,
	);
	expect(resV1.status()).toBe(200);
	const jsonV1 = (await resV1.json()) as {
		grade?: { feedbackAudio?: { uploadedAt?: string } } | null;
	};
	const uploadedAtV1 = jsonV1.grade?.feedbackAudio?.uploadedAt ?? "";
	expect(uploadedAtV1).not.toBe("");

	await teacherPage.goto(`${TEACHER_BASE_URL}/grading/${writingAttempt2Id}`);
	await expect(
		teacherPage.getByTestId("audio-feedback-status-badge"),
	).toContainText("Đã gửi học viên");

	// Ghi lại Audio v2 -> Huỷ modal -> Reload (F5) -> bản v1 vẫn nguyên vẹn
	await recordAudioFeedback(teacherPage, "audio-feedback-re-record-btn");
	const badge = teacherPage.getByTestId("audio-feedback-status-badge");
	await expect(badge).toHaveAttribute("data-sync", "staged");
	await expect(badge).toContainText("Bản mới · Chờ cập nhật điểm");

	await teacherPage.getByTestId("publish-grade").click();
	await teacherPage.getByTestId("cancel-publish-grade").click();

	teacherPage.once("dialog", (d) => void d.accept());
	await teacherPage.reload();
	await expect(
		teacherPage.getByTestId("audio-feedback-status-badge"),
	).toHaveAttribute("data-sync", "published");

	const resAfterCancel = await sp.request.get(
		`${API_ORIGIN}/api/student/attempts/${writingAttempt2Id}`,
	);
	const jsonAfterCancel = (await resAfterCancel.json()) as {
		grade?: { feedbackAudio?: { uploadedAt?: string } } | null;
	};
	expect(jsonAfterCancel.grade?.feedbackAudio?.uploadedAt).toBe(uploadedAtV1);

	// Ghi lại Audio v2 & bấm Cập nhật điểm -> học viên nhận bản v2 + Range 206
	await recordAudioFeedback(teacherPage, "audio-feedback-re-record-btn");
	await teacherPage.getByTestId("publish-grade").click();
	await teacherPage.getByTestId("confirm-publish-grade").click();
	await expect(teacherPage.getByTestId("grade-saved")).toContainText(
		"Đã cập nhật điểm",
	);

	const resV2 = await sp.request.get(
		`${API_ORIGIN}/api/student/attempts/${writingAttempt2Id}`,
	);
	const jsonV2 = (await resV2.json()) as {
		grade?: { feedbackAudio?: { uploadedAt?: string } } | null;
	};
	const uploadedAtV2 = jsonV2.grade?.feedbackAudio?.uploadedAt ?? "";
	expect(uploadedAtV2).not.toBe("");
	expect(uploadedAtV2).not.toBe(uploadedAtV1);

	const rangeRes = await sp.request.get(
		`${API_ORIGIN}/api/student/attempts/${writingAttempt2Id}/feedback-audio`,
		{ headers: { Range: "bytes=0-15" } },
	);
	expect(rangeRes.status()).toBe(206);
	expect(rangeRes.headers()["accept-ranges"]).toBe("bytes");
	expect(rangeRes.headers()["content-range"]).toMatch(/^bytes 0-15\/\d+$/);

	// Đánh dấu xoá (pending_delete) -> trước khi Cập nhật, HV vẫn nghe được 200
	await teacherPage.getByTestId("audio-feedback-delete-btn").click();
	await teacherPage.getByTestId("audio-feedback-delete-confirm-btn").click();
	await expect(
		teacherPage.getByTestId("audio-feedback-pending-delete"),
	).toBeVisible();

	const beforeDeleteCommit = await sp.request.get(
		`${API_ORIGIN}/api/student/attempts/${writingAttempt2Id}/feedback-audio`,
	);
	expect(beforeDeleteCommit.status()).toBe(200);

	await teacherPage.getByTestId("publish-grade").click();
	await expect(
		teacherPage.getByTestId("confirm-publish-audio-removed-note"),
	).toBeVisible();
	await teacherPage.getByTestId("confirm-publish-grade").click();
	await expect(teacherPage.getByTestId("grade-saved")).toContainText(
		"Đã cập nhật điểm",
	);

	const afterDeleteCommit = await sp.request.get(
		`${API_ORIGIN}/api/student/attempts/${writingAttempt2Id}/feedback-audio`,
	);
	expect(afterDeleteCommit.status()).toBe(404);
	await sp.goto(
		`${STUDENT_BASE_URL}/learn/quizzes/attempt/${writingAttempt2Id}`,
	);
	await expect(sp.getByTestId("student-audio-feedback-player")).toHaveCount(0);

	await sc.close();
});

test("4. RBAC Trợ giảng (ta): ghi/xoá nháp trước publish & chế độ chỉ xem sau publish", async ({
	browser,
}) => {
	test.setTimeout(90_000);
	const taContext = await browser.newContext({ baseURL: WEB_ORIGIN });
	const taPage = await taContext.newPage();
	await installSyntheticMediaRecorder(taPage);
	await seedOrgMember(taPage, { teacherEmail, role: "ta" });

	// Trước publish: TA ghi & xoá nháp được, bị khoá Gửi điểm
	await taPage.goto(`${TEACHER_BASE_URL}/grading/${writingAttempt3Id}`);
	await expect(taPage.getByTestId("publish-grade")).toBeDisabled();
	await recordAudioFeedback(taPage, "audio-feedback-record-btn");
	await expect(taPage.getByTestId("audio-feedback-status-badge")).toContainText(
		"Nháp · Chưa gửi học viên",
	);
	await taPage.getByTestId("audio-feedback-delete-btn").click();
	await taPage.getByTestId("audio-feedback-delete-confirm-btn").click();
	await expect(taPage.getByTestId("audio-feedback-recorder")).toHaveAttribute(
		"data-state",
		"idle",
	);

	// GV đứng lớp chấm + chốt điểm kèm audio & text
	await teacherPage.goto(`${TEACHER_BASE_URL}/grading/${writingAttempt3Id}`);
	await setWritingBands(teacherPage, "6.5");
	await teacherPage
		.locator("#grade-feedback")
		.fill("Nhận xét tổng hợp từ giáo viên đứng lớp.");
	await recordAudioFeedback(teacherPage, "audio-feedback-record-btn");
	await teacherPage.getByTestId("publish-grade").click();
	await teacherPage.getByTestId("confirm-publish-grade").click();
	await expect(teacherPage.getByTestId("grade-saved")).toContainText(
		"Đã gửi điểm",
	);

	// Sau publish: TA chỉ nghe, không thấy nút ghi/xoá và API trả 403 GRADE_PUBLISH_FORBIDDEN
	await taPage.reload();
	await expect(taPage.getByTestId("audio-feedback-play-btn")).toBeVisible();
	await expect(taPage.getByTestId("audio-feedback-record-btn")).toHaveCount(0);
	await expect(taPage.getByTestId("audio-feedback-re-record-btn")).toHaveCount(
		0,
	);
	await expect(taPage.getByTestId("audio-feedback-delete-btn")).toHaveCount(0);
	await expect(
		taPage.getByText("Bài đã chốt điểm — chế độ chỉ xem."),
	).toBeVisible();

	const putForbidden = await taPage.request.put(
		`${API_ORIGIN}/api/grading/${writingAttempt3Id}/feedback-audio`,
		{
			headers: {
				Origin: WEB_ORIGIN,
				"Content-Type": "audio/mpeg",
				"X-Audio-Duration": "2",
			},
			data: SPEAKING_SAMPLE,
		},
	);
	expect(putForbidden.status()).toBe(403);
	expect(await putForbidden.json()).toMatchObject({
		code: "GRADE_PUBLISH_FORBIDDEN",
	});

	const delForbidden = await taPage.request.delete(
		`${API_ORIGIN}/api/grading/${writingAttempt3Id}/feedback-audio`,
		{ headers: { Origin: WEB_ORIGIN } },
	);
	expect(delForbidden.status()).toBe(403);
	expect(await delForbidden.json()).toMatchObject({
		code: "GRADE_PUBLISH_FORBIDDEN",
	});

	await taContext.close();
});

test("5. Từ chối quyền Micro vẫn chấm tay bình thường & Responsive 3 viewport Light/Dark (+ POT)", async ({
	browser,
}) => {
	test.setTimeout(90_000);
	// Từ chối quyền Micro vẫn nhập nhận xét text bình thường
	const deniedPage = await teacherContext.newPage();
	await installDeniedMic(deniedPage);
	await deniedPage.goto(`${TEACHER_BASE_URL}/grading/${writingAttempt3Id}`);
	await deniedPage.getByTestId("audio-feedback-re-record-btn").click();
	const micErr = deniedPage.getByTestId("audio-feedback-error");
	await expect(micErr).toBeVisible();
	await expect(micErr).toHaveAttribute("data-error-kind", "permission_denied");
	await expect(deniedPage.locator("#grade-feedback")).toBeEditable();
	await deniedPage.close();

	// Responsive & POT cổng Giáo viên (tổ hợp cả 2: audio + text)
	await teacherPage.goto(`${TEACHER_BASE_URL}/grading/${writingAttempt1Id}`);
	await teacherPage.getByTestId("audio-feedback-play-btn").click();
	await expect(teacherPage.getByTestId("audio-feedback-player")).toBeVisible();
	await assertViewportAndMaybeCapture(
		teacherPage,
		"teacher",
		teacherPage.getByTestId("audio-feedback-recorder"),
	);

	// Responsive & POT cổng Học viên (tổ hợp cả 2: audio trên + text dưới)
	const sc = await browser.newContext();
	const sp = await sc.newPage();
	await signInStudent(sp);
	await sp.goto(
		`${STUDENT_BASE_URL}/learn/quizzes/attempt/${writingAttempt1Id}`,
	);
	await sp.getByTestId("student-audio-feedback-play-btn").click();
	await expect(sp.getByTestId("student-audio-feedback-audio")).toBeVisible();
	await assertViewportAndMaybeCapture(
		sp,
		"student",
		sp.getByTestId("student-audio-feedback-player"),
	);
	await sc.close();
});
