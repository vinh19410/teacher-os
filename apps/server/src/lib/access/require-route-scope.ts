import { CLASS_SCOPE_FORBIDDEN_CODE } from "@teacher-os/api/contracts";
import { isClassScopedRole } from "@teacher-os/auth/role";
import type { Context, MiddlewareHandler } from "hono";
import { matchedRoutes } from "hono/route";
import type { Db, KernelCtx } from "../../app";
import { resolveClassScope } from "./class-scope";
import { collectIds, pathParams } from "./collect-route-ids";
import { ROUTE_SCOPES, routeScopeKey } from "./route-scope-registry";

/** Body JSON lớn nhất mà route phía giáo viên nhận hiện là 1 MB. */
const MAX_JSON_BODY_BYTES = 4 * 1024 * 1024;

type Env = { Variables: { kernelCtx: KernelCtx } };

/** Route mà Hono sẽ chạy: bản khai báo đầu tiên không phải middleware. */
function matchedRoute(c: Context): { method: string; path: string } | null {
	return matchedRoutes(c).find((route) => route.method !== "ALL") ?? null;
}

/**
 * Đọc body từ bản sao để handler vẫn nhận nguyên luồng gốc. Body không phải
 * JSON hợp lệ được bỏ qua ở đây: handler dùng cùng cách parse nên cũng từ chối.
 */
async function readJsonBody(
	c: Context,
): Promise<{ ok: true; body: unknown } | { ok: false }> {
	const declared = Number(c.req.header("Content-Length") ?? "0");
	if (declared > MAX_JSON_BODY_BYTES) return { ok: false };
	const reader = c.req.raw.clone().body?.getReader();
	if (!reader) return { ok: true, body: undefined };
	const decoder = new TextDecoder();
	let text = "";
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > MAX_JSON_BODY_BYTES) {
			void reader.cancel().catch(() => undefined);
			return { ok: false };
		}
		text += decoder.decode(value, { stream: true });
	}
	text += decoder.decode();
	try {
		return { ok: true, body: JSON.parse(text) };
	} catch {
		return { ok: true, body: undefined };
	}
}

/**
 * Chặn mặc định cho giáo viên đứng lớp: route chưa khai báo, trường ID chưa
 * khai báo hoặc ID nằm ngoài lớp được phân công đều trả 403 trước khi handler
 * chạy. Các vai trò khác đi thẳng qua, không tốn thêm truy vấn nào.
 */
export function requireRouteScope(deps: {
	getDb(): Db;
	/** Vai trò trong phiên không còn đúng; nơi gọi xóa bản lưu tạm của phiên. */
	onStaleMembership?(c: Context<Env>): void;
}): MiddlewareHandler<Env> {
	return async (c, next) => {
		const ctx: KernelCtx | undefined = c.get("kernelCtx");
		if (!ctx || !isClassScopedRole(ctx.role)) return next();

		const forbid = () => {
			c.header("Cache-Control", "no-store");
			return c.json(
				{ error: "forbidden", code: CLASS_SCOPE_FORBIDDEN_CODE },
				403,
			);
		};

		const route = matchedRoute(c);
		const key = route ? routeScopeKey(route.method, route.path) : "";
		const rule = Object.hasOwn(ROUTE_SCOPES, key)
			? ROUTE_SCOPES[key]
			: undefined;
		if (!route || !rule) {
			console.warn("[class-scope] route chưa khai báo phạm vi", {
				method: c.req.method,
				route: route?.path ?? null,
			});
			return forbid();
		}
		if (rule.scope === "owner-only") return forbid();

		let body: unknown;
		if (!rule.binaryBody && c.req.raw.body !== null) {
			const read = await readJsonBody(c);
			if (!read.ok) return c.json({ error: "payload too large" }, 413);
			body = read.body;
		}
		const collected = collectIds(
			rule,
			pathParams(route.path, c.req.path),
			c.req.queries(),
			body,
		);
		if (!collected.ok) {
			console.warn("[class-scope] request bị chặn", {
				route: key,
				reason: collected.reason,
			});
			return forbid();
		}

		const resolved = await resolveClassScope(
			deps.getDb(),
			ctx,
			collected.requests,
		);
		if (resolved.status === "not-a-member") deps.onStaleMembership?.(c);
		if (resolved.status !== "ok") return forbid();
		c.set("kernelCtx", { ...ctx, classScope: resolved.scope });
		return next();
	};
}
