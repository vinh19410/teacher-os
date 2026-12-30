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
import {
	type FeedbackClient,
	useFeedbackClient,
} from "@teacher-os/ui/components/feedback/feedback-client";

export const ADMIN_FEEDBACK_KEY = ["admin", "feedback"] as const;

/** Học viên trả lời bất cứ lúc nào, nên số liệu không được coi là mới mãi. */
const STALE_TIME_MS = 60_000;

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
	client: FeedbackClient,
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
	return client.request<AdminFeedbackListResponse>(`/forms${qs}`);
}

export function adminFeedbackFormsQueryOptions(
	client: FeedbackClient,
	params: AdminFeedbackListParams = {},
) {
	return queryOptions({
		queryKey: [...ADMIN_FEEDBACK_KEY, "forms", params] as const,
		staleTime: STALE_TIME_MS,
		queryFn: () => fetchAdminFeedbackForms(client, params),
		placeholderData: keepPreviousData,
	});
}

export function useAdminFeedbackForms(params: AdminFeedbackListParams = {}) {
	const client = useFeedbackClient();
	return useQuery(adminFeedbackFormsQueryOptions(client, params));
}

export async function fetchAdminFeedbackFormCounts(
	client: FeedbackClient,
	params: {
		orgId?: string;
		q?: string;
	},
): Promise<AdminFeedbackStatusCounts> {
	const [draftRes, activeRes, archivedRes] = await Promise.all([
		fetchAdminFeedbackForms(client, {
			status: "draft",
			orgId: params.orgId,
			q: params.q,
			page: 1,
			pageSize: 1,
		}),
		fetchAdminFeedbackForms(client, {
			status: "active",
			orgId: params.orgId,
			q: params.q,
			page: 1,
			pageSize: 1,
		}),
		fetchAdminFeedbackForms(client, {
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
	const client = useFeedbackClient();
	return useQuery({
		queryKey: [...ADMIN_FEEDBACK_KEY, "form-counts", params] as const,
		staleTime: STALE_TIME_MS,
		queryFn: () => fetchAdminFeedbackFormCounts(client, params),
	});
}

export function useAdminFeedbackActiveForms(enabled = true) {
	const client = useFeedbackClient();
	return useQuery({
		queryKey: [...ADMIN_FEEDBACK_KEY, "forms", "active-list"] as const,
		staleTime: STALE_TIME_MS,
		queryFn: () =>
			fetchAdminFeedbackForms(client, {
				status: "active",
				page: 1,
				pageSize: 100,
			}),
		enabled,
	});
}

export interface AdminFeedbackFormDetailResponse {
	form: AdminFeedbackFormDetail;
	rules: AdminFeedbackRuleView[];
}

export function adminFeedbackFormDetailQueryOptions(
	client: FeedbackClient,
	formId: string,
) {
	return queryOptions({
		queryKey: [...ADMIN_FEEDBACK_KEY, "form", formId] as const,
		staleTime: STALE_TIME_MS,
		queryFn: () =>
			client.request<AdminFeedbackFormDetailResponse>(
				`/forms/${encodeURIComponent(formId)}`,
			),
	});
}

export function useAdminFeedbackFormDetail(formId: string) {
	return useQuery(
		adminFeedbackFormDetailQueryOptions(useFeedbackClient(), formId),
	);
}

/** Chỉ nền tảng chọn được trung tâm; ở khu chủ trung tâm danh sách luôn rỗng. */
export function useAdminFeedbackTargetOrgs(q?: string) {
	const client = useFeedbackClient();
	return useQuery({
		enabled: client.scope === "platform",
		queryKey: [...ADMIN_FEEDBACK_KEY, "targets", "orgs", q ?? ""] as const,
		staleTime: STALE_TIME_MS,
		queryFn: () =>
			client.request<{ items: AdminFeedbackTargetOrgItem[] }>(
				`/targets/orgs${buildSearchParams({ q })}`,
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
	const client = useFeedbackClient();
	return useQuery({
		queryKey: [...ADMIN_FEEDBACK_KEY, "targets", "classes", params] as const,
		staleTime: STALE_TIME_MS,
		queryFn: () =>
			client.request<{
				items: AdminFeedbackTargetClassItem[];
				total: number;
				page: number;
				pageSize: number;
			}>(
				`/targets/classes${buildSearchParams({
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
	const client = useFeedbackClient();
	return useQuery({
		queryKey: [...ADMIN_FEEDBACK_KEY, "targets", "students", params] as const,
		staleTime: STALE_TIME_MS,
		queryFn: () =>
			client.request<{
				items: AdminFeedbackTargetStudentItem[];
				total: number;
				page: number;
				pageSize: number;
			}>(
				`/targets/students${buildSearchParams({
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
	const client = useFeedbackClient();
	return useQuery({
		queryKey: [...ADMIN_FEEDBACK_KEY, "batches", params] as const,
		staleTime: STALE_TIME_MS,
		queryFn: () =>
			client.request<{
				items: AdminFeedbackBatchView[];
				total: number;
				page: number;
				pageSize: number;
			}>(
				`/batches${buildSearchParams({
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
	const client = useFeedbackClient();
	return useQuery({
		queryKey: [...ADMIN_FEEDBACK_KEY, "dispatches", params] as const,
		staleTime: STALE_TIME_MS,
		queryFn: () =>
			client.request<{
				items: AdminFeedbackDispatchView[];
				total: number;
				page: number;
				pageSize: number;
			}>(
				`/dispatches${buildSearchParams({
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
	const client = useFeedbackClient();
	return useQuery({
		queryKey: [...ADMIN_FEEDBACK_KEY, "summary", formId, filters] as const,
		staleTime: STALE_TIME_MS,
		queryFn: () =>
			client.request<AdminFeedbackSummaryResponse>(
				`/forms/${encodeURIComponent(formId)}/summary${buildSearchParams({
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
				})}`,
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
	const client = useFeedbackClient();
	return useQuery({
		queryKey: [...ADMIN_FEEDBACK_KEY, "responses", formId, filters] as const,
		staleTime: STALE_TIME_MS,
		queryFn: () =>
			client.request<{
				items: AdminFeedbackResponseListItem[];
				total: number;
				page: number;
				pageSize: number;
			}>(
				`/forms/${encodeURIComponent(formId)}/responses${buildSearchParams({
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
				})}`,
			),
		enabled,
		placeholderData: keepPreviousData,
	});
}

// --- API mutations ---

/** Trung tâm không gửi `orgId`: máy chủ lấy từ phiên và từ chối body có trường đó. */
function jsonBody(
	client: FeedbackClient,
	method: "POST" | "PUT" | "PATCH",
	input: object,
): RequestInit {
	const { orgId, ...body } = input as { orgId?: unknown };
	return {
		method,
		headers: { "content-type": "application/json" },
		body: JSON.stringify(
			client.scope === "platform" && orgId !== undefined
				? { ...body, orgId }
				: body,
		),
	};
}

export async function createAdminFeedbackForm(
	client: FeedbackClient,
	input: AdminFeedbackFormCreateInput,
): Promise<{ form: AdminFeedbackFormDetail }> {
	return client.request<{ form: AdminFeedbackFormDetail }>(
		"/forms",
		jsonBody(client, "POST", input),
	);
}

export async function updateAdminFeedbackForm(
	client: FeedbackClient,
	formId: string,
	input: AdminFeedbackFormUpdateInput,
): Promise<{ form: AdminFeedbackFormDetail }> {
	return client.request<{ form: AdminFeedbackFormDetail }>(
		`/forms/${encodeURIComponent(formId)}`,
		jsonBody(client, "PUT", input),
	);
}

export async function duplicateAdminFeedbackForm(
	client: FeedbackClient,
	formId: string,
): Promise<{ form: AdminFeedbackFormDetail }> {
	return client.request<{ form: AdminFeedbackFormDetail }>(
		`/forms/${encodeURIComponent(formId)}/duplicate`,
		jsonBody(client, "POST", {}),
	);
}

export async function patchAdminFeedbackFormStatus(
	client: FeedbackClient,
	formId: string,
	status: FeedbackFormStatus,
): Promise<{ form: AdminFeedbackFormDetail }> {
	return client.request<{ form: AdminFeedbackFormDetail }>(
		`/forms/${encodeURIComponent(formId)}/status`,
		jsonBody(client, "PATCH", { status }),
	);
}

export async function deleteAdminFeedbackForm(
	client: FeedbackClient,
	formId: string,
): Promise<{ deleted: boolean; id: string }> {
	return client.request<{ deleted: boolean; id: string }>(
		`/forms/${encodeURIComponent(formId)}`,
		{
			method: "DELETE",
		},
	);
}

export async function createAdminFeedbackRule(
	client: FeedbackClient,
	formId: string,
	input: AdminFeedbackRuleCreateInput,
): Promise<{ rule: AdminFeedbackRuleView }> {
	return client.request<{ rule: AdminFeedbackRuleView }>(
		`/forms/${encodeURIComponent(formId)}/rules`,
		jsonBody(client, "POST", input),
	);
}

export async function createAdminFeedbackRulesBatch(
	client: FeedbackClient,
	formId: string,
	input: AdminFeedbackRuleBatchCreateInput,
): Promise<AdminFeedbackRuleBatchCreateResponse> {
	return client.request<AdminFeedbackRuleBatchCreateResponse>(
		`/forms/${encodeURIComponent(formId)}/rules/batch`,
		jsonBody(client, "POST", input),
	);
}

export async function updateAdminFeedbackRule(
	client: FeedbackClient,
	ruleId: string,
	input: AdminFeedbackRuleUpdateInput,
): Promise<{ rule: AdminFeedbackRuleView }> {
	return client.request<{ rule: AdminFeedbackRuleView }>(
		`/rules/${encodeURIComponent(ruleId)}`,
		jsonBody(client, "PATCH", input),
	);
}

export async function deleteAdminFeedbackRule(
	client: FeedbackClient,
	ruleId: string,
): Promise<{ deleted: boolean; id: string }> {
	return client.request<{ deleted: boolean; id: string }>(
		`/rules/${encodeURIComponent(ruleId)}`,
		{
			method: "DELETE",
		},
	);
}

export async function previewAdminFeedbackManualTrigger(
	client: FeedbackClient,
	input: Omit<AdminFeedbackManualTriggerInput, "dryRun">,
	signal?: AbortSignal,
): Promise<{ preview: AdminFeedbackManualDryRunPreview }> {
	return client.request<{ preview: AdminFeedbackManualDryRunPreview }>(
		"/triggers/manual",
		{ ...jsonBody(client, "POST", { ...input, dryRun: true }), signal },
	);
}

export async function executeAdminFeedbackManualTrigger(
	client: FeedbackClient,
	input: Omit<AdminFeedbackManualTriggerInput, "dryRun">,
): Promise<{ batch: AdminFeedbackBatchView }> {
	return client.request<{ batch: AdminFeedbackBatchView }>(
		"/triggers/manual",
		jsonBody(client, "POST", { ...input, dryRun: false }),
	);
}

export async function cancelAdminFeedbackBatch(
	client: FeedbackClient,
	batchId: string,
): Promise<{ batchId: string; cancelledCount: number }> {
	return client.request<{ batchId: string; cancelledCount: number }>(
		`/batches/${encodeURIComponent(batchId)}/cancel`,
		jsonBody(client, "POST", {}),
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
	const client = useFeedbackClient();
	const invalidate = useInvalidateAdminFeedback();
	return useMutation({
		mutationFn: (input: AdminFeedbackFormCreateInput) =>
			createAdminFeedbackForm(client, input),
		onSuccess: () => invalidate(),
	});
}

export function useUpdateAdminFeedbackFormMutation(formId: string) {
	const client = useFeedbackClient();
	const invalidate = useInvalidateAdminFeedback();
	return useMutation({
		mutationFn: (input: AdminFeedbackFormUpdateInput) =>
			updateAdminFeedbackForm(client, formId, input),
		onSuccess: () => invalidate(),
	});
}

export function useDuplicateAdminFeedbackFormMutation() {
	const client = useFeedbackClient();
	const invalidate = useInvalidateAdminFeedback();
	return useMutation({
		mutationFn: (formId: string) => duplicateAdminFeedbackForm(client, formId),
		onSuccess: () => invalidate(),
	});
}

export function usePatchAdminFeedbackFormStatusMutation() {
	const client = useFeedbackClient();
	const invalidate = useInvalidateAdminFeedback();
	return useMutation({
		mutationFn: ({
			formId,
			status,
		}: {
			formId: string;
			status: FeedbackFormStatus;
		}) => patchAdminFeedbackFormStatus(client, formId, status),
		onSuccess: () => invalidate(),
	});
}

export function useDeleteAdminFeedbackFormMutation() {
	const client = useFeedbackClient();
	const invalidate = useInvalidateAdminFeedback();
	return useMutation({
		mutationFn: (formId: string) => deleteAdminFeedbackForm(client, formId),
		onSuccess: () => invalidate(),
	});
}

export function useCreateAdminFeedbackRulesBatchMutation(formId: string) {
	const client = useFeedbackClient();
	const invalidate = useInvalidateAdminFeedback();
	return useMutation({
		mutationFn: (input: AdminFeedbackRuleBatchCreateInput) =>
			createAdminFeedbackRulesBatch(client, formId, input),
		onSuccess: () => invalidate(),
	});
}

export function useUpdateAdminFeedbackRuleMutation() {
	const client = useFeedbackClient();
	const invalidate = useInvalidateAdminFeedback();
	return useMutation({
		mutationFn: ({
			ruleId,
			input,
		}: {
			ruleId: string;
			input: AdminFeedbackRuleUpdateInput;
		}) => updateAdminFeedbackRule(client, ruleId, input),
		onSuccess: () => invalidate(),
	});
}

export function useDeleteAdminFeedbackRuleMutation() {
	const client = useFeedbackClient();
	const invalidate = useInvalidateAdminFeedback();
	return useMutation({
		mutationFn: (ruleId: string) => deleteAdminFeedbackRule(client, ruleId),
		onSuccess: () => invalidate(),
	});
}

export function useExecuteAdminFeedbackManualTriggerMutation() {
	const client = useFeedbackClient();
	const invalidate = useInvalidateAdminFeedback();
	return useMutation({
		mutationFn: (input: Omit<AdminFeedbackManualTriggerInput, "dryRun">) =>
			executeAdminFeedbackManualTrigger(client, input),
		onSuccess: () => invalidate(),
	});
}

export function useCancelAdminFeedbackBatchMutation() {
	const client = useFeedbackClient();
	const invalidate = useInvalidateAdminFeedback();
	return useMutation({
		mutationFn: (batchId: string) => cancelAdminFeedbackBatch(client, batchId),
		onSuccess: () => invalidate(),
	});
}
