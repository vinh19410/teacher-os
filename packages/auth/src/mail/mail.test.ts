import { afterEach, describe, expect, test, vi } from "vitest";
import {
	composeFrom,
	createCloudflareEmailMailer,
	createHybridMailer,
	createLogMailer,
	createResendMailer,
	parseCloudflareFrom,
	parseEmailAddressList,
} from "./mailer";
import { resetPasswordEmailTemplate } from "./reset-password-email-template";
import { verificationEmailTemplate } from "./verification-email-template";

describe("verificationEmailTemplate", () => {
	const sampleUrl =
		"https://api.example.com/api/auth/verify-email?token=abc123xyz&callbackURL=https%3A%2F%2Fapp.example.com%2Flogin";

	test("generates valid HTML meeting email client and branding requirements", () => {
		const { html, text } = verificationEmailTemplate({ url: sampleUrl });

		expect(html).toContain('lang="vi"');
		expect(html).toContain('color-scheme" content="light dark"');
		expect(html).toContain("Xác thực email");
		expect(html).toContain("Cô Mỹ Dạy Tiếng Anh");
		expect(html).toContain("hiệu lực trong 1 giờ");
		expect(html).toContain('role="presentation"');

		// URL escaped in href and present in fallback
		const escaped = sampleUrl.replace(/&/g, "&amp;");
		expect(html).toContain(`href="${escaped}"`);
		expect(html).toContain(escaped);

		// HTML size budget
		expect(html.length).toBeLessThan(15_000);

		// Text part verification
		expect(text).toContain(sampleUrl);
		expect(text).toContain("hiệu lực 1 giờ");
		// URL must be on its own line
		expect(text).toMatch(/^https?:\/\/\S+$/m);
	});
});

describe("resetPasswordEmailTemplate", () => {
	const sampleUrl =
		"https://api.example.com/api/auth/reset-password/tok123?callbackURL=https%3A%2F%2Fapp.example.com%2Freset-password&x=1";

	test("generates valid HTML meeting email client and branding requirements", () => {
		const { html, text } = resetPasswordEmailTemplate({ url: sampleUrl });

		expect(html).toContain('lang="vi"');
		expect(html).toContain('color-scheme" content="light dark"');
		expect(html).toContain("Đặt lại mật khẩu");
		expect(html).toContain("Cô Mỹ Dạy Tiếng Anh");
		expect(html).toContain("1 giờ");
		expect(html).toContain('role="presentation"');

		const escaped = sampleUrl.replace(/&/g, "&amp;");
		expect(html).toContain(`href="${escaped}"`);
		expect(html.length).toBeLessThan(15_000);

		expect(text).toContain(sampleUrl);
		expect(text).toContain("1 giờ");
		expect(text).toMatch(/^https?:\/\/\S+$/m);
	});

	test("escapes markup in the url instead of injecting it", () => {
		const { html } = resetPasswordEmailTemplate({
			url: 'https://x.test/a?b="><script>alert(1)</script>',
		});
		expect(html).not.toContain("<script>alert(1)</script>");
		expect(html).toContain("&lt;script&gt;");
	});
});

describe("createResendMailer", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	test("posts to Resend API with correct headers, payload, and AbortSignal", async () => {
		const fetchMock = vi.fn().mockResolvedValue({
			ok: true,
			status: 200,
			json: async () => ({ id: "email-123" }),
			text: async () => JSON.stringify({ id: "email-123" }),
		});
		vi.stubGlobal("fetch", fetchMock);

		const mailer = createResendMailer({
			apiKey: "test-api-key",
			from: '"Cô Mỹ Dạy Tiếng Anh" <onboarding@resend.dev>',
		});

		await mailer.send({
			to: "student@example.com",
			subject: "Verify Email",
			html: "<p>Hello</p>",
			text: "Hello",
		});

		expect(fetchMock).toHaveBeenCalledTimes(1);
		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toBe("https://api.resend.com/emails");
		expect(init.method).toBe("POST");
		expect(init.headers).toEqual({
			Authorization: "Bearer test-api-key",
			"Content-Type": "application/json",
		});
		expect(init.signal).toBeDefined();
		const body = JSON.parse(init.body as string);
		expect(body).toEqual({
			from: '"Cô Mỹ Dạy Tiếng Anh" <onboarding@resend.dev>',
			to: ["student@example.com"],
			subject: "Verify Email",
			html: "<p>Hello</p>",
			text: "Hello",
		});
	});

	test("retries exactly once on 500 status then succeeds", async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce({
				ok: false,
				status: 500,
				text: async () => "Internal Server Error",
				headers: new Headers({ "Retry-After": "0" }),
			})
			.mockResolvedValueOnce({
				ok: true,
				status: 200,
				text: async () => JSON.stringify({ id: "email-456" }),
			});
		vi.stubGlobal("fetch", fetchMock);

		const mailer = createResendMailer({
			apiKey: "test-api-key",
			from: '"Cô Mỹ Dạy Tiếng Anh" <onboarding@resend.dev>',
		});

		await mailer.send({
			to: "student@example.com",
			subject: "Verify Email",
			html: "<p>Hello</p>",
			text: "Hello",
		});

		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	test("throws error when response is 400 without retrying", async () => {
		const fetchMock = vi.fn().mockResolvedValue({
			ok: false,
			status: 400,
			text: async () => "Invalid domain",
		});
		vi.stubGlobal("fetch", fetchMock);

		const mailer = createResendMailer({
			apiKey: "test-api-key",
			from: '"Cô Mỹ Dạy Tiếng Anh" <onboarding@resend.dev>',
		});

		await expect(
			mailer.send({
				to: "student@example.com",
				subject: "Verify Email",
				html: "<p>Hello</p>",
				text: "Hello",
			}),
		).rejects.toThrow("resend send failed: 400 Invalid domain");

		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	test("propagates timeout/abort error without retrying", async () => {
		const timeoutError = new DOMException(
			"The operation timed out.",
			"TimeoutError",
		);
		const fetchMock = vi.fn().mockRejectedValue(timeoutError);
		vi.stubGlobal("fetch", fetchMock);

		const mailer = createResendMailer({
			apiKey: "test-api-key",
			from: '"Cô Mỹ Dạy Tiếng Anh" <onboarding@resend.dev>',
		});

		await expect(
			mailer.send({
				to: "student@example.com",
				subject: "Verify Email",
				html: "<p>Hello</p>",
				text: "Hello",
			}),
		).rejects.toThrow("The operation timed out.");

		expect(fetchMock).toHaveBeenCalledTimes(1);
	});
});

describe("createLogMailer", () => {
	test("logs email details to console.info", async () => {
		const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});

		const mailer = createLogMailer();
		await mailer.send({
			to: "student@example.com",
			subject: "Verify Email",
			html: "<p>Hello</p>",
			text: "https://example.com/verify-email?token=123",
		});

		expect(infoSpy).toHaveBeenCalledTimes(1);
		expect(infoSpy).toHaveBeenCalledWith(
			"[mail:log] to=%s subject=%s replyTo=%s fromName=%s\n%s",
			"student@example.com",
			"Verify Email",
			"",
			"",
			"https://example.com/verify-email?token=123",
		);

		infoSpy.mockRestore();
	});

	test("redacts the token of a staff invitation link", async () => {
		const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
		await createLogMailer().send({
			to: "guest@example.com",
			subject: "Lời mời",
			html: "",
			text: "Nhận: https://lms.example.com/staff-invitation#token=AbC-123_xyz",
		});
		const logged = infoSpy.mock.calls.flat().join(" ");
		infoSpy.mockRestore();
		expect(logged).toContain("/staff-invitation#token=[redacted]");
		expect(logged).not.toContain("AbC-123_xyz");
	});

	test("redacts /pay/<token> capability paths while preserving non-pay URLs", async () => {
		const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});

		const mailer = createLogMailer();
		await mailer.send({
			to: "parent@example.com",
			subject: "Hóa đơn học phí",
			html: "<p>Pay</p>",
			text: "Thanh toán: https://lms.msmy.io.vn/pay/AbCdEf1234567890_xyz\nXác thực: https://example.com/verify-email?token=123",
		});

		expect(infoSpy).toHaveBeenCalledWith(
			"[mail:log] to=%s subject=%s replyTo=%s fromName=%s\n%s",
			"parent@example.com",
			"Hóa đơn học phí",
			"",
			"",
			"Thanh toán: https://lms.msmy.io.vn/pay/[redacted]\nXác thực: https://example.com/verify-email?token=123",
		);

		infoSpy.mockRestore();
	});
});

describe("replyTo + fromName (plan TOS-21 D5)", () => {
	test("Resend body có reply_to và from có tên", async () => {
		const fetchMock = vi.fn().mockResolvedValue({
			ok: true,
			status: 200,
			text: async () => JSON.stringify({ id: "email-789" }),
		});
		vi.stubGlobal("fetch", fetchMock);

		const mailer = createResendMailer({
			apiKey: "test-api-key",
			from: "noreply@teacheros.vn",
		});
		await mailer.send({
			to: "student@example.com",
			subject: "Bài tập mới",
			html: "<p>Bài tập mới</p>",
			text: "Bài tập mới",
			replyTo: "teacher@example.com",
			fromName: 'Trung tâm "ABC" qua Cô Mỹ Dạy Tiếng Anh',
		});

		expect(fetchMock).toHaveBeenCalledTimes(1);
		const body = JSON.parse(String(fetchMock.mock.calls[0][1].body));
		expect(body.from).toBe(
			'"Trung tâm \\"ABC\\" qua Cô Mỹ Dạy Tiếng Anh" <noreply@teacheros.vn>',
		);
		expect(body.reply_to).toBe("teacher@example.com");
	});

	test("không có replyTo/fromName → không thêm reply_to, from là địa chỉ trần", async () => {
		const fetchMock = vi.fn().mockResolvedValue({
			ok: true,
			status: 200,
			text: async () => JSON.stringify({ id: "email-1" }),
		});
		vi.stubGlobal("fetch", fetchMock);

		const mailer = createResendMailer({
			apiKey: "test-api-key",
			from: "noreply@teacheros.vn",
		});
		await mailer.send({
			to: "student@example.com",
			subject: "Hello",
			html: "<p>Hello</p>",
			text: "Hello",
		});

		const body = JSON.parse(String(fetchMock.mock.calls[0][1].body));
		expect(body.from).toBe("noreply@teacheros.vn");
		expect(body.reply_to).toBeUndefined();
	});

	test("log mailer in thêm replyTo/fromName", async () => {
		const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
		const mailer = createLogMailer();
		await mailer.send({
			to: "student@example.com",
			subject: "Hello",
			html: "<p>Hello</p>",
			text: "Hello",
			replyTo: "teacher@example.com",
			fromName: "Academy qua Cô Mỹ Dạy Tiếng Anh",
		});
		expect(infoSpy).toHaveBeenCalledWith(
			"[mail:log] to=%s subject=%s replyTo=%s fromName=%s\n%s",
			"student@example.com",
			"Hello",
			"teacher@example.com",
			"Academy qua Cô Mỹ Dạy Tiếng Anh",
			"Hello",
		);
		infoSpy.mockRestore();
	});

	test("composeFrom tách địa chỉ trần từ Display <addr> và lọc ký tự điều khiển (#570)", () => {
		expect(
			composeFrom(
				'"Cô Mỹ Dạy Tiếng Anh" <no-reply@msmy.io.vn>',
				"Alpha Academy qua Cô Mỹ Dạy Tiếng Anh",
			),
		).toBe('"Alpha Academy qua Cô Mỹ Dạy Tiếng Anh" <no-reply@msmy.io.vn>');
		expect(composeFrom("no-reply@msmy.io.vn", "Evil\\\r\nBcc: x@y.z")).toBe(
			'"Evil\\\\Bcc: x@y.z" <no-reply@msmy.io.vn>',
		);
	});

	test("createResendMailer gắn Idempotency-Key và không treo khi Retry-After > 2s (#570)", async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce({
				ok: true,
				status: 200,
				text: async () => JSON.stringify({ id: "email-idem-1" }),
			})
			.mockResolvedValueOnce({
				ok: false,
				status: 429,
				headers: new Headers({ "Retry-After": "60" }),
				text: async () => "rate limited",
			});
		vi.stubGlobal("fetch", fetchMock);

		const mailer = createResendMailer({
			apiKey: "test-api-key",
			from: '"Cô Mỹ Dạy Tiếng Anh" <no-reply@msmy.io.vn>',
		});

		await mailer.send({
			to: "student@example.com",
			subject: "Lời mời\r\nInjected",
			html: "<p>Hello</p>",
			text: "Hello",
			fromName: "Alpha Academy qua Cô Mỹ Dạy Tiếng Anh",
			idempotencyKey: "student_invite:inv-1",
			timeoutMs: 5_000,
		});

		expect(fetchMock).toHaveBeenCalledTimes(1);
		const [, firstInit] = fetchMock.mock.calls[0];
		expect(firstInit.headers).toEqual({
			Authorization: "Bearer test-api-key",
			"Content-Type": "application/json",
			"Idempotency-Key": "student_invite:inv-1",
		});
		const firstBody = JSON.parse(String(firstInit.body));
		expect(firstBody.from).toBe(
			'"Alpha Academy qua Cô Mỹ Dạy Tiếng Anh" <no-reply@msmy.io.vn>',
		);
		expect(firstBody.subject).toBe("Lời mờiInjected");

		await expect(
			mailer.send({
				to: "student@example.com",
				subject: "Retry cap",
				html: "<p>Hi</p>",
				text: "Hi",
				idempotencyKey: "student_invite:inv-2",
				timeoutMs: 5_000,
			}),
		).rejects.toThrow("resend send failed: 429 rate limited");
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});
});

describe("Cloudflare Email Service & Hybrid Mailer", () => {
	test("parseEmailAddressList chuẩn hóa dấu phẩy, khoảng trắng, lowercase và loại trùng", () => {
		expect(
			parseEmailAddressList(
				" Teacher@Example.com , , owner@example.com,teacher@example.com ",
			),
		).toEqual(["teacher@example.com", "owner@example.com"]);
		expect(parseEmailAddressList("")).toEqual([]);
		expect(parseEmailAddressList(undefined)).toEqual([]);
	});

	test("parseCloudflareFrom trả plain string khi không có name và object {email,name} khi có name", () => {
		expect(parseCloudflareFrom("notify@msmy.io.vn")).toBe("notify@msmy.io.vn");
		expect(parseCloudflareFrom('"Cô Mỹ" <notify@msmy.io.vn>')).toEqual({
			email: "notify@msmy.io.vn",
			name: "Cô Mỹ",
		});
		expect(
			parseCloudflareFrom("notify@msmy.io.vn", "Alpha\r\nBcc: evil@x.test"),
		).toEqual({
			email: "notify@msmy.io.vn",
			name: "AlphaBcc: evil@x.test",
		});
		expect(
			parseCloudflareFrom('"Cô Mỹ" <notify@msmy.io.vn>', "Academy qua Cô Mỹ"),
		).toEqual({
			email: "notify@msmy.io.vn",
			name: "Academy qua Cô Mỹ",
		});
		expect(() => parseCloudflareFrom("")).toThrow();
		expect(() => parseCloudflareFrom("not-an-email")).toThrow();
	});

	test("createCloudflareEmailMailer gửi EmailMessageBuilder với X-Idempotency-Key và sanitize headers", async () => {
		const sendMock = vi.fn().mockResolvedValue({ messageId: "cf-msg-1" });
		const mailer = createCloudflareEmailMailer({
			binding: { send: sendMock },
			from: '"Cô Mỹ" <notify@msmy.io.vn>',
			verifiedAddresses: ["teacher@msmy.io.vn"],
		});

		await mailer.send({
			to: "Teacher@msmy.io.vn\r\n",
			subject: "Thông báo\r\nBcc: x@y.z",
			html: "<p>Bài nộp</p>",
			text: "Bài nộp",
			replyTo: "owner@msmy.io.vn\n",
			fromName: "Trung tâm A\r\n",
			idempotencyKey: "tn:1\n",
		});

		expect(sendMock).toHaveBeenCalledTimes(1);
		const [payload] = sendMock.mock.calls[0];
		expect(payload).toEqual({
			from: { email: "notify@msmy.io.vn", name: "Trung tâm A" },
			to: "Teacher@msmy.io.vn",
			subject: "Thông báoBcc: x@y.z",
			html: "<p>Bài nộp</p>",
			text: "Bài nộp",
			replyTo: "owner@msmy.io.vn",
			headers: {
				"X-Idempotency-Key": "tn:1",
			},
		});
		expect(payload.headers).not.toHaveProperty("Idempotency-Key");
	});

	test("createCloudflareEmailMailer ném lỗi khi to không nằm trong verifiedAddresses khác rỗng", async () => {
		const sendMock = vi.fn().mockResolvedValue({ messageId: "cf-msg-2" });
		const mailer = createCloudflareEmailMailer({
			binding: { send: sendMock },
			from: "notify@msmy.io.vn",
			verifiedAddresses: ["teacher@msmy.io.vn"],
		});

		await expect(
			mailer.send({
				to: "student@example.com",
				subject: "Test",
				html: "<p>Test</p>",
				text: "Test",
			}),
		).rejects.toThrow(/verified/i);
		expect(sendMock).not.toHaveBeenCalled();
	});

	test("createCloudflareEmailMailer cho phép mọi to khi verifiedAddresses rỗng và wrap lỗi binding", async () => {
		const sendMock = vi
			.fn()
			.mockResolvedValueOnce({ messageId: "cf-msg-3" })
			.mockRejectedValueOnce(new Error("E_RECIPIENT_PLAN_RESTRICTED"));
		const mailer = createCloudflareEmailMailer({
			binding: { send: sendMock },
			from: "notify@msmy.io.vn",
			verifiedAddresses: [],
		});

		await mailer.send({
			to: "anyone@example.com",
			subject: "Hello",
			html: "<p>Hi</p>",
			text: "Hi",
		});
		expect(sendMock).toHaveBeenCalledTimes(1);
		expect(sendMock.mock.calls[0]?.[0]?.from).toBe("notify@msmy.io.vn");

		await expect(
			mailer.send({
				to: "blocked@example.com",
				subject: "Hello",
				html: "<p>Hi</p>",
				text: "Hi",
			}),
		).rejects.toThrow(
			"cloudflare email send failed: E_RECIPIENT_PLAN_RESTRICTED",
		);
	});

	test("createHybridMailer định tuyến verified qua Cloudflare, unverified qua primary, fallback=true khi primary thật", async () => {
		const primarySend = vi.fn().mockResolvedValue(undefined);
		const cfSend = vi
			.fn()
			.mockResolvedValueOnce(undefined)
			.mockRejectedValueOnce(new Error("Bearer secret_123 re_abc_999 failed"));
		const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

		const mailer = createHybridMailer({
			primary: { send: primarySend },
			cloudflare: { send: cfSend },
			verifiedAddresses: ["Teacher@msmy.io.vn"],
			fallbackOnCloudflareError: true,
		});

		await mailer.send({
			to: "teacher@msmy.io.vn",
			subject: "Teacher mail",
			html: "<p>1</p>",
			text: "1",
		});
		expect(cfSend).toHaveBeenCalledTimes(1);
		expect(primarySend).not.toHaveBeenCalled();

		await mailer.send({
			to: "student@example.com",
			subject: "Student mail",
			html: "<p>2</p>",
			text: "2",
		});
		expect(primarySend).toHaveBeenCalledTimes(1);
		expect(cfSend).toHaveBeenCalledTimes(1);

		await mailer.send({
			to: "teacher@msmy.io.vn",
			subject: "Fallback mail",
			html: "<p>3</p>",
			text: "3",
		});
		expect(cfSend).toHaveBeenCalledTimes(2);
		expect(primarySend).toHaveBeenCalledTimes(2);
		const logged = errSpy.mock.calls.flat().join(" ");
		expect(logged).not.toContain("secret_123");
		expect(logged).not.toContain("re_abc_999");
		expect(logged).not.toContain("teacher@msmy.io.vn");

		errSpy.mockRestore();
	});

	test("createHybridMailer với fallbackOnCloudflareError=false không fallback sang primary khi Cloudflare lỗi", async () => {
		const primarySend = vi.fn().mockResolvedValue(undefined);
		const cfSend = vi
			.fn()
			.mockRejectedValue(new Error("E_SENDER_NOT_VERIFIED"));

		const mailer = createHybridMailer({
			primary: { send: primarySend },
			cloudflare: { send: cfSend },
			verifiedAddresses: ["teacher@msmy.io.vn"],
			fallbackOnCloudflareError: false,
		});

		await expect(
			mailer.send({
				to: "teacher@msmy.io.vn",
				subject: "Strict",
				html: "<p>S</p>",
				text: "S",
			}),
		).rejects.toThrow("E_SENDER_NOT_VERIFIED");
		expect(primarySend).not.toHaveBeenCalled();
	});
});
