/**
 * Bản xem trước của giáo viên phải giống hệt màn làm bài của học viên: cùng
 * một đề được mở ở cả hai phía rồi so cấu trúc DOM, nội dung và vị trí từng
 * phần tử ở ba cỡ màn hình.
 */
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createClient } from "@libsql/client";
import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import {
	expectNoHorizontalOverflow,
	orgIdForTeacherEmail,
	signUpViaApi,
	verifyStudentEmailFromMailLog,
} from "./helpers";
import {
	type QuizFixture,
	type QuizSeedPrompt,
	seedQuizFixture,
} from "./helpers-quiz";
import {
	API_ORIGIN,
	LMS_ORIGIN,
	STUDENT_BASE_URL,
	TEACHER_BASE_URL,
} from "./origins";

const PASSWORD = "password-8chars";
const VIEWPORTS = [
	{ name: "1440x900", width: 1440, height: 900 },
	{ name: "768x1024", width: 768, height: 1024 },
	{ name: "375x812", width: 375, height: 812 },
] as const;
const POT_DIR = process.env.CAPTURE_POT_PREVIEW_PARITY
	? resolve(import.meta.dirname, "../../../plans/reports")
	: null;
const POT_PREFIX = process.env.CAPTURE_POT_PREVIEW_PARITY ?? "";

const base: QuizSeedPrompt = {
	title: "",
	skill: "reading",
	part: "p1",
	type: "note",
	note: "",
	passage: "",
	questions: [],
};

const PROMPTS: QuizSeedPrompt[] = [
	{
		...base,
		title: "Parity Reading",
		note: "SECRET_NOTE",
		intro: "<p>Complete the notes. <strong>ONE WORD ONLY</strong>.</p>",
		passage: `<p>${"Stepwells are underground reservoirs found across western India. ".repeat(30)}</p>`,
		questions: [
			{
				stem: "The wells are found in western ____.",
				opts: null,
				answer: "SECRET_ONE",
				alts: "SECRET_ALT",
			},
			{
				stem: "Stepwells were built above ground.",
				opts: null,
				answer: "FALSE",
				alts: "",
				type: "tfng",
				explanation: "<p>SECRET_EXPLANATION</p>",
			},
			{
				stem: "What were they used for?",
				opts: ["Water", "Trade", "Defence", "Farming"],
				answer: "A",
				alts: "",
				type: "mcq",
			},
		],
	},
	{
		...base,
		title: "Parity Writing",
		skill: "writing",
		part: "task2",
		type: "discuss",
		prompt: "<p>Discuss both views on remote education.</p>",
	},
	{
		...base,
		title: "Parity Speaking",
		skill: "speaking",
		part: "part2",
		type: "place",
		intro: "<p>Speak for 1–2 minutes.</p>",
		cueTopic: "a historic building you visited",
		cuePoints: "where it is\nwhy it impressed you",
		note: "<p>Giữ nhịp nói ổn định.</p><p>Answer key: SECRET_MODEL</p>",
	},
	{
		...base,
		title: "Parity Grammar Writing",
		skill: "grammar",
		part: "tenses",
		type: "mcq",
		questions: [
			{
				stem: "She ____ coffee every day.",
				opts: ["drink", "drinks"],
				answer: "B",
				alts: "",
			},
		],
		writing: {
			part: "task2",
			type: "discuss",
			prompt: "<p>Discuss the impact of technology.</p>",
		},
	},
	{
		...base,
		title: "Parity Shadowing",
		skill: "listening",
		part: "s1",
		type: "shadowing",
		intro: "Nghe mẫu từng câu và nói đuổi theo nhịp.",
		questions: [
			{
				stem: "Excuse me. Do you speak English?",
				translation: "Xin lỗi. Bạn có nói tiếng Anh không?",
				opts: null,
				answer: "",
				alts: "",
				type: "shadowing",
			},
			{
				stem: "Yes, a little.",
				translation: "Có, một chút.",
				opts: null,
				answer: "",
				alts: "",
				type: "shadowing",
			},
		],
	},
];

/** Đề có file nghe thật, ngân hàng lựa chọn và ảnh gắn nhãn. */
const MEDIA_PROMPTS: QuizSeedPrompt[] = [
	{
		...base,
		title: "Parity Listening Matching",
		skill: "listening",
		part: "s2",
		type: "match2",
		audioName: "Track 2.mp3",
		intro: "<p>Match each place with the correct description.</p>",
		transcript: "SECRET_TRANSCRIPT",
		optionBank: ["has a café", "is closed on Monday", "offers free entry"],
		questions: [
			{ stem: "The museum", opts: null, answer: "A", alts: "" },
			{ stem: "The gallery", opts: null, answer: "C", alts: "" },
		],
	},
	{
		...base,
		title: "Parity Diagram",
		part: "p1",
		type: "diagram",
		intro: "<p>Label the diagram. ONE WORD ONLY.</p>",
		passage: "<p>The boiler heated the water until it drove the crank.</p>",
		imageUrl: "https://parity.test/diagram.svg",
		questions: [
			{
				stem: "Part 1 of the machine ____.",
				opts: null,
				answer: "SECRET_PART",
				alts: "",
				pin: { x: 30, y: 40 },
			},
		],
	},
	{
		...base,
		title: "Parity Classify",
		skill: "listening",
		part: "s1",
		type: "classify",
		audioName: "Track 1.mp3",
		intro: "<p>Write each word in the correct column.</p>",
		optionBank: ["Nouns — cat", "Verbs — run"],
		// Cùng bộ chữ cái nên cùng bề rộng: thứ tự xáo khác nhau giữa các lượt
		// làm không làm lệch vị trí các thẻ.
		questions: ["stop", "spot", "tops", "pots"].map((stem) => ({
			stem,
			opts: null,
			answer: "A",
			alts: "",
		})),
	},
];
const DIAGRAM_SVG =
	'<svg xmlns="http://www.w3.org/2000/svg" width="600" height="300"><rect width="600" height="300" fill="#ccc"/></svg>';
const AUDIO_SAMPLE = readFileSync(
	new URL("../fixtures/speaking-sample.mp3", import.meta.url),
);

/** Chỉ đề trong Self Study Plan mới có nhóm câu. */
const GROUPED_LISTENING: QuizSeedPrompt = {
	...base,
	title: "Parity Listening Groups",
	skill: "listening",
	part: "s1",
	type: "form",
	transcript: "SECRET_TRANSCRIPT",
	questions: [
		{ stem: "Name: ____", opts: null, answer: "SECRET_NAME", alts: "" },
		{ stem: "City: ____", opts: null, answer: "SECRET_CITY", alts: "" },
		{
			stem: "How will they pay?",
			opts: ["Cash", "Card", "Transfer"],
			answer: "B",
			alts: "",
			type: "mcq",
		},
	],
	groups: [
		{
			id: "g1",
			type: "form",
			instruction: "Complete the form.",
			startIndex: 0,
			count: 2,
			optionBank: [],
		},
		{
			id: "g2",
			type: "mcq",
			instruction: "Choose the correct letter.",
			startIndex: 2,
			count: 1,
			optionBank: [],
		},
	],
};

/**
 * Mô tả màn làm bài thành danh sách dòng để so hai phía. Chỉ bỏ những gì được
 * phép khác: id sinh tự động, địa chỉ audio, dòng hạn nộp, nút thoát (link ở
 * học viên, button ở giáo viên), class chiều cao của khung ngoài cùng, và thứ
 * tự xáo các thẻ từ của dạng phân loại.
 */
async function describeScreen(page: Page): Promise<string[]> {
	await page.evaluate(async () => {
		await document.fonts.ready;
		if (document.activeElement instanceof HTMLElement) {
			document.activeElement.blur();
		}
	});
	return page.evaluate(() => {
		const root = document.querySelector('[data-slot="quiz-take-layout"]');
		if (!root) throw new Error("Không thấy màn làm bài");
		const origin = root.getBoundingClientRect();
		const ignoredAttributes =
			/^(id|for|name|src|aria-(labelledby|describedby|controls|owns)|data-base-ui-.*)$/;
		const lines: string[] = [];
		const visit = (element: Element, depth: number) => {
			if (element.matches('[data-testid="quiz-runtime-due"]')) return;
			if (element.matches('[role="alertdialog"]')) return;
			const isExit = element.matches('header [class*="group/back"]');
			const box = element.getBoundingClientRect();
			// Phần tử bị ẩn hoàn toàn không có vị trí trên màn hình.
			const place =
				element.getClientRects().length === 0
					? "hidden"
					: [
							box.left - origin.left,
							box.top - origin.top,
							box.width,
							box.height,
						]
							.map((value) => Math.round(value))
							.join(",");
			const attributes = [...element.attributes]
				.filter((attribute) => !ignoredAttributes.test(attribute.name))
				.filter(
					(attribute) =>
						!(element === root && attribute.name === "class") &&
						!(isExit && /^(data-|href$|type$|tabindex$)/.test(attribute.name)),
				)
				.map((attribute) => `${attribute.name}=${attribute.value}`)
				.sort()
				.join(" ");
			const tag = isExit ? "exit" : element.tagName.toLowerCase();
			lines.push(
				`${" ".repeat(depth)}${tag} [${element === root ? "root" : place}] ${attributes}`,
			);
			for (const child of element.childNodes) {
				if (child instanceof Element) visit(child, depth + 1);
				else if (child.textContent?.trim()) {
					lines.push(`${" ".repeat(depth + 1)}"${child.textContent.trim()}"`);
				}
			}
		};
		visit(root, 0);
		return lines.map((line) =>
			line
				.replace(/\b(stop|spot|tops|pots)\b/g, "WORD")
				.replace(
					/data-question=\d+(.*classify-word-chip)-\d+/g,
					"data-question=N$1",
				),
		);
	});
}

/** So hai màn, chờ font, ảnh, animation và trạng thái lưu ổn định. */
async function expectSameScreen(
	student: Page,
	teacher: Page,
	label: string,
): Promise<void> {
	let expected = await describeScreen(student);
	let actual = await describeScreen(teacher);
	for (let attempt = 0; attempt < 20; attempt += 1) {
		if (actual.join("\n") === expected.join("\n")) break;
		await teacher.waitForTimeout(300);
		expected = await describeScreen(student);
		actual = await describeScreen(teacher);
	}
	// So mềm để một lượt chạy báo hết mọi chỗ lệch.
	expect.soft(actual, label).toEqual(expected);
}

/** Trả lời ô chữ, lựa chọn và bài viết đầu tiên có trên màn. */
async function answerSomething(page: Page): Promise<void> {
	const screen = page.locator('[data-slot="quiz-take-layout"]');
	for (const field of [
		screen.getByLabel(/^Điền đáp án câu/).first(),
		screen.locator("main textarea:visible").first(),
	]) {
		if ((await field.count()) > 0) await field.fill("water supply");
	}
	const option = screen.locator("main label:has(input[type=radio])").first();
	if ((await option.count()) > 0) await option.click();
}

/** Cuộn trang: học viên cuộn cửa sổ, bản xem trước cuộn khung bên trong. */
async function scrollScreen(page: Page, top: number): Promise<number> {
	return page.evaluate((value) => {
		const inner = document.querySelector(
			'[data-testid="student-preview-screen"]',
		);
		const scroller = inner ?? document.documentElement;
		scroller.scrollTo({ top: value, behavior: "instant" });
		return Math.round(scroller.scrollTop);
	}, top);
}

/** Nội dung hộp thoại nộp bài, hoặc null khi nút nộp đang khóa. */
async function readSubmitDialog(page: Page): Promise<string | null> {
	const submit = page
		.locator('[data-slot="quiz-take-layout"] header')
		.first()
		.getByRole("button", { name: "Nộp bài" });
	if (await submit.isDisabled()) return null;
	await submit.click();
	const dialog = page.getByRole("alertdialog");
	await expect(dialog).toBeVisible();
	const text = await dialog.innerText();
	await dialog.getByRole("button").first().click();
	await expect(dialog).toBeHidden();
	return text;
}

/**
 * Ẩn dòng hạn nộp (chỉ lượt giao thật mới có hạn) và tắt chuyển cảnh để ảnh
 * chụp không dính màu giữa chừng khi đổi sáng tối.
 */
async function steadyScreen(page: Page): Promise<void> {
	await page.addStyleTag({
		content:
			'[data-testid="quiz-runtime-due"]{display:none!important} *,*::before,*::after{transition:none!important}',
	});
}

async function openStudentPaper(
	page: Page,
	assignmentId: string,
	search = "",
): Promise<void> {
	await page.goto(`${STUDENT_BASE_URL}/learn/quizzes/${assignmentId}${search}`);
	const start = page.getByRole("alertdialog", { name: "Bắt đầu làm bài" });
	await start.getByRole("button", { name: "Bắt đầu" }).click();
	await expect(start).toBeHidden();
	await expect(
		page
			.locator('[data-slot="quiz-take-layout"]')
			.getByRole("button", { name: "Nộp bài" })
			.first(),
	).toBeVisible();
	await steadyScreen(page);
}

/**
 * Thanh của giáo viên nằm trên màn học viên, nên cửa sổ giáo viên cao thêm đúng
 * phần đó để hai màn có cùng diện tích. Trả về chiều cao của thanh.
 */
async function matchViewports(
	student: Page,
	teacher: Page,
	viewport: { width: number; height: number },
): Promise<number> {
	await student.setViewportSize(viewport);
	await teacher.setViewportSize(viewport);
	const bar = await teacher.getByTestId("student-preview-bar").boundingBox();
	const barHeight = Math.round(bar?.height ?? Number.NaN);
	await teacher.setViewportSize({
		width: viewport.width,
		height: viewport.height + barHeight,
	});
	return barHeight;
}

/** Ảnh sáng và tối của hai phía, chỉ khi được yêu cầu. */
async function capturePair(
	student: Page,
	teacher: Page,
	name: string,
): Promise<void> {
	if (!POT_DIR) return;
	mkdirSync(POT_DIR, { recursive: true });
	for (const theme of ["light", "dark"] as const) {
		for (const [side, page] of [
			["student", student],
			["teacher", teacher],
		] as const) {
			await page.evaluate((dark) => {
				document.documentElement.classList.toggle("dark", dark);
			}, theme === "dark");
			await page.screenshot({
				path: resolve(POT_DIR, `${POT_PREFIX}-${name}-${theme}-${side}.png`),
			});
			await page.evaluate(() => {
				document.documentElement.classList.remove("dark");
			});
		}
	}
}

/** Tải file nghe mẫu lên kho của giáo viên, trả về mã file. */
async function uploadTrack(context: BrowserContext): Promise<string> {
	const upload = await context.request.put(
		`${API_ORIGIN}/api/assignments/audio`,
		{
			headers: {
				"Content-Type": "audio/mpeg",
				"X-File-Name": "track.mp3",
				Origin: LMS_ORIGIN,
			},
			data: AUDIO_SAMPLE,
		},
	);
	expect(upload.status()).toBe(201);
	return ((await upload.json()) as { audioFileId: string }).audioFileId;
}

async function serveDiagram(context: BrowserContext): Promise<void> {
	await context.route("https://parity.test/diagram.svg", (route) =>
		route.fulfill({ contentType: "image/svg+xml", body: DIAGRAM_SVG }),
	);
}

/** Ghép các bài đã giao thành một bộ đề, như khi giáo viên giao cả bộ. */
async function groupAsDelivery(
	assignmentIds: string[],
	key: string,
	title: string,
): Promise<void> {
	const db = createClient({
		url: `file:${new URL("../local.db", import.meta.url).pathname}`,
	});
	try {
		await db.execute("PRAGMA busy_timeout = 5000;");
		for (const [position, id] of assignmentIds.entries()) {
			await db.execute({
				sql: "UPDATE class_assignment SET test_delivery_key = ?, test_title = ?, test_position = ? WHERE id = ?",
				args: [key, title, position, id],
			});
		}
	} finally {
		db.close();
	}
}

async function signUpStudent(page: Page, email: string): Promise<void> {
	await page.goto(`${LMS_ORIGIN}/login?tab=signup`);
	await page.locator("#signup-name").fill("Học Viên Parity");
	await page.locator("#signup-email").fill(email);
	await page.locator("#signup-password").fill(PASSWORD);
	await page.locator("#signup-confirm-password").fill(PASSWORD);
	await page.locator("#signup-accept-terms").check();
	await page.locator("#panel-signup button[type='submit']").click();
	await expect(page.getByText("Email chưa được xác thực")).toBeVisible({
		timeout: 15_000,
	});
	await verifyStudentEmailFromMailLog(page, email);
}

test("teacher preview renders the same screen the student works on", async ({
	browser,
}) => {
	test.setTimeout(300_000);
	const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
	const studentEmail = `parity.${token}@test.local`;
	const teacherContext = await browser.newContext({ baseURL: LMS_ORIGIN });
	const studentContext = await browser.newContext({ baseURL: LMS_ORIGIN });
	const teacher = await teacherContext.newPage();
	const student = await studentContext.newPage();
	student.on("dialog", (dialog) => void dialog.accept());

	try {
		const teacherEmail = await signUpViaApi(teacher, { name: "Cô Parity" });
		const orgId = await orgIdForTeacherEmail(teacherEmail);
		const audioFileId = await uploadTrack(teacherContext);
		const prompts = [
			...PROMPTS,
			...MEDIA_PROMPTS.map((prompt) => ({
				...prompt,
				audioKey: prompt.audioName
					? `assignment-audio/${orgId}/${audioFileId}`
					: null,
			})),
		];
		for (const context of [teacherContext, studentContext]) {
			await serveDiagram(context);
		}
		const fixture: QuizFixture = await seedQuizFixture({
			orgId,
			orgName: "unused",
			className: `Lớp Parity ${token}`,
			studentName: "Học Viên Parity",
			studentEmail,
			prompts,
			studyPack: {
				title: `Plan Parity ${token}`,
				releaseTime: "00:00",
				dueTime: "23:59",
				items: [{ dayIndex: 1, prompt: GROUPED_LISTENING }],
			},
		});
		await signUpStudent(student, studentEmail);

		const cases = [
			...prompts.map((prompt, index) => ({
				prompt,
				assignmentId: fixture.assignmentIds[index] as string,
				previewUrl: `${TEACHER_BASE_URL}/assignments/preview?id=${fixture.promptIds[index]}`,
			})),
			{
				prompt: GROUPED_LISTENING,
				assignmentId: fixture.studyPackAssignmentIds?.[0] as string,
				previewUrl: `${TEACHER_BASE_URL}/assignments/packs/${fixture.studyPackId}?tab=sim`,
			},
		];

		const writes: string[] = [];
		teacher.on("request", (request) => {
			if (request.method() !== "GET" && request.url().includes("/api/")) {
				writes.push(`${request.method()} ${request.url()}`);
			}
		});

		for (const { prompt, assignmentId, previewUrl } of cases) {
			await openStudentPaper(student, assignmentId);
			await teacher.goto(previewUrl);
			const bar = teacher.getByTestId("student-preview-bar");
			await expect(bar).toBeVisible();
			await expect(
				teacher.locator('[data-slot="quiz-take-layout"] h1'),
			).toHaveText(prompt.title);
			await steadyScreen(teacher);

			for (const viewport of VIEWPORTS) {
				await matchViewports(student, teacher, viewport);
				const label = `${prompt.title} @ ${viewport.name}`;
				await expectSameScreen(student, teacher, label);

				await capturePair(
					student,
					teacher,
					`${prompt.title.toLowerCase().replaceAll(" ", "-")}-${viewport.name}`,
				);
			}

			// Còn ở cỡ điện thoại: trả lời rồi cuộn, hai màn vẫn phải giống nhau.
			for (const page of [student, teacher]) await answerSomething(page);
			await expectSameScreen(student, teacher, `${prompt.title} đã trả lời`);
			expect(await scrollScreen(teacher, 240), prompt.title).toBe(
				await scrollScreen(student, 240),
			);
			await expectSameScreen(student, teacher, `${prompt.title} đã cuộn`);
			expect
				.soft(await readSubmitDialog(teacher), `${prompt.title} hộp nộp bài`)
				.toBe(await readSubmitDialog(student));

			expect(await teacher.content(), prompt.title).not.toContain("SECRET");
			await student.setViewportSize(VIEWPORTS[0]);
			await teacher.setViewportSize(VIEWPORTS[0]);
		}
		expect(writes, "bản xem trước không được ghi dữ liệu").toEqual([]);
	} finally {
		await teacherContext.close();
		await studentContext.close();
	}
});

test("preview grades an attempt locally, resets it, and keeps the bank filters", async ({
	page,
}) => {
	const teacherEmail = await signUpViaApi(page, { name: "Cô Parity" });
	await seedQuizFixture({
		orgId: await orgIdForTeacherEmail(teacherEmail),
		orgName: "unused",
		className: "Lớp Parity 2",
		studentName: "Học Viên Parity",
		studentEmail: `parity2.${Date.now().toString(36)}@test.local`,
		prompts: PROMPTS,
	});
	await page.goto("/teacher/assignments?view=bank");
	await page
		.getByRole("searchbox", { name: "Tìm đề" })
		.or(page.getByLabel("Tìm đề"))
		.first()
		.fill("Parity Reading");
	await expect(page).toHaveURL(/q=Parity/);
	await page
		.getByRole("button", { name: "Parity Reading", exact: true })
		.click();
	const bankUrl = page.url();
	await page.getByRole("button", { name: "Xem trước", exact: true }).click();

	const writes: string[] = [];
	page.on("request", (request) => {
		// Chỉ bài shadowing mới được tải dữ liệu phiên âm.
		expect(request.url()).not.toContain("english-ipa");
		if (request.method() !== "GET" && request.url().includes("/api/")) {
			writes.push(`${request.method()} ${request.url()}`);
		}
	});
	const preview = page.getByRole("dialog", { name: /Xem trước phía học viên/ });
	await preview.getByRole("button", { name: /^Câu 2/ }).click();
	await expect(preview.locator('[data-question="1"]').first()).toBeInViewport();
	await preview
		.locator('[data-question="2"]')
		.getByText("Water", { exact: true })
		.click();

	// Popover từ điển mở ngay trong lớp phủ và Esc chỉ đóng popover.
	await preview.getByTestId("quick-dictionary-input").fill("reservoir");
	await preview.getByTestId("quick-dictionary-submit").click();
	const popover = preview.getByLabel("Từ điển nhanh: reservoir");
	await expect(popover).toContainText("Bản xem trước không tra từ.");
	await page.keyboard.press("Escape");
	await expect(popover).toBeHidden();
	await expect(preview).toBeVisible();

	await preview.getByRole("button", { name: "Nộp bài" }).first().click();
	const confirm = page.getByRole("alertdialog");
	await confirm.getByRole("button", { name: "Nộp bài" }).click();
	await expect(page.getByTestId("attempt-correct-count")).toHaveText("1");
	await expect(preview.getByText("SECRET_ONE").first()).toBeVisible();

	await preview.getByRole("button", { name: "Làm lại" }).click();
	await expect(preview.getByText("SECRET_ONE")).toHaveCount(0);
	await expect(preview.getByRole("radio", { checked: true })).toHaveCount(0);
	expect(writes).toEqual([]);

	await page.getByRole("button", { name: "Quay lại danh sách" }).click();
	await expect(page).toHaveURL(bankUrl);
});

test("test set preview shows every part as the student gets it", async ({
	browser,
}) => {
	test.setTimeout(240_000);
	const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
	const testTitle = `Bộ đề Parity ${token}`;
	const studentEmail = `parity3.${token}@test.local`;
	const teacherContext = await browser.newContext({ baseURL: LMS_ORIGIN });
	const studentContext = await browser.newContext({ baseURL: LMS_ORIGIN });
	const teacher = await teacherContext.newPage();
	const student = await studentContext.newPage();
	student.on("dialog", (dialog) => void dialog.accept());

	try {
		const teacherEmail = await signUpViaApi(teacher, { name: "Cô Parity" });
		const orgId = await orgIdForTeacherEmail(teacherEmail);
		const audioKey = `assignment-audio/${orgId}/${await uploadTrack(teacherContext)}`;
		await serveDiagram(teacherContext);
		await serveDiagram(studentContext);
		const prompts = [
			"Parity Reading",
			"Parity Listening Matching",
			"Parity Diagram",
			"Parity Grammar Writing",
		].map((title) => {
			const prompt = [...PROMPTS, ...MEDIA_PROMPTS].find(
				(candidate) => candidate.title === title,
			) as QuizSeedPrompt;
			return { ...prompt, audioKey: prompt.audioName ? audioKey : null };
		});
		const fixture = await seedQuizFixture({
			orgId,
			orgName: "unused",
			className: `Lớp Parity 3 ${token}`,
			studentName: "Học Viên Parity",
			studentEmail,
			prompts,
		});
		await groupAsDelivery(fixture.assignmentIds, token, testTitle);
		await signUpStudent(student, studentEmail);

		const api = `${API_ORIGIN}/api/assignments/tests`;
		const headers = { Origin: LMS_ORIGIN };
		const created = await teacherContext.request.post(api, {
			headers,
			data: { title: testTitle, skill: "other", timeLimitSeconds: null },
		});
		expect(created.status()).toBe(201);
		const { id } = (await created.json()) as { id: string };
		const saved = await teacherContext.request.put(`${api}/${id}/parts`, {
			headers,
			data: fixture.promptIds.map((promptId, index) => ({
				part: `o${index + 1}`,
				promptId,
			})),
		});
		expect(saved.ok()).toBe(true);

		await teacher.goto(`${TEACHER_BASE_URL}/assignments/tests/${id}`);
		const addPart = teacher.getByRole("button", { name: "Thêm part" });
		await expect(addPart).toBeVisible();
		for (let count = prompts.length; count < 10; count += 1) {
			await addPart.click();
		}
		const writes: string[] = [];
		teacher.on("request", (request) => {
			if (request.method() !== "GET" && request.url().includes("/api/")) {
				writes.push(`${request.method()} ${request.url()}`);
			}
		});
		await teacher.getByRole("button", { name: "Xem trước" }).click();
		await steadyScreen(teacher);
		const parts = teacher.getByRole("navigation", {
			name: "Các phần của bộ đề",
		});
		await expect(parts.getByRole("button")).toHaveCount(10);
		await expect(parts.getByRole("button", { name: /^Part 5/ })).toBeDisabled();

		const returnTo = `?returnTo=${encodeURIComponent(`/learn/tests/${token}`)}`;
		for (const [index, prompt] of prompts.entries()) {
			await openStudentPaper(
				student,
				fixture.assignmentIds[index] as string,
				returnTo,
			);
			await parts
				.getByRole("button", { name: `Part ${index + 1}`, exact: true })
				.click();
			await expect(
				teacher.locator('[data-slot="quiz-take-layout"] h1'),
			).toHaveText(prompt.title);
			for (const viewport of VIEWPORTS) {
				const barHeight = await matchViewports(student, teacher, viewport);
				expect(barHeight, `thanh giáo viên @ ${viewport.name}`).toBeLessThan(
					110,
				);
				await expectNoHorizontalOverflow(teacher, viewport.name);
				await expectSameScreen(
					student,
					teacher,
					`${prompt.title} trong bộ đề @ ${viewport.name}`,
				);
				await capturePair(
					student,
					teacher,
					`set-part-${index + 1}-${viewport.name}`,
				);
			}
			await answerSomething(teacher);
			expect(await teacher.content(), prompt.title).not.toContain("SECRET");
			await teacher.setViewportSize(VIEWPORTS[0]);
			await student.setViewportSize(VIEWPORTS[0]);
		}

		// Quay lại phần đầu: bài làm thử còn nguyên. Đóng rồi vẫn ở trang soạn.
		await parts.getByRole("button", { name: "Part 1", exact: true }).click();
		await expect(teacher.getByLabel("Điền đáp án câu 1").first()).toHaveValue(
			"water supply",
		);
		expect(writes, "bản xem trước không được ghi dữ liệu").toEqual([]);
		await teacher.getByRole("button", { name: "Quay lại soạn" }).click();
		await expect(teacher.getByText("4/10 parts")).toBeVisible();
	} finally {
		await teacherContext.close();
		await studentContext.close();
	}
});
