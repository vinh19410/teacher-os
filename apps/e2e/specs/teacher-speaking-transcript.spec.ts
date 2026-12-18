import { readFileSync } from "node:fs";
import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import {
	orgIdForTeacherEmail,
	signUpViaApi,
	verifyStudentEmailFromMailLog,
} from "./helpers";
import { seedQuizFixture } from "./helpers-quiz";
import {
	API_ORIGIN,
	LMS_ORIGIN,
	STUDENT_BASE_URL,
	TEACHER_BASE_URL,
} from "./origins";

/**
 * E2E Speaking Transcript, Highlight Lỗi Ngữ Pháp & Mở Rộng Ý (offline via fakeSpeakingAnalyzer & fakeCommentSuggester).
 */
const PASSWORD = "password-8chars";
const runToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const studentEmail = `speaking.transcript.${runToken}@test.local`;
const speakingTitle = `Speaking Transcript E2E ${runToken}`;
const speakingClientVideoTitle = `Speaking Client Video E2E ${runToken}`;
const speakingLegacyVideoTitle = `Speaking Legacy Video E2E ${runToken}`;
const EXPECTED_FAKE_TRANSCRIPT =
	"In my free time, I really enjoy go to the coffee shop with my friends. Yesterday we talk about our favorite travel plans and share many stories.";
const SPEAKING_SAMPLE = readFileSync(
	new URL("../fixtures/speaking-sample.mp3", import.meta.url),
);

test.describe.configure({ mode: "serial" });

let teacherContext: BrowserContext;
let teacherPage: Page;
let attemptId = "";
let seededOrgId = "";

const MP4_ENC = new TextEncoder();
const mp4U16 = (n: number) => new Uint8Array([(n >>> 8) & 0xff, n & 0xff]);
const mp4U32 = (n: number) =>
	new Uint8Array([
		(n >>> 24) & 0xff,
		(n >>> 16) & 0xff,
		(n >>> 8) & 0xff,
		n & 0xff,
	]);
function mp4Cat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
	const out = new Uint8Array(parts.reduce((acc, p) => acc + p.byteLength, 0));
	let off = 0;
	for (const p of parts) {
		out.set(p, off);
		off += p.byteLength;
	}
	return out;
}
function mp4Box(type: string, ...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
	const body = mp4Cat(...parts);
	return mp4Cat(mp4U32(8 + body.byteLength), MP4_ENC.encode(type), body);
}
function mp4FullBox(
	type: string,
	version: number,
	flags: number,
	...parts: Uint8Array[]
): Uint8Array<ArrayBuffer> {
	return mp4Box(
		type,
		new Uint8Array([
			version & 0xff,
			(flags >>> 16) & 0xff,
			(flags >>> 8) & 0xff,
			flags & 0xff,
		]),
		...parts,
	);
}
function buildMinimalVideoMp4WithAacBytes(): Uint8Array<ArrayBuffer> {
	const videoBytes = new Uint8Array(4096).fill(0x55);
	const audioBytes = new Uint8Array(128).fill(0x21);
	const ftypBox = mp4Box(
		"ftyp",
		MP4_ENC.encode("isom"),
		mp4U32(512),
		MP4_ENC.encode("isom"),
	);
	const mdatBox = mp4Box("mdat", videoBytes, audioBytes);

	const mvhdBody = new Uint8Array(96);
	mvhdBody.set(mp4U32(1000), 8);
	mvhdBody.set(mp4U32(2000), 12);
	mvhdBody.set(mp4U32(0x00010000), 16);
	mvhdBody.set(mp4U16(0x0100), 20);
	mvhdBody.set(mp4U32(0x00010000), 32);
	mvhdBody.set(mp4U32(0x00010000), 48);
	mvhdBody.set(mp4U32(0x40000000), 64);
	mvhdBody.set(mp4U32(3), 92);

	const makeTkhd = (trackId: number) => {
		const b = new Uint8Array(80);
		b.set(mp4U32(trackId), 8);
		b.set(mp4U32(2000), 16);
		b.set(mp4U16(0x0100), 32);
		b.set(mp4U32(0x00010000), 36);
		b.set(mp4U32(0x00010000), 52);
		b.set(mp4U32(0x40000000), 68);
		return mp4FullBox("tkhd", 0, 3, b);
	};
	const mdhdBody = new Uint8Array(20);
	mdhdBody.set(mp4U32(44100), 8);
	mdhdBody.set(mp4U32(88200), 12);
	mdhdBody.set(mp4U16(0x55c4), 16);

	const makeHdlr = (handler: "vide" | "soun") => {
		const b = new Uint8Array(24);
		b.set(MP4_ENC.encode(handler), 4);
		return mp4FullBox("hdlr", 0, 0, b);
	};
	const dcdBody = mp4Cat(
		new Uint8Array([0x40, 0x15, 0x00, 0x08, 0x00]),
		mp4U32(128000),
		mp4U32(64000),
		new Uint8Array([0x05, 0x02, 0x12, 0x10]),
	);
	const esBody = mp4Cat(
		new Uint8Array([0x00, 0x01, 0x00, 0x04, dcdBody.byteLength]),
		dcdBody,
		new Uint8Array([0x06, 0x01, 0x02]),
	);
	const mp4aBase = new Uint8Array(28);
	mp4aBase.set(mp4U16(1), 6);
	mp4aBase.set(mp4U16(2), 16);
	mp4aBase.set(mp4U16(16), 18);
	mp4aBase.set(mp4U32(44100 << 16), 24);
	const mp4aBox = mp4Box(
		"mp4a",
		mp4aBase,
		mp4FullBox("esds", 0, 0, new Uint8Array([0x03, esBody.byteLength]), esBody),
	);

	const makeMoov = (mdatOffset: number) =>
		mp4Box(
			"moov",
			mp4FullBox("mvhd", 0, 0, mvhdBody),
			mp4Box(
				"trak",
				makeTkhd(1),
				mp4Box(
					"mdia",
					mp4FullBox("mdhd", 0, 0, mdhdBody),
					makeHdlr("vide"),
					mp4Box(
						"minf",
						mp4FullBox("vmhd", 0, 1, new Uint8Array(8)),
						mp4Box(
							"dinf",
							mp4FullBox("dref", 0, 0, mp4U32(1), mp4FullBox("url ", 0, 1)),
						),
						mp4Box(
							"stbl",
							mp4FullBox(
								"stsd",
								0,
								0,
								mp4U32(1),
								mp4Box("avc1", new Uint8Array(78)),
							),
							mp4FullBox("stts", 0, 0, mp4U32(1), mp4U32(1), mp4U32(1000)),
							mp4FullBox(
								"stsc",
								0,
								0,
								mp4U32(1),
								mp4U32(1),
								mp4U32(1),
								mp4U32(1),
							),
							mp4FullBox(
								"stsz",
								0,
								0,
								mp4U32(videoBytes.byteLength),
								mp4U32(1),
							),
							mp4FullBox("stco", 0, 0, mp4U32(1), mp4U32(mdatOffset + 8)),
						),
					),
				),
			),
			mp4Box(
				"trak",
				makeTkhd(2),
				mp4Box(
					"mdia",
					mp4FullBox("mdhd", 0, 0, mdhdBody),
					makeHdlr("soun"),
					mp4Box(
						"minf",
						mp4FullBox("smhd", 0, 0, new Uint8Array(4)),
						mp4Box(
							"dinf",
							mp4FullBox("dref", 0, 0, mp4U32(1), mp4FullBox("url ", 0, 1)),
						),
						mp4Box(
							"stbl",
							mp4FullBox("stsd", 0, 0, mp4U32(1), mp4aBox),
							mp4FullBox("stts", 0, 0, mp4U32(1), mp4U32(1), mp4U32(1024)),
							mp4FullBox(
								"stsc",
								0,
								0,
								mp4U32(1),
								mp4U32(1),
								mp4U32(1),
								mp4U32(1),
							),
							mp4FullBox(
								"stsz",
								0,
								0,
								mp4U32(audioBytes.byteLength),
								mp4U32(1),
							),
							mp4FullBox(
								"stco",
								0,
								0,
								mp4U32(1),
								mp4U32(mdatOffset + 8 + videoBytes.byteLength),
							),
						),
					),
				),
			),
		);

	const probe = makeMoov(0);
	const mdatOff = ftypBox.byteLength + probe.byteLength;
	return mp4Cat(ftypBox, makeMoov(mdatOff), mdatBox);
}

async function expectTranscriptBodyText(
	panel: ReturnType<Page["getByTestId"]>,
	expected: string,
): Promise<void> {
	const body = panel.getByTestId("speaking-transcript-body");
	await expect
		.poll(() =>
			body.evaluate((el) =>
				Array.from(el.querySelectorAll("[data-start]"))
					.map((s) => s.textContent ?? "")
					.join(""),
			),
		)
		.toBe(expected);
}

async function resetSpeakingAnalyzerMock(page: Page): Promise<void> {
	const res = await page.request.post(`${API_ORIGIN}/__e2e/speaking-analysis`, {
		data: { reset: true },
		headers: { Origin: LMS_ORIGIN, "Content-Type": "application/json" },
	});
	expect(res.ok()).toBe(true);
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

test.beforeAll(async ({ browser }) => {
	test.setTimeout(120_000);
	teacherContext = await browser.newContext({ baseURL: LMS_ORIGIN });
	teacherPage = await teacherContext.newPage();
	const teacherEmail = await signUpViaApi(teacherPage, {
		name: "Cô Speaking E2E",
	});
	const orgId = await orgIdForTeacherEmail(teacherEmail);
	seededOrgId = orgId;

	await seedQuizFixture({
		orgId,
		orgName: "unused",
		className: `Lớp Speaking ${runToken}`,
		studentName: "Học Viên Speaking",
		studentEmail,
		prompts: [
			{
				title: speakingTitle,
				skill: "speaking",
				part: "part2",
				type: "speaking",
				cueTopic: "what you like doing in your free time",
				cuePoints: "where you go\nwho you are with\nwhy you enjoy it",
				note: "",
				passage: "",
				questions: [],
			},
			{
				title: speakingClientVideoTitle,
				skill: "speaking",
				part: "part2",
				type: "speaking",
				cueTopic: "a memorable trip",
				cuePoints: "where it was\nwho joined",
				note: "",
				passage: "",
				questions: [],
			},
			{
				title: speakingLegacyVideoTitle,
				skill: "speaking",
				part: "part2",
				type: "speaking",
				cueTopic: "your favorite book",
				cuePoints: "what it is about\nwhy you like it",
				note: "",
				passage: "",
				questions: [],
			},
		],
	});

	const signupContext = await browser.newContext();
	const page = await signupContext.newPage();
	await page.goto(`${LMS_ORIGIN}/login`);
	await page.locator("#tab-signup").click();
	await page.locator("#signup-name").fill("Học Viên Speaking");
	await page.locator("#signup-email").fill(studentEmail);
	await page.locator("#signup-password").fill(PASSWORD);
	await page.locator("#signup-confirm-password").fill(PASSWORD);
	await page.locator("#signup-accept-terms").check();
	await page.locator("#panel-signup button[type='submit']").click();
	await expect(page.getByText("Email chưa được xác thực")).toBeVisible({
		timeout: 15_000,
	});
	await verifyStudentEmailFromMailLog(page, studentEmail);
	await expect(page).toHaveURL(new RegExp(`^${STUDENT_BASE_URL}/?$`), {
		timeout: 30_000,
	});
	await signupContext.close();
});

test.afterAll(async () => {
	if (teacherPage) {
		await resetSpeakingAnalyzerMock(teacherPage).catch(() => {});
	}
	await teacherContext?.close();
});

test("1. Học viên nộp Speaking → BR-001 không lộ transcript hay gợi ý cho học viên", async ({
	browser,
}) => {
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
	await expect(
		sp.getByRole("heading", { name: "Bài nói của bạn" }),
	).toBeVisible();
	await expect(sp).toHaveURL(/\/learn\/quizzes\/attempt\//, {
		timeout: 30_000,
	});
	attemptId = new URL(sp.url()).pathname.split("/").pop() ?? "";
	expect(attemptId).not.toBe("");

	const bodyText = (await sp.locator("body").textContent()) ?? "";
	expect(bodyText).not.toContain(EXPECTED_FAKE_TRANSCRIPT);
	expect(bodyText).not.toContain("Transcript bài nói");

	const detailRes = await sp.request.get(
		`${API_ORIGIN}/api/student/attempts/${attemptId}/detail`,
	);
	expect(detailRes.status()).toBe(200);
	const detailRaw = await detailRes.text();
	for (const forbidden of [
		"speakingAnalysis",
		"grammarIssues",
		"ideaSuggestions",
		EXPECTED_FAKE_TRANSCRIPT,
	]) {
		expect(detailRaw).not.toContain(forbidden);
	}
	await sc.close();
});

test("2. Giáo viên mở trang chấm → thấy transcript, 27 từ, 2 lỗi ngữ pháp, 2 mở rộng ý và bấm 2 chiều", async () => {
	test.setTimeout(60_000);
	await teacherPage.goto(`${TEACHER_BASE_URL}/grading/${attemptId}`);

	const panel = teacherPage.getByTestId("speaking-transcript-panel");
	await expect(panel).toBeVisible();
	await expect(panel).toHaveAttribute("data-status", "ready", {
		timeout: 30_000,
	});
	await expectTranscriptBodyText(panel, EXPECTED_FAKE_TRANSCRIPT);
	await expect(panel.getByTestId("speaking-transcript-word-count")).toHaveText(
		"27 từ",
	);

	await expect(panel.getByTestId("speaking-grammar-card")).toHaveCount(2);
	await expect(panel.getByTestId("speaking-grammar-mark")).toHaveCount(2);

	// Bấm mark đầu tiên -> card đầu active
	await panel.getByTestId("speaking-grammar-mark").first().click();
	await expect(
		panel.getByTestId("speaking-grammar-card").first(),
	).toHaveAttribute("data-active", "true");

	// Chuyển tab Mở rộng ý -> 2 thẻ idea & bấm nhảy về mark
	await panel.getByTestId("speaking-suggestions-tab-idea").click();
	await expect(panel.getByTestId("speaking-idea-card")).toHaveCount(2);
	await panel.getByTestId("speaking-idea-jump-btn").first().click();
	await expect(panel.getByTestId("speaking-idea-mark").first()).toHaveAttribute(
		"data-active",
		"true",
	);
});

test("3. Giáo viên chấm điểm, bôi đen thêm lỗi GV, thêm ý toàn bài, Chèn vào nhận xét & reload giữ nguyên không 409", async () => {
	test.setTimeout(60_000);
	await setBand(teacherPage, "Fluency & Coherence", "7");
	await setBand(teacherPage, "Lexical Resource", "6.5");
	await setBand(teacherPage, "Grammatical Range & Accuracy", "6");
	await setBand(teacherPage, "Pronunciation", "7");

	const feedbackBox = teacherPage.locator("#grade-feedback");
	await feedbackBox.fill("Bài nói có bố cục rõ.");

	const panel = teacherPage.getByTestId("speaking-transcript-panel");
	const body = panel.getByTestId("speaking-transcript-body");

	// Bôi đen cụm "my friends" trên transcript và trigger mouseup
	await body.evaluate((container) => {
		const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
		let node: Node | null = walker.nextNode();
		while (node) {
			const txt = node.textContent ?? "";
			const idx = txt.indexOf("my friends");
			if (idx >= 0) {
				const range = document.createRange();
				range.setStart(node, idx);
				range.setEnd(node, idx + "my friends".length);
				const sel = window.getSelection();
				sel?.removeAllRanges();
				sel?.addRange(range);
				container.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
				return;
			}
			node = walker.nextNode();
		}
		throw new Error("phrase 'my friends' not found in transcript body");
	});

	const addHighlightBtn = panel.getByTestId(
		"speaking-transcript-add-highlight-btn",
	);
	await expect(addHighlightBtn).toBeEnabled();
	await addHighlightBtn.click();

	const highlightForm = panel.getByTestId("speaking-transcript-highlight-form");
	await highlightForm.getByLabel(/Cách sửa/).fill("my closest friends");
	await highlightForm
		.getByLabel(/Giải thích/)
		.fill("Dùng collocation tự nhiên hơn.");
	await panel.getByTestId("speaking-transcript-form-save-btn").click();

	await expect(panel.getByTestId("speaking-grammar-card")).toHaveCount(3);
	const teacherGrammarCard = panel
		.getByTestId("speaking-grammar-card")
		.filter({ hasText: "my closest friends" });
	await expect(teacherGrammarCard).toHaveAttribute("data-source", "teacher");
	await expect(
		teacherGrammarCard.getByTestId("speaking-grammar-source-badge"),
	).toHaveText("GV");

	// Thêm ý tưởng toàn bài ở tab Mở rộng ý + Chèn vào nhận xét
	await panel.getByTestId("speaking-suggestions-tab-idea").click();
	await panel.getByTestId("speaking-idea-add-btn").click();
	const wholeForm = panel.getByTestId("speaking-idea-whole-form");
	await wholeForm.getByLabel(/Tiêu đề \/ Điểm ý/).fill("Thêm kỷ niệm cụ thể");
	await wholeForm
		.getByLabel(/Gợi ý mở rộng/)
		.fill("Kể 1 lần đi cà phê ấn tượng cùng bạn.");
	await wholeForm
		.getByLabel(/Mẫu câu tiếng Anh gợi ý/)
		.fill("One memorable visit was last Sunday.");
	await panel.getByTestId("speaking-idea-whole-save-btn").click();

	await expect(panel.getByTestId("speaking-idea-card")).toHaveCount(3);
	const teacherIdeaCard = panel
		.getByTestId("speaking-idea-card")
		.filter({ hasText: "Thêm kỷ niệm cụ thể" });
	await teacherIdeaCard.getByTestId("speaking-idea-insert-btn").click();

	await expect(feedbackBox).toHaveValue(
		/Bài nói có bố cục rõ\.\n\n- Mở rộng ý \(Thêm kỷ niệm cụ thể\):/,
	);

	// Lưu nháp tường minh & reload kiểm tra persist không 409 E-011
	const saveDraftBtn = teacherPage.getByTestId("save-draft");
	await expect(saveDraftBtn).toBeEnabled();
	await saveDraftBtn.click();
	await expect(teacherPage.getByTestId("grade-saved")).toContainText(
		"Đã lưu nháp",
	);
	await expect(teacherPage.getByTestId("conflict-dialog-message")).toHaveCount(
		0,
	);

	await teacherPage.reload();
	await expect(panel).toHaveAttribute("data-status", "ready");
	await expect(panel.getByTestId("speaking-grammar-card")).toHaveCount(3);
	await expect(feedbackBox).toHaveValue(/Thêm kỷ niệm cụ thể/);
});

test("4. ✨ Gợi ý nhận xét AI phản ánh đúng ngữ cảnh transcript Speaking", async () => {
	test.setTimeout(60_000);
	await teacherPage.getByTestId("ai-comment-suggest-btn").click();
	const preview = teacherPage.getByTestId("ai-comment-preview-text");
	await expect(preview).toBeVisible();
	await expect(preview).toContainText("Dựa trên transcript bài nói");
	await expect(preview).not.toContainText("không nghe audio trực tiếp");
	await teacherPage.getByTestId("ai-comment-dismiss-btn").click();
});

test("5. Partial failure (failPoll=true) vẫn giữ nguyên transcript & ghi chú GV, Thử phân tích lại khôi phục bình thường", async () => {
	test.setTimeout(60_000);
	try {
		const cfgRes = await teacherPage.request.post(
			`${API_ORIGIN}/__e2e/speaking-analysis`,
			{
				data: { failPoll: true },
				headers: { Origin: LMS_ORIGIN, "Content-Type": "application/json" },
			},
		);
		expect(cfgRes.ok()).toBe(true);

		const panel = teacherPage.getByTestId("speaking-transcript-panel");
		await panel.getByTestId("speaking-transcript-reanalyze-btn").click();
		// Do có ghi chú GV -> hiện hộp xác nhận
		await expect(
			panel.getByTestId("speaking-transcript-reanalyze-confirm"),
		).toBeVisible();
		await panel
			.getByTestId("speaking-transcript-reanalyze-confirm-btn")
			.click();

		await expect(panel).toHaveAttribute("data-status", "failed", {
			timeout: 30_000,
		});
		// Partial failure: vẫn hiện đầy đủ transcript & giữ nguyên ghi chú GV
		await expectTranscriptBodyText(panel, EXPECTED_FAKE_TRANSCRIPT);
		await expect(panel.getByTestId("speaking-grammar-card")).toHaveCount(3);
		await expect(
			panel
				.getByTestId("speaking-grammar-card")
				.filter({ hasText: "my closest friends" }),
		).toBeVisible();

		await resetSpeakingAnalyzerMock(teacherPage);
		await panel.getByTestId("speaking-transcript-retry-btn").click();
		await expect(panel).toHaveAttribute("data-status", "ready", {
			timeout: 30_000,
		});
		await expect(panel.getByTestId("speaking-grammar-card")).toHaveCount(3);
	} finally {
		await resetSpeakingAnalyzerMock(teacherPage).catch(() => {});
	}
});

test("6. Chốt trả bài → học viên chỉ thấy nhận xét chính thức, giáo viên sang read-only, responsive 3 viewport & keyboard tabs", async ({
	browser,
}) => {
	test.setTimeout(60_000);
	await teacherPage.getByTestId("publish-grade").click();
	await teacherPage.getByTestId("confirm-publish-grade").click();
	await expect(teacherPage.getByTestId("grade-saved")).toContainText(
		"Đã gửi điểm",
	);

	// Học viên reload: thấy nhận xét chính thức, tuyệt đối không có transcript/highlight
	const sc = await browser.newContext();
	const sp = await sc.newPage();
	await signInStudent(sp);
	await sp.goto(`${STUDENT_BASE_URL}/learn/quizzes/attempt/${attemptId}`);
	await expect(sp.getByTestId("grade-feedback")).toContainText(
		"Bài nói có bố cục rõ.",
	);
	const studentBody = (await sp.locator("body").textContent()) ?? "";
	expect(studentBody).not.toContain(EXPECTED_FAKE_TRANSCRIPT);
	expect(studentBody).not.toContain("my closest friends");
	const detailRes = await sp.request.get(
		`${API_ORIGIN}/api/student/attempts/${attemptId}/detail`,
	);
	const detailRaw = await detailRes.text();
	expect(detailRaw).not.toContain("speakingAnalysis");
	expect(detailRaw).not.toContain("my closest friends");
	await sc.close();

	// Giáo viên reload: read-only mode
	await teacherPage.reload();
	const panel = teacherPage.getByTestId("speaking-transcript-panel");
	await expect(panel).toHaveAttribute("data-readonly", "true");
	await expect(
		panel.getByTestId("speaking-transcript-readonly-notice"),
	).toBeVisible();
	await expect(
		panel.getByTestId("speaking-transcript-selection-bar"),
	).toHaveCount(0);
	await expect(
		panel.getByTestId("speaking-transcript-reanalyze-btn"),
	).toHaveCount(0);
	await expect(panel.getByTestId("speaking-grammar-edit-btn")).toHaveCount(0);
	await expect(
		panel.getByTestId("speaking-grammar-insert-btn").first(),
	).toBeDisabled();

	// Keyboard ArrowRight giữa 2 tab
	const grammarTab = panel.getByTestId("speaking-suggestions-tab-grammar");
	const ideaTab = panel.getByTestId("speaking-suggestions-tab-idea");
	await grammarTab.focus();
	await teacherPage.keyboard.press("ArrowRight");
	await expect(ideaTab).toHaveAttribute("aria-selected", "true");

	// Responsive 3 viewport không tràn ngang
	try {
		for (const [label, width, height] of [
			["desktop", 1440, 900],
			["tablet", 768, 1024],
			["phone", 375, 812],
		] as const) {
			await teacherPage.setViewportSize({ width, height });
			const overflow = await teacherPage.evaluate(
				() =>
					document.documentElement.scrollWidth >
					document.documentElement.clientWidth,
			);
			expect(
				overflow,
				`horizontal overflow at ${label} (${width}x${height})`,
			).toBe(false);
		}
	} finally {
		await teacherPage.setViewportSize({ width: 1280, height: 720 });
	}
});

test("7. Học viên chọn video .mp4 → client tách audio trước PUT /media (audio/mp4, .m4a) → giáo viên thấy sticky <audio> & transcript ready", async ({
	browser,
}) => {
	test.setTimeout(60_000);
	const sc = await browser.newContext();
	const sp = await sc.newPage();
	sp.on("dialog", (dialog) => void dialog.accept());

	const putRequests: Array<{ contentType: string; fileName: string }> = [];
	await sp.route("**/api/student/attempts/*/media", async (route) => {
		const req = route.request();
		if (req.method() === "POST" || req.method() === "PUT") {
			const headers = req.headers();
			putRequests.push({
				contentType: headers["content-type"] ?? "",
				fileName: decodeURIComponent(headers["x-file-name"] ?? ""),
			});
		}
		await route.continue();
	});

	await signInStudent(sp);
	await openPaper(sp, speakingClientVideoTitle);

	await sp.getByTestId("media-dropzone-input").setInputFiles({
		name: "client-video.mp4",
		mimeType: "video/mp4",
		buffer: Buffer.from(buildMinimalVideoMp4WithAacBytes()),
	});

	await expect(sp.getByTestId("speaking-media-name")).toHaveText(
		"client-video.m4a",
		{ timeout: 20_000 },
	);
	await expect(sp.getByTestId("speaking-extracted-hint")).toBeVisible();
	expect(putRequests).toEqual([
		{ contentType: "audio/mp4", fileName: "client-video.m4a" },
	]);

	await sp.getByRole("button", { name: "Nộp bài" }).click();
	const confirmDialog = sp.getByRole("alertdialog", {
		name: "Xác nhận nộp bài",
	});
	await expect(confirmDialog).toBeVisible();
	await confirmDialog.getByRole("button", { name: "Nộp bài" }).click();
	await expect(sp).toHaveURL(/\/learn\/quizzes\/attempt\//, {
		timeout: 30_000,
	});
	const clientAttemptId = new URL(sp.url()).pathname.split("/").pop() ?? "";
	expect(clientAttemptId).not.toBe("");
	await sc.close();

	await teacherPage.goto(`${TEACHER_BASE_URL}/grading/${clientAttemptId}`);
	const container = teacherPage.getByTestId("submission-media-container");
	await expect(container).toHaveAttribute("data-media-kind", "audio", {
		timeout: 20_000,
	});
	await expect(teacherPage.getByTestId("submission-media-meta")).toContainText(
		"client-video.m4a",
	);
	await teacherPage.getByRole("button", { name: "Nghe bài nói" }).click();
	await expect(teacherPage.locator('audio[src^="blob:"]')).toBeAttached();
	await expect(teacherPage.locator("video")).toHaveCount(0);

	const panel = teacherPage.getByTestId("speaking-transcript-panel");
	await expect(panel).toHaveAttribute("data-status", "ready", {
		timeout: 30_000,
	});
});

test("8. Giáo viên mở bài video cũ lỗi MEDIA_TOO_LARGE chưa chốt điểm → server tự tách audio, cập nhật sticky <audio>, xoá video cũ & transcript ready", async () => {
	test.setTimeout(60_000);
	const seedRes = await teacherPage.request.post(
		`${API_ORIGIN}/__e2e/speaking-legacy-video`,
		{
			data: {
				orgId: seededOrgId,
				title: speakingLegacyVideoTitle,
				studentEmail,
				mediaName: "legacy-speaking.mp4",
				base64Bytes: Buffer.from(buildMinimalVideoMp4WithAacBytes()).toString(
					"base64",
				),
			},
			headers: { Origin: LMS_ORIGIN, "Content-Type": "application/json" },
		},
	);
	expect(seedRes.ok()).toBe(true);
	const { attemptId: legacyAttemptId, oldKey } = (await seedRes.json()) as {
		attemptId: string;
		oldKey: string;
	};

	await teacherPage.goto(`${TEACHER_BASE_URL}/grading/${legacyAttemptId}`);

	const container = teacherPage.getByTestId("submission-media-container");
	await expect(container).toHaveAttribute("data-media-kind", "audio", {
		timeout: 30_000,
	});
	await expect(teacherPage.getByTestId("submission-media-meta")).toContainText(
		"legacy-speaking.m4a",
	);

	const panel = teacherPage.getByTestId("speaking-transcript-panel");
	await expect(panel).toHaveAttribute("data-status", "ready", {
		timeout: 30_000,
	});

	await teacherPage.getByRole("button", { name: "Nghe bài nói" }).click();
	await expect(teacherPage.locator('audio[src^="blob:"]')).toBeAttached();
	await expect(teacherPage.locator("video")).toHaveCount(0);

	const existsRes = await teacherPage.request.get(
		`${API_ORIGIN}/__e2e/speaking-media-exists?key=${encodeURIComponent(oldKey)}`,
	);
	expect(existsRes.ok()).toBe(true);
	expect((await existsRes.json()) as { exists: boolean }).toEqual({
		exists: false,
	});
});
