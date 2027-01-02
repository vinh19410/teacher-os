import {
	type AdminFeedbackFormDetail,
	type AdminFeedbackRuleView,
	type AdminFeedbackTargetClassItem,
	type AdminFeedbackTargetOrgItem,
	buildFeedbackRuleUniquenessKey,
	FEEDBACK_LIMITS,
	FEEDBACK_RULE_CLASS_TYPES,
	type FeedbackRuleBatchScopeType,
	type FeedbackRuleClassType,
	type FeedbackTriggerType,
} from "@teacher-os/api/feedback-contracts";
import {
	useAdminFeedbackTargetClasses,
	useCreateAdminFeedbackRulesBatchMutation,
	useUpdateAdminFeedbackRuleMutation,
} from "@teacher-os/ui/components/feedback/feedback-api";
import {
	useFeedbackClient,
	useFeedbackWords,
} from "@teacher-os/ui/components/feedback/feedback-client";
import {
	CLASS_TYPE_LABELS,
	feedbackErrorMessage,
	useFocusTrap,
} from "@teacher-os/ui/components/feedback/feedback-ui-utils";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { Field, Input, Select } from "@teacher-os/ui/components/web-kit/field";
import { cn } from "@teacher-os/ui/lib/utils";
import { Check, Plus, Search, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

const QUICK_MILESTONES = [3, 10, 20, 30] as const;

export interface AutoTriggerRuleDialogProps {
	open: boolean;
	form: AdminFeedbackFormDetail;
	editingRule: AdminFeedbackRuleView | null;
	existingRules: AdminFeedbackRuleView[];
	orgs: AdminFeedbackTargetOrgItem[];
	onClose: () => void;
	onSuccess?: () => void;
}

export function AutoTriggerRuleDialog({
	open,
	form,
	editingRule,
	existingRules,
	orgs,
	onClose,
	onSuccess,
}: AutoTriggerRuleDialogProps) {
	const words = useFeedbackWords();
	const titleId = useId();
	const panelRef = useRef<HTMLDivElement>(null);
	const isEditMode = editingRule !== null;
	const multiOrg = orgs.length > 1;
	const isCenter = useFeedbackClient().scope === "center";
	const orgLockedByForm = form.orgId !== null;

	const [triggerType, setTriggerType] =
		useState<FeedbackTriggerType>("session_milestone");
	const [milestones, setMilestones] = useState<number[]>([]);
	const [milestoneInput, setMilestoneInput] = useState("");
	const [milestoneError, setMilestoneError] = useState<string | null>(null);

	const [scopeType, setScopeType] =
		useState<FeedbackRuleBatchScopeType>("all_classes");
	const [selectedOrgId, setSelectedOrgId] = useState<string | null>(form.orgId);
	const [selectedClassTypes, setSelectedClassTypes] = useState<
		FeedbackRuleClassType[]
	>(["ielts"]);
	const [selectedClasses, setSelectedClasses] = useState<
		Array<{ id: string; name: string; orgId: string; orgName: string }>
	>([]);
	const [classSearchInput, setClassSearchInput] = useState("");
	const [classSearchQ, setClassSearchQ] = useState("");
	const [classFilterOrgId, setClassFilterOrgId] = useState<string>(
		form.orgId ?? "",
	);
	const [enabled, setEnabled] = useState(true);
	const [formError, setFormError] = useState<string | null>(null);

	const createBatchMutation = useCreateAdminFeedbackRulesBatchMutation(form.id);
	const updateRuleMutation = useUpdateAdminFeedbackRuleMutation();
	const busy = createBatchMutation.isPending || updateRuleMutation.isPending;

	useFocusTrap(open, panelRef, () => {
		if (!busy) onClose();
	});

	useEffect(() => {
		if (!open) return;
		if (editingRule) {
			setTriggerType(editingRule.triggerType);
			if (
				editingRule.triggerType === "session_milestone" &&
				editingRule.milestoneSessionNumber !== null
			) {
				setMilestones([editingRule.milestoneSessionNumber]);
				setMilestoneInput(String(editingRule.milestoneSessionNumber));
			} else {
				setMilestones([]);
				setMilestoneInput("");
			}
			if (editingRule.scope === "class" && editingRule.classId) {
				setScopeType("specific_classes");
				setSelectedClasses([
					{
						id: editingRule.classId,
						name: editingRule.className ?? editingRule.classId,
						orgId: editingRule.orgId ?? form.orgId ?? "",
						orgName: editingRule.orgName ?? "",
					},
				]);
				setSelectedClassTypes(["ielts"]);
			} else if (editingRule.classType) {
				setScopeType("class_type");
				setSelectedClassTypes([editingRule.classType]);
				setSelectedClasses([]);
			} else {
				setScopeType("all_classes");
				setSelectedClassTypes(["ielts"]);
				setSelectedClasses([]);
			}
			setSelectedOrgId(form.orgId ?? editingRule.orgId);
			setClassFilterOrgId(form.orgId ?? editingRule.orgId ?? "");
			setEnabled(editingRule.enabled);
		} else {
			setTriggerType("session_milestone");
			setMilestones([]);
			setMilestoneInput("");
			setScopeType("all_classes");
			setSelectedOrgId(form.orgId);
			setSelectedClassTypes(["ielts"]);
			setSelectedClasses([]);
			setClassFilterOrgId(form.orgId ?? "");
			setEnabled(true);
		}
		setClassSearchInput("");
		setClassSearchQ("");
		setMilestoneError(null);
		setFormError(null);
	}, [open, editingRule, form.orgId]);

	useEffect(() => {
		const timer = setTimeout(() => {
			setClassSearchQ(classSearchInput.trim());
		}, 250);
		return () => clearTimeout(timer);
	}, [classSearchInput]);

	const classesQuery = useAdminFeedbackTargetClasses(
		{
			orgId: form.orgId ?? (classFilterOrgId || undefined),
			status: "active",
			q: classSearchQ || undefined,
			page: 1,
			pageSize: 50,
		},
		open && scopeType === "specific_classes",
	);

	const parseAndAddMilestones = (rawText: string) => {
		const trimmed = rawText.trim();
		if (!trimmed) return;
		const tokens = trimmed
			.split(/[\s,;]+/)
			.map((t) => t.trim())
			.filter(Boolean);
		if (tokens.length === 0) return;

		const next = [...milestones];
		for (const token of tokens) {
			if (!/^\d+$/.test(token)) {
				setMilestoneError(
					`Số buổi “${token}” không hợp lệ. Vui lòng nhập số nguyên từ ${FEEDBACK_LIMITS.MILESTONE_MIN} đến ${FEEDBACK_LIMITS.MILESTONE_MAX}.`,
				);
				return;
			}
			const num = Number.parseInt(token, 10);
			if (
				num < FEEDBACK_LIMITS.MILESTONE_MIN ||
				num > FEEDBACK_LIMITS.MILESTONE_MAX
			) {
				setMilestoneError(
					`Mốc buổi học phải từ ${FEEDBACK_LIMITS.MILESTONE_MIN} đến ${FEEDBACK_LIMITS.MILESTONE_MAX}.`,
				);
				return;
			}
			if (!next.includes(num)) {
				if (next.length >= FEEDBACK_LIMITS.MILESTONES_PER_BATCH_MAX) {
					setMilestoneError(
						`Tối đa ${FEEDBACK_LIMITS.MILESTONES_PER_BATCH_MAX} mốc trong một lần thêm.`,
					);
					return;
				}
				next.push(num);
			}
		}
		next.sort((a, b) => a - b);
		setMilestones(next);
		setMilestoneInput("");
		setMilestoneError(null);
		setFormError(null);
	};

	const toggleQuickMilestone = (num: number) => {
		if (milestones.includes(num)) return;
		if (milestones.length >= FEEDBACK_LIMITS.MILESTONES_PER_BATCH_MAX) {
			setMilestoneError(
				`Tối đa ${FEEDBACK_LIMITS.MILESTONES_PER_BATCH_MAX} mốc trong một lần thêm.`,
			);
			return;
		}
		setMilestones([...milestones, num].sort((a, b) => a - b));
		setMilestoneError(null);
		setFormError(null);
	};

	const toggleClassItem = (cls: AdminFeedbackTargetClassItem) => {
		setFormError(null);
		if (isEditMode) {
			setSelectedClasses([
				{ id: cls.id, name: cls.name, orgId: cls.orgId, orgName: cls.orgName },
			]);
			return;
		}
		setSelectedClasses((prev) => {
			if (prev.some((c) => c.id === cls.id)) {
				return prev.filter((c) => c.id !== cls.id);
			}
			if (prev.length >= FEEDBACK_LIMITS.RULE_BATCH_MAX_CLASSES) {
				setFormError(
					`Tối đa ${FEEDBACK_LIMITS.RULE_BATCH_MAX_CLASSES} lớp trong một lần cấu hình.`,
				);
				return prev;
			}
			return [
				...prev,
				{ id: cls.id, name: cls.name, orgId: cls.orgId, orgName: cls.orgName },
			];
		});
	};

	const effectiveOrgId = orgLockedByForm ? form.orgId : selectedOrgId;
	const effectiveEditMilestone = useMemo(() => {
		if (!isEditMode || triggerType !== "session_milestone") return null;
		const parsed = Number.parseInt(milestoneInput.trim(), 10);
		return Number.isInteger(parsed) ? parsed : (milestones[0] ?? null);
	}, [isEditMode, triggerType, milestoneInput, milestones]);

	const summaryText = useMemo(() => {
		const triggerDesc =
			triggerType === "course_end"
				? "vào cuối khóa học"
				: isEditMode
					? `sau buổi học thứ ${effectiveEditMilestone ?? "?"}`
					: milestones.length > 0
						? `sau buổi học thứ ${milestones.join(", ")}`
						: "sau buổi học thứ …";

		const orgObj = effectiveOrgId
			? orgs.find((o) => o.id === effectiveOrgId)
			: null;
		const orgSuffix = orgObj
			? ` (${orgObj.name})`
			: multiOrg
				? " (thuộc tất cả tổ chức)"
				: "";

		if (scopeType === "all_classes") {
			return `Tự động gửi khảo sát ${triggerDesc} cho tất cả các lớp${orgSuffix}.`;
		}
		if (scopeType === "class_type") {
			const typesText =
				selectedClassTypes.length > 0
					? selectedClassTypes.map((ct) => CLASS_TYPE_LABELS[ct]).join(" và ")
					: "…";
			return `Tự động gửi khảo sát ${triggerDesc} cho các lớp ${typesText}${orgSuffix}.`;
		}
		if (selectedClasses.length === 0) {
			return `Tự động gửi khảo sát ${triggerDesc} cho các lớp cụ thể được chọn.`;
		}
		const names = selectedClasses
			.map((c) => (multiOrg && c.orgName ? `${c.name} (${c.orgName})` : c.name))
			.join(", ");
		return `Tự động gửi khảo sát ${triggerDesc} cho ${selectedClasses.length} lớp đã chọn: ${names}.`;
	}, [
		triggerType,
		isEditMode,
		effectiveEditMilestone,
		milestones,
		effectiveOrgId,
		orgs,
		multiOrg,
		scopeType,
		selectedClassTypes,
		selectedClasses,
	]);

	if (!open) return null;

	const checkAllDuplicateCandidates = (
		resolvedMilestones: Array<number | null>,
	): boolean => {
		const existingSet = new Set(
			existingRules
				.filter((r) => r.id !== editingRule?.id)
				.map((r) => r.uniquenessKey),
		);
		const candidateKeys: string[] = [];
		for (const m of resolvedMilestones) {
			if (scopeType === "all_classes") {
				candidateKeys.push(
					buildFeedbackRuleUniquenessKey({
						formId: form.id,
						scope: effectiveOrgId ? "org" : "global",
						orgId: effectiveOrgId,
						classId: null,
						classType: null,
						triggerType,
						milestoneSessionNumber: m,
					}),
				);
			} else if (scopeType === "class_type") {
				for (const ct of selectedClassTypes) {
					candidateKeys.push(
						buildFeedbackRuleUniquenessKey({
							formId: form.id,
							scope: effectiveOrgId ? "org" : "global",
							orgId: effectiveOrgId,
							classId: null,
							classType: ct,
							triggerType,
							milestoneSessionNumber: m,
						}),
					);
				}
			} else {
				for (const cls of selectedClasses) {
					candidateKeys.push(
						buildFeedbackRuleUniquenessKey({
							formId: form.id,
							scope: "class",
							orgId: cls.orgId,
							classId: cls.id,
							classType: null,
							triggerType,
							milestoneSessionNumber: m,
						}),
					);
				}
			}
		}
		return (
			candidateKeys.length > 0 && candidateKeys.every((k) => existingSet.has(k))
		);
	};

	const handleSubmit = async () => {
		setFormError(null);
		setMilestoneError(null);

		if (isEditMode && editingRule) {
			let nextMilestone: number | null = null;
			if (triggerType === "session_milestone") {
				const raw = milestoneInput.trim();
				if (!/^\d+$/.test(raw)) {
					setMilestoneError(
						`Vui lòng nhập ít nhất 1 mốc buổi học (từ ${FEEDBACK_LIMITS.MILESTONE_MIN} đến ${FEEDBACK_LIMITS.MILESTONE_MAX}).`,
					);
					return;
				}
				const num = Number.parseInt(raw, 10);
				if (
					num < FEEDBACK_LIMITS.MILESTONE_MIN ||
					num > FEEDBACK_LIMITS.MILESTONE_MAX
				) {
					setMilestoneError(
						`Mốc buổi học phải từ ${FEEDBACK_LIMITS.MILESTONE_MIN} đến ${FEEDBACK_LIMITS.MILESTONE_MAX}.`,
					);
					return;
				}
				nextMilestone = num;
			}

			if (scopeType === "class_type" && selectedClassTypes.length === 0) {
				setFormError("Vui lòng chọn ít nhất 1 loại lớp.");
				return;
			}
			if (scopeType === "specific_classes" && selectedClasses.length === 0) {
				setFormError("Vui lòng chọn ít nhất 1 lớp học.");
				return;
			}
			if (checkAllDuplicateCandidates([nextMilestone])) {
				setFormError("Quy tắc này bị trùng với một quy tắc đã tồn tại.");
				return;
			}

			const firstClass = selectedClasses[0];
			const nextScope =
				scopeType === "specific_classes"
					? "class"
					: effectiveOrgId
						? "org"
						: "global";
			const nextOrgId =
				scopeType === "specific_classes"
					? (firstClass?.orgId ?? null)
					: effectiveOrgId;
			const nextClassId =
				scopeType === "specific_classes" ? (firstClass?.id ?? null) : null;
			const nextClassType =
				scopeType === "class_type" ? (selectedClassTypes[0] ?? null) : null;

			try {
				await updateRuleMutation.mutateAsync({
					ruleId: editingRule.id,
					input: {
						triggerType,
						milestoneSessionNumber: nextMilestone,
						scope: nextScope,
						orgId: nextOrgId,
						classId: nextClassId,
						classType: nextClassType,
						enabled,
					},
				});
				toast.success("Đã cập nhật quy tắc tự động.");
				onSuccess?.();
				onClose();
			} catch (err) {
				setFormError(
					feedbackErrorMessage(
						err,
						"Không thể cập nhật quy tắc tự động.",
						words,
					),
				);
			}
			return;
		}

		let resolvedMilestones = [...milestones];
		if (triggerType === "session_milestone") {
			if (milestoneInput.trim()) {
				const tokens = milestoneInput
					.trim()
					.split(/[\s,;]+/)
					.filter(Boolean);
				for (const token of tokens) {
					if (!/^\d+$/.test(token)) {
						setMilestoneError(
							`Số buổi “${token}” không hợp lệ (từ ${FEEDBACK_LIMITS.MILESTONE_MIN} đến ${FEEDBACK_LIMITS.MILESTONE_MAX}).`,
						);
						return;
					}
					const num = Number.parseInt(token, 10);
					if (
						num < FEEDBACK_LIMITS.MILESTONE_MIN ||
						num > FEEDBACK_LIMITS.MILESTONE_MAX
					) {
						setMilestoneError(
							`Mốc buổi học phải từ ${FEEDBACK_LIMITS.MILESTONE_MIN} đến ${FEEDBACK_LIMITS.MILESTONE_MAX}.`,
						);
						return;
					}
					if (!resolvedMilestones.includes(num)) {
						resolvedMilestones.push(num);
					}
				}
				resolvedMilestones = resolvedMilestones
					.slice(0, FEEDBACK_LIMITS.MILESTONES_PER_BATCH_MAX)
					.sort((a, b) => a - b);
			}
			if (resolvedMilestones.length === 0) {
				setMilestoneError(
					`Vui lòng nhập ít nhất 1 mốc buổi học (từ ${FEEDBACK_LIMITS.MILESTONE_MIN} đến ${FEEDBACK_LIMITS.MILESTONE_MAX}).`,
				);
				return;
			}
		}

		if (scopeType === "class_type" && selectedClassTypes.length === 0) {
			setFormError("Vui lòng chọn ít nhất 1 loại lớp.");
			return;
		}
		if (scopeType === "specific_classes" && selectedClasses.length === 0) {
			setFormError("Vui lòng chọn ít nhất 1 lớp học.");
			return;
		}

		if (
			checkAllDuplicateCandidates(
				triggerType === "session_milestone" ? resolvedMilestones : [null],
			)
		) {
			setFormError("Quy tắc này bị trùng với một quy tắc đã tồn tại.");
			return;
		}

		try {
			const res = await createBatchMutation.mutateAsync({
				triggerType,
				...(triggerType === "session_milestone"
					? { milestoneSessionNumbers: resolvedMilestones }
					: {}),
				scopeType,
				orgId: scopeType === "specific_classes" ? null : effectiveOrgId,
				...(scopeType === "class_type"
					? { classTypes: selectedClassTypes }
					: {}),
				...(scopeType === "specific_classes"
					? { classIds: selectedClasses.map((c) => c.id) }
					: {}),
				enabled,
			});
			toast.success(
				res.skippedDuplicateCount > 0
					? `Đã tạo ${res.createdCount} quy tắc (bỏ qua ${res.skippedDuplicateCount} quy tắc trùng).`
					: `Đã thêm ${res.createdCount} quy tắc tự động.`,
			);
			onSuccess?.();
			onClose();
		} catch (err) {
			setFormError(
				feedbackErrorMessage(err, "Không thể tạo quy tắc tự động.", words),
			);
		}
	};

	const classItems = classesQuery.data?.items ?? [];

	return (
		<div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
			<button
				type="button"
				tabIndex={-1}
				aria-label="Đóng hộp thoại"
				className="fixed inset-0 bg-black/50"
				onClick={() => {
					if (!busy) onClose();
				}}
			/>
			<div
				ref={panelRef}
				role="dialog"
				aria-modal="true"
				aria-labelledby={titleId}
				tabIndex={-1}
				data-testid="feedback-rule-dialog"
				className="relative z-10 flex max-h-[90svh] w-full max-w-xl flex-col rounded-xl border bg-card text-card-foreground shadow-lg focus-visible:outline-none"
			>
				<div className="flex shrink-0 items-center justify-between gap-3 border-b px-5 py-4">
					<h2 id={titleId} className="font-semibold text-base text-foreground">
						{isEditMode ? "Chỉnh sửa quy tắc tự động" : "Thêm quy tắc tự động"}
					</h2>
					<button
						type="button"
						disabled={busy}
						onClick={onClose}
						aria-label="Đóng"
						className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:shadow-[var(--focus-ring)] disabled:opacity-50"
					>
						<X aria-hidden="true" className="size-4" />
					</button>
				</div>

				<div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
					<fieldset className="space-y-2.5">
						<legend className="font-medium text-foreground text-sm">
							1. Loại mốc kích hoạt *
						</legend>

						<div className="space-y-2.5">
							<div
								data-testid="feedback-rule-trigger-after-session"
								className={cn(
									"rounded-lg border p-3.5 transition-colors duration-150",
									triggerType === "session_milestone"
										? "border-primary bg-muted/60 ring-1 ring-primary"
										: "border-input bg-background dark:bg-input-surface",
								)}
							>
								<label className="flex cursor-pointer items-start gap-2.5">
									<input
										type="radio"
										name="feedback-rule-trigger-type"
										checked={triggerType === "session_milestone"}
										onChange={() => {
											setTriggerType("session_milestone");
											setFormError(null);
										}}
										className="mt-0.5 size-4 accent-primary"
									/>
									<span className="min-w-0 flex-1 space-y-0.5">
										<span className="block font-medium text-foreground text-sm">
											Sau buổi học thứ N
										</span>
										<span className="block text-muted-foreground text-xs">
											Kích hoạt khi lớp hoàn thành các mốc buổi học bạn chỉ định
											(ví dụ: buổi 3, buổi 20).
										</span>
									</span>
								</label>

								{triggerType === "session_milestone" && (
									<div className="mt-3 space-y-2.5 border-t pt-3">
										{!isEditMode && milestones.length > 0 && (
											<div className="flex flex-wrap gap-1.5">
												{milestones.map((m) => (
													<span
														key={m}
														data-testid={`feedback-rule-milestone-chip-${m}`}
														className="inline-flex items-center gap-1 rounded-full border border-primary bg-primary px-2.5 py-0.5 font-medium text-primary-foreground text-xs tabular-nums"
													>
														Buổi {m}
														<button
															type="button"
															aria-label={`Xóa mốc buổi ${m}`}
															onClick={() =>
																setMilestones((prev) =>
																	prev.filter((val) => val !== m),
																)
															}
															className="rounded-full p-0.5 hover:bg-primary-foreground/20 focus-visible:shadow-[var(--focus-ring)]"
														>
															<X aria-hidden="true" className="size-3" />
														</button>
													</span>
												))}
											</div>
										)}

										<div className="flex flex-wrap gap-2">
											<Input
												type={isEditMode ? "number" : "text"}
												inputMode="numeric"
												min={FEEDBACK_LIMITS.MILESTONE_MIN}
												max={FEEDBACK_LIMITS.MILESTONE_MAX}
												data-testid="feedback-rule-milestone-input"
												aria-label="Số buổi học mốc"
												value={milestoneInput}
												placeholder={
													isEditMode
														? "Nhập số buổi (1..200)"
														: "Nhập số buổi (vd: 3, 20) rồi nhấn Enter"
												}
												onKeyDown={(event) => {
													if (!isEditMode && event.key === "Enter") {
														event.preventDefault();
														parseAndAddMilestones(milestoneInput);
													}
												}}
												onChange={(event) => {
													setMilestoneInput(event.target.value);
													setMilestoneError(null);
												}}
												className="min-w-44 flex-1"
											/>
											{!isEditMode && (
												<Button
													type="button"
													variant="outline"
													size="sm"
													data-testid="feedback-rule-milestone-add-btn"
													onClick={() => parseAndAddMilestones(milestoneInput)}
													className="min-h-11 sm:min-h-9"
												>
													<Plus aria-hidden="true" className="size-3.5" />
													Thêm mốc
												</Button>
											)}
										</div>

										{!isEditMode && (
											<div className="flex flex-wrap items-center gap-1.5">
												<span className="text-muted-foreground text-xs">
													Gợi ý nhanh:
												</span>
												{QUICK_MILESTONES.map((n) => {
													const added = milestones.includes(n);
													return (
														<button
															key={n}
															type="button"
															disabled={added}
															onClick={() => toggleQuickMilestone(n)}
															className={cn(
																"min-h-9 rounded-md border px-2.5 py-1 font-medium text-xs tabular-nums transition-colors duration-150 focus-visible:shadow-[var(--focus-ring)] sm:min-h-7",
																added
																	? "border-primary bg-primary text-primary-foreground opacity-70"
																	: "border-input bg-background text-foreground hover:bg-accent",
															)}
														>
															+ Buổi {n}
														</button>
													);
												})}
											</div>
										)}

										{milestoneError && (
											<p role="alert" className="text-destructive text-xs">
												{milestoneError}
											</p>
										)}
										<p className="text-muted-foreground text-xs">
											{isCenter
												? "Tính theo số buổi lớp đã học thật. Chỉ áp dụng cho buổi học xong sau khi bật quy tắc."
												: "Hệ thống đối chiếu theo số buổi học thực tế đã diễn ra của lớp (forward-only từ thời điểm bật quy tắc)."}
										</p>
									</div>
								)}
							</div>

							<label
								data-testid="feedback-rule-trigger-course-end"
								className={cn(
									"flex cursor-pointer items-start gap-2.5 rounded-lg border p-3.5 transition-colors duration-150",
									triggerType === "course_end"
										? "border-primary bg-muted/60 ring-1 ring-primary"
										: "border-input bg-background hover:bg-accent/40 dark:bg-input-surface",
								)}
							>
								<input
									type="radio"
									name="feedback-rule-trigger-type"
									checked={triggerType === "course_end"}
									onChange={() => {
										setTriggerType("course_end");
										setMilestoneError(null);
										setFormError(null);
									}}
									className="mt-0.5 size-4 accent-primary"
								/>
								<span className="min-w-0 flex-1 space-y-1">
									<span className="block font-medium text-foreground text-sm">
										Cuối khóa học
									</span>
									<span className="block text-muted-foreground text-xs leading-relaxed">
										Kích hoạt khi lớp hoàn thành buổi cuối cùng của lộ trình.{" "}
										{isCenter ? (
											"Lớp tự thêm buổi bằng tay thì chỉ gửi cho học viên có gói với số buổi cố định."
										) : (
											<>
												Lưu ý: lớp xếp lịch tự động (<strong>auto</strong>) tính
												theo tổng số buổi của lớp/gói học; lớp thủ công (
												<strong>manual</strong>) chỉ tự động bắn khi học viên có
												gói buổi cố định (không bắn nếu không có tổng buổi).
											</>
										)}
									</span>
								</span>
							</label>
						</div>
					</fieldset>

					<fieldset className="space-y-2.5">
						<legend className="font-medium text-foreground text-sm">
							2. Phạm vi áp dụng *
						</legend>
						<div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
							{(
								[
									{ id: "all_classes", label: "Tất cả lớp" },
									{ id: "class_type", label: "Theo loại lớp" },
									{ id: "specific_classes", label: "Theo lớp cụ thể" },
								] as const
							).map((opt) => {
								const active = scopeType === opt.id;
								return (
									<label
										key={opt.id}
										data-testid={`feedback-rule-scope-${opt.id}`}
										className={cn(
											"flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm transition-colors duration-150",
											active
												? "border-primary bg-muted text-foreground ring-1 ring-primary"
												: "border-input bg-background text-foreground hover:bg-accent dark:bg-input-surface",
										)}
									>
										<span className="flex items-center gap-2">
											<input
												type="radio"
												name="feedback-rule-scope"
												checked={active}
												onChange={() => {
													setScopeType(opt.id);
													setFormError(null);
												}}
												className="size-4 accent-primary"
											/>
											<span>{opt.label}</span>
										</span>
										{active && (
											<Check
												aria-hidden="true"
												className="size-4 shrink-0 text-primary"
											/>
										)}
									</label>
								);
							})}
						</div>

						{multiOrg && scopeType !== "specific_classes" && (
							<Field label="Tổ chức áp dụng">
								<Select
									disabled={orgLockedByForm}
									value={effectiveOrgId ?? ""}
									onChange={(event) =>
										setSelectedOrgId(event.target.value || null)
									}
								>
									{!orgLockedByForm && <option value="">Tất cả tổ chức</option>}
									{orgs.map((org) => (
										<option key={org.id} value={org.id}>
											{org.name}
										</option>
									))}
								</Select>
							</Field>
						)}

						{scopeType === "class_type" && (
							<div className="flex flex-wrap gap-3 rounded-lg border bg-muted/30 p-3">
								{FEEDBACK_RULE_CLASS_TYPES.map((ct) => {
									const checked = selectedClassTypes.includes(ct);
									return (
										<label
											key={ct}
											className="flex min-h-9 cursor-pointer items-center gap-2 text-foreground text-sm"
										>
											<input
												type={isEditMode ? "radio" : "checkbox"}
												name={
													isEditMode ? "feedback-rule-class-type" : undefined
												}
												checked={checked}
												onChange={(event) => {
													setFormError(null);
													if (isEditMode) {
														setSelectedClassTypes([ct]);
														return;
													}
													setSelectedClassTypes((prev) =>
														event.target.checked
															? prev.includes(ct)
																? prev
																: [...prev, ct]
															: prev.filter((item) => item !== ct),
													);
												}}
												className="size-4 accent-primary"
											/>
											<span>{CLASS_TYPE_LABELS[ct]}</span>
										</label>
									);
								})}
							</div>
						)}

						{scopeType === "specific_classes" && (
							<div className="space-y-2.5 rounded-lg border bg-muted/20 p-3">
								{selectedClasses.length > 0 && (
									<div className="flex flex-wrap gap-1.5">
										{selectedClasses.map((cls) => (
											<span
												key={cls.id}
												className="inline-flex items-center gap-1 rounded-full border border-primary bg-primary px-2.5 py-0.5 text-primary-foreground text-xs"
											>
												{cls.name}
												{multiOrg && cls.orgName ? ` (${cls.orgName})` : ""}
												<button
													type="button"
													aria-label={`Bỏ lớp ${cls.name}`}
													onClick={() =>
														setSelectedClasses((prev) =>
															prev.filter((c) => c.id !== cls.id),
														)
													}
													className="rounded-full p-0.5 hover:bg-primary-foreground/20"
												>
													<X aria-hidden="true" className="size-3" />
												</button>
											</span>
										))}
									</div>
								)}

								<div className="flex flex-wrap gap-2">
									<div className="relative min-w-44 flex-1">
										<Search
											aria-hidden="true"
											className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground"
										/>
										<Input
											type="search"
											aria-label="Tìm tên lớp"
											value={classSearchInput}
											placeholder={
												isCenter ? "Tìm tên lớp…" : "Tìm tên lớp hoặc tổ chức…"
											}
											onChange={(event) =>
												setClassSearchInput(event.target.value)
											}
											className="pl-8"
										/>
									</div>
									{multiOrg && !orgLockedByForm && (
										<Select
											aria-label="Lọc lớp theo tổ chức"
											value={classFilterOrgId}
											onChange={(event) =>
												setClassFilterOrgId(event.target.value)
											}
											className="w-auto min-w-40"
										>
											<option value="">Tất cả tổ chức</option>
											{orgs.map((org) => (
												<option key={org.id} value={org.id}>
													{org.name}
												</option>
											))}
										</Select>
									)}
								</div>

								<div className="max-h-52 divide-y overflow-y-auto rounded-lg border bg-card">
									{classesQuery.isLoading ? (
										<p className="p-3 text-muted-foreground text-xs">
											Đang tải danh sách lớp…
										</p>
									) : classItems.length === 0 ? (
										<p className="p-3 text-muted-foreground text-xs">
											Không tìm thấy lớp học phù hợp.
										</p>
									) : (
										classItems.map((cls) => {
											const checked = selectedClasses.some(
												(c) => c.id === cls.id,
											);
											return (
												<label
													key={cls.id}
													data-testid={`feedback-rule-class-item-${cls.id}`}
													className={cn(
														"flex min-h-11 cursor-pointer items-center justify-between gap-2 px-3 py-2 text-sm transition-colors duration-150",
														checked
															? "bg-muted text-foreground ring-1 ring-primary ring-inset"
															: "hover:bg-accent/50",
													)}
												>
													<span className="flex min-w-0 items-center gap-2.5">
														<input
															type={isEditMode ? "radio" : "checkbox"}
															name={
																isEditMode
																	? "feedback-rule-specific-class"
																	: undefined
															}
															checked={checked}
															onChange={() => toggleClassItem(cls)}
															className="size-4 shrink-0 accent-primary"
														/>
														<span className="min-w-0">
															<span className="block truncate font-medium text-foreground">
																{cls.name}
															</span>
															<span className="block text-muted-foreground text-xs">
																{CLASS_TYPE_LABELS[cls.type]}
																{isCenter ? "" : ` · ${cls.orgName}`}
															</span>
														</span>
													</span>
													<span className="shrink-0 text-muted-foreground text-xs tabular-nums">
														{cls.activeStudentCount} HV
													</span>
												</label>
											);
										})
									)}
								</div>
							</div>
						)}
					</fieldset>

					<label className="flex cursor-pointer items-center gap-2.5 text-foreground text-sm">
						<input
							type="checkbox"
							checked={enabled}
							onChange={(event) => setEnabled(event.target.checked)}
							className="size-4 rounded border-input accent-primary"
						/>
						<span>Bật quy tắc này ngay sau khi lưu</span>
					</label>

					<div
						data-testid="feedback-rule-summary"
						className="rounded-lg border bg-muted/40 p-3 text-foreground text-sm leading-relaxed"
					>
						<strong className="font-medium">Tóm tắt:</strong> {summaryText}
					</div>

					{formError && (
						<div
							role="alert"
							className="rounded-lg border border-destructive/40 bg-destructive-soft px-3 py-2 text-foreground text-xs"
						>
							{formError}
						</div>
					)}
				</div>

				<div className="flex shrink-0 flex-wrap justify-end gap-2 border-t px-5 py-3.5">
					<Button
						type="button"
						variant="outline"
						disabled={busy}
						onClick={onClose}
						className="min-h-11 sm:min-h-9"
					>
						Hủy
					</Button>
					<Button
						type="button"
						disabled={busy}
						data-testid="feedback-rule-submit-btn"
						onClick={() => void handleSubmit()}
						className="min-h-11 sm:min-h-9"
					>
						{busy ? "Đang lưu…" : "Lưu quy tắc"}
					</Button>
				</div>
			</div>
		</div>
	);
}
