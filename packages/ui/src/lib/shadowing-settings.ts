export const SHADOWING_SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
export const SHADOWING_LOOPS = [1, 2, 3];

export const SHADOWING_ACTIONS = [
	"play",
	"replay",
	"record",
	"playRecording",
	"previous",
	"next",
] as const;
export type ShadowingAction = (typeof SHADOWING_ACTIONS)[number];
export type ShadowingKeys = Readonly<Record<ShadowingAction, string>>;

export const SHADOWING_ACTION_LABELS: Readonly<
	Record<ShadowingAction, string>
> = {
	play: "Nghe mẫu / dừng",
	replay: "Phát lại câu từ đầu",
	record: "Ghi âm / dừng ghi",
	playRecording: "Nghe lại bản ghi của bạn",
	previous: "Câu trước",
	next: "Câu sau",
};

/**
 * Chữ cái mặc định đều là phụ âm không ghép dấu: bộ gõ Telex không biến chúng
 * thành ký tự khác khi bấm liền nhau.
 */
export const DEFAULT_SHADOWING_KEYS: ShadowingKeys = {
	play: " ",
	replay: "p",
	record: "r",
	playRecording: "l",
	previous: "ArrowLeft",
	next: "ArrowRight",
};

export interface ShadowingSettings {
	rate: number;
	loops: number;
	/** Dừng ở cuối câu; tắt thì phát tiếp sang câu sau. */
	autoStop: boolean;
	keys: ShadowingKeys;
}

export const DEFAULT_SHADOWING_SETTINGS: ShadowingSettings = {
	rate: 1,
	loops: 1,
	autoStop: true,
	keys: DEFAULT_SHADOWING_KEYS,
};

export const SHADOWING_SETTINGS_KEY = "teacher-os:shadowing-settings";

const NAMED_KEYS: Readonly<Record<string, string>> = {
	" ": "Space",
	ArrowLeft: "←",
	ArrowRight: "→",
};
/** Firefox mở ô tìm nhanh bằng hai phím này. */
const BROWSER_KEYS = new Set(["/", "'"]);

/** Trả phím ở dạng so sánh được, hoặc `null` nếu không được dùng làm phím tắt. */
export function normalizeShortcutKey(key: string): string | null {
	if (Object.hasOwn(NAMED_KEYS, key)) return key;
	const lower = key.toLowerCase();
	return /^[^\s\p{C}]$/u.test(lower) && !BROWSER_KEYS.has(lower) ? lower : null;
}

export function shortcutLabel(key: string): string {
	return NAMED_KEYS[key] ?? key.toUpperCase();
}

/** Đổi phím của một thao tác; phím đang có chủ thì trả chủ của nó và không đổi gì. */
export function assignShortcut(
	keys: ShadowingKeys,
	action: ShadowingAction,
	key: string,
): { keys: ShadowingKeys } | { takenBy: ShadowingAction } {
	const takenBy = SHADOWING_ACTIONS.find(
		(other) => other !== action && keys[other] === key,
	);
	return takenBy ? { takenBy } : { keys: { ...keys, [action]: key } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseKeys(value: unknown): ShadowingKeys {
	if (!isRecord(value)) return DEFAULT_SHADOWING_KEYS;
	const keys: Record<ShadowingAction, string> = { ...DEFAULT_SHADOWING_KEYS };
	for (const action of SHADOWING_ACTIONS) {
		const stored = value[action];
		if (stored === undefined) continue;
		const key =
			typeof stored === "string" ? normalizeShortcutKey(stored) : null;
		if (key === null) return DEFAULT_SHADOWING_KEYS;
		keys[action] = key;
	}
	const unique = new Set(Object.values(keys)).size === SHADOWING_ACTIONS.length;
	return unique ? keys : DEFAULT_SHADOWING_KEYS;
}

/** Đọc giá trị đã lưu. Phần nào hỏng thì phần đó về mặc định, phần còn lại giữ nguyên. */
export function parseShadowingSettings(raw: string | null): ShadowingSettings {
	let value: unknown = null;
	try {
		value = raw === null ? null : JSON.parse(raw);
	} catch {
		// Chuỗi hỏng: dùng mặc định.
	}
	if (!isRecord(value)) return DEFAULT_SHADOWING_SETTINGS;
	const { rate, loops, autoStop, keys } = value;
	return {
		rate:
			SHADOWING_SPEEDS.find((speed) => speed === rate) ??
			DEFAULT_SHADOWING_SETTINGS.rate,
		loops:
			SHADOWING_LOOPS.find((count) => count === loops) ??
			DEFAULT_SHADOWING_SETTINGS.loops,
		autoStop:
			typeof autoStop === "boolean"
				? autoStop
				: DEFAULT_SHADOWING_SETTINGS.autoStop,
		keys: parseKeys(keys),
	};
}
