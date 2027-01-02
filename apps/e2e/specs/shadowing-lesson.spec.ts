import { mkdirSync, readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import {
	orgIdForTeacherEmail,
	signUpViaApi,
	verifyStudentEmailFromMailLog,
} from "./helpers";
import { type QuizFixture, seedQuizFixture } from "./helpers-quiz";
import {
	LMS_ORIGIN,
	STUDENT_BASE_URL,
	TEACHER_BASE_URL,
	WEB_ORIGIN,
} from "./origins";

const PASSWORD = "password-8chars";
const runToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const CAPTURE_POT_DIR = process.env.CAPTURE_POT_DIR ?? "";

const SHADOWING_TITLE = `E2E Shadowing ${runToken} — Do You Speak English?`;

const SHADOWING_QUESTIONS = [
	{
		stem: "Excuse me. Sorry. Do you speak English?",
		opts: null,
		answer: "PASS",
		alts: "",
		type: "shadowing",
		translation: "Xin lỗi, làm phiền chút. Bạn có nói tiếng Anh không?",
	},
	{
		stem: "No, I don't. Sorry.",
		opts: null,
		answer: "PASS",
		alts: "",
		type: "shadowing",
		translation: "Không, tôi không nói. Xin lỗi nhé.",
	},
	{
		stem: "If you go down that way — there's a village!",
		opts: null,
		answer: "PASS",
		alts: "",
		type: "shadowing",
		translation: "Nếu bạn đi xuống lối kia — có một ngôi làng đó!",
	},
];

/** Bài dài nhất đang dùng thật (hiện là 40 câu, câu dài tới 111 ký tự). */
const LONG_LESSON = (() => {
	let longest: Record<string, unknown>[] = [];
	const visit = (node: unknown): void => {
		if (typeof node !== "object" || node === null) return;
		const { questions } = node as Record<string, unknown>;
		if (
			Array.isArray(questions) &&
			questions[0]?.type === "shadowing" &&
			questions.length > longest.length
		) {
			longest = questions;
		}
		for (const child of Object.values(node)) visit(child);
	};
	visit(
		JSON.parse(
			readFileSync(
				new URL(
					"../../../packages/db/seed-data/study-packs/first-step-gt2.json",
					import.meta.url,
				),
				"utf8",
			),
		),
	);
	return longest;
})();

const KIKI_LESSON: {
	stem: string;
	translation: string;
	startMs: number;
	endMs: number;
}[] = JSON.parse(
	readFileSync(
		new URL(
			"../../../packages/db/seed-data/study-packs/shadowing-samples.json",
			import.meta.url,
		),
		"utf8",
	),
).exercises[0].questions;

/** Đăng ký và xác minh học viên qua luồng thật, rồi đứng ở trang chủ học viên. */
async function openStudentPortal(
	page: Page,
	studentEmail: string,
): Promise<void> {
	await page.goto(`${LMS_ORIGIN}/login?tab=signup`);
	await page.locator("#signup-name").fill("Học Viên Shadowing");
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

	const dismissPlacement = page.getByRole("button", { name: "Để sau" });
	if (await dismissPlacement.isVisible({ timeout: 2_000 }).catch(() => false)) {
		await dismissPlacement.click();
	}
}

const VIDEO_ID = "t6-fT0hjTvc";
const REMOVED_VIDEO_ID = "AAAAAAAAAAA";

/**
 * Trang nhúng giả nói đúng giao thức `postMessage` của YouTube, để spec không
 * phụ thuộc mạng. Nó ghi lại đoạn đã phát vào `data-played` trên `<body>`.
 */
const FAKE_EMBED_HTML = `<!doctype html><body style="margin:0;background:#111;color:#fff;font:16px sans-serif">
<p style="padding:16px">Video giả</p><script>
const removed = location.pathname.endsWith("${REMOVED_VIDEO_ID}");
let time = 0, state = -1, rate = 1, startedAt = 0, from = 0, greeted = false;
const now = () => state === 1 ? time + (Date.now() - startedAt) / 1000 * rate : time;
const send = (event, info) => parent.postMessage(JSON.stringify({ event, info, id: 1, channel: "widget" }), "*");
const set = (next) => { time = now(); startedAt = Date.now(); state = next; send("onStateChange", next); };
addEventListener("message", ({ data }) => {
  const message = JSON.parse(data);
  if (message.event === "listening" && !greeted) {
    greeted = true;
    if (removed) { send("onError", 100); return; }
    send("onReady"); send("initialDelivery", { currentTime: 0, playerState: -1, playbackRate: 1 });
  }
  if (message.event !== "command") return;
  if (message.func === "seekTo") { time = message.args[0]; startedAt = Date.now(); }
  if (message.func === "setPlaybackRate") { time = now(); startedAt = Date.now(); rate = message.args[0]; }
  if (message.func === "playVideo" && state !== 1) { from = time; set(1); }
  if (message.func === "pauseVideo" && state === 1) {
    set(2);
    document.body.dataset.played = (document.body.dataset.played || "") + from.toFixed(2) + "-" + time.toFixed(2) + ";";
  }
});
setInterval(() => { if (state === 1) send("infoDelivery", { currentTime: now(), playerState: state, playbackRate: rate }); }, 100);
</script></body>`;

async function fakeYoutube(page: Page): Promise<void> {
	await page.route("https://www.youtube-nocookie.com/**", (route) =>
		route.fulfill({
			contentType: "text/html; charset=utf-8",
			body: FAKE_EMBED_HTML,
		}),
	);
}

/** Các đoạn video giả đã phát, tính bằng giây. */
async function playedSegments(page: Page): Promise<[number, number][]> {
	const raw = await page
		.frameLocator('iframe[src*="youtube-nocookie.com"]')
		.locator("body")
		.getAttribute("data-played");
	return (raw ?? "")
		.split(";")
		.filter(Boolean)
		.map((part) => part.split("-").map(Number) as [number, number]);
}

async function assertNoOverflow(
	page: Page,
	width: number,
	height: number,
): Promise<void> {
	await page.setViewportSize({ width, height });
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth > window.innerWidth + 1,
	);
	expect(overflow, `horizontal overflow at ${width}x${height}`).toBe(false);
}

/** Vị trí câu đang luyện, danh sách và thẻ luyện trên màn hình. */
async function listGeometry(page: Page) {
	return page.evaluate(() => {
		const list = document.querySelector(
			"aside[aria-label='Danh sách câu shadowing'] ol",
		) as HTMLElement;
		const row = list.querySelector("[aria-current='step']") as HTMLElement;
		const panel = document.querySelector(
			"#shadowing-panel-practice",
		) as HTMLElement;
		const box = list.getBoundingClientRect();
		const current = row.getBoundingClientRect();
		return {
			panelTop: panel.getBoundingClientRect().top,
			panelHeight: panel.getBoundingClientRect().height,
			listTop: box.top,
			listScroll: list.scrollTop,
			inList: current.top >= box.top - 1 && current.bottom <= box.bottom + 1,
			onScreen: current.top >= -1 && current.bottom <= window.innerHeight + 1,
			uncovered: row.contains(
				document.elementFromPoint(
					current.left + current.width / 2,
					current.top + 4,
				),
			),
			startsAtListTop: Math.abs(current.top - box.top) <= 1,
		};
	});
}

/** Chờ trang và danh sách đứng yên, để đo chỗ dừng chứ không đo giữa chừng. */
async function settled(page: Page): Promise<void> {
	await page.evaluate(
		() =>
			new Promise<void>((done) => {
				const list = document.querySelector(
					"aside[aria-label='Danh sách câu shadowing'] ol",
				) as HTMLElement;
				let last = "";
				let still = 0;
				const tick = () => {
					const now = `${window.scrollY} ${list.scrollTop} ${list.getBoundingClientRect().top}`;
					still = now === last ? still + 1 : 0;
					last = now;
					if (still >= 12) done();
					else requestAnimationFrame(tick);
				};
				tick();
			}),
	);
}

/** Khoảng trắng giữa câu cuối và mép dưới danh sách, khi đã cuộn tới câu cuối. */
async function blankUnderLastSentence(page: Page): Promise<number> {
	return page.evaluate(() => {
		const list = document.querySelector(
			"aside[aria-label='Danh sách câu shadowing'] ol",
		) as HTMLElement;
		const last = list.lastElementChild as HTMLElement;
		return (
			list.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom
		);
	});
}

const translationToggle = (page: Page) =>
	page.getByRole("button", { name: "Bản dịch", exact: true });
const sentenceList = (page: Page) =>
	page.getByRole("complementary", { name: "Danh sách câu shadowing" });

async function capturePot(page: Page, filename: string): Promise<void> {
	if (!CAPTURE_POT_DIR) return;
	mkdirSync(CAPTURE_POT_DIR, { recursive: true });
	await page.screenshot({
		path: `${CAPTURE_POT_DIR}/${filename}`,
		animations: "disabled",
	});
}

test.describe("Shadowing practice UI (#1091)", () => {
	test("teacher preview in study pack + student take, reload resume, responsive reflow, summary & detail review", async ({
		browser,
	}) => {
		test.setTimeout(120_000);

		const teacherContext = await browser.newContext({ baseURL: WEB_ORIGIN });
		const teacherPage = await teacherContext.newPage();
		await fakeYoutube(teacherPage);
		const studentEmail = `shadow.student.${runToken}@test.local`;
		let fixture: QuizFixture;

		try {
			const teacherEmail = await signUpViaApi(teacherPage, {
				name: "Cô Shadowing",
			});
			const orgId = await orgIdForTeacherEmail(teacherEmail);

			fixture = await seedQuizFixture({
				orgId,
				orgName: "unused",
				className: `Lớp Shadowing ${runToken}`,
				studentName: "Học Viên Shadowing",
				studentEmail,
				prompts: [
					{
						title: SHADOWING_TITLE,
						skill: "listening",
						part: "s1",
						type: "shadowing",
						note: "",
						passage: "",
						intro: "Nghe mẫu từng câu và nói đuổi theo nhịp.",
						questions: SHADOWING_QUESTIONS,
					},
				],
			});

			// 1. Teacher opens seeded First Step/GT2 study pack and previews Day 2 (shadowing)
			await teacherPage.goto(
				"/teacher/assignments/packs/syspack-first-step-gt2",
			);
			await teacherPage
				.getByRole("navigation", { name: "Danh sách buổi học" })
				.getByRole("button", { name: /Buổi 2 — Do You Speak English\?/i })
				.click();

			await expect(
				teacherPage.getByText(/Danh sách câu shadowing/i),
			).toBeVisible();
			await expect(
				teacherPage.getByText(
					"Xin lỗi, làm phiền chút. Bạn có nói tiếng Anh không?",
				),
			).toBeVisible();

			await teacherPage.getByRole("tab", { name: "Làm thử" }).click();
			await expect(
				teacherPage.getByTestId("shadowing-sentence-pos"),
			).toContainText("Câu 01/");
			await expect(
				sentenceList(teacherPage).getByText(
					"Xin lỗi, làm phiền chút. Bạn có nói tiếng Anh không?",
				),
			).toBeVisible();
			await expect(translationToggle(teacherPage)).toHaveAttribute(
				"aria-pressed",
				"true",
			);
			await teacherPage.setViewportSize({ width: 1440, height: 900 });
			await capturePot(teacherPage, "1436-teacher-preview-1440.png");
			await teacherPage
				.getByRole("button", { name: "Excuse", exact: true })
				.click();
			const previewLookup = teacherPage.getByLabel("Từ điển nhanh: excuse");
			await expect(previewLookup).toContainText("/ɪkˈskjuːz/");
			await expect(previewLookup).toContainText("Bản xem trước không tra từ.");
			await expect(
				previewLookup.getByRole("button", { name: "Thử lại" }),
			).toHaveCount(0);
			await teacherPage.keyboard.press("Escape");
			await expect(previewLookup).toBeHidden();
			await teacherPage
				.getByRole("button", { name: /Bắt đầu ghi âm/i })
				.click();
			await expect(
				teacherPage.getByText(/Bản xem trước không ghi âm/),
			).toBeVisible();

			await teacherPage
				.getByRole("button", { name: /Gõ câu để kiểm tra/i })
				.click();
			await teacherPage
				.getByLabel(/Gõ lại câu bạn vừa nói/i)
				.fill("Excuse me sorry do you speak English");
			await teacherPage.getByRole("button", { name: /Chấm thử/i }).click();
			await expect(teacherPage.getByTestId("shadowing-score")).toHaveText(
				"100%",
			);

			await teacherPage.setViewportSize({ width: 1440, height: 900 });
			await capturePot(teacherPage, "1091-shadowing-teacher-preview.png");
		} finally {
			await teacherContext.close();
		}

		// 2. Register & verify student portal account via real mail-log flow
		const studentContext = await browser.newContext({ baseURL: LMS_ORIGIN });
		const page = await studentContext.newPage();
		page.on("dialog", (d) => void d.accept());

		try {
			await openStudentPortal(page, studentEmail);

			// Open shadowing assignment
			await page
				.getByRole("link", { name: `Làm bài: ${SHADOWING_TITLE}` })
				.click();
			const startDialog = page.getByRole("alertdialog", {
				name: "Bắt đầu làm bài",
			});
			await expect(startDialog).toBeVisible();
			await startDialog.getByRole("button", { name: "Bắt đầu" }).click();

			await expect(page.getByTestId("shadowing-sentence-pos")).toHaveText(
				"Câu 01/03",
			);
			await expect(page.getByText("Nhấn để nói theo câu mẫu")).toBeVisible();

			// Every translation is there without opening a sentence; one press hides all
			for (const { stem, translation } of SHADOWING_QUESTIONS) {
				await expect(sentenceList(page).getByText(stem)).toBeVisible();
				await expect(sentenceList(page).getByText(translation)).toBeVisible();
			}
			await translationToggle(page).click();
			for (const { translation } of SHADOWING_QUESTIONS) {
				await expect(page.getByText(translation)).toHaveCount(0);
			}

			await page.getByRole("button", { name: /Gõ câu để kiểm tra/i }).click();
			await page
				.getByLabel(/Gõ lại câu bạn vừa nói/i)
				.fill("Excuse me sorry do you speak English");
			await page.getByRole("button", { name: /Chấm thử/i }).click();
			await expect(page.getByTestId("shadowing-score")).toHaveText("100%");

			// Responsive checks & desktop/tablet/mobile Light/Dark POT captures
			await assertNoOverflow(page, 1440, 900);
			await capturePot(page, "1091-shadowing-desktop-light.png");

			const themeSwitch = page.getByRole("switch", { name: "Giao diện tối" });
			await themeSwitch.click();
			await capturePot(page, "1091-shadowing-desktop-dark.png");
			await themeSwitch.click();

			await assertNoOverflow(page, 768, 1024);
			await capturePot(page, "1091-shadowing-tablet.png");

			await assertNoOverflow(page, 375, 812);
			await capturePot(page, "1091-shadowing-mobile.png");

			await assertNoOverflow(page, 320, 812);
			await page.setViewportSize({ width: 1440, height: 900 });

			// Next sentence -> self assess Cần luyện thêm
			await page.getByRole("button", { name: /Câu sau/i }).click();
			await expect(page.getByTestId("shadowing-sentence-pos")).toHaveText(
				"Câu 02/03",
			);
			await page.getByRole("button", { name: /Cần luyện thêm/i }).click();

			await expect(page.getByTestId("save-state")).toHaveAttribute(
				"data-state",
				"saved",
			);

			// Reload -> Resume dialog restores persisted state
			await page.reload();
			const resumeDialog = page.getByRole("alertdialog", {
				name: "Tiếp tục bài làm",
			});
			await expect(resumeDialog).toBeVisible();
			await resumeDialog.getByRole("button", { name: "Tiếp tục" }).click();

			await expect(page.getByTestId("shadowing-score")).toHaveText("100%");
			await expect(page.getByText(/2\/3 câu đã luyện/i)).toBeVisible();

			// The hidden translations stay hidden after the reload
			await expect(translationToggle(page)).toHaveAttribute(
				"aria-pressed",
				"false",
			);
			await expect(
				page.getByText("Xin lỗi, làm phiền chút. Bạn có nói tiếng Anh không?"),
			).toHaveCount(0);
			await translationToggle(page).click();

			// Submit with 1 remaining todo sentence -> guard copy for shadowing
			await page.getByRole("button", { name: "Nộp bài" }).click();
			const guard = page.getByRole("alertdialog", {
				name: "Bạn còn câu chưa luyện",
			});
			await expect(guard).toContainText("1 câu chưa luyện shadowing");
			await guard.getByRole("button", { name: "Nộp bài" }).click();

			// Summary page
			await expect(page).toHaveURL(/\/learn\/quizzes\/attempt\/[^/]+$/);
			await expect(page.getByTestId("shadowing-summary-panel")).toBeVisible();
			await expect(page.getByTestId("shadowing-kpi-avg")).toHaveText("100%");
			await expect(page.getByTestId("shadowing-kpi-pass")).toHaveText("1/3");
			await expect(page.getByText("Bảng đáp án")).toHaveCount(0);
			await capturePot(page, "1091-shadowing-summary.png");

			// Detail review page
			await page
				.getByRole("link", { name: /Xem chi tiết & luyện lại/i })
				.click();
			await expect(page).toHaveURL(/\/learn\/quizzes\/attempt\/[^/]+\/detail$/);
			await expect(page.getByTestId("shadowing-sentence-pos")).toHaveText(
				"Câu 01/03",
			);
			await expect(page.getByText("Nhấn để nói theo câu mẫu")).toBeVisible();
			await expect(page.getByTestId("shadowing-score")).toHaveText("100%");
			for (const { stem, translation } of SHADOWING_QUESTIONS) {
				await expect(sentenceList(page).getByText(stem)).toBeVisible();
				await expect(sentenceList(page).getByText(translation)).toBeVisible();
			}
			await capturePot(page, "1436-review-1440.png");
			expect(fixture.assignmentIds.length).toBe(1);
		} finally {
			await studentContext.close();
		}
	});

	test("plays each sentence from the video, and a removed video still lets the student submit", async ({
		browser,
	}) => {
		test.setTimeout(120_000);
		const studentEmail = `shadow.video.${runToken}@test.local`;
		const videoTitle = `E2E Shadowing video ${runToken}`;
		const removedTitle = `E2E Shadowing video đã gỡ ${runToken}`;
		const timed = SHADOWING_QUESTIONS.map((question, index) => ({
			...question,
			startMs: 2_000 + index * 5_000,
			endMs: 3_200 + index * 5_000,
		}));

		const teacherContext = await browser.newContext({ baseURL: WEB_ORIGIN });
		try {
			const teacherEmail = await signUpViaApi(await teacherContext.newPage(), {
				name: "Cô Shadowing Video",
			});
			const prompt = {
				skill: "listening",
				part: "s1",
				type: "shadowing",
				note: "",
				passage: "",
				questions: timed,
			};
			await seedQuizFixture({
				orgId: await orgIdForTeacherEmail(teacherEmail),
				orgName: "unused",
				className: `Lớp Shadowing video ${runToken}`,
				studentName: "Học Viên Shadowing",
				studentEmail,
				prompts: [
					{ ...prompt, title: videoTitle, youtubeId: VIDEO_ID },
					{ ...prompt, title: removedTitle, youtubeId: REMOVED_VIDEO_ID },
				],
			});
		} finally {
			await teacherContext.close();
		}

		const studentContext = await browser.newContext({ baseURL: LMS_ORIGIN });
		const page = await studentContext.newPage();
		page.on("dialog", (d) => void d.accept());
		await fakeYoutube(page);
		const openLesson = async (title: string) => {
			await page.getByRole("link", { name: `Làm bài: ${title}` }).click();
			await page
				.getByRole("alertdialog", { name: "Bắt đầu làm bài" })
				.getByRole("button", { name: "Bắt đầu" })
				.click();
			await expect(page.getByTestId("shadowing-sentence-pos")).toHaveText(
				"Câu 01/03",
			);
		};

		try {
			await openStudentPortal(page, studentEmail);
			await openLesson(videoTitle);

			// Choosing a sentence plays its own part of the video, then stops
			await page.getByRole("button", { name: /Câu sau/i }).click();
			await expect
				.poll(async () => (await playedSegments(page)).length)
				.toBe(1);
			const [[from, to]] = (await playedSegments(page)) as [[number, number]];
			expect(from).toBeCloseTo(7, 1);
			expect(Math.abs(to - 8.2)).toBeLessThanOrEqual(0.3);

			for (const [width, height] of [
				[1440, 900],
				[768, 1024],
				[375, 812],
			] as const) {
				await assertNoOverflow(page, width, height);
				await expect(
					page.locator('iframe[src*="youtube-nocookie.com"]'),
				).toBeVisible();
				await capturePot(page, `1433-student-video-${width}.png`);
			}
			await page.setViewportSize({ width: 1440, height: 900 });

			await page.goto(`${STUDENT_BASE_URL}/`);
			await openLesson(removedTitle);
			await expect(page.getByText(/Không phát được video/)).toBeVisible();
			await capturePot(page, "1433-student-video-removed.png");
			await page.getByRole("button", { name: /Gõ câu để kiểm tra/i }).click();
			await page
				.getByLabel(/Gõ lại câu bạn vừa nói/i)
				.fill("Excuse me sorry do you speak English");
			await page.getByRole("button", { name: /Chấm thử/i }).click();
			await expect(page.getByTestId("shadowing-score")).toHaveText("100%");
			await page.getByRole("button", { name: "Nộp bài" }).click();
			await page
				.getByRole("alertdialog", { name: "Bạn còn câu chưa luyện" })
				.getByRole("button", { name: "Nộp bài" })
				.click();
			await expect(page.getByTestId("shadowing-summary-panel")).toBeVisible();
		} finally {
			await studentContext.close();
		}
	});

	test("plays a lesson straight through and lets the keyboard do all of it, with the learner's own keys", async ({
		browser,
	}) => {
		test.setTimeout(150_000);
		const studentEmail = `shadow.keys.${runToken}@test.local`;
		const title = `E2E Shadowing phím tắt ${runToken}`;
		const marks = [
			[1_000, 2_200],
			[2_200, 3_400],
			[4_000, 5_200],
		] as const;

		const teacherContext = await browser.newContext({ baseURL: WEB_ORIGIN });
		try {
			const teacherEmail = await signUpViaApi(await teacherContext.newPage(), {
				name: "Cô Shadowing Phím",
			});
			await seedQuizFixture({
				orgId: await orgIdForTeacherEmail(teacherEmail),
				orgName: "unused",
				className: `Lớp Shadowing phím ${runToken}`,
				studentName: "Học Viên Shadowing",
				studentEmail,
				prompts: [
					{
						title,
						skill: "listening",
						part: "s1",
						type: "shadowing",
						note: "",
						passage: "",
						youtubeId: VIDEO_ID,
						questions: SHADOWING_QUESTIONS.map((question, index) => ({
							...question,
							startMs: marks[index]?.[0],
							endMs: marks[index]?.[1],
						})),
					},
				],
			});
		} finally {
			await teacherContext.close();
		}

		const studentContext = await browser.newContext({ baseURL: LMS_ORIGIN });
		const page = await studentContext.newPage();
		page.on("dialog", (d) => void d.accept());
		await fakeYoutube(page);
		// Máy chạy test không có micro: thu một âm thanh tạo sẵn bằng MediaRecorder thật.
		await page.addInitScript(() => {
			if (!navigator.mediaDevices) return;
			navigator.mediaDevices.getUserMedia = async () => {
				const context = new AudioContext();
				const tone = context.createOscillator();
				const out = context.createMediaStreamDestination();
				tone.connect(out);
				tone.start();
				return out.stream;
			};
		});
		const at = (index: number) =>
			expect(page.getByTestId("shadowing-sentence-pos")).toHaveText(
				`Câu 0${index}/03`,
			);
		const segments = async () => (await playedSegments(page)).length;
		const autoStop = page.getByRole("button", { name: "Tự động dừng" });
		const speed = page.getByLabel("Tốc độ đọc mẫu");
		const openTable = page.getByRole("button", {
			name: "Phím tắt",
			exact: true,
		});
		const table = page.getByRole("dialog", { name: "Phím tắt" });

		try {
			await openStudentPortal(page, studentEmail);
			await page.getByRole("link", { name: `Làm bài: ${title}` }).click();
			await page
				.getByRole("alertdialog", { name: "Bắt đầu làm bài" })
				.getByRole("button", { name: "Bắt đầu" })
				.click();
			await at(1);

			// Space right after a mouse click plays the sentence, it does not press
			// the button again. The video then runs to the last end in one go.
			await autoStop.click();
			await page.keyboard.press("Space");
			await expect(autoStop).toHaveAttribute("aria-pressed", "false");
			await expect.poll(segments, { timeout: 15_000 }).toBe(1);
			const [[from, to]] = (await playedSegments(page)) as [[number, number]];
			expect(from).toBeCloseTo(1, 1);
			expect(Math.abs(to - 5.2)).toBeLessThanOrEqual(0.3);
			await at(3);
			await expect(
				sentenceList(page).locator("[aria-current='step']"),
			).toContainText("If you go down that way");

			// Speed by keyboard, then Esc hands the keys back to the lesson
			await autoStop.click();
			await speed.focus();
			await speed.selectOption("2");
			await page.keyboard.press("Escape");
			await expect(speed).not.toBeFocused();
			await page.keyboard.press("ArrowLeft");
			await at(2);
			await expect.poll(segments).toBe(2);
			await page.keyboard.press("ArrowLeft");
			await at(1);
			await expect.poll(segments).toBe(3);

			for (let index = 1; index <= 3; index += 1) {
				await at(index);
				await page.keyboard.press("r");
				await expect(
					page.getByRole("button", { name: "Dừng ghi âm" }),
				).toBeVisible();
				await page.waitForTimeout(400);
				await page.keyboard.press("r");
				await expect(
					page.getByRole("button", { name: "Nghe lại giọng bạn" }),
				).toBeEnabled();
				await page.keyboard.press("l");
				await expect(page.getByText("Bạn chưa ghi âm câu này.")).toHaveCount(0);
				const before = await segments();
				await page.keyboard.press("p");
				await expect.poll(segments).toBe(before + 1);
				if (index < 3) await page.keyboard.press("ArrowRight");
			}

			// The learner's own key works at once, and the old one stops
			await openTable.click();
			await expect(table).toBeVisible();
			const themeSwitch = page.getByRole("switch", { name: "Giao diện tối" });
			for (const theme of ["light", "dark"]) {
				if (theme === "dark") {
					await page.setViewportSize({ width: 1440, height: 900 });
					await page.keyboard.press("Escape");
					await themeSwitch.click();
				}
				for (const [width, height] of [
					[1440, 900],
					[768, 1024],
					[375, 812],
				] as const) {
					if (await table.isVisible()) await page.keyboard.press("Escape");
					await assertNoOverflow(page, width, height);
					await openTable.scrollIntoViewIfNeeded();
					await capturePot(page, `1437-controls-${width}-${theme}.png`);
					await openTable.click();
					await expect(table).toBeInViewport({ ratio: 1 });
					await assertNoOverflow(page, width, height);
					await capturePot(page, `1437-shortcuts-${width}-${theme}.png`);
				}
			}
			await page.setViewportSize({ width: 1440, height: 900 });
			await table.getByRole("button", { name: "Đổi phím «Câu trước»" }).click();
			await page.keyboard.press("r");
			await expect(table.getByRole("status")).toContainText(
				"«Ghi âm / dừng ghi»",
			);
			await page.keyboard.press("b");
			await expect(table.getByRole("status")).toContainText("sang phím B");
			await page.keyboard.press("Escape");
			await expect(table).toBeHidden();
			await page.keyboard.press("ArrowLeft");
			await at(3);
			const beforeMove = await segments();
			await page.keyboard.press("b");
			await at(2);
			await expect.poll(segments).toBe(beforeMove + 1);

			// None of the keys act while the learner types
			await page.getByRole("button", { name: /Gõ câu để kiểm tra/i }).click();
			const typed = page.getByLabel(/Gõ lại câu bạn vừa nói/i);
			await typed.click();
			await page.keyboard.type("b r p l");
			await expect(typed).toHaveValue("b r p l");
			await at(2);
			await expect(
				page.getByRole("button", { name: "Bắt đầu ghi âm" }),
			).toBeVisible();
			expect(await segments()).toBe(beforeMove + 1);
			await page.getByRole("button", { name: /Chấm thử/i }).click();
			await expect(page.getByTestId("save-state")).toHaveAttribute(
				"data-state",
				"saved",
			);

			// After the reload the key and the speed are still the learner's
			await page.reload();
			await page
				.getByRole("alertdialog", { name: "Tiếp tục bài làm" })
				.getByRole("button", { name: "Tiếp tục" })
				.click();
			await expect(speed).toHaveValue("2");
			await sentenceList(page).getByText("No, I don't. Sorry.").click();
			await at(2);
			await page.keyboard.press("b");
			await at(1);
			await expect.poll(segments).toBeGreaterThan(0);

			// Clicking inside the video takes the keyboard; leaving it gives it back
			const video = page.locator('iframe[src*="youtube-nocookie.com"]');
			await video.click();
			await expect(video).toBeFocused();
			await page.mouse.move(2, 2);
			await expect(video).not.toBeFocused();
			await page.keyboard.press("ArrowRight");
			await at(2);
		} finally {
			await studentContext.close();
		}
	});

	test("keeps the current sentence of the longest lesson in sight without moving the page", async ({
		browser,
	}) => {
		test.setTimeout(180_000);
		const total = LONG_LESSON.length;
		expect(total).toBeGreaterThanOrEqual(30);
		const studentEmail = `shadow.long.${runToken}@test.local`;
		const videoTitle = `E2E Shadowing dài có video ${runToken}`;
		const plainTitle = `E2E Shadowing dài không video ${runToken}`;

		const teacherContext = await browser.newContext({ baseURL: WEB_ORIGIN });
		try {
			const teacherEmail = await signUpViaApi(await teacherContext.newPage(), {
				name: "Cô Shadowing Dài",
			});
			const prompt = {
				skill: "listening",
				part: "s1",
				type: "shadowing",
				note: "",
				passage: "",
			};
			await seedQuizFixture({
				orgId: await orgIdForTeacherEmail(teacherEmail),
				orgName: "unused",
				className: `Lớp Shadowing dài ${runToken}`,
				studentName: "Học Viên Shadowing",
				studentEmail,
				prompts: [
					{
						...prompt,
						title: videoTitle,
						youtubeId: VIDEO_ID,
						questions: LONG_LESSON as never,
					},
					{
						...prompt,
						title: plainTitle,
						questions: LONG_LESSON.map(
							({ startMs: _start, endMs: _end, ...question }) => question,
						) as never,
					},
				],
			});
		} finally {
			await teacherContext.close();
		}

		const studentContext = await browser.newContext({ baseURL: LMS_ORIGIN });
		const page = await studentContext.newPage();
		page.on("dialog", (d) => void d.accept());
		await fakeYoutube(page);
		const openLesson = async (title: string) => {
			await page.getByRole("link", { name: `Làm bài: ${title}` }).click();
			await page
				.getByRole("alertdialog", { name: "Bắt đầu làm bài" })
				.getByRole("button", { name: "Bắt đầu" })
				.click();
			await expect(page.getByTestId("shadowing-sentence-pos")).toHaveText(
				`Câu 01/${total}`,
			);
		};

		try {
			await openStudentPortal(page, studentEmail);
			await page.setViewportSize({ width: 1440, height: 900 });
			await openLesson(videoTitle);

			// The video sits above the list, so "inside the list" is not enough
			for (let index = 2; index <= total; index += 1) {
				await page.keyboard.press("ArrowRight");
				await expect(page.getByTestId("shadowing-sentence-pos")).toHaveText(
					`Câu ${String(index).padStart(2, "0")}/${total}`,
				);
				await expect
					.poll(() => listGeometry(page), { message: `sentence ${index}` })
					.toMatchObject({ inList: true, onScreen: true });
			}

			// On a short laptop screen less than one long sentence of the list may
			// show; the current one then starts where the list starts.
			await page.setViewportSize({ width: 1280, height: 720 });
			for (let index = total - 1; index >= total - 14; index -= 1) {
				await page.keyboard.press("ArrowLeft");
				await expect(page.getByTestId("shadowing-sentence-pos")).toHaveText(
					`Câu ${index}/${total}`,
				);
				await expect
					.poll(
						async () => {
							const at = await listGeometry(page);
							return at.onScreen || at.startsAtListTop;
						},
						{ message: `sentence ${index} at 1280x720` },
					)
					.toBe(true);
			}

			// In one column the video stays pinned while the page scrolls. In half a
			// laptop screen (720x800) it covers the start of the list.
			for (const [width, height] of [
				[720, 800],
				[768, 1024],
				[375, 667],
			] as const) {
				await page.setViewportSize({ width, height });
				await page.evaluate(() =>
					window.scrollTo(0, document.documentElement.scrollHeight),
				);
				for (let step = 0; step < 6; step += 1) {
					await page.keyboard.press("ArrowLeft");
					await expect
						.poll(() => listGeometry(page), {
							message: `step ${step} at ${width}x${height}`,
						})
						.toMatchObject({ inList: true, onScreen: true, uncovered: true });
				}
			}

			// With the practice card partly scrolled off, a longer or shorter sentence
			// resizes the card above the list and the browser shifts the page. The
			// part of the list on screen varies, so sentences also land on its edge.
			await page.setViewportSize({ width: 375, height: 812 });
			const position = page.getByTestId("shadowing-sentence-pos");
			const hidden: string[] = [];
			const cardHeights = new Set<number>();
			for (
				let strip = 180;
				(await position.textContent()) !== `Câu ${total}/${total}`;
				strip = strip > 280 ? 180 : strip + 17
			) {
				await page.evaluate((height) => {
					const list = document.querySelector(
						"aside[aria-label='Danh sách câu shadowing'] ol",
					) as HTMLElement;
					window.scrollBy(
						0,
						list.getBoundingClientRect().top - (window.innerHeight - height),
					);
				}, strip);
				await settled(page);
				await page.keyboard.press("ArrowRight");
				await settled(page);
				const at = await listGeometry(page);
				cardHeights.add(Math.round(at.panelHeight));
				if (!at.inList || !at.onScreen || !at.uncovered) {
					hidden.push(`${await position.textContent()} ${JSON.stringify(at)}`);
				}
			}
			expect(hidden).toEqual([]);
			expect(cardHeights.size).toBeGreaterThan(1);

			// The room that lifted the last sentence goes once the list is in full view
			await page.evaluate(() =>
				window.scrollTo(0, document.documentElement.scrollHeight),
			);
			await settled(page);
			expect(await blankUnderLastSentence(page)).toBeLessThanOrEqual(2);

			const themeSwitch = page.getByRole("switch", { name: "Giao diện tối" });
			for (const theme of ["light", "dark"]) {
				if (theme === "dark") await themeSwitch.click();
				for (const [width, height] of [
					[1440, 900],
					[768, 1024],
					[375, 812],
					[812, 375],
				] as const) {
					await assertNoOverflow(page, width, height);
					if (width < 1000) {
						await sentenceList(page).evaluate((node) =>
							node.scrollIntoView({ block: "end" }),
						);
					}
					await expect
						.poll(async () => (await listGeometry(page)).inList)
						.toBe(true);
					await capturePot(page, `1436-student-${width}-${theme}.png`);
				}
			}
			await themeSwitch.click();

			await page.goto(`${STUDENT_BASE_URL}/`);
			await page.setViewportSize({ width: 375, height: 812 });
			await openLesson(plainTitle);

			// On a phone the list is below the practice card: following a sentence
			// there must not drag the page away from the card.
			await page
				.locator("#shadowing-panel-practice")
				.evaluate((node) => node.scrollIntoView({ block: "start" }));
			await page.evaluate(() => window.scrollBy(0, -80));
			const before = await listGeometry(page);
			expect(before.listTop).toBeGreaterThan(600);
			for (let index = 0; index < 12; index += 1) {
				await page.keyboard.press("ArrowRight");
				await expect
					.poll(async () => (await listGeometry(page)).inList)
					.toBe(true);
			}
			const after = await listGeometry(page);
			expect(after.listScroll).toBeGreaterThan(200);
			expect(Math.abs(after.panelTop - before.panelTop)).toBeLessThanOrEqual(1);

			// The button must stay under the finger, also in browsers that do not
			// anchor the page themselves.
			for (const anchor of ["auto", "none"]) {
				await page.evaluate((value) => {
					document.documentElement.style.setProperty("overflow-anchor", value);
				}, anchor);
				await translationToggle(page).evaluate((node) =>
					node.scrollIntoView({ block: "center" }),
				);
				for (const pressed of ["false", "true"]) {
					const top = (await translationToggle(page).boundingBox())?.y ?? 0;
					await translationToggle(page).click();
					await expect(translationToggle(page)).toHaveAttribute(
						"aria-pressed",
						pressed,
					);
					await expect
						.poll(
							async () =>
								Math.abs(
									((await translationToggle(page).boundingBox())?.y ?? 0) - top,
								),
							{ message: `overflow-anchor ${anchor}, pressed ${pressed}` },
						)
						.toBeLessThanOrEqual(1);
					expect((await listGeometry(page)).inList).toBe(true);
				}
			}

			// On a desktop the whole list shows without scrolling the page
			await page.setViewportSize({ width: 1440, height: 900 });
			const rows = sentenceList(page).getByRole("listitem");
			await rows.first().getByRole("button").click();
			await page.evaluate(() => window.scrollTo(0, 0));
			await rows
				.last()
				.getByRole("button")
				.evaluate((node: HTMLElement) => node.click());
			await settled(page);
			expect(await listGeometry(page)).toMatchObject({
				inList: true,
				onScreen: true,
			});
			expect(await blankUnderLastSentence(page)).toBeLessThanOrEqual(2);
		} finally {
			await studentContext.close();
		}
	});

	test("watches the whole video with captions, hides the transcript, and never counts it as practice", async ({
		browser,
	}) => {
		test.setTimeout(150_000);
		const studentEmail = `shadow.watch.${runToken}@test.local`;
		const title = `E2E Shadowing xem ${runToken}`;
		const teacherContext = await browser.newContext({ baseURL: WEB_ORIGIN });
		try {
			const teacherEmail = await signUpViaApi(await teacherContext.newPage(), {
				name: "Cô Shadowing Xem",
			});
			await seedQuizFixture({
				orgId: await orgIdForTeacherEmail(teacherEmail),
				orgName: "unused",
				className: `Lớp Shadowing xem ${runToken}`,
				studentName: "Học Viên Shadowing",
				studentEmail,
				prompts: [
					{
						skill: "listening",
						part: "s1",
						type: "shadowing",
						note: "",
						passage: "",
						title,
						youtubeId: VIDEO_ID,
						questions: KIKI_LESSON as never,
					},
				],
			});
		} finally {
			await teacherContext.close();
		}

		const studentContext = await browser.newContext({ baseURL: LMS_ORIGIN });
		const page = await studentContext.newPage();
		page.on("dialog", (d) => void d.accept());
		await fakeYoutube(page);
		let embedLoads = 0;
		const writes: string[] = [];
		page.on("request", (request) => {
			if (request.url().includes("youtube-nocookie.com/embed")) embedLoads += 1;
			if (/\/api\/student\/attempts\/[^/]+\/answer$/.test(request.url())) {
				writes.push(request.method());
			}
		});
		const active = sentenceList(page).locator("[aria-current='step']");
		const caption = page.getByTestId("shadowing-watch-caption");
		const line = (index: number) => KIKI_LESSON[index] as { stem: string };

		try {
			await openStudentPortal(page, studentEmail);
			await page.getByRole("link", { name: `Làm bài: ${title}` }).click();
			await page
				.getByRole("alertdialog", { name: "Bắt đầu làm bài" })
				.getByRole("button", { name: "Bắt đầu" })
				.click();
			await expect(page.getByTestId("shadowing-sentence-pos")).toHaveText(
				"Câu 01/12",
			);

			// A lesson nobody started plays from the very beginning
			await page.getByRole("tab", { name: "Xem" }).click();
			await expect(caption).toContainText("Chưa có lời thoại");
			await expect(active).toHaveCount(0);
			await expect(active).toContainText(line(0).stem);
			await expect(active).toContainText(line(1).stem);

			// A chosen sentence plays on into the following ones
			await sentenceList(page).getByText(line(3).stem).click();
			await expect(active).toContainText(line(3).stem);
			await expect(active).toContainText(line(4).stem);
			await expect(caption).toContainText("deliver");
			await page.keyboard.press("Space");
			await expect(
				page.getByRole("button", { name: "Phát video" }),
			).toBeVisible();

			for (const theme of ["light", "dark"] as const) {
				await page.evaluate((next) => {
					document.documentElement.classList.toggle("dark", next === "dark");
				}, theme);
				for (const [width, height] of [
					[1440, 900],
					[768, 1024],
					[375, 812],
				] as const) {
					await page.setViewportSize({ width, height });
					await page.evaluate(() => window.scrollTo(0, 0));
					await assertNoOverflow(page, width, height);
					await capturePot(page, `1438-watch-${theme}-${width}.png`);
					await page.getByRole("button", { name: "Ẩn transcript" }).click();
					await assertNoOverflow(page, width, height);
					await capturePot(page, `1438-watch-hidden-${theme}-${width}.png`);
					await page.getByRole("button", { name: "Hiện transcript" }).click();
				}
			}
			await page.setViewportSize({ width: 1440, height: 900 });

			// Practice opens on the sentence being watched, in the same player
			await page.getByRole("tab", { name: "Luyện từng câu" }).click();
			await expect(page.getByTestId("shadowing-sentence-pos")).toHaveText(
				"Câu 05/12",
			);
			expect(embedLoads).toBe(1);
			expect(writes).toEqual([]);
			await expect(page.getByText(/^0\/12 câu đã luyện/)).toBeVisible();

			// The same watcher does see a practised sentence being saved
			await page.getByRole("button", { name: "Tự đánh giá đạt" }).click();
			await expect.poll(() => writes).toEqual(["PATCH"]);

			// Hiding leaves the practised sentence only, and survives a reload
			await page.getByRole("button", { name: "Ẩn transcript" }).click();
			await page.getByRole("button", { name: "Video lớn" }).click();
			const box = await page
				.locator('iframe[src*="youtube-nocookie.com"]')
				.boundingBox();
			expect(box?.width).toBeGreaterThan(700);
			expect((box?.height ?? 0) / 900).toBeLessThan(0.62);
			for (const [width, height] of [
				[1440, 900],
				[768, 1024],
				[375, 812],
			] as const) {
				await assertNoOverflow(page, width, height);
				await page.evaluate(() => window.scrollTo(0, 0));
				await capturePot(page, `1438-practice-hidden-large-${width}.png`);
			}
			await expect(
				page.getByRole("button", { name: "Video lớn" }),
			).toBeHidden();
			await page.setViewportSize({ width: 1440, height: 900 });
			await page.reload();
			await expect(page.getByTestId("shadowing-sentence-pos")).toBeVisible();
			await expect(
				page.getByRole("tab", { name: "Luyện từng câu" }),
			).toHaveAttribute("aria-selected", "true");
			await expect(
				page.getByRole("button", { name: "Hiện transcript" }),
			).toBeVisible();
			await expect(
				page.getByRole("button", { name: "Video lớn" }),
			).toHaveAttribute("aria-pressed", "true");
			const shown = Number(
				(await page.getByTestId("shadowing-sentence-pos").textContent())?.slice(
					4,
					6,
				),
			);
			const html = await page.locator("body").innerHTML();
			for (const [index, { stem, translation }] of KIKI_LESSON.entries()) {
				if (index === shown - 1) continue;
				expect(html).not.toContain(stem);
				expect(html).not.toContain(translation);
			}
		} finally {
			await studentContext.close();
		}
	});

	test("shows IPA under each word and looks words up by mouse and keyboard", async ({
		browser,
	}) => {
		test.setTimeout(120_000);
		const studentEmail = `shadow.ipa.${runToken}@test.local`;
		const title = `E2E Shadowing IPA ${runToken}`;

		const teacherContext = await browser.newContext({ baseURL: WEB_ORIGIN });
		try {
			const teacherEmail = await signUpViaApi(await teacherContext.newPage(), {
				name: "Cô Shadowing IPA",
			});
			await seedQuizFixture({
				orgId: await orgIdForTeacherEmail(teacherEmail),
				orgName: "unused",
				className: `Lớp Shadowing IPA ${runToken}`,
				studentName: "Học Viên Shadowing",
				studentEmail,
				prompts: [
					{
						title,
						skill: "listening",
						part: "s1",
						type: "shadowing",
						note: "",
						passage: "",
						youtubeId: VIDEO_ID,
						questions: [
							{
								stem: "Hi! I'm Kiki, my name's Kiki — I don't read 1900s signs, and there's a wonderful village down that way!",
								opts: null,
								answer: "PASS",
								alts: "",
								type: "shadowing",
								startMs: 2_000,
								endMs: 9_000,
								translation:
									"Chào bạn! Mình là Kiki, mình không đọc biển báo cổ, và dưới kia có một ngôi làng tuyệt vời!",
							},
							{
								stem: "We're having the best problems.",
								opts: null,
								answer: "PASS",
								alts: "",
								type: "shadowing",
								startMs: 9_000,
								endMs: 10_200,
								translation: "Chúng ta đang có những vấn đề hay nhất.",
							},
						],
					},
				],
			});
		} finally {
			await teacherContext.close();
		}

		const studentContext = await browser.newContext({ baseURL: LMS_ORIGIN });
		const page = await studentContext.newPage();
		page.on("dialog", (d) => void d.accept());
		await fakeYoutube(page);
		const ipaRequests: string[] = [];
		page.on("request", (request) => {
			if (request.url().includes("english-ipa"))
				ipaRequests.push(request.url());
		});
		const word = (name: string) =>
			page.getByRole("button", { name, exact: true });
		const lookup = (name: string) => page.getByLabel(`Từ điển nhanh: ${name}`);
		const ipaOf = (name: string) =>
			word(name).locator('[data-slot="word-ipa"]');

		try {
			await openStudentPortal(page, studentEmail);
			await page.getByRole("link", { name: `Làm bài: ${title}` }).click();
			expect(ipaRequests).toEqual([]);
			await page
				.getByRole("alertdialog", { name: "Bắt đầu làm bài" })
				.getByRole("button", { name: "Bắt đầu" })
				.click();

			await expect(ipaOf("I'm").first()).toHaveText("aɪm");
			await expect(ipaOf("my")).toHaveText("maɪ");
			await expect(ipaOf("name's")).toHaveText("neɪmz");
			await expect(ipaOf("don't")).toHaveText("doʊnt");
			await expect(word("1900s")).toHaveCount(0);
			expect(ipaRequests).toHaveLength(1);

			// Chuột: video đang phát thì dừng, popover có phiên âm, nghĩa và nút nghe.
			await page.getByRole("button", { name: "Nghe mẫu" }).click();
			await expect(
				page.getByRole("button", { name: "Dừng nghe" }),
			).toBeVisible();
			await word("don't").click();
			await expect(
				page.getByRole("button", { name: "Nghe mẫu" }),
			).toBeVisible();
			await expect(lookup("don't")).toContainText("/doʊnt/");
			await expect(lookup("don't")).toContainText("(do not) không, đừng");
			await expect(
				lookup("don't").getByTestId("dictionary-pronounce-btn"),
			).toBeVisible();

			// Mở từ này rồi bấm từ khác, rồi bấm một nút khác: cú bấm vẫn có tác dụng.
			await word("I'm").first().click();
			await expect(lookup("don't")).toBeHidden();
			await expect(lookup("i'm")).toContainText("tôi là");
			await page.mouse.wheel(0, 200);
			await page.getByRole("button", { name: /Gõ câu để kiểm tra/i }).click();
			await expect(lookup("i'm")).toBeHidden();
			await expect(page.getByLabel(/Gõ lại câu bạn vừa nói/i)).toBeVisible();
			await page.getByRole("button", { name: /Gõ câu để kiểm tra/i }).click();

			// Bàn phím: Enter mở, Esc đóng và trả focus về đúng từ.
			await word("don't").focus();
			await page.keyboard.press("Enter");
			await expect(lookup("don't")).toBeVisible();
			await page.keyboard.press("ArrowRight");
			await expect(page.getByTestId("shadowing-sentence-pos")).toHaveText(
				"Câu 01/02",
			);
			await page.keyboard.press("Escape");
			await expect(word("don't")).toBeFocused();

			await page.getByRole("button", { name: "IPA của danh sách câu" }).click();
			const themeSwitch = page.getByRole("switch", { name: "Giao diện tối" });
			for (const theme of ["light", "dark"] as const) {
				for (const [width, height] of [
					[1440, 900],
					[768, 1024],
					[375, 812],
				] as const) {
					await assertNoOverflow(page, width, height);
					await word("don't").scrollIntoViewIfNeeded();
					await capturePot(page, `1434-ipa-${width}-${theme}.png`);
					await word("don't").click();
					await expect(lookup("don't")).toContainText("(do not)");
					await capturePot(page, `1434-lookup-${width}-${theme}.png`);
					await page.keyboard.press("Escape");
				}
				await page.setViewportSize({ width: 1440, height: 900 });
				await themeSwitch.click();
			}

			// Từ gốc: «problems» không có mục riêng thì hiện nghĩa của «problem».
			await page.getByRole("button", { name: /Câu sau/i }).click();
			await word("problems.").click();
			await expect(lookup("problems")).toContainText("Nghĩa của “problem”");
			await expect(lookup("problems")).toContainText("vấn đề");
			await page.keyboard.press("Escape");

			// Hai công tắc giữ nguyên sau khi tải lại trang.
			await page
				.getByRole("button", { name: "IPA của câu đang luyện" })
				.click();
			await expect(page.locator('[data-slot="word-ipa"]')).toHaveCount(0);
			await page.reload();
			await expect(
				page.getByRole("button", { name: "IPA của câu đang luyện" }),
			).toHaveAttribute("aria-pressed", "false");
			await expect(
				page.getByRole("button", { name: "IPA của danh sách câu" }),
			).toHaveAttribute("aria-pressed", "true");

			// Màn xem lại cũng tra được từ.
			await page.getByRole("button", { name: "Nộp bài" }).click();
			await page
				.getByRole("alertdialog", { name: "Bạn còn câu chưa luyện" })
				.getByRole("button", { name: "Nộp bài" })
				.click();
			await page
				.getByRole("link", { name: /Xem chi tiết & luyện lại/i })
				.click();
			await word("don't").click();
			await expect(lookup("don't")).toContainText("/doʊnt/");
			await expect(lookup("don't")).toContainText("(do not) không, đừng");
		} finally {
			await studentContext.close();
		}
	});

	test("colours near-miss words for the student and the teacher, and never downloads a recogniser the browser does not need", async ({
		browser,
	}) => {
		test.setTimeout(120_000);
		const studentEmail = `shadow.near.${runToken}@test.local`;
		const title = `E2E Shadowing near miss ${runToken}`;
		const teacherContext = await browser.newContext({ baseURL: WEB_ORIGIN });
		const studentContext = await browser.newContext({ baseURL: LMS_ORIGIN });

		try {
			const teacherPage = await teacherContext.newPage();
			const teacherEmail = await signUpViaApi(teacherPage, {
				name: "Cô Shadowing Gần Đúng",
			});
			await seedQuizFixture({
				orgId: await orgIdForTeacherEmail(teacherEmail),
				orgName: "unused",
				className: `Lớp Shadowing gần đúng ${runToken}`,
				studentName: "Học Viên Shadowing",
				studentEmail,
				prompts: [
					{
						title,
						skill: "listening",
						part: "s1",
						type: "shadowing",
						note: "",
						passage: "",
						questions: [
							{
								stem: "We had a ship in the big village.",
								opts: null,
								answer: "PASS",
								alts: "",
								type: "shadowing",
								translation: "Chúng tôi có một con tàu ở ngôi làng lớn.",
							},
						],
					},
				],
			});

			const page = await studentContext.newPage();
			page.on("dialog", (d) => void d.accept());
			const modelRequests: string[] = [];
			page.on("request", (request) => {
				if (/speech-models|whisper-worker|ort-wasm/.test(request.url())) {
					modelRequests.push(request.url());
				}
			});
			// Trình duyệt tự nhận diện được: micro im lặng, chữ nghe được cho sẵn.
			await page.addInitScript(() => {
				navigator.mediaDevices.getUserMedia = async () =>
					new AudioContext().createMediaStreamDestination().stream;
				class HeardSpeech {
					onresult: ((event: unknown) => void) | null = null;
					onend: (() => void) | null = null;
					start() {}
					abort() {}
					stop() {
						const transcript = "we had a sheep in the big now";
						this.onresult?.({
							results: [{ isFinal: true, length: 1, 0: { transcript } }],
						});
						this.onend?.();
					}
				}
				Object.assign(window, {
					SpeechRecognition: HeardSpeech,
					webkitSpeechRecognition: HeardSpeech,
				});
			});
			await openStudentPortal(page, studentEmail);
			await page.getByRole("link", { name: `Làm bài: ${title}` }).click();
			await page
				.getByRole("alertdialog", { name: "Bắt đầu làm bài" })
				.getByRole("button", { name: "Bắt đầu" })
				.click();

			await page.getByRole("button", { name: "Bắt đầu ghi âm" }).click();
			await page.getByRole("button", { name: "Dừng ghi âm" }).click();
			await expect(page.getByTestId("shadowing-score")).toHaveText("81%");
			const notes = page.locator('[data-slot="shadowing-verdict-notes"]');
			await expect(notes).toContainText("ship: cần /ʃɪp/");
			await expect(notes).toContainText("lệch nguyên âm");
			await expect(notes).toContainText("Từ cần chú ý: village");
			await expect(notes).toContainText("now");
			const themeSwitch = page.getByRole("switch", { name: "Giao diện tối" });
			for (const theme of ["light", "dark"]) {
				for (const [width, height] of [
					[1440, 900],
					[768, 1024],
					[375, 812],
				] as const) {
					await assertNoOverflow(page, width, height);
					await notes.scrollIntoViewIfNeeded();
					await capturePot(page, `1435-student-${width}-${theme}.png`);
				}
				await page.setViewportSize({ width: 1440, height: 900 });
				await themeSwitch.click();
			}
			expect(modelRequests).toEqual([]);

			await page.getByRole("button", { name: "Nộp bài" }).click();
			await page
				.getByRole("alertdialog")
				.getByRole("button", { name: "Nộp bài" })
				.click();
			await expect(page).toHaveURL(/\/learn\/quizzes\/attempt\/[^/]+$/);
			const attemptId = new URL(page.url()).pathname.split("/").at(-1);

			await teacherPage.setViewportSize({ width: 1440, height: 900 });
			await teacherPage.goto(`${TEACHER_BASE_URL}/grading/${attemptId}`);
			const teacherNotes = teacherPage.locator(
				'[data-slot="shadowing-verdict-notes"]',
			);
			await expect(teacherNotes).toContainText("ship: cần /ʃɪp/");
			await expect(teacherNotes).toContainText("Từ cần chú ý: village");
			for (const [width, height] of [
				[1440, 900],
				[768, 1024],
				[375, 812],
			] as const) {
				await assertNoOverflow(teacherPage, width, height);
				await teacherNotes.scrollIntoViewIfNeeded();
				await capturePot(teacherPage, `1435-teacher-${width}-light.png`);
			}
		} finally {
			await teacherContext.close();
			await studentContext.close();
		}
	});
});
