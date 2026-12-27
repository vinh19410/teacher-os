import { useQuery, useQueryClient } from "@tanstack/react-query";
import type {
	OrgMergeDifference,
	OrgMergeDryRun,
	OrgMergeLateRows,
	OrgMergeState,
	OrgMergeStepErrorCode,
	OrgMergeUndoReport,
} from "@teacher-os/api/org-merge-contracts";
import { useEffect, useRef, useState } from "react";
import { isHttpError } from "@/lib/query-client";
import {
	isOutcomeUnknown,
	mergeStepError,
	mergesQueryOptions,
} from "@/lib/repos/org-merge";

/** Vì sao bước vừa bấm chưa xong, để hiện ngay tại chỗ. */
export interface MergeProblem {
	/** `null` khi chưa gắn với lần gộp nào. */
	batchId: string | null;
	code: OrgMergeStepErrorCode | null;
	message: string;
	/** Không biết bước vừa bấm đã chạy tới đâu. */
	unknown?: boolean;
	/** Thêm một câu cho đúng bước vừa bấm. */
	note?: string;
	differences?: OrgMergeDifference[];
	lateRows?: OrgMergeLateRows[];
	mergeReport?: OrgMergeDryRun;
	undoReport?: OrgMergeUndoReport;
}

const UNKNOWN_RELOADED =
	"Chưa nhận được câu trả lời của bước vừa bấm. Trạng thái đang hiện vừa được đọc lại từ máy chủ, hãy làm tiếp theo đó.";
const UNKNOWN_NOT_RELOADED =
	"Chưa nhận được câu trả lời của bước vừa bấm và cũng chưa đọc lại được trạng thái. Hãy kiểm tra mạng rồi tải lại trạng thái trước khi bấm tiếp.";

/** Lời từ chối không có mã: yêu cầu bị chặn trước khi tới công cụ gộp. */
function refusalMessage(error: unknown): string {
	return isHttpError(error) && (error.status === 401 || error.status === 403)
		? "Phiên đăng nhập này không còn quyền quản trị nên chưa có gì thay đổi. Hãy đăng nhập lại."
		: "Yêu cầu không hợp lệ nên chưa có gì thay đổi. Hãy tải lại trang rồi thử lại.";
}

/** Đồng hồ chạy từng giây khi có gì đang được đếm. */
export function useNow(active: boolean): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		if (!active) return;
		setNow(Date.now());
		const timer = setInterval(() => setNow(Date.now()), 1_000);
		return () => clearInterval(timer);
	}, [active]);
	return now;
}

/**
 * Danh sách các lần gộp và cách gửi một bước. Mỗi lúc chỉ gửi một bước, và luôn
 * đọc lại trạng thái sau đó: câu trả lời có thể mất sau khi máy chủ đã làm xong,
 * nên không bao giờ tự gửi lại.
 */
export function useMergeControl() {
	const queryClient = useQueryClient();
	const options = mergesQueryOptions();
	const query = useQuery(options);
	const sending = useRef(false);
	const [running, setRunning] = useState<string | null>(null);
	const [problem, setProblem] = useState<MergeProblem | null>(null);
	const [unsureSince, setUnsureSince] = useState<number | null>(null);
	const unsure = unsureSince !== null && query.dataUpdatedAt <= unsureSince;

	const putState = (state: OrgMergeState) => {
		queryClient.setQueryData(options.queryKey, (list) => {
			if (!list) return list;
			const known = list.merges.some((m) => m.batchId === state.batchId);
			return {
				merges: known
					? list.merges.map((m) => (m.batchId === state.batchId ? state : m))
					: [state, ...list.merges],
			};
		});
	};

	const reload = async (): Promise<boolean> => {
		const { isError } = await query.refetch();
		if (!isError) setUnsureSince(null);
		return !isError;
	};

	/** Trả `null` khi bước không xong; lý do nằm ở `problem`. */
	async function run<T extends { state: OrgMergeState | null }>(
		step: string,
		batchId: string | null,
		send: () => Promise<T>,
	): Promise<{ answer: T } | { answer: null; problem: MergeProblem } | null> {
		// Bấm hai lần liền: nút chưa kịp khóa ở lượt thứ hai.
		if (sending.current || unsure) return null;
		sending.current = true;
		setRunning(step);
		setProblem(null);
		try {
			const answer = await send();
			if (answer.state) putState(answer.state);
			await reload();
			return { answer };
		} catch (error) {
			const known = mergeStepError(error);
			if (known?.state) putState(known.state);
			const unknown = isOutcomeUnknown(error);
			if (unknown) setUnsureSince(Date.now());
			const reloaded = await reload();
			const found: MergeProblem = {
				batchId,
				code: known?.code ?? null,
				unknown,
				message: unknown
					? reloaded
						? UNKNOWN_RELOADED
						: UNKNOWN_NOT_RELOADED
					: (known?.error ?? refusalMessage(error)),
				differences: known?.differences,
				lateRows: known?.lateRows,
				mergeReport: known?.mergeReport,
				undoReport: known?.undoReport,
			};
			setProblem(found);
			return { answer: null, problem: found };
		} finally {
			sending.current = false;
			setRunning(null);
		}
	}

	return {
		query,
		merges: query.data?.merges ?? [],
		/** Tên bước đang gửi. */
		running,
		/** Không bấm được bước nào: đang gửi, hoặc chưa biết bước trước ra sao. */
		blocked: running !== null || unsure,
		unsure,
		problem,
		clearProblem: () => setProblem(null),
		showProblem: setProblem,
		reload,
		run,
	};
}

export type MergeControl = ReturnType<typeof useMergeControl>;
