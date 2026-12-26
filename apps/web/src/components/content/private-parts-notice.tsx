import type { KernelAssignmentTestRow } from "@teacher-os/api/contracts";
import { ShareToBankButton } from "@/components/content/share-to-bank-button";
import { useCanShareToBank } from "@/lib/class-scope";
import { isPrivateContent } from "@/lib/content-ownership";
import type { AssignmentPrompt } from "@/lib/mock-data";

/**
 * Bộ đề trong kho chung không được chứa đề riêng của giáo viên. Người quản lý kho
 * thấy ngay còn đề nào phải đưa vào kho trước, và chia sẻ từng đề tại chỗ.
 */
export function PrivatePartsNotice({
	noteId,
	test,
	prompts,
	onShared,
}: {
	/** Nút chia sẻ bộ đề trỏ tới đoạn này để giải thích vì sao bị khóa. */
	noteId: string;
	test: KernelAssignmentTestRow;
	/** Các đề riêng nằm trong bộ đề. */
	prompts: AssignmentPrompt[];
	onShared: () => Promise<unknown>;
}) {
	const canShare = useCanShareToBank();
	if (!canShare || !isPrivateContent(test) || prompts.length === 0) return null;
	return (
		<section
			aria-label="Đề riêng trong bộ đề"
			className="mb-5 max-w-2xl rounded-lg border bg-muted/30 p-4 text-sm"
		>
			<p id={noteId}>
				{`Bộ đề còn ${prompts.length} đề riêng. Hãy đưa từng đề dưới đây vào kho chung trước, rồi mới đưa được bộ đề.`}
			</p>
			<ul className="mt-2 divide-y divide-border">
				{prompts.map((prompt) => (
					<li
						key={prompt.id}
						className="flex flex-wrap items-center justify-between gap-2 py-2"
					>
						<span className="min-w-0 break-words">{prompt.title}</span>
						<ShareToBankButton
							kind="prompt"
							item={prompt}
							compact
							onShared={onShared}
						/>
					</li>
				))}
			</ul>
		</section>
	);
}
