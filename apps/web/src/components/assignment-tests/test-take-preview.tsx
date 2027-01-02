import { Button } from "@teacher-os/ui/components/button";
import { cn } from "@teacher-os/ui/lib/utils";
import { useEffect, useRef, useState } from "react";
import { StudentTakePreview } from "@/components/assignments/student-take-preview";
import type { PreviewDraft } from "@/lib/assignment-preview-draft";
import { previewAudioUrl, previewFromDraft } from "@/lib/student-preview";
import { usePreviewAudio } from "@/lib/use-preview-audio";

export interface TestTakePreviewPart {
	part: string;
	label: string;
	/** null: phần chưa có đề, hoặc đề đã bị xóa khỏi ngân hàng. */
	draft: PreviewDraft | null;
}

/**
 * Xem trước bộ đề: mỗi phần là đúng màn học viên làm khi được giao bộ đề, nên
 * số câu ở phần nào cũng tính từ 1. Nút chuyển phần nằm trên thanh của giáo
 * viên; bài làm thử của từng phần còn nguyên tới khi đóng.
 */
export function TestTakePreview({
	parts,
	initialPart,
	classType,
	onClose,
}: {
	parts: readonly TestTakePreviewPart[];
	initialPart?: string | null;
	classType: string | null;
	onClose: () => void;
}) {
	const [picked, setPicked] = useState(initialPart ?? null);
	const filled = parts.filter((entry) => entry.draft !== null);
	const current =
		filled.find((entry) => entry.part === picked) ?? filled[0] ?? null;
	const draft = current?.draft ?? null;
	const audio = usePreviewAudio(draft ? previewAudioUrl(draft) : null);

	const empty = draft === null;
	const onCloseRef = useRef(onClose);
	onCloseRef.current = onClose;
	useEffect(() => {
		if (empty) onCloseRef.current();
	}, [empty]);

	const currentPart = current?.part;
	const currentButtonRef = useRef<HTMLButtonElement>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: đổi phần thì cuộn dải nút tới phần đó
	useEffect(() => {
		currentButtonRef.current?.scrollIntoView?.({
			block: "nearest",
			inline: "nearest",
		});
	}, [currentPart]);

	if (!current || !draft) return null;
	return (
		<StudentTakePreview
			preview={previewFromDraft(draft, classType)}
			slot={current.part}
			audio={audio}
			onClose={onClose}
			closeLabel="Quay lại soạn"
			exitLabel="Về bộ đề"
			closeOnEscape
			actions={
				<nav
					aria-label="Các phần của bộ đề"
					className="flex w-0 flex-1 gap-1 overflow-x-auto p-1 sm:w-auto sm:min-w-0 sm:flex-initial"
				>
					{parts.map((entry) => {
						const active = entry.part === current.part;
						return (
							<Button
								key={entry.part}
								ref={active ? currentButtonRef : undefined}
								type="button"
								size="sm"
								variant={active ? "default" : "ghost"}
								aria-current={active ? "true" : undefined}
								disabled={entry.draft === null}
								title={entry.draft?.title || undefined}
								className={cn(!active && "text-muted-foreground")}
								onClick={() => setPicked(entry.part)}
							>
								{entry.label}
								{entry.draft === null && (
									<span className="font-normal text-xs">(chưa có đề)</span>
								)}
							</Button>
						);
					})}
				</nav>
			}
		/>
	);
}
