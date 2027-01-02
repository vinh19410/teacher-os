import {
	type EnglishIpaLookup,
	loadEnglishIpa,
} from "@teacher-os/ui/lib/english-ipa";
import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Dữ liệu phiên âm, chỉ tải khi `enabled`. `load` tải theo yêu cầu (bấm vào một
 * từ khi phiên âm đang tắt) và cũng là nút thử lại sau một lần tải lỗi.
 */
export function useEnglishIpa(enabled: boolean): {
	lookup: EnglishIpaLookup | null;
	failed: boolean;
	load: () => void;
} {
	const [lookup, setLookup] = useState<EnglishIpaLookup | null>(null);
	const [failed, setFailed] = useState(false);
	const mountedRef = useRef(false);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
		};
	}, []);

	const load = useCallback(() => {
		setFailed(false);
		loadEnglishIpa().then(
			(loaded) => {
				if (mountedRef.current) setLookup(() => loaded);
			},
			() => {
				if (mountedRef.current) setFailed(true);
			},
		);
	}, []);

	useEffect(() => {
		if (enabled) load();
	}, [enabled, load]);

	return { lookup, failed, load };
}
