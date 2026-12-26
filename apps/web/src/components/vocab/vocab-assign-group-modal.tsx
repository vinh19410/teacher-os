import { Link } from "@tanstack/react-router";
import { CheckCircle2, ExternalLink } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { useData } from "@/lib/data-store";
import {
	isVocabDeckOversized,
	MAX_VOCAB_CLONE_STATEMENTS_PER_BATCH,
	splitVocabCloneBatches,
} from "./vocab-clone-batches";
import {
	buildTargetVocabDeckProvenance,
	isVocabDeckAlreadyInTarget,
	pickDefaultGroupSourceKey,
	resolveGroupSourceBuckets,
} from "./vocab-deck-folders";

export interface VocabAssignGroupToClassModalProps {
	open: boolean;
	onClose: () => void;
	group: { id: string; name: string } | null;
	initialSource?: string | null;
}

interface ConfirmedAssignResult {
	classId: string;
	className: string;
	added: number;
	skipped: number;
}

/**
 * Modal for assigning a whole teacher vocabulary group from one selected
 * source bucket into a target class, preserving group structure and skipping
 * duplicates via canonical provenance checks.
 */
export function VocabAssignGroupToClassModal({
	open,
	onClose,
	group,
	initialSource = null,
}: VocabAssignGroupToClassModalProps) {
	const { data, dispatch, refresh } = useData();
	const isModalOpen = open && group !== null;

	const [selectedSourceKey, setSelectedSourceKey] = useState("");
	const [selectedClassId, setSelectedClassId] = useState("");
	const [submitting, setSubmitting] = useState(false);
	const [batchProgress, setBatchProgress] = useState<{
		done: number;
		total: number;
	} | null>(null);
	const [formError, setFormError] = useState<string | null>(null);
	const [confirmedResult, setConfirmedResult] =
		useState<ConfirmedAssignResult | null>(null);

	const wasOpenRef = useRef(false);

	const classesById = useMemo(
		() => new Map((data.classes ?? []).map((cls) => [cls.id, cls])),
		[data.classes],
	);

	const decksInGroup = useMemo(() => {
		if (!group) return [];
		return (data.vocabDecks ?? []).filter((d) => d.groupId === group.id);
	}, [data.vocabDecks, group]);

	const sourceBuckets = useMemo(
		() => resolveGroupSourceBuckets(decksInGroup, classesById),
		[decksInGroup, classesById],
	);

	const defaultSourceKey = useMemo(
		() => pickDefaultGroupSourceKey(sourceBuckets, initialSource),
		[sourceBuckets, initialSource],
	);

	const effectiveSourceKey =
		selectedSourceKey && sourceBuckets.some((b) => b.key === selectedSourceKey)
			? selectedSourceKey
			: defaultSourceKey;

	const activeBucket = useMemo(
		() =>
			sourceBuckets.find((b) => b.key === effectiveSourceKey) ??
			sourceBuckets[0] ??
			null,
		[sourceBuckets, effectiveSourceKey],
	);

	const targetClasses = useMemo(() => {
		const sourceClassId = activeBucket?.sourceClassId ?? null;
		return (data.classes ?? [])
			.filter(
				(cls) =>
					(cls.status === "active" || cls.status === "paused") &&
					cls.id !== sourceClassId,
			)
			.sort((a, b) => {
				const activeDiff =
					Number(a.status !== "active") - Number(b.status !== "active");
				if (activeDiff !== 0) return activeDiff;
				return a.name.localeCompare(b.name, "vi");
			});
	}, [data.classes, activeBucket?.sourceClassId]);

	const effectiveTargetClassId = targetClasses.some(
		(cls) => cls.id === selectedClassId,
	)
		? selectedClassId
		: (targetClasses[0]?.id ?? "");

	useEffect(() => {
		const justOpened = isModalOpen && !wasOpenRef.current;
		wasOpenRef.current = isModalOpen;
		if (!justOpened) return;
		setSelectedSourceKey(defaultSourceKey);
		setSelectedClassId("");
		setBatchProgress(null);
		setFormError(null);
		setConfirmedResult(null);
	}, [isModalOpen, defaultSourceKey]);

	useEffect(() => {
		if (!isModalOpen || confirmedResult) return;
		if (
			selectedClassId &&
			targetClasses.some((cls) => cls.id === selectedClassId)
		) {
			return;
		}
		setSelectedClassId(targetClasses[0]?.id ?? "");
	}, [isModalOpen, confirmedResult, selectedClassId, targetClasses]);

	const targetProvenance = useMemo(() => {
		if (!effectiveTargetClassId) {
			return buildTargetVocabDeckProvenance([]);
		}
		const targetDecks = (data.vocabDecks ?? []).filter(
			(d) => d.classId === effectiveTargetClassId,
		);
		return buildTargetVocabDeckProvenance(targetDecks);
	}, [data.vocabDecks, effectiveTargetClassId]);

	const preview = useMemo(() => {
		const sourceDecks = activeBucket?.decks ?? [];
		const alreadyInTarget: typeof sourceDecks = [];
		const oversized: typeof sourceDecks = [];
		const toAssign: typeof sourceDecks = [];

		for (const deck of sourceDecks) {
			if (
				effectiveTargetClassId &&
				isVocabDeckAlreadyInTarget(
					deck,
					effectiveTargetClassId,
					targetProvenance,
				)
			) {
				alreadyInTarget.push(deck);
				continue;
			}
			if (isVocabDeckOversized(deck.wordCount)) {
				oversized.push(deck);
				continue;
			}
			toAssign.push(deck);
		}

		const { batches } = splitVocabCloneBatches(
			toAssign.map((d) => ({ id: d.id, wordCount: d.wordCount })),
		);

		return {
			sourceDecks,
			alreadyInTarget,
			alreadyInTargetIds: new Set(alreadyInTarget.map((d) => d.id)),
			oversized,
			toAssign,
			batches,
		};
	}, [activeBucket?.decks, effectiveTargetClassId, targetProvenance]);

	function handleRequestClose() {
		if (submitting) return;
		onClose();
	}

	async function handleAssign() {
		if (
			submitting ||
			!activeBucket ||
			!effectiveTargetClassId ||
			preview.batches.length === 0
		) {
			return;
		}
		setSubmitting(true);
		setFormError(null);
		setBatchProgress({ done: 0, total: preview.batches.length });

		let doneBatches = 0;
		let addedCount = 0;
		let skippedCount = 0;
		let hadUnknownOutcome = false;
		let failureMessage: string | null = null;

		for (const [idx, batch] of preview.batches.entries()) {
			const res = await dispatch(
				{
					type: "clone-vocab-teacher-decks",
					payload: {
						classId: effectiveTargetClassId,
						deckIds: batch.deckIds,
						skipDuplicates: true,
					},
				},
				{ skipRefresh: true },
			);

			if (res.kind !== "committed" && res.kind !== "refreshed") {
				if (res.kind === "outcome-unknown") {
					hadUnknownOutcome = true;
					failureMessage =
						"Kết nối bị gián đoạn khi gán nhóm từ vựng. Hệ thống đã đồng bộ lại danh sách — vui lòng kiểm tra trước khi thử lại.";
				} else {
					const errDetail =
						res.reason ??
						(res.error instanceof Error && res.error.message
							? res.error.message
							: typeof res.error === "string" && res.error
								? res.error
								: `mã ${res.status}`);
					failureMessage =
						doneBatches > 0
							? `Đã gán ${addedCount} bộ từ, nhưng lượt ${idx + 1}/${preview.batches.length} gặp lỗi (${errDetail}).`
							: `Không thể gán nhóm từ vựng vào lớp (${errDetail}).`;
				}
				break;
			}

			doneBatches += 1;
			addedCount += res.updated ?? batch.deckIds.length;
			skippedCount += res.skipped ?? 0;
			setBatchProgress({ done: doneBatches, total: preview.batches.length });
		}

		const refreshed =
			doneBatches > 0 || hadUnknownOutcome ? await refresh() : true;

		if (failureMessage) {
			setFormError(failureMessage);
			setSubmitting(false);
			setBatchProgress(null);
			return;
		}

		if (!refreshed) {
			const warnMsg =
				"Đã lưu nhưng chưa xác nhận danh sách — vui lòng tải lại trang.";
			toast.warning(warnMsg);
			setFormError(warnMsg);
			setSubmitting(false);
			setBatchProgress(null);
			return;
		}

		if (addedCount === 0 && skippedCount > 0) {
			toast.info(
				`Tất cả ${skippedCount} bộ từ trong nguồn đã chọn đều đã có trong lớp.`,
			);
			setSubmitting(false);
			setBatchProgress(null);
			onClose();
			return;
		}

		const targetClassName =
			targetClasses.find((cls) => cls.id === effectiveTargetClassId)?.name ??
			effectiveTargetClassId;
		toast.success(`Đã gán ${addedCount} bộ từ vào lớp ${targetClassName}.`);
		setConfirmedResult({
			classId: effectiveTargetClassId,
			className: targetClassName,
			added: addedCount,
			skipped: skippedCount,
		});
		setSubmitting(false);
		setBatchProgress(null);
	}

	return (
		<Modal
			open={isModalOpen}
			onClose={handleRequestClose}
			title="Gán nhóm từ vựng vào lớp"
			description={group ? `Nhóm: ${group.name}` : undefined}
			scrollableBody
		>
			<div data-testid="vocab-assign-group-modal" className="space-y-4">
				{confirmedResult ? (
					<div className="space-y-4">
						<div className="flex items-start gap-3 rounded-lg border border-success/40 bg-success/10 p-4 text-success">
							<CheckCircle2 className="mt-0.5 size-5 shrink-0" />
							<div className="space-y-1 text-sm">
								<p className="font-medium">
									Đã gán {confirmedResult.added} bộ từ vào lớp{" "}
									{confirmedResult.className}.
								</p>
								{confirmedResult.skipped > 0 && (
									<p className="text-xs opacity-90">
										Đã bỏ qua {confirmedResult.skipped} bộ từ có sẵn trong lớp.
									</p>
								)}
							</div>
						</div>
						<div className="flex flex-wrap justify-end gap-2">
							<Button
								type="button"
								variant="outline"
								onClick={handleRequestClose}
							>
								Đóng
							</Button>
							<Link
								to="/classes/$classId"
								params={{ classId: confirmedResult.classId }}
								search={{ tab: "vocab" }}
								data-testid="vocab-assign-group-confirm-link"
								onClick={handleRequestClose}
								className={buttonVariants({ variant: "default" })}
							>
								Mở trang lớp học
								<ExternalLink className="size-4" />
							</Link>
						</div>
					</div>
				) : !activeBucket ? (
					<div className="space-y-4">
						<p className="text-muted-foreground text-sm">
							Nhóm này chưa có bộ từ nào để gán vào lớp.
						</p>
						<div className="flex justify-end">
							<Button
								type="button"
								variant="outline"
								onClick={handleRequestClose}
							>
								Đóng
							</Button>
						</div>
					</div>
				) : (
					<>
						{sourceBuckets.length === 1 ? (
							<div
								data-testid="vocab-assign-group-source-summary"
								className="rounded-md border border-border bg-muted/40 px-3 py-2 text-muted-foreground text-xs"
							>
								Nguồn:{" "}
								<strong className="text-foreground">
									{activeBucket.label}
								</strong>{" "}
								({activeBucket.decks.length} bộ từ)
							</div>
						) : (
							<Field
								label="Chọn nguồn bộ từ"
								htmlFor="vocab-assign-group-source-select"
							>
								<Select
									id="vocab-assign-group-source-select"
									data-testid="vocab-assign-group-source"
									value={activeBucket.key}
									disabled={submitting}
									onChange={(e) => {
										setSelectedSourceKey(e.target.value);
										setFormError(null);
									}}
								>
									{sourceBuckets.map((bucket) => (
										<option key={bucket.key} value={bucket.key}>
											{bucket.label} ({bucket.decks.length} bộ)
										</option>
									))}
								</Select>
							</Field>
						)}

						{targetClasses.length === 0 ? (
							<div
								data-testid="vocab-assign-group-empty-classes"
								className="space-y-4 rounded-lg border border-border bg-muted/30 p-4"
							>
								<p className="text-muted-foreground text-sm">
									Chưa có lớp học đích khả dụng để gán nhóm này.
								</p>
								<div className="flex flex-wrap justify-end gap-2">
									<Button
										type="button"
										variant="outline"
										onClick={handleRequestClose}
									>
										Đóng
									</Button>
									<Link
										to="/classes"
										onClick={handleRequestClose}
										className={buttonVariants({ variant: "default" })}
									>
										Quản lý lớp học
									</Link>
								</div>
							</div>
						) : (
							<>
								<Field
									label="Chọn lớp học đích"
									required
									htmlFor="vocab-assign-group-class-select"
								>
									<Select
										id="vocab-assign-group-class-select"
										data-testid="vocab-assign-group-class"
										value={effectiveTargetClassId}
										disabled={submitting}
										onChange={(e) => {
											setSelectedClassId(e.target.value);
											setFormError(null);
										}}
									>
										{targetClasses.map((cls) => (
											<option key={cls.id} value={cls.id}>
												{cls.status === "paused"
													? `${cls.name} (Tạm dừng)`
													: cls.name}
											</option>
										))}
									</Select>
								</Field>

								<div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3">
									<div className="flex flex-wrap items-center justify-between gap-2 text-xs">
										<span className="font-medium text-foreground">
											Sẽ gán {preview.toAssign.length} bộ từ mới
											{preview.batches.length > 1
												? ` (${preview.batches.length} lượt tự động)`
												: ""}
										</span>
										{preview.alreadyInTarget.length > 0 && (
											<span className="text-muted-foreground">
												Bỏ qua {preview.alreadyInTarget.length} bộ đã có
											</span>
										)}
									</div>

									{preview.oversized.length > 0 && (
										<p className="rounded-md border border-warn/60 bg-warn-soft px-2.5 py-1.5 text-foreground text-xs">
											Có {preview.oversized.length} bộ đạt từ{" "}
											{MAX_VOCAB_CLONE_STATEMENTS_PER_BATCH} từ trở lên nên sẽ
											được bỏ qua khi gán tự động.
										</p>
									)}

									<ul className="max-h-52 space-y-1.5 overflow-y-auto pr-1">
										{preview.sourceDecks.map((deck) => {
											const isAlready = preview.alreadyInTargetIds.has(deck.id);
											const isOversized =
												!isAlready && isVocabDeckOversized(deck.wordCount);
											return (
												<li
													key={deck.id}
													className="flex min-w-0 items-center justify-between gap-2 rounded-md border border-border bg-background px-2.5 py-1.5 text-xs"
												>
													<span className="min-w-0 truncate text-foreground">
														{deck.title}
													</span>
													<div className="flex shrink-0 items-center gap-1.5">
														<span className="text-muted-foreground tabular-nums">
															{deck.wordCount} từ
														</span>
														{isAlready ? (
															<span className="inline-flex items-center rounded-md border border-border bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
																Đã có trong lớp
															</span>
														) : isOversized ? (
															<span className="inline-flex items-center rounded-md border border-warn/60 bg-warn-soft px-1.5 py-0.5 text-[11px] text-foreground">
																Vượt {MAX_VOCAB_CLONE_STATEMENTS_PER_BATCH - 1}{" "}
																từ/bộ
															</span>
														) : null}
													</div>
												</li>
											);
										})}
									</ul>
								</div>

								{formError && (
									<div
										role="alert"
										data-testid="vocab-assign-group-error"
										className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-destructive text-xs"
									>
										{formError}
									</div>
								)}

								<div className="flex flex-wrap items-center justify-end gap-2">
									<Button
										type="button"
										variant="outline"
										disabled={submitting}
										onClick={handleRequestClose}
									>
										Huỷ
									</Button>
									<Button
										type="button"
										data-testid="vocab-assign-group-submit"
										disabled={
											submitting ||
											preview.toAssign.length === 0 ||
											!effectiveTargetClassId
										}
										onClick={() => void handleAssign()}
									>
										{submitting
											? batchProgress
												? `Đang gán (${batchProgress.done}/${batchProgress.total})…`
												: "Đang gán…"
											: `Gán ${preview.toAssign.length} bộ từ`}
									</Button>
								</div>
							</>
						)}
					</>
				)}
			</div>
		</Modal>
	);
}
