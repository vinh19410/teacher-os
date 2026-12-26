import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

interface SessionLinkProps {
	classId: string;
	/** `null` = lớp cũ mà buổi chưa gắn ngày. */
	dateIso: string | null;
	className?: string;
	children: ReactNode;
}

/** Mở thẳng một buổi của lớp. Buổi chưa gắn ngày không có địa chỉ riêng nên mở
 * danh sách buổi của lớp. */
export function SessionLink({
	classId,
	dateIso,
	className,
	children,
}: SessionLinkProps) {
	return (
		<Link
			to="/classes/$classId"
			params={{ classId }}
			search={dateIso ? { session: dateIso } : { tab: "sessions" }}
			className={className}
		>
			{children}
		</Link>
	);
}

/** Mở hộp điểm danh của một buổi. Buổi chưa gắn ngày chỉ điểm danh được ở trang
 * điểm danh theo ngày. */
export function SessionAttendanceLink({
	classId,
	dateIso,
	todayIso,
	className,
	children,
}: SessionLinkProps & { todayIso: string }) {
	if (!dateIso) {
		return (
			<Link
				to="/attendance"
				search={{ date: todayIso, status: "all" }}
				className={className}
			>
				{children}
			</Link>
		);
	}
	return (
		<Link
			to="/classes/$classId"
			params={{ classId }}
			search={{ session: dateIso, action: "attendance" }}
			className={className}
		>
			{children}
		</Link>
	);
}
