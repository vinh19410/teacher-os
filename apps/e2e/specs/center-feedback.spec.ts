/** Khảo sát học viên của một trung tâm: từ biểu mẫu nền tảng tới kết quả, và
 * trung tâm khác không thấy gì. */
import { expect, test } from "@playwright/test";
import { adminSignInViaUi, ensureAdminAccount, seedStudent } from "./helpers";
import {
	checkViewports,
	seedCenter,
	signedInPage,
	unique,
	writeDb,
} from "./helpers-center";
import {
	ADMIN_BASE_URL,
	ADMIN_ORIGIN,
	API_ORIGIN,
	CENTER_BASE_URL,
} from "./origins";

test("chủ trung tâm sao chép, gửi biểu mẫu và đọc câu trả lời của trung tâm mình", async ({
	browser,
	request,
}) => {
	test.setTimeout(240_000);
	const platformTitle = unique("Khảo sát chung");
	const ownTitle = unique("Khảo sát của trung tâm");
	const answer = "Cô giảng dễ hiểu, em muốn thêm bài nghe.";

	await ensureAdminAccount(request);
	const admin = await (await browser.newContext()).newPage();
	await adminSignInViaUi(admin);
	const createForm = await admin.request.post(
		`${API_ORIGIN}/api/admin/feedback/forms`,
		{
			headers: { Origin: ADMIN_ORIGIN },
			data: {
				orgId: null,
				title: platformTitle,
				description: "Câu trả lời giúp lớp học tốt hơn.",
				allowSkip: true,
				status: "active",
				questions: [
					{
						id: crypto.randomUUID(),
						type: "textarea",
						label: "Bạn muốn lớp thay đổi điều gì?",
						required: true,
					},
				],
			},
		},
	);
	expect(createForm.status(), await createForm.text()).toBe(201);

	const centerA = unique("Trung tâm A");
	const centerB = unique("Trung tâm B");
	const orgA = await seedCenter(centerA);
	const orgB = await seedCenter(centerB);
	const { page: owner, email: ownerEmail } = await signedInPage(
		browser,
		request,
		{ role: "teacher", orgId: orgA, memberRole: "owner" },
	);
	const { page: ownerB } = await signedInPage(browser, request, {
		role: "teacher",
		orgId: orgB,
		memberRole: "owner",
	});
	const studentEmail = `${unique("student")}@test.local`;
	const student = await seedStudent({
		teacherEmail: ownerEmail,
		name: unique("Ngọc"),
		email: studentEmail,
		onboarded: true,
		placementPromptDismissed: true,
	});
	const classId = crypto.randomUUID();
	const className = unique("IELTS tối");
	const now = Date.now();
	await writeDb([
		{
			sql: "INSERT INTO class (id, org_id, name, created_at) VALUES (?, ?, ?, ?)",
			args: [classId, orgA, className, now],
		},
		{
			sql: "INSERT INTO enrollment (id, org_id, class_id, student_id, status, created_at) VALUES (?, ?, ?, ?, 'active', ?)",
			args: [crypto.randomUUID(), orgA, classId, student.id, now],
		},
	]);

	// Sao chép biểu mẫu của nền tảng, sửa tên rồi kích hoạt.
	await owner.goto("/admin/feedback");
	await owner
		.getByRole("button", { name: `Sao chép ${platformTitle} về trung tâm` })
		.click();
	await expect(owner).toHaveURL(
		new RegExp(`^${CENTER_BASE_URL}/feedback/[0-9a-f-]+`),
	);
	const formId = new URL(owner.url()).pathname.split("/").at(-1) ?? "";
	await expect(owner.getByTestId("feedback-title-input")).toHaveValue(
		platformTitle,
	);
	await owner.getByTestId("feedback-title-input").fill(ownTitle);
	await expect(owner.getByTestId("feedback-builder-page")).not.toContainText(
		/form|popup/i,
	);
	await checkViewports(owner, "center-form");
	await owner.getByTestId("feedback-save-btn").click();
	await expect(
		owner.getByRole("heading", { level: 1, name: ownTitle }),
	).toBeVisible();
	await owner.getByTestId("feedback-activate-btn").click();
	await owner
		.getByRole("dialog")
		.getByRole("button", { name: "Xác nhận kích hoạt" })
		.click();
	await expect(owner.getByTestId("feedback-activate-btn")).toHaveCount(0);

	// Quy tắc tự động cho mọi lớp, rồi gửi ngay cho một lớp.
	await owner.getByRole("tab", { name: /Quy tắc tự động/ }).click();
	await owner.getByTestId("feedback-rule-add-btn").click();
	await owner.getByTestId("feedback-rule-trigger-course-end").click();
	await owner.getByTestId("feedback-rule-submit-btn").click();
	await expect(owner.getByTestId("feedback-rule-dialog")).toHaveCount(0);
	await expect(owner.getByTestId("feedback-rules-panel")).toContainText(
		"Quy tắc tự động (1)",
	);
	await expect(owner.getByTestId("feedback-rules-panel")).not.toContainText(
		centerA,
	);
	await checkViewports(owner, "center-rules");
	await owner.getByRole("tab", { name: /Gửi thủ công/ }).click();
	await owner.getByTestId("feedback-triggers-open-manual-btn").click();
	await owner.getByTestId(`manual-trigger-class-item-${classId}`).click();
	await expect(owner.getByTestId("manual-trigger-summary")).toContainText(
		"1 học viên",
	);
	// Chỉ có một trung tâm nên không nhắc tên trung tâm bên cạnh từng lớp.
	await expect(owner.getByTestId("manual-trigger-modal")).not.toContainText(
		centerA,
	);
	await checkViewports(owner, "center-send");
	await owner.getByTestId("manual-trigger-submit-btn").click();
	await expect(owner.getByTestId("manual-trigger-modal")).toHaveCount(0);

	const { page: studentPage } = await signedInPage(browser, request, {
		role: "student",
		email: studentEmail,
		name: student.name,
	});
	await studentPage.goto("/student/");
	const popup = studentPage.getByTestId("student-feedback-modal");
	await expect(popup).toContainText(ownTitle);
	await popup.locator("textarea").fill(answer);
	await studentPage.getByTestId("student-feedback-submit-btn").click();
	await expect(
		studentPage.getByTestId("student-feedback-thank-you"),
	).toBeVisible();

	await owner.goto(`/admin/feedback/${formId}?tab=results`);
	const results = owner.getByTestId("feedback-results-panel");
	await expect(results).toContainText(answer);
	await expect(owner.getByTestId("feedback-kpi-responded")).toContainText("1");
	await checkViewports(owner, "center-results");
	await owner.goto("/admin/feedback");
	await expect(owner.getByText(ownTitle).first()).toBeVisible();
	await expect(owner.locator("main")).not.toContainText(/form\b|popup/i);
	await checkViewports(owner, "center-list");

	// Trung tâm B chỉ có biểu mẫu chung, không thấy gì của trung tâm A.
	await ownerB.goto("/admin/feedback");
	await expect(ownerB.getByText(platformTitle)).toBeVisible();
	await expect(ownerB.getByText(ownTitle)).toHaveCount(0);
	await ownerB.goto(`/admin/feedback/${formId}?tab=results`);
	await expect(
		ownerB.getByRole("heading", { name: "Không tìm thấy biểu mẫu khảo sát" }),
	).toBeVisible();
	for (const path of ["", "/summary", "/responses"]) {
		const res = await ownerB.request.get(
			`${API_ORIGIN}/api/center-feedback/forms/${formId}${path}`,
		);
		expect(res.status(), path).toBe(404);
		expect(await res.text()).not.toContain(answer);
	}

	// Cổng nền tảng còn biểu mẫu chung, không liệt kê trung tâm hay biểu mẫu của họ.
	await admin.goto(`${ADMIN_BASE_URL}/feedback`);
	await expect(admin.getByText(platformTitle).first()).toBeVisible();
	await expect(admin.getByText(ownTitle)).toHaveCount(0);
	const orgs = await admin.request.get(
		`${API_ORIGIN}/api/admin/feedback/targets/orgs`,
	);
	expect(orgs.status()).toBe(200);
	const orgsText = await orgs.text();
	expect(orgsText).not.toContain(centerA);
	expect(orgsText).not.toContain(centerB);
	await admin.goto(`${ADMIN_BASE_URL}/feedback/new`);
	await expect(admin.getByTestId("feedback-title-input")).toBeVisible();
	await expect(admin.getByText(centerA)).toHaveCount(0);
	await admin.goto(`${ADMIN_BASE_URL}/feedback/${formId}`);
	await expect(
		admin.getByRole("heading", { name: "Không tìm thấy form khảo sát" }),
	).toBeVisible();
});
