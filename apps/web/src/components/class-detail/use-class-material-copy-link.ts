import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { buildStudentClassMaterialUrl } from "@/lib/student-portal-url";

export const COPY_FEEDBACK_DURATION_MS = 2000;

export interface ClassMaterialCopyTarget {
	classId: string;
	materialId: string;
}

export interface ClassMaterialCopyLinkController {
	copiedTarget: ClassMaterialCopyTarget | null;
	copyLiveStatus: string;
	clearCopyFeedback: () => void;
	clearIfMatches: (classId: string, materialId: string) => void;
	copyMaterialLink: (material: { id: string; title: string }) => Promise<void>;
}

/**
 * Quản lý trạng thái sao chép deep-link học viên cho tài liệu chung cấp lớp
 * với timer 2000ms, chống race click liên tiếp và reset aria-live khi bấm lại
 * đúng dòng đang ở trạng thái "Đã sao chép".
 */
export function useClassMaterialCopyLink(
	classId: string,
): ClassMaterialCopyLinkController {
	const [copiedTarget, setCopiedTarget] =
		useState<ClassMaterialCopyTarget | null>(null);
	const [copyLiveStatus, setCopyLiveStatus] = useState("");
	const copiedTargetRef = useRef<ClassMaterialCopyTarget | null>(null);
	const copyResetTimerRef = useRef<number | null>(null);
	const liveAnnounceTimerRef = useRef<number | null>(null);
	const copySeqRef = useRef(0);
	const mountedRef = useRef(true);
	const prevClassIdRef = useRef(classId);

	const clearTimers = useCallback(() => {
		if (copyResetTimerRef.current !== null) {
			window.clearTimeout(copyResetTimerRef.current);
			copyResetTimerRef.current = null;
		}
		if (liveAnnounceTimerRef.current !== null) {
			window.clearTimeout(liveAnnounceTimerRef.current);
			liveAnnounceTimerRef.current = null;
		}
	}, []);

	const clearCopyFeedback = useCallback(() => {
		copySeqRef.current += 1;
		clearTimers();
		copiedTargetRef.current = null;
		setCopiedTarget(null);
		setCopyLiveStatus("");
	}, [clearTimers]);

	const clearIfMatches = useCallback(
		(targetClassId: string, materialId: string) => {
			const current = copiedTargetRef.current;
			if (
				current &&
				current.classId === targetClassId &&
				current.materialId === materialId
			) {
				clearCopyFeedback();
			}
		},
		[clearCopyFeedback],
	);

	useEffect(() => {
		if (prevClassIdRef.current !== classId) {
			prevClassIdRef.current = classId;
			clearCopyFeedback();
		}
	}, [classId, clearCopyFeedback]);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			clearTimers();
		};
	}, [clearTimers]);

	const copyMaterialLink = useCallback(
		async (material: { id: string; title: string }) => {
			const targetClassId = classId;
			const url = buildStudentClassMaterialUrl(targetClassId, material.id);
			if (!url) {
				clearCopyFeedback();
				toast.error("Không thể tạo link cho tài liệu này.");
				return;
			}
			const clipboard =
				typeof navigator !== "undefined" ? navigator.clipboard : undefined;
			if (!clipboard || typeof clipboard.writeText !== "function") {
				clearCopyFeedback();
				toast.error("Trình duyệt không cho phép sao chép tự động.");
				return;
			}
			copySeqRef.current += 1;
			const seq = copySeqRef.current;
			try {
				await clipboard.writeText(url);
				if (!mountedRef.current || seq !== copySeqRef.current) return;
				clearTimers();
				const wasSameTarget =
					copiedTargetRef.current?.classId === targetClassId &&
					copiedTargetRef.current?.materialId === material.id;
				const target: ClassMaterialCopyTarget = {
					classId: targetClassId,
					materialId: material.id,
				};
				copiedTargetRef.current = target;
				setCopiedTarget(target);
				const nextLiveStatus = `Đã sao chép link tài liệu ${material.title}.`;
				if (wasSameTarget) {
					setCopyLiveStatus("");
					liveAnnounceTimerRef.current = window.setTimeout(() => {
						if (!mountedRef.current || seq !== copySeqRef.current) return;
						setCopyLiveStatus(nextLiveStatus);
						liveAnnounceTimerRef.current = null;
					}, 0);
				} else {
					setCopyLiveStatus(nextLiveStatus);
				}
				toast.success(`Đã sao chép link "${material.title}".`);
				copyResetTimerRef.current = window.setTimeout(() => {
					if (!mountedRef.current || seq !== copySeqRef.current) return;
					copiedTargetRef.current = null;
					setCopiedTarget(null);
					setCopyLiveStatus("");
					copyResetTimerRef.current = null;
				}, COPY_FEEDBACK_DURATION_MS);
			} catch {
				if (!mountedRef.current || seq !== copySeqRef.current) return;
				clearCopyFeedback();
				toast.error("Trình duyệt không cho phép sao chép tự động.");
			}
		},
		[classId, clearCopyFeedback, clearTimers],
	);

	return {
		copiedTarget,
		copyLiveStatus,
		clearCopyFeedback,
		clearIfMatches,
		copyMaterialLink,
	};
}
