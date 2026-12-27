import { fileURLToPath } from "node:url";
import type { Client } from "@libsql/client";
import type { StaffInvitationRole } from "@teacher-os/api/center-contracts";
import type { MailInput } from "@teacher-os/auth/mail/mailer";
import { resolveUserRole } from "@teacher-os/auth/role";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { and, eq, gt } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { type AppDeps, buildApp, type Db, type ServerApp } from "../app";
import type { SessionUser } from "../session";
import {
	createStaffInvitationToken,
	hashStaffInvitationToken,
} from "./access/staff-invitation-token";
import {
	type ApiCtxCookieConfig,
	resolveApiCtxCookieNames,
} from "./api-ctx-cookie";
import { createD1TestClient } from "./d1-test-client";
import { createD1TestDatabase } from "./d1-test-database";

export const LMS_ORIGIN = "https://lms.example.com";
export const ADMIN_EMAIL = "admin@example.com";
const DAY_MS = 86_400_000;

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);
const API_CTX: ApiCtxCookieConfig = {
	secret: "center-test-secret-0123456789abcdef0123456789",
	cookieDomain: ".example.com",
	secure: true,
};
const COOKIES = resolveApiCtxCookieNames(API_CTX);

export type CenterHarness = Awaited<ReturnType<typeof createCenterHarness>>;

/**
 * Máy chủ thật trên cơ sở dữ liệu trong bộ nhớ có bật khóa ngoại. Phiên được đọc
 * từ bảng `session`, nên phiên bị xóa thì hết dùng được như trên môi trường thật.
 */
export async function createCenterHarness(overrides: Partial<AppDeps> = {}) {
	const client = createD1TestClient();
	// Chỉ để chạy migration, vốn không gọi tới phần còn thiếu của client này.
	const raw = drizzle(client as unknown as Client, { schema });
	await migrateTestDb(raw, { migrationsFolder: MIGRATIONS_DIR });
	let interruption: { pattern: RegExp; run: () => Promise<unknown> } | null =
		null;
	const db: Db = createD1TestDatabase(client, async (statement) => {
		if (!interruption?.pattern.test(statement)) return;
		const { run } = interruption;
		interruption = null;
		await run();
	});

	const mails: MailInput[] = [];
	const mailer = {
		failNext: false,
		async send(input: MailInput): Promise<void> {
			if (mailer.failNext) {
				mailer.failNext = false;
				throw new Error("mail provider down");
			}
			mails.push(input);
		},
	};
	const clock = { now: Date.UTC(2026, 5, 1) };
	let nextIp = 0;

	const app: ServerApp = buildApp({
		getDb: () => db,
		corsOrigin: [LMS_ORIGIN],
		adminOrigins: [LMS_ORIGIN],
		adminEmails: [ADMIN_EMAIL],
		teacherEmails: ["legacy@example.com"],
		appOrigin: `${LMS_ORIGIN}/teacher`,
		mailer,
		apiCtxCookie: API_CTX,
		now: () => new Date(clock.now),
		getSessionUser: async (headers): Promise<SessionUser | null> => {
			const sessionId = headers
				.get("cookie")
				?.match(/(?:^|; )[^=]*session_token=([^;]+)/)?.[1];
			if (!sessionId) return null;
			const [row] = await db
				.select({ user: schema.user })
				.from(schema.session)
				.innerJoin(schema.user, eq(schema.user.id, schema.session.userId))
				.where(
					and(
						eq(schema.session.id, sessionId),
						gt(schema.session.expiresAt, new Date(clock.now)),
					),
				);
			return row
				? {
						userId: row.user.id,
						userName: row.user.name,
						email: row.user.email,
						emailVerified: row.user.emailVerified,
						role: resolveUserRole(row.user.role),
						sessionId,
					}
				: null;
		},
		authHandler: () => new Response(null, { status: 404 }),
		...overrides,
	});

	async function addUser(
		id: string,
		options: {
			role?: "teacher" | "student" | "admin";
			email?: string;
			emailVerified?: boolean;
		} = {},
	): Promise<string> {
		await db.insert(schema.user).values({
			id,
			name: `Người ${id}`,
			email: options.email ?? `${id}@example.com`,
			emailVerified: options.emailVerified ?? true,
			role: options.role ?? "teacher",
		});
		await addSession(id, `session-${id}`);
		return id;
	}

	async function addSession(userId: string, sessionId: string): Promise<void> {
		await db.insert(schema.session).values({
			id: sessionId,
			token: `token-${sessionId}`,
			userId,
			expiresAt: new Date(clock.now + 30 * DAY_MS),
		});
	}

	async function addOrg(id: string, name = `Org ${id}`): Promise<string> {
		await db.insert(schema.organization).values({ id, name });
		return id;
	}

	async function addMember(
		userId: string,
		orgId: string,
		role: string,
		createdAt = new Date(clock.now),
	): Promise<string> {
		const id = `member-${userId}-${orgId}`;
		await db
			.insert(schema.membership)
			.values({ id, userId, orgId, role, createdAt });
		return id;
	}

	async function addCenter(
		id: string,
		options: Partial<typeof schema.center.$inferInsert> = {},
	): Promise<string> {
		await addOrg(id, `Trung tâm ${id}`);
		await db
			.insert(schema.center)
			.values({ orgId: id, displayName: `Trung tâm ${id}`, ...options });
		return id;
	}

	async function invite(
		email: string,
		orgId: string,
		options: {
			role?: StaffInvitationRole;
			expiresAt?: Date;
			status?: "pending" | "accepted" | "revoked";
		} = {},
	): Promise<{ id: string; token: string }> {
		const token = createStaffInvitationToken();
		const id = crypto.randomUUID();
		await db.insert(schema.staffInvitation).values({
			id,
			orgId,
			email,
			role: options.role ?? "class_teacher",
			status: options.status ?? "pending",
			tokenHash: await hashStaffInvitationToken(token),
			expiresAt: options.expiresAt ?? new Date(clock.now + 7 * DAY_MS),
			createdAt: new Date(clock.now),
			lastSentAt: new Date(clock.now),
		});
		return { id, token };
	}

	/** `who` là mã người dùng (dùng phiên mặc định) hoặc một cookie đầy đủ. */
	function request(
		who: string | null,
		path: string,
		init: {
			method?: string;
			body?: unknown;
			headers?: Record<string, string>;
			cookie?: string;
			/** Giữ nguyên địa chỉ giữa các lượt gọi để thử giới hạn tần suất. */
			ip?: string;
		} = {},
	): Promise<Response> {
		nextIp += 1;
		const session = who
			? `${COOKIES.sessionCookieName}=session-${who}`
			: undefined;
		const cookie = [session, init.cookie].filter(Boolean).join("; ");
		return Promise.resolve(
			app.request(path, {
				method: init.method ?? (init.body === undefined ? "GET" : "POST"),
				headers: {
					Origin: LMS_ORIGIN,
					"Content-Type": "application/json",
					"CF-Connecting-IP": init.ip ?? `192.0.2.${nextIp}`,
					...(cookie ? { Cookie: cookie } : {}),
					...init.headers,
				},
				...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
			}),
		);
	}

	return {
		db,
		client,
		app,
		mails,
		mailer,
		clock,
		/**
		 * Chạy trọn `run` một lần, ngay trước câu lệnh kế tiếp khớp `pattern`, hoặc
		 * trước cả lô chứa nó: thứ tự chen ngang luôn như nhau, không phụ thuộc tốc
		 * độ máy.
		 */
		interruptBefore(pattern: RegExp, run: () => Promise<unknown>): void {
			interruption = { pattern, run };
		},
		/** `true` khi lần chen ngang đã đặt chưa xảy ra. */
		isInterruptionPending: () => interruption !== null,
		addUser,
		addSession,
		addOrg,
		addMember,
		addCenter,
		invite,
		request,
		accept: (who: string | null, token: string) =>
			request(who, "/api/staff-invitations/accept", { body: { token } }),
		lookup: (who: string | null, token: string) =>
			request(who, "/api/staff-invitations/lookup", { body: { token } }),
		/** Cookie `api_ctx` mà máy chủ vừa đặt; chuỗi rỗng khi bị xóa. */
		apiCtxFrom(res: Response): string | null {
			for (const header of res.headers.getSetCookie()) {
				const [pair = ""] = header.split(";");
				if (pair.startsWith(`${COOKIES.apiCtxCookieName}=`)) return pair;
			}
			return null;
		},
		apiCtxCookieName: COOKIES.apiCtxCookieName,
		sessionCookieName: COOKIES.sessionCookieName,
		close: () => client.close(),
	};
}
