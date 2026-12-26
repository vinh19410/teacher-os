import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	adminZoomAccountListResponseSchema,
	adminZoomAccountTestResponseSchema,
	ZOOM_ACCOUNT_ERROR_CODES,
} from "@teacher-os/api/contracts";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { beforeEach, describe, expect, it } from "vitest";
import { buildApp, type Db, type ServerApp } from "../app";
import type { SessionUser } from "../session";

const ADMIN_ORIGIN = "http://localhost:8001";
const TEACHER_ORIGIN = "http://localhost:8002";
const ADMIN_EMAILS = ["root@test.local"];
const MASTER_SECRET = "admin-zoom-test-secret-0123456789abcdef012345";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

const SESSIONS: Record<string, SessionUser | null> = {
	admin: {
		userId: "u-admin",
		userName: "Root Admin",
		email: "root@test.local",
		emailVerified: true,
		role: "admin",
	},
	"admin-unverified": {
		userId: "u-admin-unv",
		userName: "Unverified",
		email: "root@test.local",
		emailVerified: false,
		role: "admin",
	},
	"admin-outside": {
		userId: "u-outsider",
		userName: "Outsider",
		email: "outsider@test.local",
		emailVerified: true,
		role: "admin",
	},
	teacher: {
		userId: "u-teacher",
		userName: "Teacher",
		email: "teacher@test.local",
		emailVerified: true,
		role: "teacher",
	},
	student: {
		userId: "u-student",
		userName: "Student",
		email: "student@test.local",
		emailVerified: true,
		role: "student",
	},
};

function json(body: unknown, status = 200) {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

describe("Admin Zoom accounts API (/api/admin/zoom/accounts)", () => {
	let app: ServerApp;
	let db: Db;
	let nowIso = "2026-12-10T10:00:00Z";
	let zoomFetchImpl: typeof fetch;

	beforeEach(async () => {
		nowIso = "2026-12-10T10:00:00Z";
		const client = createClient({ url: "file::memory:" });
		await client.execute("PRAGMA foreign_keys = ON;");
		const raw = drizzle(client, { schema });
		await migrateTestDb(raw, { migrationsFolder: MIGRATIONS_DIR });
		db = raw as unknown as Db;

		zoomFetchImpl = async (input) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.startsWith("https://zoom.us/oauth/token")) {
				return json({ access_token: "tok-ok", expires_in: 3600 });
			}
			return json({ type: 2, email: "pro@msmy.io.vn" });
		};

		app = buildApp({
			getDb: () => db,
			corsOrigin: [ADMIN_ORIGIN],
			adminOrigins: [ADMIN_ORIGIN],
			adminEmails: ADMIN_EMAILS,
			getSessionUser: async (headers) => {
				const key = headers.get("x-test-user");
				return key ? (SESSIONS[key] ?? null) : null;
			},
			authHandler: () => new Response("not-found", { status: 404 }),
			zoom: {
				accountId: "env-acc",
				clientId: "env-cid",
				clientSecret: "env-sec",
				hostUser: "me",
			},
			zoomFetch: (input, init) => zoomFetchImpl(input, init),
			zoomCredentialsSecret: MASTER_SECRET,
			now: () => new Date(nowIso),
		});
	});

	async function req(
		method: string,
		path: string,
		opts?: {
			user?: keyof typeof SESSIONS | null;
			origin?: string | null;
			body?: unknown;
		},
	) {
		const headers = new Headers();
		if (opts?.user !== null) {
			headers.set("x-test-user", opts?.user ?? "admin");
		}
		if (opts?.origin !== null) {
			headers.set("Origin", opts?.origin ?? ADMIN_ORIGIN);
		}
		if (opts?.body !== undefined) {
			headers.set("Content-Type", "application/json");
		}
		return app.request(`/api/admin/zoom${path}`, {
			method,
			headers,
			...(opts?.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
		});
	}

	it("chặn toàn bộ request không phải admin hợp lệ hoặc sai CSRF Origin", async () => {
		expect((await req("GET", "/accounts", { user: null })).status).toBe(401);
		expect((await req("GET", "/accounts", { user: "student" })).status).toBe(
			403,
		);
		expect((await req("GET", "/accounts", { user: "teacher" })).status).toBe(
			403,
		);
		expect(
			(await req("GET", "/accounts", { user: "admin-unverified" })).status,
		).toBe(403);
		expect(
			(await req("GET", "/accounts", { user: "admin-outside" })).status,
		).toBe(403);

		// CSRF origin checks on writes
		expect(
			(
				await req("POST", "/accounts", {
					origin: TEACHER_ORIGIN,
					body: {
						label: "A",
						accountId: "a",
						clientId: "c",
						clientSecret: "s",
					},
				})
			).status,
		).toBe(403);
		expect(
			(
				await req("POST", "/accounts", {
					origin: null,
					body: {
						label: "A",
						accountId: "a",
						clientId: "c",
						clientSecret: "s",
					},
				})
			).status,
		).toBe(403);
	});

	it("CRUD đầy đủ, mã hóa clientSecret AES-GCM trong DB và tuyệt đối không lộ plaintext", async () => {
		// Ban đầu 0 bản ghi -> mode env_fallback
		const initialRes = await req("GET", "/accounts");
		expect(initialRes.status).toBe(200);
		const initialBody = adminZoomAccountListResponseSchema.parse(
			await initialRes.json(),
		);
		expect(initialBody.mode).toBe("env_fallback");
		expect(initialBody.envFallbackConfigured).toBe(true);
		expect(initialBody.accounts).toEqual([]);

		// Tạo tài khoản mới
		const rawSecret = "super_secret_zoom_oauth_9f2a";
		const createRes = await req("POST", "/accounts", {
			body: {
				label: "Zoom Pro #1",
				accountId: "acc-pro-1",
				clientId: "cid-pro-1",
				clientSecret: rawSecret,
				hostUser: "pro1@msmy.io.vn",
			},
		});
		expect(createRes.status).toBe(201);
		const createText = await createRes.text();
		expect(createText).not.toContain(rawSecret);
		const created = JSON.parse(createText) as {
			account: { id: string; clientSecretHint: string };
		};
		expect(created.account.clientSecretHint).toBe("••••9f2a");

		// Kiểm tra DB thô lưu bản mã hóa v1:...
		const [dbRow] = await db
			.select()
			.from(schema.zoomAccount)
			.where(eq(schema.zoomAccount.id, created.account.id));
		expect(dbRow?.clientSecretEncrypted).toMatch(/^v1:/);
		expect(dbRow?.clientSecretEncrypted).not.toContain(rawSecret);

		// Chặn trùng (accountId, clientId) -> 409
		const dupRes = await req("POST", "/accounts", {
			body: {
				label: "Trùng",
				accountId: "acc-pro-1",
				clientId: "cid-pro-1",
				clientSecret: "another-secret-1111",
			},
		});
		expect(dupRes.status).toBe(409);
		expect(await dupRes.json()).toMatchObject({
			code: ZOOM_ACCOUNT_ERROR_CODES.DUPLICATE,
		});

		// List chuyển sang mode "pool" và không lộ secret
		const listRes = await req("GET", "/accounts");
		const listText = await listRes.text();
		expect(listText).not.toContain(rawSecret);
		expect(listText).not.toContain(dbRow?.clientSecretEncrypted ?? "");
		const listParsed = adminZoomAccountListResponseSchema.parse(
			JSON.parse(listText),
		);
		expect(listParsed.mode).toBe("pool");
		expect(listParsed.accounts).toHaveLength(1);

		// PATCH đổi tên + tắt tài khoản mà không gửi clientSecret -> giữ nguyên encrypted secret cũ
		const patchRes = await req("PATCH", `/accounts/${created.account.id}`, {
			body: { label: "Zoom Pro #1 (Updated)", enabled: false },
		});
		expect(patchRes.status).toBe(200);
		const [afterPatchRow] = await db
			.select()
			.from(schema.zoomAccount)
			.where(eq(schema.zoomAccount.id, created.account.id));
		expect(afterPatchRow?.clientSecretEncrypted).toBe(
			dbRow?.clientSecretEncrypted,
		);
		expect(afterPatchRow?.enabled).toBe(false);
		expect(afterPatchRow?.label).toBe("Zoom Pro #1 (Updated)");
	});

	it("POST /:id/test phân biệt Pro, Basic warning, thiếu scope 4711, host 404 và OAuth 401", async () => {
		const cRes = await req("POST", "/accounts", {
			body: {
				label: "Test Acc",
				accountId: "acc-test",
				clientId: "cid-test",
				clientSecret: "sec-test-1234",
				hostUser: "host@msmy.io.vn",
			},
		});
		const { account } = (await cRes.json()) as { account: { id: string } };

		// 1. Pro (type 2)
		const proRes = await req("POST", `/accounts/${account.id}/test`);
		expect(proRes.status).toBe(200);
		const proBody = adminZoomAccountTestResponseSchema.parse(
			await proRes.json(),
		);
		expect(proBody.ok).toBe(true);
		expect(proBody.zoomLicenseType).toBe("licensed");
		expect(proBody.account.zoomLicenseType).toBe("licensed");

		// 2. Basic (type 1)
		zoomFetchImpl = async (input) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.includes("/oauth/token")) {
				return json({ access_token: "t", expires_in: 3600 });
			}
			return json({ type: 1, email: "basic@msmy.io.vn" });
		};
		const basicBody = adminZoomAccountTestResponseSchema.parse(
			await (await req("POST", `/accounts/${account.id}/test`)).json(),
		);
		expect(basicBody.ok).toBe(true);
		expect(basicBody.zoomLicenseType).toBe("basic");
		expect(basicBody.warning).toContain("Basic");

		// 3. Thiếu scope user:read (4711) -> xử lý mềm
		zoomFetchImpl = async (input) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.includes("/oauth/token")) {
				return json({ access_token: "t", expires_in: 3600 });
			}
			return json({ code: 4711, message: "Missing scope" }, 400);
		};
		const scopeBody = adminZoomAccountTestResponseSchema.parse(
			await (await req("POST", `/accounts/${account.id}/test`)).json(),
		);
		expect(scopeBody.ok).toBe(true);
		expect(scopeBody.userCheckStatus).toBe("scope_missing");
		expect(scopeBody.zoomLicenseType).toBe("unknown");

		// 4. Host không tồn tại (404/1001)
		zoomFetchImpl = async (input) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.includes("/oauth/token")) {
				return json({ access_token: "t", expires_in: 3600 });
			}
			return json({ code: 1001, message: "User does not exist" }, 404);
		};
		const hostFail = adminZoomAccountTestResponseSchema.parse(
			await (await req("POST", `/accounts/${account.id}/test`)).json(),
		);
		expect(hostFail.ok).toBe(false);
		expect(hostFail.oauthOk).toBe(true);
		expect(hostFail.account.lastErrorCode).toBe("ZOOM_HOST_CHECK_FAILED");

		// 5. OAuth 401
		zoomFetchImpl = async () => json({ message: "Invalid client" }, 401);
		const oauthFail = adminZoomAccountTestResponseSchema.parse(
			await (await req("POST", `/accounts/${account.id}/test`)).json(),
		);
		expect(oauthFail.ok).toBe(false);
		expect(oauthFail.oauthOk).toBe(false);
		expect(oauthFail.account.lastErrorCode).toBe("ZOOM_OAUTH_FAILED");
	});

	it("DELETE /:id chặn 409 khi còn buổi sắp tới hoặc recording chờ đồng bộ/trash, và cho xóa khi sạch", async () => {
		const { account } = (await (
			await req("POST", "/accounts", {
				body: {
					label: "Acc Delete Guard",
					accountId: "acc-del",
					clientId: "cid-del",
					clientSecret: "sec-del-9999",
				},
			})
		).json()) as { account: { id: string } };

		await db.insert(schema.organization).values({ id: "org-1", name: "Org" });
		await db.insert(schema.classTable).values({
			id: "cls-1",
			orgId: "org-1",
			name: "Class",
			level: "6.0",
			schedule: "{}",
			sessionsTotal: 5,
			startDate: "2026-12-10",
			mode: "Online",
		});

		// 1. Có buổi sắp tới -> chặn 409
		await db.insert(schema.classSessionMeeting).values({
			id: "m-upcoming",
			orgId: "org-1",
			classId: "cls-1",
			date: "2026-12-15",
			joinUrl: "https://zoom.us/j/111",
			zoomMeetingId: "111",
			zoomAccountId: account.id,
			scheduledStartMs: Date.parse("2026-12-15T12:00:00Z"),
			scheduledEndMs: Date.parse("2026-12-15T13:00:00Z"),
			recordingStatus: "pending",
		});
		const delUpcoming = await req("DELETE", `/accounts/${account.id}`);
		expect(delUpcoming.status).toBe(409);
		expect(await delUpcoming.json()).toMatchObject({
			code: ZOOM_ACCOUNT_ERROR_CODES.IN_USE,
			upcomingMeetingCount: 1,
		});

		// 2. Chuyển buổi sang quá khứ hôm qua nhưng recording vẫn pending + Trash pending -> vẫn chặn 409
		await db
			.update(schema.classSessionMeeting)
			.set({
				date: "2026-12-09",
				scheduledStartMs: Date.parse("2026-12-09T12:00:00Z"),
				scheduledEndMs: Date.parse("2026-12-09T13:00:00Z"),
				recordingStatus: "pending",
			})
			.where(eq(schema.classSessionMeeting.id, "m-upcoming"));
		const delPendingRec = await req("DELETE", `/accounts/${account.id}`);
		expect(delPendingRec.status).toBe(409);
		expect(await delPendingRec.json()).toMatchObject({
			code: ZOOM_ACCOUNT_ERROR_CODES.IN_USE,
			pendingRecordingCount: 1,
		});

		// 3. Recording đã lên R2 và Trash xong -> cho xóa 200, giữ lại historical meeting với zoomAccountId=null
		await db
			.update(schema.classSessionMeeting)
			.set({
				recordingStorageKey: "rec/key.mp4",
				recordingStatus: "ready",
				recordingExpiresAt: new Date("2027-03-01T00:00:00Z"),
				recordingZoomTrashStatus: "trashed",
			})
			.where(eq(schema.classSessionMeeting.id, "m-upcoming"));

		const delOk = await req("DELETE", `/accounts/${account.id}`);
		expect(delOk.status).toBe(200);

		const [preserved] = await db
			.select()
			.from(schema.classSessionMeeting)
			.where(eq(schema.classSessionMeeting.id, "m-upcoming"));
		expect(preserved?.id).toBe("m-upcoming");
		expect(preserved?.zoomAccountId).toBeNull();
	});
});
