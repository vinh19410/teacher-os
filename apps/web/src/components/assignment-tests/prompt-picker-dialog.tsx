import { useDeferredValue, useMemo, useState } from "react";
import {
	promptMatchesQuery,
	promptSkillPartType,
} from "@/components/assignments/assignment-bank-helpers";
import {
	SKILLS,
	selectedTypeOf,
	skillOf,
} from "@/components/assignments/assignment-presets";
import { Badge } from "@/components/ui/badge";
import { ChipFilter } from "@/components/ui/chip-filter";
import { Field, Input } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { isPrivateContent } from "@/lib/content-ownership";
import type { AssignmentPrompt } from "@/lib/mock-data";

const PRIVATE_BLOCKED =
	"Đề riêng: cần đưa vào kho chung trước khi dùng cho bộ đề này.";
const ALL_SKILLS = "Tất cả";
/** Ngân hàng có thể có hàng trăm đề; phần còn lại tìm bằng ô tìm kiếm. */
const MAX_RESULTS = 50;

/**
 * Dialog chọn prompt ngân hàng cho một slot (phase-03 Task 3.5). List đã
 * được shell lọc `skill === test.skill && part === slot.part` và sort mới
 * nhất trước — mọi status đều hiện (badge), giáo viên tự quyết dùng draft.
 * Bộ đề tự do (`usedIn`) nhận cả ngân hàng nên có thêm ô tìm và lọc kỹ năng.
 */
export function PromptPickerDialog({
	open,
	onClose,
	skill,
	part,
	slotLabel,
	prompts,
	sharedBankOnly = false,
	usedIn,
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
	/** Bộ đề tự do: mã đề đã dùng → nhãn phần đang giữ nó. */
	usedIn?: ReadonlyMap<string, string>;
	onPick: (promptId: string) => void;
}) {
	const [query, setQuery] = useState("");
	const [skillName, setSkillName] = useState(ALL_SKILLS);
	const deferredQuery = useDeferredValue(query);
	const matches = useMemo(
		() =>
			usedIn
				? prompts.filter(
						(prompt) =>
							(skillName === ALL_SKILLS ||
								skillOf(promptSkillPartType(prompt).skill).name ===
									skillName) &&
							promptMatchesQuery(prompt, deferredQuery),
					)
				: prompts,
		[prompts, usedIn, skillName, deferredQuery],
	);
	const shown = usedIn ? matches.slice(0, MAX_RESULTS) : matches;
	const hiddenCount = matches.length - shown.length;
	const emptyText = !usedIn
		? `Ngân hàng chưa có đề nào cho ${slotLabel} — đóng và bấm "Soạn mới" để thêm part đầu tiên.`
		: prompts.length === 0
			? "Chưa có đề nào trong ngân hàng. Hãy tạo bài tập trước rồi quay lại đây."
			: "Không có đề nào khớp. Thử từ khóa khác hoặc chọn kỹ năng khác.";

	return (
		<Modal open={open} onClose={onClose} title={`Chọn part — ${slotLabel}`}>
			{usedIn && prompts.length > 0 && (
				<div className="flex flex-col gap-3">
					<Field label="Tìm đề">
						<Input
							type="search"
							value={query}
							placeholder="Tên đề, dạng bài hoặc nguồn…"
							onChange={(event) => setQuery(event.target.value)}
						/>
					</Field>
					<ChipFilter
						ariaLabel="Kỹ năng"
						options={[ALL_SKILLS, ...SKILLS.map(({ name }) => name)]}
						value={skillName}
						onChange={setSkillName}
					/>
				</div>
			)}
			<div className="flex max-h-[60vh] flex-col gap-2 overflow-y-auto">
				{shown.length === 0 ? (
					<p role="status" className="text-muted-foreground text-sm">
						{emptyText}
					</p>
				) : (
					shown.map((prompt) => {
						const own = usedIn ? promptSkillPartType(prompt) : { skill, part };
						const typeLabel =
							selectedTypeOf(own.skill, own.part, prompt.type ?? prompt.genre)
								?.label ?? "Chưa chọn dạng";
						const questionCount = (prompt.questions ?? []).length;
						const usedBy = usedIn?.get(prompt.id);
						const blockedReason = usedBy
							? `Đã dùng ở ${usedBy}.`
							: sharedBankOnly && isPrivateContent(prompt)
								? PRIVATE_BLOCKED
								: undefined;
						const details = usedIn
							? [
									skillOf(own.skill).name,
									typeLabel,
									questionCount > 0 && `${questionCount} câu`,
									prompt.writing && "kèm Writing",
									prompt.source,
								]
							: [typeLabel, `${questionCount} câu`, prompt.source];
						return (
							<button
								key={prompt.id}
								type="button"
								disabled={blockedReason !== undefined}
								className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-input bg-transparent px-3 py-2 text-left transition-colors enabled:hover:text-primary disabled:cursor-not-allowed disabled:bg-muted/50 disabled:text-muted-foreground"
								onClick={() => onPick(prompt.id)}
							>
								<span className="flex flex-col">
									<strong className="text-sm">{prompt.title}</strong>
									<span className="text-muted-foreground text-xs">
										{details.filter(Boolean).join(" · ")}
									</span>
									{blockedReason && (
										<span className="text-xs">{blockedReason}</span>
									)}
								</span>
								<Badge variant={prompt.status === "ready" ? "success" : "warn"}>
									{prompt.status === "ready" ? "Sẵn sàng" : "Bản nháp"}
								</Badge>
							</button>
						);
					})
				)}
				{hiddenCount > 0 && (
					<p className="py-1 text-muted-foreground text-xs">
						Còn {hiddenCount} đề khác. Gõ thêm từ khóa để thu hẹp.
					</p>
				)}
			</div>
		</Modal>
	);
}
