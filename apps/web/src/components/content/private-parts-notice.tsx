import type { KernelAssignmentTestRow } from "@teacher-os/api/contracts";
import { ShareToBankButton } from "@/components/content/share-to-bank-button";
import { useCanShareToBank } from "@/lib/class-scope";
import { useData } from "@/lib/data-store";

/**
 * Đưa bộ đề vào kho chung không kéo theo các đề riêng bên trong. Người quản lý
 * kho thấy ngay còn đề nào chưa chia sẻ, trước và sau khi chia sẻ bộ đề.
 */
export function PrivatePartsNotice({
	test,
}: {
	test: KernelAssignmentTestRow;
}) {
	const { data, refresh } = useData();
	const canShare = useCanShareToBank();
	if (!canShare || !test.ownership) return null;
	const partIds = new Set(test.parts.map((part) => part.promptId));
	const privatePrompts = data.assignmentPrompts.filter(
		(prompt) =>
			partIds.has(prompt.id) && prompt.ownership && !prompt.ownership.shared,
	);
	if (privatePrompts.length === 0) return null;
	return (
		<section
			aria-label="Đề riêng trong bộ đề"
			className="mb-5 max-w-2xl rounded-lg border bg-muted/30 p-4 text-sm"
		>
			<p>
				{`Đưa bộ đề vào kho chung không kèm ${privatePrompts.length} đề riêng bên trong. Học viên chỉ tự luyện được bộ đề này sau khi từng đề dưới đây cũng được đưa vào kho chung.`}
			</p>
			<ul className="mt-2 divide-y divide-border">
				{privatePrompts.map((prompt) => (
					<li
						key={prompt.id}
						className="flex flex-wrap items-center justify-between gap-2 py-2"
					>
						<span className="min-w-0 break-words">{prompt.title}</span>
						<ShareToBankButton
							kind="prompt"
							item={prompt}
							compact
							onShared={refresh}
						/>
					</li>
				))}
			</ul>
		</section>
	);
}
