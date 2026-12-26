import { selectedTypeOf } from "@/components/assignments/assignment-presets";
import { Badge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { isPrivateContent } from "@/lib/content-ownership";
import type { AssignmentPrompt } from "@/lib/mock-data";

/**
 * Dialog chọn prompt ngân hàng cho một slot (phase-03 Task 3.5). List đã
 * được shell lọc `skill === test.skill && part === slot.part` và sort mới
 * nhất trước — mọi status đều hiện (badge), giáo viên tự quyết dùng draft.
 */
export function PromptPickerDialog({
	open,
	onClose,
	skill,
	part,
	slotLabel,
	prompts,
	sharedBankOnly = false,
	onPick,
}: {
	open: boolean;
	onClose: () => void;
	skill: string;
	part: string;
	slotLabel: string;
	/** Đã filter theo skill+part của slot, sort mới nhất trước. */
	prompts: AssignmentPrompt[];
	/** Bộ đề nằm trong kho chung: đề riêng của giáo viên hiện mờ, không chọn được. */
	sharedBankOnly?: boolean;
	onPick: (promptId: string) => void;
}) {
	return (
		<Modal open={open} onClose={onClose} title={`Chọn part — ${slotLabel}`}>
			<div className="flex max-h-[60vh] flex-col gap-2 overflow-y-auto">
				{prompts.length === 0 ? (
					<p className="text-muted-foreground text-sm">
						Ngân hàng chưa có đề nào cho {slotLabel} — đóng và bấm "Soạn mới" để
						thêm part đầu tiên.
					</p>
				) : (
					prompts.map((prompt) => {
						const typeLabel =
							selectedTypeOf(skill, part, prompt.type ?? prompt.genre)?.label ??
							"Chưa chọn dạng";
						const blocked = sharedBankOnly && isPrivateContent(prompt);
						return (
							<button
								key={prompt.id}
								type="button"
								disabled={blocked}
								className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-input bg-transparent px-3 py-2 text-left transition-colors enabled:hover:text-primary disabled:cursor-not-allowed disabled:bg-muted/50 disabled:text-muted-foreground"
								onClick={() => onPick(prompt.id)}
							>
								<span className="flex flex-col">
									<strong className="text-sm">{prompt.title}</strong>
									<span className="text-muted-foreground text-xs">
										{typeLabel} · {(prompt.questions ?? []).length} câu
										{prompt.source ? ` · ${prompt.source}` : ""}
									</span>
									{blocked && (
										<span className="text-xs">
											Đề riêng: cần đưa vào kho chung trước khi dùng cho bộ đề
											này.
										</span>
									)}
								</span>
								<Badge variant={prompt.status === "ready" ? "success" : "warn"}>
									{prompt.status === "ready" ? "Sẵn sàng" : "Bản nháp"}
								</Badge>
							</button>
						);
					})
				)}
			</div>
		</Modal>
	);
}
