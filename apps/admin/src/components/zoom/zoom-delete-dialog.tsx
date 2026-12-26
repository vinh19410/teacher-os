import type { AdminZoomAccountView } from "@teacher-os/api/contracts";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { useEffect, useRef } from "react";

export function ZoomDeleteDialog({
	account,
	busy,
	onCancel,
	onConfirm,
}: {
	account: AdminZoomAccountView | null;
	busy: boolean;
	onCancel: () => void;
	onConfirm: () => void;
}) {
	const cancelRef = useRef<HTMLButtonElement>(null);

	useEffect(() => {
		if (account) cancelRef.current?.focus();
	}, [account]);

	useEffect(() => {
		if (!account) return;
		const onKeyDown = (event: globalThis.KeyboardEvent) => {
			if (event.key === "Escape" && !busy) onCancel();
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, [account, busy, onCancel]);

	if (!account) return null;

	return (
		<div className="fixed inset-0 z-50 flex items-center justify-center p-4">
			<button
				type="button"
				aria-label="Đóng hộp thoại"
				tabIndex={-1}
				className="absolute inset-0 cursor-default bg-black/50"
				onClick={() => {
					if (!busy) onCancel();
				}}
			/>
			<div
				role="dialog"
				aria-modal="true"
				aria-labelledby="zoom-delete-title"
				aria-describedby="zoom-delete-desc"
				className="relative flex w-full max-w-md flex-col gap-4 rounded-xl border bg-card p-5 text-card-foreground shadow-lg"
			>
				<div>
					<h2 id="zoom-delete-title" className="font-semibold text-base">
						Xóa tài khoản Zoom?
					</h2>
					<p
						id="zoom-delete-desc"
						className="mt-1 text-muted-foreground text-sm"
					>
						Tài khoản «{account.label}» sẽ bị xóa khỏi pool xoay vòng. Các lịch
						sử buổi học trước đây vẫn được giữ nguyên. Không thể hoàn tác.
					</p>
				</div>
				<div className="flex justify-end gap-2">
					<Button
						ref={cancelRef}
						variant="outline"
						disabled={busy}
						onClick={onCancel}
					>
						Hủy
					</Button>
					<Button
						variant="destructive"
						disabled={busy}
						onClick={onConfirm}
						data-testid="zoom-delete-confirm"
					>
						{busy ? "Đang xóa…" : "Xóa tài khoản"}
					</Button>
				</div>
			</div>
		</div>
	);
}
