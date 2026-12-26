import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@teacher-os/ui/components/dropdown-menu";
import { MoreHorizontal } from "lucide-react";
import { useRef } from "react";
import { Button, buttonVariants } from "@/components/ui/button";

export interface SimpleClassAction {
	label: string;
	onClick: () => void;
	disabled?: boolean;
	/** Lý do đang khóa, hiện ngay dưới tên thao tác. */
	hint?: string;
}

/** Tiêu đề lớp giao diện gọn: nhiều nhất một nút chính, còn lại trong menu "Thêm". */
export function SimpleClassActions({
	primary,
	more,
}: {
	primary: SimpleClassAction | null;
	more: readonly SimpleClassAction[];
}) {
	const moreRef = useRef<HTMLButtonElement>(null);
	// Hộp thoại trả focus về phần tử đang focus lúc nó mở. Trong khi menu đang
	// đóng, đó là một mục sắp biến mất, nên đợi menu đóng hẳn rồi mới chạy thao tác.
	const pendingRef = useRef<SimpleClassAction | null>(null);
	const runPending = (open: boolean) => {
		if (open) return;
		const action = pendingRef.current;
		pendingRef.current = null;
		if (!action) return;
		moreRef.current?.focus();
		action.onClick();
	};
	return (
		<>
			{primary && (
				<Button disabled={primary.disabled} onClick={primary.onClick}>
					{primary.label}
				</Button>
			)}
			{more.length > 0 && (
				<DropdownMenu onOpenChangeComplete={runPending}>
					<DropdownMenuTrigger
						ref={moreRef}
						data-testid="class-more-actions"
						className={buttonVariants({ variant: "outline" })}
					>
						<MoreHorizontal aria-hidden="true" className="size-4" />
						Thêm
					</DropdownMenuTrigger>
					<DropdownMenuContent
						align="end"
						className="w-auto min-w-52 rounded-md p-1"
					>
						{more.map((action) => (
							<DropdownMenuItem
								key={action.label}
								disabled={action.disabled}
								className="min-h-10 rounded-sm text-sm"
								onClick={() => {
									pendingRef.current = action;
								}}
							>
								<span>
									{action.label}
									{action.hint && (
										<span className="block text-muted-foreground text-xs">
											{action.hint}
										</span>
									)}
								</span>
							</DropdownMenuItem>
						))}
					</DropdownMenuContent>
				</DropdownMenu>
			)}
		</>
	);
}
