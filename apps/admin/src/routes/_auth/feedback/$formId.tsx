import {
	createFileRoute,
	Link,
	useBlocker,
	useNavigate,
	useParams,
	useSearch,
} from "@tanstack/react-router";
import {
	FEEDBACK_DISPATCH_SOURCES,
	FEEDBACK_ERROR_CODES,
	type FeedbackDispatchSource,
} from "@teacher-os/api/feedback-contracts";
import {
	BackButtonIcon,
	backButtonVariants,
} from "@teacher-os/ui/components/back-button";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { Card } from "@teacher-os/ui/components/web-kit/card";
import {
	Archive,
	CheckCircle2,
	Eye,
	RotateCcw,
	Save,
	Send,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
	areDraftsEqual,
	draftFromFormDetail,
	draftToUpdateInput,
	type FeedbackBuilderValidationErrors,
	type FeedbackDraftState,
	FeedbackFormBuilder,
	validateFeedbackDraft,
} from "@/components/feedback/feedback-form-builder";
import {
	type FeedbackResultsFiltersState,
	FeedbackResultsPanel,
} from "@/components/feedback/feedback-results-panel";
import { FeedbackRulesPanel } from "@/components/feedback/feedback-rules-panel";
import { FeedbackTriggersPanel } from "@/components/feedback/feedback-triggers-panel";
import {
	ConfirmActionDialog,
	FeedbackStatusBadge,
	feedbackErrorMessage,
	formatFeedbackTime,
	useMediaQuery,
} from "@/components/feedback/feedback-ui-utils";
import { ManualTriggerModal } from "@/components/feedback/manual-trigger-modal";
import { CardTabs } from "@/components/library/card-tabs";
import { HttpError } from "@/lib/query-client";
import {
	useAdminFeedbackBatches,
	useAdminFeedbackFormDetail,
	useAdminFeedbackTargetOrgs,
	useDuplicateAdminFeedbackFormMutation,
	usePatchAdminFeedbackFormStatusMutation,
	useUpdateAdminFeedbackFormMutation,
} from "@/lib/repos/feedback";

export type FeedbackDetailTab = "builder" | "rules" | "triggers" | "results";

export interface FeedbackDetailSearch {
	tab: FeedbackDetailTab;
	orgId?: string;
	classId?: string;
	source?: FeedbackDispatchSource;
	batchId?: string;
	q?: string;
	from?: string;
	to?: string;
	page?: number;
}

const VALID_TABS: readonly FeedbackDetailTab[] = [
	"builder",
	"rules",
	"triggers",
	"results",
];

export function parseFeedbackDetailSearch(
	raw: Record<string, unknown>,
): FeedbackDetailSearch {
	const rawTab = typeof raw.tab === "string" ? raw.tab.trim() : "builder";
	const tab = (VALID_TABS as readonly string[]).includes(rawTab)
		? (rawTab as FeedbackDetailTab)
		: "builder";
	const orgId =
		typeof raw.orgId === "string" && raw.orgId.trim()
			? raw.orgId.trim()
			: undefined;
	const classId =
		typeof raw.classId === "string" && raw.classId.trim()
			? raw.classId.trim()
			: undefined;
	const rawSource =
		typeof raw.source === "string" ? raw.source.trim() : undefined;
	const source =
		rawSource &&
		(FEEDBACK_DISPATCH_SOURCES as readonly string[]).includes(rawSource)
			? (rawSource as FeedbackDispatchSource)
			: undefined;
	const batchId =
		typeof raw.batchId === "string" && raw.batchId.trim()
			? raw.batchId.trim()
			: undefined;
	const q =
		typeof raw.q === "string" && raw.q.trim() ? raw.q.trim() : undefined;
	const from =
		typeof raw.from === "string" && raw.from.trim()
			? raw.from.trim()
			: undefined;
	const to =
		typeof raw.to === "string" && raw.to.trim() ? raw.to.trim() : undefined;
	const rawPage =
		typeof raw.page === "number"
			? raw.page
			: typeof raw.page === "string"
				? Number.parseInt(raw.page, 10)
				: Number.NaN;
	const page = Number.isInteger(rawPage) && rawPage > 1 ? rawPage : undefined;

	return { tab, orgId, classId, source, batchId, q, from, to, page };
}

export const Route = createFileRoute("/_auth/feedback/$formId")({
	validateSearch: parseFeedbackDetailSearch,
	component: AdminFeedbackDetailRoute,
});

export function AdminFeedbackDetailRoute() {
	const { formId } = useParams({ from: "/_auth/feedback/$formId" });
	const search = useSearch({ from: "/_auth/feedback/$formId" });
	const navigate = useNavigate();
	const isXl = useMediaQuery("(min-width: 1280px)", true);

	const detailQuery = useAdminFeedbackFormDetail(formId);
	const orgsQuery = useAdminFeedbackTargetOrgs();
	const batchesCountQuery = useAdminFeedbackBatches(
		{ formId, page: 1, pageSize: 1 },
		Boolean(detailQuery.data?.form),
	);

	const updateMutation = useUpdateAdminFeedbackFormMutation(formId);
	const statusMutation = usePatchAdminFeedbackFormStatusMutation();
	const duplicateMutation = useDuplicateAdminFeedbackFormMutation();

	const form = detailQuery.data?.form ?? null;
	const rules = detailQuery.data?.rules ?? [];
	const orgs = orgsQuery.data?.items ?? [];

	const savedDraft = useMemo(
		() => (form ? draftFromFormDetail(form) : null),
		[form],
	);
	const [draft, setDraft] = useState<FeedbackDraftState | null>(null);
	const [validationErrors, setValidationErrors] = useState<
		FeedbackBuilderValidationErrors | undefined
	>(undefined);
	const [versionConflictBanner, setVersionConflictBanner] = useState(false);
	const [mobilePreviewOpen, setMobilePreviewOpen] = useState(false);
	const [manualModalOpen, setManualModalOpen] = useState(false);
	const [statusDialog, setStatusDialog] = useState<
		"activate" | "archive" | null
	>(null);
	const [statusDialogError, setStatusDialogError] = useState<string | null>(
		null,
	);
	const bypassBlockerRef = useRef(false);

	const isDirty =
		draft !== null && savedDraft !== null && !areDraftsEqual(draft, savedDraft);
	const isDirtyRef = useRef(isDirty);
	isDirtyRef.current = isDirty;

	useEffect(() => {
		if (!savedDraft) return;
		if (!isDirtyRef.current) {
			setDraft(savedDraft);
		}
	}, [savedDraft]);

	// Reset local draft when switching formId route param.
	const prevFormIdRef = useRef(formId);
	useEffect(() => {
		if (prevFormIdRef.current !== formId) {
			prevFormIdRef.current = formId;
			setDraft(null);
			setValidationErrors(undefined);
			setVersionConflictBanner(false);
			bypassBlockerRef.current = false;
		}
	}, [formId]);

	const lockedQuestionIds = useMemo(
		() => new Set((form?.questions ?? []).map((q) => q.id)),
		[form?.questions],
	);

	const blocker = useBlocker({
		shouldBlockFn: ({ current, next }) =>
			!bypassBlockerRef.current &&
			isDirty &&
			current.pathname !== next.pathname,
		enableBeforeUnload: () => !bypassBlockerRef.current && isDirty,
		withResolver: true,
	});

	const updateSearch = (patch: Partial<FeedbackDetailSearch>) => {
		const next: FeedbackDetailSearch = {
			...search,
			...patch,
		};
		void navigate({
			to: "/feedback/$formId",
			params: { formId },
			search: {
				tab: next.tab,
				...(next.orgId ? { orgId: next.orgId } : {}),
				...(next.classId ? { classId: next.classId } : {}),
				...(next.source ? { source: next.source } : {}),
				...(next.batchId ? { batchId: next.batchId } : {}),
				...(next.q ? { q: next.q } : {}),
				...(next.from ? { from: next.from } : {}),
				...(next.to ? { to: next.to } : {}),
				...(next.page && next.page > 1 ? { page: next.page } : {}),
			},
			replace: true,
		});
	};

	const saveBuilder = async (requireQuestions: boolean): Promise<boolean> => {
		if (!form || !draft) return false;
		const check = validateFeedbackDraft(draft, requireQuestions);
		if (!check.ok) {
			setValidationErrors(check.errors);
			toast.error(
				requireQuestions
					? "Vui lòng hoàn thành thông tin và có ít nhất 1 câu hỏi hợp lệ."
					: "Biểu mẫu còn lỗi cần chỉnh sửa trước khi lưu.",
			);
			return false;
		}
		setValidationErrors(undefined);

		try {
			const res = await updateMutation.mutateAsync(
				draftToUpdateInput(draft, form.version),
			);
			setDraft(draftFromFormDetail(res.form));
			setVersionConflictBanner(false);
			toast.success("Đã lưu thay đổi biểu mẫu.");
			return true;
		} catch (err) {
			if (
				err instanceof HttpError &&
				err.code === FEEDBACK_ERROR_CODES.FORM_VERSION_CONFLICT
			) {
				setVersionConflictBanner(true);
			}
			toast.error(feedbackErrorMessage(err, "Không thể lưu thay đổi."));
			return false;
		}
	};

	const handleConfirmStatusChange = async () => {
		if (!form || !statusDialog) return;
		setStatusDialogError(null);

		if (statusDialog === "activate") {
			if (isDirty) {
				const savedOk = await saveBuilder(true);
				if (!savedOk) {
					setStatusDialog(null);
					return;
				}
			} else if ((draft?.questions.length ?? form.questionCount) < 1) {
				setStatusDialogError(
					"Form cần ít nhất 1 câu hỏi hợp lệ trước khi kích hoạt.",
				);
				return;
			}
		}

		try {
			const nextStatus = statusDialog === "activate" ? "active" : "archived";
			await statusMutation.mutateAsync({ formId: form.id, status: nextStatus });
			toast.success(
				nextStatus === "active"
					? "Đã kích hoạt form khảo sát."
					: "Đã lưu trữ form khảo sát.",
			);
			setStatusDialog(null);
		} catch (err) {
			setStatusDialogError(
				feedbackErrorMessage(err, "Không thể cập nhật trạng thái form."),
			);
		}
	};

	const handleDuplicate = async () => {
		if (!form) return;
		try {
			const res = await duplicateMutation.mutateAsync(form.id);
			toast.success(`Đã nhân bản thành “${res.form.title}”.`);
			if (!isDirty) {
				void navigate({
					to: "/feedback/$formId",
					params: { formId: res.form.id },
					search: { tab: "builder" },
				});
			}
		} catch (err) {
			toast.error(feedbackErrorMessage(err, "Không thể nhân bản form."));
		}
	};

	if (detailQuery.isLoading) {
		return (
			<section
				aria-label="Chi tiết khảo sát"
				data-testid="feedback-builder-page"
				className="mx-auto flex w-full max-w-7xl flex-col gap-5 p-4 md:p-6"
			>
				<div className="h-9 w-40 animate-pulse rounded-md bg-muted" />
				<div className="h-16 animate-pulse rounded-xl bg-muted" />
				<div className="h-72 animate-pulse rounded-xl bg-muted" />
			</section>
		);
	}

	if (detailQuery.isError || !form) {
		const is404 =
			detailQuery.error instanceof HttpError &&
			detailQuery.error.status === 404;
		return (
			<section
				aria-label="Chi tiết khảo sát"
				data-testid="feedback-builder-page"
				className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-4 md:p-6"
			>
				<div>
					<Link
						to="/feedback"
						className={backButtonVariants({ size: "compact" })}
					>
						<BackButtonIcon />
						Danh sách khảo sát
					</Link>
				</div>
				<Card className="flex flex-col items-start gap-3 p-6">
					<h1 className="font-semibold text-foreground text-lg">
						{is404
							? "Không tìm thấy form khảo sát"
							: "Không tải được form khảo sát"}
					</h1>
					<p className="text-muted-foreground text-sm">
						{is404
							? "Biểu mẫu này có thể đã bị xóa hoặc đường dẫn không hợp lệ."
							: feedbackErrorMessage(
									detailQuery.error,
									"Vui lòng thử tải lại trang.",
								)}
					</p>
					{!is404 && (
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() => void detailQuery.refetch()}
						>
							Thử lại
						</Button>
					)}
				</Card>
			</section>
		);
	}

	const activeDraft = draft ?? draftFromFormDetail(form);
	const hasBuilderErrors = Boolean(
		validationErrors &&
			(validationErrors.title ||
				validationErrors.description ||
				validationErrors.questionsBanner ||
				Object.keys(validationErrors.byQuestionId).length > 0),
	);

	const resultsFilters: FeedbackResultsFiltersState = {
		orgId: search.orgId,
		classId: search.classId,
		source: search.source ?? "all",
		batchId: search.batchId,
		q: search.q,
		from: search.from,
		to: search.to,
		page: search.page,
	};

	const busy = updateMutation.isPending || statusMutation.isPending;

	return (
		<section
			aria-label={form.title}
			data-testid="feedback-builder-page"
			className="mx-auto flex w-full max-w-7xl flex-col gap-5 p-4 md:p-6"
		>
			<div>
				<Link
					to="/feedback"
					className={backButtonVariants({ size: "compact" })}
				>
					<BackButtonIcon />
					Danh sách khảo sát
				</Link>
			</div>

			<div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
				<div className="min-w-0 flex-1 space-y-1">
					<div className="flex flex-wrap items-center gap-2.5">
						<h1 className="min-w-0 max-w-full break-words font-semibold text-2xl text-foreground tracking-tight">
							{form.title}
						</h1>
						<FeedbackStatusBadge status={form.status} />
						{updateMutation.isPending ? (
							<span className="text-muted-foreground text-xs">Đang lưu…</span>
						) : isDirty ? (
							<span className="inline-flex items-center gap-1.5 text-muted-foreground text-xs">
								<span
									aria-hidden="true"
									className="inline-block size-2 rounded-full bg-warn"
								/>
								Có thay đổi chưa lưu
							</span>
						) : (
							<span className="text-muted-foreground text-xs">
								Đã lưu lúc {formatFeedbackTime(form.updatedAt)} · v
								{form.version}
							</span>
						)}
					</div>
				</div>

				<div className="flex flex-wrap items-center gap-2 lg:shrink-0">
					{search.tab === "builder" && !isXl && (
						<Button
							type="button"
							variant="outline"
							data-testid="feedback-open-mobile-preview-btn"
							onClick={() => setMobilePreviewOpen(true)}
							className="min-h-11 sm:min-h-9"
						>
							<Eye aria-hidden="true" className="size-4" />
							Xem trước popup
						</Button>
					)}

					{search.tab === "builder" && (
						<Button
							type="button"
							variant={form.status === "active" ? "default" : "outline"}
							disabled={busy}
							data-testid="feedback-save-btn"
							onClick={() => void saveBuilder(form.status === "active")}
							className="min-h-11 sm:min-h-9"
						>
							<Save aria-hidden="true" className="size-4" />
							{form.status === "draft" ? "Lưu bản nháp" : "Lưu thay đổi"}
						</Button>
					)}

					{form.status === "draft" && (
						<Button
							type="button"
							disabled={busy}
							data-testid="feedback-activate-btn"
							onClick={() => {
								setStatusDialogError(null);
								setStatusDialog("activate");
							}}
							className="min-h-11 sm:min-h-9"
						>
							<CheckCircle2 aria-hidden="true" className="size-4" />
							Kích hoạt form
						</Button>
					)}

					{form.status === "active" && (
						<>
							<Button
								type="button"
								variant="outline"
								onClick={() => setManualModalOpen(true)}
								className="min-h-11 sm:min-h-9"
							>
								<Send aria-hidden="true" className="size-4" />
								Trigger ngay
							</Button>
							<Button
								type="button"
								variant="outline"
								disabled={busy}
								data-testid="feedback-archive-btn"
								onClick={() => {
									setStatusDialogError(null);
									setStatusDialog("archive");
								}}
								className="min-h-11 sm:min-h-9"
							>
								<Archive aria-hidden="true" className="size-4" />
								Lưu trữ
							</Button>
						</>
					)}

					{form.status === "archived" && (
						<Button
							type="button"
							variant="outline"
							disabled={busy}
							data-testid="feedback-activate-btn"
							onClick={() => {
								setStatusDialogError(null);
								setStatusDialog("activate");
							}}
							className="min-h-11 sm:min-h-9"
						>
							<RotateCcw aria-hidden="true" className="size-4" />
							Kích hoạt lại
						</Button>
					)}
				</div>
			</div>

			{versionConflictBanner && (
				<div
					role="alert"
					className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warn/60 bg-warn-soft px-4 py-3 text-foreground text-sm"
				>
					<span>
						Form đã được chỉnh sửa ở phiên khác nên không thể ghi đè phiên bản
						cũ.
					</span>
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={async () => {
							const res = await detailQuery.refetch();
							if (res.data?.form) {
								setDraft(draftFromFormDetail(res.data.form));
								setVersionConflictBanner(false);
							}
						}}
					>
						Tải lại phiên bản mới nhất
					</Button>
				</div>
			)}

			<div data-testid="feedback-detail-tabs">
				<CardTabs
					idPrefix="feedback-form"
					aria-label="Quản lý biểu mẫu khảo sát"
					active={search.tab}
					onSelect={(tabId) =>
						updateSearch({ tab: tabId as FeedbackDetailTab, page: undefined })
					}
					tabs={[
						{
							id: "builder",
							label: "Nội dung form",
							hasError: hasBuilderErrors,
						},
						{
							id: "rules",
							label: "Quy tắc tự động",
							count: rules.filter((r) => r.enabled).length,
						},
						{
							id: "triggers",
							label: "Gửi thủ công & Lịch sử",
							count: batchesCountQuery.data?.total,
						},
						{
							id: "results",
							label: "Kết quả & Phân tích",
							count: form.responseCount,
						},
					]}
				/>
			</div>

			<div
				role="tabpanel"
				id={`feedback-form-panel-${search.tab}`}
				aria-labelledby={`feedback-form-tab-${search.tab}`}
			>
				{search.tab === "builder" && (
					<FeedbackFormBuilder
						draft={activeDraft}
						onChange={(next) => {
							setDraft(next);
							if (validationErrors) setValidationErrors(undefined);
						}}
						orgs={orgs}
						formStatus={form.status}
						responseCount={form.responseCount}
						lockedQuestionIds={lockedQuestionIds}
						validationErrors={validationErrors}
						onDuplicate={() => void handleDuplicate()}
						duplicating={duplicateMutation.isPending}
						mobilePreviewOpen={mobilePreviewOpen}
						onCloseMobilePreview={() => setMobilePreviewOpen(false)}
					/>
				)}

				{search.tab === "rules" && (
					<FeedbackRulesPanel form={form} rules={rules} orgs={orgs} />
				)}

				{search.tab === "triggers" && (
					<FeedbackTriggersPanel
						form={form}
						orgs={orgs}
						onViewStudentResponse={(studentEmail) =>
							updateSearch({
								tab: "results",
								q: studentEmail,
								page: undefined,
							})
						}
					/>
				)}

				{search.tab === "results" && (
					<FeedbackResultsPanel
						form={form}
						orgs={orgs}
						filters={resultsFilters}
						onUpdateFilters={(patch) =>
							updateSearch({
								...patch,
								source:
									patch.source === "all"
										? undefined
										: (patch.source as FeedbackDispatchSource | undefined),
							})
						}
					/>
				)}
			</div>

			<ManualTriggerModal
				open={manualModalOpen}
				preselectedForm={form}
				orgs={orgs}
				onClose={() => setManualModalOpen(false)}
			/>

			<ConfirmActionDialog
				open={statusDialog === "activate"}
				title={
					form.status === "archived"
						? "Kích hoạt lại biểu mẫu?"
						: "Kích hoạt biểu mẫu khảo sát?"
				}
				description={
					form.status === "archived"
						? `Biểu mẫu “${form.title}” sẽ hoạt động trở lại. Các quy tắc tự động cũ đã tắt vẫn giữ nguyên trạng thái tắt cho đến khi bạn bật lại.`
						: `Biểu mẫu “${form.title}” sẽ chuyển sang trạng thái Đang hoạt động và sẵn sàng phát popup đến học viên.`
				}
				confirmLabel="Xác nhận kích hoạt"
				busy={statusMutation.isPending || updateMutation.isPending}
				error={statusDialogError}
				onCancel={() => {
					setStatusDialog(null);
					setStatusDialogError(null);
				}}
				onConfirm={() => void handleConfirmStatusChange()}
			/>

			<ConfirmActionDialog
				open={statusDialog === "archive"}
				title="Lưu trữ biểu mẫu khảo sát?"
				description={`Biểu mẫu “${form.title}” sẽ ngừng tự động kích hoạt và không thể chọn để gửi thủ công. Toàn bộ phản hồi và lịch sử đã thu thập vẫn được giữ nguyên.`}
				warning={`Ảnh hưởng tức thì: ${form.activeRuleCount} quy tắc tự động đang bật sẽ bị tắt và ${form.pendingDispatchCount} lượt chờ nộp sẽ bị hủy.`}
				confirmLabel="Xác nhận lưu trữ"
				cancelLabel="Giữ nguyên"
				busy={statusMutation.isPending}
				error={statusDialogError}
				onCancel={() => {
					setStatusDialog(null);
					setStatusDialogError(null);
				}}
				onConfirm={() => void handleConfirmStatusChange()}
			/>

			<ConfirmActionDialog
				open={blocker.status === "blocked"}
				title="Rời trang khi chưa lưu?"
				description="Bạn có thay đổi chưa lưu trên biểu mẫu khảo sát. Rời trang sẽ làm mất các chỉnh sửa này."
				confirmLabel="Rời trang"
				cancelLabel="Ở lại tiếp tục sửa"
				confirmVariant="destructive"
				onCancel={() => blocker.reset?.()}
				onConfirm={() => blocker.proceed?.()}
			/>
		</section>
	);
}
