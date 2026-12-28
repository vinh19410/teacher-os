import { Hono } from "hono";
import { describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { readJsonBody } from "./read-json-body";

const sampleSchema = z
	.object({
		name: z.string().min(1),
	})
	.strict();

function createTestApp(maxBytes: number, invalidJsonError?: string) {
	const app = new Hono();
	app.patch("/item", async (c) => {
		const body = await readJsonBody(c, sampleSchema, {
			maxBytes,
			...(invalidJsonError ? { invalidJsonError } : {}),
		});
		if (!body.ok) return body.response;
		return c.json({ ok: true, data: body.data });
	});
	return app;
}

function streamFromChunks(
	chunks: Uint8Array[],
	spies?: {
		onPull?: (index: number) => void;
		onCancel?: () => void;
	},
): ReadableStream<Uint8Array> {
	let idx = 0;
	return new ReadableStream<Uint8Array>({
		pull(controller) {
			if (idx >= chunks.length) {
				controller.close();
				return;
			}
			spies?.onPull?.(idx);
			controller.enqueue(chunks[idx++]!);
		},
		cancel() {
			spies?.onCancel?.();
		},
	});
}

function makeStreamRequest(
	headers: Record<string, string>,
	stream: ReadableStream<Uint8Array>,
): Request {
	return new Request("http://localhost/item", {
		method: "PATCH",
		headers,
		body: stream,
		duplex: "half",
	} as RequestInit);
}

describe("readJsonBody", () => {
	test("1. Content-Type validation: accepts application/json (case-insensitive + charset) and rejects others with 415", async () => {
		const app = createTestApp(128);
		const validBody = JSON.stringify({ name: "ok" });

		for (const ct of [
			"application/json",
			"APPLICATION/JSON",
			"application/json; charset=utf-8",
			"  application/json ; charset=utf-8 ",
		]) {
			const res = await app.request("/item", {
				method: "PATCH",
				headers: { "content-type": ct },
				body: validBody,
			});
			expect(res.status, ct).toBe(200);
			expect(await res.json()).toEqual({ ok: true, data: { name: "ok" } });
		}

		for (const ct of [
			undefined,
			"text/plain",
			"application/jsonish",
			"multipart/form-data; boundary=abc",
		]) {
			const headers: Record<string, string> = {};
			if (ct !== undefined) headers["content-type"] = ct;
			const res = await app.request("/item", {
				method: "PATCH",
				headers,
				body: validBody,
			});
			expect(res.status, String(ct)).toBe(415);
			expect(await res.json()).toEqual({
				error: "content-type must be application/json",
			});
		}
	});

	test("2. Content-Length fast-fail: rejects > maxBytes and Infinity overflow with 413 and cancels stream without pulling", async () => {
		const app = createTestApp(64);
		const encoder = new TextEncoder();

		for (const declared of ["65", " 65 ", "9".repeat(400)]) {
			const onPull = vi.fn();
			const onCancel = vi.fn();
			const stream = streamFromChunks(
				[encoder.encode(JSON.stringify({ name: "a".repeat(100) }))],
				{ onPull, onCancel },
			);
			const res = await app.request(
				makeStreamRequest(
					{
						"content-type": "application/json",
						"content-length": declared,
					},
					stream,
				),
			);
			expect(res.status, declared.slice(0, 12)).toBe(413);
			expect(await res.json()).toEqual({
				error: "payload too large",
				code: "PAYLOAD_TOO_LARGE",
			});
			expect(onCancel).toHaveBeenCalledTimes(1);
			expect(onPull).not.toHaveBeenCalled();
		}
	});

	test("3. Spoofed or malformed Content-Length still caps real stream bytes at 413 and cancels remaining chunks", async () => {
		const app = createTestApp(64);
		const encoder = new TextEncoder();

		for (const declared of ["10", "abc", "-1", "10.5", "10, 999999"]) {
			const onPull = vi.fn();
			const onCancel = vi.fn();
			const stream = streamFromChunks(
				[
					encoder.encode('{"name":"'),
					encoder.encode("a".repeat(60)),
					encoder.encode('"}'),
				],
				{ onPull, onCancel },
			);
			const res = await app.request(
				makeStreamRequest(
					{
						"content-type": "application/json",
						"content-length": declared,
					},
					stream,
				),
			);
			expect(res.status, declared).toBe(413);
			expect(await res.json()).toEqual({
				error: "payload too large",
				code: "PAYLOAD_TOO_LARGE",
			});
			expect(onCancel).toHaveBeenCalledTimes(1);
			// Chunk 0 (9 bytes) + Chunk 1 (60 bytes) = 69 > 64 -> stops before pulling chunk 2.
			expect(onPull).toHaveBeenCalledTimes(2);
		}
	});

	test("4. Chunked stream without Content-Length stops immediately on overflow and cancels stream", async () => {
		const app = createTestApp(32);
		const encoder = new TextEncoder();
		const onPull = vi.fn();
		const onCancel = vi.fn();
		const stream = streamFromChunks(
			[
				encoder.encode('{"name":"'),
				encoder.encode("x".repeat(30)),
				encoder.encode("y".repeat(30)),
				encoder.encode('"}'),
			],
			{ onPull, onCancel },
		);
		const res = await app.request(
			makeStreamRequest({ "content-type": "application/json" }, stream),
		);
		expect(res.status).toBe(413);
		expect(await res.json()).toEqual({
			error: "payload too large",
			code: "PAYLOAD_TOO_LARGE",
		});
		expect(onCancel).toHaveBeenCalledTimes(1);
		expect(onPull).toHaveBeenCalledTimes(2);
	});

	test("5. Exact byte boundary and multibyte UTF-8 (including split-chunk 3-byte char)", async () => {
		const encoder = new TextEncoder();

		// Exact maxBytes -> 200; maxBytes + 1 -> 413
		const exactPayload = JSON.stringify({ name: "12345" }); // 16 bytes
		const exactBytes = encoder.encode(exactPayload).byteLength;
		const exactApp = createTestApp(exactBytes);

		const okRes = await exactApp.request("/item", {
			method: "PATCH",
			headers: { "content-type": "application/json" },
			body: exactPayload,
		});
		expect(okRes.status).toBe(200);

		const overRes = await exactApp.request("/item", {
			method: "PATCH",
			headers: { "content-type": "application/json" },
			body: `${exactPayload} `,
		});
		expect(overRes.status).toBe(413);

		// Multibyte Vietnamese: string.length <= maxBytes but UTF-8 byteLength > maxBytes -> 413
		const vnPayload = JSON.stringify({ name: "ệệệệệ" }); // length = 16, UTF-8 bytes = 26
		expect(vnPayload.length).toBeLessThanOrEqual(20);
		expect(encoder.encode(vnPayload).byteLength).toBeGreaterThan(20);
		const vnApp = createTestApp(20);
		const vnOver = await vnApp.request("/item", {
			method: "PATCH",
			headers: { "content-type": "application/json" },
			body: vnPayload,
		});
		expect(vnOver.status).toBe(413);

		// 3-byte UTF-8 char "ệ" (0xE1 0xBB 0x87) split across 2 consecutive chunks -> decoded intact
		const splitPayloadBytes = encoder.encode(JSON.stringify({ name: "Việt" }));
		// Locate 0xE1 (start of "ệ")
		const splitAt = splitPayloadBytes.indexOf(0xe1) + 1;
		expect(splitAt).toBeGreaterThan(1);
		const splitStream = streamFromChunks([
			splitPayloadBytes.subarray(0, splitAt),
			splitPayloadBytes.subarray(splitAt),
		]);
		const splitApp = createTestApp(splitPayloadBytes.byteLength);
		const splitRes = await splitApp.request(
			makeStreamRequest({ "content-type": "application/json" }, splitStream),
		);
		expect(splitRes.status).toBe(200);
		expect(await splitRes.json()).toEqual({
			ok: true,
			data: { name: "Việt" },
		});
	});

	test("6. Null body, empty body, broken stream, and malformed JSON return 400 with default or custom invalidJsonError", async () => {
		const defaultApp = createTestApp(128);
		const customApp = createTestApp(128, "invalid body");

		for (const [app, expectedError] of [
			[defaultApp, "invalid json"],
			[customApp, "invalid body"],
		] as const) {
			// Null body (no body)
			const nullRes = await app.request("/item", {
				method: "PATCH",
				headers: { "content-type": "application/json" },
			});
			expect(nullRes.status).toBe(400);
			expect(await nullRes.json()).toEqual({ error: expectedError });

			// Empty string
			const emptyRes = await app.request("/item", {
				method: "PATCH",
				headers: { "content-type": "application/json" },
				body: "",
			});
			expect(emptyRes.status).toBe(400);
			expect(await emptyRes.json()).toEqual({ error: expectedError });

			// Malformed JSON
			const badJsonRes = await app.request("/item", {
				method: "PATCH",
				headers: { "content-type": "application/json" },
				body: "{bad-json",
			});
			expect(badJsonRes.status).toBe(400);
			expect(await badJsonRes.json()).toEqual({ error: expectedError });

			// Broken stream throwing on read
			const brokenStream = new ReadableStream<Uint8Array>({
				pull() {
					throw new Error("socket reset");
				},
			});
			const brokenRes = await app.request(
				makeStreamRequest({ "content-type": "application/json" }, brokenStream),
			);
			expect(brokenRes.status).toBe(400);
			expect(await brokenRes.json()).toEqual({ error: expectedError });
		}
	});

	test("7. Valid JSON failing Zod schema returns 400 invalid body", async () => {
		const app = createTestApp(128);
		const res = await app.request("/item", {
			method: "PATCH",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ name: "" }),
		});
		expect(res.status).toBe(400);
		expect(await res.json()).toEqual({ error: "invalid body" });
	});
});
