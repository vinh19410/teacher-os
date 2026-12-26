import { ZOOM_ERROR_CODES } from "@teacher-os/api/contracts";
import { ExternalLink, Video } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { isSafeHttpsUrl } from "@/lib/class-sessions";
import { useData } from "@/lib/data-store";
import { isHttpError } from "@/lib/kernel-load-state";
import { createSessionZoom } from "@/lib/repos/zoom-meeting";

/**
 * Nút Zoom của một buổi: có phòng thì mở, chưa có thì tạo phòng qua cùng API với
 * trang lớp. Lớp không học trực tuyến và buổi chưa gắn ngày không tạo phòng được
 * nên không hiện nút.
 *
 * Caller đặt `key` theo buổi để phòng vừa tạo không bị gán nhầm sang buổi khác.
 */
export function SessionZoomButton({
	classId,
	dateIso,
	joinUrl,
	canCreate,
}: {
	classId: string;
	dateIso: string | null;
	joinUrl: string;
	canCreate: boolean;
}) {
	const { refresh } = useData();
	const [creating, setCreating] = useState(false);
	const [createdUrl, setCreatedUrl] = useState("");
	const url = joinUrl || createdUrl;

	if (isSafeHttpsUrl(url)) {
		return (
			<a
				href={url.trim()}
				target="_blank"
				rel="noopener noreferrer"
				className={buttonVariants({ variant: "outline" })}
			>
				<Video aria-hidden="true" className="size-4" />
				Mở Zoom
				<ExternalLink aria-hidden="true" className="size-3.5" />
			</a>
		);
	}
	if (!canCreate || !dateIso) return null;

	async function handleCreate(sessionDate: string) {
		if (creating) return;
		setCreating(true);
		try {
			const res = await createSessionZoom(classId, sessionDate);
			setCreatedUrl(res.joinUrl);
			toast.success(
				res.warning
					? `Đã tạo Zoom. ${res.warning}`
					: "Đã tạo link Zoom cho buổi học.",
			);
			await refresh();
		} catch (err) {
			toast.error(
				isHttpError(err) && err.code === ZOOM_ERROR_CODES.NOT_CONFIGURED
					? "Chưa cấu hình Zoom cho hệ thống. Liên hệ quản trị để thêm hoặc bật tài khoản Zoom."
					: err instanceof Error
						? err.message
						: "Không tạo được Zoom.",
			);
		} finally {
			setCreating(false);
		}
	}

	return (
		<Button
			type="button"
			variant="outline"
			disabled={creating}
			onClick={() => void handleCreate(dateIso)}
		>
			<Video aria-hidden="true" className="size-4" />
			{creating ? "Đang tạo phòng…" : "Tạo phòng Zoom"}
		</Button>
	);
}
