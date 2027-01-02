import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import type { AssignmentEntry } from "@/lib/test-delivery";

/** Mở một dòng bài: bài thường vào màn làm bài, bộ đề vào trang liệt kê phần. */
export function AssignmentLink({
	entry,
	plain = false,
	className,
	children,
}: {
	entry: AssignmentEntry;
	/** Tên bài đã nằm ngay cạnh nút: lấy chữ trên nút làm tên liên kết. */
	plain?: boolean;
	className?: string;
	children: ReactNode;
}) {
	if (entry.test) {
		return (
			<Link
				to="/learn/tests/$deliveryKey"
				params={{ deliveryKey: entry.test.key }}
				aria-label={plain ? undefined : `Mở bộ đề: ${entry.title}`}
				className={className}
			>
				{children}
			</Link>
		);
	}
	// Đã nộp thì màn làm bài tự chuyển sang kết quả của lượt đó.
	const submitted = entry.submittedAt || entry.gradedAt || entry.scores;
	const label = submitted ? "Xem lại kết quả" : "Làm bài";
	return (
		<Link
			to="/learn/quizzes/$assignmentId"
			params={{ assignmentId: entry.id }}
			aria-label={plain ? undefined : `${label}: ${entry.title}`}
			className={className}
		>
			{children}
		</Link>
	);
}

/** Chữ trên nút mở dòng bài; `null` khi là bài thường, nơi gọi tự chọn chữ. */
export function testActionLabel(entry: AssignmentEntry): string | null {
	if (!entry.test) return null;
	if (entry.submittedAt) return "Xem bộ đề";
	return entry.test.done > 0 ? "Làm tiếp" : "Làm bài";
}
