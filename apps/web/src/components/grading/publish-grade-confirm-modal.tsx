import type { QuizGradeInput } from "@teacher-os/api/contracts";
import {
	formatAudioDuration,
	pauseOtherMediaElements,
} from "@teacher-os/api/lib/feedback-audio";
import {
	criteriaForSkill,
	criterionLabelForScale,
	formatCriterionScoreForScale,
	formatOverallGrade,
	type GradableSkill,
	type GradingScale,
	overallScoreForScale,
} from "@teacher-os/api/lib/ielts-band";
import { Loader2, Play, Volume2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { isHttpError } from "@/lib/kernel-load-state";
import { reauth } from "@/lib/reauth";

export interface ConfirmPublishFeedbackAudio {
	mode: "none" | "added" | "kept" | "replaced" | "removed";
	durationSec: number | null;
	type?: string;
	uploadedAt?: string;
	/** URL cục bộ mượn từ GradeForm — modal TUYỆT ĐỐI không revoke URL này. */
	localUrl?: string | null;
}

function safeRevoke(url: string | null): void {
	if (!url || typeof URL.revokeObjectURL !== "function") return;
	try {
		URL.revokeObjectURL(url);
	} catch {
		// Bỏ qua trong môi trường test.
	}
}

/**
 * Hộp thoại xác nhận trước khi gửi hoặc cập nhật điểm cuối cùng cho học viên.
 * Khoá Escape / click nền / nút đóng trong lúc request đang chạy để tránh gửi trùng
 * hoặc đóng nhầm trước khi biết kết quả.
 */
export function PublishGradeConfirmModal({
	open,
	isUpdate,
	studentName,
	title,
	skill,
	part,
	gradingScale = "ielts",
	payload,
	annotationCount = 0,
	submitting,
	error,
	feedbackAudio,
	onFetchAudioUrl,
	onUnauthorized,
	onCancel,
	onConfirm,
}: {
	open: boolean;
	isUpdate: boolean;
	studentName: string;
	title: string;
	skill: GradableSkill;
	part: string;
	gradingScale?: GradingScale;
	payload: QuizGradeInput | null;
	annotationCount?: number;
	submitting: boolean;
	error: string | null;
	feedbackAudio?: ConfirmPublishFeedbackAudio;
	onFetchAudioUrl?: (signal: AbortSignal) => Promise<string>;
	onUnauthorized?: () => void;
	onCancel: () => void;
	onConfirm: () => void;
}) {
	const [fetchedUrl, setFetchedUrl] = useState<string | null>(null);
	const [fetchingAudio, setFetchingAudio] = useState(false);
	const [fetchAudioError, setFetchAudioError] = useState(false);
	const fetchAbortRef = useRef<AbortController | null>(null);
	const fetchedUrlRef = useRef<string | null>(null);
	fetchedUrlRef.current = fetchedUrl;
	const onUnauthorizedRef = useRef(onUnauthorized);
	onUnauthorizedRef.current = onUnauthorized;

	const cleanupFetched = useCallback(() => {
		if (fetchAbortRef.current) {
			fetchAbortRef.current.abort();
			fetchAbortRef.current = null;
		}
		if (fetchedUrlRef.current) {
			safeRevoke(fetchedUrlRef.current);
			fetchedUrlRef.current = null;
			setFetchedUrl(null);
		}
		setFetchingAudio(false);
		setFetchAudioError(false);
	}, []);

	useEffect(() => {
		if (!open) {
			cleanupFetched();
		}
	}, [open, cleanupFetched]);

	useEffect(() => {
		return () => {
			cleanupFetched();
		};
	}, [cleanupFetched]);

	const handlePreviewFetch = useCallback(async () => {
		if (!onFetchAudioUrl || fetchingAudio) return;
		if (fetchAbortRef.current) {
			fetchAbortRef.current.abort();
		}
		const controller = new AbortController();
		fetchAbortRef.current = controller;
		setFetchingAudio(true);
		setFetchAudioError(false);
		try {
			const url = await onFetchAudioUrl(controller.signal);
			if (controller.signal.aborted) {
				safeRevoke(url);
				return;
			}
			setFetchedUrl((prev) => {
				if (prev && prev !== url) safeRevoke(prev);
				return url;
			});
		} catch (err) {
			if (controller.signal.aborted) return;
			if (isHttpError(err) && err.status === 401) {
				(onUnauthorizedRef.current ?? reauth)();
				return;
			}
			setFetchAudioError(true);
		} finally {
			if (!controller.signal.aborted) {
				setFetchingAudio(false);
			}
		}
	}, [fetchingAudio, onFetchAudioUrl]);

	if (!open || !payload) return null;

	const keys = criteriaForSkill(skill);
	const isComm = gradingScale === "communication_100";
	const overallDisplay = formatOverallGrade(
		overallScoreForScale(
			keys.map((key) => payload.scores[key] ?? 0),
			gradingScale,
		),
		gradingScale,
	);
	const trimmedFeedback = payload.feedback.trim();
	const hasText = trimmedFeedback.length > 0;
	const audioMode = feedbackAudio?.mode ?? "none";
	const hasAudio =
		Boolean(feedbackAudio) && audioMode !== "none" && audioMode !== "removed";
	const isRemovedAudio = isUpdate && audioMode === "removed";
	const isNewOrReplacedAudio =
		isUpdate && (audioMode === "added" || audioMode === "replaced");
	const previewAudioUrl = feedbackAudio?.localUrl ?? fetchedUrl;
	const audioDurationText =
		feedbackAudio?.durationSec !== null &&
		feedbackAudio?.durationSec !== undefined
			? formatAudioDuration(feedbackAudio.durationSec)
			: "--:--";

	return (
		<Modal
			open={open}
			onClose={() => {
				if (!submitting) onCancel();
			}}
			scrollableBody
			title={
				isUpdate
					? "Xác nhận cập nhật kết quả chấm"
					: "Xác nhận gửi điểm cho học viên"
			}
			description={
				isUpdate
					? `Điểm và nhận xét mới sẽ cập nhật trực tiếp trên kết quả của học viên ${studentName}.`
					: `Kết quả cuối cùng sẽ được gửi ngay cho học viên ${studentName} và hiển thị trên cổng học viên.`
			}
			footer={
				<>
					<Button
						type="button"
						variant="outline"
						disabled={submitting}
						data-testid="cancel-publish-grade"
						onClick={onCancel}
					>
						Hủy
					</Button>
					<Button
						type="button"
						variant="primary"
						disabled={submitting}
						data-testid="confirm-publish-grade"
						onClick={() => {
							if (!submitting) onConfirm();
						}}
					>
						{submitting
							? isUpdate
								? "Đang cập nhật…"
								: "Đang gửi điểm…"
							: isUpdate
								? "Xác nhận cập nhật"
								: "Xác nhận gửi điểm"}
					</Button>
				</>
			}
		>
			<div className="flex flex-col gap-3 rounded-lg border border-border bg-muted/40 p-4">
				<div className="flex items-start justify-between gap-3">
					<div className="min-w-0">
						<div className="mb-1 flex flex-wrap items-center gap-1.5">
							<p className="text-muted-foreground text-xs">{studentName}</p>
							<Badge variant={isComm ? "secondary" : "outline"}>
								{isComm ? "Giao tiếp · Thang 100" : "IELTS · Band 0–9"}
							</Badge>
						</div>
						<p className="break-words font-medium text-foreground text-sm">
							{title}
						</p>
					</div>
					<div className="shrink-0 text-right">
						<div className="text-muted-foreground text-xs">
							{isComm ? "Điểm tổng" : "Band tổng"}
						</div>
						<div
							data-testid="confirm-publish-band"
							className="font-semibold text-2xl text-foreground tabular-nums leading-tight"
						>
							{overallDisplay}
						</div>
					</div>
				</div>

				<dl className="grid grid-cols-1 gap-x-4 gap-y-1.5 border-border border-t pt-3 text-sm sm:grid-cols-2">
					{keys.map((key) => (
						<div
							key={key}
							className="flex items-baseline justify-between gap-2"
						>
							<dt className="text-muted-foreground text-xs">
								{criterionLabelForScale(skill, key, part, gradingScale)}
							</dt>
							<dd className="font-semibold text-foreground tabular-nums">
								{formatCriterionScoreForScale(
									payload.scores[key] ?? 0,
									gradingScale,
								)}
							</dd>
						</div>
					))}
				</dl>

				<div className="flex flex-col gap-2 border-border border-t pt-3">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<span className="font-medium text-muted-foreground text-xs">
							Nhận xét cho học viên
						</span>
						<div className="flex flex-wrap items-center gap-1.5">
							{hasAudio && hasText && (
								<Badge variant="outline">Ghi âm + Văn bản</Badge>
							)}
							{isNewOrReplacedAudio && (
								<Badge variant="outline">
									<span
										aria-hidden="true"
										className="size-1.5 rounded-full bg-warn"
									/>
									Bản ghi âm mới
								</Badge>
							)}
						</div>
					</div>

					{hasAudio && (
						<div
							data-testid="confirm-publish-audio-feedback"
							className="flex flex-col gap-2 rounded-md border border-border bg-background p-2.5"
						>
							<div className="flex items-center justify-between gap-2">
								<div className="flex min-w-0 items-center gap-2">
									<Volume2
										aria-hidden="true"
										className="size-4 shrink-0 text-primary"
									/>
									<span className="font-medium text-foreground text-sm">
										Nhận xét ghi âm
									</span>
									{isNewOrReplacedAudio && (
										<Badge variant="outline">Bản mới</Badge>
									)}
								</div>
								<span
									data-testid="confirm-publish-audio-duration"
									className="shrink-0 font-mono text-muted-foreground text-xs tabular-nums"
								>
									{audioDurationText}
								</span>
							</div>
							{previewAudioUrl ? (
								// biome-ignore lint/a11y/useMediaCaption: bản ghi âm nhận xét của giáo viên không có phụ đề.
								<audio
									data-testid="confirm-publish-audio-player"
									controls
									preload="metadata"
									src={previewAudioUrl}
									aria-label="Nghe thử nhận xét ghi âm"
									className="h-10 w-full min-w-0"
									onPlay={(e) => pauseOtherMediaElements(e.currentTarget)}
								/>
							) : onFetchAudioUrl ? (
								<div className="flex flex-wrap items-center gap-2">
									<Button
										type="button"
										variant="outline"
										size="sm"
										className="min-h-10 w-fit border-input sm:min-h-8"
										disabled={fetchingAudio}
										onClick={() => void handlePreviewFetch()}
									>
										{fetchingAudio ? (
											<Loader2
												aria-hidden="true"
												className="size-3.5 motion-safe:animate-spin motion-reduce:animate-none"
											/>
										) : (
											<Play aria-hidden="true" className="size-3.5" />
										)}
										{fetchingAudio ? "Đang tải…" : "Nghe thử"}
									</Button>
									{fetchAudioError && (
										<span role="alert" className="text-destructive text-xs">
											Không tải được bản ghi âm. Thử lại.
										</span>
									)}
								</div>
							) : null}
						</div>
					)}

					{hasText ? (
						hasAudio ? (
							<div
								data-testid="confirm-publish-text-feedback"
								className="flex flex-col gap-1"
							>
								<span className="font-medium text-[11px] text-muted-foreground">
									Nhận xét văn bản
								</span>
								<p className="max-h-36 overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-border bg-background px-3 py-2 text-foreground text-sm">
									{payload.feedback}
								</p>
							</div>
						) : (
							<p
								data-testid="confirm-publish-text-feedback"
								className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-border bg-background px-3 py-2 text-foreground text-sm"
							>
								{payload.feedback}
							</p>
						)
					) : null}

					{!hasAudio && isRemovedAudio && (
						<p
							data-testid="confirm-publish-audio-removed-note"
							className="rounded-md border border-warn/50 bg-warn-soft px-2.5 py-1.5 text-foreground text-xs"
						>
							{hasText
								? "Đã gỡ nhận xét ghi âm trước đó khỏi kết quả học viên."
								: "Đã gỡ nhận xét ghi âm — bài sẽ không còn nhận xét cho học viên."}
						</p>
					)}

					{!hasAudio && !hasText && !isRemovedAudio && (
						<p className="text-muted-foreground text-sm italic">
							Chưa có nhận xét tổng cho học viên.
						</p>
					)}
				</div>

				{annotationCount > 0 && (
					<p className="text-muted-foreground text-xs">
						Kèm {annotationCount} chú thích trên bài viết.
					</p>
				)}
			</div>

			{error !== null && (
				<p role="alert" className="text-destructive text-sm">
					{error}
				</p>
			)}
		</Modal>
	);
}
