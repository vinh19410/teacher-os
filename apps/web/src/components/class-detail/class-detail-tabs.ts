export const CLASS_DETAIL_TABS = [
	"sessions-practice",
	"roster",
	"stats",
	"curriculum",
	"materials",
	"vocab",
	"notes",
] as const;
export type ClassDetailTab = (typeof CLASS_DETAIL_TABS)[number];

/**
 * Giá trị `?tab=` cũ trước gộp tab (#391) — vẫn hợp lệ trong URL (link
 * "← Về lớp" của trang chấm #319 phát `tab=assignments` và e2e assert đúng
 * chuỗi này), được map sang tab gộp lúc render, không map trong
 * `validateSearch` để URL không bị normalize.
 */
export const LEGACY_TAB_VALUES = [
	"sessions",
	"assignments",
	"study-pack",
] as const;
export type LegacyClassDetailTab = (typeof LEGACY_TAB_VALUES)[number];
export type ClassTabParam = ClassDetailTab | LegacyClassDetailTab;

export function isClassTabParam(v: string): v is ClassTabParam {
	return (
		(CLASS_DETAIL_TABS as readonly string[]).includes(v) ||
		(LEGACY_TAB_VALUES as readonly string[]).includes(v)
	);
}
