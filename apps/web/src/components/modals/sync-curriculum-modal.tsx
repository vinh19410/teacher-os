import {
	CURRICULUM_SESSION_SYNC_ERROR_CODES,
	type SyncClassSessionsPreviewResponse,
} from "@teacher-os/api/contracts";
import {
	parseStartDateStrict,
	parseStoredSchedule,
} from "@teacher-os/api/skeleton";
import { canManageClassStatus } from "@teacher-os/auth/role";
import {
	type FormEvent,
	useCallback,
	useEffect,
	useId,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";
import { TemplatePicker } from "@/components/syllabus/template-picker";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useData } from "@/lib/data-store";
import { isHttpError } from "@/lib/kernel-load-state";
import type { ClassGroup } from "@/lib/mock-data";
import {
	fetchSessionSyncPreview,
	filterActiveClassLessons,
} from "@/lib/repos/curriculum-session-sync";
import { useClasses } from "@/lib/repos/use-classes";
import {
	useClassCurriculumSyncState,
	useTemplates,
} from "@/lib/repos/use-syllabus";
import { useKernelFormSubmit } from "@/lib/use-kernel-form-submit";
import { KernelSubmitNotice } from "./kernel-submit-notice";
import {
	isSyncHashConflictError,
	LONG_CTA_WRAP_CLASS,
	mapSessionSyncHttpError,
	SessionSyncPreviewPanel,
} from "./session-sync-preview-panel";

function syncCurriculumErrorMessage(
	code: string | undefined,
): string | undefined {
	switch (code) {
		case "MANUAL_SESSIONS_EXIST":
			return "Lớp đã có buổi học thủ công. Vui lòng xóa các buổi chưa học trước khi đồng bộ giáo trình.";
		case "CURRICULUM_EMPTY_TEMPLATE":
			return "Template chưa có bài học nào. Vui lòng thêm ít nhất 1 bài học trước khi đồng bộ.";
		case "CURRICULUM_TOO_MANY_LESSONS":
			return "Template vượt quá giới hạn 52 buổi học của lớp.";
		case "CURRICULUM_TEMPLATE_TOO_LARGE":
			return "Template quá lớn để đồng bộ.";
		case "CURRICULUM_MATERIAL_NOT_FOUND":
			return "Một số tài liệu gắn trong template không còn tồn tại trong ngân hàng tài liệu.";
		case "CURRICULUM_NOT_FOUND":
			return "Lớp chưa có giáo trình để đồng bộ.";
		case "CURRICULUM_SOURCE_TEMPLATE_MISSING":
			return "Template gốc đã bị xóa. Vui lòng chọn template khác để đồng bộ.";
		default:
			return undefined;
	}
}

function SyncBullets({
	cls,
	targetTotalLessons,
	hasRealSessions,
	isMissingSource,
}: {
	cls: ClassGroup | undefined;
	targetTotalLessons: number;
	hasRealSessions?: boolean;
	isMissingSource?: boolean;
}) {
	return (
		<ul className="mt-3 list-disc space-y-1.5 pl-5 text-muted-foreground text-sm">
			<li>
				Toàn bộ module, bài học, mục tiêu và tài liệu đính kèm sẽ được cập nhật{" "}
				{isMissingSource ? "theo template đã chọn" : "theo template gốc"} (các
				chỉnh sửa riêng trên lớp sẽ bị ghi đè).
			</li>
			<li>
				Tiến độ bài học (Đã học / Đang học / Sắp tới) được giữ nguyên theo thứ
				tự buổi 1..N.
			</li>
			{cls && targetTotalLessons !== cls.sessionsTotal ? (
				<li>
					{hasRealSessions
						? `Lưu ý: Lớp đã có lịch buổi học thực tế (${cls.sessionsTotal} buổi) — lịch điểm danh và gói buổi của học viên vẫn giữ nguyên.`
						: `Tổng số buổi dự kiến của lớp sẽ cập nhật thành ${targetTotalLessons} buổi.`}
				</li>
			) : null}
		</ul>
	);
}

/**
 * Modal đồng bộ giáo trình lớp từ template gốc hoặc đổi sang template khác
 * (#700 + tùy chọn đồng bộ nguyên tử lịch buổi học thực tế).
 */
export function SyncCurriculumModal({
	open,
	onClose,
	classId,
	hasRealSessions,
	initialSourceMode = "source",
	hasSessionDrift = false,
	isPaused,
	canSyncSessions,
	isManual,
	isLegacySchedule,
}: {
	open: boolean;
	onClose: () => void;
	classId: string;
	hasRealSessions?: boolean;
	initialSourceMode?: "source" | "replace";
	hasSessionDrift?: boolean;
	isPaused?: boolean;
	canSyncSessions?: boolean;
	isManual?: boolean;
	isLegacySchedule?: boolean;
}) {
	const formId = useId();
	const syncSessionsHelpId = useId();
	const { data, refresh } = useData();
	const syncState = useClassCurriculumSyncState(classId);
	const templates = useTemplates();
	const { classById } = useClasses();

	const [selectedId, setSelectedId] = useState("");
	const [sourceMode, setSourceMode] = useState<"source" | "replace">(
		initialSourceMode,
	);
	const [step, setStep] = useState<"configure" | "preview">("configure");
	const [syncSessions, setSyncSessions] = useState(false);
	const [markPastCompleted, setMarkPastCompleted] = useState(true);
	const [previewData, setPreviewData] =
		useState<SyncClassSessionsPreviewResponse | null>(null);
	const [previewLoading, setPreviewLoading] = useState(false);
	const [previewError, setPreviewError] = useState<unknown>(undefined);
	const [hashStale, setHashStale] = useState(false);
	const [statusText, setStatusText] = useState("");

	const previewReqSeqRef = useRef(0);
	const abortRef = useRef<AbortController | null>(null);
	const step2HeadingRef = useRef<HTMLDivElement | null>(null);
	const committedToastMessageRef = useRef<string | null>(null);
	const wasOpenRef = useRef(false);

	const { saving, error, setError, notice, submitBlocked, run, reconcile } =
		useKernelFormSubmit();

	const isMissingSource = syncState.kind === "missing-source-template";
	const sourceTemplateId =
		syncState.kind === "synced" || syncState.kind === "out-of-sync"
			? syncState.sourceTemplate.id
			: null;

	const pickDefaultReplacementId = useCallback(() => {
		if (isMissingSource || !sourceTemplateId) {
			return templates[0]?.id ?? "";
		}
		return (
			templates.find((t) => t.id !== sourceTemplateId)?.id ??
			templates[0]?.id ??
			""
		);
	}, [isMissingSource, sourceTemplateId, templates]);

	useEffect(() => {
		if (open && !wasOpenRef.current) {
			// Clear transient validation/conflict error on reopen, keeping `notice`
			// (`submitBlocked`) intact so committed/outcome-unknown never replays blindly.
			setError(undefined);
			setStep("configure");
			setSourceMode(isMissingSource ? "replace" : initialSourceMode);
			setSyncSessions(false);
			setMarkPastCompleted(true);
			setPreviewData(null);
			setPreviewError(undefined);
			setHashStale(false);
			setStatusText("");
			setSelectedId(pickDefaultReplacementId());
		}
		if (!open && wasOpenRef.current) {
			abortRef.current?.abort();
		}
		wasOpenRef.current = open;
	}, [
		open,
		setError,
		isMissingSource,
		initialSourceMode,
		pickDefaultReplacementId,
	]);

	useEffect(() => {
		return () => {
			abortRef.current?.abort();
		};
	}, []);

	useEffect(() => {
		if (step === "preview") {
			step2HeadingRef.current?.focus();
		}
	}, [step]);

	const cls = classById(classId);
	const effectiveIsPaused = isPaused ?? cls?.status === "paused";
	const effectiveCanSyncSessions =
		canSyncSessions ?? canManageClassStatus(data.viewer?.role ?? "teacher");
	const classLessons = filterActiveClassLessons({
		classId,
		lessons: data.lessons.filter((l) => l.classId === classId),
		enrollments: data.enrollments,
	});
	const classSessionsCount = (data.classSessions ?? []).filter(
		(cs) => cs.classId === classId,
	).length;
	const effectiveIsManual =
		isManual ?? (cls?.schedulingMode === "manual" || classSessionsCount > 0);
	const effectiveIsLegacy =
		isLegacySchedule ??
		(classLessons.some((l) => l.date == null || l.date.trim() === "") ||
			(cls !== undefined &&
				hasRealSessions === true &&
				(parseStoredSchedule(cls.schedule) === null ||
					parseStartDateStrict(cls.startDate) === null)));
	const syncSessionsAllowed =
		effectiveCanSyncSessions &&
		!effectiveIsPaused &&
		!effectiveIsManual &&
		!effectiveIsLegacy;

	const isReplaceMode = isMissingSource || sourceMode === "replace";
	const templateId = templates.some((t) => t.id === selectedId)
		? selectedId
		: pickDefaultReplacementId();
	const selectedTemplate = templates.find((t) => t.id === templateId) ?? null;

	const loadPreview = useCallback(
		async (
			nextTemplateId: string | undefined,
			nextMarkPast: boolean,
			isInitial: boolean,
		) => {
			abortRef.current?.abort();
			const controller = new AbortController();
			abortRef.current = controller;
			previewReqSeqRef.current += 1;
			const seq = previewReqSeqRef.current;

			setPreviewLoading(true);
			setPreviewError(undefined);
			setStatusText(
				isInitial
					? "Đang tính toán thay đổi buổi học…"
					: "Đang cập nhật xem trước…",
			);
			try {
				const res = await fetchSessionSyncPreview({
					classId,
					source: "template",
					templateId: nextTemplateId,
					markPastCompleted: nextMarkPast,
					signal: controller.signal,
				});
				if (seq !== previewReqSeqRef.current) return;
				setPreviewData(res);
				setHashStale(false);
				setError(undefined);
				setStatusText("Đã cập nhật xem trước.");
			} catch (err) {
				if (controller.signal.aborted || seq !== previewReqSeqRef.current) {
					return;
				}
				if (
					isHttpError(err) &&
					err.code ===
						CURRICULUM_SESSION_SYNC_ERROR_CODES.CURRICULUM_SOURCE_TEMPLATE_MISSING
				) {
					setPreviewData(null);
					setPreviewError(undefined);
					setHashStale(false);
					setStatusText("");
					setStep("configure");
					setSourceMode("replace");
					setSelectedId(pickDefaultReplacementId());
					setError(mapSessionSyncHttpError(err));
					void refresh();
					return;
				}
				setPreviewError(err);
				setStatusText("");
			} finally {
				if (seq === previewReqSeqRef.current) {
					setPreviewLoading(false);
				}
			}
		},
		[classId, pickDefaultReplacementId, refresh, setError],
	);

	if (syncState.kind === "no-curriculum") {
		return null;
	}

	const className = cls?.name ?? "";
	const targetTemplate = isReplaceMode
		? selectedTemplate
		: syncState.kind === "synced" || syncState.kind === "out-of-sync"
			? syncState.sourceTemplate
			: null;
	const targetTotalLessons = targetTemplate?.totalLessons ?? 0;

	const effectiveSyncSessions = syncSessionsAllowed && syncSessions;
	const previewTargetTemplateId = isReplaceMode
		? templateId || undefined
		: undefined;

	const disabledReason = !effectiveCanSyncSessions
		? "Chỉ giáo viên phụ trách hoặc quản trị viên mới có quyền đồng bộ buổi học."
		: effectiveIsPaused
			? "Lớp đang tạm dừng — mở lại lớp trước khi đồng bộ buổi học."
			: effectiveIsManual
				? "Lớp đang dùng lịch thủ công nên không tự đồng bộ buổi học theo giáo trình."
				: effectiveIsLegacy
					? "Lịch học dạng cũ hoặc chưa đủ ngày khai giảng/khung giờ nên không tự đồng bộ buổi học."
					: null;

	const showRecommendHint =
		syncSessionsAllowed &&
		cls !== undefined &&
		(targetTotalLessons !== cls.sessionsTotal || hasSessionDrift);

	function resetPreviewState() {
		abortRef.current?.abort();
		setPreviewData(null);
		setPreviewError(undefined);
		setHashStale(false);
		setStatusText("");
		setError(undefined);
	}

	async function submitPureSync(e: FormEvent) {
		e.preventDefault();
		if (saving || submitBlocked) return;
		if (!classId) {
			onClose();
			return;
		}
		if (isReplaceMode && !templateId) {
			onClose();
			return;
		}
		const successToast = "Đã đồng bộ giáo trình.";
		committedToastMessageRef.current = null;
		const result = await run(
			isReplaceMode
				? { type: "sync-curriculum", classId, templateId }
				: { type: "sync-curriculum", classId },
		);
		if (result?.kind === "refreshed") {
			committedToastMessageRef.current = null;
			toast.success(successToast);
			onClose();
			return;
		}
		if (result?.kind === "committed") {
			committedToastMessageRef.current = successToast;
			return;
		}
		if (result?.kind === "outcome-unknown") {
			committedToastMessageRef.current = null;
			return;
		}
		if (result?.kind === "definite-failure" && isHttpError(result.error)) {
			if (
				result.error.code ===
				CURRICULUM_SESSION_SYNC_ERROR_CODES.CURRICULUM_SOURCE_TEMPLATE_MISSING
			) {
				setSourceMode("replace");
				setSelectedId(pickDefaultReplacementId());
				void refresh();
			}
			const mapped = syncCurriculumErrorMessage(result.error.code);
			if (mapped) setError(mapped);
		}
	}

	const trimmedCount = previewData?.preview.trimmedTeachingDates.length ?? 0;
	const confirmWithSessionsDisabled =
		saving ||
		submitBlocked ||
		previewLoading ||
		!previewData ||
		Boolean(previewError) ||
		hashStale ||
		previewData.preview.isNoOp;

	async function handleConfirmWithSessions() {
		if (confirmWithSessionsDisabled || !previewData) {
			return;
		}
		const successToast = "Đã đồng bộ giáo trình và buổi học.";
		committedToastMessageRef.current = null;
		const result = await run({
			type: "sync-curriculum",
			classId,
			...(isReplaceMode ? { templateId } : {}),
			syncSessions: true,
			markPastCompleted,
			syncHash: previewData.syncHash,
		});
		if (result?.kind === "refreshed") {
			committedToastMessageRef.current = null;
			toast.success(successToast);
			onClose();
			return;
		}
		if (result?.kind === "committed") {
			committedToastMessageRef.current = successToast;
			return;
		}
		if (result?.kind === "outcome-unknown") {
			committedToastMessageRef.current = null;
			return;
		}
		if (result?.kind === "definite-failure") {
			if (isSyncHashConflictError(result.error)) {
				setHashStale(true);
				setError(
					(isHttpError(result.error)
						? mapSessionSyncHttpError(result.error)
						: undefined) ??
						"Dữ liệu buổi học hoặc giáo trình của lớp vừa thay đổi ở nơi khác. Vui lòng tải lại xem trước để kiểm tra lại trước khi xác nhận.",
				);
				return;
			}
			if (isHttpError(result.error)) {
				if (
					result.error.code ===
					CURRICULUM_SESSION_SYNC_ERROR_CODES.CURRICULUM_SOURCE_TEMPLATE_MISSING
				) {
					resetPreviewState();
					setStep("configure");
					setSourceMode("replace");
					setSelectedId(pickDefaultReplacementId());
					setError(
						mapSessionSyncHttpError(result.error) ??
							syncCurriculumErrorMessage(result.error.code),
					);
					void refresh();
					return;
				}
				const mapped =
					mapSessionSyncHttpError(result.error) ??
					syncCurriculumErrorMessage(result.error.code);
				if (mapped !== undefined) setError(mapped);
			}
		}
	}

	async function reconcileAndFinish() {
		const pendingToast = committedToastMessageRef.current;
		if (await reconcile()) {
			committedToastMessageRef.current = null;
			if (pendingToast) {
				toast.success(pendingToast);
			}
			onClose();
		}
	}

	const modalTitle =
		step === "preview"
			? "Xem trước đồng bộ giáo trình & buổi học"
			: isMissingSource
				? "Đồng bộ giáo trình từ template khác"
				: isReplaceMode
					? "Đổi giáo trình từ template khác"
					: "Đồng bộ lại giáo trình?";

	return (
		<Modal
			open={open}
			onClose={saving ? () => undefined : onClose}
			title={modalTitle}
			description={
				step === "preview"
					? "Kiểm tra các thay đổi Trước → Sau trước khi áp dụng cho lớp."
					: undefined
			}
			size={step === "preview" ? "lg" : "md"}
			scrollableBody
			footer={
				step === "preview" ? (
					<>
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={saving || submitBlocked}
							onClick={() => {
								abortRef.current?.abort();
								setStep("configure");
								setError(undefined);
							}}
						>
							Quay lại
						</Button>
						<Button
							type="button"
							variant="secondary"
							size="sm"
							onClick={onClose}
							disabled={saving}
						>
							Hủy
						</Button>
						<Button
							type="button"
							variant={trimmedCount > 0 ? "danger" : "primary"}
							size="sm"
							data-testid="sync-sessions-confirm-btn"
							className={LONG_CTA_WRAP_CLASS}
							disabled={confirmWithSessionsDisabled}
							aria-busy={saving || undefined}
							onClick={() => void handleConfirmWithSessions()}
						>
							{saving
								? "Đang đồng bộ…"
								: previewLoading && !previewData
									? "Đang tải…"
									: trimmedCount > 0
										? "Xác nhận cắt buổi & đồng bộ"
										: "Xác nhận đồng bộ"}
						</Button>
					</>
				) : (
					<>
						<Button
							type="button"
							variant="secondary"
							size="sm"
							onClick={onClose}
							disabled={saving}
						>
							Hủy
						</Button>
						{effectiveSyncSessions ? (
							<Button
								type="button"
								size="sm"
								disabled={
									saving ||
									submitBlocked ||
									(isReplaceMode && templates.length === 0)
								}
								onClick={() => {
									setStep("preview");
									setError(undefined);
									setHashStale(false);
									void loadPreview(
										previewTargetTemplateId,
										markPastCompleted,
										true,
									);
								}}
							>
								Xem trước thay đổi
							</Button>
						) : (
							<Button
								type="submit"
								form={formId}
								size="sm"
								disabled={
									saving ||
									submitBlocked ||
									(isReplaceMode && templates.length === 0)
								}
							>
								{isReplaceMode ? "Đồng bộ giáo trình" : "Đồng bộ lại"}
							</Button>
						)}
					</>
				)
			}
		>
			{step === "preview" ? (
				<>
					<SessionSyncPreviewPanel
						sourceLabel="Áp dụng từ template:"
						targetSyllabusName={targetTemplate?.name ?? ""}
						targetLessonCount={targetTotalLessons}
						markPastCompleted={markPastCompleted}
						onToggleMarkPastCompleted={(next) => {
							setMarkPastCompleted(next);
							setHashStale(false);
							setError(undefined);
							void loadPreview(previewTargetTemplateId, next, false);
						}}
						preview={previewData?.preview ?? null}
						loading={previewLoading}
						previewError={previewError}
						submitError={error}
						hashStale={hashStale}
						saving={saving}
						submitBlocked={submitBlocked}
						isOnlineClass={cls?.mode === "Trực tuyến" || cls?.mode === "Online"}
						onReloadPreview={() => {
							setHashStale(false);
							setError(undefined);
							void loadPreview(
								previewTargetTemplateId,
								markPastCompleted,
								!previewData,
							);
						}}
						statusText={statusText}
						headingRef={step2HeadingRef}
					/>
					{notice && (
						<KernelSubmitNotice
							notice={notice}
							onReconcile={() => void reconcileAndFinish()}
							disabled={saving}
						/>
					)}
				</>
			) : (
				<form id={formId} onSubmit={submitPureSync}>
					{isReplaceMode ? (
						<>
							<p className="text-muted-foreground text-sm">
								{isMissingSource
									? `Template gốc của lớp "${className}" đã bị xóa. Chọn một template khác để đồng bộ lại giáo trình.`
									: `Chọn template mới để cập nhật giáo trình cho lớp "${className}".`}
							</p>
							<TemplatePicker
								templates={templates}
								value={templateId}
								disabled={saving || submitBlocked}
								sourceTemplateId={
									isMissingSource ? undefined : sourceTemplateId
								}
								onChange={(nextId) => {
									setSelectedId(nextId);
									resetPreviewState();
								}}
							/>
							{!isMissingSource && templates.length <= 1 ? (
								<p className="text-muted-foreground text-xs">
									Chưa có template khác trong hệ thống — bạn vẫn có thể đồng bộ
									lại từ template gốc hoặc tạo template mới ở trang Giáo trình.
								</p>
							) : null}
							{!isMissingSource ? (
								<div>
									<button
										type="button"
										disabled={saving || submitBlocked}
										onClick={() => {
											setSourceMode("source");
											resetPreviewState();
										}}
										className="font-medium text-primary text-xs hover:underline disabled:opacity-50"
									>
										Dùng lại template gốc
									</button>
								</div>
							) : null}
							{!effectiveSyncSessions && selectedTemplate ? (
								<SyncBullets
									cls={cls}
									targetTotalLessons={selectedTemplate.totalLessons}
									hasRealSessions={hasRealSessions}
									isMissingSource
								/>
							) : null}
						</>
					) : (
						<>
							<p className="text-muted-foreground text-sm">
								Lớp "{className}" sẽ đồng bộ lại theo template "
								{syncState.kind === "synced" || syncState.kind === "out-of-sync"
									? syncState.sourceTemplate.name
									: ""}
								" (
								{syncState.curriculum.totalLessons !== targetTotalLessons
									? `${syncState.curriculum.totalLessons} buổi → ${targetTotalLessons} buổi`
									: `${targetTotalLessons} buổi`}
								).
							</p>
							{templates.length > 1 ? (
								<div>
									<button
										type="button"
										disabled={saving || submitBlocked}
										onClick={() => {
											setSourceMode("replace");
											setSelectedId(pickDefaultReplacementId());
											resetPreviewState();
										}}
										className="font-medium text-primary text-xs hover:underline disabled:opacity-50"
									>
										Đổi sang template khác
									</button>
								</div>
							) : null}
							{!effectiveSyncSessions ? (
								<SyncBullets
									cls={cls}
									targetTotalLessons={targetTotalLessons}
									hasRealSessions={hasRealSessions}
								/>
							) : null}
						</>
					)}

					<fieldset className="space-y-2.5 rounded-lg border border-border bg-muted/30 p-3.5">
						<legend className="px-1 font-medium text-foreground text-xs">
							Tùy chọn lịch buổi học
						</legend>
						<label className="flex cursor-pointer items-start gap-2.5 text-xs">
							<input
								type="checkbox"
								data-testid="sync-sessions-toggle"
								checked={effectiveSyncSessions}
								disabled={saving || submitBlocked || !syncSessionsAllowed}
								aria-describedby={syncSessionsHelpId}
								onChange={(e) => {
									const checked = e.target.checked;
									setSyncSessions(checked);
									if (checked) {
										setMarkPastCompleted(true);
									}
									resetPreviewState();
								}}
								className="mt-0.5 size-4 shrink-0 rounded border border-input accent-primary focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60"
							/>
							<span className="min-w-0 break-words font-medium text-foreground">
								Đồng bộ luôn lịch buổi học &amp; gói buổi của lớp
							</span>
						</label>
						<p
							id={syncSessionsHelpId}
							className="pl-6 text-muted-foreground text-xs leading-relaxed"
						>
							{disabledReason ? (
								disabledReason
							) : showRecommendHint ? (
								<>
									<span className="font-medium text-foreground">
										Khuyến nghị bật:
									</span>{" "}
									template đích có {targetTotalLessons} bài (lớp đang có{" "}
									{cls?.sessionsTotal ?? 0} buổi). Bạn sẽ xem trước mọi thay đổi
									trước khi áp dụng.
								</>
							) : (
								"Cập nhật lịch buổi học và tổng gói buổi học viên theo đúng số bài của giáo trình (có bước xem trước)."
							)}
						</p>
						{effectiveSyncSessions ? (
							<div className="ml-4 border-border border-l-2 pt-0.5 pl-3 sm:ml-6">
								<label className="flex cursor-pointer items-start gap-2.5 text-xs">
									<input
										type="checkbox"
										data-testid="sync-mark-past-done-toggle"
										checked={markPastCompleted}
										disabled={saving || submitBlocked}
										onChange={(e) => setMarkPastCompleted(e.target.checked)}
										className="mt-0.5 size-4 shrink-0 rounded border border-input accent-primary focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60"
									/>
									<span className="min-w-0 break-words">
										<span className="font-medium text-foreground">
											Tự đánh dấu 'Đã học' các buổi đã qua ngày
										</span>
										<span className="mt-0.5 block text-muted-foreground">
											Các buổi từ hôm qua trở về trước đang ở trạng thái Sắp tới
											sẽ chuyển thành Đã học để giữ lịch sử dạy và khớp tiến độ
											giáo trình.
										</span>
									</span>
								</label>
							</div>
						) : null}
					</fieldset>

					{error && (
						<p role="alert" className="text-danger text-xs">
							{error}
						</p>
					)}
					{notice && (
						<KernelSubmitNotice
							notice={notice}
							onReconcile={() => void reconcileAndFinish()}
							disabled={saving}
						/>
					)}
				</form>
			)}
		</Modal>
	);
}
