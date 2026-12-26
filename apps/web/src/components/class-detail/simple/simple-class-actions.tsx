import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@teacher-os/ui/components/dropdown-menu";
import { MoreHorizontal } from "lucide-react";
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
	return (
		<>
			{primary && (
				<Button disabled={primary.disabled} onClick={primary.onClick}>
					{primary.label}
				</Button>
			)}
			{more.length > 0 && (
				<DropdownMenu>
					<DropdownMenuTrigger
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
								onClick={action.onClick}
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
