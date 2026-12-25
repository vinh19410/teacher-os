import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
	FeedbackDismissScope,
	StudentFeedbackDismissResponse,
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

export async function dismissStudentFeedback(
	dispatchId: string,
	scope: FeedbackDismissScope,
): Promise<StudentFeedbackDismissResponse> {
	const headers = getStudentHeaders({ "Content-Type": "application/json" });
	const sentOrgId = headers["x-student-org-id"];
	const res = await fetch(
		`${getApiBaseUrl()}/api/student/feedback/${encodeURIComponent(dispatchId)}/dismiss`,
		{
			method: "POST",
			headers,
			credentials: "include",
			body: JSON.stringify({ scope }),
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
		mutationFn: ({
			dispatchId,
			scope,
		}: {
			dispatchId: string;
			scope: FeedbackDismissScope;
		}) => dismissStudentFeedback(dispatchId, scope),
		onSuccess: () => {
			void queryClient.invalidateQueries({
				queryKey: ["student", "feedback", "pending"],
			});
		},
	});
}
