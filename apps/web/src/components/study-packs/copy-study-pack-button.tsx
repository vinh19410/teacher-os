import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { CopyPlus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useIsClassScoped } from "@/lib/class-scope";
import { isHttpError } from "@/lib/kernel-load-state";
import {
	cloneStudyPack,
	studyPackDetailQueryKey,
	studyPacksQueryKey,
} from "@/lib/repos/study-pack";
import { isWriteLockedError } from "@/lib/write-lock";

/**
 * Giáo viên đứng lớp không soạn Self Study Plan từ đầu: họ nhân bản một bộ xem
 * được thành bản riêng, rồi sửa bản đó. Mỗi lần nhân bản là một bản mới.
 */
export function CopyStudyPackButton({
	pack,
	compact = false,
}: {
	pack: { id: string; title: string };
	compact?: boolean;
}) {
	const isClassScoped = useIsClassScoped();
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const copy = useMutation({
		mutationFn: () => cloneStudyPack(pack.id),
		onSuccess: ({ pack: created }) => {
			toast.success(`Đã nhân bản thành "${created.title}". Bản này của bạn.`);
			queryClient.setQueryData(studyPackDetailQueryKey(created.id), {
				pack: created,
			});
			void queryClient.invalidateQueries({ queryKey: studyPacksQueryKey });
			void navigate({
				to: "/assignments/packs/$packId",
				params: { packId: created.id },
			});
		},
		onError: (error) => {
			// Phiên hết hạn đã có nơi xử lý chung đưa về trang đăng nhập.
			if (isHttpError(error) && error.status === 401) return;
			// Lúc bị khóa ghi thì lời báo chung đã hiện và nói đúng lý do.
			if (isWriteLockedError(error)) return;
			toast.error(
				isHttpError(error) && error.status === 404
					? "Self Study Plan này không còn hoặc bạn không còn xem được. Hãy tải lại trang."
					: isHttpError(error)
						? "Chưa nhân bản được Self Study Plan. Vui lòng thử lại."
						: "Không rõ đã nhân bản xong chưa. Hãy xem lại danh sách trước khi thử lại.",
			);
			if (!isHttpError(error)) {
				void queryClient.invalidateQueries({ queryKey: studyPacksQueryKey });
			}
		},
	});
	if (!isClassScoped) return null;
	return (
		<Button
			type="button"
			variant="outline"
			size={compact ? "sm" : undefined}
			aria-label={`Nhân bản ${pack.title}`}
			disabled={copy.isPending}
			onClick={() => copy.mutate()}
		>
			<CopyPlus
				aria-hidden="true"
				className={compact ? "size-3.5" : "size-4"}
			/>
			{copy.isPending ? "Đang nhân bản…" : "Nhân bản"}
		</Button>
	);
}
