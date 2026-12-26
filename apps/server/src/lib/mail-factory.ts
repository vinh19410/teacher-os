import type {
	CloudflareSendEmailBinding,
	Mailer,
} from "@teacher-os/auth/mail/mailer";
import {
	createCloudflareEmailMailer,
	createHybridMailer,
	createLogMailer,
	createResendMailer,
	parseEmailAddressList,
} from "@teacher-os/auth/mail/mailer";

export interface ServerMailConfig {
	mailerImpl?: string;
	mailFrom: string;
	resendApiKey: string;
	emailBinding?: CloudflareSendEmailBinding;
	cloudflareEmailFrom?: string;
	cloudflareVerifiedAddresses?: string;
}

export function resolveServerMailer(config: ServerMailConfig): Mailer {
	const impl = (config.mailerImpl ?? "").trim().toLowerCase() || "log";
	if (impl !== "log" && impl !== "resend" && impl !== "cloudflare") {
		throw new Error(
			`Invalid MAILER_IMPL "${config.mailerImpl}": expected "log", "resend", or "cloudflare"`,
		);
	}

	const cfFrom = (config.cloudflareEmailFrom ?? "").trim();
	const verifiedList = parseEmailAddressList(
		config.cloudflareVerifiedAddresses,
	);

	if (impl === "cloudflare") {
		if (!config.emailBinding) {
			throw new Error("EMAIL binding is required when MAILER_IMPL=cloudflare");
		}
		if (!cfFrom) {
			throw new Error(
				"CLOUDFLARE_EMAIL_FROM is required when MAILER_IMPL=cloudflare",
			);
		}
		return createCloudflareEmailMailer({
			binding: config.emailBinding,
			from: cfFrom,
			verifiedAddresses: verifiedList,
		});
	}

	if (impl === "resend" && !config.resendApiKey.trim()) {
		throw new Error("RESEND_API_KEY is required when MAILER_IMPL=resend");
	}

	const primary =
		impl === "resend"
			? createResendMailer({
					apiKey: config.resendApiKey,
					from: config.mailFrom,
				})
			: createLogMailer();

	const hasHybridCloudflare =
		Boolean(config.emailBinding) &&
		cfFrom.length > 0 &&
		verifiedList.length > 0;

	if (impl === "log" && !hasHybridCloudflare) {
		console.error(
			"[mail] MAILER is in LOG-ONLY mode — verification emails are NOT being sent. Set MAILER_IMPL=resend + RESEND_API_KEY or configure Cloudflare Email Service to enable.",
		);
	}

	if (!hasHybridCloudflare || !config.emailBinding) {
		return primary;
	}

	const cloudflare = createCloudflareEmailMailer({
		binding: config.emailBinding,
		from: cfFrom,
		verifiedAddresses: verifiedList,
	});

	return createHybridMailer({
		primary,
		cloudflare,
		verifiedAddresses: verifiedList,
		// Chỉ fallback sang Resend (provider thật). Với log mode giữ fail-loud
		// để không ghi status='sent' giả và không che lỗi cấu hình trên staging.
		fallbackOnCloudflareError: impl === "resend",
	});
}
