import { useEffect, useState } from "react";
import { cn } from "../lib/utils";

/**
 * Banner sau khi guard cổng chuyển người dùng về đúng vai trò (#891).
 * `storageKey` lấy từ `@teacher-os/auth/wrong-role-notice` để UI không phụ thuộc package auth.
 */
export function WrongRoleNotice({
	storageKey,
	className,
}: {
	storageKey: string;
	className?: string;
}) {
	const [open, setOpen] = useState(false);

	useEffect(() => {
		try {
			if (sessionStorage.getItem(storageKey) !== "1") return;
			sessionStorage.removeItem(storageKey);
			setOpen(true);
		} catch {
			// Private mode: không chặn phần còn lại của trang.
		}
	}, [storageKey]);

	if (!open) return null;

	return (
		<div
			role="status"
			data-testid="wrong-role-notice"
			className={cn(
				"mb-4 flex flex-wrap items-start justify-between gap-3 rounded-lg border bg-muted px-4 py-3 text-sm",
				className,
			)}
		>
			<p>Tài khoản này không mở được trang vừa rồi. Đã chuyển về đúng cổng.</p>
			<button
				type="button"
				onClick={() => setOpen(false)}
				className="shrink-0 rounded-md px-2 py-1 font-medium text-sm outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
			>
				Đã hiểu
			</button>
		</div>
	);
}
