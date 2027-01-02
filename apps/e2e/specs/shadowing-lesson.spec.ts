import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import {
	orgIdForTeacherEmail,
	signUpViaApi,
	verifyStudentEmailFromMailLog,
} from "./helpers";
import { type QuizFixture, seedQuizFixture } from "./helpers-quiz";
import { LMS_ORIGIN, STUDENT_BASE_URL, WEB_ORIGIN } from "./origins";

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

			// Toggle translation & check sentence 1 via typed fallback
			await page.getByRole("button", { name: /Nghĩa tiếng Việt/i }).click();
			await expect(
				page.getByText("Xin lỗi, làm phiền chút. Bạn có nói tiếng Anh không?"),
			).toBeVisible();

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
							},
							{
								stem: "We're having the best problems.",
								opts: null,
								answer: "PASS",
								alts: "",
								type: "shadowing",
								startMs: 9_000,
								endMs: 10_200,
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
					await page.evaluate(() => window.scrollTo(0, 0));
					const video = await page.locator("iframe").boundingBox();
					const sentence = await word("Hi!").boundingBox();
					if (!video || !sentence) throw new Error("video or sentence missing");
					expect(video.y + video.height).toBeLessThanOrEqual(sentence.y);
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
});
