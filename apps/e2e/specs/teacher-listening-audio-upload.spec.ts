import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { expect, type Page, test } from "@playwright/test";
import { orgIdForTeacherEmail, seedUserViaE2e, signUpViaApi } from "./helpers";
import { seedQuizFixture } from "./helpers-quiz";
import {
	API_ORIGIN,
	LMS_ORIGIN,
	STUDENT_BASE_URL,
	TEACHER_BASE_URL,
} from "./origins";

const LOCAL_DB_PATH = fileURLToPath(new URL("../local.db", import.meta.url));
const SAMPLE_MP3 = readFileSync(
	new URL("../fixtures/speaking-sample.mp3", import.meta.url),
);
const PASSWORD = "password-8chars";

async function signInStudentContext(
	page: Page,
	email: string,
	password = PASSWORD,
): Promise<void> {
	const res = await page
		.context()
		.request.post(`${API_ORIGIN}/api/auth/sign-in/email`, {
			headers: {
				"Content-Type": "application/json",
				Origin: LMS_ORIGIN,
			},
			data: { email, password },
		});
	expect(res.status()).toBe(200);
}

async function openStudentQuizPaper(
	page: Page,
	assignmentId: string,
): Promise<void> {
	await page.goto(`${STUDENT_BASE_URL}/learn/quizzes/${assignmentId}`);
	const paper = page.getByTestId("navigator-progress");
	const startDialog = page.getByRole("alertdialog", {
		name: "Bắt đầu làm bài",
	});
	const resumeDialog = page.getByRole("alertdialog", {
		name: "Tiếp tục bài làm",
	});
	await expect(paper.or(startDialog).or(resumeDialog)).toBeVisible({
		timeout: 30_000,
	});
	if (await startDialog.isVisible()) {
		await startDialog.getByRole("button", { name: "Bắt đầu" }).click();
	}
	if (await resumeDialog.isVisible()) {
		await resumeDialog.getByRole("button", { name: "Tiếp tục" }).click();
	}
	await expect(paper).toBeVisible({ timeout: 20_000 });
}

test("1. Giáo viên tạo đề Listening tải MP3 → giao lớp → học viên thấy và stream được audio", async ({
	page,
	browser,
	request,
}) => {
	test.setTimeout(150_000);
	const runToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
	const studentEmail = `student.listen1.${runToken}@test.local`;
	const className = `Lớp Listening ${runToken}`;
	const promptTitle = `E2E Listening Upload ${runToken}`;

	const teacherEmail = await signUpViaApi(page, {
		name: "Cô Listening E2E",
	});
	const orgId = await orgIdForTeacherEmail(teacherEmail);
	const fixture = await seedQuizFixture({
		orgId,
		orgName: "unused",
		className,
		studentName: "Học Viên Listening 1",
		studentEmail,
		prompts: [],
	});
	await seedUserViaE2e(request, {
		email: studentEmail,
		password: PASSWORD,
		name: "Học Viên Listening 1",
		role: "student",
		emailVerified: true,
	});

	await page.goto(`${TEACHER_BASE_URL}/assignments/new`);
	await page.getByRole("button", { name: "Listening", exact: true }).click();
	await page
		.getByRole("button", { name: "Form completion", exact: true })
		.click();
	await page.getByLabel("Tiêu đề").fill(promptTitle);
	await page
		.getByLabel("Nội dung câu hỏi phía học viên")
		.first()
		.fill("Phone number: ____");
	await page.getByLabel("Đáp án chấm tự động").first().fill("0901234");

	await page.getByTestId("composer-audio-input").setInputFiles({
		name: "section1-live.mp3",
		mimeType: "audio/mpeg",
		buffer: SAMPLE_MP3,
	});
	await expect(page.getByTestId("composer-listening-audio-player")).toBeVisible(
		{
			timeout: 20_000,
		},
	);
	await expect(page.getByTestId("composer-missing-audio-warning")).toHaveCount(
		0,
	);

	await page.getByRole("button", { name: "Lưu vào ngân hàng" }).first().click();
	await expect(
		page.getByRole("heading", { name: "Đã thêm vào ngân hàng" }),
	).toBeVisible({ timeout: 20_000 });

	// Giao bài tập cho lớp qua UI
	await page.goto(`${TEACHER_BASE_URL}/classes/${fixture.classId}`);
	await page
		.getByRole("tab", { name: "Buổi học & luyện tập", exact: true })
		.click();
	await page.getByRole("button", { name: "Giao bài tập", exact: true }).click();
	const assignDialog = page.getByRole("dialog");
	await expect(assignDialog).toBeVisible();
	await assignDialog.getByLabel("Tìm đề sẵn sàng").fill(promptTitle);
	await assignDialog
		.getByRole("button", { name: new RegExp(promptTitle) })
		.click();
	await assignDialog
		.getByRole("button", { name: /Xem trước phía học viên/ })
		.click();
	await expect(assignDialog.locator("audio")).toBeVisible();
	await assignDialog
		.getByRole("button", { name: "Giao bài tập", exact: true })
		.click();
	await expect(assignDialog).toBeHidden({ timeout: 20_000 });

	const kernelRes = await page.request.get(`${API_ORIGIN}/api/kernel`);
	expect(kernelRes.status()).toBe(200);
	const kernel = (await kernelRes.json()) as {
		classAssignments: Array<{ id: string; classId: string; title: string }>;
	};
	const createdAssignment = kernel.classAssignments.find(
		(ca) => ca.classId === fixture.classId && ca.title === promptTitle,
	);
	if (!createdAssignment) {
		throw new Error("Created listening classAssignment not found in kernel");
	}

	const studentContext = await browser.newContext({ baseURL: LMS_ORIGIN });
	try {
		const studentPage = await studentContext.newPage();
		await signInStudentContext(studentPage, studentEmail);
		await openStudentQuizPaper(studentPage, createdAssignment.id);

		const player = studentPage.getByTestId("quiz-audio-player");
		await expect(player).toBeVisible({ timeout: 20_000 });
		await expect
			.poll(() =>
				player.evaluate((el) => {
					const audio = el as HTMLAudioElement;
					return audio.currentSrc || audio.src;
				}),
			)
			.not.toBe("");

		const fullRes = await studentContext.request.get(
			`${API_ORIGIN}/api/student/assignments/${createdAssignment.id}/audio`,
			{ headers: { Origin: LMS_ORIGIN } },
		);
		expect(fullRes.status()).toBe(200);
		expect(fullRes.headers()["content-type"]).toContain("audio/mpeg");
		expect((await fullRes.body()).byteLength).toBe(SAMPLE_MP3.byteLength);

		const rangeRes = await studentContext.request.get(
			`${API_ORIGIN}/api/student/assignments/${createdAssignment.id}/audio`,
			{
				headers: {
					Origin: LMS_ORIGIN,
					Range: "bytes=0-63",
				},
			},
		);
		expect(rangeRes.status()).toBe(206);
		expect((await rangeRes.body()).byteLength).toBe(64);
	} finally {
		await studentContext.close();
	}
});

test("2. Đề Listening cũ thiếu audio đã có quiz_attempt → giáo viên sửa thấy warning & tải bổ sung MP3 → học viên nghe được", async ({
	page,
	browser,
	request,
}) => {
	test.setTimeout(150_000);
	const runToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
	const studentEmail = `student.listen2.${runToken}@test.local`;
	const className = `Lớp Repair ${runToken}`;
	const brokenTitle = `Legacy Broken Listening ${runToken}`;
	const brokenPromptId = `ap-broken-${runToken}`;
	const brokenAssignmentId = `ca-broken-${runToken}`;
	const questions = [
		{
			stem: "Hotel name: ____",
			opts: null,
			answer: "Grand",
			alts: "",
			type: "form",
			pin: null,
		},
	];

	const teacherEmail = await signUpViaApi(page, {
		name: "Cô Repair Listening",
	});
	const orgId = await orgIdForTeacherEmail(teacherEmail);
	const fixture = await seedQuizFixture({
		orgId,
		orgName: "unused",
		className,
		studentName: "Học Viên Repair",
		studentEmail,
		prompts: [],
	});
	await seedUserViaE2e(request, {
		email: studentEmail,
		password: PASSWORD,
		name: "Học Viên Repair",
		role: "student",
		emailVerified: true,
	});

	const db = createClient({ url: `file:${LOCAL_DB_PATH}` });
	await db.execute("PRAGMA busy_timeout = 5000;");
	try {
		const nowMs = Date.now();
		const createdIso = new Date(nowMs).toISOString();
		const dueIso = new Date(nowMs + 7 * 86_400_000).toISOString().slice(0, 10);
		await db.execute({
			sql: `INSERT INTO assignment_prompt (
				id, org_id, task, genre, skill, part, type, title, band, level, source,
				prompt, intro, passage, transcript, cue_topic, cue_points,
				audio_name, audio_url, audio_key, image_url,
				questions, option_bank, word_bank, note, status, created_at
			) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
			args: [
				brokenPromptId,
				orgId,
				"s1",
				"form",
				"listening",
				"s1",
				"form",
				brokenTitle,
				"6.5",
				"6.5",
				"E2E Seed",
				"",
				"",
				"",
				"",
				"",
				"",
				"legacy-broken.mp3",
				"",
				null,
				"",
				JSON.stringify(questions),
				"[]",
				"[]",
				"",
				"ready",
				createdIso,
			],
		});
		await db.execute({
			sql: `INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due, note, created_at)
				VALUES (?,?,?,?,?,?,?,?)`,
			args: [
				brokenAssignmentId,
				orgId,
				fixture.classId,
				brokenPromptId,
				brokenTitle,
				dueIso,
				"",
				nowMs,
			],
		});
		await db.execute({
			sql: `INSERT INTO class_assignment_target (id, org_id, assignment_id, student_id, submitted_at)
				VALUES (?,?,?,?,?)`,
			args: [
				`cat-${runToken}`,
				orgId,
				brokenAssignmentId,
				fixture.studentId,
				null,
			],
		});
		await db.execute({
			sql: `INSERT INTO quiz_attempt (id, org_id, assignment_id, student_id, mode, status, questions_snapshot, answers, started_at)
				VALUES (?,?,?,?,?,?,?,?,?)`,
			args: [
				`qa-broken-${runToken}`,
				orgId,
				brokenAssignmentId,
				fixture.studentId,
				"assignment",
				"in_progress",
				JSON.stringify(questions),
				"{}",
				nowMs,
			],
		});
	} finally {
		db.close();
	}

	const studentContext = await browser.newContext({ baseURL: LMS_ORIGIN });
	try {
		const studentPage = await studentContext.newPage();
		await signInStudentContext(studentPage, studentEmail);
		await openStudentQuizPaper(studentPage, brokenAssignmentId);

		// 1. Học viên thấy thông báo lỗi thiếu file audio, không có player
		await expect(
			studentPage
				.getByRole("alert")
				.filter({ hasText: "File nghe chưa có trên hệ thống" }),
		).toBeVisible();
		await expect(studentPage.getByTestId("quiz-audio-player")).toHaveCount(0);

		// 2. Giáo viên mở sửa đề cũ -> thấy warning -> tải bổ sung MP3 -> Lưu thay đổi (không bị 409 lock)
		await page.goto(
			`${TEACHER_BASE_URL}/assignments/new?promptId=${brokenPromptId}`,
		);
		await expect(
			page.getByTestId("composer-missing-audio-warning"),
		).toBeVisible({
			timeout: 20_000,
		});
		await page.getByTestId("composer-audio-input").setInputFiles({
			name: "repaired-track.mp3",
			mimeType: "audio/mpeg",
			buffer: SAMPLE_MP3,
		});
		await expect(
			page.getByTestId("composer-listening-audio-player"),
		).toBeVisible({ timeout: 20_000 });
		await page.getByRole("button", { name: "Lưu thay đổi" }).first().click();
		await expect(
			page.getByRole("heading", { name: "Đã cập nhật bài tập" }),
		).toBeVisible({ timeout: 20_000 });

		// 3. Học viên reload lại trang làm bài -> thấy player và tải audio 200/206 thành công
		await openStudentQuizPaper(studentPage, brokenAssignmentId);
		const player = studentPage.getByTestId("quiz-audio-player");
		await expect(player).toBeVisible({ timeout: 20_000 });

		const audioRes = await studentContext.request.get(
			`${API_ORIGIN}/api/student/assignments/${brokenAssignmentId}/audio`,
			{ headers: { Origin: LMS_ORIGIN } },
		);
		expect(audioRes.status()).toBe(200);
		expect(audioRes.headers()["content-type"]).toContain("audio/mpeg");
		expect((await audioRes.body()).byteLength).toBe(SAMPLE_MP3.byteLength);
	} finally {
		await studentContext.close();
	}
});
