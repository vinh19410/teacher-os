import { Link, useBlocker, useNavigate } from "@tanstack/react-router";
import {
	BackButtonIcon,
	backButtonVariants,
} from "@teacher-os/ui/components/back-button";
import {
	useAdminFeedbackTargetOrgs,
	useCreateAdminFeedbackFormMutation,
} from "@teacher-os/ui/components/feedback/feedback-api";
import { useFeedbackWords } from "@teacher-os/ui/components/feedback/feedback-client";
import {
	areDraftsEqual,
	createEmptyDraft,
	draftToCreateInput,
	type FeedbackBuilderValidationErrors,
	type FeedbackDraftState,
	FeedbackFormBuilder,
	validateFeedbackDraft,
} from "@teacher-os/ui/components/feedback/feedback-form-builder";
import {
	ConfirmActionDialog,
	FeedbackStatusBadge,
	feedbackErrorMessage,
	useFeedbackPageClass,
	useMediaQuery,
} from "@teacher-os/ui/components/feedback/feedback-ui-utils";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { CheckCircle2, Eye, Save } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";

export function FeedbackNewPage() {
	const words = useFeedbackWords();
	const navigate = useNavigate();
	const pageClass = useFeedbackPageClass();
	const isXl = useMediaQuery("(min-width: 1280px)", true);
	const orgsQuery = useAdminFeedbackTargetOrgs();
	const orgs = orgsQuery.data?.items ?? [];

	const initialDraft = useMemo(() => createEmptyDraft(null), []);
	const [draft, setDraft] = useState<FeedbackDraftState>(initialDraft);
	const [validationErrors, setValidationErrors] = useState<
		FeedbackBuilderValidationErrors | undefined
	>(undefined);
	const [mobilePreviewOpen, setMobilePreviewOpen] = useState(false);
	const bypassBlockerRef = useRef(false);

	const createMutation = useCreateAdminFeedbackFormMutation();
	const isDirty = !areDraftsEqual(draft, initialDraft);

	const blocker = useBlocker({
		shouldBlockFn: () => !bypassBlockerRef.current && isDirty,
		enableBeforeUnload: () => !bypassBlockerRef.current && isDirty,
		withResolver: true,
	});

	const handleSubmit = async (status: "draft" | "active") => {
		const check = validateFeedbackDraft(draft, status === "active");
		if (!check.ok) {
			setValidationErrors(check.errors);
			toast.error(
				status === "active"
					? "Vui lòng hoàn thành thông tin và có ít nhất 1 câu hỏi hợp lệ trước khi kích hoạt."
					: "Biểu mẫu còn thông tin chưa hợp lệ. Vui lòng kiểm tra lại.",
			);
			return;
		}
		setValidationErrors(undefined);

		try {
			const res = await createMutation.mutateAsync(
				draftToCreateInput(draft, status),
			);
			toast.success(
				status === "active"
					? `Đã tạo và kích hoạt ${words.form} khảo sát.`
					: "Đã lưu bản nháp khảo sát.",
			);
			bypassBlockerRef.current = true;
			void navigate({
				to: "/feedback/$formId",
				params: { formId: res.form.id },
				search: { tab: "builder" },
			});
		} catch (err) {
			toast.error(
				feedbackErrorMessage(
					err,
					`Không thể tạo ${words.form} khảo sát.`,
					words,
				),
			);
		}
	};

	const busy = createMutation.isPending;

	return (
		<section
			aria-label={`Tạo ${words.form} khảo sát mới`}
			data-testid="feedback-builder-page"
			className={pageClass}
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
						<h1 className="font-semibold text-2xl text-foreground tracking-tight">
							Tạo {words.form} khảo sát mới
						</h1>
						<FeedbackStatusBadge status="draft" />
						{isDirty && (
							<span className="inline-flex items-center gap-1.5 text-muted-foreground text-xs">
								<span
									aria-hidden="true"
									className="inline-block size-2 rounded-full bg-warn"
								/>
								Có thay đổi chưa lưu
							</span>
						)}
					</div>
				</div>

				<div className="flex flex-wrap items-center gap-2 lg:shrink-0">
					{!isXl && (
						<Button
							type="button"
							variant="outline"
							data-testid="feedback-open-mobile-preview-btn"
							onClick={() => setMobilePreviewOpen(true)}
							className="min-h-11 sm:min-h-9"
						>
							<Eye aria-hidden="true" className="size-4" />
							Xem trước {words.popup}
						</Button>
					)}
					<Button
						type="button"
						variant="outline"
						disabled={busy}
						data-testid="feedback-save-btn"
						onClick={() => void handleSubmit("draft")}
						className="min-h-11 sm:min-h-9"
					>
						<Save aria-hidden="true" className="size-4" />
						{busy ? "Đang lưu…" : "Lưu bản nháp"}
					</Button>
					<Button
						type="button"
						disabled={busy}
						data-testid="feedback-activate-btn"
						onClick={() => void handleSubmit("active")}
						className="min-h-11 sm:min-h-9"
					>
						<CheckCircle2 aria-hidden="true" className="size-4" />
						Kích hoạt {words.form}
					</Button>
				</div>
			</div>

			<FeedbackFormBuilder
				draft={draft}
				onChange={(next) => {
					setDraft(next);
					if (validationErrors) setValidationErrors(undefined);
				}}
				orgs={orgs}
				formStatus="draft"
				validationErrors={validationErrors}
				mobilePreviewOpen={mobilePreviewOpen}
				onCloseMobilePreview={() => setMobilePreviewOpen(false)}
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
