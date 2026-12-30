import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";

/** Hộp xác nhận trong ứng dụng — thay `window.confirm` trên các form giáo viên. */
export function ConfirmDialog({
	open,
	title,
	description,
	confirmLabel,
	cancelLabel = "Ở lại",
	tone = "primary",
	busyLabel,
	onConfirm,
	onClose,
}: {
	open: boolean;
	title: string;
	description: ReactNode;
	confirmLabel: string;
	cancelLabel?: string;
	tone?: "primary" | "danger";
	/** Chữ trên nút trong lúc chờ; có giá trị thì chưa đóng hay bấm lại được. */
	busyLabel?: string;
	onConfirm: () => void;
	onClose: () => void;
}) {
	return (
		<Modal
			open={open}
			onClose={busyLabel ? () => undefined : onClose}
			title={title}
		>
			<div className="text-muted-foreground text-sm">{description}</div>
			<div className="mt-4 flex justify-end gap-2 border-border border-t border-solid pt-4">
				<Button
					type="button"
					variant="secondary"
					size="sm"
					disabled={busyLabel !== undefined}
					onClick={onClose}
				>
					{cancelLabel}
				</Button>
				<Button
					type="button"
					variant={tone === "danger" ? "danger" : "primary"}
					size="sm"
					disabled={busyLabel !== undefined}
					onClick={onConfirm}
				>
					{busyLabel ?? confirmLabel}
				</Button>
			</div>
		</Modal>
	);
}
