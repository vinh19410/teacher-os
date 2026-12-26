import {
	CENTER_ACCESS_ERROR_CODES,
	CENTER_ACCESS_ERROR_MESSAGES,
	type CenterAccessErrorCode,
} from "@teacher-os/api/center-contracts";
import { user } from "@teacher-os/db/schema/auth";
import { center } from "@teacher-os/db/schema/center";
import { membership } from "@teacher-os/db/schema/membership";
import { and, eq } from "drizzle-orm";
import type { Context } from "hono";
import type { Db, KernelCtx } from "../../app";
import { activeCenterOfMembership } from "./teacher-gate";

export interface CenterOwner {
	/** Trung tâm của phiên đăng nhập; không bao giờ lấy từ dữ liệu gửi lên. */
	orgId: string;
	userId: string;
	email: string;
}

const CENTER_OWNER_ROLE = "owner";

function refuse(c: Context, code: CenterAccessErrorCode): Response {
	c.header("Cache-Control", "no-store");
	return c.json({ error: CENTER_ACCESS_ERROR_MESSAGES[code], code }, 403);
}

/**
 * Cổng của các route chỉ dành cho chủ một trung tâm đang hoạt động; mọi trường hợp
 * khác nhận 401 hoặc 403.
 *
 * Tư cách chủ được đọc lại từ DB ở mỗi request: bản lưu tạm của phiên còn hiệu lực
 * tới 300 giây sau khi một người bị ngưng, và không được mở các route này.
 */
export async function requireCenterOwner(
	c: Context,
	getDb: () => Db,
): Promise<CenterOwner | Response> {
	const ctx: KernelCtx | undefined = c.get("kernelCtx");
	if (!ctx) return c.json({ error: "unauthorized" }, 401);
	if (ctx.role !== CENTER_OWNER_ROLE) {
		return refuse(c, CENTER_ACCESS_ERROR_CODES.OWNER_ONLY);
	}
	const [owner] = await getDb()
		.select({ email: user.email })
		.from(membership)
		.innerJoin(center, activeCenterOfMembership)
		.innerJoin(user, eq(user.id, membership.userId))
		.where(
			and(
				eq(membership.orgId, ctx.orgId),
				eq(membership.userId, ctx.userId),
				eq(membership.role, CENTER_OWNER_ROLE),
			),
		)
		.limit(1);
	return owner
		? { orgId: ctx.orgId, userId: ctx.userId, email: owner.email }
		: refuse(c, CENTER_ACCESS_ERROR_CODES.CENTER_REQUIRED);
}
