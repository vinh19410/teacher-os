import { formatMaintenanceTime } from "@teacher-os/api/maintenance-contracts";
import { env } from "@teacher-os/env/web";
import { maintenanceWatch } from "@teacher-os/ui/lib/maintenance-watch";
import { useEffect, useSyncExternalStore } from "react";
import { NoticeInfo } from "@/components/auth/notices";
import { getServerUrl } from "@/lib/auth-client";

/** Đăng nhập vẫn mở khi bảo trì để super admin vào tắt; người khác cần biết trước. */
export function MaintenanceNotice() {
	const { enabled, startsAt, endsAt } = useSyncExternalStore(
		maintenanceWatch.subscribe,
		maintenanceWatch.getSnapshot,
		maintenanceWatch.getSnapshot,
	);
	useEffect(
		() => maintenanceWatch.start(getServerUrl(env.VITE_SERVER_URL)),
		[],
	);

	if (!enabled) return null;
	return (
		<NoticeInfo>
			{startsAt && endsAt
				? `Hệ thống đang bảo trì, bắt đầu ${formatMaintenanceTime(startsAt)}, dự kiến xong ${formatMaintenanceTime(endsAt)} (giờ Việt Nam). `
				: "Hệ thống đang bảo trì. "}
			Bạn vẫn đăng nhập được, nhưng chưa vào học hay dạy được cho tới khi xong.
		</NoticeInfo>
	);
}
