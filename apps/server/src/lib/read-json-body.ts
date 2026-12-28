import type { Context } from "hono";
import type { z } from "zod";

export interface ReadJsonBodyOptions {
	maxBytes: number;
	/** Mặc định `"invalid json"`; truyền `"invalid body"` nếu route giữ hợp đồng cũ. */
	invalidJsonError?: string;
}

export type ReadJsonBodyResult<T> =
	| { ok: true; data: T }
	| { ok: false; response: Response };

/**
 * Đọc request body JSON một lượt duy nhất trên stream và chặn sớm bằng HTTP 413
 * theo số byte UTF-8 thật (không tin mù `Content-Length` như `hono/body-limit`).
 */
export async function readJsonBody<S extends z.ZodType>(
	c: Context,
	schema: S,
	options: ReadJsonBodyOptions,
): Promise<ReadJsonBodyResult<z.infer<S>>> {
	const maxBytes =
		Number.isFinite(options.maxBytes) && options.maxBytes >= 0
			? options.maxBytes
			: 0;
	const invalidJsonError = options.invalidJsonError ?? "invalid json";

	const mediaType =
		(c.req.header("Content-Type") ?? "")
			.split(";", 1)[0]
			?.trim()
			.toLowerCase() ?? "";
	if (mediaType !== "application/json") {
		return {
			ok: false,
			response: c.json({ error: "content-type must be application/json" }, 415),
		};
	}

	const payloadTooLarge = () =>
		c.json({ error: "payload too large", code: "PAYLOAD_TOO_LARGE" }, 413);

	const rawContentLength = c.req.header("Content-Length")?.trim() ?? "";
	if (/^\d+$/.test(rawContentLength) && Number(rawContentLength) > maxBytes) {
		await c.req.raw.body?.cancel().catch(() => undefined);
		return { ok: false, response: payloadTooLarge() };
	}

	const bodyStream = c.req.raw.body;
	if (!bodyStream) {
		return {
			ok: false,
			response: c.json({ error: invalidJsonError }, 400),
		};
	}

	const reader = bodyStream.getReader();
	const decoder = new TextDecoder("utf-8");
	let totalBytes = 0;
	let text = "";
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			if (!value || value.byteLength === 0) continue;
			totalBytes += value.byteLength;
			if (totalBytes > maxBytes) {
				await reader.cancel().catch(() => undefined);
				return { ok: false, response: payloadTooLarge() };
			}
			text += decoder.decode(value, { stream: true });
		}
		text += decoder.decode();
	} catch {
		await reader.cancel().catch(() => undefined);
		return {
			ok: false,
			response: c.json({ error: invalidJsonError }, 400),
		};
	} finally {
		reader.releaseLock();
	}

	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch {
		return {
			ok: false,
			response: c.json({ error: invalidJsonError }, 400),
		};
	}

	const parsed = schema.safeParse(raw);
	if (!parsed.success) {
		return {
			ok: false,
			response: c.json({ error: "invalid body" }, 400),
		};
	}

	return { ok: true, data: parsed.data };
}
