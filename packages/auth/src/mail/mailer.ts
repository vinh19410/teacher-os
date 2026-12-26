export interface MailInput {
	to: string;
	subject: string;
	html: string;
	text: string;
	/** Header Reply-To (email chủ tổ chức, plan TOS-21 D5) — vắng mặt thì không gửi header. */
	replyTo?: string;
	/** Tên người gửi hiển thị ("Tên org qua Cô Mỹ Dạy Tiếng Anh") — vắng mặt thì from là địa chỉ trần. */
	fromName?: string;
	/** Khóa chống gửi trùng Resend / Cloudflare (header Idempotency-Key hoặc X-Idempotency-Key) — mỗi lượt gửi lại truyền khóa mới. */
	idempotencyKey?: string;
	/** Timeout mỗi lượt gọi Resend (mặc định 10_000ms; đường đồng bộ truyền 5_000ms). */
	timeoutMs?: number;
}

export interface CloudflareEmailAddress {
	name: string;
	email: string;
}

export interface CloudflareSendEmailMessage {
	from: string | CloudflareEmailAddress;
	to: string | CloudflareEmailAddress | (string | CloudflareEmailAddress)[];
	subject: string;
	replyTo?: string | CloudflareEmailAddress;
	headers?: Record<string, string>;
	text?: string;
	html?: string;
}

export interface CloudflareSendEmailBinding {
	send(message: CloudflareSendEmailMessage): Promise<unknown>;
}

function sanitizeHeaderValue(value: string, maxLen = 200): string {
	return value
		.replaceAll("\r", "")
		.replaceAll("\n", "")
		.replaceAll("\0", "")
		.trim()
		.slice(0, maxLen);
}

function isPlausibleEmail(address: string): boolean {
	if (!address || address.length > 254 || /\s/.test(address)) return false;
	const at = address.indexOf("@");
	if (at <= 0 || at !== address.lastIndexOf("@")) return false;
	const domain = address.slice(at + 1);
	return (
		domain.includes(".") && !domain.startsWith(".") && !domain.endsWith(".")
	);
}

function unquoteDisplayName(raw: string): string {
	const trimmed = raw.trim();
	const unquoted =
		trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2
			? trimmed.slice(1, -1)
			: trimmed;
	return unquoted.replaceAll('\\"', '"').replaceAll("\\\\", "\\").trim();
}

export function parseEmailAddressList(raw: string | undefined): string[] {
	if (!raw) return [];
	const seen = new Set<string>();
	const out: string[] = [];
	for (const part of raw.split(",")) {
		const cleaned = sanitizeHeaderValue(part, 254).toLowerCase();
		if (!cleaned || seen.has(cleaned)) continue;
		seen.add(cleaned);
		out.push(cleaned);
	}
	return out;
}

export function parseCloudflareFrom(
	from: string,
	fromName?: string,
): string | CloudflareEmailAddress {
	const cleanedFrom = sanitizeHeaderValue(from, 320);
	const cleanedName = fromName ? sanitizeHeaderValue(fromName, 200) : "";
	const angleMatch = cleanedFrom.match(/^(.*?)\s*<([^<>]+)>$/);
	const bareAddress = sanitizeHeaderValue(
		angleMatch ? (angleMatch[2] ?? "") : cleanedFrom,
		254,
	);
	if (!isPlausibleEmail(bareAddress)) {
		throw new Error("cloudflare email: invalid sender address");
	}
	const embeddedName = angleMatch
		? sanitizeHeaderValue(unquoteDisplayName(angleMatch[1] ?? ""), 200)
		: "";
	const nameToUse = cleanedName || embeddedName;
	return nameToUse ? { email: bareAddress, name: nameToUse } : bareAddress;
}

export function sanitizeMailError(raw: string): string {
	const cleaned = raw
		.replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]")
		.replace(/\bre_[A-Za-z0-9_]+\b/g, "[REDACTED]")
		.replace(/(\/pay\/)[A-Za-z0-9_-]{10,}/g, "$1[redacted]")
		.trim();
	return (cleaned || "Unknown mail error").slice(0, 500);
}

export function composeFrom(from: string, fromName?: string): string {
	const cleanedFrom = sanitizeHeaderValue(from, 320);
	const cleanedName = fromName ? sanitizeHeaderValue(fromName, 200) : "";
	const angleMatch = cleanedFrom.match(/^(.*?)\s*<([^<>]+)>$/);
	if (angleMatch) {
		const embeddedName = angleMatch[1]?.trim() ?? "";
		const bareAddress = sanitizeHeaderValue(angleMatch[2] ?? "", 254);
		const nameToUse = cleanedName || embeddedName;
		if (!nameToUse) return bareAddress;
		const unquoted =
			nameToUse.startsWith('"') &&
			nameToUse.endsWith('"') &&
			nameToUse.length >= 2
				? nameToUse.slice(1, -1)
				: nameToUse;
		const escaped = unquoted.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
		return `"${escaped}" <${bareAddress}>`;
	}
	if (cleanedName) {
		const bareAddress = sanitizeHeaderValue(cleanedFrom, 254);
		const escaped = cleanedName.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
		return `"${escaped}" <${bareAddress}>`;
	}
	return cleanedFrom;
}

export interface Mailer {
	send(input: MailInput): Promise<void>;
}

const PAY_TOKEN_PATH = /(\/pay\/)[A-Za-z0-9_-]{10,}/g;
/** Token đứng sau dấu `#` của link lời mời nhân sự; ai có nó là nhận được. */
const FRAGMENT_TOKEN = /(#token=)[A-Za-z0-9_-]+/g;

export function createLogMailer(): Mailer {
	return {
		async send(input: MailInput): Promise<void> {
			console.info(
				"[mail:log] to=%s subject=%s replyTo=%s fromName=%s\n%s",
				input.to,
				input.subject,
				input.replyTo ?? "",
				input.fromName ?? "",
				input.text
					.replace(PAY_TOKEN_PATH, "$1[redacted]")
					.replace(FRAGMENT_TOKEN, "$1[redacted]"),
			);
		},
	};
}

export function createCloudflareEmailMailer({
	binding,
	from,
	verifiedAddresses = [],
}: {
	binding: CloudflareSendEmailBinding;
	from: string;
	verifiedAddresses?: string[] | string;
}): Mailer {
	// Kiểm tra ngay lúc tạo mailer để phát hiện cấu hình sender sai trước khi gửi.
	parseCloudflareFrom(from);
	const normalizedVerified = Array.isArray(verifiedAddresses)
		? verifiedAddresses
				.map((a) => sanitizeHeaderValue(a, 254).toLowerCase())
				.filter((a) => a.length > 0)
		: parseEmailAddressList(verifiedAddresses);
	const verifiedSet = new Set(normalizedVerified);

	return {
		async send(input: MailInput): Promise<void> {
			const to = sanitizeHeaderValue(input.to, 254);
			if (verifiedSet.size > 0 && !verifiedSet.has(to.toLowerCase())) {
				throw new Error(
					"cloudflare email: destination address is not in verified addresses",
				);
			}
			const replyTo = input.replyTo
				? sanitizeHeaderValue(input.replyTo, 254)
				: "";
			const idempotencyKey = input.idempotencyKey
				? sanitizeHeaderValue(input.idempotencyKey, 255)
				: "";
			const message: CloudflareSendEmailMessage = {
				from: parseCloudflareFrom(from, input.fromName),
				to,
				subject: sanitizeHeaderValue(input.subject, 250),
				html: input.html,
				text: input.text,
				...(replyTo ? { replyTo } : {}),
				...(idempotencyKey
					? { headers: { "X-Idempotency-Key": idempotencyKey } }
					: {}),
			};
			try {
				await binding.send(message);
			} catch (error) {
				const raw = error instanceof Error ? error.message : String(error);
				throw new Error(
					`cloudflare email send failed: ${sanitizeMailError(raw)}`,
				);
			}
		},
	};
}

export function createHybridMailer({
	primary,
	cloudflare,
	verifiedAddresses,
	fallbackOnCloudflareError,
}: {
	primary: Mailer;
	cloudflare: Mailer;
	verifiedAddresses: string[] | string;
	/** Chỉ true khi primary là real provider (resend); false với log để không giả trạng thái sent. */
	fallbackOnCloudflareError: boolean;
}): Mailer {
	const normalizedVerified = Array.isArray(verifiedAddresses)
		? verifiedAddresses
				.map((a) => sanitizeHeaderValue(a, 254).toLowerCase())
				.filter((a) => a.length > 0)
		: parseEmailAddressList(verifiedAddresses);
	const verifiedSet = new Set(normalizedVerified);

	return {
		async send(input: MailInput): Promise<void> {
			const toLower = sanitizeHeaderValue(input.to, 254).toLowerCase();
			if (!verifiedSet.has(toLower)) {
				return primary.send(input);
			}
			try {
				await cloudflare.send(input);
			} catch (error) {
				if (!fallbackOnCloudflareError) {
					throw error;
				}
				const raw = error instanceof Error ? error.message : String(error);
				console.error(
					"[mail:cloudflare] send failed, falling back to primary mailer:",
					sanitizeMailError(raw),
				);
				await primary.send(input);
			}
		},
	};
}

export function createResendMailer({
	apiKey,
	from,
}: {
	apiKey: string;
	from: string;
}): Mailer {
	async function postMail(input: MailInput): Promise<Response> {
		const idempotencyKey = input.idempotencyKey
			? sanitizeHeaderValue(input.idempotencyKey, 255)
			: "";
		const replyTo = input.replyTo
			? sanitizeHeaderValue(input.replyTo, 254)
			: "";
		return fetch("https://api.resend.com/emails", {
			method: "POST",
			signal: AbortSignal.timeout(input.timeoutMs ?? 10_000),
			headers: {
				Authorization: `Bearer ${apiKey}`,
				"Content-Type": "application/json",
				...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
			},
			body: JSON.stringify({
				from: composeFrom(from, input.fromName),
				...(replyTo ? { reply_to: replyTo } : {}),
				to: [sanitizeHeaderValue(input.to, 254)],
				subject: sanitizeHeaderValue(input.subject, 250),
				html: input.html,
				text: input.text,
			}),
		});
	}

	return {
		async send(input: MailInput): Promise<void> {
			let res = await postMail(input);
			if (!res.ok && (res.status === 429 || res.status >= 500)) {
				const retryAfterHeader = res.headers?.get?.("Retry-After");
				const retrySeconds = retryAfterHeader
					? Number(retryAfterHeader)
					: Number.NaN;
				if (Number.isNaN(retrySeconds) || retrySeconds <= 2) {
					const rawSleepMs =
						!Number.isNaN(retrySeconds) && retrySeconds > 0
							? retrySeconds * 1000
							: 500;
					const sleepMs = Math.min(rawSleepMs, 2_000);
					const { promise, resolve } = Promise.withResolvers<void>();
					setTimeout(resolve, sleepMs);
					await promise;
					res = await postMail(input);
				}
			}

			if (!res.ok) {
				const errorText = await res.text();
				throw new Error(`resend send failed: ${res.status} ${errorText}`);
			}
		},
	};
}
