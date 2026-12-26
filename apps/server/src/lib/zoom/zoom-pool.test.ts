import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { ZOOM_ERROR_CODES } from "@teacher-os/api/contracts";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../../app";
import type { RecordingStore } from "../recording-store";
import { encryptZoomSecret } from "./credentials-crypto";
import {
	bulkCreateMeetingsForClass,
	ensureSessionMeeting,
	runRecordingSyncCron,
	syncRecordingForOccurrence,
	syncZoomMeetingsAfterReschedule,
	syncZoomOnSessionCancelOrDelete,
	syncZoomOnSessionEdit,
	type ZoomServiceDeps,
} from "./session-zoom-service";
import {
	clearZoomTokenCache,
	type FetchFn,
	ZoomIntegrationError,
} from "./zoom-client";
import {
	createMeetingWithPool,
	FORCE_END_WALL_CLOCK_BUDGET_MS,
	forceEndLiveMeetingsAcrossPool,
	MAX_DB_FALLBACK_END_PER_ACCOUNT,
	MAX_END_CALLS_TOTAL,
	ZOOM_MISSING_LIVE_SCOPES_WARNING,
} from "./zoom-pool";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../../packages/db/src/migrations", import.meta.url).href,
);
const MASTER_SECRET = "pool-test-master-secret-0123456789abcdef012345";

function createInMemoryRecordingStore(): RecordingStore {
	const store = new Map<string, { bytes: Uint8Array; contentType: string }>();
	return {
		async putStream(key, body, { contentType }) {
			const buf = new Uint8Array(await new Response(body).arrayBuffer());
			store.set(key, { bytes: buf, contentType });
			return { sizeBytes: buf.byteLength };
		},
		async head(key) {
			const entry = store.get(key);
			if (!entry) return null;
			return { contentType: entry.contentType, size: entry.bytes.byteLength };
		},
		async get(key) {
			const entry = store.get(key);
			if (!entry) return null;
			return {
				body: new ReadableStream({
					start(c) {
						c.enqueue(entry.bytes);
						c.close();
					},
				}),
				size: entry.bytes.byteLength,
				contentType: entry.contentType,
			};
		},
		async delete(key) {
			store.delete(key);
		},
	};
}

function json(body: unknown, status = 200) {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

function extractAccountIdFromOAuth(url: string): string {
	return new URL(url).searchParams.get("account_id") ?? "unknown";
}

describe("Zoom multi-account pool & rotation", () => {
	let db: Db;
	let seq = 0;

	beforeEach(async () => {
		clearZoomTokenCache();
		seq = 0;
		const client = createClient({ url: "file::memory:" });
		await client.execute("PRAGMA foreign_keys = ON;");
		const raw = drizzle(client, { schema });
		await migrateTestDb(raw, { migrationsFolder: MIGRATIONS_DIR });
		db = raw as unknown as Db;

		await db.insert(schema.organization).values({
			id: "org-1",
			name: "Org Pool",
		});
	});

	async function seedClassSession(opts: {
		classId: string;
		name: string;
		date: string;
		time: string;
		dur?: number;
	}) {
		await db.insert(schema.classTable).values({
			id: opts.classId,
			orgId: "org-1",
			name: opts.name,
			level: "IELTS 6.0",
			schedule: JSON.stringify({
				days: [0],
				start: opts.time,
				end: "20:30",
			}),
			sessionsTotal: 10,
			startDate: opts.date,
			mode: "Online",
			schedulingMode: "manual",
		});
		await db.insert(schema.classSession).values({
			id: `cs-${opts.classId}-${opts.date}`,
			orgId: "org-1",
			classId: opts.classId,
			date: opts.date,
			time: opts.time,
			dur: opts.dur ?? 60,
			topic: "Speaking",
			zoom: "",
		});
	}

	async function seedZoomAccount(opts: {
		id: string;
		label: string;
		accountId: string;
		clientId?: string;
		secret?: string;
		hostUser?: string;
		enabled?: boolean;
		lastUsedAt?: Date | null;
		cooldownUntil?: Date | null;
		lastErrorCode?: string | null;
	}) {
		const secret = opts.secret ?? `sec-${opts.id}`;
		await db.insert(schema.zoomAccount).values({
			id: opts.id,
			label: opts.label,
			accountId: opts.accountId,
			clientId: opts.clientId ?? `cid-${opts.id}`,
			clientSecretEncrypted: await encryptZoomSecret(secret, MASTER_SECRET),
			clientSecretHint: "••••1234",
			hostUser: opts.hostUser ?? "me",
			enabled: opts.enabled ?? true,
			lastUsedAt: opts.lastUsedAt ?? null,
			cooldownUntil: opts.cooldownUntil ?? null,
			lastErrorCode: opts.lastErrorCode ?? null,
			createdAt: new Date("2026-12-01T00:00:00Z"),
		});
	}

	function makePoolFetch(
		handlers?: Partial<{
			onCreateMeeting: (
				accountId: string,
				url: string,
				init?: RequestInit,
			) => Response | Promise<Response>;
			onOtherCall: (
				accountId: string,
				method: string,
				url: string,
			) => Response | Promise<Response>;
		}>,
	): {
		fetchFn: FetchFn;
		calls: Array<{ accountId: string; method: string; url: string }>;
	} {
		const calls: Array<{ accountId: string; method: string; url: string }> = [];
		const tokenToAccount = new Map<string, string>();

		const fetchFn: FetchFn = async (input, init) => {
			const url = typeof input === "string" ? input : input.toString();
			const method = (init?.method ?? "GET").toUpperCase();

			if (url.startsWith("https://zoom.us/oauth/token")) {
				const accountId = extractAccountIdFromOAuth(url);
				const tok = `tok-${accountId}-${++seq}`;
				tokenToAccount.set(tok, accountId);
				calls.push({ accountId, method, url });
				if (accountId === "acc-bad-oauth") {
					return json({ message: "Invalid client" }, 401);
				}
				return json({ access_token: tok, expires_in: 3600 });
			}

			const auth =
				(init?.headers as Record<string, string> | undefined)?.Authorization ??
				"";
			const bearer = auth.replace(/^Bearer\s+/i, "");
			const accountId = tokenToAccount.get(bearer) ?? "unknown";
			calls.push({ accountId, method, url });

			if (
				method === "POST" &&
				url.startsWith("https://api.zoom.us/v2/users/") &&
				url.endsWith("/meetings")
			) {
				if (handlers?.onCreateMeeting) {
					return handlers.onCreateMeeting(accountId, url, init);
				}
				const meetingId = String(800_000_000 + ++seq);
				return json(
					{
						id: Number(meetingId),
						join_url: `https://zoom.us/j/${meetingId}`,
					},
					201,
				);
			}

			if (handlers?.onOtherCall) {
				return handlers.onOtherCall(accountId, method, url);
			}

			return new Response(null, { status: 204 });
		};

		return { fetchFn, calls };
	}

	function baseDeps(
		fetchFn: FetchFn,
		overrides?: Partial<ZoomServiceDeps>,
	): ZoomServiceDeps {
		return {
			db,
			fetchFn,
			zoomCredentialsSecret: MASTER_SECRET,
			recordingStore: createInMemoryRecordingStore(),
			...overrides,
		};
	}

	it("(a) xoay vòng đều theo round-robin dựa trên lastUsedAt", async () => {
		await seedZoomAccount({
			id: "z-1",
			label: "Pro 1",
			accountId: "acc-1",
			lastUsedAt: new Date("2026-12-01T10:00:00Z"),
		});
		await seedZoomAccount({
			id: "z-2",
			label: "Pro 2",
			accountId: "acc-2",
			lastUsedAt: new Date("2026-12-01T08:00:00Z"),
		});
		await seedZoomAccount({
			id: "z-3",
			label: "Pro 3",
			accountId: "acc-3",
			lastUsedAt: null,
		});

		await seedClassSession({
			classId: "c-1",
			name: "Lớp 1",
			date: "2026-12-10",
			time: "09:00",
		});
		await seedClassSession({
			classId: "c-2",
			name: "Lớp 2",
			date: "2026-12-11",
			time: "09:00",
		});
		await seedClassSession({
			classId: "c-3",
			name: "Lớp 3",
			date: "2026-12-12",
			time: "09:00",
		});

		const { fetchFn } = makePoolFetch();
		let tick = 0;
		const deps = baseDeps(fetchFn, {
			now: () => new Date(Date.parse("2026-12-09T01:00:00Z") + ++tick * 1000),
		});

		await ensureSessionMeeting(deps, {
			orgId: "org-1",
			classId: "c-1",
			dateISO: "2026-12-10",
		});
		await ensureSessionMeeting(deps, {
			orgId: "org-1",
			classId: "c-2",
			dateISO: "2026-12-11",
		});
		await ensureSessionMeeting(deps, {
			orgId: "org-1",
			classId: "c-3",
			dateISO: "2026-12-12",
		});

		const rows = await db.select().from(schema.classSessionMeeting);
		const accountByClass = new Map(
			rows.map((r) => [r.classId, r.zoomAccountId]),
		);
		// Null lastUsedAt (z-3) -> oldest lastUsedAt (z-2) -> z-1
		expect(accountByClass.get("c-1")).toBe("z-3");
		expect(accountByClass.get("c-2")).toBe("z-2");
		expect(accountByClass.get("c-3")).toBe("z-1");
	});

	it("(b) né trùng khung giờ kèm buffer 15 phút giữa các lớp cùng ngày", async () => {
		// z-1 chưa dùng bao giờ nhưng sau buổi 1 (19:00-20:00), buổi 2 (20:10-21:10, cách 10p < 15p)
		// phải tự né sang z-2 dù z-2 vừa được dùng hay cũ hơn.
		await seedZoomAccount({
			id: "z-1",
			label: "Pro 1",
			accountId: "acc-1",
			lastUsedAt: null,
		});
		await seedZoomAccount({
			id: "z-2",
			label: "Pro 2",
			accountId: "acc-2",
			lastUsedAt: new Date("2026-12-01T12:00:00Z"),
		});

		await seedClassSession({
			classId: "c-a",
			name: "Lớp Tối A",
			date: "2026-12-15",
			time: "19:00",
			dur: 60,
		});
		await seedClassSession({
			classId: "c-b",
			name: "Lớp Tối B",
			date: "2026-12-15",
			time: "20:10",
			dur: 60,
		});

		const { fetchFn } = makePoolFetch();
		const deps = baseDeps(fetchFn, {
			now: () => new Date("2026-12-10T03:00:00Z"),
		});

		// Đặt z-1 chạy buổi 1 trước (19:00-20:00). Đặt lại lastUsedAt của z-1 rất cũ để nếu KHÔNG né trùng giờ thì z-1 sẽ lại được chọn!
		const r1 = await ensureSessionMeeting(deps, {
			orgId: "org-1",
			classId: "c-a",
			dateISO: "2026-12-15",
		});
		expect(r1.warning).toBeNull();
		await db
			.update(schema.zoomAccount)
			.set({ lastUsedAt: new Date("2026-12-01T01:00:00Z") })
			.where(eq(schema.zoomAccount.id, "z-1"));

		const r2 = await ensureSessionMeeting(deps, {
			orgId: "org-1",
			classId: "c-b",
			dateISO: "2026-12-15",
		});
		expect(r2.warning).toBeNull();

		const rows = await db.select().from(schema.classSessionMeeting);
		const byClass = new Map(rows.map((r) => [r.classId, r.zoomAccountId]));
		expect(byClass.get("c-a")).toBe("z-1");
		expect(byClass.get("c-b")).toBe("z-2");
	});

	it("(c) khi mọi tài khoản đang bật đều trùng giờ, vẫn tạo phòng và trả về warning trùng giờ rõ ràng", async () => {
		await seedZoomAccount({
			id: "z-1",
			label: "Pro Chính",
			accountId: "acc-1",
		});
		await seedClassSession({
			classId: "c-1",
			name: "Lớp 1",
			date: "2026-12-20",
			time: "19:00",
			dur: 60,
		});
		await seedClassSession({
			classId: "c-2",
			name: "Lớp 2",
			date: "2026-12-20",
			time: "19:30",
			dur: 60,
		});

		const { fetchFn } = makePoolFetch();
		const deps = baseDeps(fetchFn, {
			now: () => new Date("2026-12-10T03:00:00Z"),
		});

		const res1 = await ensureSessionMeeting(deps, {
			orgId: "org-1",
			classId: "c-1",
			dateISO: "2026-12-20",
		});
		expect(res1.warning).toBeNull();

		const res2 = await ensureSessionMeeting(deps, {
			orgId: "org-1",
			classId: "c-2",
			dateISO: "2026-12-20",
		});
		expect(res2.zoomMeetingId).toBeTruthy();
		expect(res2.warning).toContain("trùng khung giờ");
		expect(res2.warning).toContain("Pro Chính");
	});

	it("(d) đánh dấu cooldown đúng mức (429 daily -> 00:00 UTC, 429 burst -> +5p, auth -> +30p, 502 -> +2p) và tự failover sang acc khỏe", async () => {
		const fixedNow = new Date("2026-12-10T10:00:00Z");
		await seedZoomAccount({
			id: "z-daily",
			label: "Daily Hit",
			accountId: "acc-daily",
			lastUsedAt: new Date("2026-12-01T01:00:00Z"),
		});
		await seedZoomAccount({
			id: "z-burst",
			label: "Burst Hit",
			accountId: "acc-burst",
			lastUsedAt: new Date("2026-12-01T02:00:00Z"),
		});
		await seedZoomAccount({
			id: "z-auth",
			label: "Auth Bad",
			accountId: "acc-bad-oauth",
			lastUsedAt: new Date("2026-12-01T03:00:00Z"),
		});
		await seedZoomAccount({
			id: "z-502",
			label: "Upstream 502",
			accountId: "acc-502",
			lastUsedAt: new Date("2026-12-01T04:00:00Z"),
		});
		await seedZoomAccount({
			id: "z-ok",
			label: "Healthy Pro",
			accountId: "acc-ok",
			lastUsedAt: new Date("2026-12-01T05:00:00Z"),
		});

		await seedClassSession({
			classId: "c-failover",
			name: "Lớp Failover",
			date: "2026-12-21",
			time: "19:00",
		});

		const { fetchFn } = makePoolFetch({
			onCreateMeeting: (accountId) => {
				if (accountId === "acc-daily") {
					return json({ message: "Daily limit reached" }, 429);
				}
				if (accountId === "acc-burst") {
					return json({ message: "Too many requests" }, 429);
				}
				if (accountId === "acc-502") {
					return json({ message: "Upstream error" }, 502);
				}
				return json(
					{ id: 999111222, join_url: "https://zoom.us/j/999111222" },
					201,
				);
			},
		});

		const res = await ensureSessionMeeting(
			baseDeps(fetchFn, { now: () => fixedNow }),
			{
				orgId: "org-1",
				classId: "c-failover",
				dateISO: "2026-12-21",
			},
		);

		expect(res.zoomMeetingId).toBe("999111222");

		const [meeting] = await db
			.select()
			.from(schema.classSessionMeeting)
			.where(eq(schema.classSessionMeeting.classId, "c-failover"));
		expect(meeting?.zoomAccountId).toBe("z-ok");

		const accounts = await db.select().from(schema.zoomAccount);
		const byId = new Map(accounts.map((a) => [a.id, a]));
		expect(byId.get("z-daily")?.cooldownUntil?.toISOString()).toBe(
			"2026-12-11T00:00:00.000Z",
		);
		expect(byId.get("z-burst")?.cooldownUntil?.getTime()).toBe(
			fixedNow.getTime() + 5 * 60_000,
		);
		expect(byId.get("z-auth")?.cooldownUntil?.getTime()).toBe(
			fixedNow.getTime() + 30 * 60_000,
		);
		expect(byId.get("z-502")?.cooldownUntil?.getTime()).toBe(
			fixedNow.getTime() + 2 * 60_000,
		);
		expect(byId.get("z-ok")?.cooldownUntil).toBeNull();
	});

	it("(e) hậu tạo phòng (edit, delete, sync recording, cron trash & reschedule) luôn gọi đúng tài khoản đã ghim kể cả khi đã Tạm tắt và cô lập 429 theo acc", async () => {
		await seedZoomAccount({
			id: "z-a",
			label: "Acc A",
			accountId: "acc-a",
			lastUsedAt: new Date("2026-12-01T01:00:00Z"),
		});
		await seedZoomAccount({
			id: "z-b",
			label: "Acc B",
			accountId: "acc-b",
			lastUsedAt: new Date("2026-12-01T02:00:00Z"),
		});

		const today = "2026-12-10";
		await seedClassSession({
			classId: "c-a",
			name: "Lớp A",
			date: today,
			time: "08:00",
			dur: 60,
		});
		await seedClassSession({
			classId: "c-b",
			name: "Lớp B",
			date: today,
			time: "08:00",
			dur: 60,
		});

		const { fetchFn, calls } = makePoolFetch({
			onOtherCall: (accountId, method, url) => {
				if (method === "GET" && url.endsWith("/recordings")) {
					return json({
						uuid: `uuid-${accountId}`,
						share_url: `https://zoom.us/rec/share/${accountId}`,
						password: "pw",
						recording_files: [
							{
								id: "f-1",
								status: "completed",
								file_type: "MP4",
								file_size: 12,
								download_url: "https://us06web.zoom.us/rec/download/ok",
								recording_type: "shared_screen_with_speaker_view",
							},
						],
					});
				}
				if (method === "GET" && url.includes("/rec/download/")) {
					return new Response(new Uint8Array([1, 2, 3, 4]), {
						status: 200,
						headers: { "Content-Type": "video/mp4", "Content-Length": "4" },
					});
				}
				if (method === "DELETE" && url.includes("action=trash")) {
					if (accountId === "acc-a") {
						return json({ message: "Too many requests" }, 429);
					}
					return new Response(null, { status: 204 });
				}
				return new Response(null, { status: 204 });
			},
		});

		const deps = baseDeps(fetchFn, {
			now: () => new Date("2026-12-10T12:00:00Z"),
		});

		await ensureSessionMeeting(deps, {
			orgId: "org-1",
			classId: "c-a",
			dateISO: today,
		});
		await ensureSessionMeeting(deps, {
			orgId: "org-1",
			classId: "c-b",
			dateISO: today,
		});

		// Admin tạm tắt cả Acc A và Acc B!
		await db.update(schema.zoomAccount).set({ enabled: false });
		calls.length = 0;

		// 1. Sửa buổi c-a -> phải gọi PATCH bằng acc-a dù Acc A đang tắt
		await syncZoomOnSessionEdit(deps, {
			orgId: "org-1",
			classId: "c-a",
			oldDateISO: today,
			newDateISO: today,
			time: "09:00",
			dur: 60,
		});
		expect(
			calls.some((c) => c.method === "PATCH" && c.accountId === "acc-a"),
		).toBe(true);

		// 2. Reschedule helper -> acc-b
		calls.length = 0;
		await syncZoomMeetingsAfterReschedule(deps, {
			orgId: "org-1",
			classId: "c-b",
			className: "Lớp B",
			plan: {
				movedMeetings: [
					{
						zoomMeetingId: "800000004",
						zoomAccountId: "z-b",
						newDateISO: today,
						time: "10:00",
						dur: 60,
						topic: "T",
					},
				],
				deletedZoomMeetingIds: [],
			},
		});
		expect(
			calls.some((c) => c.method === "PATCH" && c.accountId === "acc-b"),
		).toBe(true);

		// 3. Cron sync recording + trash retry: acc-a bị 429 trash KHÔNG được chặn acc-b trash thành công!
		calls.length = 0;
		const cronRes = await runRecordingSyncCron(deps);
		expect(cronRes.updated).toBe(2);
		expect(cronRes.trashed).toBe(1);

		const mRows = await db.select().from(schema.classSessionMeeting);
		const mByClass = new Map(mRows.map((m) => [m.classId, m]));
		expect(mByClass.get("c-a")?.recordingZoomTrashStatus).toBe("failed");
		expect(mByClass.get("c-b")?.recordingZoomTrashStatus).toBe("trashed");

		// 4. Sync recording manual + Xóa meeting c-a vẫn dùng đúng acc-a
		calls.length = 0;
		await syncRecordingForOccurrence(deps, {
			orgId: "org-1",
			classId: "c-a",
			dateISO: today,
			skipTrash: true,
		});
		await syncZoomOnSessionCancelOrDelete(deps, {
			orgId: "org-1",
			classId: "c-a",
			dateISO: today,
		});
		expect(
			calls.some((c) => c.method === "DELETE" && c.accountId === "acc-a"),
		).toBe(true);
	});

	it("(f) fallback env khi pool trống hoặc buổi legacy, và fail-closed 503 khi pool có bản ghi nhưng tất cả bị Tạm tắt", async () => {
		await seedClassSession({
			classId: "c-legacy",
			name: "Lớp Legacy",
			date: "2026-12-10",
			time: "19:00",
		});

		const { fetchFn, calls } = makePoolFetch();
		const envCfg = {
			accountId: "acc-env-legacy",
			clientId: "cid-env",
			clientSecret: "sec-env",
			hostUser: "me",
		};
		const deps = baseDeps(fetchFn, {
			zoom: envCfg,
			now: () => new Date("2026-12-10T03:00:00Z"),
		});

		// 1. Bảng zoom_account có 0 dòng -> fallback dùng envCfg
		const legacyRes = await ensureSessionMeeting(deps, {
			orgId: "org-1",
			classId: "c-legacy",
			dateISO: "2026-12-10",
		});
		expect(legacyRes.zoomMeetingId).toBeTruthy();
		expect(calls.some((c) => c.accountId === "acc-env-legacy")).toBe(true);
		const [legacyRow] = await db
			.select()
			.from(schema.classSessionMeeting)
			.where(eq(schema.classSessionMeeting.classId, "c-legacy"));
		expect(legacyRow?.zoomAccountId).toBeNull();

		// 2. Thêm 1 tài khoản vào pool nhưng để enabled=false -> tạo phòng mới PHẢI fail-closed 503 (không rơi về env)
		await seedZoomAccount({
			id: "z-off",
			label: "Off",
			accountId: "acc-off",
			enabled: false,
		});
		await seedClassSession({
			classId: "c-new",
			name: "Lớp Mới",
			date: "2026-12-11",
			time: "19:00",
		});

		await expect(
			ensureSessionMeeting(deps, {
				orgId: "org-1",
				classId: "c-new",
				dateISO: "2026-12-11",
			}),
		).rejects.toMatchObject({
			code: ZOOM_ERROR_CODES.NOT_CONFIGURED,
			status: 503,
		});
		await expect(
			bulkCreateMeetingsForClass(deps, { orgId: "org-1", classId: "c-new" }),
		).rejects.toMatchObject({
			code: ZOOM_ERROR_CODES.NOT_CONFIGURED,
			status: 503,
		});

		// 3. Nhưng buổi legacy (zoomAccountId=null) vẫn sửa/xóa được bằng env fallback
		calls.length = 0;
		await syncZoomOnSessionEdit(deps, {
			orgId: "org-1",
			classId: "c-legacy",
			oldDateISO: "2026-12-10",
			newDateISO: "2026-12-10",
			time: "20:00",
		});
		expect(
			calls.some(
				(c) => c.method === "PATCH" && c.accountId === "acc-env-legacy",
			),
		).toBe(true);
	});

	it("(g) không rút ngắn cooldown dài khi fallback retry và bỏ qua acc đã chạm 429 daily tới 00:00Z", async () => {
		const fixedNow = new Date("2026-12-10T10:00:00.000Z");
		const longAuthCooldown = new Date("2026-12-10T10:30:00.000Z"); // +30p
		const dailyCooldown = new Date("2026-12-11T00:00:00.000Z");

		await seedZoomAccount({
			id: "z-auth-cd",
			label: "Auth Cooldown 30m",
			accountId: "acc-auth-cd",
			cooldownUntil: longAuthCooldown,
			lastErrorCode: "ZOOM_AUTH_ERROR",
		});
		await seedZoomAccount({
			id: "z-daily-cd",
			label: "Daily Cooldown",
			accountId: "acc-daily-cd",
			cooldownUntil: dailyCooldown,
			lastErrorCode: "ZOOM_RATE_LIMITED_DAILY",
		});

		await seedClassSession({
			classId: "c-cd",
			name: "Lớp Cooldown",
			date: "2026-12-15",
			time: "19:00",
		});

		const { fetchFn, calls } = makePoolFetch({
			onCreateMeeting: () => json({ message: "Upstream 502" }, 502),
		});

		await expect(
			ensureSessionMeeting(baseDeps(fetchFn, { now: () => fixedNow }), {
				orgId: "org-1",
				classId: "c-cd",
				dateISO: "2026-12-15",
			}),
		).rejects.toMatchObject({ status: 502 });

		// Chỉ thử z-auth-cd, không gọi acc-daily-cd trước 00:00Z
		expect(calls.some((c) => c.accountId === "acc-daily-cd")).toBe(false);

		const [authRow] = await db
			.select()
			.from(schema.zoomAccount)
			.where(eq(schema.zoomAccount.id, "z-auth-cd"));
		// Không bị 502 (+2p) ghi đè rút ngắn khỏi mốc +30p
		expect(authRow?.cooldownUntil?.getTime()).toBe(longAuthCooldown.getTime());

		// Khi chỉ còn acc 429 daily đang nghỉ, trả 429 ngay mà không gọi Zoom API
		await db
			.delete(schema.zoomAccount)
			.where(eq(schema.zoomAccount.id, "z-auth-cd"));
		calls.length = 0;
		await expect(
			ensureSessionMeeting(baseDeps(fetchFn, { now: () => fixedNow }), {
				orgId: "org-1",
				classId: "c-cd",
				dateISO: "2026-12-15",
			}),
		).rejects.toMatchObject({
			code: ZOOM_ERROR_CODES.RATE_LIMITED,
			status: 429,
		});
		expect(calls.length).toBe(0);
	});
});

describe("forceEndLiveMeetingsAcrossPool & excludeMeetingRowId", () => {
	let db: Db;
	let seq = 0;

	beforeEach(async () => {
		clearZoomTokenCache();
		seq = 0;
		const client = createClient({ url: "file::memory:" });
		await client.execute("PRAGMA foreign_keys = ON;");
		const raw = drizzle(client, { schema });
		await migrateTestDb(raw, { migrationsFolder: MIGRATIONS_DIR });
		db = raw as unknown as Db;

		await db.insert(schema.organization).values([
			{ id: "org-1", name: "Org 1" },
			{ id: "org-2", name: "Org 2" },
		]);
	});

	async function seedAcc(opts: {
		id: string;
		accountId: string;
		enabled?: boolean;
		cooldownUntil?: Date | null;
		encryptedOverride?: string;
	}) {
		await db.insert(schema.zoomAccount).values({
			id: opts.id,
			label: `Label ${opts.id}`,
			accountId: opts.accountId,
			clientId: `cid-${opts.id}`,
			clientSecretEncrypted:
				opts.encryptedOverride ??
				(await encryptZoomSecret(`sec-${opts.id}`, MASTER_SECRET)),
			clientSecretHint: "••••1234",
			hostUser: "me",
			enabled: opts.enabled ?? true,
			cooldownUntil: opts.cooldownUntil ?? null,
			createdAt: new Date("2026-12-01T00:00:00Z"),
		});
	}

	async function seedCls(orgId: string, classId: string) {
		await db.insert(schema.classTable).values({
			id: classId,
			orgId,
			name: `Class ${classId}`,
			mode: "Online",
			schedulingMode: "manual",
		});
	}

	function makeForceEndFetch(opts: {
		liveByAccount?: Record<string, string[]>;
		onListLive?: (accountId: string) => Response | Promise<Response>;
		onEndMeeting?: (
			accountId: string,
			meetingId: string,
		) => Response | Promise<Response>;
		onCreate?: (accountId: string) => Response | Promise<Response>;
	}) {
		const events: string[] = [];
		const endedCalls: Array<{ accountId: string; meetingId: string }> = [];
		const tokenToAccount = new Map<string, string>();

		const fetchFn: FetchFn = async (input, init) => {
			const url = typeof input === "string" ? input : input.toString();
			const method = (init?.method ?? "GET").toUpperCase();

			if (url.startsWith("https://zoom.us/oauth/token")) {
				const accountId = extractAccountIdFromOAuth(url);
				const tok = `tok-${accountId}-${++seq}`;
				tokenToAccount.set(tok, accountId);
				return json({ access_token: tok, expires_in: 3600 });
			}

			const auth =
				(init?.headers as Record<string, string> | undefined)?.Authorization ??
				"";
			const accountId =
				tokenToAccount.get(auth.replace(/^Bearer\s+/i, "")) ?? "unknown";

			if (method === "GET" && url.includes("/meetings?type=live")) {
				events.push(`list:${accountId}`);
				if (opts.onListLive) return opts.onListLive(accountId);
				const ids = opts.liveByAccount?.[accountId] ?? [];
				return json({
					meetings: ids.map((id) => ({ id: Number(id) || id })),
				});
			}

			if (method === "PUT" && url.endsWith("/status")) {
				const m = /\/meetings\/([^/]+)\/status$/.exec(url);
				const meetingId = m ? decodeURIComponent(m[1] ?? "") : "";
				endedCalls.push({ accountId, meetingId });
				events.push(`end:start:${accountId}:${meetingId}`);
				const res = opts.onEndMeeting
					? await opts.onEndMeeting(accountId, meetingId)
					: new Response(null, { status: 204 });
				events.push(`end:done:${accountId}:${meetingId}`);
				return res;
			}

			if (method === "POST" && url.endsWith("/meetings")) {
				events.push(`create:${accountId}`);
				if (opts.onCreate) return opts.onCreate(accountId);
				return json(
					{ id: 900100 + ++seq, join_url: `https://zoom.us/j/${900100 + seq}` },
					201,
				);
			}

			return new Response(null, { status: 204 });
		};

		return { fetchFn, events, endedCalls };
	}

	it("tầm một buổi học chỉ đóng phòng của buổi, còn phòng khác thì đếm và bỏ qua tài khoản lỗi", async () => {
		await seedAcc({ id: "z-1", accountId: "acc-1" });
		await seedAcc({ id: "z-2", accountId: "acc-2" });
		await seedAcc({ id: "z-3", accountId: "acc-3" });
		await seedAcc({ id: "z-off", accountId: "acc-off", enabled: false });
		const live: Record<string, string[]> = {
			"acc-1": ["101", "102"],
			"acc-2": ["201"],
			"acc-off": ["401"],
		};
		const { fetchFn, endedCalls } = makeForceEndFetch({
			onListLive: (accountId) =>
				accountId === "acc-3"
					? json({ message: "down" }, 500)
					: json({ meetings: (live[accountId] ?? []).map((id) => ({ id })) }),
		});
		const res = await forceEndLiveMeetingsAcrossPool(
			{ db, fetchFn, zoomCredentialsSecret: MASTER_SECRET },
			{
				orgId: "org-1",
				reach: "session",
				targetMeeting: { zoomMeetingId: "101", zoomAccountId: "z-1" },
			},
		);
		expect(endedCalls).toEqual([{ accountId: "acc-1", meetingId: "101" }]);
		expect(res).toMatchObject({
			endedMeetingsCount: 1,
			outOfScopeLiveCount: 2,
			warnings: [],
			failedAccountCount: 0,
		});
	});

	it("quét tất cả enabled = true (kể cả đang cooldown), bỏ qua enabled = false nhưng vẫn đóng targetMeeting trên acc tắt / legacy env", async () => {
		const futureCooldown = new Date("2026-12-23T00:00:00Z");
		await seedAcc({ id: "z-en-1", accountId: "acc-en-1", enabled: true });
		await seedAcc({
			id: "z-en-cd",
			accountId: "acc-en-cd",
			enabled: true,
			cooldownUntil: futureCooldown,
		});
		await seedAcc({ id: "z-off", accountId: "acc-off", enabled: false });

		const { fetchFn, endedCalls, events } = makeForceEndFetch({
			liveByAccount: {
				"acc-en-1": ["101"],
				"acc-en-cd": ["102"],
				"acc-off": ["103"], // không được listLive vì disabled
			},
		});

		const res1 = await forceEndLiveMeetingsAcrossPool(
			{
				db,
				fetchFn,
				zoomCredentialsSecret: MASTER_SECRET,
			},
			{
				orgId: "org-1",
				reach: "pool",
				targetMeeting: { zoomMeetingId: "target-off", zoomAccountId: "z-off" },
			},
		);

		expect(res1.endedMeetingsCount).toBe(3);
		expect(res1.scopeMissing).toBe(false);
		expect(res1.warnings).toEqual([]);
		expect(events).not.toContain("list:acc-off");
		expect(endedCalls).toEqual(
			expect.arrayContaining([
				{ accountId: "acc-en-1", meetingId: "101" },
				{ accountId: "acc-en-cd", meetingId: "102" },
				{ accountId: "acc-off", meetingId: "target-off" },
			]),
		);
		expect(
			endedCalls.some(
				(c) => c.accountId === "acc-off" && c.meetingId === "103",
			),
		).toBe(false);

		// Legacy targetMeeting (zoomAccountId = null) dùng env fallback
		endedCalls.length = 0;
		const resLegacy = await forceEndLiveMeetingsAcrossPool(
			{
				db,
				fetchFn,
				zoomCredentialsSecret: MASTER_SECRET,
				zoom: {
					accountId: "acc-env",
					clientId: "cid-env",
					clientSecret: "sec-env",
					hostUser: "me",
				},
			},
			{
				orgId: "org-1",
				reach: "pool",
				targetMeeting: { zoomMeetingId: "legacy-999", zoomAccountId: null },
			},
		);
		expect(resLegacy.endedMeetingsCount).toBe(3);
		expect(endedCalls).toEqual(
			expect.arrayContaining([
				{ accountId: "acc-env", meetingId: "legacy-999" },
			]),
		);

		// Target account đã bị xóa -> bỏ qua yên lặng
		const resDeleted = await forceEndLiveMeetingsAcrossPool(
			{ db, fetchFn, zoomCredentialsSecret: MASTER_SECRET },
			{
				orgId: "org-1",
				reach: "pool",
				targetMeeting: {
					zoomMeetingId: "gone-meeting",
					zoomAccountId: "z-nonexistent",
				},
			},
		);
		expect(resDeleted.failedAccountCount).toBe(0);
	});

	it("dùng env fallback khi bảng zoom_account rỗng và dùng getZoomClient hook khi có", async () => {
		const { fetchFn, endedCalls } = makeForceEndFetch({
			liveByAccount: { "acc-env-only": ["501"] },
		});
		const envRes = await forceEndLiveMeetingsAcrossPool(
			{
				db,
				fetchFn,
				zoom: {
					accountId: "acc-env-only",
					clientId: "cid-e",
					clientSecret: "sec-e",
				},
			},
			{ orgId: "org-1", reach: "pool" },
		);
		expect(envRes.endedMeetingsCount).toBe(1);
		expect(endedCalls).toEqual([
			{ accountId: "acc-env-only", meetingId: "501" },
		]);

		const hookCalls: string[] = [];
		const hookRes = await forceEndLiveMeetingsAcrossPool(
			{
				db,
				getZoomClient: () => ({
					createMeeting: async () => ({
						meetingId: "c1",
						joinUrl: "https://zoom.us/j/c1",
					}),
					updateMeeting: async () => {},
					deleteMeeting: async () => {},
					getRecording: async () => ({ status: "missing" }),
					listLiveMeetings: async () => [{ meetingId: "h-1" }],
					endMeeting: async (id) => {
						hookCalls.push(id);
						return { ended: true };
					},
				}),
			},
			{ orgId: "org-1", reach: "pool" },
		);
		expect(hookRes.endedMeetingsCount).toBe(1);
		expect(hookCalls).toEqual(["h-1"]);
	});

	it("DB fallback khi isScopeMissing: cô lập orgId + acc, cửa sổ ±4h + legacy, ưu tiên targetMeeting, cap 15, dừng sớm endMeeting 4711, không cooldown, chỉ 1 warning", async () => {
		const now = new Date("2026-12-22T12:00:00Z"); // 19:00 VN
		const nowMs = now.getTime();
		await seedAcc({ id: "z-s1", accountId: "acc-s1" });
		await seedAcc({ id: "z-s2", accountId: "acc-s2" });
		await seedCls("org-1", "cls-o1");
		await seedCls("org-2", "cls-o2");

		// 18 rows trong cửa sổ ±4h cho org-1 / z-s1 để kiểm tra cap 15 + ưu tiên targetMeeting
		for (let i = 0; i < 18; i += 1) {
			await db.insert(schema.classSessionMeeting).values({
				id: `m-win-${i}`,
				orgId: "org-1",
				classId: "cls-o1",
				date: `2026-01-${String(i + 1).padStart(2, "0")}`,
				joinUrl: `https://zoom.us/j/win-${i}`,
				zoomMeetingId: `win-${i}`,
				zoomAccountId: "z-s1",
				scheduledStartMs: nowMs + i * 60_000,
				scheduledEndMs: nowMs + (i + 30) * 60_000,
			});
		}
		// 1 row ngoài cửa sổ ±4h
		await db.insert(schema.classSessionMeeting).values({
			id: "m-far",
			orgId: "org-1",
			classId: "cls-o1",
			date: "2026-12-20",
			joinUrl: "https://zoom.us/j/far",
			zoomMeetingId: "far-out",
			zoomAccountId: "z-s1",
			scheduledStartMs: nowMs - 10 * 3600_000,
			scheduledEndMs: nowMs - 8 * 3600_000,
		});
		// 1 row thuộc org-2 -> TUYỆT ĐỐI KHÔNG được end
		await db.insert(schema.classSessionMeeting).values({
			id: "m-other-org",
			orgId: "org-2",
			classId: "cls-o2",
			date: "2026-12-22",
			joinUrl: "https://zoom.us/j/other-org",
			zoomMeetingId: "other-org-live",
			zoomAccountId: "z-s1",
			scheduledStartMs: nowMs,
			scheduledEndMs: nowMs + 3600_000,
		});
		// 1 legacy row (scheduledStartMs NULL) thuộc z-s2 hôm nay VN -> trong phạm vi
		await db.insert(schema.classSessionMeeting).values({
			id: "m-legacy-in",
			orgId: "org-1",
			classId: "cls-o1",
			date: "2026-12-22",
			joinUrl: "https://zoom.us/j/leg-in",
			zoomMeetingId: "legacy-in",
			zoomAccountId: "z-s2",
			scheduledStartMs: null,
			scheduledEndMs: null,
		});
		// 1 legacy row ngoài [yesterdayVN, tomorrowVN]
		await db.insert(schema.classSessionMeeting).values({
			id: "m-legacy-out",
			orgId: "org-1",
			classId: "cls-o1",
			date: "2026-12-19",
			joinUrl: "https://zoom.us/j/leg-out",
			zoomMeetingId: "legacy-out",
			zoomAccountId: "z-s2",
			scheduledStartMs: null,
			scheduledEndMs: null,
		});
		// 2 rows cho z-s2 để kiểm tra endMeeting 4711 dừng sớm
		await db.insert(schema.classSessionMeeting).values({
			id: "m-s2-extra",
			orgId: "org-1",
			classId: "cls-o1",
			date: "2026-12-23",
			joinUrl: "https://zoom.us/j/s2-extra",
			zoomMeetingId: "s2-extra",
			zoomAccountId: "z-s2",
			scheduledStartMs: null,
			scheduledEndMs: null,
		});

		const { fetchFn, endedCalls } = makeForceEndFetch({
			onListLive: () =>
				json({ code: 4711, message: "does not contain scopes" }, 400),
			onEndMeeting: (accountId) => {
				if (accountId === "acc-s2") {
					return json({ code: 4711, message: "does not contain scopes" }, 400);
				}
				return new Response(null, { status: 204 });
			},
		});

		const res = await forceEndLiveMeetingsAcrossPool(
			{
				db,
				fetchFn,
				zoomCredentialsSecret: MASTER_SECRET,
				now: () => now,
			},
			{
				orgId: "org-1",
				reach: "pool",
				targetMeeting: {
					zoomMeetingId: "target-first",
					zoomAccountId: "z-s1",
				},
			},
		);

		const s1Ends = endedCalls
			.filter((c) => c.accountId === "acc-s1")
			.map((c) => c.meetingId);
		const s2Ends = endedCalls
			.filter((c) => c.accountId === "acc-s2")
			.map((c) => c.meetingId);

		expect(s1Ends[0]).toBe("target-first");
		expect(s1Ends).toHaveLength(MAX_DB_FALLBACK_END_PER_ACCOUNT);
		expect(s1Ends).not.toContain("far-out");
		expect(s1Ends).not.toContain("other-org-live");
		// z-s2 dừng sớm trên 1 meeting duy nhất (tối đa 2 HTTP calls nếu token cache được refresh 1 lần khi gặp 4711)
		expect([...new Set(s2Ends)]).toEqual(["legacy-in"]);
		expect(s2Ends.length).toBeLessThanOrEqual(2);
		expect(s2Ends).not.toContain("s2-extra");
		expect(s2Ends).not.toContain("legacy-out");

		expect(res.scopeMissing).toBe(true);
		expect(res.endedMeetingsCount).toBe(MAX_DB_FALLBACK_END_PER_ACCOUNT);
		expect(res.warnings).toEqual([ZOOM_MISSING_LIVE_SCOPES_WARNING]);
		expect(ZOOM_MISSING_LIVE_SCOPES_WARNING).toContain(
			"meeting:read:list_meetings:admin",
		);
		expect(ZOOM_MISSING_LIVE_SCOPES_WARNING).toContain(
			"meeting:update:status:admin",
		);

		const accountsAfter = await db.select().from(schema.zoomAccount);
		for (const acc of accountsAfter) {
			expect(acc.cooldownUntil).toBeNull();
		}
	});

	it("giữ strict barrier: toàn bộ endMeeting hoàn tất trước createMeeting đầu tiên", async () => {
		await seedAcc({ id: "z-b1", accountId: "acc-b1" });
		await seedAcc({ id: "z-b2", accountId: "acc-b2" });
		const { fetchFn, events } = makeForceEndFetch({
			liveByAccount: {
				"acc-b1": ["b1-1", "b1-2"],
				"acc-b2": ["b2-1"],
			},
			onEndMeeting: async () => {
				await new Promise((r) => setTimeout(r, 15));
				return new Response(null, { status: 204 });
			},
		});

		await forceEndLiveMeetingsAcrossPool(
			{ db, fetchFn, zoomCredentialsSecret: MASTER_SECRET },
			{ orgId: "org-1", reach: "pool" },
		);
		await createMeetingWithPool(
			{ db, fetchFn, zoomCredentialsSecret: MASTER_SECRET },
			{
				meetingInput: {
					topic: "New",
					agenda: "New",
					dateISO: "2026-12-22",
					time: "20:00",
					durMinutes: 90,
				},
				startMs: null,
				endMs: null,
			},
		);

		const createIdx = events.findIndex((e) => e.startsWith("create:"));
		const endDoneIndices = events
			.map((e, i) => (e.startsWith("end:done:") ? i : -1))
			.filter((i) => i >= 0);
		expect(createIdx).toBeGreaterThan(-1);
		expect(endDoneIndices).toHaveLength(3);
		for (const idx of endDoneIndices) {
			expect(idx).toBeLessThan(createIdx);
		}
	});

	it("partial failure (decrypt fail / 500) không làm fail toàn cục và không lộ secret/accountId", async () => {
		await seedAcc({
			id: "z-bad-dec",
			accountId: "acc-bad-dec-secret",
			encryptedOverride: "v1:corrupted:ciphertext",
		});
		await seedAcc({ id: "z-500", accountId: "acc-500" });
		await seedAcc({ id: "z-ok", accountId: "acc-ok" });

		const { fetchFn } = makeForceEndFetch({
			liveByAccount: { "acc-ok": ["ok-1"] },
			onListLive: (accountId) => {
				if (accountId === "acc-500") {
					return json({ message: "Boom" }, 500);
				}
				return json({ meetings: [{ id: 777 }] });
			},
		});

		const res = await forceEndLiveMeetingsAcrossPool(
			{ db, fetchFn, zoomCredentialsSecret: MASTER_SECRET },
			{ orgId: "org-1", reach: "pool" },
		);

		expect(res.endedMeetingsCount).toBe(1);
		expect(res.failedAccountCount).toBe(2);
		expect(res.warnings).toHaveLength(1);
		expect(res.warnings[0]).not.toContain("acc-bad-dec-secret");
		expect(res.warnings[0]).not.toContain("z-bad-dec");
		expect(res.warnings[0]).not.toContain("v1:corrupted");
	});

	it("dừng sớm khi chạm wall-clock budget 20s hoặc MAX_END_CALLS_TOTAL = 25", async () => {
		await seedAcc({ id: "z-cap", accountId: "acc-cap" });
		const manyIds = Array.from({ length: 30 }, (_, i) => String(1000 + i));
		const { fetchFn, endedCalls } = makeForceEndFetch({
			liveByAccount: { "acc-cap": manyIds },
		});

		const capRes = await forceEndLiveMeetingsAcrossPool(
			{ db, fetchFn, zoomCredentialsSecret: MASTER_SECRET },
			{ orgId: "org-1", reach: "pool" },
		);
		expect(endedCalls).toHaveLength(MAX_END_CALLS_TOTAL);
		expect(capRes.endedMeetingsCount).toBe(MAX_END_CALLS_TOTAL);
		expect(capRes.warnings.some((w) => w.includes("giới hạn"))).toBe(true);

		let mono = 0;
		endedCalls.length = 0;
		const budgetRes = await forceEndLiveMeetingsAcrossPool(
			{ db, fetchFn, zoomCredentialsSecret: MASTER_SECRET },
			{
				orgId: "org-1",
				reach: "pool",
				monotonicNow: () => {
					const val = mono;
					mono += FORCE_END_WALL_CLOCK_BUDGET_MS;
					return val;
				},
			},
		);
		expect(endedCalls).toHaveLength(0);
		expect(budgetRes.warnings.some((w) => w.includes("thời gian chờ"))).toBe(
			true,
		);
	});

	it("createMeetingWithPool với excludeMeetingRowId không tự đếm chính mình là trùng giờ ±15 phút", async () => {
		await seedAcc({ id: "z-ex", accountId: "acc-ex" });
		await seedCls("org-1", "cls-ex");
		const startMs = Date.parse("2026-12-22T12:00:00Z");
		const endMs = startMs + 90 * 60_000;

		await db.insert(schema.classSessionMeeting).values({
			id: "row-self",
			orgId: "org-1",
			classId: "cls-ex",
			date: "2026-12-22",
			joinUrl: "https://zoom.us/j/self",
			zoomMeetingId: "self-id",
			zoomAccountId: "z-ex",
			scheduledStartMs: startMs,
			scheduledEndMs: endMs,
		});

		const { fetchFn } = makeForceEndFetch({});

		const withSelf = await createMeetingWithPool(
			{ db, fetchFn, zoomCredentialsSecret: MASTER_SECRET },
			{
				meetingInput: {
					topic: "Reset",
					agenda: "Reset",
					dateISO: "2026-12-22",
					time: "19:00",
					durMinutes: 90,
				},
				startMs,
				endMs,
			},
		);
		expect(withSelf.warning).toContain("trùng khung giờ");

		const excludingSelf = await createMeetingWithPool(
			{ db, fetchFn, zoomCredentialsSecret: MASTER_SECRET },
			{
				meetingInput: {
					topic: "Reset",
					agenda: "Reset",
					dateISO: "2026-12-22",
					time: "19:00",
					durMinutes: 90,
				},
				startMs,
				endMs,
				excludeMeetingRowId: "row-self",
			},
		);
		expect(excludingSelf.warning).toBeNull();
	});

	it("bảo đảm ZoomIntegrationError có isScopeMissing chỉ dùng cờ cấu trúc", async () => {
		await seedAcc({ id: "z-flag", accountId: "acc-flag" });
		const { fetchFn } = makeForceEndFetch({
			onListLive: () => json({ message: "4711 mentioned in generic 500" }, 500),
		});
		const res = await forceEndLiveMeetingsAcrossPool(
			{ db, fetchFn, zoomCredentialsSecret: MASTER_SECRET },
			{ orgId: "org-1", reach: "pool" },
		);
		expect(res.scopeMissing).toBe(false);
		expect(res.failedAccountCount).toBe(1);
		expect(
			new ZoomIntegrationError(ZOOM_ERROR_CODES.API_ERROR, "x", 502)
				.isScopeMissing,
		).toBeUndefined();
	});
});
