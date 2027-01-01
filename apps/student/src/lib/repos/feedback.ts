import {
	type QueryClient,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import type {
	StudentFeedbackDismissResponse,
	StudentFeedbackPendingItem,
	StudentFeedbackPendingResponse,
	StudentFeedbackSubmitInput,
	StudentFeedbackSubmitResponse,
} from "@teacher-os/api/feedback-contracts";
import {
	getApiBaseUrl,
	getStudentHeaders,
	throwStudentHttpError,
} from "@/lib/repos/student";

export function studentFeedbackPendingQueryKey(orgId: string | null) {
	return ["student", "feedback", "pending", orgId ?? "default"] as const;
}

/** Mọi khảo sát chưa nộp, gồm cả khảo sát học viên đã đóng trong phiên này. */
export function listOutstandingFeedback(
	data: StudentFeedbackPendingResponse | undefined,
): StudentFeedbackPendingItem[] {
	if (!data) return [];
	return [...data.items, ...(data.deferredItems ?? [])];
}

/**
 * Gỡ một khảo sát đã kết thúc (đã nộp, bị thu hồi hoặc đã đóng biểu mẫu) khỏi
 * cache để thẻ nhắc cập nhật ngay, không đợi lần tải lại.
 */
export function removeOutstandingFeedback(
	queryClient: QueryClient,
	dispatchId: string,
): void {
	const isOther = (it: StudentFeedbackPendingItem) =>
		it.dispatchId !== dispatchId;
	queryClient.setQueriesData<StudentFeedbackPendingResponse>(
		{ queryKey: ["student", "feedback", "pending"] },
		(prev) =>
			prev && {
				...prev,
				items: prev.items.filter(isOther),
				deferredItems: prev.deferredItems?.filter(isOther),
			},
	);
}

export async function fetchStudentPendingFeedback(): Promise<StudentFeedbackPendingResponse> {
	const headers = getStudentHeaders();
	const sentOrgId = headers["x-student-org-id"];
	const res = await fetch(`${getApiBaseUrl()}/api/student/feedback/pending`, {
		method: "GET",
		headers,
		credentials: "include",
		cache: "no-store",
	});
	if (!res.ok) {
		await throwStudentHttpError(res, sentOrgId, undefined, true);
	}
	return (await res.json()) as StudentFeedbackPendingResponse;
}

export async function submitStudentFeedback(
	dispatchId: string,
	payload: StudentFeedbackSubmitInput,
): Promise<StudentFeedbackSubmitResponse> {
	const headers = getStudentHeaders({ "Content-Type": "application/json" });
	const sentOrgId = headers["x-student-org-id"];
	const res = await fetch(
		`${getApiBaseUrl()}/api/student/feedback/${encodeURIComponent(dispatchId)}/submit`,
		{
			method: "POST",
			headers,
			credentials: "include",
			body: JSON.stringify(payload),
		},
	);
	if (!res.ok) {
		await throwStudentHttpError(res, sentOrgId, undefined, true);
	}
	return (await res.json()) as StudentFeedbackSubmitResponse;
}

/** «Để sau»: tạm đóng khảo sát trong phiên này. Khảo sát vẫn phải hoàn thành. */
export async function dismissStudentFeedback(
	dispatchId: string,
): Promise<StudentFeedbackDismissResponse> {
	const headers = getStudentHeaders({ "Content-Type": "application/json" });
	const sentOrgId = headers["x-student-org-id"];
	const res = await fetch(
		`${getApiBaseUrl()}/api/student/feedback/${encodeURIComponent(dispatchId)}/dismiss`,
		{
			method: "POST",
			headers,
			credentials: "include",
			body: JSON.stringify({ scope: "session" }),
		},
	);
	if (!res.ok) {
		await throwStudentHttpError(res, sentOrgId, undefined, true);
	}
	return (await res.json()) as StudentFeedbackDismissResponse;
}

export function useStudentPendingFeedback(options: {
	enabled: boolean;
	orgId: string | null;
}) {
	return useQuery({
		queryKey: studentFeedbackPendingQueryKey(options.orgId),
		queryFn: fetchStudentPendingFeedback,
		enabled: options.enabled,
		staleTime: 0,
		gcTime: 60_000,
	});
}

export function useSubmitStudentFeedback() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: ({
			dispatchId,
			payload,
		}: {
			dispatchId: string;
			payload: StudentFeedbackSubmitInput;
		}) => submitStudentFeedback(dispatchId, payload),
		onSuccess: () => {
			void queryClient.invalidateQueries({
				queryKey: ["student", "feedback", "pending"],
			});
		},
	});
}

export function useDismissStudentFeedback() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: ({ dispatchId }: { dispatchId: string }) =>
			dismissStudentFeedback(dispatchId),
		// Cả khi lỗi: 404/409 nghĩa là khảo sát đã bị thu hồi, thẻ nhắc phải biết.
		onSettled: () => {
			void queryClient.invalidateQueries({
				queryKey: ["student", "feedback", "pending"],
			});
		},
	});
}
