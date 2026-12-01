import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { expect, type Page, test } from "@playwright/test";
import {
	captureFullElement,
	signUpViaApi,
	verifyStudentEmailFromMailLog,
} from "./helpers";
import {
	API_ORIGIN,
	LMS_ORIGIN,
	STUDENT_BASE_URL,
	TEACHER_BASE_URL,
	WEB_ORIGIN,
} from "./origins";

const LEAD_ORG_ID = "e2e-lead-org";
const SEED_DIR = new URL("../../web/public/placement-seed/", import.meta.url);
const questionsData = JSON.parse(
	readFileSync(fileURLToPath(new URL("questions.json", SEED_DIR)), "utf8"),
);

const VIEWPORTS = [
	{ width: 1440, height: 900, label: "desktop-1440x900" },
	{ width: 768, height: 1024, label: "tablet-768x1024" },
	{ width: 375, height: 812, label: "mobile-375x812" },
] as const;

function reportPath(filename: string): string {
	return fileURLToPath(
		new URL(`../../../plans/reports/${filename}`, import.meta.url),
	);
}

async function measurePlacementTabContrast(
	page: Page,
	tabTestId: string,
	options?: { addDarkClassSync?: boolean },
): Promise<{
	textContrast: number;
	borderContrast: number;
	borderTopWidth: number;
	borderTopStyle: string;
}> {
	return page.evaluate(
		({ id, addDark }) => {
			if (addDark) {
				document.documentElement.classList.add("dark");
			}
			const el = document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
			const tablist = el?.closest<HTMLElement>('[role="tablist"]') ?? null;
			if (!el || !tablist) {
				return {
					textContrast: 0,
					borderContrast: 0,
					borderTopWidth: 0,
					borderTopStyle: "none",
				};
			}
			const canvas = document.createElement("canvas");
			canvas.width = 1;
			canvas.height = 1;
			const ctx = canvas.getContext("2d", { willReadFrequently: true });
			if (!ctx) {
				return {
					textContrast: 0,
					borderContrast: 0,
					borderTopWidth: 0,
					borderTopStyle: "none",
				};
			}
			const parseRgba = (
				cssColor: string,
			): [number, number, number, number] => {
				ctx.clearRect(0, 0, 1, 1);
				ctx.fillStyle = "#010203";
				ctx.fillStyle = cssColor;
				ctx.fillRect(0, 0, 1, 1);
				const data = ctx.getImageData(0, 0, 1, 1).data;
				return [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0, (data[3] ?? 0) / 255];
			};
			const blend = (
				fg: [number, number, number],
				bg: [number, number, number],
				alpha: number,
			): [number, number, number] => [
				fg[0] * alpha + bg[0] * (1 - alpha),
				fg[1] * alpha + bg[1] * (1 - alpha),
				fg[2] * alpha + bg[2] * (1 - alpha),
			];
			const computeBackdrop = (
				target: HTMLElement,
			): [number, number, number] => {
				const chain: HTMLElement[] = [];
				let anc: HTMLElement | null = target.parentElement;
				while (anc) {
					chain.push(anc);
					anc = anc.parentElement;
				}
				let backdrop: [number, number, number] = [255, 255, 255];
				for (let i = chain.length - 1; i >= 0; i--) {
					const node = chain[i];
					if (!node) continue;
					const ancRgba = parseRgba(getComputedStyle(node).backgroundColor);
					if (ancRgba[3] > 0) {
						backdrop = blend(
							[ancRgba[0], ancRgba[1], ancRgba[2]],
							backdrop,
							ancRgba[3],
						);
					}
				}
				return backdrop;
			};
			const relLum = (rgb: [number, number, number]): number => {
				const ch = (c: number) => {
					const s = c / 255;
					return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
				};
				return 0.2126 * ch(rgb[0]) + 0.7152 * ch(rgb[1]) + 0.0722 * ch(rgb[2]);
			};
			const contrastRatio = (
				a: [number, number, number],
				b: [number, number, number],
			): number => {
				const la = relLum(a);
				const lb = relLum(b);
				return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
			};

			const tabBackdrop = computeBackdrop(el);
			const style = getComputedStyle(el);
			const fgRaw = parseRgba(style.color);
			const bgRaw = parseRgba(style.backgroundColor);
			const opacity = Number.parseFloat(style.opacity || "1");
			let bgRgb = blend([bgRaw[0], bgRaw[1], bgRaw[2]], tabBackdrop, bgRaw[3]);
			let fgRgb = blend([fgRaw[0], fgRaw[1], fgRaw[2]], bgRgb, fgRaw[3]);
			if (opacity < 1) {
				bgRgb = blend(bgRgb, tabBackdrop, opacity);
				fgRgb = blend(fgRgb, tabBackdrop, opacity);
			}
			const textContrast = contrastRatio(fgRgb, bgRgb);

			const listBackdrop = computeBackdrop(tablist);
			const listStyle = getComputedStyle(tablist);
			const listBgRaw = parseRgba(listStyle.backgroundColor);
			const listBgRgb = blend(
				[listBgRaw[0], listBgRaw[1], listBgRaw[2]],
				listBackdrop,
				listBgRaw[3],
			);
			const borderTopWidth = Number.parseFloat(style.borderTopWidth || "0");
			const borderTopStyle = style.borderTopStyle || "none";
			const borderRaw = parseRgba(style.borderTopColor);
			const borderRgb = blend(
				[borderRaw[0], borderRaw[1], borderRaw[2]],
				listBgRgb,
				borderRaw[3],
			);
			const borderContrast =
				borderTopWidth >= 1 && borderTopStyle !== "none"
					? contrastRatio(borderRgb, listBgRgb)
					: 0;

			return {
				textContrast,
				borderContrast,
				borderTopWidth,
				borderTopStyle,
			};
		},
		{ id: tabTestId, addDark: options?.addDarkClassSync ?? false },
	);
}

async function openDb() {
	const client = createClient({
		url: `file:${fileURLToPath(new URL("../local.db", import.meta.url))}`,
	});
	await client.execute("PRAGMA busy_timeout = 5000;");
	return client;
}

async function signUpLeadOrgTeacher(page: Page, name: string): Promise<string> {
	const email = await signUpViaApi(page, { name });
	const db = await openDb();
	try {
		const user = await db.execute({
			sql: "SELECT id FROM user WHERE lower(email) = lower(?) LIMIT 1",
			args: [email],
		});
		const userId = user.rows[0]?.id;
		if (typeof userId !== "string") {
			throw new Error("teacher user row chưa xuất hiện sau sign-up");
		}
		let reassigned = 0;
		for (let i = 0; i < 40; i++) {
			const updated = await db.execute({
				sql: "UPDATE membership SET org_id = ? WHERE user_id = ?",
				args: [LEAD_ORG_ID, userId],
			});
			reassigned = updated.rowsAffected;
			if (reassigned > 0) break;
			await page.waitForTimeout(250);
		}
		expect(reassigned, "membership reassign sang lead org").toBe(1);
	} finally {
		db.close();
	}
	return email;
}

async function ensurePlacementPublished(page: Page): Promise<void> {
	const client = await openDb();
	try {
		await client.execute({
			sql: "DELETE FROM placement_test_submission WHERE org_id = ?",
			args: [LEAD_ORG_ID],
		});
		await client.execute({
			sql: "DELETE FROM placement_test WHERE org_id = ?",
			args: [LEAD_ORG_ID],
		});
		await client.execute({
			sql: "DELETE FROM placement_test_audio WHERE org_id = ?",
			args: [LEAD_ORG_ID],
		});
	} finally {
		client.close();
	}

	await signUpLeadOrgTeacher(page, "Cô Mỹ Student Placement E2E");

	const content = structuredClone(questionsData);
	for (const clip of content.parts[0].clips) {
		const mp3Bytes = readFileSync(
			fileURLToPath(new URL(`${clip.id}.mp3`, SEED_DIR)),
		);
		const uploadRes = await page.request.put(
			`${API_ORIGIN}/api/placement-test/audio`,
			{
				headers: {
					Origin: WEB_ORIGIN,
					"Content-Type": "audio/mpeg",
					"Content-Length": String(mp3Bytes.byteLength),
					"X-File-Name": encodeURIComponent(`${clip.id}.mp3`),
				},
				data: mp3Bytes,
			},
		);
		expect(uploadRes.status()).toBe(200);
		const uploaded = (await uploadRes.json()) as { audioId: string };
		clip.audioId = uploaded.audioId;
	}

	const draftRes = await page.request.put(
		`${API_ORIGIN}/api/placement-test/draft`,
		{
			headers: {
				Origin: WEB_ORIGIN,
				"Content-Type": "application/json",
			},
			data: { revision: 0, content },
		},
	);
	expect(draftRes.status()).toBe(200);

	const pubRes = await page.request.post(
		`${API_ORIGIN}/api/placement-test/publish`,
		{
			headers: {
				Origin: WEB_ORIGIN,
				"Content-Type": "application/json",
			},
			data: { revision: 1 },
		},
	);
	expect(pubRes.status()).toBe(200);
}

async function completeStudentOnboarding(page: Page): Promise<void> {
	await expect(page).toHaveURL(/\/onboarding/, { timeout: 20_000 });
	await page.getByRole("button", { name: /IELTS/ }).click();
	await page.getByRole("button", { name: "Tiếp tục" }).click();

	await page.getByRole("button", { name: /4.5 – 5.5/ }).click();
	await page.getByRole("button", { name: "Tiếp tục" }).click();

	await page.getByRole("button", { name: "Band 6.5" }).click();
	await page.getByRole("button", { name: "Tiếp tục" }).click();

	await page.getByRole("button", { name: "Du học" }).click();
	await page.getByRole("button", { name: "Tiếp tục" }).click();

	await page.getByRole("button", { name: "1–2 giờ" }).click();
	await page.getByRole("button", { name: "Tiếp tục" }).click();

	await page.getByRole("button", { name: "Hoàn thành" }).click();
}

async function installSyntheticSpeakingDevice(page: Page) {
	await page.addInitScript(() => {
		const createSyntheticAudioStream = async () => {
			const audioCtx = new AudioContext();
			if (audioCtx.state === "suspended") {
				await audioCtx.resume();
			}
			const osc = audioCtx.createOscillator();
			const gain = audioCtx.createGain();
			gain.gain.value = 0.01;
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
			value: { getUserMedia: () => createSyntheticAudioStream() },
		});
		class SyntheticUtterance {
			text: string;
			lang = "";
			rate = 1;
			onend: (() => void) | null = null;
			onerror: (() => void) | null = null;
			constructor(text = "") {
				this.text = text;
			}
		}
		Object.defineProperty(window, "SpeechSynthesisUtterance", {
			configurable: true,
			value: SyntheticUtterance,
		});
		Object.defineProperty(window, "speechSynthesis", {
			configurable: true,
			value: {
				cancel: () => {},
				speak: (utter: SyntheticUtterance) => {
					window.setTimeout(() => utter.onend?.(), 60);
				},
			},
		});
	});
}

test.describe
	.serial("Student Portal Placement Test (#748)", () => {
		test("onboarding -> modal đề xuất -> Để sau -> highlight Dashboard (không có trên Sidebar) -> làm bài 5 kỹ năng -> thông báo chuông -> giáo viên chấm tại /students/$studentId -> đồng bộ entryScore", async ({
			browser,
		}) => {
			test.setTimeout(180_000);

			// 1. Giáo viên ở e2e-lead-org xuất bản bộ đề chuẩn
			const teacherContext = await browser.newContext();
			const teacherPage = await teacherContext.newPage();
			await ensurePlacementPublished(teacherPage);

			// 2. Học viên đăng ký mới trong Student Portal
			const studentContext = await browser.newContext();
			const studentPage = await studentContext.newPage();
			await installSyntheticSpeakingDevice(studentPage);
			const email = `e2e-placement-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@test.local`;
			const studentName = "Học Viên Test Đầu Vào";

			try {
				await studentPage.goto(`${LMS_ORIGIN}/login`);
				await studentPage.locator("#tab-signup").click();
				await studentPage.locator("#signup-name").fill(studentName);
				await studentPage.locator("#signup-email").fill(email);
				await studentPage.locator("#signup-password").fill("password-8chars");
				await studentPage
					.locator("#signup-confirm-password")
					.fill("password-8chars");
				await studentPage.locator("#signup-accept-terms").check();
				await studentPage
					.locator("#panel-signup button[type='submit']")
					.click();

				await expect(
					studentPage.getByText("Email chưa được xác thực"),
				).toBeVisible({ timeout: 15_000 });
				await verifyStudentEmailFromMailLog(studentPage, email);

				// Hoàn tất onboarding 5 bước
				await completeStudentOnboarding(studentPage);
				await expect(studentPage).toHaveURL(
					new RegExp(`^${STUDENT_BASE_URL}/?$`),
					{ timeout: 20_000 },
				);

				// 3. Modal đề xuất lần đầu xuất hiện
				const promptModal = studentPage.getByTestId("placement-prompt-modal");
				await expect(promptModal).toBeVisible({ timeout: 15_000 });
				await studentPage.setViewportSize({ width: 1440, height: 900 });
				await studentPage.screenshot({
					path: reportPath("748-student-placement-modal-desktop-1440x900.png"),
				});

				// Bấm "Để sau" -> modal ẩn, lưu DB, nhưng Dashboard banner vẫn hiện và sidemenu không có "Kiểm tra đầu vào"
				await Promise.all([
					studentPage.waitForResponse(
						(res) =>
							res.url().endsWith("/api/student/placement-test/dismiss") &&
							res.request().method() === "POST" &&
							res.status() === 200,
					),
					promptModal.getByRole("button", { name: "Để sau" }).click(),
				]);
				await expect(promptModal).not.toBeVisible();

				// Reload trang để chắc chắn modal không hiện lại nữa nhưng highlight vẫn còn
				await studentPage.reload();
				await expect(promptModal).not.toBeVisible();
				await expect(
					studentPage.getByTestId("placement-highlight-banner"),
				).toBeVisible({ timeout: 15_000 });
				const studentNav = studentPage.getByRole("navigation", {
					name: "Điều hướng học viên",
				});
				await expect(
					studentNav.getByRole("link", { name: "Kiểm tra đầu vào" }),
				).toHaveCount(0);
				await expect(
					studentPage.getByTestId("nav-placement-badge"),
				).toHaveCount(0);

				// Chụp POT 3 viewport + dark desktop cho Dashboard highlight
				for (const vp of VIEWPORTS) {
					await studentPage.setViewportSize({
						width: vp.width,
						height: vp.height,
					});
					await studentPage.waitForTimeout(300);
					const noOverflow = await studentPage.evaluate(
						() =>
							document.documentElement.scrollWidth <=
							document.documentElement.clientWidth,
					);
					expect(noOverflow, `Không tràn ngang ở ${vp.label}`).toBe(true);
					await studentPage.screenshot({
						path: reportPath(`748-student-placement-highlight-${vp.label}.png`),
					});
				}
				await studentPage.setViewportSize({ width: 1440, height: 900 });
				await studentPage.evaluate(() =>
					document.documentElement.classList.add("dark"),
				);
				await studentPage.screenshot({
					path: reportPath("748-student-placement-highlight-desktop-dark.png"),
				});
				await studentPage.evaluate(() =>
					document.documentElement.classList.remove("dark"),
				);

				// 4. Bấm CTA "Làm bài test đầu vào" -> vào /placement-test
				await studentPage.getByTestId("placement-banner-cta").click();
				await expect(studentPage).toHaveURL(/\/placement-test/, {
					timeout: 15_000,
				});
				await expect(
					studentPage.getByTestId("placement-intro-card"),
				).toBeVisible();

				await studentPage.getByTestId("start-placement-test-btn").click();
				await expect(
					studentPage.getByTestId("placement-step-listening"),
				).toBeVisible();

				// Điền Listening -> chuyển sang Grammar & Vocab
				await studentPage.screenshot({
					path: reportPath("748-student-placement-runner-desktop-1440x900.png"),
				});
				await studentPage
					.getByRole("button", { name: /Tiếp tục: Grammar & Vocabulary/ })
					.click();
				await expect(
					studentPage.getByTestId("placement-step-vg"),
				).toBeVisible();

				// Chọn nhanh một số câu G&V -> chuyển Reading
				const vgLabels = studentPage
					.getByTestId("placement-step-vg")
					.locator("label");
				if ((await vgLabels.count()) > 0) {
					await vgLabels.first().click();
				}
				await studentPage
					.getByRole("button", { name: /Tiếp tục: Reading/ })
					.click();
				const readingStep = studentPage.getByTestId("placement-step-reading");
				await expect(readingStep).toBeVisible();
				for (const redundantLabel of [
					"Biển báo / Thông báo",
					"Tin nhắn / Email",
					"Bài đọc hiểu",
					"Đoạn văn điền từ",
				]) {
					await expect(readingStep).not.toContainText(redundantLabel);
				}
				const firstSignCard = readingStep
					.locator('[data-passage-id]:has([data-passage-kind="sign"])')
					.first();
				await expect(firstSignCard).toBeVisible();
				await expect(
					firstSignCard.locator('[data-slot="card-header"]'),
				).toHaveCount(0);
				const firstPassageCard = readingStep
					.locator('[data-passage-id]:has([data-passage-kind="passage"])')
					.first();
				await expect(
					firstPassageCard.locator('[data-slot="card-header"]'),
				).toHaveCount(1);

				const readingPotIssue = process.env.CAPTURE_POT_ISSUE?.trim();
				for (const vp of VIEWPORTS) {
					await studentPage.setViewportSize({
						width: vp.width,
						height: vp.height,
					});
					await studentPage.waitForTimeout(300);
					const noOverflow = await studentPage.evaluate(
						() =>
							document.documentElement.scrollWidth <=
							document.documentElement.clientWidth,
					);
					expect(noOverflow, `Reading không tràn ngang ở ${vp.label}`).toBe(
						true,
					);
					if (readingPotIssue && readingPotIssue !== "782") {
						await firstSignCard.scrollIntoViewIfNeeded();
						await studentPage.screenshot({
							path: reportPath(
								`${readingPotIssue}-student-reading-${vp.label}.png`,
							),
						});
					}
				}
				if (readingPotIssue && readingPotIssue !== "782") {
					await studentPage.setViewportSize({ width: 1440, height: 900 });
					await firstSignCard.scrollIntoViewIfNeeded();
					await studentPage.evaluate(() =>
						document.documentElement.classList.add("dark"),
					);
					await studentPage.screenshot({
						path: reportPath(
							`${readingPotIssue}-student-reading-desktop-dark.png`,
						),
					});
					await studentPage.evaluate(() =>
						document.documentElement.classList.remove("dark"),
					);
				}
				await studentPage.setViewportSize({ width: 1440, height: 900 });

				// Chuyển Writing và viết bài ngắn
				await studentPage
					.getByRole("button", { name: /Tiếp tục: Writing/ })
					.click();
				await expect(
					studentPage.getByTestId("placement-step-writing"),
				).toBeVisible();
				await studentPage
					.locator("textarea")
					.fill(
						"I want to improve my English communication skills for university study and future career.",
					);

				// Chuyển Speaking, kiểm tra đã bỏ hướng dẫn thừa & không có nút bỏ qua; chặn nộp khi chưa ghi âm rồi ghi âm 1 câu để nộp 5 kỹ năng
				await studentPage
					.getByRole("button", { name: /Tiếp tục: Speaking/ })
					.click();
				const speakingStep = studentPage.getByTestId("placement-step-speaking");
				await expect(speakingStep).toBeVisible();
				await expect(speakingStep.locator("ol")).toHaveCount(0);
				await expect(speakingStep).not.toContainText(
					"Hệ thống sẽ tự động đọc lần lượt từng câu hỏi",
				);
				await expect(
					speakingStep.getByRole("button", { name: /Bỏ qua phần Speaking/ }),
				).toHaveCount(0);

				await studentPage.getByTestId("submit-placement-test-btn").click();
				await expect(
					studentPage.getByText("Phần Speaking là bắt buộc", { exact: false }),
				).toBeVisible();
				await expect(
					studentPage.getByTestId("placement-unanswered-confirm"),
				).toHaveCount(0);

				await studentPage
					.getByRole("button", { name: /Bắt đầu làm bài Speaking/ })
					.click();
				await expect(
					studentPage.getByTestId("speaking-prep-stage"),
				).toBeVisible({ timeout: 5000 });
				await studentPage.getByRole("button", { name: /Trả lời ngay/ }).click();
				await studentPage.waitForTimeout(350);
				await studentPage
					.getByRole("button", { name: "Kết thúc phần Speaking" })
					.click();
				await studentPage
					.getByRole("button", { name: "Xác nhận kết thúc sớm" })
					.click();
				await expect(
					studentPage.getByTestId("speaking-review-box"),
				).toBeVisible({ timeout: 10_000 });

				await studentPage.getByTestId("submit-placement-test-btn").click();
				// Nếu còn câu trắc nghiệm bỏ trống, xác nhận "Vẫn nộp bài ngay"
				const confirmBox = studentPage.getByTestId(
					"placement-unanswered-confirm",
				);
				if (await confirmBox.isVisible()) {
					await confirmBox
						.getByRole("button", { name: "Vẫn nộp bài ngay" })
						.click();
				}

				await expect(
					studentPage.getByTestId("placement-pending-view"),
				).toBeVisible({ timeout: 20_000 });

				// Chuông thông báo có unread >= 1, bấm thông báo nộp bài -> đánh dấu đã đọc và mở /placement-test
				const notificationBadge = studentPage.getByTestId("notification-badge");
				await expect(notificationBadge).toBeVisible({ timeout: 15_000 });
				const unreadCount = Number(
					(await notificationBadge.textContent())?.trim() ?? "0",
				);
				expect(unreadCount).toBeGreaterThanOrEqual(1);

				await studentPage.goto(`${STUDENT_BASE_URL}/`);
				await expect(notificationBadge).toBeVisible({ timeout: 15_000 });
				await studentPage.getByRole("button", { name: /Thông báo/ }).click();
				const notificationDialog = studentPage.getByRole("dialog", {
					name: "Danh sách thông báo",
				});
				await expect(notificationDialog).toBeVisible();
				const placementNotificationItem = notificationDialog
					.getByTestId("inbox-item")
					.filter({ hasText: "Nộp bài kiểm tra đầu vào thành công" })
					.first();
				await expect(placementNotificationItem).toBeVisible({
					timeout: 15_000,
				});
				await studentPage.setViewportSize({ width: 1440, height: 900 });
				await studentPage.screenshot({
					path: reportPath("781-bell-placement-submitted-desktop-1440x900.png"),
				});
				await Promise.all([
					studentPage.waitForResponse(
						(res) =>
							/\/api\/student\/inbox\/[^/]+\/read$/.test(res.url()) &&
							res.request().method() === "POST" &&
							res.status() === 200,
					),
					placementNotificationItem.click(),
				]);
				await expect(studentPage).toHaveURL(/\/placement-test/, {
					timeout: 15_000,
				});
				await expect(
					studentPage.getByTestId("placement-pending-view"),
				).toBeVisible({ timeout: 15_000 });
				if (unreadCount === 1) {
					await expect(notificationBadge).toHaveCount(0);
				} else {
					await expect(notificationBadge).toHaveText(String(unreadCount - 1));
				}

				// 5. Lấy studentId từ DB để mở trang giáo viên /students/$studentId
				const db = await openDb();
				let studentId = "";
				try {
					const sRow = await db.execute({
						sql: "SELECT id FROM student WHERE lower(trim(email)) = lower(?) LIMIT 1",
						args: [email],
					});
					studentId = String(sRow.rows[0]?.id ?? "");
					expect(studentId).not.toBe("");
				} finally {
					db.close();
				}

				await teacherPage.goto(`${TEACHER_BASE_URL}/students/${studentId}`);
				await expect(
					teacherPage.getByTestId("placement-submission-panel"),
				).toBeVisible({ timeout: 20_000 });
				await teacherPage.setViewportSize({ width: 1440, height: 900 });
				const potIssue = process.env.CAPTURE_POT_ISSUE?.trim();
				if (!potIssue) {
					await teacherPage.screenshot({
						path: reportPath("748-web-student-grade-desktop-1440x900.png"),
					});
				}

				// Nhập điểm IELTS Writing & Speaking + nhận xét tiêu chí rồi chốt trên trang chi tiết học viên
				const STUDENT_WRITING_TASK_COMMENT =
					"Bài viết triển khai đúng trọng tâm câu hỏi và có kết luận hợp lý.";
				const STUDENT_SPEAKING_PRONUNCIATION_COMMENT =
					"Phát âm rõ ràng, chỉ cần cải thiện trọng âm vài từ dài.";
				await teacherPage.getByTestId("writing-task-input").fill("6.5");
				await teacherPage.getByTestId("writing-task-add-comment").click();
				await teacherPage
					.getByTestId("writing-task-comment")
					.fill(STUDENT_WRITING_TASK_COMMENT);
				await teacherPage.getByTestId("writing-coherence-input").fill("6.5");
				await teacherPage.getByTestId("writing-lexical-input").fill("6");
				await teacherPage.getByTestId("writing-grammar-input").fill("6");
				const speakingChecked = await teacherPage
					.getByTestId("toggle-speaking-grading")
					.isChecked();
				if (speakingChecked) {
					await teacherPage.getByTestId("speaking-fluency-input").fill("6");
					await teacherPage.getByTestId("speaking-lexical-input").fill("6");
					await teacherPage.getByTestId("speaking-grammar-input").fill("6.5");
					await teacherPage
						.getByTestId("speaking-pronunciation-input")
						.fill("6.5");
					await teacherPage
						.getByTestId("speaking-pronunciation-add-comment")
						.click();
					await teacherPage
						.getByTestId("speaking-pronunciation-comment")
						.fill(STUDENT_SPEAKING_PRONUNCIATION_COMMENT);
				}
				// #1081: POT redesign panel trên host /students/:id — chụp trọn panel 3 viewport ×
				// light/dark + kiểm không tràn ngang (kể cả 320px).
				if (potIssue === "1081") {
					const panel = teacherPage.getByTestId("placement-submission-panel");
					const hasHorizontalOverflow = () =>
						teacherPage.evaluate(
							() =>
								document.documentElement.scrollWidth >
								document.documentElement.clientWidth,
						);
					for (const vp of VIEWPORTS) {
						await teacherPage.setViewportSize({
							width: vp.width,
							height: vp.height,
						});
						await teacherPage.evaluate(() =>
							document.documentElement.classList.remove("dark"),
						);
						expect(await hasHorizontalOverflow()).toBe(false);
						await captureFullElement(
							teacherPage,
							panel,
							reportPath(`1081-student-grading-light-${vp.label}.png`),
						);
						await teacherPage.evaluate(() =>
							document.documentElement.classList.add("dark"),
						);
						expect(await hasHorizontalOverflow()).toBe(false);
						await captureFullElement(
							teacherPage,
							panel,
							reportPath(`1081-student-grading-dark-${vp.label}.png`),
						);
					}
					await teacherPage.setViewportSize({ width: 320, height: 812 });
					await teacherPage.evaluate(() =>
						document.documentElement.classList.remove("dark"),
					);
					expect(await hasHorizontalOverflow()).toBe(false);
					await teacherPage.setViewportSize({ width: 1440, height: 900 });
				}
				await teacherPage
					.getByTestId("placement-course-select")
					.selectOption({ label: "Foundation" });
				await expect(
					teacherPage.getByTestId("save-placement-grade-btn"),
				).toBeEnabled();
				await Promise.all([
					teacherPage.waitForResponse(
						(res) =>
							new RegExp(
								`/api/students/${studentId}/placement-submission$`,
							).test(res.url()) &&
							res.request().method() === "PATCH" &&
							res.status() === 200,
					),
					teacherPage.getByTestId("save-placement-grade-btn").click(),
				]);

				// entryScore trên hồ sơ học viên tự cập nhật
				await expect(
					teacherPage.getByTestId("student-entry-score"),
				).not.toHaveText("Chưa có", { timeout: 15_000 });

				// 6. Học viên tải lại /placement-test thấy kết quả chính thức kèm nhận xét tiêu chí
				await studentPage.reload();
				await expect(
					studentPage.getByTestId("placement-graded-view"),
				).toBeVisible({ timeout: 20_000 });
				await expect(
					studentPage.getByTestId("student-writing-task-comment"),
				).toHaveText(STUDENT_WRITING_TASK_COMMENT);
				await expect(
					studentPage.getByTestId("student-writing-lexical-comment"),
				).toHaveCount(0);
				if (speakingChecked) {
					await expect(
						studentPage.getByTestId("student-speaking-pronunciation-comment"),
					).toHaveText(STUDENT_SPEAKING_PRONUNCIATION_COMMENT);
					await expect(
						studentPage.getByTestId("student-speaking-lexical-comment"),
					).toHaveCount(0);
				}

				if (potIssue === "863") {
					const writingCard = studentPage.getByTestId("graded-writing-section");
					for (const vp of [
						{ width: 1440, height: 900, label: "desktop-1440x900" },
						{ width: 768, height: 1024, label: "tablet-768x1024" },
						{ width: 375, height: 812, label: "mobile-375x812" },
					]) {
						await studentPage.setViewportSize({
							width: vp.width,
							height: vp.height,
						});
						await studentPage.evaluate(() =>
							document.documentElement.classList.remove("dark"),
						);
						await writingCard.scrollIntoViewIfNeeded();
						const lightOverflow = await studentPage.evaluate(
							() =>
								document.documentElement.scrollWidth >
								document.documentElement.clientWidth,
						);
						expect(lightOverflow).toBe(false);
						await studentPage.screenshot({
							path: reportPath(`863-student-result-light-${vp.label}.png`),
						});
						await studentPage.evaluate(() =>
							document.documentElement.classList.add("dark"),
						);
						await writingCard.scrollIntoViewIfNeeded();
						const darkOverflow = await studentPage.evaluate(
							() =>
								document.documentElement.scrollWidth >
								document.documentElement.clientWidth,
						);
						expect(darkOverflow).toBe(false);
						await studentPage.screenshot({
							path: reportPath(`863-student-result-dark-${vp.label}.png`),
						});
					}
					await studentPage.evaluate(() =>
						document.documentElement.classList.remove("dark"),
					);
				} else if (!potIssue) {
					await studentPage.setViewportSize({ width: 1440, height: 900 });
					await studentPage.screenshot({
						path: reportPath(
							"748-student-placement-graded-desktop-1440x900.png",
						),
					});
				}
			} finally {
				await studentContext.close();
				await teacherContext.close();
			}
		});

		test("Speaking UI tinh gọn, đếm giây giữa màn hình, nút tròn đỏ Pause, retry tối đa 2 lần/câu và xác nhận kết thúc sớm (#780)", async ({
			browser,
		}) => {
			test.setTimeout(180_000);
			const studentContext = await browser.newContext();
			const studentPage = await studentContext.newPage();
			const email = `e2e-speaking-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@test.local`;

			await installSyntheticSpeakingDevice(studentPage);

			try {
				await studentPage.goto(`${LMS_ORIGIN}/login`);
				await studentPage.locator("#tab-signup").click();
				await studentPage.locator("#signup-name").fill("Học Viên Speaking 780");
				await studentPage.locator("#signup-email").fill(email);
				await studentPage.locator("#signup-password").fill("password-8chars");
				await studentPage
					.locator("#signup-confirm-password")
					.fill("password-8chars");
				await studentPage.locator("#signup-accept-terms").check();
				await studentPage
					.locator("#panel-signup button[type='submit']")
					.click();
				await expect(
					studentPage.getByText("Email chưa được xác thực"),
				).toBeVisible({ timeout: 15_000 });
				await verifyStudentEmailFromMailLog(studentPage, email);
				await completeStudentOnboarding(studentPage);
				await expect(studentPage).toHaveURL(
					new RegExp(`^${STUDENT_BASE_URL}/?$`),
					{ timeout: 20_000 },
				);

				await studentPage.goto(`${STUDENT_BASE_URL}/placement-test`);
				await expect(
					studentPage.getByTestId("placement-intro-card"),
				).toBeVisible({ timeout: 15_000 });
				await studentPage.getByTestId("start-placement-test-btn").click();
				await studentPage.getByTestId("placement-tab-speaking").click();

				const speakingStep = studentPage.getByTestId("placement-step-speaking");
				await expect(speakingStep).toBeVisible();
				await expect(speakingStep.locator("ol")).toHaveCount(0);

				const potIssue = process.env.CAPTURE_POT_ISSUE?.trim();
				const speakingTab = studentPage.getByTestId("placement-tab-speaking");
				const placementTablist = studentPage.getByRole("tablist", {
					name: "5 phần bài kiểm tra đầu vào",
				});
				await expect(placementTablist).toBeVisible();

				// #782: kiểm tra độ tương phản dark mode ngay tại frame 0ms (không dùng expect.poll)
				// và sau 200ms settle, trước khi bắt đầu đếm giờ 20s của câu Speaking.
				await studentPage.setViewportSize({ width: 1440, height: 900 });
				try {
					const at0ms = await measurePlacementTabContrast(
						studentPage,
						"placement-tab-speaking",
						{ addDarkClassSync: true },
					);
					expect(at0ms.textContrast).toBeGreaterThanOrEqual(4.5);
					expect(at0ms.borderTopWidth).toBeGreaterThanOrEqual(1);
					expect(at0ms.borderTopStyle).not.toBe("none");
					expect(at0ms.borderContrast).toBeGreaterThanOrEqual(3.0);

					await studentPage.waitForTimeout(200);
					const at200ms = await measurePlacementTabContrast(
						studentPage,
						"placement-tab-speaking",
					);
					expect(at200ms.textContrast).toBeGreaterThanOrEqual(4.5);
					expect(at200ms.borderContrast).toBeGreaterThanOrEqual(3.0);
				} finally {
					await studentPage.evaluate(() =>
						document.documentElement.classList.remove("dark"),
					);
				}

				// Kiểm tra auto-scroll tab active trên mobile 375x812 & reflow 320x568
				for (const vp of [
					{ width: 375, height: 812 },
					{ width: 320, height: 568 },
				]) {
					await studentPage.setViewportSize(vp);
					await expect
						.poll(async () =>
							studentPage.evaluate((viewportWidth) => {
								const list = document.querySelector<HTMLElement>(
									'[role="tablist"][aria-label="5 phần bài kiểm tra đầu vào"]',
								);
								const tab = document.querySelector<HTMLElement>(
									'[data-testid="placement-tab-speaking"]',
								);
								if (!list || !tab) return false;
								const listRect = list.getBoundingClientRect();
								const tabRect = tab.getBoundingClientRect();
								return (
									list.scrollWidth > list.clientWidth &&
									list.scrollLeft > 0 &&
									listRect.width <= viewportWidth &&
									tabRect.left >= listRect.left - 1 &&
									tabRect.right <= listRect.right + 1 &&
									document.documentElement.scrollWidth <=
										document.documentElement.clientWidth
								);
							}, vp.width),
						)
						.toBe(true);
					await expect(speakingTab).toBeVisible();
				}

				if (potIssue === "782") {
					try {
						for (const vp of VIEWPORTS) {
							await studentPage.setViewportSize({
								width: vp.width,
								height: vp.height,
							});
							await studentPage.evaluate(() =>
								document.documentElement.classList.remove("dark"),
							);
							await studentPage.waitForTimeout(200);
							await studentPage.screenshot({
								path: reportPath(`782-placement-tabs-${vp.label}-light.png`),
							});
							await studentPage.evaluate(() =>
								document.documentElement.classList.add("dark"),
							);
							await studentPage.waitForTimeout(200);
							await studentPage.screenshot({
								path: reportPath(`782-placement-tabs-${vp.label}-dark.png`),
							});
						}
					} finally {
						await studentPage.evaluate(() =>
							document.documentElement.classList.remove("dark"),
						);
						await studentPage.setViewportSize({ width: 1440, height: 900 });
					}
				}

				// Kiểm tra :focus-visible bằng điều hướng bàn phím Tab ở desktop
				await studentPage.setViewportSize({ width: 1440, height: 900 });
				const unfocusedBoxShadow = await speakingTab.evaluate(
					(el) => getComputedStyle(el).boxShadow,
				);
				await studentPage.getByTestId("placement-tab-writing").focus();
				await studentPage.keyboard.press("Tab");
				await expect(speakingTab).toBeFocused();
				const focusVisibleInfo = await speakingTab.evaluate((el) => ({
					matchesFocusVisible: el.matches(":focus-visible"),
					boxShadow: getComputedStyle(el).boxShadow,
				}));
				expect(focusVisibleInfo.matchesFocusVisible).toBe(true);
				expect(focusVisibleInfo.boxShadow).not.toBe("none");
				expect(focusVisibleInfo.boxShadow).not.toBe(unfocusedBoxShadow);
				await speakingTab.evaluate((el) => (el as HTMLElement).blur());

				await studentPage
					.getByRole("button", { name: /Bắt đầu làm bài Speaking/ })
					.click();

				await expect(
					studentPage.getByTestId("speaking-prep-stage"),
				).toBeVisible({ timeout: 5000 });
				await expect(
					studentPage.getByTestId("speaking-prep-timer"),
				).toBeVisible();
				if (potIssue && potIssue !== "782") {
					await studentPage.setViewportSize({ width: 1440, height: 900 });
					await studentPage.screenshot({
						path: reportPath(
							`${potIssue}-student-speaking-prep-desktop-1440x900.png`,
						),
					});
				}

				await studentPage.getByRole("button", { name: /Trả lời ngay/ }).click();
				await expect(
					studentPage.getByTestId("speaking-answer-stage"),
				).toBeVisible();
				const pauseBtn = studentPage.getByRole("button", {
					name: "Dừng ghi âm câu hiện tại",
				});
				await expect(pauseBtn).toBeVisible();

				// Kiểm tra xác nhận kết thúc sớm
				await studentPage
					.getByRole("button", { name: "Kết thúc phần Speaking" })
					.click();
				await expect(
					studentPage.getByTestId("speaking-early-finish-confirm"),
				).toBeVisible();
				await studentPage
					.getByRole("button", { name: "Tiếp tục làm bài" })
					.click();

				// Chụp 3 viewport + dark mode + reflow 320px ở trạng thái ghi âm
				for (const vp of [
					...VIEWPORTS,
					{ width: 320, height: 568, label: "reflow-320x568" },
				] as const) {
					await studentPage.setViewportSize({
						width: vp.width,
						height: vp.height,
					});
					await studentPage.waitForTimeout(300);
					const noOverflow = await studentPage.evaluate(
						() =>
							document.documentElement.scrollWidth <=
							document.documentElement.clientWidth,
					);
					expect(
						noOverflow,
						`Student Speaking không tràn ngang ở ${vp.label}`,
					).toBe(true);
					if (potIssue && potIssue !== "782" && vp.label !== "reflow-320x568") {
						await studentPage.screenshot({
							path: reportPath(
								`${potIssue}-student-speaking-answer-${vp.label}.png`,
							),
						});
					}
				}
				if (potIssue && potIssue !== "782") {
					await studentPage.setViewportSize({ width: 1440, height: 900 });
					await studentPage.evaluate(() =>
						document.documentElement.classList.add("dark"),
					);
					await studentPage.waitForTimeout(200);
					await studentPage.screenshot({
						path: reportPath(
							`${potIssue}-student-speaking-answer-desktop-dark.png`,
						),
					});
					await studentPage.evaluate(() =>
						document.documentElement.classList.remove("dark"),
					);
				}
				await studentPage.setViewportSize({ width: 1440, height: 900 });

				// Dừng lượt ghi đầu & thử retry tối đa 2 lần
				await studentPage.waitForTimeout(400);
				await pauseBtn.click();
				await expect(
					studentPage.getByTestId("speaking-paused-stage"),
				).toBeVisible();

				const retryBtn = studentPage.getByRole("button", {
					name: /Ghi lại câu này|Đã hết lượt ghi lại/,
				});
				await expect(retryBtn).toContainText("còn 2/2");
				await retryBtn.click();
				await studentPage.waitForTimeout(300);
				await pauseBtn.click();
				await expect(retryBtn).toContainText("còn 1/2");
				await retryBtn.click();
				await studentPage.waitForTimeout(300);
				await pauseBtn.click();
				await expect(retryBtn).toBeDisabled();
				await expect(retryBtn).toContainText("0/2");

				// Kết thúc sớm (có lưu bản ghi câu 1) -> review box không có "Ghi lại từ đầu"
				await studentPage
					.getByRole("button", { name: "Kết thúc phần Speaking" })
					.click();
				await studentPage
					.getByRole("button", { name: "Xác nhận kết thúc sớm" })
					.click();
				const reviewBox = studentPage.getByTestId("speaking-review-box");
				await expect(reviewBox).toBeVisible({ timeout: 10_000 });
				await expect(
					reviewBox.getByRole("button", { name: /Ghi lại từ đầu/ }),
				).toHaveCount(0);
			} finally {
				await studentContext.close();
			}
		});

		test("khôi phục Speaking bị pending_upload: tải lại trang mất bản ghi tạm -> ghi âm lại đúng đề -> cấp token mới & upload thành công -> giáo viên nghe được audio", async ({
			browser,
		}) => {
			test.setTimeout(180_000);
			const teacherContext = await browser.newContext();
			const teacherPage = await teacherContext.newPage();
			await ensurePlacementPublished(teacherPage);

			const studentContext = await browser.newContext();
			const studentPage = await studentContext.newPage();
			await installSyntheticSpeakingDevice(studentPage);
			const email = `e2e-speaking-recover-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@test.local`;

			try {
				await studentPage.goto(`${LMS_ORIGIN}/login`);
				await studentPage.locator("#tab-signup").click();
				await studentPage
					.locator("#signup-name")
					.fill("Học Viên Khôi Phục Speaking");
				await studentPage.locator("#signup-email").fill(email);
				await studentPage.locator("#signup-password").fill("password-8chars");
				await studentPage
					.locator("#signup-confirm-password")
					.fill("password-8chars");
				await studentPage.locator("#signup-accept-terms").check();
				await studentPage
					.locator("#panel-signup button[type='submit']")
					.click();
				await expect(
					studentPage.getByText("Email chưa được xác thực"),
				).toBeVisible({ timeout: 15_000 });
				await verifyStudentEmailFromMailLog(studentPage, email);
				await completeStudentOnboarding(studentPage);
				await expect(studentPage).toHaveURL(
					new RegExp(`^${STUDENT_BASE_URL}/?$`),
					{ timeout: 20_000 },
				);

				// 1. Vào bài test, điền Writing và ghi âm Speaking lượt 1
				await studentPage.goto(`${STUDENT_BASE_URL}/placement-test`);
				await expect(
					studentPage.getByTestId("placement-intro-card"),
				).toBeVisible({ timeout: 15_000 });
				await studentPage.getByTestId("start-placement-test-btn").click();
				await studentPage.getByTestId("placement-tab-writing").click();
				await studentPage
					.locator("textarea")
					.fill(
						"I enjoy studying English because it helps me communicate confidently at work and travel abroad.",
					);
				await studentPage.getByTestId("placement-tab-speaking").click();
				await studentPage
					.getByRole("button", { name: /Bắt đầu làm bài Speaking/ })
					.click();
				await expect(
					studentPage.getByTestId("speaking-prep-stage"),
				).toBeVisible({ timeout: 5000 });
				await studentPage.getByRole("button", { name: /Trả lời ngay/ }).click();
				await studentPage.waitForTimeout(350);
				await studentPage
					.getByRole("button", { name: "Kết thúc phần Speaking" })
					.click();
				await studentPage
					.getByRole("button", { name: "Xác nhận kết thúc sớm" })
					.click();
				await expect(
					studentPage.getByTestId("speaking-review-box"),
				).toBeVisible({ timeout: 10_000 });

				// 2. Giả lập lỗi không retry được (415) ở lượt PUT đầu để bài rơi vào pending_upload
				let blockInitialUpload = true;
				await studentPage.route(
					"**/api/student/placement-test/submissions/*/speaking",
					async (route) => {
						if (blockInitialUpload && route.request().method() === "PUT") {
							await route.fulfill({
								status: 415,
								contentType: "application/json",
								body: JSON.stringify({ error: "unsupported media type" }),
							});
							return;
						}
						await route.continue();
					},
				);

				await studentPage.getByTestId("submit-placement-test-btn").click();
				const confirmBox = studentPage.getByTestId(
					"placement-unanswered-confirm",
				);
				if (await confirmBox.isVisible()) {
					await confirmBox
						.getByRole("button", { name: "Vẫn nộp bài ngay" })
						.click();
				}

				await expect(
					studentPage.getByTestId("placement-pending-view"),
				).toBeVisible({ timeout: 20_000 });
				await expect(
					studentPage.getByTestId("pending-speaking-status"),
				).toHaveText("Chưa tải lên được bài nói");
				await expect(
					studentPage.getByTestId("retry-speaking-upload-btn"),
				).toBeVisible();

				// 3. Xóa IndexedDB backup + reload để mô phỏng tình huống mở lại sau khi đóng in-app browser
				blockInitialUpload = false;
				await studentPage.evaluate(async () => {
					await new Promise<void>((resolve) => {
						const req = indexedDB.deleteDatabase(
							"msmy_student_placement_speaking_v1",
						);
						req.onsuccess = () => resolve();
						req.onerror = () => resolve();
						req.onblocked = () => resolve();
					});
				});
				await studentPage.reload();

				await expect(
					studentPage.getByTestId("placement-pending-view"),
				).toBeVisible({ timeout: 20_000 });
				await expect(
					studentPage.getByTestId("pending-speaking-status"),
				).toHaveText("Chưa tải lên được bài nói");
				const rerecordBtn = studentPage.getByTestId("rerecord-speaking-btn");
				await expect(rerecordBtn).toBeVisible({ timeout: 10_000 });
				await expect(studentPage.locator('input[type="file"]')).toHaveCount(0);

				// Kiểm tra 3 viewport + dark mode + 320px reflow cho màn hình pending_upload có nút ghi âm lại
				const potTag = process.env.CAPTURE_SPEAKING_RECOVERY_POT?.trim();
				for (const vp of [
					...VIEWPORTS,
					{ width: 320, height: 568, label: "reflow-320x568" },
				] as const) {
					await studentPage.setViewportSize({
						width: vp.width,
						height: vp.height,
					});
					await studentPage.waitForTimeout(250);
					const noOverflow = await studentPage.evaluate(
						() =>
							document.documentElement.scrollWidth <=
							document.documentElement.clientWidth,
					);
					expect(
						noOverflow,
						`Màn pending_upload recovery không tràn ngang ở ${vp.label}`,
					).toBe(true);
					if (potTag && vp.label !== "reflow-320x568") {
						if (vp.label === "mobile-375x812") {
							await rerecordBtn.scrollIntoViewIfNeeded();
						}
						await studentPage.screenshot({
							path: reportPath(
								`${potTag}-speaking-recovery-pending-${vp.label}.png`,
							),
						});
					}
				}
				if (potTag) {
					await studentPage.setViewportSize({ width: 1440, height: 900 });
					await studentPage.evaluate(() =>
						document.documentElement.classList.add("dark"),
					);
					await studentPage.waitForTimeout(200);
					await studentPage.screenshot({
						path: reportPath(
							`${potTag}-speaking-recovery-pending-desktop-dark.png`,
						),
					});
					await studentPage.evaluate(() =>
						document.documentElement.classList.remove("dark"),
					);
				}
				await studentPage.setViewportSize({ width: 1440, height: 900 });

				// 4. Bấm Ghi âm lại -> hoàn thành thu âm -> tải lên bằng token cấp mới -> Đã gửi bài nói
				await rerecordBtn.click();
				const recoveryPanel = studentPage.getByTestId(
					"speaking-recovery-panel",
				);
				await expect(recoveryPanel).toBeVisible();
				await recoveryPanel
					.getByRole("button", { name: /Bắt đầu làm bài Speaking/ })
					.click();
				await expect(
					recoveryPanel.getByTestId("speaking-prep-stage"),
				).toBeVisible({ timeout: 5000 });
				await recoveryPanel
					.getByRole("button", { name: /Trả lời ngay/ })
					.click();
				await studentPage.waitForTimeout(350);
				await recoveryPanel
					.getByRole("button", { name: "Kết thúc phần Speaking" })
					.click();
				await recoveryPanel
					.getByRole("button", { name: "Xác nhận kết thúc sớm" })
					.click();
				await expect(
					recoveryPanel.getByTestId("speaking-review-box"),
				).toBeVisible({ timeout: 10_000 });

				await Promise.all([
					studentPage.waitForResponse(
						(res) =>
							/\/api\/student\/placement-test\/submissions\/[^/]+\/speaking-upload-token$/.test(
								res.url(),
							) &&
							res.request().method() === "POST" &&
							res.status() === 200,
					),
					studentPage.waitForResponse(
						(res) =>
							/\/api\/student\/placement-test\/submissions\/[^/]+\/speaking$/.test(
								res.url(),
							) &&
							res.request().method() === "PUT" &&
							res.status() === 200,
					),
					studentPage.getByTestId("upload-recovered-speaking-btn").click(),
				]);

				await expect(
					studentPage.getByTestId("pending-speaking-status"),
				).toHaveText("Đã gửi bài nói", { timeout: 15_000 });
				await expect(
					studentPage.getByTestId("speaking-upload-success-banner"),
				).toBeVisible();
				if (potTag) {
					await studentPage.setViewportSize({ width: 1440, height: 900 });
					await studentPage.waitForTimeout(200);
					await studentPage.screenshot({
						path: reportPath(
							`${potTag}-speaking-recovery-uploaded-desktop-1440x900.png`,
						),
					});
				}

				// 5. Giáo viên mở trang học viên thấy trình phát audio Speaking (không còn báo chưa tải lên)
				const db = await openDb();
				let studentId = "";
				try {
					const sRow = await db.execute({
						sql: "SELECT id FROM student WHERE lower(trim(email)) = lower(?) LIMIT 1",
						args: [email],
					});
					studentId = String(sRow.rows[0]?.id ?? "");
					expect(studentId).not.toBe("");
				} finally {
					db.close();
				}

				await teacherPage.goto(`${TEACHER_BASE_URL}/students/${studentId}`);
				await expect(
					teacherPage.getByTestId("placement-submission-panel"),
				).toBeVisible({ timeout: 20_000 });
				await expect(
					teacherPage.getByTestId("speaking-media-player"),
				).toBeVisible({ timeout: 15_000 });
				await expect(
					teacherPage.getByText("File ghi âm Speaking chưa hoàn tất tải lên."),
				).toHaveCount(0);
			} finally {
				await studentContext.close();
				await teacherContext.close();
			}
		});
	});
