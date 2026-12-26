import {
	FEEDBACK_DISPATCH_SOURCES,
	FEEDBACK_FORM_STATUSES,
	type FeedbackDispatchSource,
	type FeedbackFormStatus,
} from "@teacher-os/api/feedback-contracts";

/*
 * Đọc bộ lọc từ URL. Tách khỏi trang để file route đọc được mà không kéo cả
 * trang vào gói tải đầu tiên.
 */

export interface FeedbackListSearch {
	status?: FeedbackFormStatus;
	orgId?: string;
	q?: string;
	page?: number;
}

export function parseFeedbackListSearch(
	raw: Record<string, unknown>,
): FeedbackListSearch {
	const rawStatus =
		typeof raw.status === "string" ? raw.status.trim() : undefined;
	const status =
		rawStatus &&
		(FEEDBACK_FORM_STATUSES as readonly string[]).includes(rawStatus)
			? (rawStatus as FeedbackFormStatus)
			: undefined;
	const orgId =
		typeof raw.orgId === "string" && raw.orgId.trim()
			? raw.orgId.trim()
			: undefined;
	const q =
		typeof raw.q === "string" && raw.q.trim() ? raw.q.trim() : undefined;
	const rawPage =
		typeof raw.page === "number"
			? raw.page
			: typeof raw.page === "string"
				? Number.parseInt(raw.page, 10)
				: Number.NaN;
	const page = Number.isInteger(rawPage) && rawPage > 1 ? rawPage : undefined;
	return { status, orgId, q, page };
}

export type FeedbackDetailTab = "builder" | "rules" | "triggers" | "results";

export interface FeedbackDetailSearch {
	tab: FeedbackDetailTab;
	orgId?: string;
	classId?: string;
	source?: FeedbackDispatchSource;
	batchId?: string;
	q?: string;
	from?: string;
	to?: string;
	page?: number;
}

const VALID_TABS: readonly FeedbackDetailTab[] = [
	"builder",
	"rules",
	"triggers",
	"results",
];

export function parseFeedbackDetailSearch(
	raw: Record<string, unknown>,
): FeedbackDetailSearch {
	const rawTab = typeof raw.tab === "string" ? raw.tab.trim() : "builder";
	const tab = (VALID_TABS as readonly string[]).includes(rawTab)
		? (rawTab as FeedbackDetailTab)
		: "builder";
	const orgId =
		typeof raw.orgId === "string" && raw.orgId.trim()
			? raw.orgId.trim()
			: undefined;
	const classId =
		typeof raw.classId === "string" && raw.classId.trim()
			? raw.classId.trim()
			: undefined;
	const rawSource =
		typeof raw.source === "string" ? raw.source.trim() : undefined;
	const source =
		rawSource &&
		(FEEDBACK_DISPATCH_SOURCES as readonly string[]).includes(rawSource)
			? (rawSource as FeedbackDispatchSource)
			: undefined;
	const batchId =
		typeof raw.batchId === "string" && raw.batchId.trim()
			? raw.batchId.trim()
			: undefined;
	const q =
		typeof raw.q === "string" && raw.q.trim() ? raw.q.trim() : undefined;
	const from =
		typeof raw.from === "string" && raw.from.trim()
			? raw.from.trim()
			: undefined;
	const to =
		typeof raw.to === "string" && raw.to.trim() ? raw.to.trim() : undefined;
	const rawPage =
		typeof raw.page === "number"
			? raw.page
			: typeof raw.page === "string"
				? Number.parseInt(raw.page, 10)
				: Number.NaN;
	const page = Number.isInteger(rawPage) && rawPage > 1 ? rawPage : undefined;

	return { tab, orgId, classId, source, batchId, q, from, to, page };
}
