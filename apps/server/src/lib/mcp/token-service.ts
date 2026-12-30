import {
	MCP_TOKEN_ERROR_CODES,
	MCP_TOKEN_MAX_ACTIVE,
	MCP_TOKEN_PREFIX,
	type McpTokenCreate,
	type McpTokenSummary,
} from "@teacher-os/api/mcp-token-contracts";
import { canUseMcp, resolveUserRole } from "@teacher-os/auth/role";
import { user as authUser, session } from "@teacher-os/db/schema/auth";
import { center } from "@teacher-os/db/schema/center";
import { mcpToken } from "@teacher-os/db/schema/mcp-token";
import { membership } from "@teacher-os/db/schema/membership";
import { userWriteLock } from "@teacher-os/db/schema/org-merge";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "../../app";
import {
	activeCenterOfMembership,
	teacherGateError,
} from "../access/teacher-gate";

export interface McpPrincipal {
	userId: string;
	orgId: string;
	role: string;
	email: string;
	tokenId: string;
	expiresAtSeconds?: number;
}

export type VerifyMcpTokenResult =
	| { ok: true; principal: McpPrincipal }
	| { ok: false; status: 401 | 403; error: string };

const LAST_USED_THROTTLE_MS = 60_000;
const DAY_MS = 86_400_000;
const PREFIX_DISPLAY_LENGTH = MCP_TOKEN_PREFIX.length + 6;

function bytesToBase64Url(bytes: Uint8Array): string {
	let binary = "";
	for (const b of bytes) {
		binary += String.fromCharCode(b);
	}
	return btoa(binary)
		.replace(/\+/g, "-")
		.replace(/\//g, "_")
		.replace(/=+$/g, "");
}

export async function hashMcpToken(rawToken: string): Promise<string> {
	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(rawToken),
	);
	return Array.from(new Uint8Array(digest), (byte) =>
		byte.toString(16).padStart(2, "0"),
	).join("");
}

function generateRawMcpToken(): string {
	const bytes = new Uint8Array(32);
	crypto.getRandomValues(bytes);
	return `${MCP_TOKEN_PREFIX}${bytesToBase64Url(bytes)}`;
}

function toSummary(row: {
	id: string;
	name: string;
	tokenPrefix: string;
	createdAt: Date;
	lastUsedAt: Date | null;
	expiresAt: Date | null;
	revokedAt: Date | null;
}): McpTokenSummary {
	return {
		id: row.id,
		name: row.name,
		tokenPrefix: row.tokenPrefix,
		createdAt: row.createdAt.toISOString(),
		lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
		expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
		revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
	};
}

export async function listMcpTokens(
	db: Db,
	ctx: { orgId: string; userId: string },
): Promise<McpTokenSummary[]> {
	const rows = await db
		.select({
			id: mcpToken.id,
			name: mcpToken.name,
			tokenPrefix: mcpToken.tokenPrefix,
			createdAt: mcpToken.createdAt,
			lastUsedAt: mcpToken.lastUsedAt,
			expiresAt: mcpToken.expiresAt,
			revokedAt: mcpToken.revokedAt,
		})
		.from(mcpToken)
		.where(
			and(
				eq(mcpToken.orgId, ctx.orgId),
				eq(mcpToken.userId, ctx.userId),
				isNull(mcpToken.revokedAt),
			),
		)
		.orderBy(desc(mcpToken.createdAt), desc(mcpToken.id));
	return rows.map(toSummary);
}

/**
 * Token không hết hạn theo phiên, nên chỉ được ghi khi người gọi vẫn là thành
 * viên của org và phiên của họ vẫn còn ngay tại lúc ghi. Không có `sessionId`
 * thì chỉ xét tư cách thành viên.
 */
export async function createMcpToken(
	db: Db,
	ctx: { orgId: string; userId: string; sessionId?: string },
	input: McpTokenCreate,
	now: Date = new Date(),
): Promise<
	| { ok: true; token: McpTokenSummary; rawToken: string }
	| { ok: false; status: 401 | 409; error: string; code?: string }
> {
	const existing = await db
		.select({
			id: mcpToken.id,
			expiresAt: mcpToken.expiresAt,
		})
		.from(mcpToken)
		.where(
			and(
				eq(mcpToken.orgId, ctx.orgId),
				eq(mcpToken.userId, ctx.userId),
				isNull(mcpToken.revokedAt),
			),
		);
	const activeCount = existing.filter(
		(row) => !row.expiresAt || row.expiresAt.getTime() > now.getTime(),
	).length;
	if (activeCount >= MCP_TOKEN_MAX_ACTIVE) {
		return {
			ok: false,
			status: 409,
			error: "maximum active MCP tokens reached",
			code: MCP_TOKEN_ERROR_CODES.LIMIT_REACHED,
		};
	}

	const rawToken = generateRawMcpToken();
	const tokenHash = await hashMcpToken(rawToken);
	const tokenPrefix = rawToken.slice(0, PREFIX_DISPLAY_LENGTH);
	const expiresAt =
		input.expiresInDays === null
			? null
			: new Date(now.getTime() + input.expiresInDays * DAY_MS);

	const callerStillHere = and(
		sql`EXISTS (
			SELECT 1 FROM ${membership} m
			WHERE m.org_id = ${ctx.orgId} AND m.user_id = ${ctx.userId}
		)`,
		ctx.sessionId === undefined
			? undefined
			: sql`EXISTS (
				SELECT 1 FROM ${session} s
				WHERE s.id = ${ctx.sessionId} AND s.user_id = ${ctx.userId}
			)`,
	);
	// Thứ tự cột theo bảng `mcp_token`.
	const [created] = await db
		.insert(mcpToken)
		.select(sql`
			SELECT ${crypto.randomUUID()}, ${ctx.orgId}, ${ctx.userId}, ${input.name},
				${tokenPrefix}, ${tokenHash}, ${expiresAt?.getTime() ?? null},
				NULL, NULL, ${now.getTime()}
			WHERE ${callerStillHere}
		`)
		.returning({
			id: mcpToken.id,
			name: mcpToken.name,
			tokenPrefix: mcpToken.tokenPrefix,
			createdAt: mcpToken.createdAt,
			lastUsedAt: mcpToken.lastUsedAt,
			expiresAt: mcpToken.expiresAt,
			revokedAt: mcpToken.revokedAt,
		});
	if (!created) {
		return { ok: false, status: 401, error: "unauthorized" };
	}
	return { ok: true, token: toSummary(created), rawToken };
}

export async function revokeMcpToken(
	db: Db,
	ctx: { orgId: string; userId: string },
	tokenId: string,
	now: Date = new Date(),
): Promise<{ id: string; revokedAt: string } | null> {
	const [updated] = await db
		.update(mcpToken)
		.set({ revokedAt: now })
		.where(
			and(
				eq(mcpToken.id, tokenId),
				eq(mcpToken.orgId, ctx.orgId),
				eq(mcpToken.userId, ctx.userId),
				isNull(mcpToken.revokedAt),
			),
		)
		.returning({ id: mcpToken.id, revokedAt: mcpToken.revokedAt });
	if (!updated?.revokedAt) return null;
	return { id: updated.id, revokedAt: updated.revokedAt.toISOString() };
}

export async function verifyMcpBearerToken(
	db: Db,
	rawToken: string,
	deps: {
		teacherEmails?: string[];
		assumeEmailVerified?: boolean;
		now?: () => Date;
		runInBackground?: (promise: Promise<unknown>) => void;
	} = {},
): Promise<VerifyMcpTokenResult> {
	const trimmed = rawToken.trim();
	if (
		!trimmed.startsWith(MCP_TOKEN_PREFIX) ||
		trimmed.length <= MCP_TOKEN_PREFIX.length
	) {
		return { ok: false, status: 401, error: "invalid_token" };
	}

	const now = deps.now ? deps.now() : new Date();
	const tokenHash = await hashMcpToken(trimmed);
	const [row] = await db
		.select({
			id: mcpToken.id,
			orgId: mcpToken.orgId,
			userId: mcpToken.userId,
			expiresAt: mcpToken.expiresAt,
			lastUsedAt: mcpToken.lastUsedAt,
			revokedAt: mcpToken.revokedAt,
			userRole: authUser.role,
			userEmail: authUser.email,
			emailVerified: authUser.emailVerified,
			lockedAt: userWriteLock.lockedAt,
		})
		.from(mcpToken)
		.innerJoin(authUser, eq(authUser.id, mcpToken.userId))
		.leftJoin(userWriteLock, eq(userWriteLock.userId, mcpToken.userId))
		.where(eq(mcpToken.tokenHash, tokenHash))
		.limit(1);

	if (!row || row.revokedAt !== null) {
		return { ok: false, status: 401, error: "invalid_token" };
	}
	if (row.expiresAt !== null && row.expiresAt.getTime() <= now.getTime()) {
		return { ok: false, status: 401, error: "token_expired" };
	}

	if (resolveUserRole(row.userRole) !== "teacher") {
		return { ok: false, status: 403, error: "forbidden_role" };
	}
	if (row.lockedAt !== null) {
		return { ok: false, status: 403, error: "write_locked" };
	}

	const [member] = await db
		.select({ role: membership.role, centerOrgId: center.orgId })
		.from(membership)
		.leftJoin(center, activeCenterOfMembership)
		.where(
			and(eq(membership.orgId, row.orgId), eq(membership.userId, row.userId)),
		)
		.limit(1);
	const gateError = teacherGateError(
		{
			email: row.userEmail,
			emailVerified: deps.assumeEmailVerified === true || row.emailVerified,
		},
		deps.teacherEmails ?? [],
		member && {
			role: member.role,
			inActiveCenter: member.centerOrgId !== null,
		},
	);
	if (gateError) return { ok: false, status: 403, error: "forbidden_teacher" };
	if (!member || !canUseMcp(member.role)) {
		return { ok: false, status: 403, error: "forbidden_membership" };
	}

	const shouldTouchLastUsed =
		row.lastUsedAt === null ||
		now.getTime() - row.lastUsedAt.getTime() >= LAST_USED_THROTTLE_MS;
	if (shouldTouchLastUsed) {
		const touch = db
			.update(mcpToken)
			.set({ lastUsedAt: now })
			.where(eq(mcpToken.id, row.id))
			.catch((err) => {
				console.error("[mcp] failed to update lastUsedAt", err);
			});
		if (deps.runInBackground) {
			deps.runInBackground(touch);
		} else {
			await touch;
		}
	}

	return {
		ok: true,
		principal: {
			userId: row.userId,
			orgId: row.orgId,
			role: member.role,
			email: row.userEmail,
			tokenId: row.id,
			...(row.expiresAt
				? { expiresAtSeconds: Math.floor(row.expiresAt.getTime() / 1000) }
				: {}),
		},
	};
}
