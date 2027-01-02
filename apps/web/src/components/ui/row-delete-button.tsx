import { Trash2 } from "lucide-react";
import { useId } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";

interface RowDeleteButtonProps {
	/** Tên đọc được, nêu rõ đối tượng, ví dụ «Xóa giáo trình IELTS 6.5». */
	label: string;
	onClick: () => void;
	/** Chỉ hiện icon, cho hàng mà các nút bên cạnh cũng chỉ có icon. */
	iconOnly?: boolean;
	/** Khóa tạm trong lúc đang xử lý; không cần nêu lý do. */
	disabled?: boolean;
	/** Vì sao chưa xóa được. Có lý do thì nút bị khóa nhưng vẫn focus được. */
	lockedReason?: string;
	"data-testid"?: string;
}

/**
 * Nút Xóa trên hàng/thẻ của danh sách. Nút này chỉ mở bước xác nhận; đỏ đặc
 * (`danger`) để dành cho nút trong bước đó.
 */
export function RowDeleteButton({
	label,
	onClick,
	iconOnly = false,
	disabled = false,
	lockedReason,
	"data-testid": testId,
}: RowDeleteButtonProps) {
	const reasonId = useId();
	const locked = lockedReason !== undefined;
	return (
		<>
			<Button
				type="button"
				variant="ghost"
				size="sm"
				aria-label={label}
				// `disabled` thật chặn cả rê chuột lẫn focus nên không ai đọc được lý do.
				aria-disabled={locked || undefined}
				aria-describedby={locked ? reasonId : undefined}
				title={lockedReason}
				disabled={disabled}
				data-testid={testId}
				className={cn(
					locked
						? "cursor-not-allowed text-muted-foreground opacity-50 hover:bg-transparent hover:text-muted-foreground dark:hover:bg-transparent"
						: "text-destructive hover:bg-destructive/10 hover:text-destructive dark:hover:bg-destructive/20",
				)}
				onClick={() => {
					if (locked) {
						// Màn hình cảm ứng không có rê chuột, nên bấm vào thì nói lý do.
						toast.info(lockedReason, { id: reasonId });
						return;
					}
					onClick();
				}}
			>
				<Trash2 aria-hidden="true" className="size-3.5" />
				{!iconOnly && "Xóa"}
			</Button>
			{locked && (
				<span id={reasonId} className="sr-only">
					{lockedReason}
				</span>
			)}
		</>
	);
}
