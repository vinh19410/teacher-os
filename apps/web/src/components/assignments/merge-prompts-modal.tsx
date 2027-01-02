import { useQueryClient } from "@tanstack/react-query";
import type { KernelSnapshot } from "@teacher-os/api/contracts";
import { ArrowDown, ArrowUp, Loader2, Merge } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { KernelSubmitNotice } from "@/components/modals/kernel-submit-notice";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { useIsClassScoped } from "@/lib/class-scope";
import { cn } from "@/lib/cn";
import { isPrivateContent, mergedClassId } from "@/lib/content-ownership";
import type { AssignmentPrompt } from "@/lib/mock-data";
import { kernelQueryKey } from "@/lib/repos/kernel";
import { useKernelFormSubmit } from "@/lib/use-kernel-form-submit";
import { promptSkillPartType } from "./assignment-bank-helpers";
import { partOf, selectedTypeOf } from "./assignment-presets";
import {
	buildMergedPromptPayload,
	defaultPassageId,
	findMergeCandidates,
	hasSamePassage,
	type MergedGroup,
	passageWordDiff,
	promptFromMergedPayload,
	sharesQuestions,
	suggestMergedTitle,
} from "./merge-prompts";
import { PromptStudentPaper } from "./prompt-student-paper";

export interface MergePromptsModalProps {
	/** Bài mà giáo viên bấm «Gộp bài»; luôn nằm trong bài gộp. */
	prompt: AssignmentPrompt;
	prompts: readonly AssignmentPrompt[];
	classes: readonly { id: string }[];
	classCountOf: (promptId: string) => number;
	currentClassId?: string;
	onClose: () => void;
	/** `null` khi đã tải lại dữ liệu nhưng không biết bài gộp có được tạo không. */
	onMerged: (promptId: string | null) => void;
}

const titleOf = (prompt: AssignmentPrompt) =>
	prompt.title.trim() || "Chưa đặt tên đề";

const rangeLabel = ({ start, end }: { start: number; end: number }) =>
	start === end ? `Câu ${start}` : `Câu ${start}–${end}`;

function groupRange(groups: readonly MergedGroup[], promptId: string) {
	const own = groups.filter((group) => group.promptId === promptId);
	const first = own[0];
	const last = own[own.length - 1];
	return first && last
		? rangeLabel({ start: first.start, end: last.end })
		: null;
}

function typeSummary(prompt: AssignmentPrompt): string {
	const { skill, part, type } = promptSkillPartType(prompt);
	const label = selectedTypeOf(skill, part, type)?.label;
	return [partOf(skill, part).label, label].filter(Boolean).join(" · ");
}

export function MergePromptsModal({
	prompt,
	prompts,
	classes,
	classCountOf,
	currentClassId,
	onClose,
	onMerged,
}: MergePromptsModalProps) {
	const queryClient = useQueryClient();
	const submit = useKernelFormSubmit();
	const isClassScoped = useIsClassScoped();

	// Chụp lại lúc mở: dữ liệu tải lại giữa chừng không được đổi danh sách đang
	// chọn dưới tay giáo viên.
	const [candidates] = useState(() =>
		findMergeCandidates(prompt, prompts).map((candidate) => {
			const pair = buildMergedPromptPayload({
				prompts: [prompt, candidate.prompt],
				title: titleOf(prompt),
			});
			return { ...candidate, blocked: pair.ok ? null : pair.error };
		}),
	);
	const [order, setOrder] = useState<string[]>(() => {
		// Chỉ chọn sẵn khi không thể nhầm: đúng một bài cùng bài đọc và chưa có
		// câu nào chung (bài gộp trước đó thì có).
		const fresh = candidates.filter(
			(item) =>
				item.match === "same" &&
				!item.blocked &&
				!sharesQuestions(prompt, item.prompt),
		);
		return fresh.length === 1 && fresh[0]
			? [prompt.id, fresh[0].prompt.id]
			: [prompt.id];
	});
	const [titleInput, setTitleInput] = useState<string | null>(null);
	const [passageInput, setPassageInput] = useState<string | null>(null);
	const [showPreview, setShowPreview] = useState(false);
	const [moveMessage, setMoveMessage] = useState("");

	const byId = useMemo(
		() =>
			new Map(
				[prompt, ...candidates.map((item) => item.prompt)].map((item) => [
					item.id,
					item,
				]),
			),
		[prompt, candidates],
	);
	const selected = useMemo(
		() => order.flatMap((id) => byId.get(id) ?? []),
		[order, byId],
	);
	const title = titleInput ?? suggestMergedTitle(selected);
	const passageId =
		passageInput && order.includes(passageInput)
			? passageInput
			: defaultPassageId(selected);
	const passageSource = passageId ? byId.get(passageId) : undefined;
	const passageDiffs = useMemo(
		() =>
			passageSource
				? selected.flatMap((other) => {
						return hasSamePassage(passageSource, other)
							? []
							: [{ other, ...passageWordDiff(passageSource, other) }];
					})
				: [],
		[selected, passageSource],
	);
	const result = useMemo(
		() =>
			buildMergedPromptPayload({
				prompts: selected,
				title,
				passageFrom: passageId,
			}),
		[selected, title, passageId],
	);

	const classId = mergedClassId(classes, selected, currentClassId);
	const hasPrivate = selected.some(isPrivateContent);
	const visibilityNotice = !hasPrivate
		? null
		: !isClassScoped
			? "Có bài riêng của giáo viên trong danh sách. Bài gộp sẽ nằm trong kho chung của trung tâm."
			: classId === undefined
				? "Bài gộp chỉ mình bạn thấy, vì có bài riêng không thuộc cùng một lớp bạn đang dạy."
				: null;
	const notices = [
		...(result.ok ? result.notices : []),
		...(visibilityNotice ? [visibilityNotice] : []),
	];

	// Hàng vừa dời giữ focus; nút đã hết chỗ dời thì chuyển sang nút còn lại.
	const moveRefs = useRef(new Map<string, HTMLButtonElement | null>());
	const pendingFocusRef = useRef<{ id: string; step: -1 | 1 } | null>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: chạy đúng sau khi thứ tự đổi
	useEffect(() => {
		const target = pendingFocusRef.current;
		if (!target) return;
		pendingFocusRef.current = null;
		const button = moveRefs.current.get(`${target.id}:${target.step}`);
		(button?.disabled
			? moveRefs.current.get(`${target.id}:${-target.step}`)
			: button
		)?.focus();
	}, [order]);

	function move(id: string, step: -1 | 1) {
		const from = order.indexOf(id);
		const to = from + step;
		if (from < 0 || to < 0 || to >= order.length) return;
		const next = order.filter((item) => item !== id);
		next.splice(to, 0, id);
		pendingFocusRef.current = { id, step };
		setOrder(next);
		const moved = byId.get(id);
		if (moved)
			setMoveMessage(`${titleOf(moved)}: vị trí ${to + 1} trên ${next.length}`);
	}

	function toggle(id: string) {
		setOrder((current) =>
			current.includes(id)
				? current.filter((item) => item !== id)
				: [...current, id],
		);
	}

	function requestClose() {
		if (!submit.saving) onClose();
	}

	const createdIdRef = useRef<string | null>(null);
	const sentPayloadRef = useRef<{ title: string; intro: string } | null>(null);
	async function handleSubmit() {
		if (!result.ok) return;
		createdIdRef.current = null;
		sentPayloadRef.current = result.payload;
		const res = await submit.run({
			type: "create-assignment-prompt",
			payload: isClassScoped ? { ...result.payload, classId } : result.payload,
		});
		if (res?.kind === "refreshed") {
			toast.success("Đã tạo bài gộp ở dạng bản nháp");
			onMerged(res.id ?? null);
		} else if (res?.kind === "committed") {
			createdIdRef.current = res.id ?? null;
		}
	}

	async function handleReconcile() {
		if (!(await submit.reconcile())) return;
		if (createdIdRef.current) {
			toast.success("Đã tạo bài gộp ở dạng bản nháp");
			onMerged(createdIdRef.current);
			return;
		}
		// Không rõ lần trước đã ghi chưa: tìm đúng bài vừa dựng trong dữ liệu mới.
		const known = new Set(prompts.map((item) => item.id));
		const fresh = queryClient.getQueryData<KernelSnapshot>(kernelQueryKey);
		const sent = sentPayloadRef.current;
		const created = sent
			? fresh?.assignmentPrompts.find(
					(item) =>
						!known.has(item.id) &&
						item.title === sent.title &&
						item.intro === sent.intro,
				)
			: undefined;
		if (created) {
			toast.success("Đã tạo bài gộp ở dạng bản nháp");
			onMerged(created.id);
			return;
		}
		submit.setError("Bài gộp chưa có trong ngân hàng. Bạn có thể bấm tạo lại.");
	}

	// Đang lưu hoặc chưa rõ kết quả: đổi lựa chọn lúc này sẽ lệch với bài đã gửi.
	const locked = submit.saving || submit.submitBlocked;
	const rows = [
		...selected,
		...candidates
			.map((item) => item.prompt)
			.filter((item) => !order.includes(item.id)),
	];
	const candidateById = new Map(
		candidates.map((item) => [item.prompt.id, item]),
	);
	const merged = result.ok
		? promptFromMergedPayload(result.payload, prompt)
		: null;

	return (
		<Modal
			open
			onClose={requestClose}
			title="Gộp bài cùng bài đọc"
			description="Tạo một bản nháp mới có một bài đọc và nhiều nhóm câu hỏi. Bài gốc và bài đã giao giữ nguyên."
			size="lg"
			scrollableBody
			footer={
				<>
					<Button
						type="button"
						variant="outline"
						onClick={requestClose}
						disabled={submit.saving}
					>
						Hủy
					</Button>
					<Button
						type="button"
						onClick={() => void handleSubmit()}
						disabled={!result.ok || locked}
					>
						{submit.saving ? (
							<Loader2 aria-hidden="true" className="size-4 animate-spin" />
						) : (
							<Merge aria-hidden="true" className="size-4" />
						)}
						{submit.saving ? "Đang tạo…" : "Tạo bài gộp"}
					</Button>
				</>
			}
		>
			{candidates.length === 0 ? (
				<p className="text-muted-foreground text-sm">
					Chưa có bài Reading nào khác dùng bài đọc này. Hãy tạo bài cho nhóm
					câu hỏi còn lại với đúng bài đọc này, rồi quay lại để gộp.
				</p>
			) : (
				<>
					<fieldset className="m-0 grid gap-2 border-0 p-0">
						<legend className="mb-2 font-medium text-sm">
							Chọn bài và sắp thứ tự nhóm câu
						</legend>
						<ul className="grid gap-2">
							{rows.map((item) => {
								const position = order.indexOf(item.id);
								const isSelected = position >= 0;
								const candidate = candidateById.get(item.id);
								const blocked = candidate?.blocked ?? null;
								const range =
									isSelected && result.ok
										? groupRange(result.groups, item.id)
										: null;
								const classCount = classCountOf(item.id);
								return (
									<li
										key={item.id}
										className={cn(
											"flex flex-col gap-2 rounded-md border border-border p-3 sm:flex-row sm:items-start sm:gap-3",
											isSelected && "border-primary bg-muted",
										)}
									>
										<label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3">
											<input
												type="checkbox"
												className="mt-1 size-4 shrink-0 accent-primary"
												checked={isSelected}
												disabled={
													locked ||
													item.id === prompt.id ||
													(Boolean(blocked) && !isSelected)
												}
												onChange={() => toggle(item.id)}
											/>
											<span className="grid min-w-0 gap-0.5">
												<span className="break-words font-medium text-sm">
													{titleOf(item)}
												</span>
												<span className="text-muted-foreground text-xs">
													{[
														typeSummary(item),
														`${item.questions?.length ?? 0} câu`,
														item.status === "draft" ? "Bản nháp" : null,
														classCount > 0 ? `đã giao ${classCount} lớp` : null,
														candidate?.match === "similar"
															? "bài đọc khác vài từ"
															: null,
													]
														.filter(Boolean)
														.join(" · ")}
												</span>
												{blocked && !isSelected && (
													<span className="text-muted-foreground text-xs">
														Chưa gộp được: {blocked}
													</span>
												)}
											</span>
										</label>
										{isSelected && order.length > 1 && (
											<div className="flex shrink-0 items-center justify-end gap-1">
												{range && (
													<span className="mr-1 whitespace-nowrap font-mono text-xs tabular-nums">
														{range}
													</span>
												)}
												{([-1, 1] as const).map((step) => (
													<Button
														key={step}
														ref={(element) => {
															moveRefs.current.set(
																`${item.id}:${step}`,
																element,
															);
														}}
														type="button"
														variant="ghost"
														size="icon"
														aria-label={`Đưa ${titleOf(item)} ${step < 0 ? "lên" : "xuống"}`}
														disabled={
															locked ||
															(step < 0
																? position === 0
																: position === order.length - 1)
														}
														onClick={() => move(item.id, step)}
													>
														{step < 0 ? (
															<ArrowUp aria-hidden="true" className="size-4" />
														) : (
															<ArrowDown
																aria-hidden="true"
																className="size-4"
															/>
														)}
													</Button>
												))}
											</div>
										)}
									</li>
								);
							})}
						</ul>
						<p aria-live="polite" className="sr-only">
							{moveMessage}
						</p>
					</fieldset>

					<Field label="Tên bài gộp">
						<Input
							value={title}
							maxLength={200}
							disabled={locked}
							onChange={(event) => setTitleInput(event.target.value)}
						/>
					</Field>

					{passageSource && passageDiffs.length > 0 && (
						<div className="grid gap-2">
							<Field
								label="Dùng bài đọc của"
								help="Các bài đọc không giống hệt nhau. Chọn bản có đủ nhãn đoạn và nội dung mà câu hỏi nhắc tới."
							>
								<Select
									value={passageSource.id}
									disabled={locked}
									onChange={(event) => setPassageInput(event.target.value)}
								>
									{selected.map((item) => (
										<option key={item.id} value={item.id}>
											{titleOf(item)}
										</option>
									))}
								</Select>
							</Field>
							{passageDiffs.map(({ other, onlyFirst, onlySecond }) => (
								<p
									key={other.id}
									className="break-words text-muted-foreground text-xs"
								>
									So với “{titleOf(other)}”:{" "}
									{[
										onlyFirst.length > 0 &&
											`bản này có thêm “${onlyFirst.join(", ")}”`,
										onlySecond.length > 0 &&
											`bản này thiếu “${onlySecond.join(", ")}”`,
									]
										.filter(Boolean)
										.join("; ") || "các đoạn xếp khác thứ tự"}
									.
								</p>
							))}
						</div>
					)}

					{order.length > 1 && !result.ok && (
						<p role="alert" className="text-destructive text-sm">
							{result.error}
						</p>
					)}
					{notices.length > 0 && (
						<ul className="grid gap-1 text-muted-foreground text-xs">
							{notices.map((notice) => (
								<li key={notice}>{notice}</li>
							))}
						</ul>
					)}

					{merged && (
						<div className="grid gap-3">
							<Button
								type="button"
								variant="outline"
								className="justify-self-start"
								aria-expanded={showPreview}
								onClick={() => setShowPreview((shown) => !shown)}
							>
								{showPreview ? "Ẩn bản xem trước" : "Xem trước bài gộp"}
							</Button>
							{showPreview && (
								<section
									aria-label="Xem trước bài gộp"
									className="rounded-md border border-border p-4"
								>
									<PromptStudentPaper prompt={merged} />
								</section>
							)}
						</div>
					)}
				</>
			)}

			{submit.error && (
				<p role="alert" className="text-destructive text-sm">
					{submit.error}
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
