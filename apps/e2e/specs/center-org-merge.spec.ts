/** Gộp một giáo viên vào trung tâm từ màn hình quản trị rồi trả về như cũ. */
import {
	type Browser,
	expect,
	type Locator,
	type Page,
	test,
} from "@playwright/test";
import { adminSignInViaUi, ensureAdminAccount } from "./helpers";
import {
	checkViewports,
	signedInPage,
	unique,
	writeDb,
} from "./helpers-center";
import {
	afterTheWait,
	seedMergeSource,
	seedMergeTarget,
} from "./helpers-org-merge";
import { seedQuizFixture, seedSubmittedEssay } from "./helpers-quiz";
import { ADMIN_BASE_URL, CENTER_BASE_URL, TEACHER_BASE_URL } from "./origins";

const MERGE_URL = `${ADMIN_BASE_URL}/centers/merge`;
const ESSAY = {
	skill: "writing",
	part: "t2",
	type: "essay",
	note: "",
	passage: "<p>Discuss both views.</p>",
	questions: [],
};

/** Mỗi lần gọi là một máy khác của người quản trị. */
async function openMerges(browser: Browser): Promise<Page> {
	const page = await (await browser.newContext()).newPage();
	await adminSignInViaUi(page);
	await page.goto(MERGE_URL);
	await expect(
		page.getByRole("heading", {
			level: 1,
			name: "Gộp giáo viên vào trung tâm",
		}),
	).toBeVisible();
	return page;
}

/** Trên điện thoại, cột cuối của bảng phải thấy được mà không cần cuộn ngang. */
async function fitsOnPhone(page: Page, table: Locator): Promise<void> {
	const before = page.viewportSize();
	await page.setViewportSize({ width: 375, height: 812 });
	const hidden = await table.evaluate(
		(el) => el.scrollWidth - (el.parentElement?.clientWidth ?? 0),
	);
	expect(hidden).toBeLessThanOrEqual(0);
	if (before) await page.setViewportSize(before);
}

/** Chờ hết giờ rồi bấm Hoàn tất ở một máy khác với máy đã bắt đầu. */
async function finishElsewhere(
	browser: Browser,
	request: Parameters<typeof afterTheWait>[0],
	name: string,
	done: RegExp,
	/** Việc phải làm giữa lần bấm Hoàn tất và lúc xong. */
	stopped?: (admin: Page) => Promise<void>,
): Promise<Page> {
	const admin = await openMerges(browser);
	await afterTheWait(request, async () => {
		await admin.reload();
		const finish = admin
			.getByTestId("locked-merge")
			.getByRole("button", { name: "Hoàn tất" });
		await expect(finish).toBeEnabled();
		await checkViewports(admin, name);
		await finish.click();
		await stopped?.(admin);
		await expect(admin.getByText(done)).toBeVisible();
	});
	await expect(admin.getByTestId("locked-merge")).toHaveCount(0);
	return admin;
}

test.describe("Gộp giáo viên vào trung tâm", () => {
	test.setTimeout(300_000);

	test("xem trước, gộp, giáo viên tạm chỉ xem được, hoàn tất rồi hoàn tác", async ({
		browser,
		request,
	}) => {
		await ensureAdminAccount(request);
		const centerName = unique("Trung tâm");
		const targetOrgId = await seedMergeTarget(centerName);
		const { page: owner } = await signedInPage(browser, request, {
			role: "teacher",
			orgId: targetOrgId,
			memberRole: "owner",
		});
		const sourceOrgId = await seedMergeSource(unique("Lớp riêng"));
		const teacherName = unique("Cô Hoa");
		const {
			page: teacher,
			userId: teacherId,
			email: teacherEmail,
		} = await signedInPage(browser, request, {
			role: "teacher",
			orgId: sourceOrgId,
			memberRole: "teacher",
			name: teacherName,
		});

		// Một học viên đã có hồ sơ ở cả hai nơi, một học viên chỉ học với cô giáo.
		const className = unique("IELTS tối");
		const sharedEmail = `${unique("student")}@test.local`;
		const { classId, assignmentIds, studentId } = await seedQuizFixture({
			orgId: sourceOrgId,
			orgName: "",
			className,
			studentName: "Ngọc",
			studentEmail: `${unique("student")}@test.local`,
			prompts: [{ ...ESSAY, title: unique("Viết Task 2") }],
		});
		const attemptId = await seedSubmittedEssay({
			orgId: sourceOrgId,
			assignmentId: assignmentIds[0] ?? "",
			studentId,
			essay: "Some people think that studying online is better.",
			submittedAtMs: Date.now() - 60 * 60_000,
		});
		const centerClass = unique("Lớp của trung tâm");
		const center = await seedQuizFixture({
			orgId: targetOrgId,
			orgName: "",
			className: centerClass,
			studentName: "Minh Trần",
			studentEmail: sharedEmail,
			prompts: [],
		});
		const minhId = crypto.randomUUID();
		const deletedEventId = crypto.randomUUID();
		const invoiceId = crypto.randomUUID();
		const otherInvoiceId = crypto.randomUUID();
		await writeDb([
			{
				sql: "INSERT INTO student (id, org_id, name, email) VALUES (?, ?, ?, ?)",
				args: [minhId, sourceOrgId, "Minh", sharedEmail],
			},
			{
				sql: "INSERT INTO enrollment (id, org_id, class_id, student_id, status) VALUES (?, ?, ?, ?, 'active')",
				args: [crypto.randomUUID(), sourceOrgId, classId, minhId],
			},
			...[deletedEventId, crypto.randomUUID()].map((id) => ({
				sql: "INSERT INTO org_event (id, org_id, title, date, start_time, end_time, created_by_user_id) VALUES (?, ?, 'Họp phụ huynh', '2027-01-10', '09:00', '10:00', ?)",
				args: [id, sourceOrgId, teacherId],
			})),
			...[invoiceId, otherInvoiceId].map((id) => ({
				sql: "INSERT INTO invoice (id, org_id, student_id, enrollment_id, amount, type) SELECT ?, org_id, student_id, id, 900000, 'Học phí' FROM enrollment WHERE student_id = ?",
				args: [id, studentId],
			})),
			{
				sql: "INSERT INTO mcp_token (id, org_id, user_id, name, token_prefix, token_hash) VALUES (?, ?, ?, 'Claude', 'e2e', ?)",
				args: [
					crypto.randomUUID(),
					sourceOrgId,
					teacherId,
					crypto.randomUUID(),
				],
			},
		]);

		const admin = await openMerges(browser);
		await expect(
			admin.locator("nav a[aria-current=page]").getByText("Gộp giáo viên"),
		).toBeVisible();
		await expect(admin.locator("nav a[aria-current=page]")).toHaveCount(1);
		await admin.getByRole("button", { name: "Gộp một giáo viên" }).click();
		await admin.getByRole("radio", { name: teacherName }).check();
		await admin.getByLabel("Trung tâm nhận").selectOption(targetOrgId);
		await admin.getByRole("button", { name: "Xem trước", exact: true }).click();
		const plan = admin.getByTestId("merge-plan");
		await expect(plan).toContainText("Chưa gộp được");
		await expect(plan.getByTestId("merge-pairs")).toContainText(
			"Nếu là hai người khác nhau",
		);
		await checkViewports(admin, "merge-pair-needed");
		await plan.getByRole("checkbox", { name: /Minh/ }).check();
		await plan.getByRole("button", { name: "Xem trước lại" }).click();
		await expect(plan.getByText("Gộp được", { exact: true })).toBeVisible();
		await expect(plan.getByTestId("merge-parties")).toContainText(teacherEmail);
		await expect(plan.getByTestId("merge-summary")).toContainText(
			"2 chưa thu đủ, còn nợ 1.800.000 đ",
		);
		await checkViewports(admin, "merge-ready");
		// Địa chỉ không mang mã hay tên nào.
		expect(admin.url()).toBe(MERGE_URL);

		await plan.getByRole("button", { name: "Gộp vào trung tâm…" }).click();
		const confirm = admin.getByRole("dialog");
		await expect(confirm).toContainText("Ghép 1 học viên");
		await expect(confirm).toContainText("Minh Trần");
		await expect(confirm).toContainText("Chỉ xem được, không lưu được");
		await checkViewports(admin, "merge-confirm");
		await confirm.getByRole("button", { name: "Gộp vào trung tâm" }).click();
		const locked = admin.getByTestId("locked-merge");
		await expect(locked).toContainText(
			`${teacherName} đang chỉ xem được, không lưu được gì`,
		);
		await expect(locked.getByTestId("merge-countdown")).toHaveText(/^5:\d\d$/);
		await expect(
			locked.getByRole("button", { name: "Hoàn tất" }),
		).toBeDisabled();
		await checkViewports(admin, "merge-waiting");
		await admin.context().close();

		// Giáo viên vẫn đọc được lớp và bài; lưu thì bị từ chối và chữ đã gõ còn nguyên.
		await teacher.goto(`${TEACHER_BASE_URL}/classes`);
		await expect(teacher.getByText(className).first()).toBeVisible();
		await teacher.goto(`${TEACHER_BASE_URL}/grading/${attemptId}`);
		const feedback = teacher.locator("#grade-feedback");
		const comment = "Bố cục rõ ràng, cần thêm ví dụ.";
		await feedback.fill(comment);
		await teacher.getByTestId("save-draft").click();
		await expect(
			teacher.getByText(/Tài khoản của bạn đang được chuyển/).first(),
		).toBeVisible();
		await expect(feedback).toHaveValue(comment);
		await checkViewports(teacher, "write-refused");

		const setAmount = (id: string, amount: number) => ({
			sql: "UPDATE invoice SET amount = ? WHERE id = ?",
			args: [amount, id],
		});
		// Trong lúc chờ, trung tâm xóa một sự kiện vừa chuyển sang và sửa tiền hai hóa đơn. Một hóa đơn mang dấu
		// đã thu mà chưa có khoản thu nào; tiền của nó đã vào ngân hàng nhưng chưa gán.
		const transferId = crypto.randomUUID();
		await writeDb([
			{ sql: "DELETE FROM org_event WHERE id = ?", args: [deletedEventId] },
			setAmount(invoiceId, 1_000_000),
			setAmount(otherInvoiceId, 800_000),
			{
				sql: "UPDATE invoice SET status = 'paid' WHERE id = ?",
				args: [invoiceId],
			},
			{
				sql: "INSERT INTO payment_transaction (id, org_id, provider, provider_txn_id, bank_account_xid, amount, content, transaction_date, match_status, unmatched_reason) VALUES (?, ?, 'sepay', ?, '', 900000, 'CHUYEN TIEN HOC', '2026-12-27 09:00:00', 'unmatched', 'no_code')",
				args: [transferId, targetOrgId, transferId],
			},
		]);
		const reason = "Còn hóa đơn chưa rõ khoản thu, giáo viên có lớp tối nay.";
		const releasing = await finishElsewhere(
			browser,
			request,
			"merge-to-verify",
			/Đã mở khóa cho giáo viên/,
			async (page) => {
				const card = page.getByTestId("locked-merge");
				const damaged = card.getByTestId("merge-damaged");
				await expect(damaged).toContainText("1 hóa đơn");
				await expect(damaged).toContainText("mục Giao dịch chưa khớp");
				await expect(damaged).toContainText("2 hóa đơn có tăng có giảm");
				await expect(
					card.getByTestId("merge-changed").getByRole("checkbox"),
				).toHaveCount(0);
				await checkViewports(page, "merge-paid-while-waiting");
				await fitsOnPhone(page, damaged.getByRole("table"));
				await card
					.getByRole("button", { name: "Mở khóa khi chưa đối chiếu…" })
					.click();
				const dialog = page.getByRole("dialog");
				await expect(dialog).toContainText("Dữ liệu CHƯA được đối chiếu");
				const confirm = dialog.getByRole("button", {
					name: "Mở khóa, chưa đối chiếu",
				});
				await confirm.click();
				await expect(dialog.getByLabel(/Lý do/)).toBeFocused();
				await expect(dialog).toContainText("Viết ít nhất 10 ký tự");
				await dialog.getByLabel(/Lý do/).fill(reason);
				await checkViewports(page, "merge-release-confirm");
				await confirm.click();
			},
		);
		const open = releasing.getByTestId("merge-card").filter({
			hasText: teacherName,
		});
		await expect(open).toContainText("Chưa đối chiếu");
		await expect(open.getByTestId("merge-release")).toContainText(reason);
		await expect(open.getByTestId("merge-earlier-damage")).toContainText(
			"2 hóa đơn",
		);
		await expect(open).toContainText(teacherEmail);
		await expect(open.getByTestId("merge-release")).toContainText(
			/Hoàn tất lúc .*: đối chiếu thấy chỗ lệch/,
		);
		await checkViewports(releasing, "merge-released");

		// Cùng trang đang mở dở: bấm lại là lưu được, tải lại vẫn còn.
		await teacher.getByTestId("save-draft").click();
		await expect(teacher.getByTestId("grade-saved")).toBeVisible();
		await teacher.reload();
		await expect(feedback).toHaveValue(comment);

		// Chưa đối chiếu xong thì trung tâm này chưa nhận giáo viên khác.
		const otherTeacher = unique("Cô Mai");
		await signedInPage(browser, request, {
			role: "teacher",
			orgId: await seedMergeSource(unique("Lớp riêng")),
			memberRole: "teacher",
			name: otherTeacher,
		});
		await releasing.getByRole("button", { name: "Gộp một giáo viên" }).click();
		await releasing.getByRole("radio", { name: otherTeacher }).check();
		await releasing.getByLabel("Trung tâm nhận").selectOption(targetOrgId);
		await releasing
			.getByRole("button", { name: "Xem trước", exact: true })
			.click();
		await expect(releasing.getByTestId("merge-blockers")).toContainText(
			"đã mở khóa mà chưa đối chiếu",
		);
		await checkViewports(releasing, "merge-blocked-by-release");
		await releasing
			.getByRole("button", { name: "Mở lần gộp cần đối chiếu" })
			.click();
		await expect(releasing.locator("li:focus")).toContainText(teacherName);

		await writeDb([
			setAmount(invoiceId, 900_000),
			setAmount(otherInvoiceId, 900_000),
		]);
		// Chủ trung tâm gán khoản tiền vào hóa đơn, đúng như cách xử lý đã hiện.
		await owner.goto(`${CENTER_BASE_URL}/tuition`);
		await owner
			.getByLabel("Chọn hóa đơn để gán")
			.selectOption({ value: invoiceId });
		await owner.getByRole("button", { name: "Gán", exact: true }).click();
		await expect(
			owner.getByText("Không có giao dịch nào chờ xử lý."),
		).toBeVisible();

		// Hóa đơn còn lại: «Đã nhận» bị từ chối kèm lý do và hóa đơn vẫn chưa thu.
		const mark = owner.getByRole("button", { name: "Đã nhận" });
		await expect(mark).toHaveCount(1);
		await mark.click();
		await expect(
			owner.getByText(/đang chờ đối chiếu nên chưa dùng được «Đã nhận»/),
		).toBeVisible();
		await checkViewports(owner, "mark-paid-refused");
		await owner.reload();
		await expect(mark).toBeEnabled();
		await owner.getByRole("button", { name: "Thu học phí" }).click();
		await expect(
			owner.getByRole("dialog", { name: "Thu học phí" }),
		).toBeVisible();
		// Tiền mặt thì ghi ở Công nợ; khoản này không làm Hoàn tất dừng lại.
		await owner.goto(`${CENTER_BASE_URL}/debts`);
		await owner.getByRole("button", { name: "Thu tiền cho Ngọc" }).click();
		const receipt = owner.getByRole("dialog");
		await receipt.getByPlaceholder("2,000,000").fill("400000");
		await receipt
			.getByRole("button", { name: "Lưu phiếu thu học phí" })
			.click();
		await expect(receipt).toBeHidden();

		await open.getByRole("button", { name: "Khóa lại để đối chiếu…" }).click();
		const resume = releasing.getByRole("dialog");
		await expect(resume).toContainText("Giờ chờ chạy lại từ đầu");
		await checkViewports(releasing, "merge-resume-confirm");
		await resume.getByRole("button", { name: "Khóa lại" }).click();
		await expect(
			releasing.getByTestId("locked-merge").getByTestId("merge-countdown"),
		).toHaveText(/^5:\d\d$/);
		await teacher.getByTestId("save-draft").click();
		await expect(
			teacher.getByText(/Tài khoản của bạn đang được chuyển/).first(),
		).toBeVisible();
		await releasing.context().close();

		const second = await finishElsewhere(
			browser,
			request,
			"merge-resumed",
			/Đã gộp xong/,
			async (page) => {
				const card = page.getByTestId("locked-merge");
				const changed = card.getByTestId("merge-changed");
				await expect(changed).toContainText(
					"Số dòng khác lúc vừa chuyển: Sự kiện trên lịch",
				);
				await expect(changed).toContainText("mất 1 dòng");
				await expect(changed).toContainText("không còn đọc được tên");
				await expect(card.getByTestId("merge-damaged")).toHaveCount(0);
				const accept = changed.getByRole("button", {
					name: "Xác nhận và hoàn tất",
				});
				await expect(accept).toBeDisabled();
				await changed.getByRole("checkbox").check();
				await checkViewports(page, "merge-changed-while-waiting");
				await accept.click();
			},
		);
		const merged = second.getByTestId("merge-card").filter({
			hasText: teacherName,
		});
		await expect(merged).toContainText("Đã gộp");
		await checkViewports(second, "merge-done");

		await owner.goto(`${CENTER_BASE_URL}/classes`);
		await expect(owner.getByText(className).first()).toBeVisible();

		// Sau khi gộp: một học viên mới vào lớp, một học viên cũ học thêm lớp khác.
		const newStudent = unique("Lan");
		const newStudentId = crypto.randomUUID();
		const crossedId = crypto.randomUUID();
		await writeDb([
			{
				sql: "INSERT INTO student (id, org_id, name) VALUES (?, ?, ?)",
				args: [newStudentId, targetOrgId, newStudent],
			},
			{
				sql: "INSERT INTO enrollment (id, org_id, class_id, student_id, status) VALUES (?, ?, ?, ?, 'active')",
				args: [crypto.randomUUID(), targetOrgId, classId, newStudentId],
			},
			{
				sql: "INSERT INTO enrollment (id, org_id, class_id, student_id, status) VALUES (?, ?, ?, ?, 'active')",
				args: [crossedId, targetOrgId, center.classId, studentId],
			},
		]);
		await merged.getByRole("button", { name: "Hoàn tác" }).click();
		const undo = second.getByRole("dialog");
		await expect(undo).toContainText("Chưa hoàn tác được");
		await expect(undo).toContainText("Học viên đang học ở cả hai bên");
		await expect(undo).toContainText(`${className}: về cùng giáo viên`);
		await expect(undo).toContainText(`${centerClass}: ở lại trung tâm`);
		await checkViewports(second, "undo-both-places");
		await writeDb([
			{
				sql: "UPDATE enrollment SET status = 'removed' WHERE id = ?",
				args: [crossedId],
			},
		]);
		await undo.getByRole("button", { name: "Kiểm tra lại" }).click();

		await expect(undo).toContainText(`Trả dữ liệu về cho ${teacherName}?`);
		await expect(undo).toContainText("1 kết nối ứng dụng AI (MCP) đã tắt");
		await expect(undo).toContainText("Học viên mới rời trung tâm (1)");
		await expect(undo).toContainText(newStudent);
		await expect(undo).toContainText("còn 500.000 đ");
		await checkViewports(second, "undo-confirm");
		await undo.getByRole("button", { name: "Hoàn tác" }).click();
		await expect(second.getByTestId("locked-merge")).toContainText(
			"Dữ liệu đã trả về nơi cũ, chưa đối chiếu.",
		);
		await checkViewports(second, "undo-waiting");
		await expect(second.getByTestId("undone-limits")).toContainText(
			"phải tạo kết nối mới",
		);
		await second.context().close();

		await finishElsewhere(
			browser,
			request,
			"undo-to-verify",
			/Đã hoàn tác xong/,
		);
		await owner.reload();
		await expect(
			owner.getByRole("heading", { level: 1, name: "Lớp học" }),
		).toBeVisible();
		await expect(owner.getByText(className)).toHaveCount(0);
		// Bản nháp chấm bài theo lớp về lại chỗ cũ và giáo viên lưu tiếp được.
		await teacher.goto(`${TEACHER_BASE_URL}/grading/${attemptId}`);
		await expect(feedback).toHaveValue(comment);
		await feedback.fill(`${comment} Tốt hơn lần trước.`);
		await teacher.getByTestId("save-draft").click();
		await expect(teacher.getByTestId("grade-saved")).toBeVisible();
	});

	test("hoàn tác bị dừng, hai người cùng kiểm tra, rồi mở khóa khi chưa đối chiếu", async ({
		browser,
		request,
	}) => {
		await ensureAdminAccount(request);
		const targetOrgId = await seedMergeTarget(unique("Trung tâm"));
		const sourceOrgId = await seedMergeSource(unique("Lớp riêng"));
		const teacherName = unique("Cô Thu");
		const { userId: teacherId, email: teacherEmail } = await signedInPage(
			browser,
			request,
			{
				role: "teacher",
				orgId: sourceOrgId,
				memberRole: "teacher",
				name: teacherName,
			},
		);
		for (let other = 0; other < 7; other += 1) {
			await signedInPage(browser, request, {
				role: "teacher",
				orgId: await seedMergeSource(unique("Lớp riêng")),
				memberRole: "teacher",
				name: unique("Thầy Bình"),
			});
		}
		const { classId } = await seedQuizFixture({
			orgId: sourceOrgId,
			orgName: "",
			className: unique("IELTS sáng"),
			studentName: "Ngọc",
			studentEmail: `${unique("student")}@test.local`,
			prompts: [],
		});
		const addEvent = (id: string) => ({
			sql: "INSERT INTO org_event (id, org_id, title, date, start_time, end_time, created_by_user_id) VALUES (?, ?, 'Họp phụ huynh', '2027-01-10', '09:00', '10:00', ?)",
			args: [id, sourceOrgId, teacherId],
		});
		const deleteEvent = (id: string) => ({
			sql: "DELETE FROM org_event WHERE id = ?",
			args: [id],
		});
		const lostEventId = crypto.randomUUID();
		const deletedEventId = crypto.randomUUID();
		await writeDb([lostEventId, deletedEventId].map(addEvent));

		const first = await openMerges(browser);
		await first.getByRole("button", { name: "Gộp một giáo viên" }).click();
		// Danh sách dài thì tìm được trên máy chủ, gõ không dấu cũng ra.
		const find = first.getByRole("searchbox", { name: /Tìm giáo viên/ });
		await find.fill(teacherName.replace("Cô", "co").toLowerCase());
		await expect(first.getByRole("radio")).toHaveCount(1);
		await checkViewports(first, "merge-source-search");
		await find.fill("không ai tên thế này");
		await expect(first.getByText("Không có giáo viên nào khớp.")).toBeVisible();
		await find.fill(teacherEmail);
		await first.getByRole("radio", { name: teacherName }).check();
		await first.getByLabel("Trung tâm nhận").selectOption(targetOrgId);
		await first.getByRole("button", { name: "Xem trước", exact: true }).click();
		await first.getByRole("button", { name: "Gộp vào trung tâm…" }).click();
		await first
			.getByRole("dialog")
			.getByRole("button", { name: "Gộp vào trung tâm" })
			.click();
		await expect(first.getByTestId("locked-merge")).toBeVisible();
		await first.context().close();
		const admin = await finishElsewhere(
			browser,
			request,
			"small-merge-to-verify",
			/Đã gộp xong/,
		);
		const cardOn = (page: Page) =>
			page
				.locator("[data-testid=merge-card], [data-testid=locked-merge]")
				.filter({ hasText: teacherName });
		const card = cardOn(admin);

		// Lượt hoàn tác dừng ngay sau khi khóa: giáo viên bị khóa, dữ liệu chưa đi đâu.
		const stopAfterLock = () =>
			writeDb([
				{
					sql: "INSERT INTO user_write_lock (user_id, batch_id, locked_at) SELECT teacher_user_id, id, ? FROM org_merge_batch WHERE teacher_user_id = ?",
					args: [Date.now() - 2 * 60_000, teacherId],
				},
			]);
		await stopAfterLock();
		await admin.reload();
		await expect(card).toContainText("Đang hoàn tác hoặc bị dừng");
		await checkViewports(admin, "undo-interrupted");
		await card.getByRole("button", { name: "Thôi hoàn tác" }).click();
		await admin
			.getByRole("dialog")
			.getByRole("button", { name: "Thôi hoàn tác" })
			.click();
		await expect(admin.getByTestId("locked-merge")).toHaveCount(0);
		await expect(admin.locator("li:focus")).toContainText(teacherName);

		// Lần này làm tiếp từ chỗ dừng, trong lúc một người khác cũng kiểm tra lại.
		await stopAfterLock();
		await admin.reload();
		await card
			.getByRole("button", { name: "Kiểm tra lại để hoàn tác" })
			.click();
		const undo = admin.getByRole("dialog");
		await expect(undo).toContainText(`Trả dữ liệu về cho ${teacherName}?`);
		const lateStudent = unique("Lan");
		const lateStudentId = crypto.randomUUID();
		await writeDb([
			{
				sql: "INSERT INTO student (id, org_id, name) VALUES (?, ?, ?)",
				args: [lateStudentId, targetOrgId, lateStudent],
			},
			{
				sql: "INSERT INTO enrollment (id, org_id, class_id, student_id, status) VALUES (?, ?, ?, ?, 'active')",
				args: [crypto.randomUUID(), targetOrgId, classId, lateStudentId],
			},
		]);
		const other = await openMerges(browser);
		await cardOn(other)
			.getByRole("button", { name: "Kiểm tra lại để hoàn tác" })
			.click();
		await expect(other.getByRole("dialog")).toContainText(lateStudent);
		await other.context().close();
		// Trang này đọc lại danh sách, như khi người dùng quay lại tab.
		await admin.evaluate(() =>
			document.dispatchEvent(new Event("visibilitychange", { bubbles: true })),
		);
		await expect(undo).toContainText("vừa kiểm tra lại ở nơi khác");
		await expect(undo).not.toContainText(lateStudent);
		await expect(undo.getByRole("button", { name: "Hoàn tác" })).toHaveCount(0);
		await checkViewports(admin, "undo-checked-elsewhere");
		await undo.getByRole("button", { name: "Kiểm tra lại" }).click();
		await expect(undo).toContainText(lateStudent);
		await undo.getByRole("button", { name: "Hoàn tác" }).click();
		await expect(card).toContainText("Dữ liệu đã trả về nơi cũ");
		await expect(card).toContainText("cả hai bên tạm không dùng được");

		// Mất một dòng khi giáo viên còn bị khóa: không ai làm việc đó, nên là hỏng.
		await writeDb([deleteEvent(lostEventId)]);
		await afterTheWait(request, async () => {
			await admin.reload();
			await card.getByRole("button", { name: "Hoàn tất" }).click();
			await expect(card.getByTestId("merge-damaged")).toContainText(
				"mất 1 dòng",
			);
			await expect(card).not.toContainText("Trước khi mở khóa đã thiếu");
			await card
				.getByRole("button", { name: "Mở khóa khi chưa đối chiếu…" })
				.click();
			const release = admin.getByRole("dialog");
			await release
				.getByLabel(/Lý do/)
				.fill("Giáo viên có lớp ngay bây giờ, chưa kịp đối chiếu.");
			await checkViewports(admin, "undo-release-confirm");
			await release
				.getByRole("button", { name: "Mở khóa, chưa đối chiếu" })
				.click();
			await expect(card).toContainText("Lần hoàn tác này còn dở");
		});
		await expect(admin.getByTestId("locked-merge")).toHaveCount(0);
		await expect(card.getByTestId("merge-earlier-damage")).toContainText(
			"1 dòng",
		);
		await checkViewports(admin, "undo-released");
		// Được mở khóa rồi, giáo viên tự xóa thêm một sự kiện nữa.
		await writeDb([deleteEvent(deletedEventId)]);
		await card.getByRole("button", { name: "Khóa lại để đối chiếu…" }).click();
		await admin
			.getByRole("dialog")
			.getByRole("button", { name: "Khóa lại" })
			.click();
		await expect(
			admin.getByTestId("locked-merge").getByTestId("merge-countdown"),
		).toHaveText(/^5:\d\d$/);
		await admin.context().close();
		await finishElsewhere(
			browser,
			request,
			"undo-resumed",
			/Đã hoàn tác xong/,
			async (page) => {
				const locked = page.getByTestId("locked-merge");
				const damaged = locked.getByTestId("merge-damaged");
				await expect(damaged).toContainText("mất 2 dòng");
				await expect(damaged).toContainText(
					"Trước khi mở khóa đã thiếu 1 dòng; phải sửa phần đó trước.",
				);
				await expect(damaged).toContainText("Phần lệch thêm có từ sau");
				await expect(locked.getByTestId("merge-changed")).toHaveCount(0);
				await checkViewports(page, "undo-lost-before-release");
				await fitsOnPhone(page, damaged.getByRole("table"));

				// Dòng mất từ trước đã được đưa về: phần giáo viên xóa thì xác nhận được.
				await writeDb([addEvent(lostEventId)]);
				await locked
					.getByRole("button", { name: "Hoàn tất", exact: true })
					.click();
				const changed = locked.getByTestId("merge-changed");
				await expect(changed).toContainText("mất 1 dòng");
				await expect(changed).toContainText("Hỏi giáo viên");
				await expect(damaged).toHaveCount(0);
				await changed.getByRole("checkbox").check();
				await changed
					.getByRole("button", { name: "Xác nhận và hoàn tất" })
					.click();
			},
		);
	});
});
