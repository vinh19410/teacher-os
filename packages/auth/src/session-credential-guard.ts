import { account, session, staffInvitation } from "@teacher-os/db/schema/index";
import {
	and,
	eq,
	isNotNull,
	lte,
	notExists,
	or,
	type SQL,
	sql,
} from "drizzle-orm";
import type { BaseSQLiteDatabase } from "drizzle-orm/sqlite-core";

type GuardDb = BaseSQLiteDatabase<"async", unknown, Record<string, never>>;

/** Phần của ngữ cảnh better-auth đủ để nhận ra request và route. */
export interface GuardContext {
	path?: string;
	request?: Request | null;
	headers?: Headers | null;
}

interface CredentialUse {
	startedAt: Date;
	/** Dòng `account` mà request này vừa tạo hoặc vừa làm mới. */
	accountId?: string;
}

function requestKey(ctx: GuardContext | null | undefined): object | null {
	return ctx?.request ?? ctx?.headers ?? null;
}

/**
 * Nhận lời mời nhân sự gỡ mọi cách đăng nhập cũ của tài khoản và xóa mọi phiên
 * khác. Một request đăng nhập đã kiểm xong mật khẩu cũ nhưng chưa kịp ghi phiên
 * sẽ ghi phiên đó SAU khi việc nhận lời mời hoàn tất, và phiên ấy có quyền mới.
 *
 * Vì vậy mỗi phiên vừa ghi được đối chiếu lại với đúng thứ đã dùng để tạo ra nó.
 * Kiểm sau khi ghi là đủ cho mọi thứ tự: nếu việc nhận lời mời hoàn tất trước lúc
 * ghi phiên thì ở đây không còn thấy cách đăng nhập đó; nếu hoàn tất sau thì
 * chính nó xóa phiên này.
 */
export function createSessionCredentialGuard(rawDb: object) {
	const db = rawDb as GuardDb;
	const uses = new WeakMap<object, CredentialUse>();

	function useOf(ctx: GuardContext | null | undefined): CredentialUse | null {
		const key = requestKey(ctx);
		if (!key) return null;
		const known = uses.get(key);
		if (known) return known;
		const created: CredentialUse = { startedAt: new Date() };
		uses.set(key, created);
		return created;
	}

	/** Điều kiện để phiên được sống tiếp; `null` thì luôn bị từ chối. */
	function stillValid(
		userId: string,
		ctx: GuardContext | null | undefined,
	): SQL | null {
		const use = useOf(ctx);
		if (!use) return null;
		const ownAccount = (condition: SQL | undefined): SQL => {
			const query = db
				.select({ one: sql`1` })
				.from(account)
				.where(and(eq(account.userId, userId), condition));
			return sql`EXISTS ${query}`;
		};
		const neverAccepted = notExists(
			db
				.select({ one: sql`1` })
				.from(staffInvitation)
				.where(eq(staffInvitation.acceptedBy, userId)),
		);
		switch (ctx?.path) {
			// Với người đã nhận lời mời, mật khẩu phải có từ trước request này: mật khẩu
			// đặt lại trong lúc đang đăng nhập không phải là mật khẩu vừa được kiểm.
			// Người khác không so giờ, vì nơi ghi mật khẩu có thể chạy nhanh hơn đồng hồ
			// ở đây và mật khẩu đúng sẽ bị báo sai.
			case "/sign-in/email":
				return ownAccount(
					and(
						eq(account.providerId, "credential"),
						isNotNull(account.password),
						or(lte(account.updatedAt, use.startedAt), neverAccepted),
					),
				);
			case "/sign-up/email":
			case "/sign-in/social":
			case "/callback/:id":
				return use.accountId ? ownAccount(eq(account.id, use.accountId)) : null;
			// Link xác minh chỉ tạo phiên khi email chưa xác minh lúc request bắt đầu,
			// còn nhận lời mời thì đòi email đã xác minh. Đã nhận lời mời nghĩa là việc
			// đó xảy ra trong lúc request này đang chạy.
			case "/verify-email":
				return neverAccepted;
			// Route tạo phiên mới phải khai báo ở đây trước khi dùng được.
			default:
				return null;
		}
	}

	return {
		/** Gọi khi request bắt đầu, trước khi mật khẩu được đọc. */
		begin(ctx: GuardContext): void {
			useOf(ctx);
		},

		/** Ghi nhận tài khoản liên kết mà request này dựa vào để tạo phiên. */
		noteAccount(
			accountId: string | undefined,
			ctx: GuardContext | null | undefined,
		): void {
			const use = useOf(ctx);
			if (use && accountId) use.accountId = accountId;
		},

		/**
		 * Xóa phiên vừa ghi nếu cách đăng nhập tạo ra nó không còn. Kiểm và xóa nằm
		 * trong một câu lệnh. Trả về `true` khi phiên đã bị xóa.
		 */
		async discardIfRevoked(
			created: { id: string; userId: string },
			ctx: GuardContext | null | undefined,
		): Promise<boolean> {
			const valid = stillValid(created.userId, ctx);
			const removed = await db
				.delete(session)
				.where(
					and(
						eq(session.id, created.id),
						valid ? sql`NOT (${valid})` : undefined,
					),
				)
				.returning({ id: session.id });
			if (removed.length === 0) return false;
			// Người dùng chỉ thấy lỗi đăng nhập chung; dòng này để lần ra lý do.
			console.warn("[auth] session discarded: sign-in method no longer valid", {
				route: ctx?.path ?? "unknown",
				userId: created.userId,
			});
			return true;
		},
	};
}
