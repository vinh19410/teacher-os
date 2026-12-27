import { notFound, redirect } from "@tanstack/react-router";
import { env } from "@teacher-os/env/web";
import { getServerUrl } from "./auth-client";
import { PORTAL } from "./portal";
import { portalHref, registerPortalSwitch } from "./portal-switch";
import { getAppQueryClient } from "./query-client";
import { kernelQueryOptions } from "./repos/kernel";

/** Người đang mở có khu chủ trung tâm hay không; không đọc được thì coi là không. */
async function ownsCenterPortal(): Promise<boolean> {
	try {
		const snapshot = await getAppQueryClient().ensureQueryData(
			kernelQueryOptions(getServerUrl(env.VITE_SERVER_URL)),
		);
		return snapshot.viewer?.portal === "center";
	} catch {
		// Phiên hết hạn đã được xử lý chung ở query client.
		return false;
	}
}

/**
 * Chốt cho trang chỉ có ở khu chủ trung tâm, dùng làm `beforeLoad`. Khu giáo
 * viên dựng từ cùng mã nguồn nên phải tự trả "không tìm thấy"; riêng chủ trung
 * tâm đã có khu của mình thì được đưa thẳng sang trang đó.
 */
export async function requireCenterPortal(): Promise<void> {
	if (PORTAL === "center") return;
	if ((await ownsCenterPortal()) && registerPortalSwitch("center")) {
		throw redirect({
			href: portalHref("center", window.location),
			reloadDocument: true,
		});
	}
	throw notFound();
}
