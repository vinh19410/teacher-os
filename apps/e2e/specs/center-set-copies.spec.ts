/**
 * Bộ đề riêng của giáo viên đứng lớp dùng đề riêng của đồng nghiệp: máy chủ gắn một
 * bản sao, và mọi thay đổi sau đó phải vào bản sao, không vào đề của đồng nghiệp.
 */
import { randomUUID } from "node:crypto";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { vietnamTodayISO } from "./helpers";
import {
	checkViewports,
	seedCenter,
	signedInPage,
	unique,
	writeDb,
} from "./helpers-center";
import { seedQuizFixture } from "./helpers-quiz";
import { API_ORIGIN, TEACHER_BASE_URL } from "./origins";

interface PromptRow {
	id: string;
	title: string;
	questions: { answer: string }[];
}

const promptsTitled = async (page: Page, title: string) => {
	const response = await page.request.get(`${API_ORIGIN}/api/kernel`);
	expect(response.status()).toBe(200);
	const { assignmentPrompts } = (await response.json()) as {
		assignmentPrompts: PromptRow[];
	};
	return assignmentPrompts.filter((prompt) => prompt.title === title);
};

/** Cô An và thầy Bình cùng dạy một lớp; Bình có một đề riêng cho lớp đó. */
async function seedColleaguePrompt(
	browser: Browser,
	request: Parameters<typeof signedInPage>[1],
) {
	const orgId = await seedCenter(unique("Trung tâm"));
	const signIn = (name: string) =>
		signedInPage(browser, request, {
			role: "teacher",
			orgId,
			memberRole: "class_teacher",
			name,
		});
	const { page: an, userId: anId } = await signIn("Cô An");
	const { userId: binhId } = await signIn("Thầy Bình");
	const className = unique("Lớp chung");
	const { classId } = await seedQuizFixture({
		orgId,
		orgName: "",
		className,
		studentName: "Ngọc",
		studentEmail: `${unique("student")}@test.local`,
		prompts: [],
	});
	const promptId = randomUUID();
	const title = unique("Đề của Bình");
	const teaches = (classOf: string, userId: string) => ({
		sql: "INSERT INTO class_teacher_assignment (id, org_id, class_id, user_id) VALUES (?, ?, ?, ?)",
		args: [randomUUID(), orgId, classOf, userId],
	});
	await writeDb([
		teaches(classId, anId),
		teaches(classId, binhId),
		{
			sql: "INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, prompt, passage, questions, status) VALUES (?, ?, 'p1', 'tfng', 'reading', 'p1', 'tfng', ?, '', '<p>Online learning is popular.</p>', ?, 'ready')",
			args: [
				promptId,
				orgId,
				title,
				JSON.stringify([
					{
						stem: "Learning is popular.",
						opts: null,
						answer: "TRUE",
						alts: "",
					},
				]),
			],
		},
		{
			sql: "INSERT INTO prompt_owner (kind, item_id, org_id, owner_user_id, class_id) VALUES ('prompt', ?, ?, ?, ?)",
			args: [promptId, orgId, binhId, classId],
		},
	]);
	return { an, anId, orgId, classId, promptId, title, teaches };
}

test.describe("Bộ đề dùng đề riêng của đồng nghiệp", () => {
	test.setTimeout(240_000);

	test("sửa đáp án ngay sau khi gắn chỉ đổi bản sao, và lưu lại không tạo thêm bản sao", async ({
		browser,
		request,
	}) => {
		const { an, promptId, title } = await seedColleaguePrompt(browser, request);
		await an.goto(`${TEACHER_BASE_URL}/assignments/tests/new`);
		await an.getByLabel(/Tiêu đề/).fill(unique("Bộ đề của An"));
		await an.getByRole("button", { name: "Tạo bộ đề" }).click();
		await expect(an).toHaveURL(/\/assignments\/tests\/[0-9a-f-]{36}/);
		const testId = an.url().match(/tests\/([0-9a-f-]{36})/)?.[1] ?? "";

		const attach = async () => {
			await an
				.getByRole("button", { name: "Chọn từ ngân hàng" })
				.first()
				.click();
			await an.getByRole("dialog").getByText(title).first().click();
			await expect(an.getByText(/^1\/3 parts/)).toBeVisible();
		};
		await attach();
		await an.getByRole("button", { name: "Soát đáp án", exact: true }).click();
		await an.getByLabel("Nội dung key dán vào").fill("1. FALSE");
		an.once("dialog", (dialog) => void dialog.accept());
		await an.getByRole("button", { name: "Áp dụng 1 thay đổi" }).click();
		await expect(an.getByText(/Key khớp toàn bộ/)).toBeVisible();
		await checkViewports(an, "set-copy-edited");

		const answers = async () =>
			(await promptsTitled(an, title)).map(({ id, questions }) => [
				id === promptId ? "original" : "copy",
				questions[0]?.answer,
			]);
		const oneCopy = [
			["copy", "FALSE"],
			["original", "TRUE"],
		];
		expect((await answers()).sort()).toEqual(oneCopy);

		// Lưu lần nữa: gỡ ra gắn lại, rồi từ một màn hình cũ còn giữ mã của đề gốc.
		await an.getByRole("button", { name: "Gỡ khỏi test" }).click();
		await expect(an.getByText(/^0\/3 parts/)).toBeVisible();
		await attach();
		await an.getByRole("button", { name: "Lưu thông tin" }).click();
		await expect(
			an.getByRole("button", { name: "Lưu thông tin" }),
		).toBeEnabled();
		const copyId = (await promptsTitled(an, title)).find(
			({ id }) => id !== promptId,
		)?.id;
		const again = await an.request.put(
			`${API_ORIGIN}/api/assignments/tests/${testId}/parts`,
			{
				data: [{ part: "p1", promptId }],
				headers: { Origin: new URL(TEACHER_BASE_URL).origin },
			},
		);
		expect(await again.json()).toEqual({ id: testId, promptIds: [copyId] });
		expect((await answers()).sort()).toEqual(oneCopy);
	});

	test("giao đề không còn mở được thì nói rõ phần nào của bộ đề phải thay", async ({
		browser,
		request,
	}) => {
		const seeded = await seedColleaguePrompt(browser, request);
		const { an, anId, orgId, promptId, title, teaches } = seeded;
		const ownClass = unique("Lớp của An");
		const { classId: ownClassId } = await seedQuizFixture({
			orgId,
			orgName: "",
			className: ownClass,
			studentName: "Lan",
			studentEmail: `${unique("student")}@test.local`,
			classMeta: { startDate: vietnamTodayISO() },
			prompts: [],
		});
		// Bộ đề có từ trước, trỏ thẳng vào đề gốc của đồng nghiệp.
		const testId = randomUUID();
		const setTitle = unique("Bộ đề cũ của An");
		await writeDb([
			teaches(ownClassId, anId),
			{
				sql: "INSERT INTO assignment_test (id, org_id, title, skill, status) VALUES (?, ?, ?, 'reading', 'ready')",
				args: [testId, orgId, setTitle],
			},
			{
				sql: "INSERT INTO assignment_test_part (id, test_id, prompt_id, part, position) VALUES (?, ?, ?, 'p1', 1)",
				args: [randomUUID(), testId, promptId],
			},
			{
				sql: "INSERT INTO prompt_owner (kind, item_id, org_id, owner_user_id) VALUES ('test', ?, ?, ?)",
				args: [testId, orgId, anId],
			},
		]);
		await an.goto(`${TEACHER_BASE_URL}/assignments?view=bank`);
		await expect(an.getByText(title).first()).toBeVisible();
		await an.getByRole("button", { name: "Giao cho lớp", exact: true }).click();
		const assign = an.getByRole("dialog", { name: "Giao đề cho lớp" });
		await assign.getByRole("checkbox", { name: ownClass }).check();
		// Hộp thoại đang mở thì An rời lớp chung, nên không còn đọc được đề của Bình.
		await writeDb([
			{
				sql: "DELETE FROM class_teacher_assignment WHERE class_id = ? AND user_id = ?",
				args: [seeded.classId, anId],
			},
		]);
		await assign.getByRole("button", { name: "Giao đề" }).click();
		await expect(assign).toContainText(
			"có phần đang dùng đề riêng của giáo viên khác mà bạn không mở được",
		);
		await expect(assign).toContainText(`của bộ đề “${setTitle}”`);
		await checkViewports(an, "assign-unreadable-part");
	});
});
