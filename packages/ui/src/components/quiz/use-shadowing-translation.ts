import { useCallback, useState } from "react";

const STORAGE_KEY = "teacher-os:shadowing-translation";

function readShown(): boolean {
	try {
		return window.localStorage.getItem(STORAGE_KEY) !== "off";
	} catch {
		return true;
	}
}

/** Lựa chọn hiện bản dịch cho mọi bài shadowing, nhớ trên trình duyệt; mặc định hiện. */
export function useShadowingTranslation(): [
	shown: boolean,
	setShown: (next: boolean) => void,
] {
	const [shown, setShown] = useState(readShown);
	const change = useCallback((next: boolean) => {
		setShown(next);
		try {
			window.localStorage.setItem(STORAGE_KEY, next ? "on" : "off");
		} catch {
			// Trình duyệt chặn lưu trữ: lựa chọn vẫn có tác dụng trong lần mở này.
		}
	}, []);
	return [shown, change];
}
