import { Link } from "@tanstack/react-router";
import {
	type AdminFeedbackBatchView,
	type AdminFeedbackFormDetail,
	type AdminFeedbackFormListItem,
	type AdminFeedbackManualDryRunPreview,
	type AdminFeedbackTargetClassItem,
	type AdminFeedbackTargetOrgItem,
	type AdminFeedbackTargetStudentItem,
	FEEDBACK_LIMITS,
} from "@teacher-os/api/feedback-contracts";
import {
	previewAdminFeedbackManualTrigger,
	useAdminFeedbackActiveForms,
	useAdminFeedbackTargetClasses,
	useAdminFeedbackTargetStudents,
	useExecuteAdminFeedbackManualTriggerMutation,
} from "@teacher-os/ui/components/feedback/feedback-api";
import {
	useFeedbackClient,
	useFeedbackWords,
} from "@teacher-os/ui/components/feedback/feedback-client";
import {
	CLASS_TYPE_LABELS,
	FeedbackStatusBadge,
	feedbackErrorMessage,
	useFocusTrap,
} from "@teacher-os/ui/components/feedback/feedback-ui-utils";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { Field, Input, Select } from "@teacher-os/ui/components/web-kit/field";
import { cn } from "@teacher-os/ui/lib/utils";
import { AlertTriangle, Search, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

export interface ManualTriggerModalProps {
	open: boolean;
	preselectedForm?: AdminFeedbackFormListItem | AdminFeedbackFormDetail | null;
	allowFormSwitch?: boolean;
	orgs: AdminFeedbackTargetOrgItem[];
	onClose: () => void;
	onSuccess?: (batch: AdminFeedbackBatchView) => void;
}

export function ManualTriggerModal({
	open,
	preselectedForm = null,
	allowFormSwitch = false,
	orgs,
	onClose,
	onSuccess,
}: ManualTriggerModalProps) {
	const words = useFeedbackWords();
	const titleId = useId();
	const panelRef = useRef<HTMLDivElement>(null);
	const client = useFeedbackClient();
	const multiOrg = orgs.length > 1;
	// Trung tâm chỉ có lớp và học viên của mình nên tên trung tâm là chữ thừa.
	const isCenter = client.scope === "center";

	const [selectedFormId, setSelectedFormId] = useState("");
	const [switchingForm, setSwitchingForm] = useState(false);
	const [targetTab, setTargetTab] = useState<"class" | "students">("class");

	const [classSearchInput, setClassSearchInput] = useState("");
	const [classSearchQ, setClassSearchQ] = useState("");
	const [studentSearchInput, setStudentSearchInput] = useState("");
	const [studentSearchQ, setStudentSearchQ] = useState("");
	const [orgFilterId, setOrgFilterId] = useState("");
	const [studentClassFilterId, setStudentClassFilterId] = useState("");
	const [contextClassId, setContextClassId] = useState("");

	const [selectedClasses, setSelectedClasses] = useState<
		AdminFeedbackTargetClassItem[]
	>([]);
	const [selectedStudents, setSelectedStudents] = useState<
		AdminFeedbackTargetStudentItem[]
	>([]);
	const [note, setNote] = useState("");

	const [dryRunPreview, setDryRunPreview] =
		useState<AdminFeedbackManualDryRunPreview | null>(null);
	const [dryRunLoading, setDryRunLoading] = useState(false);
	const [submitError, setSubmitError] = useState<string | null>(null);

	const activeFormsQuery = useAdminFeedbackActiveForms(
		open && (!preselectedForm || switchingForm),
	);
	const executeMutation = useExecuteAdminFeedbackManualTriggerMutation();
	const busy = executeMutation.isPending;

	useFocusTrap(open, panelRef, () => {
		if (!busy) onClose();
	});

	useEffect(() => {
		if (!open) return;
		setSelectedFormId(preselectedForm?.id ?? "");
		setSwitchingForm(!preselectedForm);
		setTargetTab("class");
		setClassSearchInput("");
		setClassSearchQ("");
		setStudentSearchInput("");
		setStudentSearchQ("");
		setOrgFilterId(preselectedForm?.orgId ?? "");
		setStudentClassFilterId("");
		setContextClassId("");
		setSelectedClasses([]);
		setSelectedStudents([]);
		setNote("");
		setDryRunPreview(null);
		setSubmitError(null);
	}, [open, preselectedForm]);

	useEffect(() => {
		const timer = setTimeout(() => {
			setClassSearchQ(classSearchInput.trim());
		}, 250);
		return () => clearTimeout(timer);
	}, [classSearchInput]);

	useEffect(() => {
		const timer = setTimeout(() => {
			setStudentSearchQ(studentSearchInput.trim());
		}, 250);
		return () => clearTimeout(timer);
	}, [studentSearchInput]);

	const activeFormList = activeFormsQuery.data?.items ?? [];
	const currentForm = useMemo(() => {
		if (preselectedForm && preselectedForm.id === selectedFormId) {
			return preselectedForm;
		}
		return activeFormList.find((f) => f.id === selectedFormId) ?? null;
	}, [preselectedForm, selectedFormId, activeFormList]);

	const lockedOrgId = currentForm?.orgId ?? null;
	const effectiveOrgFilter = lockedOrgId ?? (orgFilterId || undefined);

	const classesQuery = useAdminFeedbackTargetClasses(
		{
			orgId: effectiveOrgFilter,
			status: "active",
			q: classSearchQ || undefined,
			page: 1,
			pageSize: 50,
		},
		open && (targetTab === "class" || targetTab === "students"),
	);

	const studentsQuery = useAdminFeedbackTargetStudents(
		{
			orgId: effectiveOrgFilter,
			classId: studentClassFilterId || undefined,
			q: studentSearchQ || undefined,
			page: 1,
			pageSize: 50,
		},
		open && targetTab === "students",
	);

	const activeSelectionIds = useMemo(
		() =>
			targetTab === "class"
				? selectedClasses.map((c) => c.id)
				: selectedStudents.map((s) => s.id),
		[targetTab, selectedClasses, selectedStudents],
	);

	const sharedActiveClasses = useMemo(() => {
		if (selectedStudents.length === 0) return [];
		const [first, ...rest] = selectedStudents;
		if (!first) return [];
		return first.activeClasses.filter((cls) =>
			rest.every(
				(stu) =>
					stu.orgId === first.orgId &&
					stu.activeClasses.some((c) => c.id === cls.id),
			),
		);
	}, [selectedStudents]);

	const effectiveContextClassId = sharedActiveClasses.some(
		(cls) => cls.id === contextClassId,
	)
		? contextClassId
		: "";

	useEffect(() => {
		if (contextClassId && !effectiveContextClassId) {
			setContextClassId("");
		}
	}, [contextClassId, effectiveContextClassId]);

	useEffect(() => {
		if (!open || !selectedFormId || activeSelectionIds.length === 0) {
			setDryRunPreview(null);
			setDryRunLoading(false);
			return;
		}
		const controller = new AbortController();
		setDryRunLoading(true);
		setSubmitError(null);

		const payload =
			targetTab === "class"
				? {
						formId: selectedFormId,
						targetType: "class" as const,
						classIds: activeSelectionIds,
						note: note.trim(),
					}
				: {
						formId: selectedFormId,
						targetType: "students" as const,
						studentIds: activeSelectionIds,
						classId: effectiveContextClassId || null,
						note: note.trim(),
					};

		previewAdminFeedbackManualTrigger(client, payload, controller.signal)
			.then((res) => {
				if (!controller.signal.aborted) {
					setDryRunPreview(res.preview);
					setDryRunLoading(false);
				}
			})
			.catch((err) => {
				if (controller.signal.aborted) return;
				setDryRunPreview(null);
				setDryRunLoading(false);
				setSubmitError(
					feedbackErrorMessage(
						err,
						"Không tính được số lượt nhận khảo sát.",
						words,
					),
				);
			});

		return () => controller.abort();
	}, [
		client,
		open,
		selectedFormId,
		targetTab,
		activeSelectionIds,
		effectiveContextClassId,
		note,
	]);

	if (!open) return null;

	const handleToggleClass = (cls: AdminFeedbackTargetClassItem) => {
		if (cls.activeStudentCount === 0) return;
		setSubmitError(null);
		setSelectedClasses((prev) => {
			if (prev.some((c) => c.id === cls.id)) {
				return prev.filter((c) => c.id !== cls.id);
			}
			if (prev.length >= FEEDBACK_LIMITS.MANUAL_MAX_CLASSES) {
				setSubmitError(
					`Mỗi lần gửi tối đa ${FEEDBACK_LIMITS.MANUAL_MAX_CLASSES} lớp.`,
				);
				return prev;
			}
			return [...prev, cls];
		});
	};

	const handleToggleStudent = (stu: AdminFeedbackTargetStudentItem) => {
		setSubmitError(null);
		setSelectedStudents((prev) => {
			if (prev.some((s) => s.id === stu.id)) {
				return prev.filter((s) => s.id !== stu.id);
			}
			if (prev.length >= FEEDBACK_LIMITS.MANUAL_MAX_STUDENTS) {
				setSubmitError(
					`Mỗi lần gửi tối đa ${FEEDBACK_LIMITS.MANUAL_MAX_STUDENTS} học viên.`,
				);
				return prev;
			}
			return [...prev, stu];
		});
	};

	const handleSubmit = async () => {
		if (!selectedFormId || activeSelectionIds.length === 0) return;
		setSubmitError(null);

		const payload =
			targetTab === "class"
				? {
						formId: selectedFormId,
						targetType: "class" as const,
						classIds: activeSelectionIds,
						note: note.trim(),
					}
				: {
						formId: selectedFormId,
						targetType: "students" as const,
						studentIds: activeSelectionIds,
						classId: effectiveContextClassId || null,
						note: note.trim(),
					};

		try {
			const res = await executeMutation.mutateAsync(payload);
			const { createdCount, skippedExistingCount } = res.batch;
			if (createdCount === 0 && skippedExistingCount > 0) {
				toast.info(
					"0 lượt gửi mới — toàn bộ học viên đã chọn đang có khảo sát này chờ hoàn thành.",
				);
			} else if (createdCount > 0 && skippedExistingCount > 0) {
				toast.success(
					`Đã gửi tới ${createdCount} học viên (bỏ qua ${skippedExistingCount} lượt đang có khảo sát này chờ hoàn thành).`,
				);
			} else {
				toast.success(
					`Đã gửi khảo sát cho ${createdCount} lượt học viên. ${words.popupCapitalized} sẽ hiện ở lần đăng nhập kế tiếp.`,
				);
			}
			onSuccess?.(res.batch);
			onClose();
		} catch (err) {
			setSubmitError(
				feedbackErrorMessage(err, "Không thể gửi khảo sát.", words),
			);
		}
	};

	const classesList = classesQuery.data?.items ?? [];
	const studentsList = studentsQuery.data?.items ?? [];
	const dedupedOverlap =
		dryRunPreview &&
		dryRunPreview.targetedCount > dryRunPreview.uniqueStudentCount
			? dryRunPreview.targetedCount - dryRunPreview.uniqueStudentCount
			: 0;
	const canSubmit =
		Boolean(selectedFormId) &&
		activeSelectionIds.length > 0 &&
		!dryRunLoading &&
		!busy &&
		(dryRunPreview === null || dryRunPreview.targetedCount > 0);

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
				data-testid="manual-trigger-modal"
				className="relative z-10 flex max-h-[90svh] w-full max-w-2xl flex-col rounded-xl border bg-card text-card-foreground shadow-lg focus-visible:outline-none"
			>
				<div className="flex shrink-0 items-start justify-between gap-3 border-b px-5 py-4">
					<div className="min-w-0">
						<h2
							id={titleId}
							className="font-semibold text-base text-foreground"
						>
							Gửi khảo sát đến học viên
						</h2>
						<p className="mt-0.5 text-muted-foreground text-xs">
							Chọn lớp hoặc từng học viên để hiển thị {words.popup} vào lần đăng
							nhập tới.
						</p>
					</div>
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

				<div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
					<div className="space-y-2">
						<div className="flex items-center justify-between gap-2">
							<span className="font-medium text-foreground text-sm">
								{words.formCapitalized} khảo sát *
							</span>
							{allowFormSwitch && currentForm && !switchingForm && (
								<Button
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => setSwitchingForm(true)}
									className="h-7 px-2 text-xs"
								>
									Đổi {words.form}
								</Button>
							)}
						</div>

						{switchingForm || !currentForm ? (
							activeFormsQuery.isLoading ? (
								<p className="text-muted-foreground text-xs">
									Đang tải danh sách {words.form} đang hoạt động…
								</p>
							) : activeFormList.length === 0 ? (
								<div className="rounded-lg border border-warn/50 bg-warn-soft p-3 text-foreground text-xs">
									Chưa có {words.form} nào đang hoạt động.{" "}
									<Link
										to="/feedback"
										onClick={onClose}
										className="font-medium underline"
									>
										Đi tới danh sách khảo sát
									</Link>{" "}
									để kích hoạt ít nhất 1 {words.form}.
								</div>
							) : (
								<Select
									aria-label={`Chọn ${words.form} khảo sát`}
									data-testid="manual-trigger-form-select"
									value={selectedFormId}
									onChange={(event) => {
										const nextId = event.target.value;
										const nextForm =
											activeFormList.find((f) => f.id === nextId) ?? null;
										setSelectedFormId(nextId);
										setSelectedClasses([]);
										setSelectedStudents([]);
										setOrgFilterId(nextForm?.orgId ?? "");
										setStudentClassFilterId("");
										setContextClassId("");
									}}
								>
									<option value="">-- Chọn biểu mẫu đang hoạt động --</option>
									{activeFormList.map((f) => (
										<option key={f.id} value={f.id}>
											{f.title} ({f.questionCount} câu)
											{multiOrg && f.orgName ? ` · ${f.orgName}` : ""}
										</option>
									))}
								</Select>
							)
						) : (
							<div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/40 px-3.5 py-2.5">
								<div className="min-w-0 space-y-0.5">
									<div className="font-medium text-foreground text-sm">
										{currentForm.title}
									</div>
									<div className="text-muted-foreground text-xs">
										{currentForm.questionCount} câu ·{" "}
										{currentForm.allowSkip
											? "Cho phép bỏ qua"
											: "Không cho bỏ qua"}
										{multiOrg && currentForm.orgName
											? ` · ${currentForm.orgName}`
											: ""}
									</div>
								</div>
								<FeedbackStatusBadge status={currentForm.status} />
							</div>
						)}
					</div>

					<div className="space-y-3">
						<span className="block font-medium text-foreground text-sm">
							Đối tượng nhận
						</span>
						<div
							role="tablist"
							aria-label="Chọn đối tượng gửi khảo sát"
							className="grid grid-cols-2 rounded-lg bg-muted p-1"
						>
							<button
								type="button"
								role="tab"
								aria-selected={targetTab === "class"}
								data-testid="manual-trigger-tab-class"
								onClick={() => setTargetTab("class")}
								className={cn(
									"min-h-10 rounded-md px-3 py-1.5 font-medium text-sm transition-colors duration-150 focus-visible:shadow-[var(--focus-ring)] sm:min-h-9",
									targetTab === "class"
										? "bg-background text-foreground shadow-sm"
										: "text-muted-foreground hover:text-foreground",
								)}
							>
								Cả lớp
							</button>
							<button
								type="button"
								role="tab"
								aria-selected={targetTab === "students"}
								data-testid="manual-trigger-tab-student"
								onClick={() => setTargetTab("students")}
								className={cn(
									"min-h-10 rounded-md px-3 py-1.5 font-medium text-sm transition-colors duration-150 focus-visible:shadow-[var(--focus-ring)] sm:min-h-9",
									targetTab === "students"
										? "bg-background text-foreground shadow-sm"
										: "text-muted-foreground hover:text-foreground",
								)}
							>
								Cá nhân
							</button>
						</div>

						{targetTab === "class" ? (
							<div className="space-y-2.5">
								<div className="flex flex-wrap gap-2">
									<div className="relative min-w-48 flex-1">
										<Search
											aria-hidden="true"
											className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground"
										/>
										<Input
											type="search"
											aria-label="Tìm lớp học"
											data-testid="manual-trigger-search"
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
									{multiOrg && !lockedOrgId && (
										<Select
											aria-label="Lọc theo tổ chức"
											data-testid="manual-trigger-org-filter"
											value={orgFilterId}
											onChange={(event) => setOrgFilterId(event.target.value)}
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

								{selectedClasses.length > 0 && (
									<div className="flex flex-wrap items-center gap-1.5">
										{selectedClasses.map((cls) => (
											<span
												key={cls.id}
												className="inline-flex items-center gap-1 rounded-full border border-primary bg-primary px-2.5 py-0.5 text-primary-foreground text-xs"
											>
												{isCenter ? cls.name : `${cls.name} (${cls.orgName})`} ·{" "}
												{cls.activeStudentCount} HV
												<button
													type="button"
													aria-label={`Bỏ chọn lớp ${cls.name}`}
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
										<Button
											type="button"
											variant="ghost"
											size="sm"
											onClick={() => setSelectedClasses([])}
											className="h-7 px-2 text-xs"
										>
											Bỏ chọn tất cả
										</Button>
									</div>
								)}

								<div className="max-h-60 divide-y overflow-y-auto rounded-lg border bg-card">
									{classesQuery.isLoading ? (
										<p className="p-3 text-muted-foreground text-xs">
											Đang tải danh sách lớp…
										</p>
									) : classesList.length === 0 ? (
										<p className="p-3 text-muted-foreground text-xs">
											Không tìm thấy lớp học đang hoạt động nào.
										</p>
									) : (
										classesList.map((cls) => {
											const checked = selectedClasses.some(
												(c) => c.id === cls.id,
											);
											const emptyClass = cls.activeStudentCount === 0;
											return (
												<label
													key={cls.id}
													data-testid={`manual-trigger-class-item-${cls.id}`}
													className={cn(
														"flex min-h-12 items-center justify-between gap-2 px-3 py-2.5 text-sm transition-colors duration-150",
														emptyClass
															? "cursor-not-allowed opacity-60"
															: "cursor-pointer",
														checked
															? "bg-muted text-foreground ring-1 ring-primary ring-inset"
															: !emptyClass && "hover:bg-accent/50",
													)}
												>
													<span className="flex min-w-0 items-center gap-2.5">
														<input
															type="checkbox"
															disabled={emptyClass}
															checked={checked}
															onChange={() => handleToggleClass(cls)}
															className="size-4 shrink-0 accent-primary"
														/>
														<span className="min-w-0">
															<span className="flex flex-wrap items-center gap-1.5 font-medium text-foreground">
																<span>{cls.name}</span>
																<span className="rounded bg-muted px-1.5 py-0.5 font-normal text-[11px] text-muted-foreground">
																	{CLASS_TYPE_LABELS[cls.type]}
																</span>
															</span>
															{!isCenter && (
																<span className="block text-muted-foreground text-xs">
																	{cls.orgName}
																</span>
															)}
														</span>
													</span>
													<span className="shrink-0 text-muted-foreground text-xs tabular-nums">
														{emptyClass
															? "Chưa có học viên"
															: `${cls.activeStudentCount} học viên`}
													</span>
												</label>
											);
										})
									)}
								</div>
							</div>
						) : (
							<div className="space-y-2.5">
								<div className="flex flex-wrap gap-2">
									<div className="relative min-w-48 flex-1">
										<Search
											aria-hidden="true"
											className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground"
										/>
										<Input
											type="search"
											aria-label="Tìm học viên"
											data-testid="manual-trigger-search"
											value={studentSearchInput}
											placeholder="Tìm theo tên học viên, email, SĐT…"
											onChange={(event) =>
												setStudentSearchInput(event.target.value)
											}
											className="pl-8"
										/>
									</div>
									{multiOrg && !lockedOrgId && (
										<Select
											aria-label="Lọc theo tổ chức"
											data-testid="manual-trigger-org-filter"
											value={orgFilterId}
											onChange={(event) => {
												setOrgFilterId(event.target.value);
												setStudentClassFilterId("");
											}}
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
									<Select
										aria-label="Lọc học viên theo lớp"
										data-testid="manual-trigger-student-class-filter"
										value={studentClassFilterId}
										onChange={(event) =>
											setStudentClassFilterId(event.target.value)
										}
										className="w-auto min-w-40"
									>
										<option value="">Tất cả lớp</option>
										{classesList.map((cls) => (
											<option key={cls.id} value={cls.id}>
												{cls.name}
												{multiOrg ? ` (${cls.orgName})` : ""}
											</option>
										))}
									</Select>
								</div>

								{selectedStudents.length > 0 && (
									<div className="flex flex-wrap items-center gap-1.5">
										{selectedStudents.map((stu) => (
											<span
												key={stu.id}
												className="inline-flex items-center gap-1 rounded-full border border-primary bg-primary px-2.5 py-0.5 text-primary-foreground text-xs"
											>
												{isCenter ? stu.name : `${stu.name} (${stu.orgName})`}
												<button
													type="button"
													aria-label={`Bỏ chọn học viên ${stu.name}`}
													onClick={() =>
														setSelectedStudents((prev) =>
															prev.filter((s) => s.id !== stu.id),
														)
													}
													className="rounded-full p-0.5 hover:bg-primary-foreground/20"
												>
													<X aria-hidden="true" className="size-3" />
												</button>
											</span>
										))}
										<Button
											type="button"
											variant="ghost"
											size="sm"
											onClick={() => setSelectedStudents([])}
											className="h-7 px-2 text-xs"
										>
											Bỏ chọn tất cả
										</Button>
									</div>
								)}

								<div className="max-h-60 divide-y overflow-y-auto rounded-lg border bg-card">
									{studentsQuery.isLoading ? (
										<p className="p-3 text-muted-foreground text-xs">
											Đang tải danh sách học viên…
										</p>
									) : studentsList.length === 0 ? (
										<p className="p-3 text-muted-foreground text-xs">
											Không tìm thấy học viên phù hợp.
										</p>
									) : (
										studentsList.map((stu) => {
											const checked = selectedStudents.some(
												(s) => s.id === stu.id,
											);
											const classLabel =
												stu.activeClasses.length > 0
													? stu.activeClasses.map((c) => c.name).join(", ")
													: "Chưa xếp lớp";
											return (
												<label
													key={stu.id}
													data-testid={`manual-trigger-student-item-${stu.id}`}
													className={cn(
														"flex min-h-12 cursor-pointer items-center gap-2.5 px-3 py-2.5 text-sm transition-colors duration-150",
														checked
															? "bg-muted text-foreground ring-1 ring-primary ring-inset"
															: "hover:bg-accent/50",
													)}
												>
													<input
														type="checkbox"
														checked={checked}
														onChange={() => handleToggleStudent(stu)}
														className="size-4 shrink-0 accent-primary"
													/>
													<span className="min-w-0 flex-1">
														<span className="flex flex-wrap items-baseline gap-x-2">
															<span className="font-medium text-foreground">
																{stu.name}
															</span>
															<span className="font-mono text-muted-foreground text-xs">
																{stu.email}
															</span>
														</span>
														<span className="block text-muted-foreground text-xs">
															{isCenter
																? classLabel
																: `${classLabel} · ${stu.orgName}`}
														</span>
													</span>
												</label>
											);
										})
									)}
								</div>

								<Field
									label="Ngữ cảnh lớp học (tuỳ chọn)"
									help={
										selectedStudents.length === 0
											? "Chọn học viên trước để gắn ngữ cảnh lớp học chung (nếu có)."
											: sharedActiveClasses.length === 0
												? "Các học viên đã chọn không có lớp đang học chung — sẽ gửi dạng Khảo sát chung."
												: "Chỉ hiển thị các lớp mà toàn bộ học viên đã chọn đều đang học."
									}
								>
									<Select
										aria-label="Ngữ cảnh lớp học (tuỳ chọn)"
										data-testid="manual-trigger-context-class-select"
										value={effectiveContextClassId}
										disabled={sharedActiveClasses.length === 0}
										onChange={(event) => setContextClassId(event.target.value)}
									>
										<option value="">Khảo sát chung</option>
										{sharedActiveClasses.map((cls) => (
											<option key={cls.id} value={cls.id}>
												{cls.name}
											</option>
										))}
									</Select>
								</Field>
							</div>
						)}
					</div>

					<Field
						label="Ghi chú đợt gửi (tuỳ chọn)"
						help={`${note.length}/${FEEDBACK_LIMITS.MANUAL_NOTE_MAX} ký tự`}
					>
						<Input
							value={note}
							maxLength={FEEDBACK_LIMITS.MANUAL_NOTE_MAX}
							placeholder="Ví dụ: Xin góp ý sau buổi ôn tập Speaking…"
							onChange={(event) => setNote(event.target.value)}
						/>
					</Field>

					<div
						data-testid="manual-trigger-summary"
						className="space-y-2 rounded-lg border bg-muted/40 p-3.5 text-sm"
					>
						{activeSelectionIds.length === 0 ? (
							<p className="text-muted-foreground">
								Hãy chọn ít nhất 1 {targetTab === "class" ? "lớp" : "học viên"}{" "}
								để xem ước tính lượt gửi.
							</p>
						) : dryRunLoading ? (
							<p className="text-muted-foreground">
								Đang kiểm tra danh sách nhận khảo sát…
							</p>
						) : dryRunPreview ? (
							<>
								<p className="font-medium text-foreground">
									{targetTab === "class" ? (
										<>
											Sẽ gửi tới {dryRunPreview.uniqueStudentCount} học viên
											thuộc {selectedClasses.length} lớp đã chọn (
											{dryRunPreview.targetedCount} lượt theo ngữ cảnh lớp)
										</>
									) : (
										<>
											Sẽ gửi tới {dryRunPreview.uniqueStudentCount} học viên đã
											chọn
										</>
									)}
								</p>
								{dedupedOverlap > 0 && (
									<p className="text-muted-foreground text-xs">
										Có {dedupedOverlap} lượt học viên học nhiều lớp trong danh
										sách — mỗi cặp (học viên, lớp) được theo dõi độc lập.
									</p>
								)}
								{dryRunPreview.skippedExistingCount > 0 && (
									<div
										data-testid="manual-trigger-duplicate-warning"
										className="flex items-start gap-2 rounded-md border border-warn/50 bg-warn-soft px-3 py-2 text-foreground text-xs"
									>
										<AlertTriangle
											aria-hidden="true"
											className="mt-0.5 size-3.5 shrink-0 text-warn"
										/>
										<span>
											{dryRunPreview.skippedExistingCount} học viên hiện đã có{" "}
											{words.popup} chờ cho {words.form} này nên sẽ không tạo
											trùng; {dryRunPreview.netNewCount} học viên sẽ nhận lượt
											mới.
										</span>
									</div>
								)}
							</>
						) : null}
						<p className="text-muted-foreground text-xs">
							{words.popupCapitalized} sẽ tự động hiển thị vào lần đăng nhập kế
							tiếp của các học viên được chọn.
						</p>
					</div>

					{submitError && (
						<div
							role="alert"
							className="rounded-lg border border-destructive/40 bg-destructive-soft px-3 py-2 text-foreground text-xs"
						>
							{submitError}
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
						disabled={!canSubmit}
						data-testid="manual-trigger-submit-btn"
						onClick={() => void handleSubmit()}
						className="min-h-11 sm:min-h-9"
					>
						{busy ? "Đang gửi…" : "Xác nhận gửi khảo sát"}
					</Button>
				</div>
			</div>
		</div>
	);
}
