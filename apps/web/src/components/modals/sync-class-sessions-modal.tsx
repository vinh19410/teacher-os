import type { SyncClassSessionsPreviewResponse } from "@teacher-os/api/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { isHttpError } from "@/lib/kernel-load-state";
import { fetchSessionSyncPreview } from "@/lib/repos/curriculum-session-sync";
import { useClasses } from "@/lib/repos/use-classes";
import { useClassCurriculum } from "@/lib/repos/use-syllabus";
import { useKernelFormSubmit } from "@/lib/use-kernel-form-submit";
import { KernelSubmitNotice } from "./kernel-submit-notice";
import {
	isSyncHashConflictError,
	LONG_CTA_WRAP_CLASS,
	mapSessionSyncHttpError,
	SessionSyncPreviewPanel,
} from "./session-sync-preview-panel";

export interface SyncClassSessionsModalProps {
	open: boolean;
	onClose: () => void;
	classId: string;
}

export function SyncClassSessionsModal({
	open,
	onClose,
	classId,
}: SyncClassSessionsModalProps) {
	const curriculum = useClassCurriculum(classId);
	const { classById } = useClasses();
	const cls = classById(classId);

	const [markPastCompleted, setMarkPastCompleted] = useState(true);
	const [previewData, setPreviewData] =
		useState<SyncClassSessionsPreviewResponse | null>(null);
	const [previewLoading, setPreviewLoading] = useState(false);
	const [previewError, setPreviewError] = useState<unknown>(undefined);
	const [hashStale, setHashStale] = useState(false);
	const [statusText, setStatusText] = useState("");
	const previewReqSeqRef = useRef(0);
	const abortRef = useRef<AbortController | null>(null);
	const committedToastMessageRef = useRef<string | null>(null);
	const wasOpenRef = useRef(false);

	const { saving, error, setError, notice, submitBlocked, run, reconcile } =
		useKernelFormSubmit();

	const loadPreview = useCallback(
		async (nextMarkPast: boolean, isInitial: boolean) => {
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
					source: "class-copy",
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
				setPreviewError(err);
				setStatusText("");
			} finally {
				if (seq === previewReqSeqRef.current) {
					setPreviewLoading(false);
				}
			}
		},
		[classId, setError],
	);

	useEffect(() => {
		if (open && !wasOpenRef.current) {
			setError(undefined);
			setHashStale(false);
			setPreviewData(null);
			setPreviewError(undefined);
			setMarkPastCompleted(true);
			void loadPreview(true, true);
		}
		if (!open && wasOpenRef.current) {
			abortRef.current?.abort();
		}
		wasOpenRef.current = open;
	}, [open, loadPreview, setError]);

	useEffect(() => {
		return () => {
			abortRef.current?.abort();
		};
	}, []);

	if (!curriculum) return null;

	const trimmedCount = previewData?.preview.trimmedTeachingDates.length ?? 0;
	const confirmDisabled =
		saving ||
		submitBlocked ||
		previewLoading ||
		!previewData ||
		Boolean(previewError) ||
		hashStale ||
		previewData.preview.isNoOp;

	async function handleConfirm() {
		if (confirmDisabled || !previewData) return;
		const successToast = "Đã đồng bộ buổi học theo giáo trình.";
		committedToastMessageRef.current = null;
		const result = await run({
			type: "sync-class-sessions",
			classId,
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
				const mapped = mapSessionSyncHttpError(result.error);
				if (mapped !== undefined) {
					setError(mapped);
				}
			}
		}
	}

	async function handleReconcile() {
		const pendingToast = committedToastMessageRef.current;
		if (await reconcile()) {
			committedToastMessageRef.current = null;
			if (pendingToast) {
				toast.success(pendingToast);
			}
			onClose();
		}
	}

	return (
		<Modal
			open={open}
			onClose={saving ? () => undefined : onClose}
			title="Đồng bộ buổi học theo giáo trình"
			description="Kiểm tra các thay đổi Trước → Sau trước khi áp dụng cho lớp."
			size="lg"
			scrollableBody
			footer={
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
					<Button
						type="button"
						variant={trimmedCount > 0 ? "danger" : "primary"}
						size="sm"
						data-testid="sync-sessions-confirm-btn"
						className={LONG_CTA_WRAP_CLASS}
						disabled={confirmDisabled}
						aria-busy={saving || undefined}
						onClick={() => void handleConfirm()}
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
			}
		>
			<SessionSyncPreviewPanel
				sourceLabel="Áp dụng theo giáo trình hiện tại của lớp:"
				targetSyllabusName={curriculum.name}
				targetLessonCount={curriculum.totalLessons}
				markPastCompleted={markPastCompleted}
				onToggleMarkPastCompleted={(next) => {
					setMarkPastCompleted(next);
					setHashStale(false);
					setError(undefined);
					void loadPreview(next, false);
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
					void loadPreview(markPastCompleted, !previewData);
				}}
				statusText={statusText}
			/>
			{notice && (
				<KernelSubmitNotice
					notice={notice}
					onReconcile={() => void handleReconcile()}
					disabled={saving}
				/>
			)}
		</Modal>
	);
}
