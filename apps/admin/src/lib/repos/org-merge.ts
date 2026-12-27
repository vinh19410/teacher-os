import { queryOptions } from "@tanstack/react-query";
import type {
	OrgMergeAcceptedChange,
	OrgMergeAction,
	OrgMergeDifference,
	OrgMergeDryRunRequest,
	OrgMergeDryRunResponse,
	OrgMergeFinishRequest,
	OrgMergeListResponse,
	OrgMergeReleaseRequest,
	OrgMergeSourceListResponse,
	OrgMergeSourceSearch,
	OrgMergeState,
	OrgMergeStepErrorCode,
	OrgMergeStepErrorResponse,
	OrgMergeStepResponse,
	OrgMergeUndoCheckResponse,
} from "@teacher-os/api/org-merge-contracts";
import { ORG_MERGE_STEP_MESSAGES } from "@teacher-os/api/org-merge-contracts";
import { apiJson } from "@/lib/api";
import { HttpError } from "@/lib/query-client";

const BASE_PATH = "/api/admin/org-merge";
const MERGES_QUERY_KEY = ["admin", "org-merge", "list"] as const;

/** Nhịp đọc lại khi có giáo viên đang bị khóa: người khác có thể đang làm tiếp. */
const LOCKED_POLL_MS = 15_000;
/** Đã tới giờ theo đồng hồ của máy này nhưng máy chủ chưa cho hoàn tất. */
const DUE_POLL_MS = 5_000;

/** Khoảng thời gian tới khi cần đọc lại; `false` khi không có gì đang chờ. */
export function mergePollInterval(
	merges: readonly OrgMergeState[] | undefined,
	now: number,
): number | false {
	const locked = merges?.find((merge) => merge.teacherLocked);
	if (!locked) return false;
	const waiting =
		locked.continueAt !== null && !locked.actions.includes("finish");
	if (!waiting) return LOCKED_POLL_MS;
	const left = Date.parse(locked.continueAt ?? "") - now;
	return left <= 0
		? DUE_POLL_MS
		: Math.min(LOCKED_POLL_MS, Math.max(1_000, left));
}

export function mergesQueryOptions() {
	return queryOptions({
		queryKey: MERGES_QUERY_KEY,
		queryFn: () => apiJson<OrgMergeListResponse>(BASE_PATH),
		// Trạng thái này đổi ở máy chủ, kể cả khi không ai bấm gì ở đây.
		staleTime: 0,
		refetchOnWindowFocus: true,
		refetchInterval: ({ state }) =>
			mergePollInterval(state.data?.merges, Date.now()),
	});
}

/** Từ tìm là tên hoặc email nên đi trong nội dung gửi lên; bước này chỉ đọc. */
export function mergeSourcesQueryOptions(search: string) {
	return queryOptions({
		queryKey: ["admin", "org-merge", "sources", search],
		queryFn: () => {
			const input: OrgMergeSourceSearch = { search };
			return search
				? post<OrgMergeSourceListResponse>("sources", input)
				: apiJson<OrgMergeSourceListResponse>(`${BASE_PATH}/sources`);
		},
		staleTime: 0,
	});
}

/** Các mã chỉ đi trong nội dung gửi lên, vì địa chỉ được ghi vào log. */
function post<T>(path: string, body: object): Promise<T> {
	return apiJson<T>(`${BASE_PATH}/${path}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
}

export const dryRunMerge = (input: OrgMergeDryRunRequest) =>
	post<OrgMergeDryRunResponse>("dry-run", input);

export const runMergeStep = (
	step: Extract<OrgMergeAction, "apply" | "cancel" | "resume">,
	batchId: string,
) => post<OrgMergeStepResponse>(step, { batchId });

/** Mở khóa cho giáo viên mà chưa đối chiếu; `reason` không được ghi ra log. */
export const releaseMerge = (batchId: string, reason: string) => {
	const input: OrgMergeReleaseRequest = { batchId, reason: reason.trim() };
	return post<OrgMergeStepResponse>("release", input);
};

/** Phần của một chỗ lệch được gửi lại khi xác nhận nó; `seen` không để hiện hay ghi log. */
const acceptanceOf = ({
	check,
	rows,
	seen,
}: OrgMergeDifference): OrgMergeAcceptedChange[] =>
	seen ? [{ check, rows, seen }] : [];

/** `accepted` là đúng những thay đổi người bấm vừa đọc trên màn hình. */
export const finishMerge = (
	batchId: string,
	accepted: readonly OrgMergeDifference[] = [],
) => {
	const input: OrgMergeFinishRequest = {
		batchId,
		...(accepted.length > 0
			? {
					acceptedChanges: accepted.flatMap(acceptanceOf),
				}
			: {}),
	};
	return post<OrgMergeStepResponse>("finish", input);
};

export const checkMergeUndo = (batchId: string) =>
	post<OrgMergeUndoCheckResponse>("undo-check", { batchId });

export const undoMerge = (batchId: string, checkId: string) =>
	post<OrgMergeStepResponse>("undo", { batchId, checkId });

const isStepErrorCode = (
	code: string | undefined,
): code is OrgMergeStepErrorCode =>
	code !== undefined && code in ORG_MERGE_STEP_MESSAGES;

/** Lời từ chối có mã của máy chủ; `null` với mọi lỗi khác. */
export function mergeStepError(
	error: unknown,
): OrgMergeStepErrorResponse | null {
	if (!(error instanceof HttpError) || !isStepErrorCode(error.code)) {
		return null;
	}
	// Máy chủ trả đúng dạng này cho mọi mã ở trên; bản cũ hơn có thể thiếu `state`.
	const body = error.body as OrgMergeStepErrorResponse;
	return { ...body, state: body.state ?? null };
}

/**
 * Không biết bước vừa gửi đã chạy hay chưa: mất mạng giữa chừng, máy chủ báo
 * không rõ, hoặc một cổng trung gian trả lời thay.
 */
export function isOutcomeUnknown(error: unknown): boolean {
	if (!(error instanceof HttpError)) return true;
	return error.status >= 500 || error.code === "OUTCOME_UNKNOWN";
}
