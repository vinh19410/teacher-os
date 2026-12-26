import { useMutation } from "@tanstack/react-query";
import type { ContentBankShareKind } from "@teacher-os/api/contracts";
import { Library } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useCanShareToBank } from "@/lib/class-scope";
import { isPrivateContent, type OwnedContent } from "@/lib/content-ownership";
import { isHttpError } from "@/lib/kernel-load-state";
import { privatePromptsMessage } from "@/lib/private-prompts-error";
import { reauth } from "@/lib/reauth";
import { shareToContentBank } from "@/lib/repos/content-bank";

/**
 * "Đưa vào kho chung": chỉ hiện cho chủ trung tâm, trên nội dung riêng mà giáo
 * viên đứng lớp đã soạn. Nội dung của kho chung không có gì để chia sẻ.
 */
export function ShareToBankButton(props: ShareToBankButtonProps) {
	if (!isPrivateContent(props.item)) return null;
	return <ShareButton key={props.item.id} {...props} />;
}

interface ShareToBankButtonProps {
	kind: ContentBankShareKind;
	item: OwnedContent & { id: string; title: string };
	className?: string;
	compact?: boolean;
	/** Id của đoạn giải thích vì sao chưa chia sẻ được; có id thì nút bị khóa. */
	blockedNoteId?: string;
	/** Tải lại danh sách; chờ xong mới mở lại nút. */
	onShared: () => Promise<unknown>;
}

function ShareButton({
	kind,
	item,
	className,
	compact = false,
	blockedNoteId,
	onShared,
}: ShareToBankButtonProps) {
	const canShare = useCanShareToBank();
	const share = useMutation({
		mutationFn: async () => {
			await shareToContentBank({ kind, itemId: item.id });
			toast.success("Đã đưa vào kho chung. Mọi giáo viên đều dùng được.");
			await onShared();
		},
		onError: (error) => {
			if (isHttpError(error) && error.status === 401) {
				reauth();
				return;
			}
			const privatePrompts = privatePromptsMessage(error);
			if (privatePrompts) {
				toast.error(privatePrompts);
				// Dữ liệu trên màn hình đã cũ so với lý do máy chủ vừa nêu.
				void onShared();
				return;
			}
			toast.error(
				isHttpError(error) && error.status === 404
					? "Nội dung này không còn tồn tại. Hãy tải lại trang."
					: "Chưa đưa được vào kho chung. Vui lòng thử lại.",
			);
		},
	});
	if (!canShare) return null;
	return (
		<Button
			type="button"
			variant={compact ? "ghost" : "outline"}
			size={compact ? "sm" : undefined}
			className={className}
			aria-label={`Đưa vào kho chung: ${item.title}`}
			aria-describedby={blockedNoteId}
			disabled={share.isPending || blockedNoteId !== undefined}
			onClick={() => share.mutate()}
		>
			<Library aria-hidden="true" />
			{share.isPending ? "Đang đưa vào kho…" : "Đưa vào kho chung"}
		</Button>
	);
}
