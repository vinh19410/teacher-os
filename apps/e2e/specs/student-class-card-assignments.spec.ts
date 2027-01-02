import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { expect, type Page, test } from "@playwright/test";
import {
	addDaysISO,
	verifyStudentEmailFromMailLog,
	vietnamTodayISO,
} from "./helpers";
import {
	type QuizFixture,
	seedQuizFixture,
	seedSubmittedEssay,
} from "./helpers-quiz";
import { LMS_ORIGIN, STUDENT_BASE_URL } from "./origins";

/**
 * #1448 — Assignment rows inside student ClassCard stay readable across
 * 320px, 375px, 768px, 1024px, and 1440px viewports, wrap long status badges
 * ("Đã nộp — Đang chờ giáo viên chấm" / "Đã nộp trễ — Đang chờ giáo viên chấm")
 * without overflow, preserve dividers (`divide-y`), and keep multi-part test
 * delivery rows intact.
 */
const PASSWORD = "password-8chars";
const runToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const studentEmail = `card.mobile.${runToken}@test.local`;
const teacherName = "Cô Lan";
const teacherEmail = `lan.card.${runToken}@test.local`;
const className = "IELTS Foundation 5.5";
const deliveryKey = `delivery-1448-${runToken}`;
const deliveryTitle = "Đề giữa khóa IELTS";

const LONG_TITLE =
	"Bài tập thực hành đọc hiểu học thuật về biến đổi khí hậu và đô thị hóa toàn cầu";
const BADGE_WAITING = "Đã nộp — Đang chờ giáo viên chấm";
const BADGE_LATE_WAITING = "Đã nộp trễ — Đang chờ giáo viên chấm";

let fixture: QuizFixture;

function openDb() {
	return createClient({
		url: `file:${fileURLToPath(new URL("../local.db", import.meta.url))}`,
	});
}

async function signIn(page: Page): Promise<void> {
	await page.goto(`${LMS_ORIGIN}/login`);
	await page.locator("#tab-signin").click();
	await page.locator("#signin-email").fill(studentEmail);
	await page.locator("#signin-password").fill(PASSWORD);
	await page.locator("#panel-signin button[type='submit']").click();
	await expect(page).toHaveURL(new RegExp(`^${STUDENT_BASE_URL}/?$`), {
		timeout: 30_000,
	});
	await page.goto(`${STUDENT_BASE_URL}/classes`);
	await expect(
		page.getByRole("heading", { level: 1, name: "Lớp học của tôi" }),
	).toBeVisible();
}

test.beforeAll(async ({ browser }) => {
	const today = vietnamTodayISO();
	const yesterday = addDaysISO(today, -1);

	fixture = await seedQuizFixture({
		orgName: `Lan IELTS Studio ${runToken}`,
		className,
		studentName: "Phạm Bảo Ngọc",
		studentEmail,
		teacher: { name: teacherName, email: teacherEmail },
		classMeta: {
			level: "IELTS 5.5",
			mode: "Online",
			schedule: '{"days":[1,3,5],"start":"18:00","end":"19:30"}',
			startDate: "2026-12-01",
		},
		lessons: [
			{
				date: addDaysISO(today, -2),
				time: "18:00",
				dur: 90,
				status: "completed",
				topic: "Reading Skimming",
			},
			{
				date: addDaysISO(today, 2),
				time: "18:00",
				dur: 90,
				status: "upcoming",
				topic: "Writing Task 1 — Line graphs",
			},
		],
		prompts: [
			// 0–3: standard pending assignments
			{
				title: "Đọc hiểu: Một ngày của An",
				skill: "reading",
				part: "p1",
				type: "mcq",
				note: "",
				passage: "<p>An là học sinh chăm chỉ.</p>",
				questions: [
					{
						stem: "Q1?",
						opts: ["A", "B"],
						answer: "A",
						alts: "",
					},
				],
			},
			{
				title: "Nghe điền từ: Trái cây lạ",
				skill: "listening",
				part: "p1",
				type: "gap",
				note: "",
				passage: "<p>Track 1</p>",
				questions: [
					{ stem: "Fruit: ___", opts: null, answer: "mango", alts: "" },
				],
			},
			{
				title: "Viết Task 1: Biểu đồ năng lượng",
				skill: "writing",
				part: "task1",
				type: "essay",
				note: "",
				passage: "",
				prompt: "<p>Describe the chart.</p>",
				questions: [],
			},
			{
				title: "Nói Part 2: Địa điểm yêu thích",
				skill: "speaking",
				part: "p2",
				type: "cue",
				note: "",
				passage: "",
				cueTopic: "a place you like",
				cuePoints: "where\nwhen\nwhy",
				questions: [],
			},
			// 4: long Vietnamese title
			{
				title: LONG_TITLE,
				skill: "reading",
				part: "p2",
				type: "mcq",
				note: "",
				passage: "<p>Climate change and urbanization.</p>",
				questions: [
					{
						stem: "Q1?",
						opts: ["A", "B"],
						answer: "A",
						alts: "",
					},
				],
			},
			// 5: submitted Writing essay ("Đã nộp — Đang chờ giáo viên chấm")
			{
				title: "Viết Task 2: Học từ xa",
				skill: "writing",
				part: "task2",
				type: "essay",
				note: "",
				passage: "",
				prompt: "<p>Remote learning essay.</p>",
				questions: [],
			},
			// 6: late submitted Writing essay ("Đã nộp trễ — Đang chờ giáo viên chấm")
			{
				title: "Viết Task 2: Giao thông công cộng",
				skill: "writing",
				part: "task2",
				type: "essay",
				note: "",
				passage: "",
				prompt: "<p>Public transport essay.</p>",
				questions: [],
			},
			// 7–9: 3-part test delivery collapsed to 1 row ("Bộ đề · 1/3 phần")
			{
				title: "Phần 1: Reading",
				skill: "reading",
				part: "p1",
				type: "mcq",
				note: "",
				passage: "<p>Part 1 passage.</p>",
				questions: [
					{
						stem: "Q1?",
						opts: ["A", "B"],
						answer: "A",
						alts: "",
					},
				],
			},
			{
				title: "Phần 2: Listening",
				skill: "listening",
				part: "p1",
				type: "gap",
				note: "",
				passage: "<p>Part 2 audio.</p>",
				questions: [{ stem: "Word: ___", opts: null, answer: "sun", alts: "" }],
			},
			{
				title: "Phần 3: Writing",
				skill: "writing",
				part: "task2",
				type: "essay",
				note: "",
				passage: "",
				prompt: "<p>Part 3 prompt.</p>",
				questions: [],
			},
		],
	});

	const waitingId = fixture.assignmentIds[5];
	const lateWaitingId = fixture.assignmentIds[6];
	const part0Id = fixture.assignmentIds[7];
	const part1Id = fixture.assignmentIds[8];
	const part2Id = fixture.assignmentIds[9];
	if (!waitingId || !lateWaitingId || !part0Id || !part1Id || !part2Id) {
		throw new Error("seedQuizFixture missing expected assignment IDs");
	}

	await seedSubmittedEssay({
		orgId: fixture.orgId,
		assignmentId: waitingId,
		studentId: fixture.studentId,
		essay: "<p>Remote learning amplifies existing inequality.</p>",
	});

	const nowMs = Date.now();
	const lateDueAtMs = nowMs - 24 * 60 * 60 * 1000;
	await seedSubmittedEssay({
		orgId: fixture.orgId,
		assignmentId: lateWaitingId,
		studentId: fixture.studentId,
		essay: "<p>Public transport reduces urban congestion.</p>",
		submittedAtMs: nowMs,
	});

	const db = openDb();
	await db.execute("PRAGMA busy_timeout = 5000;");
	try {
		await db.execute({
			sql: "UPDATE class_assignment SET due = ?, due_at = ? WHERE id = ?",
			args: [yesterday, lateDueAtMs, lateWaitingId],
		});

		const partIds = [part0Id, part1Id, part2Id];
		for (let pos = 0; pos < partIds.length; pos++) {
			await db.execute({
				sql: `UPDATE class_assignment
					SET test_delivery_key = ?, test_title = ?, test_position = ?
					WHERE id = ?`,
				args: [deliveryKey, deliveryTitle, pos, partIds[pos] ?? ""],
			});
		}

		const submittedIso = new Date(nowMs - 60_000).toISOString();
		await db.execute({
			sql: `INSERT INTO quiz_attempt
					(id, org_id, assignment_id, student_id, status, questions_snapshot, answers, essay, started_at, submitted_at)
				VALUES (?,?,?,?,'submitted','[]','{}','',?,?)`,
			args: [
				crypto.randomUUID(),
				fixture.orgId,
				part0Id,
				fixture.studentId,
				nowMs - 600_000,
				nowMs - 60_000,
			],
		});
		await db.execute({
			sql: `UPDATE class_assignment_target SET submitted_at = ?
				WHERE assignment_id = ? AND student_id = ?`,
			args: [submittedIso, part0Id, fixture.studentId],
		});
	} finally {
		db.close();
	}

	const context = await browser.newContext();
	const page = await context.newPage();
	await page.goto(`${LMS_ORIGIN}/login`);
	await page.locator("#tab-signup").click();
	await page.locator("#signup-name").fill("Phạm Bảo Ngọc");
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
	await context.close();
});

test("assignment rows stay readable without overflow from 320px to 1440px", async ({
	page,
}) => {
	await signIn(page);

	const card = page.getByTestId("class-card").filter({ hasText: className });
	await expect(card).toBeVisible();
	await expect(card).not.toContainText(teacherEmail);
	await expect(card.locator('a[href^="mailto:"]')).toHaveCount(0);

	// 10 seeded assignments collapse to 8 rows (3-part test becomes 1 row).
	const testRowLink = card.getByRole("link", {
		name: `Mở bộ đề: ${deliveryTitle}`,
	});
	await expect(testRowLink).toHaveAttribute(
		"href",
		`/student/learn/tests/${deliveryKey}`,
	);
	await expect(testRowLink).toContainText("Bộ đề · 1/3 phần");

	const listContainer = card.locator(".\\@container").first();
	await expect(listContainer).toBeVisible();
	await expect(listContainer.locator(":scope > a")).toHaveCount(8);

	// Focus check on stretched class card link.
	const classLink = card.getByRole("link", { name: className });
	await classLink.focus();
	await expect(classLink).toBeFocused();

	const viewports = [
		{ width: 320, height: 812, stacked: true },
		{ width: 375, height: 812, stacked: true },
		{ width: 768, height: 1024, stacked: true },
		{ width: 1024, height: 768, stacked: true },
		{ width: 1440, height: 900, stacked: false },
	] as const;

	for (const vp of viewports) {
		await page.setViewportSize({ width: vp.width, height: vp.height });
		await card.scrollIntoViewIfNeeded();
		await page.waitForTimeout(150);

		const report = await listContainer.evaluate(
			(container, { badgeWaiting, badgeLateWaiting }) => {
				const docOverflow =
					document.documentElement.scrollWidth >
					document.documentElement.clientWidth;

				const listRect = container.getBoundingClientRect();
				const links = Array.from(
					container.querySelectorAll(":scope > a"),
				) as HTMLElement[];
				// Tailwind v4 `divide-y` puts border-bottom on `:not(:last-child)` (v3 used border-top).
				const dividersOk = links.slice(0, -1).map((el, i) => {
					const next = links[i + 1];
					if (!next) return false;
					return (
						getComputedStyle(el).borderBottomWidth === "1px" ||
						getComputedStyle(next).borderTopWidth === "1px"
					);
				});
				const firstRow = links[0]?.firstElementChild as HTMLElement | null;
				const rowStyle = firstRow ? getComputedStyle(firstRow) : null;
				const rowInnerWidth = firstRow
					? firstRow.clientWidth -
						Number.parseFloat(rowStyle?.paddingLeft ?? "0") -
						Number.parseFloat(rowStyle?.paddingRight ?? "0")
					: 0;

				const titles = links.map((link) => {
					const row = link.firstElementChild as HTMLElement;
					const titleEl = row.firstElementChild
						?.firstElementChild as HTMLElement;
					const rect = titleEl.getBoundingClientRect();
					return {
						text: titleEl.textContent?.trim() ?? "",
						width: rect.width,
						ratio: rowInnerWidth > 0 ? rect.width / rowInnerWidth : 0,
						clipped: titleEl.scrollWidth > titleEl.clientWidth + 1,
						overflowWrap: getComputedStyle(titleEl).overflowWrap,
					};
				});

				const badgeEls = Array.from(container.querySelectorAll("span")).filter(
					(s) => {
						const t = s.textContent?.trim();
						return t === badgeWaiting || t === badgeLateWaiting;
					},
				);
				const badges = badgeEls.map((el) => {
					const r = el.getBoundingClientRect();
					return {
						text: el.textContent?.trim() ?? "",
						leftOk: r.left >= listRect.left - 1,
						rightOk: r.right <= listRect.right + 1,
						clipped: el.scrollWidth > el.clientWidth + 1,
						overflowWrap: getComputedStyle(el).overflowWrap,
						height: r.height,
						linesApprox: Math.round(
							r.height /
								Number.parseFloat(getComputedStyle(el).lineHeight || "12"),
						),
					};
				});

				// Diagnostic only: verify whether @container places AssignmentLink above stretched ::after.
				const sampleLink = links[0];
				let hitTag = "";
				let hitInsideAssignmentLink = false;
				if (sampleLink) {
					const r = sampleLink.getBoundingClientRect();
					const hit = document.elementFromPoint(
						r.left + r.width / 2,
						r.top + r.height / 2,
					);
					hitTag = hit?.tagName ?? "";
					hitInsideAssignmentLink = hit ? sampleLink.contains(hit) : false;
				}

				return {
					ok: true,
					docOverflow,
					listWidth: Math.round(listRect.width),
					rowInnerWidth: Math.round(rowInnerWidth),
					dividersOk,
					titles,
					badges,
					hitTag,
					hitInsideAssignmentLink,
				};
			},
			{
				badgeWaiting: BADGE_WAITING,
				badgeLateWaiting: BADGE_LATE_WAITING,
			},
		);

		expect(report.ok, `vp=${vp.width} container`).toBe(true);
		if (!report.ok || !report.titles || !report.badges) continue;

		console.log(
			`[1448-geom] vp=${vp.width}x${vp.height} list=${report.listWidth}px inner=${report.rowInnerWidth}px hit=${report.hitTag}/${report.hitInsideAssignmentLink} badges=${JSON.stringify(report.badges.map((b) => ({ t: b.text.slice(0, 12), lines: b.linesApprox, rightOk: b.rightOk, clipped: b.clipped, ow: b.overflowWrap })))}`,
		);

		expect(report.docOverflow, `vp=${vp.width} doc overflow`).toBe(false);
		expect(report.dividersOk, `vp=${vp.width} divide-y between rows`).toEqual(
			Array(7).fill(true),
		);
		expect(
			report.badges,
			`vp=${vp.width} both waiting badges present`,
		).toHaveLength(2);

		for (const badge of report.badges) {
			expect(badge.leftOk, `vp=${vp.width} badge left: ${badge.text}`).toBe(
				true,
			);
			expect(badge.rightOk, `vp=${vp.width} badge right: ${badge.text}`).toBe(
				true,
			);
			expect(badge.clipped, `vp=${vp.width} badge clipped: ${badge.text}`).toBe(
				false,
			);
			expect(
				badge.overflowWrap,
				`vp=${vp.width} badge overflowWrap: ${badge.text}`,
			).toBe("anywhere");
		}

		for (const title of report.titles) {
			expect(
				title.overflowWrap,
				`vp=${vp.width} title overflowWrap: ${title.text}`,
			).toBe("anywhere");
			if (vp.stacked) {
				expect(
					title.ratio,
					`vp=${vp.width} stacked title ratio: ${title.text}`,
				).toBeGreaterThanOrEqual(0.5);
				expect(
					title.clipped,
					`vp=${vp.width} stacked title clipped: ${title.text}`,
				).toBe(false);
			}
		}
	}

	if (process.env.CAPTURE_POT === "1") {
		const reportsDir = fileURLToPath(
			new URL("../../../plans/reports/", import.meta.url),
		);

		const dismissDialogIfOpen = async () => {
			const dialog = page.locator('[role="dialog"]');
			if ((await dialog.count()) > 0 && (await dialog.first().isVisible())) {
				await page.keyboard.press("Escape");
				await expect(dialog).toHaveCount(0);
			}
		};

		// Light mode: 1440, 768, 375, 320
		for (const [w, h, tag] of [
			[1440, 900, "1440"],
			[768, 1024, "768"],
			[375, 812, "375"],
			[320, 812, "320"],
		] as const) {
			await page.setViewportSize({ width: w, height: h });
			await dismissDialogIfOpen();
			await card.scrollIntoViewIfNeeded();
			await page.waitForTimeout(150);
			await page.screenshot({
				path: `${reportsDir}1448-class-card-${tag}-light.png`,
				fullPage: true,
			});
		}

		// Dark mode via ThemeToggle + reload persistence
		await page.setViewportSize({ width: 1440, height: 900 });
		const themeSwitch = page.getByRole("switch", { name: "Giao diện tối" });
		await themeSwitch.click();
		await expect(themeSwitch).toHaveAttribute("aria-checked", "true");
		await page.reload();
		await expect(
			page.getByRole("heading", { level: 1, name: "Lớp học của tôi" }),
		).toBeVisible();
		await dismissDialogIfOpen();
		const darkState = await page.evaluate(() => ({
			hasDarkClass: document.documentElement.classList.contains("dark"),
			storedTheme: localStorage.getItem("theme"),
		}));
		expect(darkState).toEqual({ hasDarkClass: true, storedTheme: "dark" });

		for (const [w, h, tag] of [
			[1440, 900, "1440"],
			[768, 1024, "768"],
			[375, 812, "375"],
		] as const) {
			await page.setViewportSize({ width: w, height: h });
			await card.scrollIntoViewIfNeeded();
			await page.waitForTimeout(150);
			await page.screenshot({
				path: `${reportsDir}1448-class-card-${tag}-dark.png`,
				fullPage: true,
			});
		}
	}
});
