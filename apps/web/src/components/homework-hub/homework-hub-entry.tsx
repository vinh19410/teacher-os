import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { Card } from "@/components/ui/card";
import { liveGradingQueueQueryOptions } from "@/lib/repos/grading";
import { HomeworkHubFrame } from "./homework-hub-frame";
import {
	countAwaitingGrade,
	type HomeworkHubView,
} from "./homework-hub-search";

/**
 * `/assignments` không nói khung nhìn nào: mở "Cần chấm" khi có bài chờ, không
 * thì "Đã giao". Lựa chọn được ghi ngay vào URL (thay mục lịch sử hiện tại) để
 * tải lại giữ nguyên chỗ, và bài nộp mới về sau không tự đổi khung nhìn đang
 * dùng. Trang con của kho đề tự gắn `view=bank` vào link quay lại.
 */
export function HomeworkHubEntry({ classId }: { classId?: string }) {
	const navigate = useNavigate();
	const { data, isFetching } = useQuery(liveGradingQueueQueryOptions());

	// Hàng chờ tải lỗi thì vẫn vào được "Đã giao" vì khung đó không cần nó.
	const target: HomeworkHubView | null = isFetching
		? null
		: countAwaitingGrade(data?.items ?? [], classId) > 0
			? "grading"
			: "assigned";

	useEffect(() => {
		if (target === null) return;
		const classSearch = classId ? { classId } : {};
		if (target === "grading") {
			void navigate({ to: "/grading", search: classSearch, replace: true });
		} else {
			void navigate({
				to: "/assignments",
				search: { view: target, ...classSearch },
				replace: true,
			});
		}
	}, [target, classId, navigate]);

	return (
		<HomeworkHubFrame view={null} classId={classId}>
			<Card variant="white">
				<p role="status" className="text-muted-foreground text-sm">
					Đang tải danh sách bài tập…
				</p>
			</Card>
		</HomeworkHubFrame>
	);
}
