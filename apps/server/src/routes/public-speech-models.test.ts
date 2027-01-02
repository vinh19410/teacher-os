import {
	SPEECH_MODEL_PUBLIC_PATH,
	SPEECH_MODEL_R2_PREFIX,
	WHISPER_TINY,
} from "@teacher-os/api/lib/speech-models";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { buildApp, type Db } from "../app";
import type { MediaByteRange, MediaStore } from "../lib/media-store";

const APP_ORIGIN = "http://localhost:8001";
const CONFIG_BYTES =
	WHISPER_TINY.files.find((file) => file.path === "config.json")?.bytes ?? 0;
const CONFIG_PATH = `${WHISPER_TINY.dir}/config.json`;
const CONFIG_URL = `${SPEECH_MODEL_PUBLIC_PATH}${CONFIG_PATH}`;

const stored = new Map<string, Uint8Array<ArrayBuffer>>();
const get = vi.fn(async (key: string, range?: MediaByteRange) => {
	const bytes = stored.get(key);
	if (!bytes) return null;
	const part = range
		? bytes.slice(range.offset, range.offset + range.length)
		: bytes;
	return {
		body: new Response(part).body as ReadableStream<Uint8Array>,
		contentType: "application/octet-stream",
		size: bytes.byteLength,
	};
});

const app = buildApp({
	getDb: () => ({}) as Db,
	corsOrigin: [APP_ORIGIN],
	getLibraryAudioStore: () => ({ get }) as unknown as MediaStore,
	getSessionUser: async () => null,
	authHandler: () => new Response("ok"),
});

beforeEach(() => {
	get.mockClear();
	stored.clear();
	stored.set(
		`${SPEECH_MODEL_R2_PREFIX}${CONFIG_PATH}`,
		new Uint8Array(CONFIG_BYTES).fill(7),
	);
});

describe("GET /public/speech-models/*", () => {
	test("serves a listed file whole, cached for good and not recompressed", async () => {
		const res = await app.request(CONFIG_URL, {
			headers: { Origin: APP_ORIGIN },
		});
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toBe("application/json");
		expect(res.headers.get("content-length")).toBe(String(CONFIG_BYTES));
		expect(res.headers.get("cache-control")).toContain("immutable");
		expect(res.headers.get("cache-control")).toContain("no-transform");
		expect(res.headers.get("access-control-allow-origin")).toBe(APP_ORIGIN);
		expect((await res.arrayBuffer()).byteLength).toBe(CONFIG_BYTES);
	});

	test("answers the one-byte size probe with the full size", async () => {
		const res = await app.request(CONFIG_URL, {
			headers: { Origin: APP_ORIGIN, Range: "bytes=0-0" },
		});
		expect(res.status).toBe(206);
		expect(res.headers.get("content-range")).toBe(`bytes 0-0/${CONFIG_BYTES}`);
		expect(res.headers.get("access-control-expose-headers")).toContain(
			"Content-Range",
		);
		expect((await res.arrayBuffer()).byteLength).toBe(1);
	});

	test("rejects a range outside the file", async () => {
		const res = await app.request(CONFIG_URL, {
			headers: { Range: `bytes=${CONFIG_BYTES}-` },
		});
		expect(res.status).toBe(416);
		expect(get).not.toHaveBeenCalled();
	});

	test("never reads R2 for a path outside the list", async () => {
		for (const path of [
			"",
			"config.json",
			`${WHISPER_TINY.dir}/`,
			`${WHISPER_TINY.dir}/secret.json`,
			`${WHISPER_TINY.dir}/../other/a.png`,
			`${WHISPER_TINY.dir}/%2e%2e/a.png`,
		]) {
			const res = await app.request(`${SPEECH_MODEL_PUBLIC_PATH}${path}`);
			expect(res.status, path).toBe(404);
		}
		expect(get).not.toHaveBeenCalled();
	});

	test("answers 404 while the model has not been uploaded", async () => {
		stored.clear();
		expect((await app.request(CONFIG_URL)).status).toBe(404);
	});

	test("lets only the app origins read it from a browser", async () => {
		const preflight = (origin: string) =>
			app.request(CONFIG_URL, {
				method: "OPTIONS",
				headers: {
					Origin: origin,
					"Access-Control-Request-Method": "GET",
					"Access-Control-Request-Headers": "range",
				},
			});
		const allowed = await preflight(APP_ORIGIN);
		expect(allowed.headers.get("access-control-allow-origin")).toBe(APP_ORIGIN);
		expect(allowed.headers.get("access-control-allow-headers")).toContain(
			"Range",
		);
		const other = await preflight("https://example.com");
		expect(other.headers.get("access-control-allow-origin")).toBeNull();
	});
});
