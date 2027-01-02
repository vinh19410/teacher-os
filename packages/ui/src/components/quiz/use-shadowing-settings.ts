import {
	parseShadowingSettings,
	SHADOWING_SETTINGS_KEY,
	type ShadowingSettings,
} from "@teacher-os/ui/lib/shadowing-settings";
import { useCallback, useEffect, useState } from "react";

function readSettings(): ShadowingSettings {
	try {
		return parseShadowingSettings(
			window.localStorage.getItem(SHADOWING_SETTINGS_KEY),
		);
	} catch {
		return parseShadowingSettings(null);
	}
}

/** Tốc độ, số lượt lặp, tự động dừng và phím tắt, nhớ trên trình duyệt cho mọi bài shadowing. */
export function useShadowingSettings(): [
	settings: ShadowingSettings,
	update: (patch: Partial<ShadowingSettings>) => void,
] {
	const [settings, setSettings] = useState(readSettings);
	const update = useCallback((patch: Partial<ShadowingSettings>) => {
		setSettings((prev) => ({ ...prev, ...patch }));
		try {
			// Vá lên bản đang lưu: một tab khác có thể vừa đổi lựa chọn khác.
			window.localStorage.setItem(
				SHADOWING_SETTINGS_KEY,
				JSON.stringify({ ...readSettings(), ...patch }),
			);
		} catch {
			// Trình duyệt chặn lưu trữ: lựa chọn vẫn có tác dụng trong lần mở này.
		}
	}, []);
	// Bảng phím được ghi cả bảng một lần: không theo kịp tab khác thì lần đổi sau
	// ở tab này xóa mất phím vừa đổi bên kia.
	useEffect(() => {
		const onStorage = (event: StorageEvent) => {
			if (event.key !== SHADOWING_SETTINGS_KEY) return;
			setSettings((prev) => ({ ...prev, keys: readSettings().keys }));
		};
		window.addEventListener("storage", onStorage);
		return () => window.removeEventListener("storage", onStorage);
	}, []);
	return [settings, update];
}
