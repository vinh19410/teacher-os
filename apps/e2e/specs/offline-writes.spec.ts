import { createClient } from "@libsql/client";
import { expect, type Page, test } from "@playwright/test";
import {
	chooseFreeInvoiceAmount,
	isoInDaysFromTodayVN,
	orgIdForTeacherEmail,
	seedStudent,
	signUpViaApi,
	vietnamTodayISO,
} from "./helpers";
import { seedDatedClass } from "./helpers-dated-class";

/**
 * Bấm nút ghi lúc mất mạng: báo lỗi ngay, và có mạng lại thì không tự gửi. Người bấm có
 * thể đã bỏ ý định, nên chỉ lần bấm mới gửi được.
 */

const isWrite = (method: string) => method !== "GET" && method !== "HEAD";

/** Có mạng lại, rồi xác nhận trình duyệt không tự gửi yêu cầu ghi nào. */
async function reconnectSendsNothing(page: Page): Promise<void> {
	const sent: string[] = [];
	page.on("request", (req) => {
		if (req.url().includes("/api/") && isWrite(req.method())) {
			sent.push(`${req.method()} ${new URL(req.url()).pathname}`);
		}
	});
	await page.context().setOffline(false);
	await page.waitForTimeout(1_000);
	expect(sent).toEqual([]);
}

test("xóa mẫu tin nhắn", async ({ page }) => {
	await signUpViaApi(page);
	await page.goto("/teacher/templates");
	const deleteButton = page
		.locator('[data-testid^="template-delete-btn-"]')
		.first();
	const label = (await deleteButton.getAttribute("aria-label")) as string;
	await deleteButton.click();

	await page.context().setOffline(true);
	await page.getByTestId("template-delete-confirm-btn").click();
	await expect(page.getByText("Không xóa được mẫu tin nhắn.")).toBeVisible();
	await reconnectSendsNothing(page);
	await expect(page.getByRole("button", { name: label })).toHaveCount(1);

	await page.getByTestId("template-delete-confirm-btn").click();
	await expect(page.getByText("Đã xóa mẫu tin nhắn.")).toBeVisible();
	await expect(page.getByRole("button", { name: label })).toHaveCount(0);
});

test("gửi báo cáo tuần", async ({ page }) => {
	const teacherEmail = await signUpViaApi(page);
	await seedDatedClass(page, {
		name: "Lớp Báo Cáo",
		startDate: vietnamTodayISO(),
		schedule: { start: "18:00", end: "19:30" },
		sessionsTotal: 2,
		students: { teacherEmail, names: ["An Nguyễn"] },
	});
	await page.goto("/teacher/analytics?tab=weekly-report");
	await page.getByTestId("weekly-report-send-now-btn").click();

	await page.context().setOffline(true);
	await page.getByTestId("weekly-report-send-confirm-btn").click();
	await expect(
		page.getByText("Không thể gửi báo cáo tuần lúc này. Vui lòng thử lại."),
	).toBeVisible();
	await reconnectSendsNothing(page);
});

test("điểm danh", async ({ page }) => {
	const teacherEmail = await signUpViaApi(page);
	const today = vietnamTodayISO();
	await seedDatedClass(page, {
		name: "Lớp Mất Mạng",
		startDate: today,
		schedule: { start: "18:00", end: "19:30" },
		sessionsTotal: 2,
		students: { teacherEmail, names: ["An Nguyễn"] },
	});
	await page.goto(`/teacher/attendance?date=${today}`);
	await page.getByRole("button", { name: /Lớp Mất Mạng/ }).click();
	await page
		.getByRole("radiogroup", { name: "Trạng thái điểm danh của An Nguyễn" })
		.getByRole("radio", { name: "Có mặt" })
		.click();

	await page.context().setOffline(true);
	await page.getByRole("button", { name: "Lưu điểm danh ca học" }).click();
	await expect(
		page.getByText("Không thể lưu điểm danh. Vui lòng thử lại."),
	).toBeVisible();
	await reconnectSendsNothing(page);
});

test("thu tiền", async ({ page }) => {
	const teacherEmail = await signUpViaApi(page);
	const orgId = await orgIdForTeacherEmail(teacherEmail);
	const name = "Bình Trần";
	const student = await seedStudent({
		teacherEmail,
		name,
		phone: "0901112222",
	});
	const classId = crypto.randomUUID();
	const now = Date.now();
	const db = createClient({
		url: `file:${new URL("../local.db", import.meta.url).pathname}`,
	});
	try {
		await db.execute("PRAGMA busy_timeout = 5000;");
		await db.execute({
			sql: `INSERT INTO class (id, org_id, name, level, type, skills, mode, schedule, sessions_total, sessions_done, status, start_date, created_at)
				VALUES (?, ?, 'Lớp Thu Tiền', 'Band 6.5', 'ielts', '["Writing"]', 'Online', '', 12, 0, 'active', '01/10', ?)`,
			args: [classId, orgId, now],
		});
		await db.execute({
			sql: `INSERT INTO enrollment (id, org_id, class_id, student_id, status, created_at)
				VALUES (?, ?, ?, ?, 'active', ?)`,
			args: [crypto.randomUUID(), orgId, classId, student.id, now],
		});
	} finally {
		db.close();
	}
	await page.goto("/teacher/debts");
	await page.getByTestId("create-invoice").click();
	const invoice = page.getByRole("dialog");
	await chooseFreeInvoiceAmount(invoice);
	const select = invoice.getByLabel("Học viên *");
	await select.selectOption(
		(await select
			.locator("option", { hasText: name })
			.getAttribute("value")) as string,
	);
	await invoice.getByLabel("Số tiền (VND) *").fill("4500000");
	await invoice.getByLabel("Ngày đến hạn *").fill(isoInDaysFromTodayVN(10));
	await invoice
		.getByRole("button", { name: "Tạo hóa đơn", exact: true })
		.click();
	await expect(invoice).toBeHidden();
	await page.getByRole("button", { name: `Thu tiền cho ${name}` }).click();
	const payment = page.getByRole("dialog");
	await payment.getByRole("button", { name: /^Thu toàn bộ/ }).click();

	await page.context().setOffline(true);
	await payment
		.getByRole("button", { name: "Lưu phiếu thu học phí", exact: true })
		.click();
	await expect(payment.getByRole("alert")).toContainText(
		"Không xác định được kết quả",
	);
	await reconnectSendsNothing(page);
	await expect(payment).toBeVisible();
});
