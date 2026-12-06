import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
	buildStudentVocabDeckUrl,
	buildStudentVocabGroupUrl,
} from "@/lib/student-portal-url";

export const COPY_FEEDBACK_DURATION_MS = 2000;

export interface VocabCopyTarget {
	kind: "deck" | "group";
	id: string;
}

export interface VocabCopyLinkController {
	copiedTarget: VocabCopyTarget | null;
	copyLiveStatus: string;
	clearCopyFeedback: () => void;
	clearIfMatches: (kind: "deck" | "group", id: string) => void;
	copyDeckLink: (deck: { id: string; title: string }) => Promise<void>;
	copyGroupLink: (group: { id: string; name: string }) => Promise<void>;
}

/**
 * Quản lý trạng thái sao chép deep-link học viên cho cả từng bộ từ (#1148)
 * lẫn cả nhóm thư mục từ vựng với 1 timer 2000ms và 1 live region duy nhất.
 */
export function useVocabCopyLink(): VocabCopyLinkController {
	const [copiedTarget, setCopiedTarget] = useState<VocabCopyTarget | null>(
		null,
	);
	const [copyLiveStatus, setCopyLiveStatus] = useState("");
	const copiedTargetRef = useRef<VocabCopyTarget | null>(null);
	const copyResetTimerRef = useRef<number | null>(null);
	const copySeqRef = useRef(0);
	const mountedRef = useRef(true);

	const clearCopyFeedback = useCallback(() => {
		copySeqRef.current += 1;
		if (copyResetTimerRef.current !== null) {
			window.clearTimeout(copyResetTimerRef.current);
			copyResetTimerRef.current = null;
		}
		copiedTargetRef.current = null;
		setCopiedTarget(null);
		setCopyLiveStatus("");
	}, []);

	const clearIfMatches = useCallback(
		(kind: "deck" | "group", id: string) => {
			const current = copiedTargetRef.current;
			if (current && current.kind === kind && current.id === id) {
				clearCopyFeedback();
			}
		},
		[clearCopyFeedback],
	);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			if (copyResetTimerRef.current !== null) {
				window.clearTimeout(copyResetTimerRef.current);
				copyResetTimerRef.current = null;
			}
		};
	}, []);

	const copyUrl = useCallback(
		async (opts: {
			kind: "deck" | "group";
			id: string;
			url: string | null;
			invalidUrlMessage: string;
			successToast: string;
			liveStatus: string;
		}) => {
			if (!opts.url) {
				clearCopyFeedback();
				toast.error(opts.invalidUrlMessage);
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
				await clipboard.writeText(opts.url);
				if (!mountedRef.current || seq !== copySeqRef.current) return;
				if (copyResetTimerRef.current !== null) {
					window.clearTimeout(copyResetTimerRef.current);
					copyResetTimerRef.current = null;
				}
				const target: VocabCopyTarget = { kind: opts.kind, id: opts.id };
				copiedTargetRef.current = target;
				setCopiedTarget(target);
				setCopyLiveStatus(opts.liveStatus);
				toast.success(opts.successToast);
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
		[clearCopyFeedback],
	);

	const copyDeckLink = useCallback(
		(deck: { id: string; title: string }) =>
			copyUrl({
				kind: "deck",
				id: deck.id,
				url: buildStudentVocabDeckUrl(deck.id),
				invalidUrlMessage: "Không thể tạo link cho bộ từ vựng này.",
				successToast: `Đã sao chép link bộ từ "${deck.title}".`,
				liveStatus: `Đã sao chép link bộ từ ${deck.title}.`,
			}),
		[copyUrl],
	);

	const copyGroupLink = useCallback(
		(group: { id: string; name: string }) =>
			copyUrl({
				kind: "group",
				id: group.id,
				url: buildStudentVocabGroupUrl(group.id),
				invalidUrlMessage: "Không thể tạo link cho nhóm từ vựng này.",
				successToast: `Đã sao chép link nhóm "${group.name}".`,
				liveStatus: `Đã sao chép link nhóm ${group.name}.`,
			}),
		[copyUrl],
	);

	return {
		copiedTarget,
		copyLiveStatus,
		clearCopyFeedback,
		clearIfMatches,
		copyDeckLink,
		copyGroupLink,
	};
}
