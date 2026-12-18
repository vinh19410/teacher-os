import { readFileSync } from "node:fs";
import { createClient } from "@libsql/client";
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
	WEB_ORIGIN,
} from "./origins";

const PASSWORD = "password-8chars";
const runToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const studentEmail = `speaking.multi.${runToken}@test.local`;

const titleE2e01 = `Speaking Multi E2E-01 ${runToken}`;
const titleE2e02 = `Speaking Multi E2E-02 ${runToken}`;
const titleE2e03a = `Speaking Multi E2E-03A ${runToken}`;
const titleE2e03b = `Speaking Multi E2E-03B ${runToken}`;
const titleE2e03c = `Speaking Multi E2E-03C ${runToken}`;
const titleE2e03d = `Speaking Multi E2E-03D ${runToken}`;
const titleE2e04 = `Speaking Multi E2E-04 ${runToken}`;
const titleE2e05 = `Speaking Multi E2E-05 ${runToken}`;
const titleE2e07a = `Speaking Multi E2E-07A ${runToken}`;
const titleE2e07b = `Speaking Multi E2E-07B ${runToken}`;
const titleE2e07cSingle = `Speaking Multi E2E-07C1 ${runToken}`;
const titleE2e07cMulti = `Speaking Multi E2E-07C2 ${runToken}`;
const practiceSpeakingTitle = `Speaking Practice Multi ${runToken}`;

const EXPECTED_FAKE_TRANSCRIPT =
	"In my free time, I really enjoy go to the coffee shop with my friends. Yesterday we talk about our favorite travel plans and share many stories.";
const SPEAKING_SAMPLE = readFileSync(
	new URL("../fixtures/speaking-sample.mp3", import.meta.url),
);

test.describe.configure({ mode: "serial" });

let teacherContext: BrowserContext;
let teacherPage: Page;
let seededOrgId = "";
let e2e05AttemptId = "";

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

	const dummyMoov = makeMoov(0);
	const mdatOffset = ftypBox.byteLength + dummyMoov.byteLength;
	return mp4Cat(ftypBox, makeMoov(mdatOffset), mdatBox);
}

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

async function seedSpeakingPracticeTest(orgId: string): Promise<string> {
	const db = createClient({
		url: `file:${new URL("../local.db", import.meta.url).pathname}`,
	});
	await db.execute("PRAGMA busy_timeout = 5000;");
	const now = Date.now();
	const testId = crypto.randomUUID();
	const promptId = crypto.randomUUID();

	await db.execute({
		sql: `INSERT INTO assignment_prompt (
				id, org_id, task, genre, skill, part, type, title, prompt, cue_topic, cue_points, questions, status, created_at
			) VALUES (?,?, 'part2', 'cue-card', 'speaking', 'part2', 'cue', 'Practice Cue', '', 'a journey you enjoyed', 'where you went\nwho you traveled with', '[]', 'ready', ?)`,
		args: [promptId, orgId, now],
	});
	await db.execute({
		sql: `INSERT INTO assignment_test (id, org_id, title, skill, time_limit_seconds, collection, test_group, status, created_at, updated_at)
			VALUES (?,?,?, 'speaking', 600, 'Cambridge 19', 'TEST 1', 'ready', ?, ?)`,
		args: [testId, orgId, practiceSpeakingTitle, now, now],
	});
	await db.execute({
		sql: `INSERT INTO assignment_test_part (id, test_id, prompt_id, part, position)
			VALUES (?,?,?, 'part2', 1)`,
		args: [crypto.randomUUID(), testId, promptId],
	});

	db.close();
	return testId;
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
	await expect
		.poll(
			() =>
				page.evaluate(
					() => localStorage.getItem("active_student_org_id") ?? "",
				),
			{ timeout: 10_000 },
		)
		.toBe(seededOrgId);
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

async function confirmCompleteSubmit(page: Page): Promise<void> {
	await page.getByRole("button", { name: "Nộp bài" }).click();
	const confirmDialog = page.getByRole("alertdialog", {
		name: "Xác nhận nộp bài",
	});
	await expect(confirmDialog).toBeVisible();
	await confirmDialog.getByRole("button", { name: "Nộp bài" }).click();
}

async function dropMediaFiles(
	page: Page,
	files: Array<{
		name: string;
		type: string;
		bytes: Uint8Array;
		lastModified?: number;
	}>,
): Promise<void> {
	const dataTransfer = await page.evaluateHandle(
		(items) => {
			const transfer = new DataTransfer();
			for (const entry of items) {
				const binary = Uint8Array.from(atob(entry.base64), (char) =>
					char.charCodeAt(0),
				);
				transfer.items.add(
					new File([binary], entry.name, {
						type: entry.type,
						lastModified: entry.lastModified,
					}),
				);
			}
			return transfer;
		},
		files.map((f) => ({
			name: f.name,
			type: f.type,
			base64: Buffer.from(f.bytes).toString("base64"),
			lastModified: f.lastModified ?? 1_700_000_000_000,
		})),
	);
	const dropzone = page.locator('[data-slot="media-dropzone"]');
	await dropzone.dispatchEvent("dragenter", { dataTransfer });
	await dropzone.dispatchEvent("drop", { dataTransfer });
}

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
			.catch(() => {});
	});
	return captured;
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

async function recordAudioFeedback(
	page: Page,
	durationMs = 1_400,
): Promise<void> {
	await page.getByTestId("audio-feedback-record-btn").click();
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

test.beforeAll(async ({ browser }) => {
	test.setTimeout(120_000);
	teacherContext = await browser.newContext({
		baseURL: WEB_ORIGIN,
		permissions: ["clipboard-read", "clipboard-write"],
	});
	teacherPage = await teacherContext.newPage();
	await installSyntheticMediaRecorder(teacherPage);

	const teacherEmail = await signUpViaApi(teacherPage, {
		name: "Cô Speaking Multi E2E",
	});
	seededOrgId = await orgIdForTeacherEmail(teacherEmail);

	const makeSpeakingPrompt = (title: string) => ({
		title,
		skill: "speaking",
		part: "part2",
		type: "cue",
		cueTopic: "a place you enjoy visiting",
		cuePoints: "where it is\nwhy you like it",
		note: "",
		passage: "",
		questions: [],
	});

	await seedQuizFixture({
		orgId: seededOrgId,
		orgName: "unused",
		className: `Lớp Speaking Multi ${runToken}`,
		studentName: "Học Viên Multi",
		studentEmail,
		prompts: [
			makeSpeakingPrompt(titleE2e01),
			makeSpeakingPrompt(titleE2e02),
			makeSpeakingPrompt(titleE2e03a),
			makeSpeakingPrompt(titleE2e03b),
			makeSpeakingPrompt(titleE2e03c),
			makeSpeakingPrompt(titleE2e03d),
			makeSpeakingPrompt(titleE2e04),
			makeSpeakingPrompt(titleE2e05),
			makeSpeakingPrompt(titleE2e07a),
			makeSpeakingPrompt(titleE2e07b),
			makeSpeakingPrompt(titleE2e07cSingle),
			makeSpeakingPrompt(titleE2e07cMulti),
		],
	});
	await seedSpeakingPracticeTest(seededOrgId);

	const signupContext = await browser.newContext();
	const signupPage = await signupContext.newPage();
	await signupPage.goto(`${LMS_ORIGIN}/login`);
	await signupPage.locator("#tab-signup").click();
	await signupPage.locator("#signup-name").fill("Học Viên Multi");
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
});

test.afterAll(async () => {
	await teacherContext?.close();
});

test("E2E-01: mixed audio + video multi-select follows Strict FIFO, Start Gate & Dropzone Method A copy", async ({
	browser,
}) => {
	test.setTimeout(90_000);
	const sc = await browser.newContext();
	const sp = await sc.newPage();
	await signInStudent(sp);

	await sp.getByRole("link", { name: `Làm bài: ${titleE2e01}` }).click();
	const startDialog = sp.getByRole("alertdialog", { name: "Bắt đầu làm bài" });
	await expect(startDialog).toBeVisible();
	const gateText = (await sp.locator("main").textContent()) ?? "";
	expect(gateText).toContain("tối đa 10 file");
	expect(gateText).toContain("50 MB/file");
	expect(gateText).toContain("200 MB/file");
	expect(gateText).not.toMatch(/\b1 file\b/i);
	expect(gateText).not.toMatch(/25\s*MB/i);

	await startDialog.getByRole("button", { name: "Bắt đầu" }).click();
	await expect(sp.getByTestId("navigator-progress")).toBeVisible();

	const panelSection = sp.locator("section", {
		has: sp.getByRole("heading", { name: "Bài nói của bạn" }),
	});
	const dropzoneText = (await panelSection.textContent()) ?? "";
	expect(dropzoneText).toContain("Tối đa 10 file");
	expect(dropzoneText).toContain("50 MB/file");
	expect(dropzoneText).toContain("200 MB/file");
	expect(dropzoneText).not.toMatch(/\b1 file\b/i);
	expect(dropzoneText).not.toMatch(/25\s*MB/i);

	let activePosts = 0;
	const postEvents: string[] = [];
	const postLog: Array<{
		fileName: string;
		contentType: string;
		inFlightAtStart: number;
	}> = [];
	await sp.route("**/api/student/attempts/*/media", async (route) => {
		const req = route.request();
		if (req.method() !== "POST") return route.continue();
		const headers = req.headers();
		const fileName = decodeURIComponent(headers["x-file-name"] ?? "");
		const contentType = headers["content-type"] ?? "";
		activePosts += 1;
		postLog.push({ fileName, contentType, inFlightAtStart: activePosts });
		postEvents.push(`start:${fileName}`);
		try {
			if (fileName === "part1.mp3") {
				await new Promise((r) => setTimeout(r, 800));
			}
			const response = await route.fetch();
			postEvents.push(`end:${fileName}`);
			await route.fulfill({ response });
		} finally {
			activePosts -= 1;
		}
	});

	await sp.getByTestId("media-dropzone-input").setInputFiles([
		{
			name: "part1.mp3",
			mimeType: "audio/mpeg",
			buffer: SPEAKING_SAMPLE,
		},
		{
			name: "part2.mp4",
			mimeType: "video/mp4",
			buffer: Buffer.from(buildMinimalVideoMp4WithAacBytes()),
		},
		{
			name: "part3.mp3",
			mimeType: "audio/mpeg",
			buffer: SPEAKING_SAMPLE,
		},
	]);

	const mediaItems = sp.getByTestId("speaking-media-item");
	await expect(mediaItems).toHaveCount(3, { timeout: 30_000 });
	await expect(sp.getByTestId("speaking-upload-item")).toHaveCount(0);

	expect(postLog.map((p) => p.fileName)).toEqual([
		"part1.mp3",
		"part2.m4a",
		"part3.mp3",
	]);
	expect(postLog.every((p) => p.inFlightAtStart === 1)).toBe(true);
	expect(postLog.every((p) => p.contentType.startsWith("audio/"))).toBe(true);
	expect(postEvents).toEqual([
		"start:part1.mp3",
		"end:part1.mp3",
		"start:part2.m4a",
		"end:part2.m4a",
		"start:part3.mp3",
		"end:part3.mp3",
	]);

	await expect(mediaItems.nth(0)).toHaveAttribute("data-index", "1");
	await expect(mediaItems.nth(0).getByTestId("speaking-media-name")).toHaveText(
		"part1.mp3",
	);
	await expect(mediaItems.nth(1)).toHaveAttribute("data-index", "2");
	await expect(mediaItems.nth(1).getByTestId("speaking-media-name")).toHaveText(
		"part2.m4a",
	);
	await expect(
		mediaItems.nth(1).getByTestId("speaking-extracted-hint"),
	).toBeVisible();
	await expect(mediaItems.nth(2)).toHaveAttribute("data-index", "3");
	await expect(mediaItems.nth(2).getByTestId("speaking-media-name")).toHaveText(
		"part3.mp3",
	);

	await expect(sp.getByTestId("speaking-file-counter")).toContainText(
		"3/10 file · ",
	);
	await expect(sp.getByTestId("navigator-progress")).toContainText(
		"Đã tải file bài nói (3/10)",
	);
	await expect(sp.getByTestId("media-dropzone-input")).toHaveCount(1);
	await expect(sp.locator('[data-slot="media-dropzone"]')).toContainText(
		"Thêm file",
	);

	await sp.unroute("**/api/student/attempts/*/media");
	await sc.close();
});

test("E2E-02: multi-round append up to 10/10, hide dropzone, window drop guard, delete middle & re-index", async ({
	browser,
}) => {
	test.setTimeout(90_000);
	const sc = await browser.newContext();
	const sp = await sc.newPage();
	await signInStudent(sp);
	await openPaper(sp, titleE2e02);

	const makeMp3Inputs = (names: string[]) =>
		names.map((name) => ({
			name,
			mimeType: "audio/mpeg",
			buffer: SPEAKING_SAMPLE,
		}));

	await sp
		.getByTestId("media-dropzone-input")
		.setInputFiles(makeMp3Inputs(["f1.mp3", "f2.mp3", "f3.mp3"]));
	await expect(sp.getByTestId("speaking-media-item")).toHaveCount(3);
	await expect(sp.getByTestId("speaking-file-counter")).toContainText(
		"3/10 file",
	);

	await sp
		.getByTestId("media-dropzone-input")
		.setInputFiles(makeMp3Inputs(["f4.mp3", "f5.mp3", "f6.mp3", "f7.mp3"]));
	await expect(sp.getByTestId("speaking-media-item")).toHaveCount(7);
	await expect(sp.getByTestId("speaking-file-counter")).toContainText(
		"7/10 file",
	);

	await sp
		.getByTestId("media-dropzone-input")
		.setInputFiles(makeMp3Inputs(["f8.mp3", "f9.mp3", "f10.mp3"]));
	await expect(sp.getByTestId("speaking-media-item")).toHaveCount(10);
	await expect(sp.getByTestId("speaking-file-counter")).toContainText(
		"10/10 file",
	);

	await expect(sp.getByTestId("media-dropzone-input")).toHaveCount(0);
	await expect(sp.getByTestId("speaking-max-files-notice")).toContainText(
		"Đã đạt tối đa 10 file",
	);

	// Kéo-thả file ra ngoài dropzone ở mốc 10/10 không điều hướng trang và hiện cảnh báo destructive.
	const urlBeforeWindowDrop = sp.url();
	await sp.evaluate((b64) => {
		const binary = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
		const dt = new DataTransfer();
		dt.items.add(new File([binary], "outside.mp3", { type: "audio/mpeg" }));
		const over = new Event("dragover", { bubbles: true, cancelable: true });
		Object.defineProperty(over, "dataTransfer", { value: dt });
		window.dispatchEvent(over);
		const drop = new Event("drop", { bubbles: true, cancelable: true });
		Object.defineProperty(drop, "dataTransfer", { value: dt });
		window.dispatchEvent(drop);
	}, SPEAKING_SAMPLE.toString("base64"));

	expect(sp.url()).toBe(urlBeforeWindowDrop);
	const notice = sp.getByTestId("speaking-batch-notice");
	await expect(notice).toBeVisible();
	await expect(notice).toHaveAttribute("data-tone", "destructive");
	await expect(notice).toContainText("Đã đạt tối đa 10 file");

	// Xoá File 5 (f5.mp3) ở giữa danh sách
	const mediaItems = sp.getByTestId("speaking-media-item");
	await mediaItems.nth(4).getByTestId("speaking-delete-btn").click();
	const deleteDialog = sp.getByRole("alertdialog", {
		name: "Xoá file bài nói?",
	});
	await expect(deleteDialog).toContainText("f5.mp3");
	await expect(deleteDialog).toContainText(
		"9 file bài nói còn lại vẫn được giữ nguyên",
	);
	await deleteDialog.getByRole("button", { name: "Xoá" }).click();

	await expect(mediaItems).toHaveCount(9);
	for (let i = 0; i < 9; i += 1) {
		await expect(mediaItems.nth(i)).toHaveAttribute(
			"data-index",
			String(i + 1),
		);
	}
	await expect(mediaItems.nth(4).getByTestId("speaking-media-name")).toHaveText(
		"f6.mp3",
	);
	await expect(sp.getByTestId("media-dropzone-input")).toHaveCount(1);
	await expect(sp.locator('[data-slot="media-dropzone"]')).toContainText(
		"Còn thêm được 1/10 file",
	);

	// Bổ sung 1 file (f11.mp3) lên lại 10/10
	await sp
		.getByTestId("media-dropzone-input")
		.setInputFiles(makeMp3Inputs(["f11.mp3"]));
	await expect(mediaItems).toHaveCount(10);
	await expect(mediaItems.nth(9).getByTestId("speaking-media-name")).toHaveText(
		"f11.mp3",
	);
	await expect(sp.getByTestId("speaking-file-counter")).toContainText(
		"10/10 file",
	);

	await sc.close();
});

test("E2E-03: partial acceptance (>10 files), mixed valid/invalid/duplicate batch, same-name distinct files, and error cards don't consume slots", async ({
	browser,
}) => {
	test.setTimeout(120_000);
	const sc = await browser.newContext();
	const sp = await sc.newPage();
	await signInStudent(sp);

	// (a) 0/10: chọn 1 file lỗi -> speaking-batch-notice gọn; sau đó chọn 12 file -> nhận 10 đầu, bỏ 2 dư
	await openPaper(sp, titleE2e03a);
	await sp.getByTestId("media-dropzone-input").setInputFiles({
		name: "not-audio.pdf",
		mimeType: "application/pdf",
		buffer: Buffer.from("%PDF-1.4 invalid"),
	});
	const noticeA1 = sp.getByTestId("speaking-batch-notice");
	await expect(noticeA1).toBeVisible();
	await expect(noticeA1).toHaveAttribute("data-tone", "destructive");
	await expect(noticeA1).toContainText("Định dạng không hỗ trợ");
	await expect(sp.getByTestId("speaking-upload-item")).toHaveCount(0);

	const twelveFiles = Array.from({ length: 12 }, (_, idx) => ({
		name: `s${String(idx + 1).padStart(2, "0")}.mp3`,
		mimeType: "audio/mpeg",
		buffer: SPEAKING_SAMPLE,
	}));
	await sp.getByTestId("media-dropzone-input").setInputFiles(twelveFiles);

	const itemsA = sp.getByTestId("speaking-media-item");
	await expect(itemsA).toHaveCount(10, { timeout: 30_000 });
	await expect(itemsA.nth(0).getByTestId("speaking-media-name")).toHaveText(
		"s01.mp3",
	);
	await expect(itemsA.nth(9).getByTestId("speaking-media-name")).toHaveText(
		"s10.mp3",
	);
	const noticeA2 = sp.getByTestId("speaking-batch-notice");
	await expect(noticeA2).toBeVisible();
	await expect(noticeA2).toHaveAttribute("data-tone", "warn");
	await expect(noticeA2).toContainText("10");
	await expect(noticeA2).toContainText("2");
	await expect(noticeA2).toContainText("s11.mp3");
	await expect(noticeA2).toContainText("s12.mp3");

	// (b) 8/10: batch hỗn hợp [p9.mp3, bad.pdf, empty.mp3, p9.mp3 (trùng), p10.mp3]
	await sp.goto(STUDENT_BASE_URL);
	await openPaper(sp, titleE2e03b);
	const eightFiles = Array.from({ length: 8 }, (_, idx) => ({
		name: `p${idx + 1}.mp3`,
		mimeType: "audio/mpeg",
		buffer: SPEAKING_SAMPLE,
	}));
	await sp.getByTestId("media-dropzone-input").setInputFiles(eightFiles);
	await expect(sp.getByTestId("speaking-media-item")).toHaveCount(8, {
		timeout: 30_000,
	});

	await dropMediaFiles(sp, [
		{
			name: "p9.mp3",
			type: "audio/mpeg",
			bytes: SPEAKING_SAMPLE,
			lastModified: 1_700_000_009_000,
		},
		{
			name: "bad.pdf",
			type: "application/pdf",
			bytes: Buffer.from("%PDF-1.4"),
			lastModified: 1_700_000_010_000,
		},
		{
			name: "empty.mp3",
			type: "audio/mpeg",
			bytes: new Uint8Array(0),
			lastModified: 1_700_000_011_000,
		},
		{
			name: "p9.mp3",
			type: "audio/mpeg",
			bytes: SPEAKING_SAMPLE,
			lastModified: 1_700_000_009_000,
		},
		{
			name: "p10.mp3",
			type: "audio/mpeg",
			bytes: SPEAKING_SAMPLE,
			lastModified: 1_700_000_012_000,
		},
	]);

	await expect(sp.getByTestId("speaking-media-item")).toHaveCount(10, {
		timeout: 30_000,
	});
	await expect(
		sp
			.getByTestId("speaking-media-item")
			.nth(8)
			.getByTestId("speaking-media-name"),
	).toHaveText("p9.mp3");
	await expect(
		sp
			.getByTestId("speaking-media-item")
			.nth(9)
			.getByTestId("speaking-media-name"),
	).toHaveText("p10.mp3");
	const errorsB = sp.getByTestId("speaking-upload-error");
	await expect(errorsB).toHaveCount(2);
	await expect(errorsB.nth(0)).toHaveAttribute("data-retryable", "false");
	await expect(errorsB.nth(1)).toHaveAttribute("data-retryable", "false");
	await expect(sp.getByTestId("speaking-upload-queue")).toContainText(
		"Định dạng không hỗ trợ",
	);
	await expect(sp.getByTestId("speaking-upload-queue")).toContainText(
		"File rỗng",
	);
	const noticeB = sp.getByTestId("speaking-batch-notice");
	await expect(noticeB).toHaveAttribute("data-tone", "warn");
	await expect(noticeB).toContainText("file trùng");

	// (c) 2 file cùng tên New Recording.mp3 khác size / lastModified -> cả 2 được nhận
	await sp.goto(STUDENT_BASE_URL);
	await openPaper(sp, titleE2e03c);
	await dropMediaFiles(sp, [
		{
			name: "New Recording.mp3",
			type: "audio/mpeg",
			bytes: SPEAKING_SAMPLE,
			lastModified: 1_700_000_001_000,
		},
		{
			name: "New Recording.mp3",
			type: "audio/mpeg",
			bytes: Buffer.concat([SPEAKING_SAMPLE, Buffer.alloc(16)]),
			lastModified: 1_700_000_002_000,
		},
	]);
	await expect(sp.getByTestId("speaking-media-item")).toHaveCount(2);
	await expect(sp.getByTestId("speaking-media-name")).toHaveText([
		"New Recording.mp3",
		"New Recording.mp3",
	]);

	// (d) 9/10 + 1 thẻ lỗi không chiếm slot -> vẫn thêm s10.mp3 lên 10/10, nút Thử lại bị disabled
	await sp.goto(STUDENT_BASE_URL);
	await openPaper(sp, titleE2e03d);
	const nineFiles = Array.from({ length: 9 }, (_, idx) => ({
		name: `d${idx + 1}.mp3`,
		mimeType: "audio/mpeg",
		buffer: SPEAKING_SAMPLE,
	}));
	await sp.getByTestId("media-dropzone-input").setInputFiles(nineFiles);
	await expect(sp.getByTestId("speaking-media-item")).toHaveCount(9, {
		timeout: 30_000,
	});

	await sp.route("**/api/student/attempts/*/media", async (route) => {
		const req = route.request();
		if (req.method() !== "POST") return route.continue();
		const fileName = decodeURIComponent(req.headers()["x-file-name"] ?? "");
		if (fileName === "err-retry.mp3") {
			return route.fulfill({
				status: 500,
				contentType: "application/json",
				body: JSON.stringify({ error: "injected failure" }),
			});
		}
		return route.continue();
	});

	await sp.getByTestId("media-dropzone-input").setInputFiles({
		name: "err-retry.mp3",
		mimeType: "audio/mpeg",
		buffer: SPEAKING_SAMPLE,
	});
	await expect(sp.getByTestId("speaking-upload-error")).toHaveAttribute(
		"data-retryable",
		"true",
	);

	await sp.unroute("**/api/student/attempts/*/media");
	await sp.getByTestId("media-dropzone-input").setInputFiles({
		name: "s10.mp3",
		mimeType: "audio/mpeg",
		buffer: SPEAKING_SAMPLE,
	});
	await expect(sp.getByTestId("speaking-media-item")).toHaveCount(10);
	const retryBtn = sp.getByTestId("speaking-retry-btn");
	await expect(retryBtn).toBeDisabled();
	await expect(sp.getByTestId("speaking-upload-queue")).toContainText(
		"Đã đạt tối đa 10 file — xoá bớt file để thử lại.",
	);

	await sc.close();
});

test("E2E-04: batch error isolation, submit warning dialog with failed card, per-item retry, cancel & uploadBlocker leave", async ({
	browser,
}) => {
	test.setTimeout(90_000);
	const sc = await browser.newContext();
	const sp = await sc.newPage();
	await signInStudent(sp);
	await openPaper(sp, titleE2e04);

	await sp.route("**/api/student/attempts/*/media", async (route) => {
		const req = route.request();
		if (req.method() !== "POST") return route.continue();
		const fileName = decodeURIComponent(req.headers()["x-file-name"] ?? "");
		if (fileName === "b-fail.mp3") {
			return route.fulfill({
				status: 500,
				contentType: "application/json",
				body: JSON.stringify({ error: "injected failure" }),
			});
		}
		return route.continue();
	});

	await sp.getByTestId("media-dropzone-input").setInputFiles([
		{ name: "a.mp3", mimeType: "audio/mpeg", buffer: SPEAKING_SAMPLE },
		{ name: "b-fail.mp3", mimeType: "audio/mpeg", buffer: SPEAKING_SAMPLE },
		{ name: "c.mp3", mimeType: "audio/mpeg", buffer: SPEAKING_SAMPLE },
	]);

	const items = sp.getByTestId("speaking-media-item");
	await expect(items).toHaveCount(2);
	await expect(sp.getByTestId("speaking-media-name")).toHaveText([
		"a.mp3",
		"c.mp3",
	]);
	const errorCard = sp.getByTestId("speaking-upload-error");
	await expect(errorCard).toHaveCount(1);
	await expect(errorCard).toHaveAttribute("data-retryable", "true");

	// Cảnh báo nộp khi còn thẻ lỗi + đã có file lưu
	await sp.getByRole("button", { name: "Nộp bài" }).click();
	const submitWarnDialog = sp.getByRole("alertdialog", {
		name: "Một số file chưa được tải lên",
	});
	await expect(submitWarnDialog).toBeVisible();
	await expect(submitWarnDialog).toContainText("2 file bài nói");
	await expect(submitWarnDialog).toContainText("1 file bị lỗi");
	await submitWarnDialog.getByRole("button", { name: "Quay lại" }).click();
	await expect(submitWarnDialog).toHaveCount(0);

	// Gỡ route lỗi → Thử lại b-fail.mp3 → lưu ở vị trí cuối (File 3)
	await sp.unroute("**/api/student/attempts/*/media");
	await sp.getByTestId("speaking-retry-btn").click();
	await expect(items).toHaveCount(3);
	await expect(items.nth(2)).toHaveAttribute("data-index", "3");
	await expect(items.nth(2).getByTestId("speaking-media-name")).toHaveText(
		"b-fail.mp3",
	);

	// Giữ chậm upload d.mp3 → bấm Thoát → Ở lại → Hủy d.mp3
	let releaseD: () => void = () => undefined;
	const heldD = new Promise<void>((resolve) => {
		releaseD = resolve;
	});
	const pendingD: Promise<void>[] = [];
	await sp.route("**/api/student/attempts/*/media", async (route) => {
		if (route.request().method() !== "POST") return route.continue();
		const settled = (async () => {
			await heldD;
			await route.abort().catch(() => undefined);
		})();
		pendingD.push(settled);
		await settled;
	});

	await sp.getByTestId("media-dropzone-input").setInputFiles({
		name: "d.mp3",
		mimeType: "audio/mpeg",
		buffer: SPEAKING_SAMPLE,
	});
	await expect(
		sp.locator(
			'[data-testid="speaking-upload-item"][data-upload-stage="uploading"]',
		),
	).toBeVisible();

	await sp.getByRole("link", { name: "Danh sách bài tập" }).click();
	const leaveDialog = sp.getByRole("alertdialog", {
		name: "Đang tải file bài nói",
	});
	await expect(leaveDialog).toBeVisible();
	await expect(leaveDialog).toContainText(
		"Các file đã tải lên xong vẫn được giữ lại",
	);
	await leaveDialog.getByRole("button", { name: "Ở lại" }).click();
	await expect(leaveDialog).toHaveCount(0);

	await sp.getByTestId("speaking-cancel-btn").click();
	await expect(sp.getByTestId("speaking-upload-item")).toHaveCount(0);
	await expect(items).toHaveCount(3);
	releaseD();
	await Promise.all(pendingD);
	await sp.unroute("**/api/student/attempts/*/media");

	// Giữ chậm e.mp3 → bấm Thoát → Rời trang → quay lại vẫn giữ đủ 3 file đã lưu
	let releaseE: () => void = () => undefined;
	const heldE = new Promise<void>((resolve) => {
		releaseE = resolve;
	});
	const pendingE: Promise<void>[] = [];
	await sp.route("**/api/student/attempts/*/media", async (route) => {
		if (route.request().method() !== "POST") return route.continue();
		const settled = (async () => {
			await heldE;
			await route.abort().catch(() => undefined);
		})();
		pendingE.push(settled);
		await settled;
	});

	await sp.getByTestId("media-dropzone-input").setInputFiles({
		name: "e.mp3",
		mimeType: "audio/mpeg",
		buffer: SPEAKING_SAMPLE,
	});
	await expect(
		sp.locator(
			'[data-testid="speaking-upload-item"][data-upload-stage="uploading"]',
		),
	).toBeVisible();

	await sp.getByRole("link", { name: "Danh sách bài tập" }).click();
	const leaveDialog2 = sp.getByRole("alertdialog", {
		name: "Đang tải file bài nói",
	});
	await expect(leaveDialog2).toBeVisible();
	await leaveDialog2.getByRole("button", { name: "Rời trang" }).click();
	await expect(sp).not.toHaveURL(/\/learn\/quizzes\//);
	await expect(sp.getByTestId("speaking-media-item")).toHaveCount(0);

	releaseE();
	await Promise.all(pendingE);
	await sp.unroute("**/api/student/attempts/*/media");

	if (!new RegExp(`^${STUDENT_BASE_URL}/?$`).test(sp.url())) {
		await sp.goto(STUDENT_BASE_URL);
	}
	await openPaper(sp, titleE2e04);
	await expect(sp.getByTestId("speaking-media-item")).toHaveCount(3);
	await expect(sp.getByTestId("speaking-media-name")).toHaveText([
		"a.mp3",
		"c.mp3",
		"b-fail.mp3",
	]);

	await sc.close();
});

test("E2E-05: F5 reload preserves order, cross-playback exclusive, 409 freeze after submit, Summary download with org header, BR-001 & Practice mode", async ({
	browser,
}) => {
	test.setTimeout(120_000);
	const sc = await browser.newContext();
	const sp = await sc.newPage();
	sp.on("dialog", (dialog) => void dialog.accept());

	const capturedGets = captureJsonGets(sp, "/api/student/");
	await signInStudent(sp);
	await openPaper(sp, titleE2e05);

	await sp.getByTestId("media-dropzone-input").setInputFiles([
		{ name: "1-alpha.mp3", mimeType: "audio/mpeg", buffer: SPEAKING_SAMPLE },
		{ name: "2-beta.mp3", mimeType: "audio/mpeg", buffer: SPEAKING_SAMPLE },
		{ name: "3-gamma.mp3", mimeType: "audio/mpeg", buffer: SPEAKING_SAMPLE },
	]);
	const items = sp.getByTestId("speaking-media-item");
	await expect(items).toHaveCount(3);

	// F5 reload giữ nguyên thứ tự và lazy load audio
	await sp.reload();
	await expect(items).toHaveCount(3);
	await expect(sp.getByTestId("speaking-media-name")).toHaveText([
		"1-alpha.mp3",
		"2-beta.mp3",
		"3-gamma.mp3",
	]);
	await expect(sp.locator("audio")).toHaveCount(0);

	await items
		.nth(0)
		.getByRole("button", { name: /Nghe lại bài nói/ })
		.click();
	const audio0 = items.nth(0).locator('audio[src^="blob:"]');
	await expect(audio0).toBeAttached();
	await audio0.evaluate(async (el) => {
		const audio = el as HTMLAudioElement;
		audio.loop = true;
		audio.muted = true;
		await audio.play();
	});

	await items
		.nth(1)
		.getByRole("button", { name: /Nghe lại bài nói/ })
		.click();
	const audio1 = items.nth(1).locator('audio[src^="blob:"]');
	await expect(audio1).toBeAttached();
	await audio1.evaluate(async (el) => {
		const audio = el as HTMLAudioElement;
		audio.loop = true;
		audio.muted = true;
		await audio.play();
	});

	expect(await audio0.evaluate((el) => (el as HTMLAudioElement).paused)).toBe(
		true,
	);

	await confirmCompleteSubmit(sp);
	await expect(sp).toHaveURL(/\/learn\/quizzes\/attempt\//, {
		timeout: 30_000,
	});
	e2e05AttemptId = new URL(sp.url()).pathname.split("/").pop() ?? "";
	expect(e2e05AttemptId).not.toBe("");

	// Đóng băng hoàn toàn sau submit: POST / DELETE trả 409 ATTEMPT_SUBMITTED
	const postAfterSubmit = await sp.request.post(
		`${API_ORIGIN}/api/student/attempts/${e2e05AttemptId}/media`,
		{
			headers: {
				Origin: LMS_ORIGIN,
				"x-student-org-id": seededOrgId,
				"Content-Type": "audio/mpeg",
				"X-File-Name": "blocked.mp3",
			},
			data: SPEAKING_SAMPLE,
		},
	);
	expect(postAfterSubmit.status()).toBe(409);
	expect(await postAfterSubmit.json()).toMatchObject({
		code: "ATTEMPT_SUBMITTED",
	});

	const deleteAfterSubmit = await sp.request.delete(
		`${API_ORIGIN}/api/student/attempts/${e2e05AttemptId}/media/fake-id`,
		{
			headers: {
				Origin: LMS_ORIGIN,
				"x-student-org-id": seededOrgId,
			},
		},
	);
	expect(deleteAfterSubmit.status()).toBe(409);
	expect(await deleteAfterSubmit.json()).toMatchObject({
		code: "ATTEMPT_SUBMITTED",
	});

	// Summary checks
	await expect(sp.getByTestId("attempt-speaking-summary-meta")).toContainText(
		"3 file · Tổng",
	);
	const summaryItems = sp.getByTestId("attempt-speaking-media-item");
	await expect(summaryItems).toHaveCount(3);
	await expect(sp.getByTestId("speaking-media-name")).toHaveText([
		"1-alpha.mp3",
		"2-beta.mp3",
		"3-gamma.mp3",
	]);
	await expect(sp.getByRole("button", { name: "Thêm file" })).toHaveCount(0);
	await expect(sp.getByTestId("speaking-delete-btn")).toHaveCount(0);

	// Nút Tải về File 2 gửi header x-student-org-id và tải về 2-beta.mp3
	const downloadOrgHeaders: Array<string | undefined> = [];
	sp.on("request", (req) => {
		if (
			req.method() === "GET" &&
			req.url().includes(`/api/student/attempts/${e2e05AttemptId}/media/`)
		) {
			downloadOrgHeaders.push(req.headers()["x-student-org-id"]);
		}
	});
	const [download] = await Promise.all([
		sp.waitForEvent("download"),
		summaryItems.nth(1).getByTestId("attempt-speaking-download-btn").click(),
	]);
	expect(download.suggestedFilename()).toBe("2-beta.mp3");
	expect(downloadOrgHeaders.some((h) => h === seededOrgId)).toBe(true);

	// BR-001: gọi detail?includeRefs=1&mediaV=2 và kiểm tra toàn bộ GET JSON + DOM không rò rỉ AI/25 MB
	const detailRes = await sp.request.get(
		`${API_ORIGIN}/api/student/attempts/${e2e05AttemptId}/detail?includeRefs=1&mediaV=2`,
		{ headers: { "x-student-org-id": seededOrgId } },
	);
	expect(detailRes.status()).toBe(200);
	const detailJson = (await detailRes.json()) as unknown;

	const allKeys = new Set<string>();
	for (const entry of capturedGets) {
		collectKeys(entry.json, allKeys);
	}
	collectKeys(detailJson, allKeys);
	for (const forbiddenKey of [
		"speakingAnalysis",
		"transcript",
		"skippedFiles",
		"fileResultsJson",
		"mediaKey",
	]) {
		expect(allKeys.has(forbiddenKey)).toBe(false);
	}
	const summaryDomText = (await sp.locator("body").textContent()) ?? "";
	expect(summaryDomText).not.toContain("25 MB");
	expect(summaryDomText).not.toContain(EXPECTED_FAKE_TRANSCRIPT);

	// Practice Mode: kiểm intro Phương án A, upload 2 file & nộp
	await sp.goto(`${STUDENT_BASE_URL}/practice/speaking`);
	await sp
		.getByTestId("practice-test-card")
		.filter({ hasText: practiceSpeakingTitle })
		.click();
	const introScreen = sp.getByTestId("practice-intro-screen");
	await expect(introScreen).toBeVisible();
	const introText = (await introScreen.textContent()) ?? "";
	expect(introText).toContain("tối đa 10 file");
	expect(introText).toContain("50 MB/file");
	expect(introText).toContain("200 MB/file");
	expect(introText).not.toMatch(/\b1 file\b/i);
	expect(introText).not.toMatch(/25\s*MB/i);

	await sp.getByTestId("practice-start-btn").click();
	await expect(sp.getByTestId("navigator-progress")).toBeVisible();
	await sp.getByTestId("media-dropzone-input").setInputFiles([
		{ name: "prac1.mp3", mimeType: "audio/mpeg", buffer: SPEAKING_SAMPLE },
		{ name: "prac2.mp3", mimeType: "audio/mpeg", buffer: SPEAKING_SAMPLE },
	]);
	await expect(sp.getByTestId("speaking-media-item")).toHaveCount(2);
	await confirmCompleteSubmit(sp);
	await expect(sp).toHaveURL(/\/learn\/quizzes\/attempt\//, {
		timeout: 30_000,
	});
	await expect(sp.getByTestId("attempt-speaking-summary-meta")).toContainText(
		"2 file · Tổng",
	);
	await expect(sp.getByTestId("speaking-media-name")).toHaveText([
		"prac1.mp3",
		"prac2.mp3",
	]);

	await sc.close();
});

test("E2E-06: teacher Sticky Audio Dock, blob cache, GradeForm stability, Audio Feedback cross-pause, [File 1..3] transcript & domPointToOffset, Copy & BR-002", async () => {
	test.setTimeout(120_000);
	expect(e2e05AttemptId).not.toBe("");

	const mediaGetUrls: string[] = [];
	const onRequest = (req: { method: () => string; url: () => string }) => {
		if (
			req.method() === "GET" &&
			req.url().includes(`/api/grading/${e2e05AttemptId}/media/`)
		) {
			mediaGetUrls.push(req.url());
		}
	};
	teacherPage.on("request", onRequest);

	await teacherPage.setViewportSize({ width: 1440, height: 900 });
	try {
		await teacherPage.goto(`${TEACHER_BASE_URL}/grading/${e2e05AttemptId}`);
		const panel = teacherPage.getByTestId("speaking-transcript-panel");
		await expect(panel).toHaveAttribute("data-status", "ready", {
			timeout: 30_000,
		});

		// Lazy fetch: 0 GET media khi mở trang, không autoplay
		expect(mediaGetUrls).toHaveLength(0);
		await expect(
			teacherPage.locator("audio[autoplay], video[autoplay]"),
		).toHaveCount(0);

		const dock = teacherPage.getByTestId("submission-media-container");
		const dockBox = await dock.boundingBox();
		expect(dockBox).not.toBeNull();
		expect((dockBox?.height ?? 999) <= 190).toBe(true);

		// Nghe File 1 (1 GET), sang File 2 (2 GET), quay lại File 1 dùng blob cache (vẫn 2 GET)
		await dock.getByRole("button", { name: /Nghe bài nói/ }).click();
		const dockAudio1 = dock.locator('audio[src^="blob:"]');
		await expect(dockAudio1).toBeAttached();
		expect(mediaGetUrls).toHaveLength(1);
		expect(
			await dockAudio1.evaluate((el) => (el as HTMLAudioElement).paused),
		).toBe(true);

		const tabs = dock.getByTestId("submission-media-tab");
		await tabs.nth(1).click();
		await dock.getByRole("button", { name: /Nghe bài nói/ }).click();
		await expect(dock.locator('audio[src^="blob:"]')).toBeAttached();
		expect(mediaGetUrls).toHaveLength(2);

		await tabs.nth(0).click();
		await expect(dock.locator('audio[src^="blob:"]')).toBeAttached();
		expect(mediaGetUrls).toHaveLength(2);

		// GradeForm stability khi chuyển tab & bật danh sách tất cả file
		const draftFeedback = "Nhận xét đang gõ dở cho bài nói nhiều file.";
		await teacherPage.locator("#grade-feedback").fill(draftFeedback);
		await setBand(teacherPage, "Fluency & Coherence", "7");

		await tabs.nth(1).click();
		await tabs.nth(2).click();
		await teacherPage.getByTestId("submission-media-list-toggle").click();
		await expect(
			teacherPage.getByTestId("submission-media-all-list").locator("li"),
		).toHaveCount(3);
		await expect(teacherPage.locator("#grade-feedback")).toHaveValue(
			draftFeedback,
		);
		await expect(teacherPage.getByLabel("Fluency & Coherence")).toHaveValue(
			"7",
		);

		// Cross-playback với Audio Feedback (#1295)
		await tabs.nth(0).click();
		const activeDockAudio = dock.locator('audio[src^="blob:"]');
		await activeDockAudio.evaluate(async (el) => {
			const audio = el as HTMLAudioElement;
			audio.loop = true;
			audio.muted = true;
			await audio.play();
		});
		await recordAudioFeedback(teacherPage);
		const fbAudio = teacherPage.getByTestId("audio-feedback-player");
		await expect(fbAudio).toHaveAttribute("src", /^blob:/);
		await fbAudio.evaluate(async (el) => {
			const audio = el as HTMLAudioElement;
			audio.loop = true;
			audio.muted = true;
			await audio.play();
		});
		expect(
			await activeDockAudio.evaluate((el) => (el as HTMLAudioElement).paused),
		).toBe(true);

		await activeDockAudio.evaluate(async (el) => {
			const audio = el as HTMLAudioElement;
			await audio.play();
		});
		expect(
			await fbAudio.evaluate((el) => (el as HTMLAudioElement).paused),
		).toBe(true);
		await activeDockAudio.evaluate((el) => (el as HTMLAudioElement).pause());

		// SpeakingTranscriptPanel: 3 section & bấm Nghe File 3 chuyển Sticky Dock sang File 3/3
		const fileSections = panel.getByTestId("speaking-transcript-file-section");
		await expect(fileSections).toHaveCount(3);
		await fileSections
			.nth(2)
			.getByTestId("speaking-transcript-play-file-btn")
			.click();
		await expect(dock.getByTestId("submission-media-meta")).toContainText(
			"File 3/3",
		);
		await expect(tabs.nth(2)).toHaveAttribute("aria-pressed", "true");

		// Bôi đen "go" trong File 2 -> lưu ghi chú giáo viên -> kiểm badge File 2 và offset chính xác
		const body = panel.getByTestId("speaking-transcript-body");
		await body.evaluate((container) => {
			const sec2 = container.querySelector(
				'[data-testid="speaking-transcript-file-section"][data-file-index="2"]',
			);
			if (!sec2) throw new Error("missing section 2");
			const walker = document.createTreeWalker(sec2, NodeFilter.SHOW_TEXT);
			let node: Node | null = walker.nextNode();
			while (node) {
				const parentEl = node.parentElement;
				if (!parentEl?.closest('[data-transcript-chrome="true"]')) {
					const txt = node.textContent ?? "";
					const idx = txt.indexOf("go");
					if (idx >= 0) {
						const range = document.createRange();
						range.setStart(node, idx);
						range.setEnd(node, idx + "go".length);
						const sel = window.getSelection();
						sel?.removeAllRanges();
						sel?.addRange(range);
						container.dispatchEvent(
							new MouseEvent("mouseup", { bubbles: true }),
						);
						return;
					}
				}
				node = walker.nextNode();
			}
			throw new Error("word 'go' not found in File 2 transcript");
		});

		await panel.getByTestId("speaking-transcript-add-highlight-btn").click();
		const hlForm = panel.getByTestId("speaking-transcript-highlight-form");
		await hlForm.getByLabel(/Cách sửa/).fill("going (GV File 2)");
		await hlForm.getByLabel(/Giải thích/).fill("enjoy + V-ing ở đoạn File 2.");
		await panel.getByTestId("speaking-transcript-form-save-btn").click();

		const teacherCard = panel
			.getByTestId("speaking-grammar-card")
			.filter({ hasText: "going (GV File 2)" });
		await expect(teacherCard).toBeVisible();
		await expect(
			teacherCard.getByTestId("speaking-item-file-badge"),
		).toHaveText("File 2");

		const gradingGet = await teacherPage.request.get(
			`${API_ORIGIN}/api/grading/${e2e05AttemptId}?mediaV=2`,
		);
		expect(gradingGet.status()).toBe(200);
		const gradingJson = (await gradingGet.json()) as {
			speakingAnalysis?: {
				transcript: string;
				grammarIssues: Array<{
					quote: string;
					start: number | null;
					end: number | null;
					correction: string;
					source: string;
				}>;
			} | null;
		};
		const savedIssue = gradingJson.speakingAnalysis?.grammarIssues.find(
			(g) => g.correction === "going (GV File 2)",
		);
		expect(savedIssue).toBeDefined();
		expect(savedIssue?.quote).toBe("go");
		if (
			savedIssue?.start !== null &&
			savedIssue?.start !== undefined &&
			savedIssue?.end !== null &&
			savedIssue?.end !== undefined
		) {
			expect(
				gradingJson.speakingAnalysis?.transcript.slice(
					savedIssue.start,
					savedIssue.end,
				),
			).toBe("go");
		}

		// Bôi đen xuyên File 1 -> File 2 bị chặn
		await body.evaluate((container) => {
			const sec1 = container.querySelector(
				'[data-testid="speaking-transcript-file-section"][data-file-index="1"]',
			);
			const sec2 = container.querySelector(
				'[data-testid="speaking-transcript-file-section"][data-file-index="2"]',
			);
			if (!sec1 || !sec2) throw new Error("missing sections 1 or 2");
			const firstText = (sec: Element) => {
				const w = document.createTreeWalker(sec, NodeFilter.SHOW_TEXT);
				let n = w.nextNode();
				while (n) {
					if (
						!n.parentElement?.closest('[data-transcript-chrome="true"]') &&
						(n.textContent ?? "").trim().length > 0
					) {
						return n;
					}
					n = w.nextNode();
				}
				return null;
			};
			const n1 = firstText(sec1);
			const n2 = firstText(sec2);
			if (!n1 || !n2) throw new Error("missing text nodes across sections");
			const range = document.createRange();
			range.setStart(n1, 0);
			range.setEnd(n2, 1);
			const sel = window.getSelection();
			sel?.removeAllRanges();
			sel?.addRange(range);
			container.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
		});
		await expect(
			panel.getByText(
				"Vui lòng chỉ bôi đen văn bản trong cùng một file bài nói.",
			),
		).toBeVisible();
		await expect(
			panel.getByTestId("speaking-transcript-add-highlight-btn"),
		).toBeDisabled();

		// Sao chép transcript phân đoạn theo từng file
		await panel.getByTestId("speaking-transcript-copy-btn").click();
		await expect(
			panel.getByTestId("speaking-transcript-copy-btn"),
		).toContainText("Đã sao chép");
		const copiedText = await teacherPage.evaluate(() =>
			navigator.clipboard.readText(),
		);
		expect(copiedText).toContain("[File 1: 1-alpha.mp3]");
		expect(copiedText).toContain("[File 2: 2-beta.mp3]");
		expect(copiedText).toContain("[File 3: 3-gamma.mp3]");

		// Chốt điểm -> BR-002 read-only & API trả 409 SPEAKING_ANALYSIS_LOCKED
		await setBand(teacherPage, "Lexical Resource", "7");
		await setBand(teacherPage, "Grammatical Range & Accuracy", "6.5");
		await setBand(teacherPage, "Pronunciation", "7");
		await teacherPage.getByTestId("publish-grade").click();
		await teacherPage.getByTestId("confirm-publish-grade").click();
		await expect(teacherPage.getByTestId("grade-saved")).toContainText(
			"Đã gửi điểm",
		);
		await expect(panel).toHaveAttribute("data-readonly", "true");

		const postLocked = await teacherPage.request.post(
			`${API_ORIGIN}/api/grading/${e2e05AttemptId}/speaking-analysis`,
			{
				headers: { Origin: WEB_ORIGIN, "Content-Type": "application/json" },
				data: { mode: "reanalyze" },
			},
		);
		expect(postLocked.status()).toBe(409);
		expect(await postLocked.json()).toMatchObject({
			code: "SPEAKING_ANALYSIS_LOCKED",
		});

		const patchLocked = await teacherPage.request.patch(
			`${API_ORIGIN}/api/grading/${e2e05AttemptId}/speaking-analysis`,
			{
				headers: { Origin: WEB_ORIGIN, "Content-Type": "application/json" },
				data: { grammarIssues: [] },
			},
		);
		expect(patchLocked.status()).toBe(409);
		expect(await patchLocked.json()).toMatchObject({
			code: "SPEAKING_ANALYSIS_LOCKED",
		});
	} finally {
		teacherPage.off("request", onRequest);
		await teacherPage.setViewportSize({ width: 1280, height: 720 });
	}
});

test("E2E-07: partial >25 MB warning (ordinal vs position gap), retryable failed file button, and all >25 MB zero STT calls", async () => {
	test.setTimeout(90_000);
	const sampleB64 = SPEAKING_SAMPLE.toString("base64");

	// (7A) 3 file với DB position = [1, 3, 4] (File 2 position=3 nặng 34 MB)
	const seed7aRes = await teacherPage.request.post(
		`${API_ORIGIN}/__e2e/speaking-multi-attempt`,
		{
			data: {
				orgId: seededOrgId,
				title: titleE2e07a,
				studentEmail,
				files: [
					{
						position: 1,
						name: "part1-3mb.mp3",
						type: "audio/mpeg",
						base64Bytes: sampleB64,
						fakeMediaSize: 3 * 1024 * 1024,
					},
					{
						position: 3,
						name: "part2-34mb.mp3",
						type: "audio/mpeg",
						base64Bytes: sampleB64,
						fakeMediaSize: 34 * 1024 * 1024,
					},
					{
						position: 4,
						name: "part3-5mb.mp3",
						type: "audio/mpeg",
						base64Bytes: sampleB64,
						fakeMediaSize: 5 * 1024 * 1024,
					},
				],
			},
		},
	);
	expect(seed7aRes.status()).toBe(200);
	const seed7a = (await seed7aRes.json()) as {
		attemptId: string;
		items: Array<{ id: string; position: number; name: string; size: number }>;
	};

	await teacherPage.goto(`${TEACHER_BASE_URL}/grading/${seed7a.attemptId}`);
	const panel7a = teacherPage.getByTestId("speaking-transcript-panel");
	await expect(panel7a).toHaveAttribute("data-status", "ready", {
		timeout: 30_000,
	});

	const dock7a = teacherPage.getByTestId("submission-media-container");
	const tabFile2 = dock7a.getByTestId("submission-media-tab").nth(1);
	await expect(tabFile2.locator(".bg-warn")).toBeVisible();
	await tabFile2.click();
	await expect(dock7a.getByTestId("submission-media-meta")).toContainText(
		"Không có transcript (> 25 MB)",
	);
	await dock7a.getByRole("button", { name: /Nghe bài nói/ }).click();
	await expect(dock7a.locator('audio[src^="blob:"]')).toBeAttached();

	const badge7a = panel7a.getByTestId("speaking-transcript-status-badge");
	await expect(badge7a).toHaveAttribute("data-partial", "true");
	await expect(badge7a).toContainText("Đã phân tích (2/3 file)");

	const partialWarn = panel7a.getByTestId(
		"speaking-transcript-partial-warning",
	);
	await expect(partialWarn).toContainText("File 2");
	await expect(partialWarn).not.toContainText("File 3");

	const sections7a = panel7a.getByTestId("speaking-transcript-file-section");
	await expect(sections7a).toHaveCount(3);
	await expect(sections7a.nth(0)).toHaveAttribute("data-file-status", "ready");
	await expect(sections7a.nth(1)).toHaveAttribute(
		"data-file-status",
		"too_large",
	);
	await expect(sections7a.nth(2)).toHaveAttribute("data-file-status", "ready");
	await expect(
		sections7a.nth(1).getByTestId("speaking-transcript-file-warning"),
	).toBeVisible();
	await expect(
		sections7a.nth(1).getByTestId("speaking-transcript-play-file-btn"),
	).toBeVisible();

	const res7aApi = await teacherPage.request.get(
		`${API_ORIGIN}/api/grading/${seed7a.attemptId}?mediaV=2`,
	);
	expect(res7aApi.status()).toBe(200);
	const json7a = (await res7aApi.json()) as {
		speakingAnalysis?: {
			transcript: string;
			skippedFiles?: Array<{
				mediaId: string;
				position: number;
				ordinal: number;
				name: string;
				size: number;
				reason: string;
			}>;
		} | null;
	};
	expect(json7a.speakingAnalysis?.transcript).toContain("[File 1]");
	expect(json7a.speakingAnalysis?.transcript).toContain("[File 3]");
	expect(json7a.speakingAnalysis?.transcript).not.toContain("[File 2]");
	expect(json7a.speakingAnalysis?.transcript).not.toContain("vượt quá");
	expect(json7a.speakingAnalysis?.skippedFiles).toEqual([
		{
			mediaId: seed7a.items[1]?.id,
			position: 3,
			ordinal: 2,
			name: "part2-34mb.mp3",
			size: 34 * 1024 * 1024,
			reason: "media_too_large",
		},
	]);

	// (7B) 2 file: File 1 OK, File 2 lỗi retryable -> bấm Thử lại file lỗi gửi mode: "full"
	const seed7bRes = await teacherPage.request.post(
		`${API_ORIGIN}/__e2e/speaking-multi-attempt`,
		{
			data: {
				orgId: seededOrgId,
				title: titleE2e07b,
				studentEmail,
				files: [
					{
						position: 1,
						name: "ok-3mb.mp3",
						type: "audio/mpeg",
						base64Bytes: sampleB64,
						fakeMediaSize: 3 * 1024 * 1024,
					},
					{
						position: 2,
						name: "missing-4mb.mp3",
						type: "audio/mpeg",
						skipStorePut: true,
						fakeMediaSize: 4 * 1024 * 1024,
					},
				],
			},
		},
	);
	expect(seed7bRes.status()).toBe(200);
	const seed7b = (await seed7bRes.json()) as { attemptId: string };

	await teacherPage.goto(`${TEACHER_BASE_URL}/grading/${seed7b.attemptId}`);
	const panel7b = teacherPage.getByTestId("speaking-transcript-panel");
	await expect(
		panel7b.getByTestId("speaking-transcript-status-badge"),
	).toContainText("Đã phân tích (1/2 file)", { timeout: 30_000 });

	const retryReqPromise = teacherPage.waitForRequest(
		(req) =>
			req.method() === "POST" &&
			req.url().includes(`/api/grading/${seed7b.attemptId}/speaking-analysis`),
	);
	const retryResPromise = teacherPage.waitForResponse(
		(res) =>
			res.request().method() === "POST" &&
			res.url().includes(`/api/grading/${seed7b.attemptId}/speaking-analysis`),
	);
	await panel7b.getByTestId("speaking-transcript-retry-failed-btn").click();
	const [retryReq, retryRes] = await Promise.all([
		retryReqPromise,
		retryResPromise,
	]);
	expect(retryReq.postDataJSON()).toEqual({ mode: "full" });
	expect(retryRes.status()).toBe(202);

	await expect
		.poll(
			async () => {
				const res = await teacherPage.request.get(
					`${API_ORIGIN}/api/grading/${seed7b.attemptId}?mediaV=2`,
				);
				if (res.status() !== 200) return null;
				const body = (await res.json()) as {
					speakingAnalysis?: { status?: string } | null;
				};
				return body.speakingAnalysis?.status ?? null;
			},
			{ timeout: 30_000 },
		)
		.toBe("ready");
	await expect(
		panel7b.getByTestId("speaking-transcript-status-badge"),
	).toContainText("Đã phân tích (1/2 file)", { timeout: 30_000 });

	// (7C) Toàn bộ > 25 MB (1 file 42 MB và 2 file 35 MB): 0 lần gọi STT, chấm tay bình thường

	const seed7cSingleRes = await teacherPage.request.post(
		`${API_ORIGIN}/__e2e/speaking-multi-attempt`,
		{
			data: {
				orgId: seededOrgId,
				title: titleE2e07cSingle,
				studentEmail,
				files: [
					{
						position: 1,
						name: "only-42mb.mp3",
						type: "audio/mpeg",
						base64Bytes: sampleB64,
						fakeMediaSize: 42 * 1024 * 1024,
					},
				],
			},
		},
	);
	expect(seed7cSingleRes.status()).toBe(200);
	const seed7cSingle = (await seed7cSingleRes.json()) as { attemptId: string };

	await teacherPage.goto(
		`${TEACHER_BASE_URL}/grading/${seed7cSingle.attemptId}`,
	);
	const panel7c1 = teacherPage.getByTestId("speaking-transcript-panel");
	await expect(panel7c1).toHaveAttribute("data-status", "failed", {
		timeout: 30_000,
	});
	const err7c1 = panel7c1.getByTestId("speaking-transcript-error");
	await expect(err7c1).toHaveAttribute(
		"data-error-code",
		"SPEAKING_ANALYSIS_MEDIA_TOO_LARGE",
	);
	await expect(err7c1).toHaveAttribute("data-retryable", "false");
	await expect(
		panel7c1.getByTestId("speaking-transcript-retry-btn"),
	).toHaveCount(0);

	const seed7cMultiRes = await teacherPage.request.post(
		`${API_ORIGIN}/__e2e/speaking-multi-attempt`,
		{
			data: {
				orgId: seededOrgId,
				title: titleE2e07cMulti,
				studentEmail,
				files: [
					{
						position: 1,
						name: "big-a-35mb.mp3",
						type: "audio/mpeg",
						base64Bytes: sampleB64,
						fakeMediaSize: 35 * 1024 * 1024,
					},
					{
						position: 2,
						name: "big-b-35mb.mp3",
						type: "audio/mpeg",
						base64Bytes: sampleB64,
						fakeMediaSize: 35 * 1024 * 1024,
					},
				],
			},
		},
	);
	expect(seed7cMultiRes.status()).toBe(200);
	const seed7cMulti = (await seed7cMultiRes.json()) as { attemptId: string };

	await teacherPage.goto(
		`${TEACHER_BASE_URL}/grading/${seed7cMulti.attemptId}`,
	);
	const panel7c2 = teacherPage.getByTestId("speaking-transcript-panel");
	await expect(panel7c2).toHaveAttribute("data-status", "failed", {
		timeout: 30_000,
	});
	const err7c2 = panel7c2.getByTestId("speaking-transcript-error");
	await expect(err7c2).toHaveAttribute(
		"data-error-code",
		"SPEAKING_ANALYSIS_MEDIA_TOO_LARGE",
	);
	await expect(err7c2).toHaveAttribute("data-retryable", "false");
	await expect(
		panel7c2.getByTestId("speaking-transcript-retry-btn"),
	).toHaveCount(0);

	// Trước khi bấm "Nghe bài nói": 0 lần đọc mediaStore cho cả 2 attempt (pre-skip >25 MB không gọi STT)
	const [
		mediaGets7cSingleRes,
		mediaGets7cMultiBeforeRes,
		grading7cSingleRes,
		grading7cMultiRes,
	] = await Promise.all([
		teacherPage.request.get(
			`${API_ORIGIN}/__e2e/speaking-analysis?attemptId=${encodeURIComponent(seed7cSingle.attemptId)}`,
		),
		teacherPage.request.get(
			`${API_ORIGIN}/__e2e/speaking-analysis?attemptId=${encodeURIComponent(seed7cMulti.attemptId)}`,
		),
		teacherPage.request.get(
			`${API_ORIGIN}/api/grading/${seed7cSingle.attemptId}?mediaV=2`,
		),
		teacherPage.request.get(
			`${API_ORIGIN}/api/grading/${seed7cMulti.attemptId}?mediaV=2`,
		),
	]);
	expect(mediaGets7cSingleRes.status()).toBe(200);
	expect(
		((await mediaGets7cSingleRes.json()) as { mediaGetsForAttempt: number })
			.mediaGetsForAttempt,
	).toBe(0);
	expect(mediaGets7cMultiBeforeRes.status()).toBe(200);
	expect(
		(
			(await mediaGets7cMultiBeforeRes.json()) as {
				mediaGetsForAttempt: number;
			}
		).mediaGetsForAttempt,
	).toBe(0);

	expect(grading7cSingleRes.status()).toBe(200);
	const grading7cSingle = (await grading7cSingleRes.json()) as {
		speakingAnalysis?: {
			status: string;
			errorCode: string | null;
			transcript: string;
			wordCount: number;
			skippedFiles?: Array<{ reason: string }>;
		} | null;
	};
	expect(grading7cSingle.speakingAnalysis?.status).toBe("failed");
	expect(grading7cSingle.speakingAnalysis?.errorCode).toBe(
		"SPEAKING_ANALYSIS_MEDIA_TOO_LARGE",
	);
	expect(grading7cSingle.speakingAnalysis?.transcript).toBe("");
	expect(grading7cSingle.speakingAnalysis?.wordCount).toBe(0);
	expect(grading7cSingle.speakingAnalysis?.skippedFiles).toBeUndefined();

	expect(grading7cMultiRes.status()).toBe(200);
	const grading7cMulti = (await grading7cMultiRes.json()) as {
		speakingAnalysis?: {
			status: string;
			errorCode: string | null;
			transcript: string;
			wordCount: number;
			skippedFiles?: Array<{ reason: string }>;
		} | null;
	};
	expect(grading7cMulti.speakingAnalysis?.status).toBe("failed");
	expect(grading7cMulti.speakingAnalysis?.errorCode).toBe(
		"SPEAKING_ANALYSIS_MEDIA_TOO_LARGE",
	);
	expect(grading7cMulti.speakingAnalysis?.transcript).toBe("");
	expect(grading7cMulti.speakingAnalysis?.wordCount).toBe(0);
	expect(grading7cMulti.speakingAnalysis?.skippedFiles).toHaveLength(2);
	expect(
		grading7cMulti.speakingAnalysis?.skippedFiles?.every(
			(file) => file.reason === "media_too_large",
		),
	).toBe(true);

	// Nghe cả 2 file & chấm điểm thủ công thành công
	const dock7c = teacherPage.getByTestId("submission-media-container");
	await dock7c.getByRole("button", { name: /Nghe bài nói/ }).click();
	await expect(dock7c.locator('audio[src^="blob:"]')).toBeAttached();
	await dock7c.getByTestId("submission-media-tab").nth(1).click();
	await dock7c.getByRole("button", { name: /Nghe bài nói/ }).click();
	await expect(dock7c.locator('audio[src^="blob:"]')).toBeAttached();

	const mediaGets7cMultiAfterRes = await teacherPage.request.get(
		`${API_ORIGIN}/__e2e/speaking-analysis?attemptId=${encodeURIComponent(seed7cMulti.attemptId)}`,
	);
	expect(mediaGets7cMultiAfterRes.status()).toBe(200);
	expect(
		(
			(await mediaGets7cMultiAfterRes.json()) as {
				mediaGetsForAttempt: number;
			}
		).mediaGetsForAttempt,
	).toBeGreaterThanOrEqual(2);

	await setBand(teacherPage, "Fluency & Coherence", "6.5");
	await setBand(teacherPage, "Lexical Resource", "6.5");
	await setBand(teacherPage, "Grammatical Range & Accuracy", "6");
	await setBand(teacherPage, "Pronunciation", "6.5");
	await teacherPage.getByTestId("publish-grade").click();
	await teacherPage.getByTestId("confirm-publish-grade").click();
	await expect(teacherPage.getByTestId("grade-saved")).toContainText(
		"Đã gửi điểm",
	);
});
