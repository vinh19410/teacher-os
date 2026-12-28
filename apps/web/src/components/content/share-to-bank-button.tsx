import { useMutation } from "@tanstack/react-query";
import type { ContentBankShareKind } from "@teacher-os/api/contracts";
import { Library } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useCanShareToBank } from "@/lib/class-scope";
import { isPrivateContent, type OwnedContent } from "@/lib/content-ownership";
import { isHttpError } from "@/lib/kernel-load-state";
import { privatePartsMessage } from "@/lib/private-parts-error";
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

/** Các khung chứa nút, từ gần tới xa. */
function enclosing(button: HTMLElement | null): HTMLElement[] {
	const found: HTMLElement[] = [];
	for (let el = button?.parentElement; el; el = el.parentElement) {
		if (el.matches("article, li, tr, section, main, [data-slot=card]")) {
			found.push(el);
		}
	}
	return found;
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
	const [asking, setAsking] = useState(false);
	const button = useRef<HTMLButtonElement>(null);
	const landings = useRef<HTMLElement[]>([]);
	// Bấm đúp thì lượt thứ hai tới trước khi nút kịp khóa.
	const sent = useRef(false);
	// Vào kho chung rồi thì nút này biến mất, có khi cùng cả khung chứa nó, nên đưa tiêu
	// điểm về phần gần nhất còn trên trang.
	useEffect(
		() => () => {
			const target = landings.current.find((el) => el.isConnected);
			if (!target) return;
			if (!target.hasAttribute("tabindex")) target.tabIndex = -1;
			target.focus({ preventScroll: true });
		},
		[],
	);
	const share = useMutation({
		// Mặc định thì yêu cầu chờ tới khi có mạng rồi tự gửi, trong khi việc này không rút
		// lại được và người bấm có thể đã đổi ý.
		networkMode: "always",
		mutationFn: async () => {
			await shareToContentBank({ kind, itemId: item.id });
			landings.current = enclosing(button.current);
			toast.success("Đã đưa vào kho chung. Mọi giáo viên đều dùng được.");
			await onShared();
		},
		onSettled: () => setAsking(false),
		onError: (error) => {
			landings.current = [];
			if (isHttpError(error) && error.status === 401) {
				reauth();
				return;
			}
			const privateParts = privatePartsMessage(error);
			if (privateParts) {
				toast.error(privateParts);
				// Dữ liệu trên màn hình đã cũ so với lý do máy chủ vừa nêu.
				void onShared();
				return;
			}
			if (!isHttpError(error)) {
				toast.error(
					"Không kết nối được máy chủ. Hãy kiểm tra mạng rồi thử lại.",
				);
				return;
			}
			toast.error(
				error.status === 404
					? "Nội dung này không còn tồn tại. Hãy tải lại trang."
					: "Chưa đưa được vào kho chung. Vui lòng thử lại.",
			);
		},
	});
	if (!canShare) return null;
	return (
		<>
			<Button
				ref={button}
				type="button"
				variant={compact ? "ghost" : "outline"}
				size={compact ? "sm" : undefined}
				className={className}
				aria-label={`Đưa vào kho chung: ${item.title}`}
				aria-describedby={blockedNoteId}
				disabled={blockedNoteId !== undefined}
				onClick={() => {
					sent.current = false;
					setAsking(true);
				}}
			>
				<Library aria-hidden="true" />
				Đưa vào kho chung
			</Button>
			{/* Nút này nằm trong thẻ và hàng có thao tác riêng, nên hộp thoại ra ngoài hẳn. */}
			{asking &&
				createPortal(
					<ConfirmDialog
						open
						title="Đưa vào kho chung?"
						description={
							<>
								<p className="break-words">
									<span className="font-medium text-foreground">
										{item.title}
									</span>{" "}
									sẽ thành của chung cả trung tâm:
								</p>
								<ul className="mt-2 list-disc space-y-1 pl-5">
									<li>Mọi giáo viên của trung tâm đều thấy và dùng được.</li>
									<li>
										{item.ownership?.ownerName ?? "Người soạn"} không sửa hay
										xóa được nữa.
									</li>
									<li>Không rút lại được.</li>
								</ul>
							</>
						}
						confirmLabel="Đưa vào kho"
						cancelLabel="Hủy"
						busyLabel={share.isPending ? "Đang đưa vào kho…" : undefined}
						onConfirm={() => {
							if (sent.current) return;
							sent.current = true;
							share.mutate();
						}}
						onClose={() => setAsking(false)}
					/>,
					document.body,
				)}
		</>
	);
}
