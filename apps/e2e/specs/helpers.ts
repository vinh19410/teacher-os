import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import {
	type APIRequestContext,
	expect,
	type Locator,
	type Page,
} from "@playwright/test";
import { ADMIN_BASE_URL, API_ORIGIN, LMS_ORIGIN, WEB_ORIGIN } from "./origins";

const MAIL_LOG_PATH = fileURLToPath(
	new URL("../.mail-log.jsonl", import.meta.url).href,
);
const LOCAL_DB_PATH = fileURLToPath(
	new URL("../local.db", import.meta.url).href,
);
/** Sign up through the unified `/login?tab=signup` UI (`apps/lms`).
 * Under the unified LMS origin, public email/password sign-up creates `student`
 * accounts landing under `/student`; emails in `ADMIN_EMAILS` / `TEACHER_EMAILS`
 * are rejected on public sign-up (`403 ROLE_SIGNUP_FORBIDDEN`).
 * Returns the email used so specs can address the created user row. */
export async function signUpViaUi(
	page: Page,
	opts: {
		name?: string;
		email?: string;
		password?: string;
		expectedUrl?: RegExp;
	} = {},
): Promise<string> {
	const email =
		opts.email ??
		`e2e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@test.local`;
	await page.goto("/login?tab=signup");
	const password = opts.password ?? "password-8chars";
	await page.locator("#signup-name").fill(opts.name ?? "E2E User");
	await page.locator("#signup-email").fill(email);
	await page.locator("#signup-password").fill(password);
	await page.locator("#signup-confirm-password").fill(password);
	await page.locator("#signup-accept-terms").check();
	await page.locator("#panel-signup button[type='submit']").click();
	await expect(page).toHaveURL(
		opts.expectedUrl ?? /\/(student|teacher|admin)/,
		{
			timeout: 30_000,
		},
	);
	return email;
}

/** Sign up through the API, promote the row to verified `teacher` in `local.db`,
 * and land on `/teacher/dashboard` with `/api/kernel` bootstrapped.
 * `page.request` shares the context cookie jar, so the browser is already
 * signed in when it navigates to `/teacher/dashboard`. */
export async function signUpViaApi(
	page: Page,
	opts: { name?: string; email?: string; password?: string } = {},
): Promise<string> {
	const email =
		opts.email ??
		`e2e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@test.local`;
	const res = await page.request.post(`${API_ORIGIN}/api/auth/sign-up/email`, {
		data: {
			name: opts.name ?? "E2E Teacher",
			email,
			password: opts.password ?? "password-8chars",
		},
		headers: { "Content-Type": "application/json", Origin: LMS_ORIGIN },
	});
	if (res.status() !== 200) {
		throw new Error(`sign-up failed (${res.status()}): ${await res.text()}`);
	}
	const client = createClient({
		url: `file:${LOCAL_DB_PATH}`,
	});
	try {
		await client.execute("PRAGMA busy_timeout = 5000;");
		await withBusyRetry(async () => {
			const rs = await client.execute({
				sql: "UPDATE user SET role = 'teacher', email_verified = 1 WHERE lower(email) = lower(?)",
				args: [email],
			});
			if (Number(rs.rowsAffected) < 1) {
				throw new Error("teacher user row not found yet");
			}
		}, 20);
	} finally {
		client.close();
	}
	// Chờ phản hồi bootstrap /api/kernel: URL đổi sang /teacher/dashboard trước
	// khi app nạp xong, và một goto kế tiếp của spec sẽ bị net::ERR_ABORTED cắt ngang.
	const kernelLoaded = page.waitForResponse(
		(r) => r.url().includes("/api/kernel") && r.ok(),
		{ timeout: 30_000 },
	);
	await page.goto("/teacher/dashboard");
	await kernelLoaded;
	await expect(page).toHaveURL(/\/teacher\/dashboard/, { timeout: 30_000 });
	return email;
}

async function withBusyRetry<T>(fn: () => Promise<T>, retries = 5): Promise<T> {
	for (let i = 0; i < retries; i++) {
		try {
			return await fn();
		} catch (err: unknown) {
			if (i === retries - 1) throw err;
			const { promise, resolve } = Promise.withResolvers<void>();
			setTimeout(resolve, 50 * (i + 1));
			await promise;
		}
	}
	throw new Error("retry exhausted");
}

export interface VerificationEmailEntry {
	to: string;
	subject?: string;
	url?: string;
	kind?: string;
	error?: string;
	at?: string;
	// Plan TOS-21 (#454): recordingMailer lưu thêm header mới của thư thông báo.
	replyTo?: string | null;
	fromName?: string | null;
	// Plan TOS-22 (#463): recordingMailer đánh dấu failed: true cho thư thông báo tới @bounce.test.
	failed?: boolean;
	// #570: khóa chống gửi trùng của thư mời / gửi lại lời mời.
	idempotencyKey?: string | null;
	// #1193: text body để E2E kiểm tra nội dung email thông báo không rò PII.
	text?: string;
}

export async function readVerificationEmails(): Promise<
	VerificationEmailEntry[]
> {
	return withBusyRetry(async () => {
		if (!existsSync(MAIL_LOG_PATH)) return [];
		const content = readFileSync(MAIL_LOG_PATH, "utf8");
		const lines = content.split("\n").filter((l) => l.trim().length > 0);
		return lines.map((l) => JSON.parse(l) as VerificationEmailEntry);
	});
}

/** Bóc URL verify từ mail log cho `email` (poll 20×500ms), mở link và bấm
 * CTA trên trang xác nhận — landing phải là /verify-email?verified=ok của
 * cổng student, không còn landing thẳng gate. */
export async function verifyStudentEmailFromMailLog(
	page: Page,
	email: string,
): Promise<void> {
	let verifyUrl: string | undefined;
	for (let i = 0; i < 20; i++) {
		const emails = await readVerificationEmails();
		const entry = emails.find(
			(e) =>
				e.to.trim().toLowerCase() === email.trim().toLowerCase() && !!e.url,
		);
		if (entry?.url) {
			verifyUrl = entry.url;
			break;
		}
		await page.waitForTimeout(500);
	}
	expect(verifyUrl, "verification email logged").toBeDefined();

	await page.goto(verifyUrl as string);
	await expect(page).toHaveURL(/\/verify-email\?verified=ok/);
	await expect(page.getByText("Email đã được xác thực")).toBeVisible();

	await page.getByRole("button", { name: "Vào cổng học viên" }).click();
	// Pin đúng origin + prefix student đích; gate tự quyết /onboarding hay portal.
	await expect(page).toHaveURL(new RegExp(`^${LMS_ORIGIN}/student`), {
		timeout: 20_000,
	});
}

/** Org đầu tiên của giáo viên (bootstrap tạo ở request /api đầu tiên sau
 * đăng ký, có thể sau khi URL đã sang /dashboard) — retry tới khi bootstrap
 * xong thay vì throw ngay (flaky một lần query). */
export async function orgIdForTeacherEmail(email: string): Promise<string> {
	const client = createClient({
		url: `file:${LOCAL_DB_PATH}`,
	});
	await client.execute("PRAGMA busy_timeout = 5000;");
	try {
		const res = await withBusyRetry(async () => {
			const rs = await client.execute({
				sql: `SELECT m.org_id AS id FROM membership m JOIN user u ON u.id = m.user_id
					WHERE lower(u.email) = lower(?) ORDER BY m.created_at, m.id LIMIT 1`,
				args: [email],
			});
			if (!rs.rows[0]) throw new Error("no org yet, waiting for bootstrap");
			return rs;
		}, 30);
		return String(res.rows[0]?.id);
	} finally {
		client.close();
	}
}

/** Org đầu tiên trong DB — fallback khi seed không truyền teacherEmail. */
async function firstOrgId(client: Client): Promise<string> {
	const orgRow = await withBusyRetry(async () => {
		const res = await client.execute(
			"SELECT id FROM organization ORDER BY created_at ASC, id ASC LIMIT 1",
		);
		if (!res.rows[0]) {
			throw new Error("seedStudent: no org yet, waiting for bootstrap");
		}
		return res;
	}, 30);
	return String(orgRow.rows[0]?.id);
}

/**
 * Seed a student record directly into local.db for E2E tests (Decision D6).
 * Resolves the target org from the logged-in teacher's email, or falls back
 * to the earliest global org.
 */
export async function seedStudent(opts: {
	teacherEmail?: string;
	name: string;
	email?: string;
	phone?: string;
	/** Đặt onboarding_completed_at để portal bỏ wizard onboarding (TOS-21). */
	onboarded?: boolean;
	/**
	 * Đặt `placement_prompt_dismissed_at` để tránh modal Placement chặn luồng
	 * test khi `e2e-lead-org` đã phát hành đề trong cùng phiên E2E.
	 */
	placementPromptDismissed?: boolean;
}): Promise<{ id: string; name: string; email: string }> {
	const client = createClient({
		url: `file:${LOCAL_DB_PATH}`,
	});
	await client.execute("PRAGMA busy_timeout = 5000;");
	try {
		const slug =
			opts.name
				.normalize("NFD")
				.replace(/[\u0300-\u036f]/g, "")
				.toLowerCase()
				.replace(/[^a-z0-9]+/g, "") || "student";
		const email = opts.email ?? `${slug}.${Date.now()}@e2e.test`;

		const orgId = opts.teacherEmail
			? // Org lookup tự mở client riêng và retry tới khi bootstrap xong.
				await orgIdForTeacherEmail(opts.teacherEmail)
			: // Fallback dùng client đang mở của seedStudent.
				await firstOrgId(client);

		const id = crypto.randomUUID();
		const now = Date.now();

		await withBusyRetry(() =>
			client.execute({
				sql: `INSERT INTO student (id, org_id, name, phone, email, zalo, parent_name, parent_phone, onboarding_completed_at, placement_prompt_dismissed_at, created_at)
					VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
				args: [
					id,
					orgId,
					opts.name,
					opts.phone ?? "0901234567",
					email,
					opts.phone ?? "0901234567",
					"",
					"",
					...(opts.onboarded ? [now] : [null]),
					opts.placementPromptDismissed === true ? now : null,
					now,
				],
			}),
		);

		return { id, name: opts.name, email };
	} finally {
		client.close();
	}
}
/** Navigate to a class's merged "Buổi học & luyện tập" tab (#391, #520) — it renders
 * the session cards and the assigned-practice accordion. Text counts must
 * scope to the tab while on it. */
export async function openClassScheduleTab(page: Page, className: string) {
	await page.getByText("Lớp học", { exact: true }).first().click();
	await expect(page).toHaveURL(/\/classes$/);
	// Redesign #349: the classes list is a card grid — the class title is the
	// only h3 on the page; clicking it bubbles to the card button.
	const classRow = page.locator("h3", { hasText: className });
	await expect(classRow).toBeVisible();
	await classRow.click();
	await page
		.getByRole("tab", { name: "Buổi học & luyện tập", exact: true })
		.click();
}

/** Trong chi tiết lớp: mở danh sách toàn bộ bài đã giao, nơi có nút giao bài
 * chung cho cả lớp và bộ lọc. */
export async function openAssignedWork(page: Page) {
	await page
		.getByRole("tab", { name: "Buổi học & luyện tập", exact: true })
		.click();
	await page.getByRole("button", { name: /^Tất cả bài giao/ }).click();
}

/** Chọn một buổi trong danh sách (mặc định buổi đầu) và trả về khung chi tiết,
 * nơi có mọi thao tác của buổi đó. */
export async function openSession(
	page: Page,
	row: Locator = page.getByTestId("session-row").first(),
): Promise<Locator> {
	await row.getByRole("button").click();
	const detail = page.getByTestId("session-detail");
	await expect(detail).toBeVisible();
	return detail;
}

/** Navigate to a class's "Học viên" tab (#391) — "+ Thêm học viên vào lớp",
 * "Sửa" học phí và chuỗi `Học phí: …` sống ở tab này. */
export async function openClassRosterTab(page: Page, className: string) {
	await page.getByText("Lớp học", { exact: true }).first().click();
	await expect(page).toHaveURL(/\/classes$/);
	const classRow = page.locator("h3", { hasText: className });
	await expect(classRow).toBeVisible();
	await classRow.click();
	await page.getByRole("tab", { name: "Học viên", exact: true }).click();
}

/** Today as yyyy-mm-dd in Vietnam (UTC+7) via Intl parts — never a UTC slice
 * or machine-local Date, which drift a day between 00:00–07:00 VN. */
export function vietnamTodayISO(): string {
	const parts = new Intl.DateTimeFormat("en-CA", {
		timeZone: "Asia/Ho_Chi_Minh",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).formatToParts(new Date());
	const get = (type: string) =>
		parts.find((p) => p.type === type)?.value ?? "00";
	return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Weekday (Mon=0 … Sun=6, schedule.days convention) of a yyyy-mm-dd string,
 * parsed at UTC midnight — never Date#getDay() on the runner's machine. */
export function vnWeekdayMon0(iso: string): number {
	return (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7;
}

/** yyyy-mm-dd + n days, UTC-anchored — ISO strings carry no DST, so plain
 * day-millisecond math is exact and machine-local timezones never leak. */
export function addDaysISO(iso: string, n: number): string {
	return new Date(
		new Date(`${iso}T00:00:00Z`).getTime() + n * 24 * 60 * 60 * 1000,
	)
		.toISOString()
		.slice(0, 10);
}

/** Monday-start week containing `iso` (week-grid convention). */
export function mondayWeekStartISO(iso: string): string {
	return addDaysISO(iso, -vnWeekdayMon0(iso));
}

/** yyyy-mm-dd của hôm nay (giờ VN) + n ngày — specs học phí (#322) dùng hạn
 * tương đối thay vì ngày cố định để badge "Quá hạn" suy ra từ `due` không tự
 * lật trạng thái khi lịch chạy qua mốc nào đó. */
export function isoInDaysFromTodayVN(n: number): string {
	return addDaysISO(vietnamTodayISO(), n);
}

/** Navigate the /schedule grid to an explicit week. Issue #121: specs must
 * never depend on "current week" — on a VN Sunday a "start tomorrow" seed
 * lands its dated rows in the NEXT Monday-start week, so week-scoped
 * assertions pin the ?week= param instead. */
export async function gotoWeek(
	page: Page,
	weekStartISO: string,
): Promise<void> {
	await page.goto(`/teacher/schedule?week=${weekStartISO}`);
}

/** Fill a rich text editor (Tiptap contenteditable) by its Field label.
 * Works because RichTextEditor wires aria-labelledby through the Field label
 * id — `getByLabel` resolves straight to the .ProseMirror element, and
 * Playwright's `fill()` supports contenteditable officially. */
export async function fillRichEditor(
	page: Page,
	label: string,
	text: string,
): Promise<void> {
	const editor = page.getByLabel(label, { exact: true });
	await editor.click();
	await editor.fill(text);
}

/** Writing prompts need an explicit writing type and a genre (dạng đề)
 * before a ready save; nothing is preselected on /assignments/new. */
export async function selectWritingTask2(
	page: Page,
	genre = "Discuss both views",
): Promise<void> {
	await page.getByRole("button", { name: "Bài 2 · 250 từ" }).first().click();
	await page.getByRole("button", { name: genre }).click();
}

/** The ready save button is always enabled; clicking it with missing fields
 * must surface the blockers alert and neither save nor leave the form. */
export async function expectReadySaveBlocked(page: Page): Promise<void> {
	const save = page.getByRole("button", { name: "Lưu vào ngân hàng" }).first();
	await expect(save).toBeEnabled();
	await save.click();
	await expect(page.getByTestId("assignment-save-missing-alert")).toBeVisible();
	await expect(
		page.getByRole("heading", { name: "Đã thêm vào ngân hàng" }),
	).toBeHidden();
	await expect(page).toHaveURL(/\/assignments\/new$/);
}

/**
 * Chụp trọn một phần tử cao hơn viewport nằm trong container cuộn (vd. panel
 * trong modal `overflow-y-auto`): `locator.screenshot()` mặc định để phần ngoài
 * scrollport bị clip thành trắng. Tạm nâng chiều cao viewport (giữ nguyên rộng
 * để container query không đổi) tới chiều cao phần tử rồi trả về viewport cũ.
 * Thanh sticky trong ảnh sẽ nằm ở vị trí tự nhiên cuối phần tử — muốn chứng minh
 * thanh đang bám thì chụp riêng bằng `page.screenshot()` ở viewport thật.
 */
export async function captureFullElement(
	page: Page,
	locator: Locator,
	path: string,
): Promise<void> {
	const box = await locator.boundingBox();
	const viewport = page.viewportSize();
	if (!box || !viewport) {
		throw new Error("captureFullElement: element or viewport unavailable");
	}
	const fullHeight = Math.ceil(box.height) + 200;
	if (fullHeight > 8000) {
		throw new Error(`captureFullElement: element too tall (${fullHeight}px)`);
	}
	await page.setViewportSize({ width: viewport.width, height: fullHeight });
	try {
		await locator.scrollIntoViewIfNeeded();
		await locator.screenshot({ path });
	} finally {
		await page.setViewportSize(viewport);
	}
}

/**
 * Không tràn ngang ở document. Khi modal đang mở, overlay (`fixed inset-0 … overflow-y-auto`)
 * là scroll container nên tràn ngang bên trong modal không đẩy được `scrollWidth` của
 * document — kiểm thêm dialog và overlay của nó.
 */
export async function expectNoHorizontalOverflow(page: Page, label: string) {
	const overflow = await page.evaluate(() => {
		const doc = document.documentElement;
		if (doc.scrollWidth > doc.clientWidth) return true;
		const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
		const overlay = dialog?.parentElement ?? null;
		return (
			dialog !== null &&
			(dialog.scrollWidth > dialog.clientWidth ||
				(overlay !== null && overlay.scrollWidth > overlay.clientWidth))
		);
	});
	expect(overflow, `không tràn ngang ở ${label}`).toBe(false);
}

/** Kích hoạt enrollment qua API seam (/api/enrollments/:id/accept).
 * Mang theo session cookie và Origin header. */
export async function acceptEnrollment(
	page: Page,
	enrollmentId: string,
): Promise<void> {
	const response = await page.request.post(
		`${API_ORIGIN}/api/enrollments/${enrollmentId}/accept`,
		{
			data: {},
			headers: {
				Origin: WEB_ORIGIN,
				"Content-Type": "application/json",
			},
		},
	);
	if (response.status() !== 200) {
		throw new Error(
			`acceptEnrollment failed (${response.status()}): ${await response.text()}`,
		);
	}
}

/** Kích hoạt toàn bộ enrollment đang ở trạng thái 'invited' của lớp qua API. */
export async function acceptAllClassEnrollments(
	page: Page,
	classId: string,
): Promise<void> {
	const response = await page.request.get(`${API_ORIGIN}/api/kernel`);
	if (response.status() !== 200) {
		throw new Error(`getKernelSnapshot failed (${response.status()})`);
	}
	const snap = (await response.json()) as {
		enrollments?: Array<{ id: string; classId: string; status?: string }>;
	};
	const enrollments = (snap.enrollments ?? []).filter(
		(e) => e.classId === classId && e.status === "invited",
	);
	for (const en of enrollments) {
		await acceptEnrollment(page, en.id);
	}
}

// --- Admin console (plan #413 phase 7) --------------------------------------

/** Email admin mặc định của e2e — khớp E2E_ADMIN_EMAILS trong boot.ts. */
export const ADMIN_EMAIL =
	(process.env.E2E_ADMIN_EMAILS ?? "admin@e2e.local").split(",")[0]?.trim() ??
	"admin@e2e.local";
export const ADMIN_PASSWORD = "password-8chars";

/**
 * Seed/upsert tài khoản có mật khẩu credential qua endpoint E2E-only
 * `POST /__e2e/seed-user` (chỉ có trong `apps/e2e/src/boot.ts`, giữ parity
 * tuyệt đối với production khi chặn `ADMIN_EMAILS` / `TEACHER_EMAILS` tự đăng
 * ký qua `POST /api/auth/sign-up/email`).
 */
export async function seedUserViaE2e(
	request: APIRequestContext,
	opts: {
		email: string;
		password?: string;
		name?: string;
		role: "admin" | "teacher" | "student";
		emailVerified?: boolean;
	},
): Promise<{
	ok: true;
	id: string;
	email: string;
	role: string;
	emailVerified: boolean;
}> {
	const res = await request.post(`${API_ORIGIN}/__e2e/seed-user`, {
		headers: { "Content-Type": "application/json" },
		data: {
			email: opts.email,
			password: opts.password ?? "password-8chars",
			name: opts.name ?? "E2E User",
			role: opts.role,
			emailVerified: opts.emailVerified ?? true,
		},
	});
	if (res.status() !== 200) {
		throw new Error(
			`seedUserViaE2e failed (${res.status()}): ${await res.text()}`,
		);
	}
	return (await res.json()) as {
		ok: true;
		id: string;
		email: string;
		role: string;
		emailVerified: boolean;
	};
}

/**
 * Đảm bảo có đúng MỘT tài khoản admin hợp lệ (`role='admin'`,
 * `email_verified=1`) cho cả run thông qua endpoint E2E-only
 * `POST /__e2e/seed-user`. Idempotent.
 */
export async function ensureAdminAccount(
	request: APIRequestContext,
): Promise<void> {
	await seedUserViaE2e(request, {
		email: ADMIN_EMAIL,
		password: ADMIN_PASSWORD,
		name: "E2E Admin",
		role: "admin",
		emailVerified: true,
	});
}

/** Đăng nhập admin qua form hợp nhất `/login` → tự redirect `/platform/library/tests`. */
export async function adminSignInViaUi(page: Page): Promise<void> {
	await page.goto(`${LMS_ORIGIN}/login`);
	await page.locator("#signin-email").fill(ADMIN_EMAIL);
	await page.locator("#signin-password").fill(ADMIN_PASSWORD);
	await page.locator("#panel-signin button[type='submit']").click();
	await expect(page).toHaveURL(/\/platform\/library\/tests/, {
		timeout: 30_000,
	});
	await expect(
		page.getByRole("heading", { name: "Thư viện đề" }),
	).toBeVisible();
}

/** Đăng nhập admin rồi mở trang tạo bộ đề mới (link "Tạo bộ đề" có 2 bản
 * khi list rỗng — đi thẳng URL cho ổn định). */
export async function adminOpenNewTestPage(page: Page): Promise<void> {
	await adminSignInViaUi(page);
	await page.goto(`${ADMIN_BASE_URL}/library/tests/new`);
	await expect(
		page.getByRole("heading", { name: "Tạo bộ đề mới" }),
	).toBeVisible();
}

/** Sinh buffer MP3 hợp lệ tối thiểu (10 MPEG1 Layer3 frame) — không commit
 * binary fixture; header frame thật để gần hành vi file thật. */
export function mp3FixtureBytes(): Buffer {
	const frame = Buffer.alloc(417, 0);
	frame[0] = 0xff; // sync
	frame[1] = 0xfb; // MPEG1 Layer3, no CRC
	frame[2] = 0x90; // 128 kbps, 44.1 kHz
	frame[3] = 0x64;
	return Buffer.concat(Array.from({ length: 10 }, () => frame));
}

/**
 * TOS-17 (#451 / D6): tạo thành viên tổ chức với `membership.role` chỉ định
 * (`"ta"` | `"class_teacher"`) trong org của `teacherEmail` và đăng nhập sẵn
 * trên `page` (qua cookie session của `/api/auth/sign-up/email`) trước khi
 * trình duyệt gọi `/api/kernel` lần đầu.
 */
export async function seedOrgMember(
	page: Page,
	opts: {
		teacherEmail: string;
		role: "ta" | "class_teacher";
		name?: string;
		email?: string;
		password?: string;
	},
): Promise<{ id: string; email: string; orgId: string; role: string }> {
	const orgId = await orgIdForTeacherEmail(opts.teacherEmail);
	const email =
		opts.email ??
		`e2e-${opts.role}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@test.local`;
	const password = opts.password ?? "password-8chars";
	const name =
		opts.name ?? (opts.role === "ta" ? "Trợ giảng E2E" : "GV Đứng Lớp E2E");

	// Rời app trước khi đổi tài khoản: trang đang mở mất cookie sẽ tự chuyển về
	// /login và hủy lần `goto` kế tiếp của spec.
	await page.goto("about:blank");
	await page.context().clearCookies();

	const res = await page.request.post(`${API_ORIGIN}/api/auth/sign-up/email`, {
		data: { name, email, password },
		headers: {
			"Content-Type": "application/json",
			Origin: WEB_ORIGIN,
		},
	});
	if (res.status() !== 200) {
		throw new Error(
			`seedOrgMember sign-up failed (${res.status()}): ${await res.text()}`,
		);
	}

	const client = createClient({
		url: `file:${LOCAL_DB_PATH}`,
	});
	await client.execute("PRAGMA busy_timeout = 5000;");
	try {
		const userId = await withBusyRetry(async () => {
			const rs = await client.execute({
				sql: "SELECT id FROM user WHERE lower(email) = lower(?) LIMIT 1",
				args: [email],
			});
			const id = rs.rows[0]?.id;
			if (!id) throw new Error("seedOrgMember: user row not found yet");
			return String(id);
		}, 20);

		const now = Date.now();
		await withBusyRetry(async () => {
			await client.execute({
				sql: "UPDATE user SET role = 'teacher', email_verified = 1 WHERE id = ?",
				args: [userId],
			});
			await client.execute({
				sql: "DELETE FROM membership WHERE user_id = ?",
				args: [userId],
			});
			await client.execute({
				sql: "INSERT INTO membership (id, org_id, user_id, role, created_at) VALUES (?, ?, ?, ?, ?)",
				args: [crypto.randomUUID(), orgId, userId, opts.role, now],
			});
		}, 10);

		return { id: userId, email, orgId, role: opts.role };
	} finally {
		client.close();
	}
}

/**
 * Spec khác chạy chung DB có thể đã publish bài test đầu vào (#748), khi đó
 * modal nhắc làm bài che dashboard học viên: đóng nó ngay khi nó chặn thao tác.
 *
 * Modal chỉ hiện sau khi query trạng thái placement trả về, nên có thể hiện
 * đúng lúc trang đang chuyển route rồi tự biến mất. Kiểm tra lại trước mỗi lần
 * bấm để handler không chờ một nút không còn tồn tại.
 */
export async function dismissPlacementPromptWhenBlocking(
	page: Page,
): Promise<void> {
	await page.addLocatorHandler(
		page.getByTestId("placement-prompt-modal"),
		async (modal) => {
			await expect(async () => {
				if (await modal.isVisible()) {
					await modal
						.getByRole("button", { name: "Để sau" })
						.click({ timeout: 1_000 });
				}
			}).toPass({ timeout: 15_000 });
		},
	);
}

/** Nộp bài trong bản xem trước của giáo viên: nút trên header rồi xác nhận,
 * đúng hai bước như màn làm bài của học viên. */
export async function submitStudentPreview(page: Page): Promise<void> {
	const preview = page.getByRole("dialog", { name: /Xem trước phía học viên/ });
	await preview.getByRole("button", { name: "Nộp bài" }).first().click();
	await page
		.getByRole("alertdialog")
		.getByRole("button", { name: "Nộp bài" })
		.click();
}

/** Form «Tạo hóa đơn» mở ở học phí lần 1/2; chuyển sang tự nhập số tiền. */
export async function chooseFreeInvoiceAmount(dialog: Locator): Promise<void> {
	await dialog.getByRole("radio", { name: /Nhập số tiền/ }).check();
}
