import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import {
	expectNoHorizontalOverflow,
	orgIdForTeacherEmail,
	seedUserViaE2e,
	signUpViaApi,
} from "./helpers";
import { type QuizFixture, seedQuizFixture } from "./helpers-quiz";
import {
	API_ORIGIN,
	LMS_ORIGIN,
	STUDENT_BASE_URL,
	TEACHER_BASE_URL,
} from "./origins";

const PASSWORD = "password-8chars";
const runToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const studentEmail = `classify.student.${runToken}@test.local`;

const TITLE_LEAK = "4.2 Vowel sounds /eɪ/ /ɒ/ /ɪ/ /ʌ/ — Leak";
const TITLE_FULL = "4.2 Vowel sounds /eɪ/ /ɒ/ /ɪ/ /ʌ/ — Full";
const TITLE_RESP = "4.2 Vowel sounds /eɪ/ /ɒ/ /ɪ/ /ʌ/ — Responsive";
const TITLE_REVERSE = "4.2 Vowel sounds /eɪ/ /ɒ/ /ɪ/ /ʌ/ — Reverse";
const TITLE_ALTS = "Vocabulary Pronunciation Alts — Classify";

const VOWEL_OPTION_BANK = ["/eɪ/\tplace", "/ɒ/\thot", "/ɪ/\tquick", "/ʌ/\tup"];

const VOWEL_QUESTIONS = [
	{ stem: "built", opts: null, answer: "C", alts: "" },
	{ stem: "hundreds", opts: null, answer: "D", alts: "" },
	{ stem: "long", opts: null, answer: "B", alts: "" },
	{ stem: "say", opts: null, answer: "A", alts: "" },
	{
		stem: "under",
		opts: null,
		answer: "D",
		alts: "",
		explanation:
			'<p>/ˈʌndə(r)/ — nguyên âm ngắn /ʌ/ ở âm tiết đầu, cùng nhóm với "up".</p>',
	},
	{ stem: "space", opts: null, answer: "A", alts: "" },
	{ stem: "rock", opts: null, answer: "B", alts: "" },
	{ stem: "bridge", opts: null, answer: "C", alts: "" },
	{ stem: "lunch", opts: null, answer: "D", alts: "" },
	{
		stem: "strange",
		opts: null,
		answer: "A",
		alts: "",
		explanation:
			'<p>/streɪndʒ/ — nguyên âm đôi /eɪ/, cùng nhóm với "place".</p>',
	},
];

const SPEAKING_SAMPLE = readFileSync(
	new URL("../fixtures/speaking-sample.mp3", import.meta.url),
);

const CAPTURE_POT = process.env.CAPTURE_POT_CLASSIFY === "1";
const POT_DIR = fileURLToPath(
	new URL("../../../plans/reports", import.meta.url),
);

let fixture: QuizFixture;
let teacherStorageState: Awaited<
	ReturnType<Awaited<ReturnType<Page["context"]>>["storageState"]>
>;

interface CapturedJson {
	url: string;
	status: number;
	json: unknown;
}

function collectKeys(
	value: unknown,
	acc: Set<string> = new Set(),
): Set<string> {
	if (Array.isArray(value)) {
		for (const item of value) collectKeys(item, acc);
	} else if (value !== null && typeof value === "object") {
		for (const [key, child] of Object.entries(value)) {
			acc.add(key);
			collectKeys(child, acc);
		}
	}
	return acc;
}

function captureJsonGets(page: Page, urlPart: string): CapturedJson[] {
	const captured: CapturedJson[] = [];
	page.on("response", (res) => {
		if (res.request().method() !== "GET") return;
		if (!res.url().includes(urlPart)) return;
		void res
			.json()
			.then((json) =>
				captured.push({ url: res.url(), status: res.status(), json }),
			)
			.catch(() => {
				// non-JSON body
			});
	});
	return captured;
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

async function openClassifyPaper(page: Page, title: string): Promise<void> {
	await page.getByRole("link", { name: `Làm bài: ${title}` }).click();
	const board = page.getByTestId("classify-board");
	const startDialog = page.getByRole("alertdialog", {
		name: "Bắt đầu làm bài",
	});
	await expect(board.or(startDialog)).toBeVisible();
	if (await startDialog.isVisible()) {
		await startDialog.getByRole("button", { name: "Bắt đầu" }).click();
	}
	await expect(board).toBeVisible();
	await expect(page.getByTestId("navigator-progress")).toBeVisible();
}

async function readBankChipOrder(page: Page): Promise<number[]> {
	return page
		.locator(
			'[data-testid="classify-word-bank"] [data-testid^="classify-word-chip-"]',
		)
		.evaluateAll((els) =>
			els
				.map((el) => {
					const tid = el.getAttribute("data-testid") ?? "";
					const match = tid.match(/^classify-word-chip-(\d+)$/);
					return match ? Number(match[1]) : -1;
				})
				.filter((q) => q >= 0),
		);
}

async function setTheme(page: Page, theme: "light" | "dark"): Promise<void> {
	await page.evaluate((nextTheme) => {
		window.localStorage.setItem("theme", nextTheme);
		document.documentElement.classList.toggle("dark", nextTheme === "dark");
	}, theme);
}

async function maybeCapturePot(page: Page, name: string): Promise<void> {
	if (!CAPTURE_POT) return;
	mkdirSync(POT_DIR, { recursive: true });
	await page.screenshot({
		path: path.join(POT_DIR, name),
		fullPage: true,
		animations: "disabled",
	});
}

async function placeByClick(
	page: Page,
	q: number,
	colLabel: string,
): Promise<void> {
	await page.getByTestId(`classify-word-chip-${q}`).click();
	await expect(page.getByTestId("classify-selection-banner")).toBeVisible();
	await page.getByTestId(`classify-col-place-btn-${colLabel}`).click();
}

test.beforeAll(async ({ browser, request }) => {
	const teacherContext = await browser.newContext();
	const teacherPage = await teacherContext.newPage();
	const teacherEmail = await signUpViaApi(teacherPage, {
		name: "Cô Giao Tiếp Classify",
	});
	teacherStorageState = await teacherContext.storageState();
	const orgId = await orgIdForTeacherEmail(teacherEmail);

	const uploadRes = await teacherContext.request.put(
		`${API_ORIGIN}/api/assignments/audio`,
		{
			headers: {
				"Content-Type": "audio/mpeg",
				"X-File-Name": encodeURIComponent("Track 1.1.mp3"),
				Origin: LMS_ORIGIN,
			},
			data: SPEAKING_SAMPLE,
		},
	);
	expect(uploadRes.status()).toBe(201);
	const uploaded = (await uploadRes.json()) as { audioFileId: string };
	const audioKey = `assignment-audio/${orgId}/${uploaded.audioFileId}`;
	await teacherContext.close();

	const makeListeningClassify = (title: string) => ({
		title,
		skill: "listening",
		part: "s1",
		type: "classify",
		source: "Track 1.1 · Whole class · 2 min",
		audioName: "Track 1.1.mp3",
		audioKey,
		intro:
			"<p>Listen to Track 1.1. Repeat each word and write it in the correct vowel column.</p>",
		passage: "",
		transcript:
			"<p>Track 1.1: built, hundreds, long, say, under, space, rock, bridge, lunch, strange.</p>",
		note: "<p>Ghi chú giáo viên cho bài 4.2 Vowel sounds.</p>",
		optionBank: VOWEL_OPTION_BANK,
		questions: VOWEL_QUESTIONS,
	});

	fixture = await seedQuizFixture({
		orgId,
		orgName: `Classify Org ${runToken}`,
		className: `Lớp Giao tiếp ${runToken}`,
		studentName: "Học Viên Classify",
		studentEmail,
		classMeta: {
			type: "communication",
			level: "Giao tiếp",
		},
		prompts: [
			makeListeningClassify(TITLE_LEAK),
			makeListeningClassify(TITLE_FULL),
			makeListeningClassify(TITLE_RESP),
			makeListeningClassify(TITLE_REVERSE),
			{
				title: TITLE_ALTS,
				skill: "vocabulary",
				part: "v1",
				type: "classify",
				intro: "<p>Sort words by vowel pronunciation.</p>",
				passage: "",
				note: "<p>Từ either có 2 cách đọc /ˈiːðə/ và /ˈaɪðə/.</p>",
				optionBank: ["/iː/\tsee", "/aɪ/\tmy"],
				questions: [
					{
						stem: "either",
						opts: null,
						answer: "A",
						alts: "B",
						explanation: "<p>Cả hai cột /iː/ và /aɪ/ đều đúng.</p>",
					},
					{ stem: "meet", opts: null, answer: "A", alts: "" },
					{ stem: "time", opts: null, answer: "B", alts: "" },
				],
			},
		],
	});

	await seedUserViaE2e(request, {
		email: studentEmail,
		password: PASSWORD,
		name: "Học Viên Classify",
		role: "student",
		emailVerified: true,
	});
});

test("1. Leak-check 3 lớp, anti-spoiler, deterministic shuffle & ổn định <audio>", async ({
	page,
}) => {
	const jsonGets = captureJsonGets(page, "/api/student/assignments/");
	let startedAttemptId = "";
	page.on("response", (res) => {
		if (res.request().method() !== "POST") return;
		if (!res.url().endsWith("/quiz/start")) return;
		void res
			.json()
			.then((json) => {
				const id = (json as { attemptId?: string }).attemptId;
				if (id) startedAttemptId = id;
			})
			.catch(() => {
				// non-JSON body
			});
	});
	await signInStudent(page);
	await openClassifyPaper(page, TITLE_LEAK);

	await expect(page.getByTestId("navigator-progress")).toContainText(
		"Đã trả lời 0/10 câu",
	);

	// Layer 1: GET .../quiz JSON contains zero secret/solution keys.
	const quizGet = await expect
		.poll(() =>
			jsonGets.find(
				(entry) =>
					entry.status === 200 && new URL(entry.url).pathname.endsWith("/quiz"),
			),
		)
		.toBeDefined()
		.then(() =>
			jsonGets.find(
				(entry) =>
					entry.status === 200 && new URL(entry.url).pathname.endsWith("/quiz"),
			),
		);
	expect(quizGet).toBeDefined();
	const quizKeys = collectKeys(quizGet?.json);
	for (const secretKey of [
		"answer",
		"alts",
		"explanation",
		"note",
		"transcript",
	]) {
		expect(quizKeys.has(secretKey), `no secret key ${secretKey}`).toBe(false);
	}
	await expect.poll(() => startedAttemptId).not.toBe("");
	const attemptId = startedAttemptId;

	// Layer 2: Take DOM text never exposes transcript, explanation, note, or raw tab.
	const bodyText = await page.locator("body").innerText();
	expect(bodyText).not.toContain("Track 1.1: built");
	expect(bodyText).not.toContain("nguyên âm ngắn");
	expect(bodyText).not.toContain("Ghi chú giáo viên");
	expect(bodyText).not.toContain("\t");

	// Layer 3: In-progress attempt summary & detail both return 409.
	const summaryRes = await page.request.get(
		`${API_ORIGIN}/api/student/attempts/${attemptId}`,
	);
	expect(summaryRes.status()).toBe(409);
	const detailRes = await page.request.get(
		`${API_ORIGIN}/api/student/attempts/${attemptId}/detail`,
	);
	expect(detailRes.status()).toBe(409);

	// Audio player + HTTP 200 & 206 stream.
	const audioPlayer = page.getByTestId("quiz-audio-player");
	await expect(audioPlayer).toBeVisible();
	const currentSrc = await audioPlayer.evaluate(
		(el) => (el as HTMLAudioElement).currentSrc || (el as HTMLAudioElement).src,
	);
	expect(currentSrc).not.toBe("");

	const assignmentId = fixture.assignmentIds[0];
	const fullAudioRes = await page.request.get(
		`${API_ORIGIN}/api/student/assignments/${assignmentId}/audio`,
	);
	expect(fullAudioRes.status()).toBe(200);
	expect(fullAudioRes.headers()["content-type"]).toContain("audio/mpeg");

	const rangeAudioRes = await page.request.get(
		`${API_ORIGIN}/api/student/assignments/${assignmentId}/audio`,
		{ headers: { Range: "bytes=0-1023" } },
	);
	expect(rangeAudioRes.status()).toBe(206);

	// Deterministic shuffle != natural [0..9] & no #N index prefixes on chips.
	const orderBeforeReload = await readBankChipOrder(page);
	expect(orderBeforeReload).toHaveLength(10);
	expect(orderBeforeReload).not.toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
	const chipTexts = await page
		.locator(
			'[data-testid="classify-word-bank"] [data-testid^="classify-word-chip-"]',
		)
		.allInnerTexts();
	for (const txt of chipTexts) {
		expect(txt.trim()).not.toMatch(/^#\d+/);
	}

	// Reload keeps exact deterministic chip order.
	await page.reload();
	const resumeDialog = page.getByRole("alertdialog", {
		name: "Tiếp tục bài làm",
	});
	await expect(
		page.getByTestId("classify-board").or(resumeDialog),
	).toBeVisible();
	if (await resumeDialog.isVisible()) {
		await resumeDialog.getByRole("button", { name: "Tiếp tục" }).click();
	}
	await expect(page.getByTestId("classify-word-bank")).toBeVisible();
	const orderAfterReload = await readBankChipOrder(page);
	expect(orderAfterReload).toEqual(orderBeforeReload);

	// Anti-spoiler: equal column heights & zero "0/3" / "0/2" counters; examples draggable="false".
	const heights: number[] = [];
	const expectedExamples = [
		["A", "place"],
		["B", "hot"],
		["C", "quick"],
		["D", "up"],
	] as const;
	for (const [colId, exWord] of expectedExamples) {
		const colBox = await page
			.getByTestId(`classify-col-${colId}`)
			.boundingBox();
		expect(colBox).not.toBeNull();
		heights.push(colBox?.height ?? 0);

		const exEl = page.getByTestId(`classify-col-example-${colId}`);
		await expect(exEl).toContainText(exWord);
		await expect(exEl).toHaveAttribute("draggable", "false");
		await expect(
			exEl.locator('[data-testid^="classify-chip-remove-"]'),
		).toHaveCount(0);
	}
	expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(1);
	const boardText = await page.getByTestId("classify-board").innerText();
	expect(boardText).not.toMatch(/\b0\/[23]\b/);
});

test("2. Desktop full flow: dragTo + click-to-place + keyboard + F5 reload + submit 7/2/1 + summary + /detail + teacher /grading", async ({
	browser,
	page,
}) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await signInStudent(page);
	await openClassifyPaper(page, TITLE_FULL);

	// Mark <audio> instance to prove drag & drop does not remount it.
	await expect(page.getByTestId("quiz-audio-player")).toBeVisible();
	await page.evaluate(() => {
		const el = document.querySelector('[data-testid="quiz-audio-player"]');
		(window as { __classifyAudioRef?: Element | null }).__classifyAudioRef = el;
	});

	// 1) HTML5 dragTo 3-way: Bank -> Column, Column -> Column, Column -> Bank -> Column.
	await page
		.getByTestId("classify-word-chip-0")
		.dragTo(page.getByTestId("classify-col-dropzone-C")); // built -> /ɪ/ (correct)
	await page
		.getByTestId("classify-word-chip-1")
		.dragTo(page.getByTestId("classify-col-dropzone-D")); // hundreds -> /ʌ/ (correct)
	await page
		.getByTestId("classify-word-chip-2")
		.dragTo(page.getByTestId("classify-col-dropzone-B")); // long -> /ɒ/ (correct)
	await page
		.getByTestId("classify-word-chip-3")
		.dragTo(page.getByTestId("classify-col-dropzone-A")); // say -> /eɪ/ (correct)

	// Move `under` (q=4): A -> B (/ɒ/, wrong!).
	await page
		.getByTestId("classify-word-chip-4")
		.dragTo(page.getByTestId("classify-col-dropzone-A"));
	await page
		.getByTestId("classify-word-chip-4")
		.dragTo(page.getByTestId("classify-col-dropzone-B"));
	await expect(
		page.getByTestId("classify-col-B").getByTestId("classify-word-chip-4"),
	).toBeVisible();

	// Return `say` (q=3) to Bank via dragTo, then drop back into A.
	await page
		.getByTestId("classify-word-chip-3")
		.dragTo(page.getByTestId("classify-word-bank"));
	await expect(
		page.getByTestId("classify-word-bank").getByTestId("classify-word-chip-3"),
	).toBeVisible();
	await page
		.getByTestId("classify-word-chip-3")
		.dragTo(page.getByTestId("classify-col-dropzone-A"));

	const sameAudioRef = await page.evaluate(() => {
		const current = document.querySelector('[data-testid="quiz-audio-player"]');
		return (
			current !== null &&
			current ===
				(window as { __classifyAudioRef?: Element | null }).__classifyAudioRef
		);
	});
	expect(sameAudioRef).toBe(true);

	// 2) Click-to-place & remove button `×`.
	await placeByClick(page, 5, "A"); // space -> /eɪ/ (correct)
	await placeByClick(page, 6, "D"); // rock -> /ʌ/ (wrong!)
	await placeByClick(page, 7, "B"); // bridge -> /ɒ/ temporarily
	await page.getByTestId("classify-chip-remove-7").click();
	await expect(
		page.getByTestId("classify-word-bank").getByTestId("classify-word-chip-7"),
	).toBeVisible();
	await placeByClick(page, 7, "C"); // bridge -> /ɪ/ (correct)

	// 3) Keyboard A11y: Enter + key "4" on `lunch` (q=8 -> D /ʌ/).
	const lunchChip = page.getByTestId("classify-word-chip-8");
	await lunchChip.focus();
	await page.keyboard.press("Enter");
	await expect(page.getByTestId("classify-selection-banner")).toBeVisible();
	await page.keyboard.press("4");
	await expect(
		page.getByTestId("classify-col-D").getByTestId("classify-word-chip-8"),
	).toBeVisible();
	await expect(page.getByTestId("classify-live-region")).toContainText("/ʌ/");
	const activeIsBody = await page.evaluate(
		() => document.activeElement === document.body,
	);
	expect(activeIsBody).toBe(false);

	// Keep `strange` (q=9) unplaced -> 9/10 answered.
	await expect(page.getByTestId("navigator-progress")).toContainText(
		"Đã trả lời 9/10 câu",
	);
	await expect(page.getByTestId("save-state")).toHaveAttribute(
		"data-state",
		"saved",
	);

	// 4) F5 reload & resume persistence.
	await page.reload();
	const resumeDialog = page.getByRole("alertdialog", {
		name: "Tiếp tục bài làm",
	});
	await expect(resumeDialog).toBeVisible();
	await resumeDialog.getByRole("button", { name: "Tiếp tục" }).click();
	await expect(page.getByTestId("navigator-progress")).toContainText(
		"Đã trả lời 9/10 câu",
	);
	await expect(
		page.getByTestId("classify-col-B").getByTestId("classify-word-chip-4"),
	).toBeVisible();
	await expect(
		page.getByTestId("classify-word-bank").getByTestId("classify-word-chip-9"),
	).toBeVisible();

	// 5) Submit Guard ("1 câu hỏi chưa làm") & confirm submit.
	await page.getByRole("button", { name: "Nộp bài" }).click();
	const guard = page.getByRole("alertdialog", {
		name: "Bạn còn câu hỏi chưa làm",
	});
	await expect(guard).toBeVisible();
	await expect(guard).toContainText("Bạn còn 1 câu hỏi chưa làm.");
	await guard.getByRole("button", { name: "Nộp bài" }).click();

	await expect(page).toHaveURL(/\/student\/learn\/quizzes\/attempt\/[^/]+$/, {
		timeout: 30_000,
	});
	const attemptId =
		new URL(page.url()).pathname.split("/").filter(Boolean).pop() ?? "";
	expect(attemptId).toBeTruthy();

	// 6) Summary assertions: 7/2/1, Band hidden, AttemptCompactList clean.
	await expect(page.getByTestId("attempt-correct")).toHaveText("7");
	await expect(page.getByTestId("attempt-wrong")).toHaveText("2");
	await expect(page.getByTestId("attempt-skipped")).toHaveText("1");
	await expect(page.getByTestId("attempt-estimated-band")).toHaveCount(0);

	const compactList = page.getByTestId("attempt-compact-list");
	await expect(compactList.locator("li")).toHaveCount(10);
	const underRow = compactList.locator("li", { hasText: "under" });
	await expect(underRow).toContainText("/ɒ/");
	await expect(underRow).toContainText("Đáp án: /ʌ/");
	const strangeRow = compactList.locator("li", { hasText: "strange" });
	await expect(strangeRow).toContainText("Chưa xếp");
	await expect(strangeRow).toContainText("Đáp án: /eɪ/");

	const compactText = await compactList.innerText();
	expect(compactText).not.toContain("\t");
	expect(compactText).not.toMatch(/^\s*[ABCD]\s*$/m);

	// 7) Student /detail assertions.
	await page.getByRole("link", { name: "Xem chi tiết bài làm" }).click();
	await expect(page).toHaveURL(/\/detail/);
	await expect(page.getByTestId("navigator-progress")).toContainText(
		/Đúng\s*7\s*câu\s*·\s*Sai\s*2\s*·\s*Bỏ qua\s*1/,
	);
	await expect(
		page.locator('[data-testid^="classify-chip-remove-"]'),
	).toHaveCount(0);
	const reviewDraggables = await page
		.locator('[data-testid^="classify-word-chip-"][draggable="true"]')
		.count();
	expect(reviewDraggables).toBe(0);

	await expect(page.getByTestId("classify-review-skipped")).toContainText(
		"strange",
	);
	await expect(page.getByTestId("classify-word-chip-4")).toHaveAttribute(
		"data-verdict",
		"wrong",
	);
	await expect(page.getByTestId("classify-word-chip-4")).toContainText("→ /ʌ/");
	await expect(page.getByTestId("classify-word-chip-6")).toHaveAttribute(
		"data-verdict",
		"wrong",
	);
	await expect(page.getByTestId("classify-word-chip-6")).toContainText("→ /ɒ/");

	// Switch to Đáp án chuẩn tab -> all 10 words placed into standard columns.
	await page.getByRole("tab", { name: "Đáp án chuẩn" }).click();
	await expect(page.getByTestId("classify-col-A")).toContainText("say");
	await expect(page.getByTestId("classify-col-A")).toContainText("space");
	await expect(page.getByTestId("classify-col-A")).toContainText("strange");
	await expect(page.getByTestId("classify-col-B")).toContainText("long");
	await expect(page.getByTestId("classify-col-B")).toContainText("rock");
	await expect(page.getByTestId("classify-col-C")).toContainText("built");
	await expect(page.getByTestId("classify-col-C")).toContainText("bridge");
	await expect(page.getByTestId("classify-col-D")).toContainText("hundreds");
	await expect(page.getByTestId("classify-col-D")).toContainText("under");
	await expect(page.getByTestId("classify-col-D")).toContainText("lunch");

	// Expand explanation + check Transcript.
	const explanations = page.getByTestId("classify-review-explanations");
	await expect(explanations).toBeVisible();
	const underExp = explanations.locator('[data-question-explanation="4"]');
	const expToggle = underExp.getByRole("button", { name: /Giải thích/ });
	if (await expToggle.isVisible()) {
		await expToggle.click();
	}
	await expect(underExp).toContainText("nguyên âm ngắn /ʌ/");
	await expect(page.getByText("Transcript bài nghe")).toBeVisible();
	await expect(page.locator("body")).toContainText("Track 1.1: built");

	// Switch back to student tab and click Navigator question 5 (`under`, q=4).
	await page.getByRole("tab", { name: "Bài làm của bạn" }).click();
	await page.getByRole("button", { name: /^Câu 5\b/ }).click();
	await expect(page.getByTestId("classify-word-chip-4")).toBeVisible();

	// 8) Teacher auto-grading view (/teacher/grading/$attemptId).
	const teacherContext = await browser.newContext({
		storageState: teacherStorageState,
	});
	try {
		const teacherPage = await teacherContext.newPage();
		await teacherPage.setViewportSize({ width: 1440, height: 900 });
		await teacherPage.goto(
			`${TEACHER_BASE_URL}/grading/${attemptId}?from=class`,
		);
		const autoView = teacherPage.getByTestId("auto-submission-view");
		await expect(autoView).toBeVisible({ timeout: 30_000 });
		await expect(autoView).toContainText(/Điểm\s*7\s*trên tổng 10 câu/);
		await expect(autoView).toContainText("Chưa xếp");
		await expect(teacherPage.getByTestId("grade-form")).toHaveCount(0);
		await expect(teacherPage.getByTestId("auto-submission-band")).toHaveCount(
			0,
		);
		await expect(
			autoView.getByRole("tab", { name: "Bài làm của học viên" }),
		).toBeVisible();
		const teacherBodyText = await teacherPage.locator("body").innerText();
		expect(teacherBodyText).not.toContain("Bạn trả lời");
		expect(teacherBodyText).not.toContain("Bài làm của bạn");
		expect(teacherBodyText).not.toContain("\t");
	} finally {
		await teacherContext.close();
	}
});

test("3. Mobile viewport (375×812 & 390×844), 320px reflow, Light/Dark & Typography IPA", async ({
	page,
}) => {
	await signInStudent(page);
	await openClassifyPaper(page, TITLE_RESP);

	const viewports = [
		{ name: "1440", width: 1440, height: 900 },
		{ name: "768", width: 768, height: 1024 },
		{ name: "375", width: 375, height: 812 },
		{ name: "390", width: 390, height: 844 },
		{ name: "320", width: 320, height: 812 },
	] as const;

	let lightHeaderBg = "";
	let darkHeaderBg = "";

	for (const vp of viewports) {
		await page.setViewportSize({ width: vp.width, height: vp.height });
		for (const theme of ["light", "dark"] as const) {
			await setTheme(page, theme);
			await expectNoHorizontalOverflow(page, `take-${vp.name}-${theme}`);

			const headerStyles = await page
				.getByTestId("classify-col-header-A")
				.evaluate((el) => {
					const cs = window.getComputedStyle(el);
					return {
						textTransform: cs.textTransform,
						fontFamily: cs.fontFamily,
						bg: cs.backgroundColor,
					};
				});
			expect(headerStyles.textTransform).toBe("none");
			expect(headerStyles.fontFamily.toLowerCase()).not.toContain("mono");
			if (vp.name === "1440") {
				if (theme === "light") lightHeaderBg = headerStyles.bg;
				else darkHeaderBg = headerStyles.bg;
			}
			await maybeCapturePot(page, `classify-take-${vp.name}-${theme}.png`);
		}
	}
	expect(darkHeaderBg).not.toBe("");
	expect(darkHeaderBg).not.toBe(lightHeaderBg);

	// 375×812 mobile touch check: sticky Word Bank, tap-to-place, `×` >= 40px, and clean scroll.
	await setTheme(page, "light");
	await page.setViewportSize({ width: 375, height: 812 });
	const bankPosition = await page
		.getByTestId("classify-word-bank")
		.evaluate((el) => window.getComputedStyle(el).position);
	expect(bankPosition).toBe("sticky");

	await placeByClick(page, 0, "C");
	const removeBox = await page
		.getByTestId("classify-chip-remove-0")
		.boundingBox();
	expect(removeBox).not.toBeNull();
	expect(removeBox?.height ?? 0).toBeGreaterThanOrEqual(40);
	await page.getByTestId("classify-col-D").scrollIntoViewIfNeeded();
	await expectNoHorizontalOverflow(page, "take-375-scrolled");

	// 320×812 single-column reflow check.
	await page.setViewportSize({ width: 320, height: 812 });
	const colABox = await page.getByTestId("classify-col-A").boundingBox();
	const colBBox = await page.getByTestId("classify-col-B").boundingBox();
	expect(colABox).not.toBeNull();
	expect(colBBox).not.toBeNull();
	expect(Math.abs((colABox?.x ?? 0) - (colBBox?.x ?? 0))).toBeLessThan(2);
	expect(colBBox?.y ?? 0).toBeGreaterThan(colABox?.y ?? 0);

	// Submit and verify Review viewports + Dark mode + POT screenshots.
	await page.setViewportSize({ width: 375, height: 812 });
	await page.getByRole("button", { name: "Nộp bài" }).click();
	const guard = page.getByRole("alertdialog", {
		name: "Bạn còn câu hỏi chưa làm",
	});
	await expect(guard).toBeVisible();
	await guard.getByRole("button", { name: "Nộp bài" }).click();
	await expect(page).toHaveURL(/\/student\/learn\/quizzes\/attempt\/[^/]+$/, {
		timeout: 30_000,
	});
	await page.getByRole("link", { name: "Xem chi tiết bài làm" }).click();
	await expect(page).toHaveURL(/\/detail/);

	for (const vp of viewports) {
		await page.setViewportSize({ width: vp.width, height: vp.height });
		for (const theme of ["light", "dark"] as const) {
			await setTheme(page, theme);
			await expectNoHorizontalOverflow(page, `review-${vp.name}-${theme}`);
			await maybeCapturePot(page, `classify-review-${vp.name}-${theme}.png`);
		}
	}
});

test("4. Bất biến thứ tự trong cột (10/10) & từ có cột phụ alts (A / B)", async ({
	page,
}) => {
	await page.setViewportSize({ width: 1280, height: 900 });
	await signInStudent(page);

	// 4A. Reverse order inside each column on Prompt 4 -> 10/10!
	await openClassifyPaper(page, TITLE_REVERSE);
	const reversePlacements: ReadonlyArray<[number, string]> = [
		[9, "A"], // strange before space before say
		[5, "A"],
		[3, "A"],
		[6, "B"], // rock before long
		[2, "B"],
		[7, "C"], // bridge before built
		[0, "C"],
		[8, "D"], // lunch before under before hundreds
		[4, "D"],
		[1, "D"],
	];
	for (const [q, col] of reversePlacements) {
		await placeByClick(page, q, col);
	}
	await expect(page.getByTestId("navigator-progress")).toContainText(
		"Đã trả lời 10/10 câu",
	);
	await expect(page.getByTestId("save-state")).toHaveAttribute(
		"data-state",
		"saved",
	);
	await page.getByRole("button", { name: "Nộp bài" }).click();
	const confirmDialog = page.getByRole("alertdialog", {
		name: "Xác nhận nộp bài",
	});
	await expect(confirmDialog).toBeVisible();
	await confirmDialog.getByRole("button", { name: "Nộp bài" }).click();
	await expect(page).toHaveURL(/\/student\/learn\/quizzes\/attempt\/[^/]+$/, {
		timeout: 30_000,
	});
	await expect(page.getByTestId("attempt-correct")).toHaveText("10");
	await expect(page.getByTestId("attempt-wrong")).toHaveText("0");
	await expect(page.getByTestId("attempt-skipped")).toHaveText("0");

	// 4B. Alternative accepted column (alts = "B" on `either` where answer = "A").
	await page.goto(`${STUDENT_BASE_URL}/`);
	await openClassifyPaper(page, TITLE_ALTS);
	await placeByClick(page, 0, "B"); // either -> /aɪ/ (alt accepted)
	await placeByClick(page, 1, "A"); // meet -> /iː/
	await placeByClick(page, 2, "B"); // time -> /aɪ/
	await expect(page.getByTestId("navigator-progress")).toContainText(
		"Đã trả lời 3/3 câu",
	);
	await expect(page.getByTestId("save-state")).toHaveAttribute(
		"data-state",
		"saved",
	);
	await page.getByRole("button", { name: "Nộp bài" }).click();
	const confirmAlts = page.getByRole("alertdialog", {
		name: "Xác nhận nộp bài",
	});
	await expect(confirmAlts).toBeVisible();
	await confirmAlts.getByRole("button", { name: "Nộp bài" }).click();
	await expect(page).toHaveURL(/\/student\/learn\/quizzes\/attempt\/[^/]+$/, {
		timeout: 30_000,
	});

	await expect(page.getByTestId("attempt-correct")).toHaveText("3");
	await expect(page.getByTestId("attempt-wrong")).toHaveText("0");
	const compact = page.getByTestId("attempt-compact-list");
	await expect(compact.locator("li", { hasText: "either" })).toContainText(
		"/iː/ / /aɪ/",
	);

	await page.getByRole("link", { name: "Xem chi tiết bài làm" }).click();
	await expect(page).toHaveURL(/\/detail/);
	await expect(page.getByTestId("classify-word-chip-0")).toHaveAttribute(
		"data-verdict",
		"correct",
	);
	await expect(
		page
			.getByTestId("classify-review-explanations")
			.locator('[data-question-explanation="0"]'),
	).toContainText("/iː/ / /aɪ/");
});
