import type { ContentBankShareKind } from "@teacher-os/api/contracts";
import { ShareToBankButton } from "@/components/content/share-to-bank-button";
import { useCanShareToBank } from "@/lib/class-scope";
import { isPrivateContent, type OwnedContent } from "@/lib/content-ownership";

/**
 * Nội dung trong kho chung không được chứa mục riêng của giáo viên. Người quản lý
 * kho thấy ngay còn mục nào phải đưa vào kho trước, và chia sẻ từng mục tại chỗ.
 */
export function PrivatePartsNotice({
	noteId,
	item,
	kind,
	parts,
	label,
	explanation,
	onShared,
}: {
	/** Nút chia sẻ nội dung ngoài trỏ tới đoạn này để giải thích vì sao bị khóa. */
	noteId: string;
	/** Nội dung ngoài: bộ đề, Self Study Plan hay giáo trình. */
	item: OwnedContent;
	/** Loại của các mục riêng bên trong. */
	kind: ContentBankShareKind;
	parts: readonly (OwnedContent & { id: string; title: string })[];
	label: string;
	explanation: string;
	onShared: () => Promise<unknown>;
}) {
	const canShare = useCanShareToBank();
	if (!canShare || !isPrivateContent(item) || parts.length === 0) return null;
	return (
		<section
			aria-label={label}
			className="mb-5 max-w-2xl rounded-lg border bg-muted/30 p-4 text-sm"
		>
			<p id={noteId}>{explanation}</p>
			<ul className="mt-2 divide-y divide-border">
				{parts.map((part) => (
					<li
						key={part.id}
						className="flex flex-wrap items-center justify-between gap-2 py-2"
					>
						<span className="min-w-0 break-words">{part.title}</span>
						<ShareToBankButton
							kind={kind}
							item={part}
							compact
							onShared={onShared}
						/>
					</li>
				))}
			</ul>
		</section>
	);
}
