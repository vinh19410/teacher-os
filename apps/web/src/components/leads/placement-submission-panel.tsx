import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatCourseDisplayName } from "@teacher-os/api/course-contracts";
import { formatBand, ieltsOverallBand } from "@teacher-os/api/lib/ielts-band";
import { MAINTENANCE_CODE } from "@teacher-os/api/maintenance-contracts";
import {
	buildPlacementZaloText,
	computePlacementFinal,
	emptySpeakingCriterionComments,
	emptyWritingCriterionComments,
	isIeltsSpeakingRubric,
	isIeltsWritingRubric,
	locatePlacementErrors,
	PLACEMENT_SPEAKING_RUBRIC,
	PLACEMENT_TEACHER_FEEDBACK_MAX,
	PLACEMENT_WRITING_RUBRIC,
	type PlacementPublishedWritingPart,
	type PlacementSpeakingCriterionComments,
	type PlacementSpeakingError,
	type PlacementSubmissionDetail,
	type PlacementSubmissionDraftData,
	type PlacementSubmissionDraftResponse,
	type PlacementTeacherGrade,
	type PlacementWritingCriterionComments,
	type PlacementWritingError,
	placementSubmissionDraftDataSchema,
} from "@teacher-os/api/placement-test-contracts";
import { canPublishGrade } from "@teacher-os/auth/role";
import {
	ChevronDown,
	ChevronUp,
	FileDown,
	FileText,
	RefreshCw,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { AiCommentSuggester } from "@/components/grading/ai-comment-suggester";
import {
	GradingAutoSaveBadge,
	GradingDraftRecoveryBanner,
} from "@/components/grading/grading-auto-save-status";
import { Button } from "@/components/ui/button";
import { Select, Textarea } from "@/components/ui/field";
import { useGradingAutoSave } from "@/hooks/use-grading-auto-save";
import { cn } from "@/lib/cn";
import { isHttpError } from "@/lib/kernel-load-state";
import { reauth } from "@/lib/reauth";
import {
	activeCourseCatalogQueryKey,
	activeCourseCatalogQueryOptions,
	courseErrorMessage,
} from "@/lib/repos/courses";
import { kernelQueryKey } from "@/lib/repos/kernel";
import {
	fetchLeadPlacementSubmission,
	gradeLeadPlacementSubmission,
	leadPlacementSubmissionQueryKey,
	leadsAllQueryKey,
	resolvePlacementSubmissionMediaUrl,
	retryLeadPlacementAi,
	saveLeadPlacementDraft,
	suggestLeadPlacementComment,
} from "@/lib/repos/leads";
import {
	fetchStudentPlacementSubmission,
	gradeStudentPlacementSubmission,
	resolveStudentPlacementMediaUrl,
	retryStudentPlacementAi,
	saveStudentPlacementDraft,
	studentPlacementSubmissionQueryKey,
	suggestStudentPlacementComment,
} from "@/lib/repos/student-placement";
import { PlacementAiStatusBanner } from "./placement-ai-status-banner";
import { PlacementErrorHighlighter } from "./placement-error-highlighter";
import { normalizePlacementErrorsForSkill } from "./placement-error-utils";
import { PlacementGradingActionBar } from "./placement-grading-action-bar";
import {
	IeltsSkillGradingSection,
	PlacementBandBadge,
} from "./placement-grading-fields";
import { PlacementOverviewSection } from "./placement-overview-section";

/** Chu kỳ poll khi AI đang phân tích lỗi (#730, #800). */
export const PLACEMENT_AI_POLL_MS = 4000;

export type NullablePlacementWritingRubric = {
	task: number | null;
	coherence: number | null;
	lexical: number | null;
	grammar: number | null;
};

export type NullablePlacementSpeakingRubric = {
	fluency: number | null;
	lexical: number | null;
	grammar: number | null;
	pronunciation: number | null;
};

function emptyWritingRubric(): NullablePlacementWritingRubric {
	return { task: null, coherence: null, lexical: null, grammar: null };
}

function emptySpeakingRubric(): NullablePlacementSpeakingRubric {
	return {
		fluency: null,
		lexical: null,
		grammar: null,
		pronunciation: null,
	};
}

function hydrateWritingCriterionComments(
	comments: PlacementWritingCriterionComments | null | undefined,
): PlacementWritingCriterionComments {
	const empty = emptyWritingCriterionComments();
	if (!comments) return empty;
	return {
		task: comments.task ?? "",
		coherence: comments.coherence ?? "",
		lexical: comments.lexical ?? "",
		grammar: comments.grammar ?? "",
	};
}

function hydrateSpeakingCriterionComments(
	comments: PlacementSpeakingCriterionComments | null | undefined,
): PlacementSpeakingCriterionComments {
	const empty = emptySpeakingCriterionComments();
	if (!comments) return empty;
	return {
		fluency: comments.fluency ?? "",
		lexical: comments.lexical ?? "",
		grammar: comments.grammar ?? "",
		pronunciation: comments.pronunciation ?? "",
	};
}

function trimWritingCriterionComments(
	comments: PlacementWritingCriterionComments,
): PlacementWritingCriterionComments {
	return {
		task: comments.task.trim(),
		coherence: comments.coherence.trim(),
		lexical: comments.lexical.trim(),
		grammar: comments.grammar.trim(),
	};
}

function trimSpeakingCriterionComments(
	comments: PlacementSpeakingCriterionComments,
): PlacementSpeakingCriterionComments {
	return {
		fluency: comments.fluency.trim(),
		lexical: comments.lexical.trim(),
		grammar: comments.grammar.trim(),
		pronunciation: comments.pronunciation.trim(),
	};
}

type GradingState = {
	writingRubric: NullablePlacementWritingRubric;
	writingScore: number | null;
	writingCriterionComments: PlacementWritingCriterionComments;
	speakingRubric: NullablePlacementSpeakingRubric;
	speakingScore: number | null;
	speakingCriterionComments: PlacementSpeakingCriterionComments;
	includeSpeaking: boolean;
	writingErrors: PlacementWritingError[];
	speakingErrors: PlacementSpeakingError[];
};

/**
 * Trạng thái chấm khởi tạo:
 * - Lỗi: đã chốt (`writingErrors !== null`) → lấy lỗi đã lưu; chưa chốt → lấy
 *   lỗi từ nháp AI (nếu có). Lỗi luôn được định vị lại và chuẩn hóa theo 4
 *   tiêu chí IELTS của từng kỹ năng.
 * - Điểm IELTS: chỉ prefill khi bài đã chấm theo rubric IELTS; bài chưa chấm
 *   hoặc bài cũ (thang legacy /15, /20) luôn khởi tạo rỗng (`null`) để giáo
 *   viên tự chấm theo thang IELTS 0–9.
 * - Nhận xét từng tiêu chí: lấy từ submission nếu đã lưu, ngược lại khởi tạo rỗng.
 */
export function initialPlacementGrading(
	submission: PlacementSubmissionDetail,
): GradingState {
	const useAi = submission.writingErrors === null;
	const aiWriting = useAi ? submission.aiWriting : null;
	const aiSpeaking = useAi ? submission.aiSpeaking : null;
	const ieltsWriting = isIeltsWritingRubric(submission.writingRubric)
		? submission.writingRubric
		: null;
	const ieltsSpeaking = isIeltsSpeakingRubric(submission.speakingRubric)
		? submission.speakingRubric
		: null;
	const base: GradingState = {
		writingRubric: ieltsWriting
			? {
					task: ieltsWriting.task,
					coherence: ieltsWriting.coherence,
					lexical: ieltsWriting.lexical,
					grammar: ieltsWriting.grammar,
				}
			: emptyWritingRubric(),
		writingScore: ieltsWriting ? (submission.writingScore ?? null) : null,
		writingCriterionComments: hydrateWritingCriterionComments(
			submission.writingCriterionComments,
		),
		speakingRubric: ieltsSpeaking
			? {
					fluency: ieltsSpeaking.fluency,
					lexical: ieltsSpeaking.lexical,
					grammar: ieltsSpeaking.grammar,
					pronunciation: ieltsSpeaking.pronunciation,
				}
			: emptySpeakingRubric(),
		speakingScore: ieltsSpeaking ? (submission.speakingScore ?? null) : null,
		speakingCriterionComments: hydrateSpeakingCriterionComments(
			submission.speakingCriterionComments,
		),
		includeSpeaking:
			submission.gradedAt !== null
				? submission.speakingRubric !== null
				: submission.speakingStatus === "uploaded",
		writingErrors: normalizePlacementErrorsForSkill(
			locatePlacementErrors(
				submission.writingText,
				aiWriting?.errors ?? submission.writingErrors ?? [],
			),
			"writing",
		),
		speakingErrors: normalizePlacementErrorsForSkill(
			locatePlacementErrors(
				submission.speakingTranscript,
				aiSpeaking?.errors ?? submission.speakingErrors ?? [],
			),
			"speaking",
		),
	};

	const draft = submission.draftJson;
	if (!draft) return base;

	return {
		writingRubric: draft.writingRubric
			? {
					task: draft.writingRubric.task ?? null,
					coherence: draft.writingRubric.coherence ?? null,
					lexical: draft.writingRubric.lexical ?? null,
					grammar: draft.writingRubric.grammar ?? null,
				}
			: base.writingRubric,
		writingScore:
			draft.writingScore !== undefined ? draft.writingScore : base.writingScore,
		writingCriterionComments: draft.writingCriterionComments
			? hydrateWritingCriterionComments(draft.writingCriterionComments)
			: base.writingCriterionComments,
		speakingRubric:
			draft.speakingRubric !== undefined
				? draft.speakingRubric
					? {
							fluency: draft.speakingRubric.fluency ?? null,
							lexical: draft.speakingRubric.lexical ?? null,
							grammar: draft.speakingRubric.grammar ?? null,
							pronunciation: draft.speakingRubric.pronunciation ?? null,
						}
					: emptySpeakingRubric()
				: base.speakingRubric,
		speakingScore:
			draft.speakingScore !== undefined
				? draft.speakingScore
				: base.speakingScore,
		speakingCriterionComments:
			draft.speakingCriterionComments !== undefined
				? hydrateSpeakingCriterionComments(draft.speakingCriterionComments)
				: base.speakingCriterionComments,
		includeSpeaking:
			draft.includeSpeaking !== undefined
				? draft.includeSpeaking
				: base.includeSpeaking,
		writingErrors:
			draft.writingErrors !== undefined
				? normalizePlacementErrorsForSkill(
						locatePlacementErrors(submission.writingText, draft.writingErrors),
						"writing",
					)
				: base.writingErrors,
		speakingErrors:
			draft.speakingErrors !== undefined
				? normalizePlacementErrorsForSkill(
						locatePlacementErrors(
							submission.speakingTranscript,
							draft.speakingErrors,
						),
						"speaking",
					)
				: base.speakingErrors,
	};
}

function validatePlacementDraftBackup(
	raw: unknown,
): PlacementSubmissionDraftData | null {
	const parsed = placementSubmissionDraftDataSchema.safeParse(raw);
	return parsed.success ? parsed.data : null;
}

function initialDraftPayloadFromSubmission(
	submission: PlacementSubmissionDetail,
): PlacementSubmissionDraftData {
	const state = initialPlacementGrading(submission);
	return {
		writingRubric: state.writingRubric,
		writingScore: state.writingScore,
		writingCriterionComments: state.writingCriterionComments,
		includeSpeaking: state.includeSpeaking,
		speakingRubric: state.includeSpeaking ? state.speakingRubric : null,
		speakingScore: state.includeSpeaking ? state.speakingScore : null,
		speakingCriterionComments: state.includeSpeaking
			? state.speakingCriterionComments
			: null,
		courseId:
			submission.draftJson?.courseId !== undefined
				? submission.draftJson.courseId
				: (submission.finalCourseId ?? null),
		teacherFeedback:
			submission.draftJson?.teacherFeedback !== undefined
				? submission.draftJson.teacherFeedback
				: submission.teacherFeedback,
		writingErrors: state.writingErrors,
		speakingErrors: state.includeSpeaking ? state.speakingErrors : [],
	};
}

function hydrationKeyOf(s: PlacementSubmissionDetail): string {
	return `${s.id}:${s.gradedAt ?? "pending"}:${s.finalCourseId ?? "no-course"}:${s.aiDraftedAt ?? "no-ai"}`;
}

/** Bài có nguồn để AI phân tích lỗi (bài viết hoặc file nói đã upload/transcript). */
function hasAiSourceOf(s: PlacementSubmissionDetail): boolean {
	return (
		s.writingText.trim().length > 0 ||
		s.speakingStatus === "uploaded" ||
		s.speakingTranscript.trim().length > 0
	);
}

const EMAIL_STATUS_TEXT = {
	sent: "Đã gửi email kết quả cho học viên.",
	failed: "Gửi email kết quả lỗi — hãy tải phiếu PDF gửi qua Zalo.",
	skipped: "Học viên không có email — hãy tải phiếu PDF gửi qua Zalo.",
} as const;

export type PlacementSubmissionSubject =
	| { kind: "lead"; id: string }
	| { kind: "student"; id: string };

export type PlacementSubmissionPanelProps = {
	onGraded?: (detail: PlacementSubmissionDetail) => void;
	emptyFallback?: ReactNode;
	readOnly?: boolean;
} & (
	| { subject: PlacementSubmissionSubject; leadId?: never; studentId?: never }
	| { leadId: string; studentId?: never; subject?: never }
	| { studentId: string; leadId?: never; subject?: never }
);

export function PlacementSubmissionPanel(props: PlacementSubmissionPanelProps) {
	const resolvedSubject: PlacementSubmissionSubject =
		props.subject ??
		(props.studentId !== undefined
			? { kind: "student", id: props.studentId }
			: { kind: "lead", id: props.leadId });

	const queryClient = useQueryClient();
	const query = useQuery({
		queryKey:
			resolvedSubject.kind === "student"
				? studentPlacementSubmissionQueryKey(resolvedSubject.id)
				: leadPlacementSubmissionQueryKey(resolvedSubject.id),
		queryFn: ({ signal }) =>
			resolvedSubject.kind === "student"
				? fetchStudentPlacementSubmission(resolvedSubject.id, undefined, signal)
				: fetchLeadPlacementSubmission(resolvedSubject.id, undefined, signal),
		refetchInterval: (q) =>
			q.state.data?.aiStatus === "processing" ? PLACEMENT_AI_POLL_MS : false,
	});

	useEffect(() => {
		if (isHttpError(query.error) && query.error.status === 401) {
			reauth();
		}
	}, [query.error]);

	if (query.isPending) {
		return (
			<div aria-busy="true" className="space-y-3 motion-safe:animate-pulse">
				<span className="sr-only">
					Đang tải chi tiết bài kiểm tra đầu vào...
				</span>
				<div
					aria-hidden="true"
					className="h-6 w-64 max-w-full rounded-md bg-muted"
				/>
				<div
					aria-hidden="true"
					className="grid grid-cols-2 gap-2 sm:grid-cols-6"
				>
					{["l", "g", "r", "w", "s", "c"].map((k) => (
						<div key={k} className="h-20 rounded-lg bg-muted" />
					))}
				</div>
				<div aria-hidden="true" className="h-48 rounded-xl bg-muted" />
			</div>
		);
	}

	if (query.isError) {
		if (isHttpError(query.error) && query.error.status === 404) {
			return props.emptyFallback ?? null;
		}
		// Lượt hỏi lại định kỳ bị lỗi thì giữ form, để không mất phần đang chấm.
		if (!query.data) {
			return (
				<div
					role="alert"
					className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-destructive text-xs"
				>
					Không tải được chi tiết bài làm Entry Test.
				</div>
			);
		}
	}

	return (
		<PlacementSubmissionBody
			subject={resolvedSubject}
			submission={query.data}
			readOnly={props.readOnly}
			onReload={() => query.refetch()}
			onDraftSynced={(draftJson, draftVersion, draftUpdatedAt) => {
				const qKey =
					resolvedSubject.kind === "student"
						? studentPlacementSubmissionQueryKey(resolvedSubject.id)
						: leadPlacementSubmissionQueryKey(resolvedSubject.id);
				queryClient.setQueryData<PlacementSubmissionDetail>(qKey, (old) =>
					old
						? {
								...old,
								draftJson,
								draftVersion,
								draftUpdatedAt,
							}
						: old,
				);
			}}
			onSaved={(updated, action) => {
				if (resolvedSubject.kind === "student") {
					queryClient.setQueryData(
						studentPlacementSubmissionQueryKey(resolvedSubject.id),
						updated,
					);
					void queryClient.invalidateQueries({
						queryKey: studentPlacementSubmissionQueryKey(resolvedSubject.id),
					});
				} else {
					queryClient.setQueryData(
						leadPlacementSubmissionQueryKey(resolvedSubject.id),
						updated,
					);
					void queryClient.invalidateQueries({ queryKey: leadsAllQueryKey });
				}
				if (action === "grade") {
					props.onGraded?.(updated);
				}
			}}
		/>
	);
}

function PlacementSubmissionBody({
	subject,
	submission,
	readOnly = false,
	onSaved,
	onReload,
	onDraftSynced,
}: {
	subject: PlacementSubmissionSubject;
	submission: PlacementSubmissionDetail;
	readOnly?: boolean;
	onSaved: (
		updated: PlacementSubmissionDetail,
		action: "grade" | "retry",
	) => void;
	onReload: () => Promise<unknown>;
	onDraftSynced: (
		draftJson: PlacementSubmissionDraftData,
		draftVersion: number,
		draftUpdatedAt: string,
	) => void;
}) {
	const queryClient = useQueryClient();
	const [initial] = useState(() => initialPlacementGrading(submission));
	const [writingRubric, setWritingRubric] =
		useState<NullablePlacementWritingRubric>(initial.writingRubric);
	const [writingScore, setWritingScore] = useState<number | null>(
		initial.writingScore,
	);
	const [writingCriterionComments, setWritingCriterionComments] =
		useState<PlacementWritingCriterionComments>(
			initial.writingCriterionComments,
		);
	const [includeSpeaking, setIncludeSpeaking] = useState<boolean>(
		initial.includeSpeaking,
	);
	const [speakingRubric, setSpeakingRubric] =
		useState<NullablePlacementSpeakingRubric>(initial.speakingRubric);
	const [speakingScore, setSpeakingScore] = useState<number | null>(
		initial.speakingScore,
	);
	const [speakingCriterionComments, setSpeakingCriterionComments] =
		useState<PlacementSpeakingCriterionComments>(
			initial.speakingCriterionComments,
		);
	const [writingErrors, setWritingErrors] = useState<PlacementWritingError[]>(
		initial.writingErrors,
	);
	const [speakingErrors, setSpeakingErrors] = useState<
		PlacementSpeakingError[]
	>(initial.speakingErrors);
	const [teacherFeedback, setTeacherFeedback] = useState(
		() => submission.draftJson?.teacherFeedback ?? submission.teacherFeedback,
	);
	const [selectedCourseId, setSelectedCourseId] = useState<string>(
		() => submission.draftJson?.courseId ?? submission.finalCourseId ?? "",
	);
	const coursesQuery = useQuery(activeCourseCatalogQueryOptions());
	useEffect(() => {
		if (isHttpError(coursesQuery.error) && coursesQuery.error.status === 401) {
			reauth();
		}
	}, [coursesQuery.error]);
	// Giáo viên đã sửa form (rubric/điểm/khóa/lỗi/nhận xét) kể từ lần hydrate gần nhất.
	const [dirty, setDirty] = useState(() => submission.draftJson != null);
	// Danh sách lỗi AI mới về khi form đang sửa → chờ giáo viên bấm "Áp dụng lỗi AI".
	const [draftPending, setDraftPending] = useState(false);
	// Tăng mỗi lần re-hydrate form → remount rubric để trạng thái mở/đóng nhận xét
	// từng tiêu chí trở về canonical (mở chỉ khi có nội dung đã lưu).
	const [formEpoch, setFormEpoch] = useState(0);
	const reloadPendingRef = useRef(false);
	const [flushingForPublish, setFlushingForPublish] = useState(false);
	const flushingForPublishRef = useRef(false);
	const [publishingGrade, setPublishingGrade] = useState(false);
	const latestDraftResponseRef =
		useRef<PlacementSubmissionDraftResponse | null>(null);

	const serverBaseline = useMemo(
		() => initialDraftPayloadFromSubmission(submission),
		[submission],
	);

	const buildDraftPayload = (
		overrides?: Partial<{
			writingRubric: NullablePlacementWritingRubric;
			writingScore: number | null;
			writingCriterionComments: PlacementWritingCriterionComments;
			includeSpeaking: boolean;
			speakingRubric: NullablePlacementSpeakingRubric;
			speakingScore: number | null;
			speakingCriterionComments: PlacementSpeakingCriterionComments;
			writingErrors: PlacementWritingError[];
			speakingErrors: PlacementSpeakingError[];
			teacherFeedback: string;
			selectedCourseId: string;
		}>,
	): PlacementSubmissionDraftData => {
		const nextIncludeSpeaking = overrides?.includeSpeaking ?? includeSpeaking;
		const nextCourseId = (
			overrides?.selectedCourseId ?? selectedCourseId
		).trim();
		const nextWritingErrors = overrides?.writingErrors ?? writingErrors;
		const nextSpeakingErrors = overrides?.speakingErrors ?? speakingErrors;
		return {
			writingRubric: overrides?.writingRubric ?? writingRubric,
			writingScore:
				overrides && "writingScore" in overrides
					? (overrides.writingScore ?? null)
					: writingScore,
			writingCriterionComments:
				overrides?.writingCriterionComments ?? writingCriterionComments,
			includeSpeaking: nextIncludeSpeaking,
			speakingRubric: nextIncludeSpeaking
				? (overrides?.speakingRubric ?? speakingRubric)
				: null,
			speakingScore: nextIncludeSpeaking
				? overrides && "speakingScore" in overrides
					? (overrides.speakingScore ?? null)
					: speakingScore
				: null,
			speakingCriterionComments: nextIncludeSpeaking
				? (overrides?.speakingCriterionComments ?? speakingCriterionComments)
				: null,
			courseId: nextCourseId.length > 0 ? nextCourseId : null,
			teacherFeedback: overrides?.teacherFeedback ?? teacherFeedback,
			writingErrors: normalizePlacementErrorsForSkill(
				nextWritingErrors,
				"writing",
			),
			speakingErrors: nextIncludeSpeaking
				? normalizePlacementErrorsForSkill(nextSpeakingErrors, "speaking")
				: [],
		};
	};

	const autoSave = useGradingAutoSave<PlacementSubmissionDraftData>({
		storageKey: `placement:${submission.id}`,
		enabled: true,
		serverVersion: submission.draftVersion ?? 0,
		serverUpdatedAt: submission.draftUpdatedAt ?? submission.gradedAt ?? null,
		serverBaseline,
		publishLocked: flushingForPublish || publishingGrade,
		validateBackup: validatePlacementDraftBackup,
		saveDraft: async (draft, expectedDraftVersion) => {
			const res =
				subject.kind === "student"
					? await saveStudentPlacementDraft(subject.id, {
							expectedDraftVersion,
							draft,
						})
					: await saveLeadPlacementDraft(subject.id, {
							expectedDraftVersion,
							draft,
						});
			latestDraftResponseRef.current = res;
			return { version: res.draftVersion, savedAt: res.draftUpdatedAt };
		},
		onSaved: (result) => {
			const res = latestDraftResponseRef.current;
			if (res && res.draftVersion === result.version) {
				onDraftSynced(res.draftJson, res.draftVersion, res.draftUpdatedAt);
			}
		},
		onUnauthorized: () => reauth(),
	});

	const touchAndAutoSave = (
		overrides?: Parameters<typeof buildDraftPayload>[0],
	) => {
		setDirty(true);
		autoSave.scheduleSave(buildDraftPayload(overrides));
	};

	// Media playback qua Blob URL với credentials: "include" (hỗ trợ cross-origin web<->api dev/prod)
	const [mediaBlobUrl, setMediaBlobUrl] = useState<string | null>(null);
	const [mediaLoading, setMediaLoading] = useState(false);
	const [mediaError, setMediaError] = useState<string | null>(null);
	const [mediaRetryTick, setMediaRetryTick] = useState(0);
	const [copiedZalo, setCopiedZalo] = useState(false);
	const copyZaloTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const mountedRef = useRef(true);
	const [writingPromptOpen, setWritingPromptOpen] = useState(true);
	const [exportingPdf, setExportingPdf] = useState(false);
	const exportingPdfRef = useRef(false);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			if (copyZaloTimerRef.current !== null) {
				clearTimeout(copyZaloTimerRef.current);
				copyZaloTimerRef.current = null;
			}
		};
	}, []);

	// Khởi tạo lại form khi đổi bài, khi vừa chốt, hoặc khi kết quả AI mới về.
	// Kết quả AI mới về lúc form đang sửa → KHÔNG ghi đè, chỉ mời áp dụng lỗi.
	const hydratedRef = useRef({
		key: hydrationKeyOf(submission),
		id: submission.id,
		gradedAt: submission.gradedAt,
	});
	useEffect(() => {
		const hydrationKey = hydrationKeyOf(submission);
		const prev = hydratedRef.current;
		const forceReload = reloadPendingRef.current;
		if (!forceReload && prev.key === hydrationKey) return;
		reloadPendingRef.current = false;
		hydratedRef.current = {
			key: hydrationKey,
			id: submission.id,
			gradedAt: submission.gradedAt,
		};
		const onlyNewAiDraft =
			!forceReload &&
			prev.id === submission.id &&
			prev.gradedAt === submission.gradedAt;
		if (onlyNewAiDraft && dirty) {
			setDraftPending(true);
			return;
		}
		setDirty(submission.draftJson != null);
		setDraftPending(false);
		setFormEpoch((n) => n + 1);
		const next = initialPlacementGrading(submission);
		setWritingRubric(next.writingRubric);
		setWritingScore(next.writingScore);
		setWritingCriterionComments(next.writingCriterionComments);
		setIncludeSpeaking(next.includeSpeaking);
		setSpeakingRubric(next.speakingRubric);
		setSpeakingScore(next.speakingScore);
		setSpeakingCriterionComments(next.speakingCriterionComments);
		setWritingErrors(next.writingErrors);
		setSpeakingErrors(next.speakingErrors);
		setTeacherFeedback(
			submission.draftJson?.teacherFeedback ?? submission.teacherFeedback,
		);
		setSelectedCourseId(
			submission.draftJson?.courseId ?? submission.finalCourseId ?? "",
		);
		if (forceReload) {
			autoSave.reset(submission.draftVersion ?? 0);
		}
	}, [submission, dirty, autoSave.reset]);

	const applyLocalBackup = () => {
		const backup = autoSave.restoreBackup();
		if (!backup) return;
		const mergedSubmission: PlacementSubmissionDetail = {
			...submission,
			draftJson: backup,
		};
		const next = initialPlacementGrading(mergedSubmission);
		const nextFeedback =
			backup.teacherFeedback !== undefined
				? backup.teacherFeedback
				: teacherFeedback;
		const nextCourse =
			backup.courseId !== undefined
				? (backup.courseId ?? "")
				: selectedCourseId;
		setWritingRubric(next.writingRubric);
		setWritingScore(next.writingScore);
		setWritingCriterionComments(next.writingCriterionComments);
		setIncludeSpeaking(next.includeSpeaking);
		setSpeakingRubric(next.speakingRubric);
		setSpeakingScore(next.speakingScore);
		setSpeakingCriterionComments(next.speakingCriterionComments);
		setWritingErrors(next.writingErrors);
		setSpeakingErrors(next.speakingErrors);
		setTeacherFeedback(nextFeedback);
		setSelectedCourseId(nextCourse);
		setFormEpoch((n) => n + 1);
		setDirty(true);
		autoSave.scheduleSave(
			buildDraftPayload({
				writingRubric: next.writingRubric,
				writingScore: next.writingScore,
				writingCriterionComments: next.writingCriterionComments,
				includeSpeaking: next.includeSpeaking,
				speakingRubric: next.speakingRubric,
				speakingScore: next.speakingScore,
				speakingCriterionComments: next.speakingCriterionComments,
				writingErrors: next.writingErrors,
				speakingErrors: next.speakingErrors,
				teacherFeedback: nextFeedback,
				selectedCourseId: nextCourse,
			}),
		);
	};

	const handleReloadAfterConflict = () => {
		reloadPendingRef.current = true;
		void onReload();
	};

	/** Chỉ cập nhật danh sách lỗi từ AI, KHÔNG chạm vào điểm hay nhận xét. */
	const applyAiDraft = () => {
		let nextWritingErrors = writingErrors;
		let nextSpeakingErrors = speakingErrors;
		if (submission.aiWriting) {
			nextWritingErrors = normalizePlacementErrorsForSkill(
				locatePlacementErrors(
					submission.writingText,
					submission.aiWriting.errors,
				),
				"writing",
			);
			setWritingErrors(nextWritingErrors);
		}
		if (submission.aiSpeaking) {
			nextSpeakingErrors = normalizePlacementErrorsForSkill(
				locatePlacementErrors(
					submission.speakingTranscript,
					submission.aiSpeaking.errors,
				),
				"speaking",
			);
			setSpeakingErrors(nextSpeakingErrors);
		}
		setDraftPending(false);
		touchAndAutoSave({
			writingErrors: nextWritingErrors,
			speakingErrors: nextSpeakingErrors,
		});
	};

	useEffect(() => {
		const resolved =
			subject.kind === "student"
				? (resolvePlacementSubmissionMediaUrl(submission.speakingMediaUrl) ??
					(submission.speakingStatus === "uploaded"
						? resolveStudentPlacementMediaUrl(subject.id)
						: null))
				: resolvePlacementSubmissionMediaUrl(submission.speakingMediaUrl);
		if (submission.speakingStatus !== "uploaded" || !resolved) {
			setMediaBlobUrl(null);
			setMediaError(null);
			return;
		}
		let cancelled = false;
		let createdUrl: string | null = null;
		setMediaLoading(true);
		setMediaError(null);

		fetch(resolved, { credentials: "include" })
			.then(async (res) => {
				if (!res.ok) {
					throw new Error(`HTTP ${res.status}`);
				}
				return res.blob();
			})
			.then((blob) => {
				if (cancelled) return;
				createdUrl = URL.createObjectURL(blob);
				setMediaBlobUrl(createdUrl);
			})
			.catch(() => {
				if (!cancelled) {
					setMediaError("Không tải được file ghi âm Speaking.");
				}
			})
			.finally(() => {
				if (!cancelled) setMediaLoading(false);
			});

		return () => {
			cancelled = true;
			if (createdUrl) {
				URL.revokeObjectURL(createdUrl);
			}
		};
	}, [
		subject.kind,
		subject.id,
		submission.speakingStatus,
		submission.speakingMediaUrl,
		mediaRetryTick,
	]);

	const handleWritingCriterionChange = (key: string, next: number | null) => {
		const updated: NullablePlacementWritingRubric = {
			...writingRubric,
			[key]: next,
		};
		setWritingRubric(updated);
		let nextWritingScore = writingScore;
		if (
			updated.task !== null &&
			updated.coherence !== null &&
			updated.lexical !== null &&
			updated.grammar !== null
		) {
			nextWritingScore = ieltsOverallBand([
				updated.task,
				updated.coherence,
				updated.lexical,
				updated.grammar,
			]);
			setWritingScore(nextWritingScore);
		}
		touchAndAutoSave({
			writingRubric: updated,
			writingScore: nextWritingScore,
		});
	};

	const handleSpeakingCriterionChange = (key: string, next: number | null) => {
		const updated: NullablePlacementSpeakingRubric = {
			...speakingRubric,
			[key]: next,
		};
		setSpeakingRubric(updated);
		let nextSpeakingScore = speakingScore;
		if (
			updated.fluency !== null &&
			updated.lexical !== null &&
			updated.grammar !== null &&
			updated.pronunciation !== null
		) {
			nextSpeakingScore = ieltsOverallBand([
				updated.fluency,
				updated.lexical,
				updated.grammar,
				updated.pronunciation,
			]);
			setSpeakingScore(nextSpeakingScore);
		}
		touchAndAutoSave({
			speakingRubric: updated,
			speakingScore: nextSpeakingScore,
		});
	};

	const handleWritingCriterionCommentChange = (key: string, next: string) => {
		const updated: PlacementWritingCriterionComments = {
			...writingCriterionComments,
			[key]: next,
		};
		setWritingCriterionComments(updated);
		touchAndAutoSave({ writingCriterionComments: updated });
	};

	const handleSpeakingCriterionCommentChange = (key: string, next: string) => {
		const updated: PlacementSpeakingCriterionComments = {
			...speakingCriterionComments,
			[key]: next,
		};
		setSpeakingCriterionComments(updated);
		touchAndAutoSave({ speakingCriterionComments: updated });
	};

	const hasCompleteWriting =
		writingRubric.task !== null &&
		writingRubric.coherence !== null &&
		writingRubric.lexical !== null &&
		writingRubric.grammar !== null &&
		writingScore !== null;

	const hasCompleteSpeaking =
		!includeSpeaking ||
		(speakingRubric.fluency !== null &&
			speakingRubric.lexical !== null &&
			speakingRubric.grammar !== null &&
			speakingRubric.pronunciation !== null &&
			speakingScore !== null);

	const writingFilled = Object.values(writingRubric).filter(
		(band) => band !== null,
	).length;
	const speakingFilled = Object.values(speakingRubric).filter(
		(band) => band !== null,
	).length;

	const activeCategories = coursesQuery.data?.categories ?? [];
	const activeCourseDisplayById = new Map<string, string>();
	for (const cat of activeCategories) {
		for (const course of cat.courses) {
			activeCourseDisplayById.set(
				course.id,
				formatCourseDisplayName(cat.name, course.name),
			);
		}
	}
	const savedHiddenCourse =
		submission.finalCourseId &&
		!coursesQuery.isPending &&
		!coursesQuery.isError &&
		!activeCourseDisplayById.has(submission.finalCourseId)
			? {
					id: submission.finalCourseId,
					displayName:
						submission.finalDisplayCourse ?? submission.finalCourseId,
				}
			: null;
	const selectedDisplayCourse = selectedCourseId
		? (activeCourseDisplayById.get(selectedCourseId) ??
			(savedHiddenCourse && savedHiddenCourse.id === selectedCourseId
				? savedHiddenCourse.displayName
				: submission.finalCourseId === selectedCourseId
					? (submission.finalDisplayCourse ?? null)
					: null))
		: null;

	const hasSelectedCourse = selectedCourseId.trim().length > 0;
	const canSave =
		hasCompleteWriting && hasCompleteSpeaking && hasSelectedCourse;
	const activeSpeakingScore = includeSpeaking ? speakingScore : null;

	const previewFinal = computePlacementFinal({
		objective: submission.objective,
		bands: submission.snapshot.bands,
		writingScore,
		speakingScore: activeSpeakingScore,
	});

	const gradeMutation = useMutation({
		mutationFn: () => {
			if (!canSave) {
				throw new Error("INCOMPLETE_IELTS_GRADE");
			}
			const payload: PlacementTeacherGrade = {
				writingRubric: {
					task: writingRubric.task as number,
					coherence: writingRubric.coherence as number,
					lexical: writingRubric.lexical as number,
					grammar: writingRubric.grammar as number,
				},
				writingScore: writingScore as number,
				writingCriterionComments: trimWritingCriterionComments(
					writingCriterionComments,
				),
				speakingRubric: includeSpeaking
					? {
							fluency: speakingRubric.fluency as number,
							lexical: speakingRubric.lexical as number,
							grammar: speakingRubric.grammar as number,
							pronunciation: speakingRubric.pronunciation as number,
						}
					: null,
				speakingScore: includeSpeaking ? (speakingScore as number) : null,
				speakingCriterionComments: includeSpeaking
					? trimSpeakingCriterionComments(speakingCriterionComments)
					: null,
				courseId: selectedCourseId.trim(),
				teacherFeedback: teacherFeedback.trim(),
				writingErrors: normalizePlacementErrorsForSkill(
					writingErrors,
					"writing",
				),
				speakingErrors: includeSpeaking
					? normalizePlacementErrorsForSkill(speakingErrors, "speaking")
					: [],
			};
			return subject.kind === "student"
				? gradeStudentPlacementSubmission(subject.id, payload)
				: gradeLeadPlacementSubmission(subject.id, payload);
		},
		onSuccess: (updated) => {
			setPublishingGrade(false);
			autoSave.markPublished(updated.draftVersion);
			setDirty(false);
			toast.success("Đã lưu kết quả chấm bài kiểm tra đầu vào.");
			onSaved(updated, "grade");
		},
		onError: (err) => {
			setPublishingGrade(false);
			autoSave.releasePublishLock();
			if (isHttpError(err) && err.status === 401) {
				reauth();
				return;
			}
			const code =
				err &&
				typeof err === "object" &&
				"code" in err &&
				typeof err.code === "string"
					? err.code
					: null;
			if (code === "COURSE_INACTIVE" || code === "COURSE_NOT_FOUND") {
				void queryClient.invalidateQueries({
					queryKey: activeCourseCatalogQueryKey,
				});
			}
			toast.error(
				courseErrorMessage(err, "Không thể lưu điểm chấm. Vui lòng thử lại."),
			);
		},
	});

	const handleFinalSave = async () => {
		if (gradeMutation.isPending || flushingForPublishRef.current || !canSave) {
			return;
		}
		flushingForPublishRef.current = true;
		setFlushingForPublish(true);
		try {
			const prep = await autoSave.prepareForPublish();
			if (prep.conflict) {
				autoSave.releasePublishLock();
				toast.error(
					"Phiên bản nháp đã bị thay đổi từ tab hoặc người dùng khác — hãy tải lại trước khi chốt.",
				);
				return;
			}
			setPublishingGrade(true);
			gradeMutation.mutate();
		} finally {
			flushingForPublishRef.current = false;
			setFlushingForPublish(false);
		}
	};

	const retryMutation = useMutation({
		mutationFn: () =>
			subject.kind === "student"
				? retryStudentPlacementAi(subject.id)
				: retryLeadPlacementAi(subject.id),
		onSuccess: (updated) => {
			toast.success("Đã gửi yêu cầu AI phân tích lỗi.");
			onSaved(updated, "retry");
		},
		onError: (err) => {
			if (isHttpError(err) && err.status === 401) {
				reauth();
				return;
			}
			if (
				isHttpError(err) &&
				err.status === 503 &&
				err.code !== MAINTENANCE_CODE
			) {
				toast.error("Phân tích lỗi AI chưa được bật — vui lòng chấm tay.");
				return;
			}
			toast.error("Không thể yêu cầu AI phân tích lỗi. Vui lòng thử lại.");
		},
	});

	const liveZaloText = buildPlacementZaloText({
		studentName: submission.studentName,
		phone: submission.studentPhone,
		objective: submission.objective,
		writingScore: previewFinal.writingScore,
		speakingScore: previewFinal.speakingScore,
		speakingStatus: submission.speakingStatus,
		band: {
			...previewFinal.band,
			displayCourse:
				(selectedDisplayCourse ??
					(submission.gradedAt ? (submission.finalDisplayCourse ?? "") : "")) ||
				previewFinal.band.displayCourse,
		},
		averagePct: previewFinal.averagePct,
		note: previewFinal.note,
		teacherFeedback,
	});

	const isLegacyGraded =
		submission.gradedAt !== null &&
		!isIeltsWritingRubric(submission.writingRubric);
	const zaloTextToCopy =
		isLegacyGraded && !dirty && submission.zaloText
			? submission.zaloText
			: liveZaloText;

	const handleCopyZalo = async () => {
		try {
			await navigator.clipboard.writeText(zaloTextToCopy);
			if (!mountedRef.current) return;
			setCopiedZalo(true);
			toast.success("Đã sao chép kết quả gửi Zalo.");
			if (copyZaloTimerRef.current !== null) {
				clearTimeout(copyZaloTimerRef.current);
			}
			copyZaloTimerRef.current = setTimeout(() => {
				copyZaloTimerRef.current = null;
				if (!mountedRef.current) return;
				setCopiedZalo(false);
			}, 2000);
		} catch {
			if (!mountedRef.current) return;
			toast.error("Trình duyệt không cho phép sao chép tự động.");
		}
	};

	const handleExportPdf = async () => {
		if (exportingPdf || exportingPdfRef.current) return;
		exportingPdfRef.current = true;
		setExportingPdf(true);
		try {
			const { exportPlacementResultPdf } = await import(
				"@/lib/placement-result-pdf"
			);
			await exportPlacementResultPdf(submission);
			toast.success("Đã tải phiếu kết quả PDF.");
		} catch {
			toast.error("Không thể tạo file PDF. Vui lòng thử lại.");
		} finally {
			exportingPdfRef.current = false;
			setExportingPdf(false);
		}
	};

	const { objective } = submission;
	const hasSpeakingTranscriptArea =
		submission.speakingStatus === "uploaded" ||
		submission.speakingTranscript.trim().length > 0 ||
		speakingErrors.length > 0;
	const isVideo =
		submission.speakingMediaMime?.toLowerCase().startsWith("video/") ?? false;

	return (
		<section
			data-testid="placement-submission-panel"
			aria-label="Bài kiểm tra đầu vào"
			className="@container flex flex-col gap-5 rounded-xl border border-border bg-card p-4 shadow-sm **:scroll-mb-80 min-[480px]:p-6"
		>
			<header className="flex flex-wrap items-start justify-between gap-3">
				<div className="flex flex-col gap-1">
					<div className="flex flex-wrap items-center gap-2">
						<h4 className="font-semibold text-base text-foreground tracking-tight">
							Bài kiểm tra đầu vào 5 kỹ năng
						</h4>
						<span
							data-testid="placement-version-chip"
							className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-muted-foreground text-xs"
						>
							{`v${submission.testVersion}`}
						</span>
					</div>
					<p className="text-muted-foreground text-sm">
						Chấm tự động 3 phần • giáo viên chấm Writing &amp; Speaking
					</p>
				</div>
				<span
					data-testid="placement-status"
					className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-border px-2.5 py-0.5 font-medium text-xs"
				>
					<span
						aria-hidden="true"
						className={cn(
							"size-2 rounded-full",
							submission.status === "graded" ? "bg-success" : "bg-warn",
						)}
					/>
					{submission.status === "graded" ? "Đã chấm" : "Chờ chấm W&S"}
				</span>
			</header>

			<PlacementAiStatusBanner
				submission={submission}
				retrying={retryMutation.isPending}
				onRetry={() => retryMutation.mutate()}
				locked={submission.status === "graded"}
				hasAiSource={hasAiSourceOf(submission)}
				onApplyDraft={draftPending ? applyAiDraft : undefined}
			/>

			{autoSave.recoveryBackup !== null && (
				<GradingDraftRecoveryBanner
					savedAt={autoSave.recoveryBackup.savedAt}
					onRestore={applyLocalBackup}
					onDismiss={autoSave.dismissBackup}
				/>
			)}

			{isLegacyGraded && (
				<div
					role="note"
					data-testid="legacy-score-banner"
					className="rounded-md border border-border bg-muted/40 px-3 py-2 text-muted-foreground text-xs"
				>
					Điểm cũ: Writing {submission.writingScore ?? "—"}/15
					{submission.speakingScore !== null
						? ` · Speaking ${submission.speakingScore}/20`
						: ""}{" "}
					— nhập điểm IELTS (0–9) để cập nhật.
				</div>
			)}

			{/* Tổng quan kết quả: 6 chỉ số + bảng đáp án có lọc câu sai */}
			<PlacementOverviewSection
				objective={objective}
				writingScore={writingScore}
				speakingScore={activeSpeakingScore}
				includeSpeaking={includeSpeaking}
				writingPct={previewFinal.writingPct}
				speakingPct={previewFinal.speakingPct}
				averagePct={previewFinal.averagePct}
				objectiveAveragePct={objective.averagePct}
				cefr={previewFinal.band.cefr}
			/>

			{/* Writing */}
			{(() => {
				const writingPart = Array.isArray(submission.snapshot?.parts)
					? submission.snapshot.parts.find(
							(part): part is PlacementPublishedWritingPart =>
								part?.id === "writing",
						)
					: undefined;
				const writingPromptTitle = writingPart?.promptTitle?.trim() ?? "";
				const writingPromptBody = writingPart?.promptBody?.trim() ?? "";
				const writingMinWords =
					typeof writingPart?.minWords === "number" && writingPart.minWords > 0
						? writingPart.minWords
						: null;
				const writingMaxWords =
					typeof writingPart?.maxWords === "number" && writingPart.maxWords > 0
						? writingPart.maxWords
						: null;
				const hasWritingPrompt =
					writingPromptTitle.length > 0 || writingPromptBody.length > 0;
				return (
					<section
						aria-labelledby="placement-writing-heading"
						className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4"
					>
						<div className="flex flex-wrap items-center justify-between gap-2">
							<div className="flex flex-wrap items-center gap-2">
								<h5
									id="placement-writing-heading"
									data-testid="placement-writing-heading"
									className="font-semibold text-base text-foreground tracking-tight"
								>
									<span className="mr-1.5 font-normal text-muted-foreground text-sm">
										Phần 4
									</span>
									Writing
								</h5>
								<PlacementBandBadge
									testId="placement-writing-band-badge"
									done={writingScore !== null}
								>
									{writingScore !== null
										? `Band ${formatBand(writingScore)}/9 • ${previewFinal.writingPct ?? 0}%`
										: "Chưa chấm"}
								</PlacementBandBadge>
							</div>
							<span
								data-testid="placement-writing-word-count"
								className="rounded-md bg-muted px-2 py-0.5 font-mono text-muted-foreground text-xs"
							>
								{submission.writingWordCount} từ
							</span>
						</div>

						{/* Collapsible Prompt Card — ghim ngay đầu khu vực chấm Writing (LMS-FB-17 / #1179) */}
						<div
							data-testid="placement-writing-prompt-card"
							className="rounded-lg border border-border bg-muted/30"
						>
							<div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
								<div className="flex flex-wrap items-center gap-2">
									<FileText
										aria-hidden="true"
										className="size-4 shrink-0 text-muted-foreground"
									/>
									<span className="font-semibold text-foreground text-xs uppercase tracking-wider">
										Đề bài Writing
									</span>
									{writingMinWords !== null && (
										<span
											data-testid="placement-writing-prompt-min-words"
											className="rounded bg-background px-1.5 py-0.5 font-mono text-muted-foreground text-xs ring-1 ring-border"
										>
											Tối thiểu {writingMinWords} từ
											{writingMaxWords !== null &&
											writingMaxWords > writingMinWords
												? ` · tối đa ${writingMaxWords} từ`
												: ""}
										</span>
									)}
								</div>
								<button
									type="button"
									data-testid="placement-writing-prompt-toggle"
									aria-expanded={writingPromptOpen}
									onClick={() => setWritingPromptOpen((open) => !open)}
									className="inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium text-muted-foreground text-xs transition-colors hover:bg-muted hover:text-foreground focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
								>
									{writingPromptOpen ? (
										<>
											Thu gọn
											<ChevronUp aria-hidden="true" className="size-3.5" />
										</>
									) : (
										<>
											Mở rộng
											<ChevronDown aria-hidden="true" className="size-3.5" />
										</>
									)}
								</button>
							</div>
							{writingPromptOpen && (
								<div
									data-testid="placement-writing-prompt-body"
									className="flex flex-col gap-1.5 border-border border-t px-3.5 py-3 text-sm"
								>
									{hasWritingPrompt ? (
										<>
											{writingPromptTitle && (
												<p
													data-testid="placement-writing-prompt-title"
													className="font-medium text-foreground"
												>
													{writingPromptTitle}
												</p>
											)}
											{writingPromptBody && (
												<p
													data-testid="placement-writing-prompt-text"
													className="whitespace-pre-line text-foreground/90 leading-relaxed"
												>
													{writingPromptBody}
												</p>
											)}
										</>
									) : (
										<p
											data-testid="placement-writing-prompt-empty"
											className="text-muted-foreground italic"
										>
											Chưa có nội dung đề bài trong bản ghi
										</p>
									)}
								</div>
							)}
						</div>

						<div className="grid @3xl:grid-cols-[minmax(0,1fr)_minmax(0,20rem)] @4xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] grid-cols-1 gap-4">
							<div className="flex min-w-0 flex-col gap-3">
								<PlacementErrorHighlighter
									skill="writing"
									text={submission.writingText}
									emptyText="(Học viên không nhập bài viết)"
									errors={writingErrors}
									onChange={(next) => {
										const normalized = normalizePlacementErrorsForSkill(
											next,
											"writing",
										);
										setWritingErrors(normalized);
										touchAndAutoSave({ writingErrors: normalized });
									}}
								/>
							</div>
							<div className="flex min-w-0 flex-col gap-2">
								<IeltsSkillGradingSection
									key={formEpoch}
									skill="writing"
									criteria={PLACEMENT_WRITING_RUBRIC}
									rubric={writingRubric}
									criterionComments={writingCriterionComments}
									overall={writingScore}
									overallLabel="Điểm tổng Writing (IELTS Band)"
									onCriterionChange={handleWritingCriterionChange}
									onCriterionCommentChange={handleWritingCriterionCommentChange}
									onOverallChange={(next) => {
										setWritingScore(next);
										touchAndAutoSave({ writingScore: next });
									}}
								/>
							</div>
						</div>
					</section>
				);
			})()}

			{/* Speaking */}
			<section
				aria-labelledby="placement-speaking-heading"
				className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4"
			>
				<div className="flex flex-wrap items-center justify-between gap-2">
					<div className="flex flex-wrap items-center gap-2">
						<h5
							id="placement-speaking-heading"
							data-testid="placement-speaking-heading"
							className="font-semibold text-base text-foreground tracking-tight"
						>
							<span className="mr-1.5 font-normal text-muted-foreground text-sm">
								Phần 5
							</span>
							Speaking
						</h5>
						<PlacementBandBadge
							testId="placement-speaking-band-badge"
							done={activeSpeakingScore !== null}
						>
							{activeSpeakingScore !== null
								? `Band ${formatBand(activeSpeakingScore)}/9 • ${previewFinal.speakingPct ?? 0}%`
								: includeSpeaking
									? "Chưa chấm"
									: "Không tính"}
						</PlacementBandBadge>
					</div>
					<label className="inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-md border border-input px-2.5 text-sm transition-colors duration-150 ease-[var(--ease-standard)] hover:bg-accent">
						<input
							type="checkbox"
							checked={includeSpeaking}
							onChange={(e) => {
								const checked = e.target.checked;
								setIncludeSpeaking(checked);
								touchAndAutoSave({ includeSpeaking: checked });
							}}
							data-testid="toggle-speaking-grading"
							className="size-4 accent-primary"
						/>
						Tính điểm Speaking
					</label>
				</div>

				<div
					className={cn(
						"grid grid-cols-1 gap-4",
						includeSpeaking &&
							"@3xl:grid-cols-[minmax(0,1fr)_minmax(0,20rem)] @4xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]",
					)}
				>
					<div className="flex min-w-0 flex-col gap-3">
						{submission.speakingStatus === "uploaded" && (
							<div
								data-testid="speaking-player-frame"
								className="flex flex-col gap-2 rounded-lg border border-border bg-background px-3 py-2"
							>
								{mediaLoading && (
									<p className="text-muted-foreground text-xs">
										Đang tải file Speaking...
									</p>
								)}
								{mediaError && (
									<div className="flex items-center justify-between gap-2 rounded border border-destructive/40 bg-destructive/10 px-3 py-2 text-destructive text-xs">
										<span>{mediaError}</span>
										<Button
											variant="outline"
											size="sm"
											onClick={() => setMediaRetryTick((n) => n + 1)}
										>
											<RefreshCw className="size-3.5" />
											Thử lại
										</Button>
									</div>
								)}
								{mediaBlobUrl &&
									(isVideo ? (
										// biome-ignore lint/a11y/useMediaCaption: teacher review of raw learner speaking recording has no captions track
										<video
											controls
											preload="metadata"
											src={mediaBlobUrl}
											data-testid="speaking-media-player"
											className="max-h-64 w-full rounded border border-border bg-black"
										/>
									) : (
										// biome-ignore lint/a11y/useMediaCaption: teacher review of raw learner speaking audio has no captions track
										<audio
											controls
											preload="metadata"
											src={mediaBlobUrl}
											data-testid="speaking-media-player"
											className="h-10 w-full"
										/>
									))}
								{submission.speakingDurationSec !== null && (
									<p className="text-muted-foreground text-xs tabular-nums">
										Thời lượng ghi: {submission.speakingDurationSec} giây
										{submission.speakingMediaMime
											? ` · ${submission.speakingMediaMime}`
											: ""}
									</p>
								)}
							</div>
						)}

						{submission.speakingStatus !== "uploaded" && (
							<p className="rounded border border-border bg-muted/40 px-3 py-2 text-muted-foreground text-xs">
								{submission.speakingStatus === "skipped"
									? "Học viên đã chọn bỏ qua phần Speaking khi nộp bài."
									: submission.speakingStatus === "pending_upload"
										? "File ghi âm Speaking chưa hoàn tất tải lên."
										: "Không có file Speaking kèm theo."}
							</p>
						)}

						{includeSpeaking && hasSpeakingTranscriptArea && (
							<div className="flex flex-col gap-1.5">
								<div className="font-medium text-foreground text-xs">
									Transcript bài nói (AI chuyển từ file ghi âm)
								</div>
								<PlacementErrorHighlighter
									skill="speaking"
									text={submission.speakingTranscript}
									emptyText="Chưa có transcript — AI chưa chuyển bài nói thành văn bản."
									errors={speakingErrors}
									onChange={(next) => {
										const normalized = normalizePlacementErrorsForSkill(
											next,
											"speaking",
										);
										setSpeakingErrors(normalized);
										touchAndAutoSave({ speakingErrors: normalized });
									}}
								/>
							</div>
						)}

						{!includeSpeaking && (
							<p
								data-testid="placement-speaking-off-note"
								className="rounded-md border border-border bg-muted/40 px-3 py-2 text-muted-foreground text-xs"
							>
								Speaking không được tính vào kết quả. Bật “Tính điểm Speaking”
								để chấm 4 tiêu chí.
							</p>
						)}
					</div>

					{includeSpeaking && (
						<div className="flex min-w-0 flex-col gap-2">
							<IeltsSkillGradingSection
								key={formEpoch}
								skill="speaking"
								criteria={PLACEMENT_SPEAKING_RUBRIC}
								rubric={speakingRubric}
								criterionComments={speakingCriterionComments}
								overall={speakingScore}
								overallLabel="Điểm tổng Speaking (IELTS Band)"
								onCriterionChange={handleSpeakingCriterionChange}
								onCriterionCommentChange={handleSpeakingCriterionCommentChange}
								onOverallChange={(next) => {
									setSpeakingScore(next);
									touchAndAutoSave({ speakingScore: next });
								}}
							/>
						</div>
					)}
				</div>
			</section>

			{/* Kết quả & xếp lớp */}
			<section
				aria-labelledby="placement-result-heading"
				className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4"
			>
				<h5
					id="placement-result-heading"
					className="font-semibold text-base text-foreground tracking-tight"
				>
					Kết quả &amp; xếp lớp
				</h5>
				<div className="grid @3xl:grid-cols-[minmax(0,16rem)_minmax(0,1fr)] grid-cols-1 gap-4">
					<div className="flex flex-col gap-1 rounded-lg bg-muted px-4 py-3">
						<span className="text-muted-foreground text-xs">
							Kết quả xếp lớp đề xuất
						</span>
						<strong
							data-testid="final-band-preview"
							className="font-semibold text-2xl text-foreground tabular-nums tracking-tight"
						>
							{previewFinal.band.cefr} ({previewFinal.averagePct}%)
						</strong>
						<span
							data-testid="selected-course-preview"
							className={
								selectedDisplayCourse
									? "font-semibold text-foreground text-sm"
									: "text-muted-foreground text-sm"
							}
						>
							{selectedDisplayCourse ?? "Chưa chọn khóa đề xuất"}
						</span>
					</div>
					<div className="flex min-w-0 flex-col gap-2">
						<p
							data-testid="placement-score-summary"
							className="text-muted-foreground text-sm tabular-nums"
						>
							Writing{" "}
							{writingScore !== null
								? `Band ${formatBand(writingScore)}/9`
								: "—"}{" "}
							· Speaking{" "}
							{activeSpeakingScore !== null
								? `Band ${formatBand(activeSpeakingScore)}/9`
								: "—"}{" "}
							· Tổng {previewFinal.averagePct}% · CEFR {previewFinal.band.cefr}
						</p>
						{previewFinal.note && (
							<p
								data-testid="speaking-floor-note"
								className="rounded-md border border-warn/60 bg-warn-soft px-3 py-2 text-foreground text-sm"
							>
								{previewFinal.note}
							</p>
						)}
						{previewFinal.band.advice && (
							<p className="text-foreground text-sm leading-relaxed">
								<span className="text-muted-foreground">Lộ trình: </span>
								{previewFinal.band.advice}
							</p>
						)}
					</div>
				</div>
				<div className="grid @3xl:grid-cols-2 grid-cols-1 gap-4 border-border border-t pt-4">
					<div className="flex flex-col gap-1.5">
						<label
							htmlFor="placement-course-select"
							className="block font-medium text-foreground text-sm"
						>
							Khóa học đề xuất{" "}
							<span aria-hidden="true" className="text-destructive">
								*
							</span>
						</label>
						<Select
							id="placement-course-select"
							data-testid="placement-course-select"
							value={selectedCourseId}
							disabled={coursesQuery.isPending}
							required
							aria-required="true"
							onChange={(e) => {
								const nextCourseId = e.target.value;
								setSelectedCourseId(nextCourseId);
								touchAndAutoSave({ selectedCourseId: nextCourseId });
							}}
						>
							<option value="">
								{coursesQuery.isPending
									? "Đang tải danh mục khóa học..."
									: "-- Chọn khóa học đề xuất --"}
							</option>
							{activeCategories
								.filter((cat) => cat.courses.length > 0)
								.map((cat) => (
									<optgroup key={cat.id} label={cat.name}>
										{cat.courses.map((course) => (
											<option key={course.id} value={course.id}>
												{course.name}
											</option>
										))}
									</optgroup>
								))}
							{savedHiddenCourse && (
								<optgroup label="Khóa đã lưu (đã ẩn)">
									<option value={savedHiddenCourse.id}>
										{savedHiddenCourse.displayName} (đã ẩn)
									</option>
								</optgroup>
							)}
						</Select>
						{coursesQuery.isError && (
							<div
								role="alert"
								className="flex flex-wrap items-center justify-between gap-2 rounded border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-destructive text-xs"
							>
								<span>Không tải được danh mục khóa học.</span>
								<Button
									variant="outline"
									size="sm"
									onClick={() => void coursesQuery.refetch()}
								>
									<RefreshCw className="size-3.5" />
									Thử lại
								</Button>
							</div>
						)}
						{!coursesQuery.isPending &&
							!coursesQuery.isError &&
							activeCourseDisplayById.size === 0 && (
								<p className="text-muted-foreground text-xs">
									Chưa có khóa học đang hoạt động. Vui lòng tạo hoặc hiện khóa
									tại mục Khóa học.
								</p>
							)}
						{submission.gradedAt !== null &&
							submission.finalCourseId === null &&
							submission.finalDisplayCourse && (
								<p
									data-testid="legacy-course-note"
									className="text-muted-foreground text-xs"
								>
									Khóa đề xuất trước đó: {submission.finalDisplayCourse} — chọn
									khóa từ danh mục hiện tại để cập nhật.
								</p>
							)}
					</div>
					<div className="flex flex-col gap-1.5">
						<div className="flex items-center justify-between gap-2">
							<label
								htmlFor="placement-teacher-feedback"
								className="font-medium text-foreground text-sm"
							>
								Nhận xét của Cô Mỹ gửi học viên
							</label>
							<span
								data-testid="placement-feedback-count"
								aria-hidden="true"
								className="whitespace-nowrap font-mono text-muted-foreground text-xs tabular-nums"
							>
								{teacherFeedback.length}/{PLACEMENT_TEACHER_FEEDBACK_MAX}
							</span>
						</div>
						<Textarea
							id="placement-teacher-feedback"
							rows={3}
							maxLength={PLACEMENT_TEACHER_FEEDBACK_MAX}
							aria-label="Nhận xét bài kiểm tra đầu vào"
							aria-describedby="placement-feedback-help"
							value={teacherFeedback}
							onChange={(e) => {
								const nextFeedback = e.target.value;
								setTeacherFeedback(nextFeedback);
								touchAndAutoSave({ teacherFeedback: nextFeedback });
							}}
							placeholder="Điểm mạnh, lỗi cần khắc phục…"
							className="h-auto min-h-0"
						/>
						<p
							id="placement-feedback-help"
							className="text-muted-foreground text-xs"
						>
							Sẽ kèm vào tin nhắn Zalo và phiếu kết quả.
						</p>
						{(() => {
							const cachedKernel = queryClient.getQueryData<{
								viewer?: { role?: string };
							}>(kernelQueryKey);
							const viewerRole = cachedKernel?.viewer?.role;
							const canSuggestByRole =
								viewerRole === undefined ? true : canPublishGrade(viewerRole);
							const isPublished =
								submission.status === "graded" || submission.gradedAt !== null;
							return (
								<AiCommentSuggester
									currentComment={teacherFeedback}
									maxLength={PLACEMENT_TEACHER_FEEDBACK_MAX}
									readOnly={readOnly || isPublished || !canSuggestByRole}
									disabled={gradeMutation.isPending || flushingForPublish}
									resetKey={submission.id}
									onSuggest={({ tone, language, signal }) => {
										const payload = {
											tone,
											language,
											writingRubric,
											writingScore,
											writingCriterionComments,
											includeSpeaking,
											speakingRubric: includeSpeaking ? speakingRubric : null,
											speakingScore: includeSpeaking ? speakingScore : null,
											speakingCriterionComments: includeSpeaking
												? speakingCriterionComments
												: null,
											recommendedCourse: selectedDisplayCourse ?? null,
											existingFeedback: teacherFeedback,
										};
										return subject.kind === "student"
											? suggestStudentPlacementComment(
													subject.id,
													payload,
													undefined,
													signal,
												)
											: suggestLeadPlacementComment(
													subject.id,
													payload,
													undefined,
													signal,
												);
									}}
									onCommitComment={(nextFeedback) => {
										setTeacherFeedback(nextFeedback);
										touchAndAutoSave({ teacherFeedback: nextFeedback });
									}}
								/>
							);
						})()}
					</div>
				</div>
			</section>

			{/* Thanh hành động sticky: tiến độ chấm + chốt kết quả */}
			<PlacementGradingActionBar
				writingFilled={writingFilled}
				writingDone={hasCompleteWriting}
				speakingIncluded={includeSpeaking}
				speakingFilled={speakingFilled}
				speakingDone={hasCompleteSpeaking}
				courseDone={hasSelectedCourse}
				dirty={dirty}
				draftSaved={autoSave.status === "saved"}
				canSave={canSave}
				hint={
					!hasCompleteWriting
						? "Nhập đủ 4 tiêu chí và điểm tổng IELTS cho Writing để chốt kết quả."
						: !hasCompleteSpeaking
							? "Nhập đủ 4 tiêu chí và điểm tổng IELTS cho Speaking (hoặc bỏ chọn Tính điểm Speaking) để chốt kết quả."
							: "Chọn khóa học đề xuất để chốt kết quả."
				}
				copiedZalo={copiedZalo}
				onCopyZalo={() => void handleCopyZalo()}
				saving={gradeMutation.isPending || flushingForPublish}
				saveLabel={
					gradeMutation.isPending || flushingForPublish
						? "Đang chốt kết quả..."
						: submission.gradedAt !== null
							? "Cập nhật kết quả đã chốt"
							: "Chốt kết quả & gửi học viên"
				}
				onSave={() => void handleFinalSave()}
				autoSaveBadge={
					<GradingAutoSaveBadge
						status={autoSave.status}
						lastSavedAt={autoSave.lastSavedAt}
						onRetry={() => void autoSave.retryNow()}
						onReload={handleReloadAfterConflict}
					/>
				}
			/>

			{submission.gradedAt !== null && (
				<div
					data-testid="placement-result-pdf"
					className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4 text-xs"
				>
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div className="min-w-0 flex-1 basis-52 space-y-0.5">
							<div className="font-medium text-foreground">
								Phiếu kết quả cho học viên (PDF)
							</div>
							<p className="text-muted-foreground">
								Xuất phiếu đầy đủ 5 kỹ năng, lỗi cần sửa và nhận xét để gửi Zalo
								hoặc in.
							</p>
						</div>
						<Button
							variant="outline"
							size="sm"
							disabled={exportingPdf}
							aria-busy={exportingPdf}
							onClick={() => void handleExportPdf()}
							data-testid="export-result-pdf-btn"
							className="shrink-0"
						>
							<FileDown className="size-3.5" aria-hidden="true" />
							{exportingPdf
								? "Đang tạo file PDF..."
								: "Tải phiếu kết quả (PDF)"}
						</Button>
					</div>
					{dirty && (
						<p
							role="note"
							data-testid="placement-pdf-dirty-warning"
							className="rounded-md border border-warn/60 bg-warn-soft px-3 py-2 text-foreground text-xs"
						>
							Bạn có thay đổi chưa lưu — phiếu PDF sẽ xuất theo kết quả đã chốt
							gần nhất. Bấm “Cập nhật kết quả đã chốt” để áp dụng thay đổi vào
							phiếu.
						</p>
					)}
					{submission.resultEmailStatus && (
						<p
							data-testid="placement-result-email-status"
							className={
								submission.resultEmailStatus === "failed"
									? "text-destructive"
									: "text-muted-foreground"
							}
						>
							{EMAIL_STATUS_TEXT[submission.resultEmailStatus]}
						</p>
					)}
				</div>
			)}
		</section>
	);
}
