import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
	ASSIGNMENT_PROMPT_ERROR_CODES,
	ASSIGNMENT_TEST_OTHER_SLOTS,
	ASSIGNMENT_TEST_PRESETS,
	type AssignmentPromptUsage,
	type AssignmentSkill,
	type KernelSnapshot,
	optionBankKindFor,
} from "@teacher-os/api/contracts";
import { isCompleteOptionBank } from "@teacher-os/api/lib/option-bank";
import { AlertTriangle } from "lucide-react";
import { useId, useRef, useState } from "react";
import { toast } from "sonner";
import { fmtDue } from "@/components/assignments/assignment-status";
import { KernelSubmitNotice } from "@/components/modals/kernel-submit-notice";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { isHttpError } from "@/lib/kernel-load-state";
import type { AssignmentPrompt } from "@/lib/mock-data";
import { type KernelCommandPayload, kernelQueryKey } from "@/lib/repos/kernel";
import { promptUsageQueryOptions } from "@/lib/repos/prompt-usage";
import { useKernelFormSubmit } from "@/lib/use-kernel-form-submit";

export interface DeleteDraftPromptModalProps {
	prompt: AssignmentPrompt;
	/** Toàn bộ ngân hàng đề, dùng để chọn bài thay thế. */
	prompts: readonly AssignmentPrompt[];
	onClose: () => void;
	onDeleted: (promptId: string) => void;
	/** Giáo viên đứng lớp không xem được nơi dùng và không thay bài hàng loạt:
	 * chỉ xác nhận rồi xóa, máy chủ vẫn từ chối nếu bản nháp đang được dùng. */
	canReplaceInUse?: boolean;
}

interface UsageRow {
	key: string;
	title: string;
	detail: string;
	/** Lý do nơi này giữ bài cũ; null khi thay được. */
	lockedLabel: string | null;
	inProgressCount: number;
}

/** Phần của bộ đề tự do nhận mọi đề và không có nhãn cố định. */
const isFreePart = (part: string) => ASSIGNMENT_TEST_OTHER_SLOTS.includes(part);

function toUsageRows(usage: AssignmentPromptUsage, skill: string): UsageRow[] {
	const slots = ASSIGNMENT_TEST_PRESETS[skill as AssignmentSkill]?.slots ?? [];
	return [
		...usage.classAssignments.map((row) => ({
			key: row.id,
			title: `Lớp ${row.className}`,
			detail: [
				row.studyPackTitle && `Self Study Plan ${row.studyPackTitle}`,
				row.sessionDate && `Buổi ${fmtDue(row.sessionDate)}`,
				`Hạn ${fmtDue(row.due)}`,
			]
				.filter(Boolean)
				.join(" · "),
			lockedLabel: row.locked ? "Đã có bài nộp, giữ bài cũ" : null,
			inProgressCount: row.locked ? 0 : row.inProgressCount,
		})),
		...usage.tests.map((row) => ({
			key: row.id,
			title: row.title,
			detail: isFreePart(row.part)
				? "Bộ đề thi"
				: `Bộ đề thi · ${slots.find((slot) => slot.part === row.part)?.label ?? row.part}`,
			lockedLabel: row.locked ? "Đã có lượt làm, giữ bài cũ" : null,
			inProgressCount: 0,
		})),
		...usage.studyPacks.map((row) => ({
			key: row.id,
			title: row.title ?? "Bộ của trung tâm khác",
			detail: `Self Study Plan · Ngày ${row.dayIndex}`,
			lockedLabel: null,
			inProgressCount: 0,
		})),
	];
}

function hasUsableOptionBank(candidate: AssignmentPrompt): boolean {
	const bankInput = {
		skill: candidate.skill ?? "writing",
		type: candidate.type ?? "",
		questions: candidate.questions ?? [],
		optionBank: candidate.optionBank ?? [],
	};
	const kind = optionBankKindFor(
		bankInput.skill,
		bankInput.type,
		bankInput.questions.map((question) => question.type),
	);
	return !kind || isCompleteOptionBank(bankInput);
}

/** Cùng luật với server: mọi nơi sẽ được thay đều phải dùng được bài này. */
function isEligibleReplacement(
	candidate: AssignmentPrompt,
	prompt: AssignmentPrompt,
	usage: AssignmentPromptUsage,
): boolean {
	const presetTests = usage.tests.filter(
		(row) => !row.locked && !isFreePart(row.part),
	);
	const needsPlain =
		presetTests.length > 0 ||
		usage.studyPacks.length > 0 ||
		usage.classAssignments.some(
			(row) => !row.locked && row.studyPackTitle !== null,
		);
	return (
		candidate.id !== prompt.id &&
		candidate.status === "ready" &&
		!candidate.id.startsWith("demo-prompt:") &&
		(candidate.skill ?? "writing") === (prompt.skill ?? "writing") &&
		presetTests.every((row) => row.part === candidate.part) &&
		(!needsPlain || candidate.writing == null) &&
		hasUsableOptionBank(candidate)
	);
}

export function DeleteDraftPromptModal({
	prompt,
	prompts,
	onClose,
	onDeleted,
	canReplaceInUse = true,
}: DeleteDraftPromptModalProps) {
	const queryClient = useQueryClient();
	const submit = useKernelFormSubmit();
	const usageQuery = useQuery({
		...promptUsageQueryOptions(prompt.id),
		enabled: canReplaceInUse,
	});
	const [search, setSearch] = useState("");
	const [replacementId, setReplacementId] = useState("");
	const fieldId = useId();
	/** Kết quả đã ghi nhưng chưa tải lại được dữ liệu, để báo đúng sau khi tải. */
	const committedRef = useRef<KernelCommandPayload | null>(null);

	const usage = usageQuery.data;
	const rows = usage ? toUsageRows(usage, prompt.skill ?? "writing") : [];
	const inUse = rows.length > 0;
	const openCount = rows.filter((row) => row.lockedLabel === null).length;
	const canReplace = openCount > 0;
	const keepsDraft = openCount < rows.length;
	const inProgressCount = rows.reduce(
		(total, row) => total + row.inProgressCount,
		0,
	);

	const candidates = usage
		? prompts.filter((item) => isEligibleReplacement(item, prompt, usage))
		: [];
	const term = search.trim().toLowerCase();
	const visibleCandidates = candidates.filter((item) =>
		item.title.toLowerCase().includes(term),
	);
	// Chỉ nhận bài đang hiện trong danh sách, để không thay nhầm bài đã bị lọc.
	const replacement = visibleCandidates.find(
		(item) => item.id === replacementId,
	);

	function refetchUsage() {
		if (canReplaceInUse) void usageQuery.refetch();
	}

	function handleRequestClose() {
		if (submit.saving) return;
		onClose();
	}

	/** Self Study Plan có cache riêng, không nằm trong lần tải lại snapshot. */
	function refreshStudyPacks() {
		for (const key of [
			"study-packs",
			"study-pack-detail",
			"study-pack-item-detail",
		]) {
			void queryClient.invalidateQueries({ queryKey: [key] });
		}
	}

	async function handleDelete() {
		const res = await submit.run({
			type: "delete-assignment-prompt",
			promptId: prompt.id,
		});
		if (res?.kind === "refreshed") {
			toast.success("Đã xóa bản nháp");
			onDeleted(prompt.id);
		} else if (res?.kind === "definite-failure") {
			refetchUsage();
		}
	}

	function finishReplace(result: KernelCommandPayload) {
		const drafts = result.deletedDraftCount
			? ` ${result.deletedDraftCount} bản làm dở đã bị xóa.`
			: "";
		if (result.deleted) {
			toast.success(
				`Đã thay bài ở ${result.updated ?? 0} nơi và xóa bản nháp.${drafts}`,
			);
			onDeleted(prompt.id);
			return;
		}
		toast.success(
			`Đã thay bài ở ${result.updated ?? 0} nơi. Bản nháp được giữ vì còn ${result.skipped ?? 0} nơi đã có bài làm.${drafts}`,
		);
		onClose();
	}

	async function handleReplace() {
		if (!replacement) return;
		const res = await submit.run({
			type: "replace-assignment-prompt",
			promptId: prompt.id,
			payload: {
				replacementId: replacement.id,
				confirmedInProgressCount: inProgressCount,
			},
		});
		if (!res) return;
		if (res.kind === "definite-failure") {
			refetchUsage();
			return;
		}
		if (res.kind === "outcome-unknown") return;
		refreshStudyPacks();
		if (res.kind === "committed") {
			committedRef.current = res;
			return;
		}
		finishReplace(res);
	}

	async function handleReconcile() {
		const ok = await submit.reconcile();
		if (!ok) return;
		refreshStudyPacks();
		if (committedRef.current) {
			finishReplace(committedRef.current);
			return;
		}
		// Đọc snapshot vừa tải: props của lần render này vẫn là dữ liệu cũ.
		const fresh = queryClient.getQueryData<KernelSnapshot>(kernelQueryKey);
		if (fresh?.assignmentPrompts.some((item) => item.id === prompt.id)) {
			submit.setError(
				"Bản nháp vẫn còn trong ngân hàng đề. Hãy xem lại nơi đang dùng trước khi thử lại.",
			);
			refetchUsage();
			return;
		}
		toast.success("Đã đồng bộ dữ liệu ngân hàng đề");
		onDeleted(prompt.id);
	}

	const quotedTitle = `“${prompt.title}”`;
	const checkingUsage = canReplaceInUse && usageQuery.isPending;
	const description = checkingUsage
		? `${quotedTitle} sẽ bị xóa khỏi ngân hàng đề. Đang kiểm tra nơi đang dùng…`
		: !usage
			? `${quotedTitle} sẽ bị xóa khỏi ngân hàng đề.`
			: !inUse
				? `${quotedTitle} sẽ bị xóa khỏi ngân hàng đề. Bản nháp chưa giao cho lớp nào nên không ảnh hưởng học viên.`
				: !canReplace
					? `${quotedTitle} đang được dùng ở ${rows.length} nơi đã có bài làm của học viên, nên cần giữ lại.`
					: keepsDraft
						? `${quotedTitle} đang được dùng ở ${rows.length} nơi. Chọn bài khác thay vào ${openCount} nơi chưa có bài làm; bản nháp được giữ cho các nơi còn lại.`
						: `${quotedTitle} đang được dùng ở ${rows.length} nơi. Chọn bài khác thay vào để xóa bản nháp này.`;

	const failure = submit.failureError;
	// Danh sách nơi đang dùng đã nói rõ lý do, không lặp lại câu "không thể xóa".
	const errorMessage =
		inUse && failure?.code === ASSIGNMENT_PROMPT_ERROR_CODES.DELETE_REFERENCED
			? undefined
			: isHttpError(failure) && failure.status === 403
				? "Bạn không có quyền xóa hoặc thay thế bài tập."
				: submit.error;
	const busy = submit.saving || submit.submitBlocked;

	return (
		<Modal
			open
			onClose={handleRequestClose}
			title="Xóa bản nháp?"
			description={description}
			scrollableBody={inUse}
			footer={
				<div className="flex w-full flex-wrap items-center justify-end gap-2">
					<Button
						type="button"
						variant="outline"
						onClick={handleRequestClose}
						disabled={submit.saving}
					>
						{inUse && !canReplace ? "Đóng" : "Giữ lại"}
					</Button>
					{!inUse && (
						<Button
							type="button"
							variant="destructive"
							onClick={() => void handleDelete()}
							disabled={busy || checkingUsage}
						>
							{submit.saving ? "Đang xóa…" : "Xóa bản nháp"}
						</Button>
					)}
					{canReplace && (
						<Button
							type="button"
							variant="destructive"
							onClick={() => void handleReplace()}
							disabled={busy || usageQuery.isFetching || !replacement}
						>
							{submit.saving
								? "Đang thay thế…"
								: keepsDraft
									? `Thay thế ở ${openCount} nơi`
									: "Thay thế và xóa"}
						</Button>
					)}
				</div>
			}
		>
			{inUse && (
				<ul
					aria-label="Nơi đang dùng bản nháp"
					className="divide-y divide-border rounded-md border border-border"
				>
					{rows.map((row) => (
						<li
							key={row.key}
							className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2"
						>
							<div className="min-w-0">
								<p className="break-words font-medium text-sm">{row.title}</p>
								<p className="text-muted-foreground text-xs tabular-nums">
									{row.detail}
								</p>
							</div>
							{row.lockedLabel && (
								<Badge variant="muted">{row.lockedLabel}</Badge>
							)}
							{row.inProgressCount > 0 && (
								<Badge variant="warn">{row.inProgressCount} bản làm dở</Badge>
							)}
						</li>
					))}
				</ul>
			)}
			{canReplace && (
				<>
					{candidates.length === 0 ? (
						<p className="text-muted-foreground text-sm">
							Chưa có bài Sẵn sàng cùng kỹ năng và phần thi để thay thế.
						</p>
					) : (
						<div className="flex flex-col gap-3">
							{candidates.length > 3 && (
								<Field label="Tìm bài tập" htmlFor={`${fieldId}-search`}>
									<Input
										id={`${fieldId}-search`}
										type="search"
										value={search}
										onChange={(e) => setSearch(e.target.value)}
										placeholder="Lọc theo tên bài…"
									/>
								</Field>
							)}
							<Field label="Thay bằng" htmlFor={`${fieldId}-replacement`}>
								<Select
									id={`${fieldId}-replacement`}
									value={replacement?.id ?? ""}
									onChange={(e) => setReplacementId(e.target.value)}
									disabled={submit.saving}
								>
									<option value="">
										{visibleCandidates.length === 0
											? "Không có bài phù hợp"
											: "Chọn bài thay thế"}
									</option>
									{visibleCandidates.map((item) => (
										<option key={item.id} value={item.id}>
											{item.title}
										</option>
									))}
								</Select>
							</Field>
							{/* Ô chọn cắt tên dài; bài cũ và bài mới thường trùng phần đầu. */}
							{replacement && (
								<p className="break-words text-sm">
									Bài sẽ dùng:{" "}
									<span className="font-medium">{replacement.title}</span>
								</p>
							)}
						</div>
					)}
					<p className="text-muted-foreground text-sm">
						Cần bài khác?{" "}
						<Link
							to="/assignments/new"
							className="rounded-xs font-medium text-foreground underline underline-offset-4 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
						>
							Tạo bài tập mới
						</Link>{" "}
						rồi quay lại đây.
					</p>
					{inProgressCount > 0 && (
						<div
							role="note"
							className="flex items-start gap-2.5 rounded-md border border-warn/60 bg-warn-soft px-3 py-2.5 text-foreground text-xs leading-relaxed"
						>
							<AlertTriangle
								aria-hidden="true"
								className="mt-0.5 size-4 shrink-0 text-warn"
							/>
							<p>
								{inProgressCount} bản làm dở của học viên sẽ bị xóa vĩnh viễn
								khi thay bài. Học viên sẽ bắt đầu lại với bài mới.
							</p>
						</div>
					)}
					<p className="text-muted-foreground text-xs leading-relaxed">
						Hạn nộp, buổi học và danh sách học viên giữ nguyên. Học viên không
						nhận thông báo mới.
					</p>
				</>
			)}
			{errorMessage && (
				<p role="alert" className="font-medium text-destructive text-sm">
					{errorMessage}
				</p>
			)}
			{submit.notice && (
				<KernelSubmitNotice
					notice={submit.notice}
					onReconcile={() => void handleReconcile()}
					disabled={submit.saving}
				/>
			)}
		</Modal>
	);
}
