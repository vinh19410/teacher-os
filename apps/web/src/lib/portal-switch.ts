import { isCenterPortalPath } from "./center-only-route";
import {
	PORTAL,
	PORTAL_BASE_PATHS,
	type Portal,
	splitPortalPath,
} from "./portal";

const LAST_SWITCH_KEY = "teacher-os:portal-switch";
/** Đổi khu rồi bị trả lại trong khoảng này là vòng lặp, không phải người bấm. */
const LOOP_WINDOW_MS = 10_000;

/** Trang bắt đầu, dùng khi khu đích không có trang đang mở. */
const START_PATH = "/dashboard";

/** Trang đang mở chỉ có ở khu chủ trung tâm nên không sang khu `target` được. */
export function isMissingInPortal(
	target: Portal,
	location: Pick<Location, "pathname">,
): boolean {
	return (
		target !== "center" &&
		isCenterPortalPath(splitPortalPath(location.pathname)?.subPath ?? "/")
	);
}

/**
 * Cùng trang ở khu kia, giữ nguyên path, query và hash; trang chỉ có ở khu chủ
 * trung tâm thì về trang bắt đầu.
 */
export function portalHref(
	target: Portal,
	location: Pick<Location, "pathname" | "search" | "hash">,
): string {
	if (isMissingInPortal(target, location)) {
		return `${PORTAL_BASE_PATHS[target]}${START_PATH}`;
	}
	const { subPath } = splitPortalPath(location.pathname) ?? { subPath: "/" };
	return `${PORTAL_BASE_PATHS[target]}${subPath === "/" ? "" : subPath}${location.search}${location.hash}`;
}

/**
 * Ghi lại lần đổi khu này. Trả `false` khi vừa bị chính khu đích đẩy sang, tức
 * hai lần đọc từ máy chủ trái nhau (ví dụ đang phát hành bản mới); khi đó phải
 * dừng lại thay vì chuyển qua chuyển về.
 */
export function registerPortalSwitch(
	target: Portal,
	now: number = Date.now(),
): boolean {
	try {
		const last: unknown = JSON.parse(
			sessionStorage.getItem(LAST_SWITCH_KEY) ?? "null",
		);
		if (
			typeof last === "object" &&
			last !== null &&
			"from" in last &&
			"at" in last &&
			last.from === target &&
			typeof last.at === "number" &&
			now - last.at < LOOP_WINDOW_MS
		) {
			return false;
		}
		sessionStorage.setItem(
			LAST_SWITCH_KEY,
			JSON.stringify({ from: PORTAL, at: now }),
		);
	} catch {
		// Trình duyệt chặn sessionStorage: hai khu vẫn đọc cùng một nguồn ở máy chủ.
	}
	return true;
}

/** Đã mở được đúng khu, nên lần đổi khu sau không phải là vòng lặp. */
export function clearPortalSwitch(): void {
	try {
		sessionStorage.removeItem(LAST_SWITCH_KEY);
	} catch {
		// Không đọc được thì cũng không có gì để xóa.
	}
}
