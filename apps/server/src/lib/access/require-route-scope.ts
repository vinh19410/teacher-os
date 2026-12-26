import { CLASS_SCOPE_FORBIDDEN_CODE } from "@teacher-os/api/contracts";
import { isClassScopedRole } from "@teacher-os/auth/role";
import type { Context, MiddlewareHandler } from "hono";
import { matchedRoutes } from "hono/route";
import type { Db, KernelCtx } from "../../app";
import {
	resolveClassScope,
	type ScopedIdKind,
	type ScopedIdRequest,
} from "./class-scope";
import {
	type IdRule,
	ROUTE_SCOPES,
	type RouteScopeRule,
	routeScopeKey,
} from "./route-scope-registry";

/**
 * Tên trường luôn được coi là ID trong query và body: `id`, `ids`, `*Id`, `*Ids`,
 * `*_id`, `*_ids`. Trường mang ID dưới tên khác phải có trong `fields` của route;
 * test canh đòi mọi trường kiểu chuỗi hoặc được khai báo, hoặc được xác nhận
 * không phải ID.
 */
export const ID_FIELD_PATTERN = /(?:^ids?|Ids?|_ids?)$/;

/** Body JSON lớn nhất mà route phía giáo viên nhận hiện là 1 MB. */
const MAX_JSON_BODY_BYTES = 4 * 1024 * 1024;
const MAX_JSON_DEPTH = 32;

type Env = { Variables: { kernelCtx: KernelCtx } };

type Collected =
	| { ok: true; requests: ScopedIdRequest[] }
	| { ok: false; reason: string };

function isResolvedKind(rule: IdRule): rule is ScopedIdKind {
	switch (rule) {
		case "child":
		case "bank":
		case "opaque":
		case "value":
		case "handler":
		case "never":
		case "off":
			return false;
		default:
			return true;
	}
}

/** Route mà Hono sẽ chạy: bản khai báo đầu tiên không phải middleware. */
function matchedRoute(c: Context): { method: string; path: string } | null {
	return matchedRoutes(c).find((route) => route.method !== "ALL") ?? null;
}

function decodeSegment(segment: string): string {
	if (!segment.includes("%")) return segment;
	try {
		return decodeURIComponent(segment);
	} catch {
		return segment;
	}
}

function pathParams(pattern: string, path: string): Map<string, string> {
	const values = path.split("/");
	const params = new Map<string, string>();
	pattern.split("/").forEach((segment, index) => {
		if (segment.startsWith(":")) {
			params.set(segment.slice(1), decodeSegment(values[index] ?? ""));
		}
	});
	return params;
}

/** Gom mọi giá trị của trường ID trong body, kể cả trường lồng sâu. */
function collectBodyIds(
	value: unknown,
	isIdField: (field: string) => boolean,
	visit: (field: string, id: unknown) => void,
	depth = 0,
): boolean {
	if (value === null || typeof value !== "object") return true;
	if (depth > MAX_JSON_DEPTH) return false;
	if (Array.isArray(value)) {
		return value.every((item) =>
			collectBodyIds(item, isIdField, visit, depth + 1),
		);
	}
	return Object.entries(value).every(([field, child]) => {
		if (isIdField(field)) {
			for (const id of Array.isArray(child) ? child : [child]) {
				if (id === null || typeof id !== "object") visit(field, id);
			}
		}
		return collectBodyIds(child, isIdField, visit, depth + 1);
	});
}

function hasTopLevelId(body: unknown, name: string): boolean {
	if (body === null || typeof body !== "object") return false;
	const value: unknown = Object.entries(body).find(
		([key]) => key === name,
	)?.[1];
	return typeof value === "string" && value.trim() !== "";
}

function collectIds(
	rule: RouteScopeRule,
	params: ReadonlyMap<string, string>,
	query: Record<string, string[]>,
	body: unknown,
): Collected {
	const requests: ScopedIdRequest[] = [];
	let reason: string | null = null;
	const isIdField = (name: string) =>
		ID_FIELD_PATTERN.test(name) || Object.hasOwn(rule.fields ?? {}, name);

	const add = (
		source: string,
		declared: RouteScopeRule["fields"],
		name: string,
		raw: unknown,
	) => {
		const idRule =
			declared && Object.hasOwn(declared, name) ? declared[name] : undefined;
		// Trường chưa khai báo bị chặn cả khi rỗng để lỗi lộ ra ngay lúc phát triển.
		if (idRule === undefined) {
			reason ??= `${source} "${name}" chưa khai báo`;
			return;
		}
		if (raw === null || raw === undefined) return;
		if (idRule === "off") {
			if (raw !== false) reason ??= `${source} "${name}" không được bật`;
			return;
		}
		// Nhiều schema cắt khoảng trắng trước khi tra, nên phân giải đúng giá trị đó.
		const id = String(raw).trim();
		if (id === "") return;
		if (idRule === "never") reason ??= `${source} "${name}" không được phép`;
		else if (isResolvedKind(idRule)) requests.push({ kind: idRule, id });
	};

	for (const [name, value] of params) add("path", rule.params, name, value);
	for (const [name, values] of Object.entries(query)) {
		if (!isIdField(name)) continue;
		for (const value of values) add("query", rule.fields, name, value);
	}
	const withinDepth = collectBodyIds(body, isIdField, (name, value) =>
		add("body", rule.fields, name, value),
	);
	if (!withinDepth) reason ??= "body lồng quá sâu";
	// Chỉ xét trường ở tầng ngoài cùng: trường lồng sâu bị schema bỏ qua nên không
	// được tính là đã gửi.
	const missing = rule.required?.find((name) => !hasTopLevelId(body, name));
	if (missing) reason ??= `thiếu "${missing}"`;
	return reason === null ? { ok: true, requests } : { ok: false, reason };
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
