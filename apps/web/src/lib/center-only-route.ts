import { notFound, redirect } from "@tanstack/react-router";
import { env } from "@teacher-os/env/web";
import { getServerUrl } from "./auth-client";
import { PORTAL } from "./portal";
import { portalHref, registerPortalSwitch } from "./portal-switch";
import { getAppQueryClient } from "./query-client";
import { kernelQueryOptions } from "./repos/kernel";

/** Người đang mở có khu chủ trung tâm hay không; `null` khi chưa đọc được. */
async function ownsCenterPortal(): Promise<boolean | null> {
	try {
		const snapshot = await getAppQueryClient().ensureQueryData(
			kernelQueryOptions(getServerUrl(env.VITE_SERVER_URL)),
		);
		return snapshot.viewer?.portal === "center";
	} catch {
		return null;
	}
}

/**
 * Chốt cho trang chỉ có ở khu chủ trung tâm, dùng làm `beforeLoad`. Khu giáo
 * viên dựng từ cùng mã nguồn nên phải tự trả "không tìm thấy"; riêng chủ trung
 * tâm đã có khu của mình thì được đưa thẳng sang trang đó.
 *
 * Mất mạng hay máy chủ lỗi thì chưa biết người này là ai: cho qua để khung trang
 * báo lỗi kèm nút thử lại. Thử lại xong, khung trang đưa chủ trung tâm sang khu
 * của họ và `assertCenterPortal` trả "không tìm thấy" cho mọi người khác.
 */
export async function requireCenterPortal(): Promise<void> {
	if (PORTAL === "center") return;
	const owner = await ownsCenterPortal();
	if (owner === null) return;
	if (owner && registerPortalSwitch("center")) {
		throw redirect({
			href: portalHref("center", window.location),
			reloadDocument: true,
		});
	}
	throw notFound();
}

/** Gọi ở đầu trang dùng `requireCenterPortal`: khu giáo viên không dựng trang này. */
export function assertCenterPortal(): void {
	if (PORTAL !== "center") throw notFound();
}
