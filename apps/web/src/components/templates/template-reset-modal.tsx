import {
	MESSAGE_TEMPLATE_CATEGORIES,
	MESSAGE_TEMPLATE_CATEGORY_LABELS,
	type MessageTemplateCategory,
	type MessageTemplateResetMode,
} from "@teacher-os/api/message-template-contracts";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";

export interface TemplateResetModalProps {
	open: boolean;
	canAccessFinance: boolean;
	defaultScope?: "all" | MessageTemplateCategory;
	pending: boolean;
	onClose: () => void;
	onConfirm: (input: {
		mode: MessageTemplateResetMode;
		category?: MessageTemplateCategory;
	}) => void;
}

export function TemplateResetModal({
	open,
	canAccessFinance,
	defaultScope = "all",
	pending,
	onClose,
	onConfirm,
}: TemplateResetModalProps) {
	const availableCategories = useMemo(
		() =>
			MESSAGE_TEMPLATE_CATEGORIES.filter(
				(cat) => canAccessFinance || cat !== "tuition",
			),
		[canAccessFinance],
	);

	const [mode, setMode] = useState<MessageTemplateResetMode>("missing_only");
	const [scope, setScope] = useState<"all" | MessageTemplateCategory>("all");
	const wasOpenRef = useRef(false);

	useEffect(() => {
		const justOpened = open && !wasOpenRef.current;
		wasOpenRef.current = open;
		if (!justOpened) return;
		setMode("missing_only");
		if (defaultScope !== "all" && availableCategories.includes(defaultScope)) {
			setScope(defaultScope);
		} else {
			setScope("all");
		}
	}, [open, defaultScope, availableCategories]);

	const safeClose = () => {
		if (!pending) onClose();
	};

	const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
		e.preventDefault();
		onConfirm({
			mode,
			...(scope !== "all" ? { category: scope } : {}),
		});
	};

	return (
		<Modal
			open={open}
			onClose={safeClose}
			title="Khôi phục mẫu mặc định"
			description="Các mẫu bạn tự tạo mới luôn được giữ nguyên trong cả hai chế độ."
		>
			<form onSubmit={handleSubmit} className="flex flex-col gap-4">
				<fieldset className="flex flex-col gap-2">
					<legend className="mb-1 font-medium text-sm">Chế độ khôi phục</legend>
					<label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border p-3 text-sm hover:bg-muted/50">
						<input
							type="radio"
							name="reset-mode"
							value="missing_only"
							checked={mode === "missing_only"}
							disabled={pending}
							onChange={() => setMode("missing_only")}
							className="mt-0.5 accent-primary"
						/>
						<span className="flex flex-col gap-0.5">
							<span className="font-medium text-foreground">
								Chỉ bổ sung mẫu mặc định bị thiếu (khuyến nghị)
							</span>
							<span className="text-muted-foreground text-xs">
								Khôi phục lại các mẫu mặc định đã bị xóa; giữ nguyên nội dung
								bạn đã chỉnh sửa trên các mẫu mặc định hiện có.
							</span>
						</span>
					</label>
					<label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border p-3 text-sm hover:bg-muted/50">
						<input
							type="radio"
							name="reset-mode"
							value="restore_all"
							checked={mode === "restore_all"}
							disabled={pending}
							onChange={() => setMode("restore_all")}
							className="mt-0.5 accent-primary"
						/>
						<span className="flex flex-col gap-0.5">
							<span className="font-medium text-foreground">
								Đặt lại toàn bộ mẫu mặc định về nội dung gốc
							</span>
							<span className="text-muted-foreground text-xs">
								Ghi đè nội dung các mẫu mặc định đã sửa về bản gốc ban đầu; mẫu
								tự tạo mới vẫn được giữ lại.
							</span>
						</span>
					</label>
				</fieldset>

				<Field label="Phạm vi khôi phục" htmlFor="template-reset-scope">
					<Select
						id="template-reset-scope"
						data-testid="template-reset-scope"
						value={scope}
						disabled={pending}
						onChange={(e) =>
							setScope(e.target.value as "all" | MessageTemplateCategory)
						}
					>
						<option value="all">Tất cả nhóm được phép</option>
						{availableCategories.map((cat) => (
							<option key={cat} value={cat}>
								Chỉ nhóm {MESSAGE_TEMPLATE_CATEGORY_LABELS[cat]}
							</option>
						))}
					</Select>
				</Field>

				<div className="flex justify-end gap-2 pt-2">
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={safeClose}
						disabled={pending}
					>
						Hủy
					</Button>
					<Button
						type="submit"
						variant="primary"
						size="sm"
						disabled={pending}
						aria-busy={pending}
						data-testid="template-reset-confirm-btn"
					>
						{pending ? "Đang khôi phục…" : "Xác nhận khôi phục"}
					</Button>
				</div>
			</form>
		</Modal>
	);
}
