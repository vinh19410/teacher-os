import {
	keepPreviousData,
	queryOptions,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import type {
	AdminFeedbackBatchView,
	AdminFeedbackDispatchView,
	AdminFeedbackFormCreateInput,
	AdminFeedbackFormDetail,
	AdminFeedbackFormListItem,
	AdminFeedbackFormUpdateInput,
	AdminFeedbackManualDryRunPreview,
	AdminFeedbackManualTriggerInput,
	AdminFeedbackResponseListItem,
	AdminFeedbackRuleBatchCreateInput,
	AdminFeedbackRuleBatchCreateResponse,
	AdminFeedbackRuleCreateInput,
	AdminFeedbackRuleUpdateInput,
	AdminFeedbackRuleView,
	AdminFeedbackSummaryResponse,
	AdminFeedbackTargetClassItem,
	AdminFeedbackTargetOrgItem,
	AdminFeedbackTargetStudentItem,
	FeedbackDispatchSource,
	FeedbackDispatchStatus,
	FeedbackFormStatus,
} from "@teacher-os/api/feedback-contracts";
import { apiJson } from "@/lib/api";

export const ADMIN_FEEDBACK_KEY = ["admin", "feedback"] as const;

export interface AdminFeedbackListParams {
	status?: "all" | FeedbackFormStatus;
	orgId?: string;
	q?: string;
	page?: number;
	pageSize?: number;
}

export interface AdminFeedbackListResponse {
	items: AdminFeedbackFormListItem[];
	total: number;
	page: number;
	pageSize: number;
}

export interface AdminFeedbackStatusCounts {
	all: number;
	draft: number;
	active: number;
	archived: number;
}

export interface AdminFeedbackAnalyticsFilters {
	orgId?: string;
	classId?: string;
	source?: FeedbackDispatchSource | "all";
	batchId?: string;
	q?: string;
	from?: string;
	to?: string;
}

function buildSearchParams(
	entries: Record<string, string | number | undefined | null>,
): string {
	const params = new URLSearchParams();
	for (const [key, value] of Object.entries(entries)) {
		if (value === undefined || value === null || value === "") continue;
		params.set(key, String(value));
	}
	const qs = params.toString();
	return qs ? `?${qs}` : "";
}

export async function fetchAdminFeedbackForms(
	params: AdminFeedbackListParams = {},
): Promise<AdminFeedbackListResponse> {
	const qs = buildSearchParams({
		status:
			params.status && params.status !== "all" ? params.status : undefined,
		orgId: params.orgId,
		q: params.q,
		page: params.page,
		pageSize: params.pageSize,
	});
	return apiJson<AdminFeedbackListResponse>(`/api/admin/feedback/forms${qs}`);
}

export function adminFeedbackFormsQueryOptions(
	params: AdminFeedbackListParams = {},
) {
	return queryOptions({
		queryKey: [...ADMIN_FEEDBACK_KEY, "forms", params] as const,
		queryFn: () => fetchAdminFeedbackForms(params),
		placeholderData: keepPreviousData,
	});
}

export function useAdminFeedbackForms(params: AdminFeedbackListParams = {}) {
	return useQuery(adminFeedbackFormsQueryOptions(params));
}

export async function fetchAdminFeedbackFormCounts(params: {
	orgId?: string;
	q?: string;
}): Promise<AdminFeedbackStatusCounts> {
	const [draftRes, activeRes, archivedRes] = await Promise.all([
		fetchAdminFeedbackForms({
			status: "draft",
			orgId: params.orgId,
			q: params.q,
			page: 1,
			pageSize: 1,
		}),
		fetchAdminFeedbackForms({
			status: "active",
			orgId: params.orgId,
			q: params.q,
			page: 1,
			pageSize: 1,
		}),
		fetchAdminFeedbackForms({
			status: "archived",
			orgId: params.orgId,
			q: params.q,
			page: 1,
			pageSize: 1,
		}),
	]);
	return {
		all: draftRes.total + activeRes.total + archivedRes.total,
		draft: draftRes.total,
		active: activeRes.total,
		archived: archivedRes.total,
	};
}

export function useAdminFeedbackFormCounts(params: {
	orgId?: string;
	q?: string;
}) {
	return useQuery({
		queryKey: [...ADMIN_FEEDBACK_KEY, "form-counts", params] as const,
		queryFn: () => fetchAdminFeedbackFormCounts(params),
	});
}

export function useAdminFeedbackActiveForms(enabled = true) {
	return useQuery({
		queryKey: [...ADMIN_FEEDBACK_KEY, "forms", "active-list"] as const,
		queryFn: () =>
			fetchAdminFeedbackForms({ status: "active", page: 1, pageSize: 100 }),
		enabled,
	});
}

export interface AdminFeedbackFormDetailResponse {
	form: AdminFeedbackFormDetail;
	rules: AdminFeedbackRuleView[];
}

export function adminFeedbackFormDetailQueryOptions(formId: string) {
	return queryOptions({
		queryKey: [...ADMIN_FEEDBACK_KEY, "form", formId] as const,
		queryFn: () =>
			apiJson<AdminFeedbackFormDetailResponse>(
				`/api/admin/feedback/forms/${encodeURIComponent(formId)}`,
			),
	});
}

export function useAdminFeedbackFormDetail(formId: string) {
	return useQuery(adminFeedbackFormDetailQueryOptions(formId));
}

export function useAdminFeedbackTargetOrgs(q?: string) {
	return useQuery({
		queryKey: [...ADMIN_FEEDBACK_KEY, "targets", "orgs", q ?? ""] as const,
		queryFn: () =>
			apiJson<{ items: AdminFeedbackTargetOrgItem[] }>(
				`/api/admin/feedback/targets/orgs${buildSearchParams({ q })}`,
			),
	});
}

export function useAdminFeedbackTargetClasses(
	params: {
		orgId?: string;
		status?: "active" | "paused" | "all";
		q?: string;
		page?: number;
		pageSize?: number;
	},
	enabled = true,
) {
	return useQuery({
		queryKey: [...ADMIN_FEEDBACK_KEY, "targets", "classes", params] as const,
		queryFn: () =>
			apiJson<{
				items: AdminFeedbackTargetClassItem[];
				total: number;
				page: number;
				pageSize: number;
			}>(
				`/api/admin/feedback/targets/classes${buildSearchParams({
					orgId: params.orgId,
					status: params.status,
					q: params.q,
					page: params.page,
					pageSize: params.pageSize,
				})}`,
			),
		enabled,
		placeholderData: keepPreviousData,
	});
}

export function useAdminFeedbackTargetStudents(
	params: {
		orgId?: string;
		classId?: string;
		q?: string;
		page?: number;
		pageSize?: number;
	},
	enabled = true,
) {
	return useQuery({
		queryKey: [...ADMIN_FEEDBACK_KEY, "targets", "students", params] as const,
		queryFn: () =>
			apiJson<{
				items: AdminFeedbackTargetStudentItem[];
				total: number;
				page: number;
				pageSize: number;
			}>(
				`/api/admin/feedback/targets/students${buildSearchParams({
					orgId: params.orgId,
					classId: params.classId,
					q: params.q,
					page: params.page,
					pageSize: params.pageSize,
				})}`,
			),
		enabled,
		placeholderData: keepPreviousData,
	});
}

export function useAdminFeedbackBatches(
	params: {
		formId?: string;
		orgId?: string;
		page?: number;
		pageSize?: number;
	},
	enabled = true,
) {
	return useQuery({
		queryKey: [...ADMIN_FEEDBACK_KEY, "batches", params] as const,
		queryFn: () =>
			apiJson<{
				items: AdminFeedbackBatchView[];
				total: number;
				page: number;
				pageSize: number;
			}>(
				`/api/admin/feedback/batches${buildSearchParams({
					formId: params.formId,
					orgId: params.orgId,
					page: params.page,
					pageSize: params.pageSize,
				})}`,
			),
		enabled,
		placeholderData: keepPreviousData,
	});
}

export function useAdminFeedbackDispatches(
	params: {
		formId?: string;
		batchId?: string;
		orgId?: string;
		classId?: string;
		status?: FeedbackDispatchStatus | "all";
		source?: FeedbackDispatchSource | "all";
		q?: string;
		page?: number;
		pageSize?: number;
	},
	enabled = true,
) {
	return useQuery({
		queryKey: [...ADMIN_FEEDBACK_KEY, "dispatches", params] as const,
		queryFn: () =>
			apiJson<{
				items: AdminFeedbackDispatchView[];
				total: number;
				page: number;
				pageSize: number;
			}>(
				`/api/admin/feedback/dispatches${buildSearchParams({
					formId: params.formId,
					batchId: params.batchId,
					orgId: params.orgId,
					classId: params.classId,
					status:
						params.status && params.status !== "all"
							? params.status
							: undefined,
					source:
						params.source && params.source !== "all"
							? params.source
							: undefined,
					q: params.q,
					page: params.page,
					pageSize: params.pageSize,
				})}`,
			),
		enabled,
		placeholderData: keepPreviousData,
	});
}

export function useAdminFeedbackSummary(
	formId: string,
	filters: AdminFeedbackAnalyticsFilters,
	enabled = true,
) {
	return useQuery({
		queryKey: [...ADMIN_FEEDBACK_KEY, "summary", formId, filters] as const,
		queryFn: () =>
			apiJson<AdminFeedbackSummaryResponse>(
				`/api/admin/feedback/forms/${encodeURIComponent(formId)}/summary${buildSearchParams(
					{
						orgId: filters.orgId,
						classId: filters.classId,
						source:
							filters.source && filters.source !== "all"
								? filters.source
								: undefined,
						batchId: filters.batchId,
						q: filters.q,
						from: filters.from,
						to: filters.to,
					},
				)}`,
			),
		enabled,
		placeholderData: keepPreviousData,
	});
}

export function useAdminFeedbackResponses(
	formId: string,
	filters: AdminFeedbackAnalyticsFilters & { page?: number; pageSize?: number },
	enabled = true,
) {
	return useQuery({
		queryKey: [...ADMIN_FEEDBACK_KEY, "responses", formId, filters] as const,
		queryFn: () =>
			apiJson<{
				items: AdminFeedbackResponseListItem[];
				total: number;
				page: number;
				pageSize: number;
			}>(
				`/api/admin/feedback/forms/${encodeURIComponent(formId)}/responses${buildSearchParams(
					{
						orgId: filters.orgId,
						classId: filters.classId,
						source:
							filters.source && filters.source !== "all"
								? filters.source
								: undefined,
						batchId: filters.batchId,
						q: filters.q,
						from: filters.from,
						to: filters.to,
						page: filters.page,
						pageSize: filters.pageSize,
					},
				)}`,
			),
		enabled,
		placeholderData: keepPreviousData,
	});
}

// --- API mutations ---

export async function createAdminFeedbackForm(
	input: AdminFeedbackFormCreateInput,
): Promise<{ form: AdminFeedbackFormDetail }> {
	return apiJson<{ form: AdminFeedbackFormDetail }>(
		"/api/admin/feedback/forms",
		{
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(input),
		},
	);
}

export async function updateAdminFeedbackForm(
	formId: string,
	input: AdminFeedbackFormUpdateInput,
): Promise<{ form: AdminFeedbackFormDetail }> {
	return apiJson<{ form: AdminFeedbackFormDetail }>(
		`/api/admin/feedback/forms/${encodeURIComponent(formId)}`,
		{
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(input),
		},
	);
}

export async function duplicateAdminFeedbackForm(
	formId: string,
): Promise<{ form: AdminFeedbackFormDetail }> {
	return apiJson<{ form: AdminFeedbackFormDetail }>(
		`/api/admin/feedback/forms/${encodeURIComponent(formId)}/duplicate`,
		{
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({}),
		},
	);
}

export async function patchAdminFeedbackFormStatus(
	formId: string,
	status: FeedbackFormStatus,
): Promise<{ form: AdminFeedbackFormDetail }> {
	return apiJson<{ form: AdminFeedbackFormDetail }>(
		`/api/admin/feedback/forms/${encodeURIComponent(formId)}/status`,
		{
			method: "PATCH",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ status }),
		},
	);
}

export async function deleteAdminFeedbackForm(
	formId: string,
): Promise<{ deleted: boolean; id: string }> {
	return apiJson<{ deleted: boolean; id: string }>(
		`/api/admin/feedback/forms/${encodeURIComponent(formId)}`,
		{
			method: "DELETE",
		},
	);
}

export async function createAdminFeedbackRule(
	formId: string,
	input: AdminFeedbackRuleCreateInput,
): Promise<{ rule: AdminFeedbackRuleView }> {
	return apiJson<{ rule: AdminFeedbackRuleView }>(
		`/api/admin/feedback/forms/${encodeURIComponent(formId)}/rules`,
		{
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(input),
		},
	);
}

export async function createAdminFeedbackRulesBatch(
	formId: string,
	input: AdminFeedbackRuleBatchCreateInput,
): Promise<AdminFeedbackRuleBatchCreateResponse> {
	return apiJson<AdminFeedbackRuleBatchCreateResponse>(
		`/api/admin/feedback/forms/${encodeURIComponent(formId)}/rules/batch`,
		{
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(input),
		},
	);
}

export async function updateAdminFeedbackRule(
	ruleId: string,
	input: AdminFeedbackRuleUpdateInput,
): Promise<{ rule: AdminFeedbackRuleView }> {
	return apiJson<{ rule: AdminFeedbackRuleView }>(
		`/api/admin/feedback/rules/${encodeURIComponent(ruleId)}`,
		{
			method: "PATCH",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(input),
		},
	);
}

export async function deleteAdminFeedbackRule(
	ruleId: string,
): Promise<{ deleted: boolean; id: string }> {
	return apiJson<{ deleted: boolean; id: string }>(
		`/api/admin/feedback/rules/${encodeURIComponent(ruleId)}`,
		{
			method: "DELETE",
		},
	);
}

export async function previewAdminFeedbackManualTrigger(
	input: Omit<AdminFeedbackManualTriggerInput, "dryRun">,
	signal?: AbortSignal,
): Promise<{ preview: AdminFeedbackManualDryRunPreview }> {
	return apiJson<{ preview: AdminFeedbackManualDryRunPreview }>(
		"/api/admin/feedback/triggers/manual",
		{
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ ...input, dryRun: true }),
			signal,
		},
	);
}

export async function executeAdminFeedbackManualTrigger(
	input: Omit<AdminFeedbackManualTriggerInput, "dryRun">,
): Promise<{ batch: AdminFeedbackBatchView }> {
	return apiJson<{ batch: AdminFeedbackBatchView }>(
		"/api/admin/feedback/triggers/manual",
		{
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ ...input, dryRun: false }),
		},
	);
}

export async function cancelAdminFeedbackBatch(
	batchId: string,
): Promise<{ batchId: string; cancelledCount: number }> {
	return apiJson<{ batchId: string; cancelledCount: number }>(
		`/api/admin/feedback/batches/${encodeURIComponent(batchId)}/cancel`,
		{
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({}),
		},
	);
}

export function useInvalidateAdminFeedback() {
	const queryClient = useQueryClient();
	return () =>
		queryClient.invalidateQueries({
			queryKey: ADMIN_FEEDBACK_KEY,
		});
}

export function useCreateAdminFeedbackFormMutation() {
	const invalidate = useInvalidateAdminFeedback();
	return useMutation({
		mutationFn: (input: AdminFeedbackFormCreateInput) =>
			createAdminFeedbackForm(input),
		onSuccess: () => invalidate(),
	});
}

export function useUpdateAdminFeedbackFormMutation(formId: string) {
	const invalidate = useInvalidateAdminFeedback();
	return useMutation({
		mutationFn: (input: AdminFeedbackFormUpdateInput) =>
			updateAdminFeedbackForm(formId, input),
		onSuccess: () => invalidate(),
	});
}

export function useDuplicateAdminFeedbackFormMutation() {
	const invalidate = useInvalidateAdminFeedback();
	return useMutation({
		mutationFn: (formId: string) => duplicateAdminFeedbackForm(formId),
		onSuccess: () => invalidate(),
	});
}

export function usePatchAdminFeedbackFormStatusMutation() {
	const invalidate = useInvalidateAdminFeedback();
	return useMutation({
		mutationFn: ({
			formId,
			status,
		}: {
			formId: string;
			status: FeedbackFormStatus;
		}) => patchAdminFeedbackFormStatus(formId, status),
		onSuccess: () => invalidate(),
	});
}

export function useDeleteAdminFeedbackFormMutation() {
	const invalidate = useInvalidateAdminFeedback();
	return useMutation({
		mutationFn: (formId: string) => deleteAdminFeedbackForm(formId),
		onSuccess: () => invalidate(),
	});
}

export function useCreateAdminFeedbackRulesBatchMutation(formId: string) {
	const invalidate = useInvalidateAdminFeedback();
	return useMutation({
		mutationFn: (input: AdminFeedbackRuleBatchCreateInput) =>
			createAdminFeedbackRulesBatch(formId, input),
		onSuccess: () => invalidate(),
	});
}

export function useUpdateAdminFeedbackRuleMutation() {
	const invalidate = useInvalidateAdminFeedback();
	return useMutation({
		mutationFn: ({
			ruleId,
			input,
		}: {
			ruleId: string;
			input: AdminFeedbackRuleUpdateInput;
		}) => updateAdminFeedbackRule(ruleId, input),
		onSuccess: () => invalidate(),
	});
}

export function useDeleteAdminFeedbackRuleMutation() {
	const invalidate = useInvalidateAdminFeedback();
	return useMutation({
		mutationFn: (ruleId: string) => deleteAdminFeedbackRule(ruleId),
		onSuccess: () => invalidate(),
	});
}

export function useExecuteAdminFeedbackManualTriggerMutation() {
	const invalidate = useInvalidateAdminFeedback();
	return useMutation({
		mutationFn: (input: Omit<AdminFeedbackManualTriggerInput, "dryRun">) =>
			executeAdminFeedbackManualTrigger(input),
		onSuccess: () => invalidate(),
	});
}

export function useCancelAdminFeedbackBatchMutation() {
	const invalidate = useInvalidateAdminFeedback();
	return useMutation({
		mutationFn: (batchId: string) => cancelAdminFeedbackBatch(batchId),
		onSuccess: () => invalidate(),
	});
}
