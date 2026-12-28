/**
 * Học liệu riêng của giáo viên đứng lớp: đồng nghiệp không thấy, chủ trung tâm
 * thấy và đưa vào kho chung, từ đó mọi giáo viên dùng được.
 */
import { randomUUID } from "node:crypto";
import type { InStatement } from "@libsql/client";
import { expect, type Page, test } from "@playwright/test";
import {
	checkViewports,
	seedCenter,
	signedInPage,
	unique,
	writeDb,
} from "./helpers-center";
import { CENTER_BASE_URL, TEACHER_BASE_URL } from "./origins";

const SHARED_TOAST = "Đã đưa vào kho chung. Mọi giáo viên đều dùng được.";

const prompt = (orgId: string, id: string, title: string): InStatement => ({
	sql: `INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, prompt, passage, questions, status)
		VALUES (?, ?, 'task2', '', 'reading', 'p1', 'tfng', ?, '', '<p>Online learning is popular.</p>', ?, 'ready')`,
	args: [
		id,
		orgId,
		title,
		JSON.stringify([
			{ stem: "Learning is popular.", opts: null, answer: "TRUE", alts: "" },
		]),
	],
});

const pack = (
	orgId: string,
	id: string,
	title: string,
	promptId: string,
): InStatement[] => [
	{
		sql: "INSERT INTO study_pack (id, org_id, title, level, status) VALUES (?, ?, ?, '6.0', 'ready')",
		args: [id, orgId, title],
	},
	{
		sql: "INSERT INTO study_pack_item (id, pack_id, day_index, source_kind, source_id) VALUES (?, ?, 1, 'org_prompt', ?)",
		args: [randomUUID(), id, promptId],
	},
];

const owned = (
	orgId: string,
	ownerId: string,
	kind: string,
	itemId: string,
): InStatement => ({
	sql: "INSERT INTO prompt_owner (kind, item_id, org_id, owner_user_id) VALUES (?, ?, ?, ?)",
	args: [kind, itemId, orgId, ownerId],
});

/** Kho chung có sẵn vài nội dung; cô An có thêm nội dung riêng cùng loại. */
async function seedMaterials(orgId: string, ownerId: string) {
	const ids = {
		centerPack: randomUUID(),
		pack: randomUUID(),
		prompt: randomUUID(),
		syllabus: randomUUID(),
		material: randomUUID(),
		deck: randomUUID(),
	};
	const titles = {
		centerPack: unique("Lịch tự học chung"),
		pack: unique("Lịch tự học của An"),
		prompt: unique("Đề đọc của An"),
		syllabus: unique("Giáo trình của An"),
		material: unique("Slide của An"),
		deck: unique("Bộ từ của An"),
	};
	const centerPrompt = randomUUID();
	const moduleId = randomUUID();
	const lessonId = randomUUID();
	await writeDb([
		prompt(orgId, centerPrompt, unique("Đề đọc chung")),
		...pack(orgId, ids.centerPack, titles.centerPack, centerPrompt),
		prompt(orgId, ids.prompt, titles.prompt),
		...pack(orgId, ids.pack, titles.pack, ids.prompt),
		{
			sql: "INSERT INTO material (id, org_id, title, kind, url, created_by) VALUES (?, ?, ?, 'link', 'https://example.com/slide', ?)",
			args: [ids.material, orgId, titles.material, ownerId],
		},
		{
			sql: "INSERT INTO syllabus (id, org_id, name, level, total_lessons) VALUES (?, ?, ?, '6.0', 1)",
			args: [ids.syllabus, orgId, titles.syllabus],
		},
		{
			sql: "INSERT INTO syllabus_module (id, org_id, syllabus_id, title) VALUES (?, ?, ?, 'Mở đầu')",
			args: [moduleId, orgId, ids.syllabus],
		},
		{
			sql: "INSERT INTO syllabus_lesson (id, org_id, module_id, title) VALUES (?, ?, ?, 'Buổi 1')",
			args: [lessonId, orgId, moduleId],
		},
		{
			sql: "INSERT INTO syllabus_lesson_material (org_id, syllabus_lesson_id, material_id) VALUES (?, ?, ?)",
			args: [orgId, lessonId, ids.material],
		},
		{
			sql: "INSERT INTO vocab_deck (id, org_id, title) VALUES (?, ?, ?)",
			args: [ids.deck, orgId, titles.deck],
		},
		{
			sql: "INSERT INTO vocab_word (id, deck_id, word, translation) VALUES (?, ?, 'borrow', 'mượn')",
			args: [randomUUID(), ids.deck],
		},
		...(
			[
				["study_pack", ids.pack],
				["prompt", ids.prompt],
				["syllabus", ids.syllabus],
				["material", ids.material],
				["vocab_deck", ids.deck],
			] as const
		).map(([kind, id]) => owned(orgId, ownerId, kind, id)),
	]);
	return { ids, titles };
}

/** Số yêu cầu đưa vào kho chung mà trang gửi từ lúc này. */
function countShares(page: Page): () => number {
	let sent = 0;
	page.on("request", (request) => {
		if (
			request.method() === "POST" &&
			request.url().endsWith("/api/content-bank/share")
		) {
			sent += 1;
		}
	});
	return () => sent;
}

/** Bấm "Đưa vào kho chung" của đúng một nội dung và chờ máy chủ nhận. */
async function share(page: Page, title: string): Promise<void> {
	const button = page.getByRole("button", {
		name: `Đưa vào kho chung: ${title}`,
	});
	const requests = countShares(page);
	await button.click();
	await confirmShare(page, title, 2);
	await expect(page.getByText(SHARED_TOAST).first()).toBeVisible();
	await expect(button).toHaveCount(0);
	expect(requests()).toBe(1);
	// Nút vừa bấm đã biến mất: tiêu điểm bàn phím vẫn phải ở trong trang.
	await expect(page.locator("body:focus")).toHaveCount(0);
	await expect(page.locator(":focus")).toHaveCount(1);
}

/**
 * Đọc hai hệ quả rồi mới đồng ý; việc này không rút lại được. `clicks` là 2 khi thử
 * bấm đúp.
 */
async function confirmShare(
	page: Page,
	title: string,
	clicks = 1,
): Promise<void> {
	const dialog = page.getByRole("dialog", { name: "Đưa vào kho chung?" });
	await expect(dialog).toContainText(title);
	await expect(dialog).toContainText("Mọi giáo viên của trung tâm đều thấy");
	await expect(dialog).toContainText("không sửa hay xóa được nữa");
	await checkViewports(page, "share-confirm");
	await dialog
		.getByRole("button", { name: "Đưa vào kho" })
		.click({ clickCount: clicks });
}

test.describe("Học liệu riêng và kho chung của trung tâm", () => {
	test.setTimeout(240_000);

	test("giáo viên nhân bản và giữ nội dung riêng, chủ trung tâm đưa vào kho chung cho mọi người", async ({
		browser,
		request,
	}) => {
		const orgId = await seedCenter(unique("Trung tâm"));
		const signIn = (memberRole: string, name: string) =>
			signedInPage(browser, request, {
				role: "teacher",
				orgId,
				memberRole,
				name,
			});
		const { page: owner } = await signIn("owner", "Chủ trung tâm");
		const { page: an, userId: anId } = await signIn("class_teacher", "Cô An");
		const { page: binh } = await signIn("class_teacher", "Thầy Bình");
		const { ids, titles } = await seedMaterials(orgId, anId);

		const packs = `${TEACHER_BASE_URL}/assignments/packs`;
		const pages = [
			[packs, titles.pack],
			[`${TEACHER_BASE_URL}/syllabus`, titles.syllabus],
			[`${TEACHER_BASE_URL}/materials`, titles.material],
			[`${TEACHER_BASE_URL}/vocab`, titles.deck],
		] as const;

		// Đồng nghiệp mở được mọi trang nhưng không thấy nội dung riêng của An.
		for (const [url, title] of pages) {
			await binh.goto(url);
			await expect(binh.getByRole("heading", { level: 1 })).toBeVisible();
			await binh.waitForLoadState("networkidle");
			await expect(binh.getByText(title)).toHaveCount(0);
		}
		await binh.goto(`${packs}/${ids.pack}`);
		await expect(binh.getByText(titles.pack)).toHaveCount(0);
		await binh.goto(`${TEACHER_BASE_URL}/syllabus/${ids.syllabus}`);
		await expect(
			binh.getByRole("heading", { name: "Không tìm thấy syllabus" }),
		).toBeVisible();

		// An thấy nội dung của mình, sửa được, và nhân bản bộ của trung tâm.
		for (const [url, title] of pages) {
			await an.goto(url);
			await expect(an.getByText(title).first()).toBeVisible();
			await expect(an.getByText("Của bạn").first()).toBeVisible();
			await expect(
				an.getByRole("button", { name: /^Đưa vào kho chung/ }),
			).toHaveCount(0);
			await checkViewports(an, `teacher-${url.split("/").at(-1)}`);
		}
		await an.goto(`${packs}/${ids.centerPack}`);
		await expect(
			an.getByRole("button", { name: `Nhân bản ${titles.centerPack}` }),
		).toBeVisible();
		await expect(an.getByRole("button", { name: "Chỉnh sửa" })).toHaveCount(0);
		await checkViewports(an, "teacher-center-pack");
		await an
			.getByRole("button", { name: `Nhân bản ${titles.centerPack}` })
			.click();
		await expect(an).not.toHaveURL(`${packs}/${ids.centerPack}`);
		await expect(an.getByRole("button", { name: "Chỉnh sửa" })).toBeVisible();
		await an.goto(`${packs}?scope=mine`);
		await expect(an.getByText("2 Self Study Plan")).toBeVisible();
		await an.goto(`${TEACHER_BASE_URL}/syllabus/${ids.syllabus}`);
		await expect(
			an.getByRole("button", { name: "+ Thêm module" }),
		).toBeVisible();
		await checkViewports(an, "teacher-own-syllabus");

		// Chủ trung tâm: đề và tài liệu riêng bên trong phải vào kho trước.
		await owner.goto(`${CENTER_BASE_URL}/assignments/packs`);
		await expect(owner.getByText("Của Cô An").first()).toBeVisible();
		await checkViewports(owner, "owner-packs");
		await owner
			.getByRole("button", { name: `Đưa vào kho chung: ${titles.pack}` })
			.click();
		await confirmShare(owner, titles.pack);
		await expect(
			owner.getByText(`Đề cần chia sẻ: “${titles.prompt}”.`),
		).toBeVisible();
		await owner.goto(`${CENTER_BASE_URL}/assignments/packs/${ids.pack}`);
		const promptNotice = owner.getByRole("region", {
			name: "Đề riêng trong Self Study Plan",
		});
		await expect(promptNotice).toContainText(titles.prompt);
		await expect(
			owner.getByRole("button", { name: `Đưa vào kho chung: ${titles.pack}` }),
		).toBeDisabled();
		await checkViewports(owner, "owner-pack-with-private-prompt");
		// Mất mạng thì báo ngay, và có mạng lại cũng không tự gửi.
		await owner.context().setOffline(true);
		await promptNotice.getByRole("button").click();
		await confirmShare(owner, titles.prompt);
		await expect(
			owner.getByText("Không kết nối được máy chủ").first(),
		).toBeVisible();
		await expect(owner.getByRole("dialog")).toHaveCount(0);
		const sentLater = countShares(owner);
		await owner.context().setOffline(false);
		await owner.waitForTimeout(1_000);
		expect(sentLater()).toBe(0);
		await expect(promptNotice).toContainText(titles.prompt);
		await share(owner, titles.prompt);
		await expect(promptNotice).toHaveCount(0);
		await share(owner, titles.pack);

		await owner.goto(`${CENTER_BASE_URL}/syllabus/${ids.syllabus}`);
		await expect(
			owner.getByRole("region", { name: "Tài liệu riêng trong giáo trình" }),
		).toContainText(titles.material);
		await checkViewports(owner, "owner-syllabus-with-private-material");
		await share(owner, titles.material);
		await share(owner, titles.syllabus);
		await owner.goto(`${CENTER_BASE_URL}/syllabus`);
		await expect(owner.getByText("Của Cô An · đã vào kho chung")).toBeVisible();
		await checkViewports(owner, "owner-syllabus-list");

		await owner.goto(`${CENTER_BASE_URL}/vocab`);
		await expect(
			owner.getByTestId(`vocab-deck-source-badge-${ids.deck}`),
		).toHaveText("Của Cô An");
		await checkViewports(owner, "owner-vocab");
		await share(owner, titles.deck);

		// Từ nay đồng nghiệp thấy và dùng được, nhưng không ai sửa bản chung.
		for (const [url, title] of pages) {
			await binh.goto(url);
			await expect(binh.getByText(title).first()).toBeVisible();
		}
		await binh.goto(`${TEACHER_BASE_URL}/syllabus/${ids.syllabus}`);
		await expect(
			binh.getByText(/nằm trong kho chung nên bạn chỉ xem được/),
		).toBeVisible();
		await expect(
			binh.getByRole("button", {
				name: `Nhân bản giáo trình ${titles.syllabus}`,
			}),
		).toBeVisible();
		await expect(
			binh.getByRole("button", { name: "+ Thêm module" }),
		).toHaveCount(0);
		await checkViewports(binh, "teacher-shared-syllabus");
		await an.goto(`${packs}/${ids.pack}`);
		await expect(
			an.getByRole("heading", { level: 1, name: titles.pack }),
		).toBeVisible();
		await expect(an.getByRole("button", { name: "Chỉnh sửa" })).toHaveCount(0);
	});
});
