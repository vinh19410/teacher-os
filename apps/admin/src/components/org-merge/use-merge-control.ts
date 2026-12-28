import { useQuery, useQueryClient } from "@tanstack/react-query";
import type {
	OrgMergeDifference,
	OrgMergeDryRun,
	OrgMergeLateRows,
	OrgMergePhase,
	OrgMergeState,
	OrgMergeStepErrorCode,
	OrgMergeStudentPairCandidate,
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
	/** Lúc nào lời báo này còn đúng; xem `momentOf`. */
	moment: string | null;
	/** Trạng thái máy chủ trả kèm lời từ chối. */
	phase?: OrgMergePhase;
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

const NO_MERGES: readonly OrgMergeState[] = [];

const UNKNOWN_RELOADED =
	"Chưa nhận được câu trả lời của bước vừa bấm. Trạng thái đang hiện vừa được đọc lại từ máy chủ, hãy làm tiếp theo đó.";
const UNKNOWN_NOT_RELOADED =
	"Chưa nhận được câu trả lời của bước vừa bấm và cũng chưa đọc lại được trạng thái. Hãy kiểm tra mạng rồi tải lại trạng thái trước khi bấm tiếp.";

/**
 * Lời báo chỉ đúng khi lần gộp còn ở đúng bước đã sinh ra nó. Khóa lại sau khi mở khóa
 * đưa về cùng tên bước nhưng là một lượt khác, nên tính cả giờ khóa. Bị một lần khác
 * chen ngang thì lời báo sống theo lần kia.
 */
function momentOf(
	merges: readonly OrgMergeState[],
	{ batchId, code }: Pick<MergeProblem, "batchId" | "code">,
): string | null {
	const merge = merges.find((item) =>
		code === "ANOTHER_RUN_ACTIVE"
			? item.teacherLocked && item.batchId !== batchId
			: item.batchId === batchId,
	);
	return merge
		? JSON.stringify([merge.batchId, merge.phase, merge.lockedAt])
		: null;
}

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
	const merges = query.data?.merges ?? NO_MERGES;
	const outdated =
		problem !== null && problem.moment !== momentOf(merges, problem);
	useEffect(() => {
		if (outdated) setProblem(null);
	}, [outdated]);

	/** Danh sách mà bước gần nhất của trang này đọc được, để phân biệt với việc của người khác. */
	const readByStep = useRef<readonly OrgMergeState[] | null>(null);
	const problemRef = useRef<HTMLDivElement>(null);
	const [landing, setLanding] = useState<{ batchId: string | null } | null>(
		null,
	);
	const approvedPairs = useRef(
		new Map<string, readonly OrgMergeStudentPairCandidate[]>(),
	);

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
			const code = known?.code ?? null;
			const found: MergeProblem = {
				batchId,
				code,
				moment: momentOf(
					queryClient.getQueryData(options.queryKey)?.merges ?? [],
					{ batchId, code },
				),
				phase: known?.state?.phase,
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
			readByStep.current =
				queryClient.getQueryData(options.queryKey)?.merges ?? null;
			setRunning(null);
		}
	}

	return {
		query,
		merges,
		/** Tên bước đang gửi. */
		running,
		/** Không bấm được bước nào: đang gửi, hoặc chưa biết bước trước ra sao. */
		blocked: running !== null || unsure,
		unsure,
		problem: outdated ? null : problem,
		/** Khung lời báo đang hiện, để đưa tiêu điểm tới. */
		problemRef,
		clearProblem: () => setProblem(null),
		showProblem: setProblem,
		reload,
		run,
		readByStep,
		/** Lần gộp mà tiêu điểm cần về sau bước vừa rồi. */
		landing,
		/**
		 * Gọi cùng lúc với việc đóng hộp thoại: nút vừa bấm thường đã khóa hoặc biến mất,
		 * nên không gọi thì tiêu điểm bàn phím rơi ra ngoài trang.
		 */
		land: (batchId: string | null) => setLanding({ batchId }),
		/** Các cặp đã duyệt của từng lần xem trước, chỉ nhớ khi trang còn mở. */
		approvedPairs,
	};
}

export type MergeControl = ReturnType<typeof useMergeControl>;
