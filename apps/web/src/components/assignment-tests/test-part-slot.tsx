import { useId } from "react";
import { promptSkillPartType } from "@/components/assignments/assignment-bank-helpers";
import {
	selectedTypeOf,
	skillOf,
} from "@/components/assignments/assignment-presets";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { AssignmentPrompt } from "@/lib/mock-data";

/**
 * Một slot part của full-test builder (phase-03 Task 3.5). Slot LUÔN render
 * từ ASSIGNMENT_TEST_PRESETS (shell truyền vào) — không hard-code p1/p2/p3
 * ở đây để Listening 4 section / Writing 2 task / Speaking 3 part chỉ là
 * config. qStart đến từ computeTestRanges (shell tính) — slot không tự đánh
 * số.
 */
export function TestPartSlot({
	id,
	free = false,
	skill,
	part,
	label,
	prompt,
	qStart,
	count,
	busy,
	onPick,
	onCompose,
	onEdit,
	editLockedReason,
	onRemove,
	onRemoveSlot,
}: {
	id?: string;
	/** Phần của bộ đề tự do: chỉ chọn từ ngân hàng, kỹ năng theo đề đã chọn. */
	free?: boolean;
	skill: string;
	part: string;
	label: string;
	/** Prompt ngân hàng đang gán vào slot (null = trống). */
	prompt: AssignmentPrompt | null;
	/** Số câu bắt đầu từ computeTestRanges. */
	qStart: number;
	/** Số câu hỏi của prompt (questions length). */
	count: number;
	busy: boolean;
	onPick: () => void;
	onCompose: () => void;
	/** Vắng mặt khi đề thuộc kho chung mà người xem không được sửa. */
	onEdit?: () => void;
	/** Vì sao chưa sửa được đề này; nút Chỉnh sửa khi đó hiện mờ. */
	editLockedReason?: string;
	onRemove: () => void;
	/** Bỏ hẳn phần đang trống; vắng mặt khi không bỏ được. */
	onRemoveSlot?: () => void;
}) {
	const reasonId = useId();
	const hasQuestions = count > 0;
	if (!prompt) {
		return (
			<Card
				id={id}
				variant="white"
				className="flex flex-row flex-wrap items-center justify-between gap-3 border-dashed py-4"
			>
				<div className="flex items-start gap-3">
					{!free && (
						<span
							aria-hidden="true"
							className="font-semibold text-muted-foreground text-xl tabular-nums leading-[1.1]"
						>
							{qStart}
						</span>
					)}
					<div className="flex flex-col">
						<span className="text-muted-foreground text-xs">{label}</span>
						<span className="text-muted-foreground text-xs">
							{free
								? "Chưa có đề. Chọn một đề bất kỳ trong ngân hàng."
								: "Chưa gán part — chọn từ ngân hàng hoặc soạn mới."}
						</span>
					</div>
				</div>
				<div className="flex gap-2">
					<Button
						variant="secondary"
						size="sm"
						disabled={busy}
						onClick={onPick}
					>
						Chọn từ ngân hàng
					</Button>
					{!free && (
						<Button size="sm" disabled={busy} onClick={onCompose}>
							Soạn mới
						</Button>
					)}
					{onRemoveSlot && (
						<Button
							variant="ghost"
							size="sm"
							aria-label={`Bỏ ${label}`}
							disabled={busy}
							onClick={onRemoveSlot}
						>
							✕
						</Button>
					)}
				</div>
			</Card>
		);
	}
	const own = free ? promptSkillPartType(prompt) : { skill, part };
	const typeLabel =
		selectedTypeOf(own.skill, own.part, prompt.type ?? prompt.genre)?.label ??
		"Chưa chọn dạng";
	const last = qStart + count - 1;
	return (
		<Card id={id} variant="white" className="flex flex-col gap-2 py-4">
			<div className="flex flex-wrap items-start justify-between gap-2">
				<div className="flex min-w-0 items-start gap-3">
					{/* Số câu bắt đầu của slot — số thứ tự extrabold theo design */}
					{!free && (
						<span
							aria-hidden="true"
							className="font-semibold text-xl tabular-nums leading-[1.1]"
						>
							{qStart}
						</span>
					)}
					<div className="flex min-w-0 flex-col">
						<span className="text-muted-foreground text-xs">{label}</span>
						<strong className="text-sm">{prompt.title}</strong>
						<span className="text-muted-foreground text-xs">
							{free
								? [
										skillOf(own.skill).name,
										typeLabel,
										hasQuestions && `${count} câu`,
										prompt.writing && "kèm Writing",
									]
										.filter(Boolean)
										.join(" · ")
								: `${typeLabel} · Câu ${hasQuestions ? `${qStart}–${last}` : qStart} · ${count} câu`}
						</span>
					</div>
				</div>
				<Badge variant={prompt.status === "ready" ? "success" : "warn"}>
					{prompt.status === "ready" ? "Sẵn sàng" : "Bản nháp"}
				</Badge>
			</div>
			<div className="flex flex-wrap items-center justify-end gap-2">
				{editLockedReason && (
					<p
						id={reasonId}
						className="min-w-0 flex-1 basis-60 text-muted-foreground text-xs"
					>
						{editLockedReason}
					</p>
				)}
				{(onEdit || editLockedReason) && (
					<Button
						variant="secondary"
						size="sm"
						disabled={busy || editLockedReason !== undefined}
						aria-describedby={editLockedReason ? reasonId : undefined}
						onClick={onEdit}
					>
						Chỉnh sửa
					</Button>
				)}
				{/* Chỉ gỡ khỏi test — prompt vẫn nằm trong ngân hàng (không phá
				hủy dữ liệu → hover cam, không đỏ destructive). */}
				<Button
					variant="ghost"
					size="sm"
					aria-label={free ? `Gỡ đề khỏi ${label}` : "Gỡ khỏi test"}
					disabled={busy}
					onClick={onRemove}
				>
					✕
				</Button>
			</div>
		</Card>
	);
}
