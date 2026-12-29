import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
	AI_GRADING_CONFLICT_CODE,
	AI_GRADING_E011_MESSAGE,
	type AiGradingDraftView,
	type EssayAnnotation,
	GRADING_FEEDBACK_AUDIO_ERROR_CODES,
	type GradingFeedbackAudioDraftView,
	type QuizGradeInput,
	SPEAKING_ANALYSIS_ERROR_CODES,
	type SpeakingAnalysisPatchInput,
	type SpeakingTranscriptAnalysisView,
	type TeacherAttemptReview,
	type TeacherAutoSubmission,
} from "@teacher-os/api/contracts";
import { isClassifyQuiz } from "@teacher-os/api/lib/classify";
import {
	criterionLabelForScale,
	estimateObjectiveIeltsBand,
	formatCriterionScoreForScale,
	formatObjectiveIeltsBandValue,
	gradeScaleOf,
	gradingScaleForClassType,
} from "@teacher-os/api/lib/ielts-band";
import { resolveAttemptMediaItems } from "@teacher-os/api/lib/quiz-media";
import { isShadowingQuiz } from "@teacher-os/api/lib/shadowing";
import { MAINTENANCE_CODE } from "@teacher-os/api/maintenance-contracts";
import { canPublishGrade, canReviewGrade } from "@teacher-os/auth/role";
import {
	BackButtonIcon,
	backButtonVariants,
} from "@teacher-os/ui/components/back-button";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { fmtDue, fmtWhen } from "@/components/assignments/assignment-status";
import { StatusTag } from "@/components/assignments/status-tag";
import { AiDraftPanel } from "@/components/grading/ai-draft-panel";
import { AutoSubmissionView } from "@/components/grading/auto-submission-view";
import { GradeForm } from "@/components/grading/grade-form";
import {
	type ConfirmPublishFeedbackAudio,
	PublishGradeConfirmModal,
} from "@/components/grading/publish-grade-confirm-modal";
import { SubmissionView } from "@/components/grading/submission-view";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Modal } from "@/components/ui/modal";
import { PageHead } from "@/components/ui/page-head";
import { SectionLabel } from "@/components/ui/section-label";
import { clearGradingBackup } from "@/hooks/use-grading-auto-save";
import { AI_ENABLED } from "@/lib/features";
import { isHttpError } from "@/lib/kernel-load-state";
import { isNetworkError, NETWORK_ERROR_MESSAGE } from "@/lib/network-error";
import { reauth } from "@/lib/reauth";
import { remindersBaseQueryKey } from "@/lib/repos/dashboard-reminders";
import {
	createAnnotation,
	deleteAnnotation,
	deleteGradingFeedbackAudio,
	fetchGradingFeedbackAudioObjectUrl,
	gradingQueryKey,
	gradingQueueQueryKey,
	patchSpeakingAnalysis,
	retryAiGrading,
	saveDraft,
	saveGrade,
	submissionQueryOptions,
	suggestGradingComment,
	triggerSpeakingAnalysis,
	updateAnnotation,
	uploadGradingFeedbackAudio,
} from "@/lib/repos/grading";
import { kernelQueryKey } from "@/lib/repos/kernel";
import { isWriteLockedError } from "@/lib/write-lock";

export type GradingReturnSource =
	| "grading"
	| "class"
	| "student"
	| "study-pack"
	| "student-stats"
	| "class-stats"
	| "analytics";

function isAutoSubmission(
	submission: TeacherAttemptReview,
): submission is TeacherAutoSubmission {
	return "kind" in submission && submission.kind === "auto";
}

export function validateGradingAttemptSearch(input: {
	from?: string;
	classId?: string;
}): {
	from?: GradingReturnSource;
	classId?: string;
} {
	const rawClassId =
		typeof input.classId === "string" ? input.classId.trim() : "";
	const classId =
		rawClassId.length > 0 && rawClassId.length <= 128 ? rawClassId : undefined;
	return {
		from:
			input.from === "grading" ||
			input.from === "class" ||
			input.from === "student" ||
			input.from === "study-pack" ||
			input.from === "student-stats" ||
			input.from === "class-stats" ||
			input.from === "analytics"
				? input.from
				: undefined,
		...(classId ? { classId } : {}),
	};
}

export const Route = createFileRoute("/_auth/grading/$attemptId")({
	validateSearch: validateGradingAttemptSearch,
	component: GradingRoute,
});

function renderBackLink(
	submission: TeacherAttemptReview,
	from?: GradingReturnSource,
	returnClassId?: string,
) {
	if (from === "student-stats") {
		return (
			<Link
				to="/students/$studentId"
				params={{ studentId: submission.student.id }}
				search={{ tab: "stats" }}
				className={backButtonVariants({ className: "mb-4" })}
			>
				<BackButtonIcon />
				Về thống kê học viên
			</Link>
		);
	}
	if (from === "class-stats") {
		const targetClassId = returnClassId || submission.classId;
		if (targetClassId) {
			return (
				<Link
					to="/classes/$classId"
					params={{ classId: targetClassId }}
					search={{ tab: "stats" }}
					className={backButtonVariants({ className: "mb-4" })}
				>
					<BackButtonIcon />
					Về thống kê lớp
				</Link>
			);
		}
	}
	if (from === "analytics") {
		return (
			<Link
				to="/analytics"
				className={backButtonVariants({ className: "mb-4" })}
			>
				<BackButtonIcon />
				Về thống kê
			</Link>
		);
	}
	if (from === "student") {
		return (
			<Link
				to="/students/$studentId"
				params={{ studentId: submission.student.id }}
				search={{ tab: "assign" }}
				className={backButtonVariants({ className: "mb-4" })}
			>
				<BackButtonIcon />
				Về học viên
			</Link>
		);
	}
	if (from === "grading") {
		return (
			<Link
				to="/grading"
				search={submission.practice ? { mode: "practice" } : undefined}
				className={backButtonVariants({ className: "mb-4" })}
			>
				<BackButtonIcon />
				Về hàng chờ chấm
			</Link>
		);
	}
	if (from === "study-pack" && submission.classId) {
		return (
			<Link
				to="/classes/$classId"
				params={{ classId: submission.classId }}
				search={{
					tab: "study-pack",
					...(submission.classAssignmentId
						? { assignmentId: submission.classAssignmentId }
						: {}),
				}}
				className={backButtonVariants({ className: "mb-4" })}
			>
				<BackButtonIcon />
				Về Self Study Plan
			</Link>
		);
	}
	if (from === "class" && submission.classId) {
		return (
			<Link
				to="/classes/$classId"
				params={{ classId: submission.classId }}
				search={{ tab: "assignments" }}
				className={backButtonVariants({ className: "mb-4" })}
			>
				<BackButtonIcon />
				Về lớp
			</Link>
		);
	}
	if (submission.practice || !submission.classId) {
		return (
			<Link
				to="/grading"
				search={submission.practice ? { mode: "practice" } : undefined}
				className={backButtonVariants({ className: "mb-4" })}
			>
				<BackButtonIcon />
				Về hàng chờ chấm
			</Link>
		);
	}
	return (
		<Link
			to="/classes/$classId"
			params={{ classId: submission.classId }}
			search={{ tab: "assignments" }}
			className={backButtonVariants({ className: "mb-4" })}
		>
			<BackButtonIcon />
			Về lớp
		</Link>
	);
}

/** 409 ở route annotation chỉ có thể là OVERLAP (NOT_SUBMITTED không xảy ra
 * vì trang chỉ mở bài đã nộp) — đọc trạng thái từ `status`, không cần body.
 * 400 thực tế chỉ là TOO_MANY_ANNOTATIONS: client luôn gửi đoạn đã snap theo
 * từ nên INVALID_SPAN không xảy ra từ UI này. */
function annotationErrorMessage(status: number, fallback: string): string {
	if (status === 409) return "Đoạn này trùng với highlight khác.";
	if (status === 400) return "Đã đạt tối đa 200 highlight.";
	if (status === 404) return "Highlight không còn tồn tại — tải lại trang.";
	return fallback;
}

/** 401 ở bất kỳ mutation nào → session hết hạn — quay về đăng nhập. */
function on401Reauth(loadError: Error | null): void {
	if (isHttpError(loadError) && loadError.status === 401) {
		reauth();
	}
}

function isVersionConflict(error: unknown): boolean {
	return (
		isHttpError(error) &&
		error.status === 409 &&
		error.reason === AI_GRADING_CONFLICT_CODE
	);
}

function speakingErrorMessage(err: unknown): string {
	if (!isHttpError(err)) {
		return "Không lưu được thay đổi bài nói. Thử lại.";
	}
	if (err.code === SPEAKING_ANALYSIS_ERROR_CODES.LOCKED) {
		return "Bài đã chốt điểm — không thể chỉnh sửa ghi chú Speaking.";
	}
	if (err.code === "OVERLAP") {
		return "Đoạn đã chọn trùng với ghi chú cùng loại khác.";
	}
	if (err.code === "INVALID_SPAN") {
		return "Không định vị được trích đoạn hợp lệ trên transcript.";
	}
	if (err.code === "SPEAKING_ANALYSIS_IN_PROGRESS") {
		return "Hệ thống đang phân tích bài nói, vui lòng đợi giây lát.";
	}
	if (
		err.status === 429 ||
		err.code === SPEAKING_ANALYSIS_ERROR_CODES.RATE_LIMITED
	) {
		const secs = err.retryAfterSeconds;
		return secs && secs > 0
			? `Bạn thao tác quá nhanh. Vui lòng thử lại sau ${secs} giây.`
			: "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít giây.";
	}
	if (
		(err.status === 503 && err.code !== MAINTENANCE_CODE) ||
		err.code === SPEAKING_ANALYSIS_ERROR_CODES.DISABLED
	) {
		return "Tính năng transcript AI chưa được cấu hình.";
	}
	if (err.status === 403) {
		return "Bạn không có quyền chỉnh sửa phân tích bài nói này.";
	}
	return "Không xử lý được yêu cầu phân tích bài nói. Thử lại.";
}

const AUTO_EXPLANATION_POLL_INTERVAL_MS = 3_500;
const AUTO_EXPLANATION_MAX_POLL_COUNT = 35;
const SPEAKING_ANALYSIS_POLL_INTERVAL_MS = 3_000;
const SPEAKING_ANALYSIS_MAX_POLL_COUNT = 60;

type PostPublishAudioChange =
	| null
	| {
			kind: "replace";
			blob: Blob;
			localUrl: string;
			contentType: string;
			durationSec: number;
			size: number;
			/** Đặt sau khi bước 1 PUT thành công để retry bước 2 không cần upload lại. */
			stagedDraft?: GradingFeedbackAudioDraftView;
	  }
	| { kind: "delete" };

interface SaveGradeMutationVariables {
	input: QuizGradeInput;
	postPublishReplace?: {
		blob: Blob;
		contentType: string;
		durationSec: number;
		stagedDraft?: GradingFeedbackAudioDraftView;
	};
}

function safeRevokeAudioUrl(url: string | null | undefined): void {
	if (!url || typeof URL.revokeObjectURL !== "function") return;
	try {
		URL.revokeObjectURL(url);
	} catch {
		// Bỏ qua trong môi trường test.
	}
}

function GradingRoute() {
	const { attemptId } = Route.useParams();
	const { from, classId } = Route.useSearch();
	const { data, error, isPending, refetch } = useQuery({
		...submissionQueryOptions(attemptId),
		// TOS-33 D3/D5: khi draft đang `ai_processing` (sau khi bấm "Thử chấm
		// lại AI" hoặc vừa nộp), tự poll 1s/lần tới khi rời `ai_processing`.
		// Với bài Speaking đang `processing`/`transcribed`, poll nhẹ 3s (tối đa 60 lần).
		// Với bài tự chấm, poll nhẹ tới khi giải thích AI hoàn tất.
		refetchInterval: (query) => {
			const current = query.state.data;
			if (!current) return false;
			if (isAutoSubmission(current)) {
				return current.explanationStatus === "generating" &&
					query.state.dataUpdateCount <= AUTO_EXPLANATION_MAX_POLL_COUNT
					? AUTO_EXPLANATION_POLL_INTERVAL_MS
					: false;
			}
			if (current.aiDraft?.status === "ai_processing") return 1_000;
			if (
				current.skill === "speaking" &&
				(current.speakingAnalysis?.status === "processing" ||
					current.speakingAnalysis?.status === "transcribed") &&
				query.state.dataUpdateCount <= SPEAKING_ANALYSIS_MAX_POLL_COUNT
			) {
				return SPEAKING_ANALYSIS_POLL_INTERVAL_MS;
			}
			return false;
		},
	});
	const queryClient = useQueryClient();
	const [savedState, setSavedState] = useState<{
		at: string;
		kind: "draft" | "published" | "updated";
	} | null>(null);
	const [pendingPublish, setPendingPublish] = useState<{
		input: QuizGradeInput;
		version: number | null;
	} | null>(null);
	/** Band tổng sống — GradeForm tính từ 4 slider rồi đẩy lên để PageHead
	 * render con số lớn (design `Grading`). */
	const [overall, setOverall] = useState("—");
	/** TOS-33 D4: hộp thoại E-011 + vùng giữ nội dung người dùng đang sửa
	 * ("Bản bạn đang sửa") khi lưu bị chặn 409 do nhân sự khác đã cập nhật. */
	const [conflictOpen, setConflictOpen] = useState(false);
	const [preservedEdit, setPreservedEdit] = useState<QuizGradeInput | null>(
		null,
	);
	/** Tăng chỉ khi người dùng tải lại sau 409 hoặc reset tường minh — giữ nguyên
	 * mount GradeForm trong lúc auto-save tăng draft.version liên tục (#1181). */
	const [formReloadEpoch, setFormReloadEpoch] = useState(0);
	const [autoDraftError, setAutoDraftError] = useState<unknown>(null);
	const latestAutoDraftViewRef = useRef<AiGradingDraftView | null>(null);
	const appendFeedbackRef = useRef<
		((snippet: string) => { inserted: boolean; truncated: boolean }) | null
	>(null);
	const [feedbackLength, setFeedbackLength] = useState(0);
	const [postPublishAudioChange, setPostPublishAudioChange] =
		useState<PostPublishAudioChange>(null);
	const postPublishAudioChangeRef = useRef<PostPublishAudioChange>(null);
	postPublishAudioChangeRef.current = postPublishAudioChange;
	const [prePublishLocalAudioUrl, setPrePublishLocalAudioUrl] = useState<
		string | null
	>(null);

	const clearPostPublishAudioChange = useCallback(
		(opts?: { cleanupStagedOnServer?: boolean; targetAttemptId?: string }) => {
			const prev = postPublishAudioChangeRef.current;
			if (prev?.kind === "replace") {
				safeRevokeAudioUrl(prev.localUrl);
				if (opts?.cleanupStagedOnServer && prev.stagedDraft) {
					void deleteGradingFeedbackAudio(opts.targetAttemptId ?? attemptId, {
						scope: "draft",
					}).catch(() => {});
				}
			}
			postPublishAudioChangeRef.current = null;
			setPostPublishAudioChange(null);
		},
		[attemptId],
	);

	useEffect(() => {
		const currentAttemptId = attemptId;
		return () => {
			const prev = postPublishAudioChangeRef.current;
			if (prev?.kind === "replace") {
				safeRevokeAudioUrl(prev.localUrl);
				if (prev.stagedDraft) {
					void deleteGradingFeedbackAudio(currentAttemptId, {
						scope: "draft",
					}).catch(() => {});
				}
			}
			postPublishAudioChangeRef.current = null;
			setPostPublishAudioChange(null);
			setPrePublishLocalAudioUrl(null);
		};
	}, [attemptId]);

	const setFeedbackAudioDraftCache = (
		nextDraft: GradingFeedbackAudioDraftView | undefined,
	) => {
		queryClient.setQueryData(
			gradingQueryKey(attemptId),
			(old: TeacherAttemptReview | undefined) => {
				if (!old || isAutoSubmission(old)) return old;
				if (!nextDraft) {
					const { feedbackAudioDraft: _removed, ...rest } = old;
					return rest;
				}
				return { ...old, feedbackAudioDraft: nextDraft };
			},
		);
	};

	const cachedKernel = queryClient.getQueryData<{
		viewer?: { role?: string };
	}>(kernelQueryKey);
	const viewerRole = cachedKernel?.viewer?.role ?? "teacher";
	const canPublish = canPublishGrade(viewerRole);
	const canSuggestComment = canReviewGrade(viewerRole);
	/** Cập nhật mảng annotations trong cache submission — dùng chung cho
	 * create/update/delete, cache cũ (chưa có key) giữ nguyên. */
	const setAnnotations = (
		update: (list: EssayAnnotation[]) => EssayAnnotation[],
	) => {
		queryClient.setQueryData(
			gradingQueryKey(attemptId),
			(old: TeacherAttemptReview | undefined) =>
				!old || isAutoSubmission(old)
					? old
					: { ...old, annotations: update(old.annotations ?? []) },
		);
	};

	const mutation = useMutation({
		mutationFn: async ({
			input,
			postPublishReplace,
		}: SaveGradeMutationVariables) => {
			let finalInput = input;
			if (postPublishReplace) {
				let staged = postPublishReplace.stagedDraft;
				if (!staged) {
					staged = await uploadGradingFeedbackAudio(attemptId, {
						blob: postPublishReplace.blob,
						contentType: postPublishReplace.contentType,
						durationSec: postPublishReplace.durationSec,
					});
					setPostPublishAudioChange((prev) =>
						prev && prev.kind === "replace"
							? { ...prev, stagedDraft: staged }
							: prev,
					);
				}
				finalInput = {
					...input,
					feedbackAudioAction: "commit_draft",
					feedbackAudioVersion: staged.version,
				};
			}
			return saveGrade(attemptId, finalInput);
		},
		onMutate() {
			setSavedState(null);
		},
		onSuccess(grade) {
			let wasPublished = false;
			let hadNullDraft = false;
			queryClient.setQueryData(
				gradingQueryKey(attemptId),
				(old: TeacherAttemptReview | undefined) => {
					if (!old || isAutoSubmission(old)) return old;
					wasPublished = old.grade !== null;
					hadNullDraft = old.aiDraft === null;
					const { feedbackAudioDraft: _clearedAudioDraft, ...rest } = old;
					return {
						...rest,
						grade,
						// Gửi/cập nhật điểm → draft sang published + version + 1 ngay trong cache
						// (khớp server để lần sửa điểm tiếp theo không bị kẹt 409).
						aiDraft: old.aiDraft
							? {
									...old.aiDraft,
									status: "published" as const,
									version: old.aiDraft.version + 1,
									publishedAt: grade.gradedAt,
									reviewedScores: grade.scores,
									reviewedFeedback: grade.feedback,
								}
							: null,
					};
				},
			);
			clearPostPublishAudioChange();
			setPrePublishLocalAudioUrl(null);
			setPendingPublish(null);
			clearGradingBackup(`attempt:${attemptId}`);
			if (hadNullDraft) {
				// Nếu `aiDraft` từng là `null` khi mở trang (nhưng AI vừa chèn v1 trước
				// khi publish), refetch ngầm để đồng bộ `aiDraft.version` mới nhất.
				void queryClient.invalidateQueries({
					queryKey: gradingQueryKey(attemptId),
				});
			}
			// Tab Bài tập (kernel snapshot) phải thấy tag "Đã chấm · Band X" mới.
			void queryClient.invalidateQueries({
				queryKey: kernelQueryKey,
				exact: true,
			});
			// Hàng chờ chấm (/grading) cũng phải thấy trạng thái "Đã chấm · Band X" mới (#383).
			void queryClient.invalidateQueries({
				queryKey: gradingQueueQueryKey,
			});
			// Thẻ nhắc chấm quá hạn trên Dashboard cũng phản ánh ngay khi quay về (#960).
			void queryClient.invalidateQueries({
				queryKey: remindersBaseQueryKey,
			});
			setSavedState({
				at: grade.gradedAt,
				kind: wasPublished ? "updated" : "published",
			});
		},
		onError(loadError, variables) {
			on401Reauth(loadError);
			if (isVersionConflict(loadError)) {
				setPendingPublish(null);
				setPreservedEdit({
					scores: variables.input.scores,
					feedback: variables.input.feedback,
				});
				setConflictOpen(true);
				return;
			}
			if (
				isHttpError(loadError) &&
				(loadError.code ?? loadError.reason) ===
					GRADING_FEEDBACK_AUDIO_ERROR_CODES.FEEDBACK_AUDIO_CONFLICT
			) {
				setPostPublishAudioChange((prev) =>
					prev && prev.kind === "replace" && prev.stagedDraft
						? { ...prev, stagedDraft: undefined }
						: prev,
				);
				void queryClient.invalidateQueries({
					queryKey: gradingQueryKey(attemptId),
				});
			}
		},
	});

	/** "Lưu nháp": PATCH draft với version đang thấy (0 khi chưa có draft) —
	 * server lệch version → 409 E-011 (chống lưu đè). */
	const draftMutation = useMutation({
		mutationFn: (input: { patch: Parameters<typeof saveDraft>[1] }) =>
			saveDraft(attemptId, input.patch),
		onMutate() {
			setSavedState(null);
		},
		onSuccess(view: AiGradingDraftView) {
			queryClient.setQueryData(
				gradingQueryKey(attemptId),
				(old: TeacherAttemptReview | undefined) =>
					!old || isAutoSubmission(old) ? old : { ...old, aiDraft: view },
			);
			void queryClient.invalidateQueries({
				queryKey: gradingQueueQueryKey,
			});
			setSavedState({ at: new Date().toISOString(), kind: "draft" });
		},
		onError(loadError, variables) {
			on401Reauth(loadError);
			if (isVersionConflict(loadError)) {
				setPreservedEdit({
					scores: variables.patch.scores,
					feedback: variables.patch.feedback,
				});
				setConflictOpen(true);
			}
		},
	});

	/** "Thử chấm lại AI" (TOS-33 D3/D5): đặt lại draft `ai_processing` và
	 * kích hoạt polling cho tới khi xong. */
	const retryMutation = useMutation({
		mutationFn: () => retryAiGrading(attemptId),
		onSuccess(view: AiGradingDraftView) {
			queryClient.setQueryData(
				gradingQueryKey(attemptId),
				(old: TeacherAttemptReview | undefined) =>
					!old || isAutoSubmission(old) ? old : { ...old, aiDraft: view },
			);
			void queryClient.invalidateQueries({
				queryKey: gradingQueueQueryKey,
			});
		},
		onError(loadError) {
			on401Reauth(loadError);
			if (isVersionConflict(loadError)) {
				setConflictOpen(true);
				return;
			}
			if (isHttpError(loadError) && loadError.status === 401) return;
			// Lúc bị khóa ghi thì lời báo chung đã hiện và nói đúng lý do.
			if (isWriteLockedError(loadError)) return;
			toast.error(
				isNetworkError(loadError)
					? NETWORK_ERROR_MESSAGE
					: "Chưa yêu cầu AI chấm lại được. Vui lòng thử lại.",
			);
		},
	});

	const createMutation = useMutation({
		mutationFn: (input: Parameters<typeof createAnnotation>[1]) =>
			createAnnotation(attemptId, input),
		onSuccess(created) {
			setAnnotations((list) =>
				[...list, created].sort((a, b) => a.start - b.start),
			);
		},
		onError: on401Reauth,
	});
	const updateMutation = useMutation({
		mutationFn: (input: { id: string; note: string }) =>
			updateAnnotation(attemptId, input.id, { note: input.note }),
		onSuccess(updated) {
			setAnnotations((list) =>
				list.map((a) => (a.id === updated.id ? updated : a)),
			);
		},
		onError: on401Reauth,
	});
	const deleteMutation = useMutation({
		mutationFn: (annotationId: string) =>
			deleteAnnotation(attemptId, annotationId),
		onSuccess(_result, annotationId) {
			setAnnotations((list) => list.filter((a) => a.id !== annotationId));
		},
		onError: on401Reauth,
	});

	const setSpeakingAnalysisCache = (view: SpeakingTranscriptAnalysisView) => {
		queryClient.setQueryData(
			gradingQueryKey(attemptId),
			(old: TeacherAttemptReview | undefined) =>
				!old || isAutoSubmission(old)
					? old
					: { ...old, speakingAnalysis: view },
		);
	};

	const triggerSpeakingMutation = useMutation({
		mutationFn: (mode: "full" | "reanalyze") =>
			triggerSpeakingAnalysis(attemptId, { mode }),
		onSuccess: setSpeakingAnalysisCache,
		onError: on401Reauth,
	});

	const patchSpeakingMutation = useMutation({
		mutationFn: (patch: SpeakingAnalysisPatchInput) =>
			patchSpeakingAnalysis(attemptId, patch),
		onSuccess: setSpeakingAnalysisCache,
		onError: on401Reauth,
	});

	if (isPending) {
		return (
			<Card variant="white" className="mt-10">
				Đang tải bài nộp…
			</Card>
		);
	}

	if (!data) {
		const status = isHttpError(error) ? error.status : 0;
		const message =
			status === 404
				? "Không tìm thấy bài nộp này."
				: status === 409
					? "Học viên chưa nộp bài này."
					: status === 400
						? "Đề này được chấm tự động, không cần chấm tay."
						: "Không tải được bài nộp. Thử tải lại trang.";
		return (
			<Card variant="white" className="mx-auto mt-10 max-w-md text-center">
				<p className="text-foreground text-sm">{message}</p>
				<Link
					to="/classes"
					className={backButtonVariants({ className: "mt-4" })}
				>
					<BackButtonIcon />
					Về danh sách lớp
				</Link>
			</Card>
		);
	}

	if (isAutoSubmission(data)) {
		const isShadowing = isShadowingQuiz(data.questions, data.detail.type);
		const isClassify = isClassifyQuiz(data.questions, data.detail.type);
		const ieltsBand = estimateObjectiveIeltsBand({
			skill: data.detail.skill,
			correctCount: data.correctCount,
			totalCount: data.totalCount,
			isShadowing,
			isClassify,
			classType: data.classType,
		});
		return (
			<div className="flex min-w-0 flex-col">
				{renderBackLink(data, from, classId)}
				<PageHead
					kicker={
						<>
							{data.student.name} · {data.className} · Nộp{" "}
							{fmtWhen(data.submittedAt)}
							{data.due ? <> · Hạn {fmtDue(data.due)}</> : null}
						</>
					}
					title={data.title}
					action={
						<div className="flex flex-col items-end gap-1.5 text-right">
							<div className="text-muted-foreground text-sm">Điểm tự chấm</div>
							<div
								data-testid="auto-submission-score"
								className="font-semibold text-4xl tabular-nums leading-none tracking-tight md:text-5xl"
							>
								{data.correctCount}/{data.totalCount}
							</div>
							{ieltsBand ? (
								<div
									data-testid="auto-submission-band"
									className="font-medium text-primary text-sm tabular-nums"
								>
									{ieltsBand.isExact
										? `Band ${formatObjectiveIeltsBandValue(ieltsBand)}`
										: `~Band ${formatObjectiveIeltsBandValue(ieltsBand)} (${ieltsBand.scaledScore}/40)`}
								</div>
							) : null}
							<StatusTag tone="ok">Tự chấm</StatusTag>
						</div>
					}
				/>
				<AutoSubmissionView submission={data} />
			</div>
		);
	}

	const saveError = isNetworkError(mutation.error)
		? NETWORK_ERROR_MESSAGE
		: mutation.error instanceof Error
			? mutation.error.message
			: null;
	const saveErrorCode = isHttpError(mutation.error)
		? (mutation.error.code ?? mutation.error.reason)
		: undefined;
	const friendlySaveError =
		isHttpError(mutation.error) && mutation.error.status === 409
			? isVersionConflict(mutation.error)
				? `${AI_GRADING_CONFLICT_CODE} · ${AI_GRADING_E011_MESSAGE}`
				: saveErrorCode ===
						GRADING_FEEDBACK_AUDIO_ERROR_CODES.FEEDBACK_AUDIO_CONFLICT
					? "Bản ghi âm nhận xét vừa thay đổi ở nơi khác — hãy tải lại trang hoặc kiểm tra lại."
					: "Bài chưa ở trạng thái đã nộp — tải lại trang."
			: isHttpError(mutation.error) && mutation.error.status === 403
				? "Chỉ Giáo viên đứng lớp được chốt trả bài."
				: isHttpError(mutation.error) &&
						(mutation.error.status === 413 ||
							saveErrorCode ===
								GRADING_FEEDBACK_AUDIO_ERROR_CODES.AUDIO_TOO_LARGE)
					? "Bản ghi âm vượt quá giới hạn dung lượng 15 MB."
					: isHttpError(mutation.error) &&
							(mutation.error.status === 415 ||
								saveErrorCode ===
									GRADING_FEEDBACK_AUDIO_ERROR_CODES.UNSUPPORTED_AUDIO_TYPE)
						? "Định dạng bản ghi âm không được hỗ trợ."
						: isHttpError(mutation.error) &&
								(mutation.error.status === 503 ||
									saveErrorCode ===
										GRADING_FEEDBACK_AUDIO_ERROR_CODES.MEDIA_STORAGE_UNAVAILABLE)
							? "Hệ thống lưu trữ âm thanh tạm thời không khả dụng — vui lòng thử lại."
							: saveError;
	const gradingScale =
		data.gradingScale ?? gradingScaleForClassType(data.classType);
	const isCommScale = gradingScale === "communication_100";
	/** GradeForm điền điểm ĐÃ CÔNG BỐ khi có (`data.grade`) cùng thang điểm.
	 * Khi bài cũ từng chấm lệch thang (vd IELTS trên lớp Giao tiếp), không
	 * prefill điểm số lệch thang mà giữ nhận xét và hiện cảnh báo. */
	const draft = data.aiDraft ?? null;
	const gradeMatchesScale =
		data.grade !== null && gradeScaleOf(data.grade) === gradingScale;
	const legacyScaleGrade =
		data.grade !== null && !gradeMatchesScale ? data.grade : null;
	const draftMatchesScale =
		draft !== null && (draft.gradeScale ?? "ielts") === gradingScale;
	const draftInitialGrade = gradeMatchesScale
		? data.grade
		: data.grade !== null
			? {
					...data.grade,
					scores: {},
				}
			: draft
				? {
						scores: !draftMatchesScale
							? {}
							: draft.status === "teacher_reviewing"
								? (draft.reviewedScores ?? {})
								: (draft.reviewedScores ?? draft.aiScores ?? {}),
						feedback:
							draft.status === "teacher_reviewing"
								? draft.reviewedFeedback
								: draft.reviewedFeedback || draft.aiFeedback,
						band: 0,
						gradedAt: draft.publishedAt ?? "",
					}
				: null;
	/** Draft `published` là terminal cho luồng nháp — form hiển thị điểm đã công bố. */
	const draftActive = draft !== null && draft.status !== "published";
	const effectiveDraftError = draftMutation.error ?? autoDraftError;
	const draftError = effectiveDraftError
		? isHttpError(effectiveDraftError)
			? effectiveDraftError.status === 409
				? isVersionConflict(effectiveDraftError)
					? `${AI_GRADING_CONFLICT_CODE} · ${AI_GRADING_E011_MESSAGE}`
					: "Bài đã được gửi điểm hoặc AI đang chấm — tải lại trang để xem bản mới nhất."
				: effectiveDraftError.status === 403
					? "Bạn không có quyền lưu bản nháp bài này."
					: "Không lưu được bản nháp. Thử lại."
			: isNetworkError(effectiveDraftError)
				? NETWORK_ERROR_MESSAGE
				: effectiveDraftError instanceof Error
					? effectiveDraftError.message
					: "Không lưu được bản nháp. Thử lại."
		: null;

	/** Map lỗi annotation thành message thân thiện rồi ném lại — component
	 * highlight hiển thị ngay tại vị trí thao tác (popover/hàng sửa/xác nhận
	 * xoá). 409 ở route này chỉ có thể là OVERLAP (NOT_SUBMITTED không xảy ra
	 * vì trang chỉ mở bài đã nộp). */
	async function withFriendlyError(
		action: Promise<unknown>,
		fallback = "Không lưu được highlight. Thử lại.",
	) {
		try {
			await action;
		} catch (loadError) {
			throw new Error(
				isHttpError(loadError)
					? annotationErrorMessage(loadError.status, fallback)
					: fallback,
			);
		}
	}

	const handleReloadLatest = () => {
		mutation.reset();
		draftMutation.reset();
		retryMutation.reset();
		setAutoDraftError(null);
		setConflictOpen(false);
		clearPostPublishAudioChange({ cleanupStagedOnServer: true });
		setPrePublishLocalAudioUrl(null);
		void refetch().finally(() => {
			setFormReloadEpoch((n) => n + 1);
		});
	};
	const isPublished = data.grade !== null;
	const publishedAudio = data.grade?.feedbackAudio ?? null;
	const draftAudioView = data.feedbackAudioDraft ?? null;
	const stagedReplaceAudio =
		isPublished && postPublishAudioChange?.kind === "replace"
			? {
					type: postPublishAudioChange.contentType,
					size: postPublishAudioChange.size,
					durationSec: postPublishAudioChange.durationSec,
					uploadedAt: postPublishAudioChange.stagedDraft?.updatedAt ?? "staged",
				}
			: null;
	const isPostPublishPendingDelete =
		isPublished && postPublishAudioChange?.kind === "delete";
	const effectiveRecorderAudio = isPublished
		? (stagedReplaceAudio ?? publishedAudio)
		: draftAudioView?.action === "replace"
			? draftAudioView.audio
			: null;
	const effectiveRecorderSyncState = isPublished
		? postPublishAudioChange?.kind === "replace"
			? "staged"
			: "published"
		: "draft";
	const modalFeedbackAudio: ConfirmPublishFeedbackAudio = !isPublished
		? draftAudioView?.action === "replace" && draftAudioView.audio
			? {
					mode: "added",
					durationSec: draftAudioView.audio.durationSec,
					type: draftAudioView.audio.type,
					uploadedAt: draftAudioView.audio.uploadedAt,
					localUrl: prePublishLocalAudioUrl,
				}
			: { mode: "none", durationSec: null }
		: postPublishAudioChange?.kind === "replace"
			? {
					mode: publishedAudio ? "replaced" : "added",
					durationSec: postPublishAudioChange.durationSec,
					type: postPublishAudioChange.contentType,
					localUrl: postPublishAudioChange.localUrl,
				}
			: postPublishAudioChange?.kind === "delete"
				? { mode: "removed", durationSec: null }
				: publishedAudio
					? {
							mode: "kept",
							durationSec: publishedAudio.durationSec,
							type: publishedAudio.type,
							uploadedAt: publishedAudio.uploadedAt,
						}
					: { mode: "none", durationSec: null };
	// Giữ cùng một formKey ổn định cho mọi trạng thái chưa publish (kể cả khi lần auto-save
	// đầu tiên tạo aiDraft từ null -> teacher_reviewing), tránh remount GradeForm giữa lúc gõ (#1181).
	const formKey =
		data.grade !== null
			? `${attemptId}:graded:${data.grade.gradedAt}:${formReloadEpoch}`
			: draftActive && draft.status === "ai_processing"
				? `${attemptId}:ai-processing:${formReloadEpoch}`
				: `${attemptId}:editable:${formReloadEpoch}`;

	return (
		<div className="flex flex-col">
			{renderBackLink(data, from, classId)}
			<PageHead
				kicker={
					<>
						{data.student.name} · {data.className} · Nộp{" "}
						{fmtWhen(data.submittedAt)}
						{data.due ? <> · Hạn {fmtDue(data.due)}</> : null} ·{" "}
						<span data-testid="grading-method-label">
							{isCommScale
								? "Giao tiếp · Thang điểm 100"
								: "IELTS · Thang Band 0–9"}
						</span>
					</>
				}
				title={data.title}
				action={
					<div className="text-right">
						<div className="mb-1 text-muted-foreground text-sm">
							{isCommScale ? "Điểm tổng" : "Band tổng"}
						</div>
						<div
							data-testid="grade-overall-band"
							data-grading-scale={gradingScale}
							aria-live="polite"
							className="font-semibold text-5xl tabular-nums leading-none tracking-tight md:text-6xl"
						>
							{overall}
						</div>
					</div>
				}
			/>

			<div className="grid gap-6 lg:grid-cols-[1.3fr_1fr] lg:items-start">
				<Card className="min-w-0 p-4 sm:p-6">
					<SubmissionView
						submission={data}
						annotation={
							data.skill === "writing"
								? {
										pending:
											createMutation.isPending ||
											updateMutation.isPending ||
											deleteMutation.isPending,
										onCreate: (input) =>
											withFriendlyError(createMutation.mutateAsync(input)),
										onUpdate: (id, note) =>
											withFriendlyError(
												updateMutation.mutateAsync({ id, note }),
											),
										onDelete: (id) =>
											withFriendlyError(
												deleteMutation.mutateAsync(id),
												"Không xoá được highlight. Thử lại.",
											),
									}
								: undefined
						}
						speakingTranscript={
							data.skill === "speaking" &&
							resolveAttemptMediaItems({
								attemptId: data.attemptId,
								media: data.media,
								mediaItems: data.mediaItems,
							}).length > 0
								? {
										attemptId: data.attemptId,
										analysis: data.speakingAnalysis ?? null,
										readOnly: data.grade !== null || !canSuggestComment,
										mutating:
											triggerSpeakingMutation.isPending ||
											patchSpeakingMutation.isPending,
										insertDisabled: mutation.isPending,
										insertDisabledReason: mutation.isPending
											? "Đang lưu điểm cho học viên…"
											: undefined,
										feedbackLength,
										onTriggerAnalysis: async (mode) => {
											try {
												await triggerSpeakingMutation.mutateAsync(mode);
											} catch (err) {
												throw new Error(speakingErrorMessage(err));
											}
										},
										onSaveChanges: async (patch) => {
											try {
												await patchSpeakingMutation.mutateAsync(patch);
											} catch (err) {
												throw new Error(speakingErrorMessage(err));
											}
										},
										onInsertFeedback: (snippet) =>
											appendFeedbackRef.current?.(snippet) ?? {
												inserted: false,
												truncated: false,
											},
									}
								: undefined
						}
					/>
				</Card>
				<div className="flex flex-col gap-6">
					{AI_ENABLED && draft !== null && draft.gradingMode !== "manual" && (
						<AiDraftPanel
							draft={draft}
							skill={data.skill}
							part={data.part}
							gradingScale={gradingScale}
							canRetry={canPublish}
							retrying={retryMutation.isPending}
							onRetry={() => retryMutation.mutate()}
						/>
					)}
					{preservedEdit !== null && (
						<Card
							data-testid="conflict-preserved-draft"
							className="flex flex-col gap-3 border-warn/40 bg-warn/5 p-4 text-sm"
						>
							<div className="flex items-center justify-between gap-2">
								<SectionLabel>Bản bạn đang sửa</SectionLabel>
								<Button
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => setPreservedEdit(null)}
								>
									Ẩn
								</Button>
							</div>
							<p className="text-muted-foreground text-xs">
								Nội dung bạn vừa chỉnh được giữ lại để đối chiếu hoặc chép sang
								bản mới nhất:
							</p>
							{Object.keys(preservedEdit.scores).length > 0 && (
								<dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
									{Object.entries(preservedEdit.scores).map(([key, val]) => (
										<div key={key} className="flex justify-between gap-2">
											<dt className="text-muted-foreground">
												{criterionLabelForScale(
													data.skill,
													key,
													data.part,
													gradingScale,
												)}
											</dt>
											<dd className="font-semibold tabular-nums">
												{formatCriterionScoreForScale(val, gradingScale)}
											</dd>
										</div>
									))}
								</dl>
							)}
							{preservedEdit.feedback.length > 0 && (
								<blockquote className="border-warn/40 border-l-2 pl-3 text-foreground text-sm">
									{preservedEdit.feedback}
								</blockquote>
							)}
						</Card>
					)}
					<Card className="min-w-0 p-4 sm:p-6">
						<GradeForm
							key={formKey}
							skill={data.skill}
							part={data.part}
							gradingScale={gradingScale}
							initial={draftInitialGrade}
							legacyScaleGrade={legacyScaleGrade}
							saving={mutation.isPending}
							error={
								pendingPublish === null && mutation.error
									? friendlySaveError
									: null
							}
							savedAt={savedState?.at ?? null}
							savedKind={savedState?.kind ?? "published"}
							onOverallChange={setOverall}
							canPublish={canPublish}
							canSuggestComment={canSuggestComment}
							suggestResetKey={attemptId}
							appendFeedbackRef={appendFeedbackRef}
							onFeedbackLengthChange={setFeedbackLength}
							hasSpeakingTranscript={
								data.skill === "speaking" &&
								Boolean(data.speakingAnalysis?.transcript.trim().length)
							}
							audioFeedback={{
								audio: effectiveRecorderAudio,
								syncState: effectiveRecorderSyncState,
								hasPublishedPrevious: publishedAudio !== null,
								pendingDelete: isPostPublishPendingDelete,
								resetKey: attemptId,
								externalLocalUrl:
									isPublished && postPublishAudioChange?.kind === "replace"
										? postPublishAudioChange.localUrl
										: null,
								hasPendingPostPublishChange:
									isPublished && postPublishAudioChange !== null,
								onUpload: async (input, { signal }) => {
									if (!isPublished) {
										const nextDraft = await uploadGradingFeedbackAudio(
											attemptId,
											input,
											{ signal },
										);
										setFeedbackAudioDraftCache(nextDraft);
										return;
									}
									const localUrl = URL.createObjectURL(input.blob);
									clearPostPublishAudioChange({ cleanupStagedOnServer: true });
									setPostPublishAudioChange({
										kind: "replace",
										blob: input.blob,
										localUrl,
										contentType: input.contentType,
										durationSec: input.durationSec,
										size: input.blob.size,
									});
								},
								onDelete: async () => {
									if (!isPublished) {
										const remaining = await deleteGradingFeedbackAudio(
											attemptId,
											{ scope: "effective" },
										);
										setFeedbackAudioDraftCache(remaining ?? undefined);
										return;
									}
									clearPostPublishAudioChange({ cleanupStagedOnServer: true });
									if (publishedAudio !== null) {
										setPostPublishAudioChange({ kind: "delete" });
									}
								},
								onUndo: () => {
									clearPostPublishAudioChange({ cleanupStagedOnServer: true });
								},
								onFetchAudioUrl: (signal) =>
									fetchGradingFeedbackAudioObjectUrl(attemptId, {
										source: isPublished ? "published" : "draft",
										signal,
									}),
								onLocalUrlChange: setPrePublishLocalAudioUrl,
								onUnauthorized: reauth,
							}}
							onSuggestComment={({
								tone,
								language,
								scores,
								existingFeedback,
								signal,
							}) =>
								suggestGradingComment(
									attemptId,
									{ tone, language, scores, existingFeedback },
									undefined,
									signal,
								)
							}
							isPublished={data.grade !== null}
							hasExistingDraft={draft?.status === "teacher_reviewing"}
							aiProcessing={draft?.status === "ai_processing"}
							onSave={(input, latestVersion) => {
								mutation.reset();
								const resolvedVersion =
									draft !== null
										? (latestVersion ?? draft.version)
										: latestVersion !== undefined && latestVersion > 0
											? latestVersion
											: null;
								setPendingPublish({
									input,
									version: resolvedVersion,
								});
							}}
							savingDraft={draftMutation.isPending}
							draftError={draftError}
							onSaveDraft={(input) =>
								draftMutation.mutate({
									patch: { ...input, version: draft ? draft.version : 0 },
								})
							}
							autoSave={{
								storageKey: `attempt:${attemptId}`,
								serverVersion: draft ? draft.version : 0,
								serverUpdatedAt: draft?.publishedAt ?? null,
								publishLocked: pendingPublish !== null || mutation.isPending,
								saveDraft: async (input, version) => {
									setSavedState(null);
									setAutoDraftError(null);
									try {
										const view = await saveDraft(attemptId, {
											...input,
											version,
										});
										latestAutoDraftViewRef.current = view;
										const savedAtIso = new Date().toISOString();
										return { version: view.version, savedAt: savedAtIso };
									} catch (err) {
										setAutoDraftError(err);
										throw err;
									}
								},
								onSaved: (result) => {
									const view = latestAutoDraftViewRef.current;
									if (view && view.version === result.version) {
										queryClient.setQueryData(
											gradingQueryKey(attemptId),
											(old: TeacherAttemptReview | undefined) =>
												!old || isAutoSubmission(old)
													? old
													: { ...old, aiDraft: view },
										);
										void queryClient.invalidateQueries({
											queryKey: gradingQueueQueryKey,
										});
									}
									setSavedState({
										at: result.savedAt ?? new Date().toISOString(),
										kind: "draft",
									});
								},
								onConflict: (loadError, input) => {
									if (isVersionConflict(loadError)) {
										setPreservedEdit({
											scores: input.scores,
											feedback: input.feedback,
										});
										setConflictOpen(true);
									}
								},
								onUnauthorized: () => reauth(),
								onReload: handleReloadLatest,
							}}
						/>
					</Card>
				</div>
			</div>
			<PublishGradeConfirmModal
				open={pendingPublish !== null}
				isUpdate={data.grade !== null}
				studentName={data.student.name}
				title={data.title}
				skill={data.skill}
				part={data.part}
				gradingScale={gradingScale}
				payload={pendingPublish?.input ?? null}
				annotationCount={data.annotations?.length ?? 0}
				submitting={mutation.isPending}
				error={
					pendingPublish !== null && mutation.error ? friendlySaveError : null
				}
				feedbackAudio={modalFeedbackAudio}
				onFetchAudioUrl={
					modalFeedbackAudio.mode !== "none" &&
					modalFeedbackAudio.mode !== "removed" &&
					!modalFeedbackAudio.localUrl
						? (signal) =>
								fetchGradingFeedbackAudioObjectUrl(attemptId, {
									source: isPublished ? "published" : "draft",
									signal,
								})
						: undefined
				}
				onUnauthorized={reauth}
				onCancel={() => {
					if (!mutation.isPending) {
						if (
							mutation.error &&
							postPublishAudioChange?.kind === "replace" &&
							postPublishAudioChange.stagedDraft
						) {
							void deleteGradingFeedbackAudio(attemptId, {
								scope: "draft",
							}).catch(() => {});
							setPostPublishAudioChange((prev) =>
								prev && prev.kind === "replace"
									? { ...prev, stagedDraft: undefined }
									: prev,
							);
						}
						mutation.reset();
						setPendingPublish(null);
					}
				}}
				onConfirm={() => {
					if (!pendingPublish || mutation.isPending) return;
					const baseInput: QuizGradeInput =
						pendingPublish.version !== null
							? { ...pendingPublish.input, version: pendingPublish.version }
							: pendingPublish.input;
					if (!isPublished) {
						if (draftAudioView?.action === "replace") {
							mutation.mutate({
								input: {
									...baseInput,
									feedbackAudioAction: "commit_draft",
									feedbackAudioVersion: draftAudioView.version,
								},
							});
							return;
						}
						mutation.mutate({
							input: { ...baseInput, feedbackAudioAction: "keep" },
						});
						return;
					}
					if (postPublishAudioChange?.kind === "replace") {
						mutation.mutate({
							input: baseInput,
							postPublishReplace: {
								blob: postPublishAudioChange.blob,
								contentType: postPublishAudioChange.contentType,
								durationSec: postPublishAudioChange.durationSec,
								stagedDraft: postPublishAudioChange.stagedDraft,
							},
						});
						return;
					}
					if (postPublishAudioChange?.kind === "delete") {
						mutation.mutate({
							input: { ...baseInput, feedbackAudioAction: "delete" },
						});
						return;
					}
					mutation.mutate({
						input: { ...baseInput, feedbackAudioAction: "keep" },
					});
				}}
			/>
			<Modal
				open={conflictOpen}
				onClose={() => setConflictOpen(false)}
				title="Xung đột cập nhật điểm chấm (E-selfomy-alignment-011)"
				footer={
					<Button
						type="button"
						data-testid="reload-latest-draft"
						onClick={handleReloadLatest}
					>
						Tải lại bản mới nhất
					</Button>
				}
			>
				<p data-testid="conflict-dialog-message" className="text-sm">
					<span className="font-mono font-semibold text-warn text-xs">
						{AI_GRADING_CONFLICT_CODE}
					</span>{" "}
					· {AI_GRADING_E011_MESSAGE}
				</p>
				{preservedEdit !== null && (
					<div className="rounded-md border border-border bg-muted/40 p-3 text-xs">
						<p className="mb-1 font-medium text-foreground">
							Bản bạn đang sửa được giữ lại trên màn hình sau khi tải lại:
						</p>
						{preservedEdit.feedback.length > 0 && (
							<p className="text-muted-foreground">{preservedEdit.feedback}</p>
						)}
					</div>
				)}
			</Modal>
		</div>
	);
}
