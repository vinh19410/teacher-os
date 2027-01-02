import { useCallback, useState } from "react";

function readFlag(key: string, fallback: boolean): boolean {
	try {
		const stored = window.localStorage.getItem(key);
		return stored === null ? fallback : stored === "1";
	} catch {
		// Trình duyệt chặn bộ nhớ: dùng giá trị mặc định cho lượt này.
		return fallback;
	}
}

/** Công tắc bật/tắt được trình duyệt nhớ giữa các lần mở trang. */
export function useStoredFlag(
	key: string,
	fallback: boolean,
): [boolean, (next: boolean) => void] {
	const [value, setValue] = useState(() => readFlag(key, fallback));
	const store = useCallback(
		(next: boolean) => {
			setValue(next);
			try {
				window.localStorage.setItem(key, next ? "1" : "0");
			} catch {
				// Không lưu được thì công tắc vẫn chạy trong lượt này.
			}
		},
		[key],
	);
	return [value, store];
}
