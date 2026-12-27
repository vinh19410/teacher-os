import {
	CENTER_PAGE_NOTICE,
	markWrongRoleNotice,
} from "@teacher-os/auth/wrong-role-notice";
import { RefreshCw } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { useData } from "@/lib/data-store";
import { redirectReplace } from "@/lib/navigation";
import { PORTAL, type Portal } from "@/lib/portal";
import {
	clearPortalSwitch,
	isMissingInPortal,
	portalHref,
	registerPortalSwitch,
} from "@/lib/portal-switch";

/**
 * Đưa chủ trung tâm đã bật khu riêng sang `/admin` và mọi người khác về
 * `/teacher`, trước khi dựng bất kỳ trang nào. Đây chỉ là chọn giao diện: máy
 * chủ vẫn xét quyền theo vai trò ở mọi lượt gọi.
 */
export function PortalGate({
	fallback,
	children,
}: {
	fallback: ReactNode;
	children: ReactNode;
}) {
	const { data } = useData();
	// Chốt theo lần tải trang: snapshot được nạp lại sau mỗi lần ghi, đổi khu
	// giữa phiên sẽ làm mất nội dung đang gõ.
	const [target] = useState<Portal>(() =>
		data.viewer?.portal === "center" ? "center" : "teacher",
	);
	const [stopped, setStopped] = useState(false);

	useEffect(() => {
		if (target === PORTAL) {
			clearPortalSwitch();
			return;
		}
		if (registerPortalSwitch(target)) {
			if (isMissingInPortal(target, window.location)) {
				markWrongRoleNotice(CENTER_PAGE_NOTICE);
			}
			redirectReplace(portalHref(target, window.location));
		} else {
			setStopped(true);
		}
	}, [target]);

	if (target === PORTAL) return children;
	if (!stopped) return fallback;
	return (
		<main className="flex min-h-svh items-center justify-center bg-background p-4 text-foreground">
			<div
				role="alert"
				className="grid w-full max-w-md gap-3 rounded-xl border bg-card p-6 text-center text-sm shadow-sm"
			>
				<h1 className="font-semibold text-lg">Chưa mở được khu làm việc</h1>
				<p className="text-muted-foreground">
					Khu làm việc của bạn vừa được thay đổi. Hãy đợi một lát rồi tải lại
					trang.
				</p>
				<button
					type="button"
					onClick={() => window.location.reload()}
					className="mx-auto inline-flex items-center gap-2 rounded-md border px-3 py-1.5 font-medium outline-none transition-colors hover:bg-accent focus-visible:shadow-[var(--focus-ring)]"
				>
					<RefreshCw aria-hidden="true" className="size-4" />
					Tải lại
				</button>
			</div>
		</main>
	);
}
