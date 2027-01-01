import { useQueryClient } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import { ACCOUNT_ERROR_CODES } from "@teacher-os/api/contracts";
import {
	FEEDBACK_ERROR_CODES,
	type StudentFeedbackAnswerInput,
	type StudentFeedbackPendingItem,
} from "@teacher-os/api/feedback-contracts";
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { toast } from "sonner";
import {
	type StudentFeedbackAnswerDraft,
	StudentFeedbackModal,
} from "@/components/feedback/student-feedback-modal";
import { useFeedbackPlacementBlocking } from "@/lib/feedback-modal-gate";
import { subscribeFeedbackReopen } from "@/lib/feedback-reopen-request";
import {
	getSnoozedFeedbackDispatchIds,
	markFeedbackSessionSnoozed,
} from "@/lib/feedback-snooze-storage";
import { isHttpError } from "@/lib/query-client";
import {
	listOutstandingFeedback,
	removeOutstandingFeedback,
	useDismissStudentFeedback,
	useStudentPendingFeedback,
	useSubmitStudentFeedback,
} from "@/lib/repos/feedback";
import { useStudentMe, useStudentOrgs } from "@/lib/repos/student";
import {
	getActiveStudentOrgId,
	subscribeActiveStudentOrg,
} from "@/lib/student-org-storage";

const SUPPRESSED_PATH_PREFIXES = [
	"/onboarding",
	"/placement-test",
	"/learn/quizzes",
] as const;

const VOCAB_SESSION_PATH_RE = /^\/practice\/vocabulary\/[^/]+\/session(?:\/|$)/;

export function isFeedbackSuppressedPath(pathname: string): boolean {
	const normalized = pathname.replace(/^\/student(?=\/|$)/, "") || "/";
	if (
		SUPPRESSED_PATH_PREFIXES.some(
			(prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`),
		)
	) {
		return true;
	}
	return VOCAB_SESSION_PATH_RE.test(normalized);
}

const OTHER_DIALOG_SELECTOR =
	'[role="dialog"][aria-modal="true"]:not([data-testid="student-feedback-modal"])';

function useOtherModalOpen(): boolean {
	const [otherOpen, setOtherOpen] = useState(false);

	useEffect(() => {
		if (typeof document === "undefined") return;
		const check = () => {
			setOtherOpen(Boolean(document.querySelector(OTHER_DIALOG_SELECTOR)));
		};
		check();
		const observer = new MutationObserver(check);
		observer.observe(document.body, {
			childList: true,
			subtree: true,
			attributes: true,
			attributeFilter: ["role", "aria-modal", "data-testid"],
		});
		return () => observer.disconnect();
	}, []);

	return otherOpen;
}

export function StudentFeedbackPopupHost({
	userId: userIdProp,
}: {
	userId?: string;
} = {}) {
	const pathname = useRouterState({
		select: (s) => s.location.pathname,
	});
	const meQuery = useStudentMe();
	const orgsQuery = useStudentOrgs();
	const activeOrgId = useSyncExternalStore(
		subscribeActiveStudentOrg,
		getActiveStudentOrgId,
		getActiveStudentOrgId,
	);
	const placementBlocking = useFeedbackPlacementBlocking(pathname);
	const otherModalOpen = useOtherModalOpen();

	const me = meQuery.data;
	const isWrongRole =
		isHttpError(meQuery.error) &&
		meQuery.error.code === ACCOUNT_ERROR_CODES.TEACHER_ON_STUDENT_PORTAL;
	const isOrgAligned = !activeOrgId || me?.student.orgId === activeOrgId;
	const isSuppressedRoute = isFeedbackSuppressedPath(pathname);

	const canFetchPending =
		!meQuery.isLoading &&
		!meQuery.error &&
		!isWrongRole &&
		me?.student.onboardingCompletedAt != null &&
		isOrgAligned &&
		!isSuppressedRoute &&
		!placementBlocking;

	const pendingQuery = useStudentPendingFeedback({
		enabled: canFetchPending,
		orgId: me?.student.orgId ?? activeOrgId,
	});
	const queryClient = useQueryClient();
	const submitMutation = useSubmitStudentFeedback();
	const dismissMutation = useDismissStudentFeedback();

	const [modalState, setModalState] = useState<"form" | "thank_you">("form");
	const [resolvedDispatchIds, setResolvedDispatchIds] = useState<string[]>([]);
	const [sessionSnoozedLocally, setSessionSnoozedLocally] = useState<string[]>(
		[],
	);
	const [thankYouDispatch, setThankYouDispatch] =
		useState<StudentFeedbackPendingItem | null>(null);
	const [thankYouRemaining, setThankYouRemaining] = useState(0);
	const [thankYouTotal, setThankYouTotal] = useState(0);
	const [thankYouPos, setThankYouPos] = useState(1);
	const [openSessionResolvedCount, setOpenSessionResolvedCount] = useState(0);

	const [versionNotice, setVersionNotice] = useState<string | null>(null);
	const [submitError, setSubmitError] = useState<string | null>(null);
	/** Học viên bấm mở lại từ thẻ nhắc: hiện cả khảo sát đã hoãn trong phiên. */
	const [reopened, setReopened] = useState(false);
	const [pinnedDispatchId, setPinnedDispatchId] = useState<string | null>(null);
	/** Câu trả lời nhập dở, còn nguyên khi đóng popup rồi mở lại. */
	const [liveDraftByDispatch, setLiveDraftByDispatch] = useState<
		Record<string, Record<string, StudentFeedbackAnswerDraft>>
	>({});

	const userId = userIdProp?.trim() || me?.student.id || "";
	const resolvedOrgId = pendingQuery.data?.orgId ?? me?.student.orgId ?? "";
	const sessionKey = pendingQuery.data?.sessionKey ?? null;

	const scopeKey = `${userId}:${resolvedOrgId}`;
	const lastScopeKeyRef = useRef(scopeKey);

	// Reset per-org/session local ephemeral state when org or user changes.
	useEffect(() => {
		if (lastScopeKeyRef.current === scopeKey) return;
		lastScopeKeyRef.current = scopeKey;
		setModalState("form");
		setThankYouDispatch(null);
		setResolvedDispatchIds([]);
		setSessionSnoozedLocally([]);
		setOpenSessionResolvedCount(0);
		setVersionNotice(null);
		setSubmitError(null);
		setReopened(false);
		setLiveDraftByDispatch({});
	}, [scopeKey]);

	const canReopen = canFetchPending && !otherModalOpen;
	useEffect(() => {
		if (!canReopen) return;
		return subscribeFeedbackReopen(() => {
			setSubmitError(null);
			setVersionNotice(null);
			setReopened(true);
		});
	}, [canReopen]);

	const visibleQueue = useMemo(() => {
		const resolved = new Set(resolvedDispatchIds);
		if (reopened) {
			return listOutstandingFeedback(pendingQuery.data).filter(
				(it) => !resolved.has(it.dispatchId),
			);
		}
		const rawItems = pendingQuery.data?.items ?? [];
		if (rawItems.length === 0) return [];
		const storageSnoozed = userId
			? new Set(
					getSnoozedFeedbackDispatchIds(userId, resolvedOrgId, sessionKey),
				)
			: new Set<string>();
		const localSnoozed = new Set(sessionSnoozedLocally);

		return rawItems.filter(
			(it) =>
				!storageSnoozed.has(it.dispatchId) &&
				!localSnoozed.has(it.dispatchId) &&
				!resolved.has(it.dispatchId),
		);
	}, [
		pendingQuery.data,
		reopened,
		userId,
		resolvedOrgId,
		sessionKey,
		sessionSnoozedLocally,
		resolvedDispatchIds,
	]);

	// Hạ cờ khi hết khảo sát hoặc rời sang trang không được hiện popup, để popup
	// không tự bật lại ở trang sau.
	const queueDrained = modalState === "form" && visibleQueue.length === 0;
	useEffect(() => {
		if (reopened && (!canFetchPending || queueDrained)) setReopened(false);
	}, [reopened, canFetchPending, queueDrained]);

	// Khảo sát đang mở được ghim lại: lần tải lại hàng đợi có thể đổi thứ tự, và
	// không được thay form khi học viên đang điền dở.
	const currentFormItem =
		visibleQueue.find((it) => it.dispatchId === pinnedDispatchId) ??
		visibleQueue[0] ??
		null;
	const canShowPopup =
		canFetchPending &&
		!otherModalOpen &&
		(modalState === "thank_you"
			? thankYouDispatch !== null
			: currentFormItem !== null);

	const openFormDispatchId =
		canShowPopup && modalState === "form"
			? (currentFormItem?.dispatchId ?? null)
			: null;
	useEffect(() => {
		setPinnedDispatchId(openFormDispatchId);
	}, [openFormDispatchId]);

	const activeItem =
		modalState === "thank_you" ? thankYouDispatch : currentFormItem;
	const queueTotal =
		modalState === "thank_you"
			? thankYouTotal
			: openSessionResolvedCount + visibleQueue.length;
	const queuePosition =
		modalState === "thank_you" ? thankYouPos : openSessionResolvedCount + 1;
	const remainingAfterCurrent =
		modalState === "thank_you"
			? thankYouRemaining
			: Math.max(0, visibleQueue.length - 1);

	useEffect(() => {
		if (!canShowPopup && openSessionResolvedCount > 0) {
			setOpenSessionResolvedCount(0);
		}
	}, [canShowPopup, openSessionResolvedCount]);

	const multiOrg = (orgsQuery.data?.length ?? 0) > 1;

	const handleDefer = useCallback(() => {
		if (!activeItem) return;
		const pendingIds =
			modalState === "thank_you"
				? visibleQueue.map((it) => it.dispatchId)
				: Array.from(
						new Set([
							activeItem.dispatchId,
							...visibleQueue.map((it) => it.dispatchId),
						]),
					);

		if (pendingIds.length > 0) {
			if (userId) {
				markFeedbackSessionSnoozed(
					userId,
					resolvedOrgId,
					sessionKey,
					pendingIds,
				);
			}
			setSessionSnoozedLocally((prev) =>
				Array.from(new Set([...prev, ...pendingIds])),
			);
		}
		setReopened(false);
		setModalState("form");
		setThankYouDispatch(null);
		setOpenSessionResolvedCount(0);
		setSubmitError(null);
		setVersionNotice(null);

		const firstPendingId = pendingIds[0];
		if (firstPendingId) {
			dismissMutation.mutate(
				{ dispatchId: firstPendingId },
				{
					onError: () => {
						// Session snooze already applied in sessionStorage so modal stays closed.
					},
				},
			);
		}
	}, [
		activeItem,
		modalState,
		visibleQueue,
		userId,
		resolvedOrgId,
		sessionKey,
		dismissMutation,
	]);

	const markResolved = useCallback(
		(dispatchId: string) => {
			setResolvedDispatchIds((prev) => [...prev, dispatchId]);
			removeOutstandingFeedback(queryClient, dispatchId);
		},
		[queryClient],
	);

	const handleSubmit = useCallback(
		async (answers: StudentFeedbackAnswerInput[]) => {
			if (!currentFormItem) return;
			const target = currentFormItem;
			const remaining = Math.max(0, visibleQueue.length - 1);
			setSubmitError(null);
			setVersionNotice(null);

			try {
				await submitMutation.mutateAsync({
					dispatchId: target.dispatchId,
					payload: {
						formVersion: target.form.version,
						answers,
					},
				});
				markResolved(target.dispatchId);
				const currentPos = openSessionResolvedCount + 1;
				const currentTotal = openSessionResolvedCount + visibleQueue.length;
				setThankYouDispatch(target);
				setThankYouRemaining(remaining);
				setThankYouTotal(currentTotal);
				setThankYouPos(currentPos);
				setOpenSessionResolvedCount((c) => c + 1);
				setModalState("thank_you");
			} catch (err) {
				if (isHttpError(err)) {
					if (err.code === FEEDBACK_ERROR_CODES.FORM_VERSION_CHANGED) {
						setVersionNotice(
							"Biểu mẫu vừa được cập nhật nội dung mới. Các câu trả lời bạn đã nhập đã được giữ lại — vui lòng kiểm tra và gửi lại.",
						);
						void pendingQuery.refetch();
						return;
					}
					if (
						err.code === FEEDBACK_ERROR_CODES.DISPATCH_ALREADY_RESOLVED ||
						err.code === FEEDBACK_ERROR_CODES.DISPATCH_NOT_FOUND ||
						err.code === FEEDBACK_ERROR_CODES.FORM_NOT_ACTIVE
					) {
						toast.info("Khảo sát này đã được xử lý hoặc đóng trước đó.");
						markResolved(target.dispatchId);
						void pendingQuery.refetch();
						return;
					}
				}
				setSubmitError(
					"Không gửi được phản hồi. Vui lòng kiểm tra kết nối và thử lại.",
				);
			}
		},
		[
			currentFormItem,
			visibleQueue.length,
			openSessionResolvedCount,
			submitMutation,
			markResolved,
			pendingQuery,
		],
	);

	const handleContinueNext = useCallback(() => {
		setModalState("form");
		setThankYouDispatch(null);
		setSubmitError(null);
		setVersionNotice(null);
	}, []);

	const handleDoneThankYou = useCallback(() => {
		setModalState("form");
		setThankYouDispatch(null);
		setOpenSessionResolvedCount(0);
		setSubmitError(null);
		setVersionNotice(null);
	}, []);

	const handleAnswersSnapshot = useCallback(
		(drafts: Record<string, StudentFeedbackAnswerDraft>) => {
			if (!activeItem) return;
			setLiveDraftByDispatch((prev) => ({
				...prev,
				[activeItem.dispatchId]: drafts,
			}));
		},
		[activeItem],
	);

	return (
		<StudentFeedbackModal
			open={canShowPopup}
			item={activeItem}
			queuePosition={queuePosition}
			queueTotal={queueTotal}
			remainingAfterCurrent={remainingAfterCurrent}
			multiOrg={multiOrg}
			modalState={modalState}
			initialAnswers={
				activeItem ? liveDraftByDispatch[activeItem.dispatchId] : undefined
			}
			versionUpdatedNotice={versionNotice}
			submitError={submitError}
			isSubmitting={submitMutation.isPending}
			onAnswersSnapshot={handleAnswersSnapshot}
			onSubmit={(ans) => void handleSubmit(ans)}
			onDefer={handleDefer}
			onContinueNext={handleContinueNext}
			onDoneThankYou={handleDoneThankYou}
		/>
	);
}
