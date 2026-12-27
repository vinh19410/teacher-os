import { ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "../lib/utils";

type WrongRoleNoticeArea =
	| "teacher"
	| "student"
	| "admin"
	| "center-page"
	| "1";

const WRONG_ROLE_NOTICE_MESSAGES: Record<WrongRoleNoticeArea, string> = {
	teacher:
		"Tài khoản của bạn không có quyền truy cập khu vực giáo viên. Đã chuyển về đúng cổng.",
	student:
		"Tài khoản của bạn không có quyền truy cập khu vực học viên. Đã chuyển về đúng cổng.",
	admin:
		"Tài khoản của bạn không có quyền truy cập khu vực quản trị. Đã chuyển về đúng cổng.",
	"center-page":
		"Trang vừa rồi chỉ có trong khu chủ trung tâm, hiện không bật cho tài khoản của bạn. Đã chuyển về trang bắt đầu.",
	"1": "Tài khoản này không mở được trang vừa rồi. Đã chuyển về đúng cổng.",
};

function parseWrongRoleNoticeArea(
	value: string | null,
): WrongRoleNoticeArea | null {
	if (
		value === "teacher" ||
		value === "student" ||
		value === "admin" ||
		value === "center-page" ||
		value === "1"
	) {
		return value;
	}
	return null;
}

/**
 * Banner sau khi guard cổng chuyển người dùng về đúng vai trò (#891, #966).
 * `storageKey` lấy từ `@teacher-os/auth/wrong-role-notice` để UI không phụ thuộc package auth.
 */
export function WrongRoleNotice({
	storageKey,
	className,
}: {
	storageKey: string;
	className?: string;
}) {
	const [area, setArea] = useState<WrongRoleNoticeArea | null>(null);

	useEffect(() => {
		try {
			const parsed = parseWrongRoleNoticeArea(
				sessionStorage.getItem(storageKey),
			);
			if (!parsed) return;
			sessionStorage.removeItem(storageKey);
			setArea(parsed);
		} catch {
			// Private mode: không chặn phần còn lại của trang.
		}
	}, [storageKey]);

	if (!area) return null;

	return (
		<div
			role="status"
			data-testid="wrong-role-notice"
			className={cn(
				"mb-4 flex flex-wrap items-start justify-between gap-3 rounded-lg border border-warn/60 bg-warn-soft px-4 py-3 text-foreground text-sm",
				className,
			)}
		>
			<div className="flex min-w-0 flex-1 items-start gap-2.5">
				<ShieldAlert
					aria-hidden="true"
					className="mt-0.5 size-4 shrink-0 text-warn"
				/>
				<p className="min-w-0">{WRONG_ROLE_NOTICE_MESSAGES[area]}</p>
			</div>
			<button
				type="button"
				onClick={() => setArea(null)}
				className="shrink-0 rounded-md px-2 py-1 font-medium text-foreground text-sm outline-none transition-colors hover:bg-foreground/10 focus-visible:shadow-[var(--focus-ring)]"
			>
				Đã hiểu
			</button>
		</div>
	);
}
