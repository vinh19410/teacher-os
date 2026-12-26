import type { ScopedIdKind, ScopedIdRequest } from "./class-scope";
import type { IdRule, RouteScopeRule } from "./route-scope-registry";

/**
 * Tên trường luôn được coi là ID trong query và body: `id`, `ids`, `*Id`, `*Ids`,
 * `*_id`, `*_ids`. Trường mang ID dưới tên khác phải có trong `fields` của route;
 * test canh đòi mọi trường kiểu chuỗi hoặc được khai báo, hoặc được xác nhận
 * không phải ID.
 */
export const ID_FIELD_PATTERN = /(?:^ids?|Ids?|_ids?)$/;

const MAX_JSON_DEPTH = 32;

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

function decodeSegment(segment: string): string {
	if (!segment.includes("%")) return segment;
	try {
		return decodeURIComponent(segment);
	} catch {
		return segment;
	}
}

export function pathParams(pattern: string, path: string): Map<string, string> {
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

/**
 * Gom ID của request theo khai báo của route, hoặc nói vì sao request bị chặn.
 * Hàm thuần, không kéo theo database hay Hono, để test của ứng dụng web dùng
 * đúng luật này khi kiểm các request màn hình gửi đi.
 */
export function collectIds(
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
