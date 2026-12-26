import { afterEach, describe, expect, test, vi } from "vitest";
import { resolveServerMailer } from "./mail-factory";

describe("resolveServerMailer", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	test("chuẩn hóa MAILER_IMPL rỗng / whitespace / log thành log mailer và in cảnh báo", () => {
		const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});

		for (const rawImpl of [undefined, "", "   ", "log", "LOG"]) {
			const mailer = resolveServerMailer({
				mailerImpl: rawImpl,
				mailFrom: "onboarding@resend.dev",
				resendApiKey: "",
			});
			expect(mailer).toBeDefined();
		}
		expect(errSpy).toHaveBeenCalledTimes(5);
		expect(errSpy.mock.calls[0]?.[0]).toContain("LOG-ONLY");
		infoSpy.mockRestore();
	});

	test("MAILER_IMPL=resend thiếu RESEND_API_KEY ném lỗi", () => {
		expect(() =>
			resolveServerMailer({
				mailerImpl: "resend",
				mailFrom: "noreply@msmy.io.vn",
				resendApiKey: "   ",
			}),
		).toThrow(/RESEND_API_KEY is required/);
	});

	test("MAILER_IMPL=cloudflare thiếu EMAIL binding hoặc CLOUDFLARE_EMAIL_FROM ném lỗi (không fallback MAIL_FROM)", () => {
		expect(() =>
			resolveServerMailer({
				mailerImpl: "cloudflare",
				mailFrom: "onboarding@resend.dev",
				resendApiKey: "",
				cloudflareEmailFrom: "notify@msmy.io.vn",
			}),
		).toThrow(/EMAIL binding/);

		expect(() =>
			resolveServerMailer({
				mailerImpl: "cloudflare",
				mailFrom: "onboarding@resend.dev",
				resendApiKey: "",
				emailBinding: { send: vi.fn() },
				cloudflareEmailFrom: "",
			}),
		).toThrow(/CLOUDFLARE_EMAIL_FROM/);
	});

	test("MAILER_IMPL=cloudflare đầy đủ trả về Cloudflare mailer và không in cảnh báo LOG-ONLY", async () => {
		const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		const sendMock = vi.fn().mockResolvedValue({ messageId: "cf-1" });

		const mailer = resolveServerMailer({
			mailerImpl: "cloudflare",
			mailFrom: "onboarding@resend.dev",
			resendApiKey: "",
			emailBinding: { send: sendMock },
			cloudflareEmailFrom: '"Cô Mỹ" <notify@msmy.io.vn>',
			cloudflareVerifiedAddresses: "teacher@msmy.io.vn",
		});

		await mailer.send({
			to: "teacher@msmy.io.vn",
			subject: "Test",
			html: "<p>Hi</p>",
			text: "Hi",
		});
		expect(sendMock).toHaveBeenCalledTimes(1);
		expect(errSpy).not.toHaveBeenCalled();
	});

	test("MAILER_IMPL=resend + đủ Cloudflare config bật hybrid mailer với fallback=true sang Resend", async () => {
		const cfSend = vi.fn().mockRejectedValue(new Error("cf temporary failure"));
		const fetchMock = vi.fn().mockResolvedValue({
			ok: true,
			status: 200,
			text: async () => JSON.stringify({ id: "re-1" }),
		});
		vi.stubGlobal("fetch", fetchMock);
		const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

		const mailer = resolveServerMailer({
			mailerImpl: "resend",
			mailFrom: "noreply@msmy.io.vn",
			resendApiKey: "re_test_key",
			emailBinding: { send: cfSend },
			cloudflareEmailFrom: "notify@msmy.io.vn",
			cloudflareVerifiedAddresses: "teacher@msmy.io.vn",
		});

		await mailer.send({
			to: "teacher@msmy.io.vn",
			subject: "Teacher",
			html: "<p>T</p>",
			text: "T",
		});
		expect(cfSend).toHaveBeenCalledTimes(1);
		expect(fetchMock).toHaveBeenCalledTimes(1);
		errSpy.mockRestore();
		vi.unstubAllGlobals();
	});

	test("MAILER_IMPL=log + đủ Cloudflare config bật hybrid mailer với fallback=false (Cloudflare lỗi không rơi về log)", async () => {
		const cfSend = vi
			.fn()
			.mockRejectedValue(new Error("E_SENDER_NOT_VERIFIED"));
		const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
		const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

		const mailer = resolveServerMailer({
			mailerImpl: "log",
			mailFrom: "onboarding@resend.dev",
			resendApiKey: "",
			emailBinding: { send: cfSend },
			cloudflareEmailFrom: "notify@msmy.io.vn",
			cloudflareVerifiedAddresses: "teacher@msmy.io.vn",
		});

		await expect(
			mailer.send({
				to: "teacher@msmy.io.vn",
				subject: "Teacher",
				html: "<p>T</p>",
				text: "T",
			}),
		).rejects.toThrow("E_SENDER_NOT_VERIFIED");
		expect(infoSpy).not.toHaveBeenCalled();

		await mailer.send({
			to: "student@example.com",
			subject: "Student",
			html: "<p>S</p>",
			text: "S",
		});
		expect(infoSpy).toHaveBeenCalledTimes(1);
		errSpy.mockRestore();
	});

	test("MAILER_IMPL lạ ném lỗi rõ ràng", () => {
		expect(() =>
			resolveServerMailer({
				mailerImpl: "smtp",
				mailFrom: "a@b.com",
				resendApiKey: "",
			}),
		).toThrow(/Invalid MAILER_IMPL/);
	});
});
