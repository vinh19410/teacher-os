import { useEffect, useState } from "react";

/** Đồng hồ cục bộ (epoch ms), cập nhật mỗi phút và khi tab quay lại
 * foreground, để các mốc theo giờ trên màn đang mở luôn khớp thời gian thực. */
export function useNowMs(): number {
	const [nowMs, setNowMs] = useState(() => Date.now());

	useEffect(() => {
		const tick = () => setNowMs(Date.now());
		const timerId = window.setInterval(tick, 60_000);
		const handleVisibilityChange = () => {
			if (!document.hidden) {
				tick();
			}
		};
		document.addEventListener("visibilitychange", handleVisibilityChange);
		return () => {
			window.clearInterval(timerId);
			document.removeEventListener("visibilitychange", handleVisibilityChange);
		};
	}, []);

	return nowMs;
}
