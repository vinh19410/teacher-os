import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { ASSIGNMENT_IMAGE_UPLOAD_MAX_BYTES } from "@teacher-os/api/contracts";
import * as schema from "@teacher-os/db/schema/index";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { beforeAll, describe, expect, test } from "vitest";
import { buildApp, type Db, type ServerApp } from "../../app";
import { MediaSizeMismatchError, type MediaStore } from "../../lib/media-store";
import type { SessionUser } from "../../session";
import { LIBRARY_IMAGE_R2_PREFIX } from "../public-library-images";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../../packages/db/src/migrations", import.meta.url).href,
);
const ORIGIN = "http://localhost:8001";

const PNG_BYTES = new Uint8Array([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const JPEG_BYTES = new Uint8Array([
	0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
]);
const WEBP_BYTES = new TextEncoder().encode(
	"RIFF\x18\x00\x00\x00WEBPVP8 \x0c\x00\x00\x00",
);

function makeMemoryStore() {
	const objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
	const store: MediaStore = {
		async put(key, body, meta) {
			const bytes = new Uint8Array(await new Response(body).arrayBuffer());
			if (meta.size !== bytes.byteLength) {
				throw new MediaSizeMismatchError(meta.size);
			}
			objects.set(key, { bytes, contentType: meta.contentType });
		},
		async get(key) {
			const obj = objects.get(key);
			if (!obj) return null;
			return {
				body: new Response(obj.bytes).body as ReadableStream,
				contentType: obj.contentType,
				size: obj.bytes.byteLength,
			};
		},
		async delete(key) {
			objects.delete(key);
		},
	};
	return { objects, store };
}

describe("PUT /api/assignments/images", () => {
	let db: Db;
	let app: ServerApp;
	let appNoStore: ServerApp;
	let objects: Map<string, { bytes: Uint8Array; contentType: string }>;

	const sessionFor = async (headers: Headers): Promise<SessionUser | null> => {
		const who = headers.get("x-test-user");
		if (who === "teacher") {
			return { userId: "t-1", userName: "Cô Mỹ", role: "teacher" };
		}
		if (who === "ta") {
			return { userId: "ta-1", userName: "Trợ giảng", role: "teacher" };
		}
		return null;
	};

	beforeAll(async () => {
		const client = createClient({ url: "file::memory:" });
		const drizzleDb = drizzle(client, { schema });
		await migrate(drizzleDb, { migrationsFolder: MIGRATIONS_DIR });
		db = drizzleDb as unknown as Db;

		await db.insert(schema.organization).values({
			id: "org-1",
			name: "Ms My IELTS",
		});
		await db.insert(schema.user).values([
			{ id: "t-1", name: "Cô Mỹ", email: "my@test.local", role: "teacher" },
			{
				id: "ta-1",
				name: "Trợ giảng",
				email: "ta@test.local",
				role: "teacher",
			},
		]);
		await db.insert(schema.membership).values([
			{ id: "mem-1", orgId: "org-1", userId: "t-1", role: "teacher" },
			{ id: "mem-ta", orgId: "org-1", userId: "ta-1", role: "ta" },
		]);

		const mem = makeMemoryStore();
		objects = mem.objects;

		app = buildApp({
			getDb: () => db,
			corsOrigin: [ORIGIN],
			getLibraryAudioStore: () => mem.store,
			getSessionUser: sessionFor,
			authHandler: () => new Response("ok"),
		});
		appNoStore = buildApp({
			getDb: () => db,
			corsOrigin: [ORIGIN],
			getSessionUser: sessionFor,
			authHandler: () => new Response("ok"),
		});
	});

	function upload(
		targetApp: ServerApp,
		opts: {
			bytes: Uint8Array;
			contentType: string;
			fileName: string;
			user?: "teacher" | "ta" | "none";
			origin?: string;
			contentLength?: string | null;
		},
	) {
		const headers = new Headers({
			"Content-Type": opts.contentType,
			"X-File-Name": encodeURIComponent(opts.fileName),
		});
		const user = opts.user ?? "teacher";
		if (user !== "none") {
			headers.set("x-test-user", user);
		}
		headers.set("Origin", opts.origin ?? ORIGIN);
		if (opts.contentLength === undefined) {
			headers.set("Content-Length", String(opts.bytes.byteLength));
		} else if (opts.contentLength !== null) {
			headers.set("Content-Length", opts.contentLength);
		}
		return targetApp.request("/api/assignments/images", {
			method: "PUT",
			headers,
			body: opts.bytes,
		});
	}

	test("rejects unauthenticated (401), disallowed origin (403), TA role (403), and missing store (503)", async () => {
		const unauth = await upload(app, {
			bytes: PNG_BYTES,
			contentType: "image/png",
			fileName: "a.png",
			user: "none",
		});
		expect(unauth.status).toBe(401);

		const taForbidden = await upload(app, {
			bytes: PNG_BYTES,
			contentType: "image/png",
			fileName: "a.png",
			user: "ta",
		});
		expect(taForbidden.status).toBe(403);

		const badOrigin = await upload(app, {
			bytes: PNG_BYTES,
			contentType: "image/png",
			fileName: "a.png",
			origin: "https://evil.example.com",
		});
		expect(badOrigin.status).toBe(403);

		const noStore = await upload(appNoStore, {
			bytes: PNG_BYTES,
			contentType: "image/png",
			fileName: "a.png",
		});
		expect(noStore.status).toBe(503);
	});

	test("validates length, size limits, MIME, extension match, magic bytes, and WebP HTML polyglot", async () => {
		const noLen = await upload(app, {
			bytes: PNG_BYTES,
			contentType: "image/png",
			fileName: "a.png",
			contentLength: null,
		});
		expect(noLen.status).toBe(411);

		const empty = await upload(app, {
			bytes: new Uint8Array(0),
			contentType: "image/png",
			fileName: "a.png",
		});
		expect(empty.status).toBe(400);

		const tooBig = await upload(app, {
			bytes: PNG_BYTES,
			contentType: "image/png",
			fileName: "a.png",
			contentLength: String(ASSIGNMENT_IMAGE_UPLOAD_MAX_BYTES + 1),
		});
		expect(tooBig.status).toBe(413);

		const badMime = await upload(app, {
			bytes: new TextEncoder().encode("<svg/>"),
			contentType: "image/svg+xml",
			fileName: "a.svg",
		});
		expect(badMime.status).toBe(415);

		const mismatchExt = await upload(app, {
			bytes: PNG_BYTES,
			contentType: "image/png",
			fileName: "a.jpg",
		});
		expect(mismatchExt.status).toBe(415);

		const spoofedMagic = await upload(app, {
			bytes: new TextEncoder().encode("<html>alert(1)</html>"),
			contentType: "image/png",
			fileName: "a.png",
		});
		expect(spoofedMagic.status).toBe(415);

		const webpPolyglot = await upload(app, {
			bytes: new TextEncoder().encode("RIFF<!--WEBP--><html>"),
			contentType: "image/webp",
			fileName: "poly.webp",
		});
		expect(webpPolyglot.status).toBe(415);

		const sizeMismatch = await upload(app, {
			bytes: PNG_BYTES,
			contentType: "image/png",
			fileName: "a.png",
			contentLength: String(PNG_BYTES.byteLength + 5),
		});
		expect(sizeMismatch.status).toBe(400);
	});

	test("uploads PNG, JPEG, and WebP to R2 library-images/ and roundtrips via GET /public/library-images/:filename", async () => {
		for (const sample of [
			{ bytes: PNG_BYTES, contentType: "image/png", fileName: "pic.png" },
			{ bytes: JPEG_BYTES, contentType: "image/jpeg", fileName: "pic.jpeg" },
			{ bytes: WEBP_BYTES, contentType: "image/webp", fileName: "pic.webp" },
		]) {
			const res = await upload(app, sample);
			expect(res.status).toBe(201);
			const body = (await res.json()) as {
				imageUrl: string;
				filename: string;
				contentType: string;
				sizeBytes: number;
			};
			expect(body.imageUrl).toBe(`/public/library-images/${body.filename}`);
			expect(body.filename).toMatch(/^hw-[0-9a-f-]+\.(png|jpg|webp)$/);
			expect(body.contentType).toBe(sample.contentType);
			expect(body.sizeBytes).toBe(sample.bytes.byteLength);
			expect(objects.has(`${LIBRARY_IMAGE_R2_PREFIX}${body.filename}`)).toBe(
				true,
			);

			const fetched = await app.request(body.imageUrl);
			expect(fetched.status).toBe(200);
			expect(fetched.headers.get("content-type")).toBe(sample.contentType);
			expect(fetched.headers.get("x-content-type-options")).toBe("nosniff");
			expect(fetched.headers.get("content-security-policy")).toContain(
				"sandbox",
			);
			const fetchedBytes = new Uint8Array(await fetched.arrayBuffer());
			expect(fetchedBytes).toEqual(sample.bytes);
		}
	});

	test("aborts peeked stream and calls store.delete(key) when store.put throws", async () => {
		const deletedKeys: string[] = [];
		const failingStore: MediaStore = {
			async put() {
				throw new Error("R2 transient write error");
			},
			async get() {
				return null;
			},
			async delete(key) {
				deletedKeys.push(key);
			},
		};
		const failingApp = buildApp({
			getDb: () => db,
			corsOrigin: [ORIGIN],
			getSessionUser: sessionFor,
			authHandler: () => new Response("auth OK"),
			getLibraryAudioStore: () => failingStore,
		});

		const res = await upload(failingApp, {
			bytes: PNG_BYTES,
			contentType: "image/png",
			fileName: "broken.png",
		});
		expect(res.status).toBe(500);
		expect(deletedKeys).toHaveLength(1);
		expect(deletedKeys[0]).toMatch(
			new RegExp(`^${LIBRARY_IMAGE_R2_PREFIX}hw-[0-9a-f-]+\\.png$`),
		);
	});
});
