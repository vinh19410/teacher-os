import { createFileRoute } from "@tanstack/react-router";
import {
	isMessageTemplateCategory,
	MESSAGE_TEMPLATE_SEARCH_MAX,
	type MessageTemplateCategory,
} from "@teacher-os/api/message-template-contracts";
import { TemplatesWorkspace } from "@/components/templates/templates-workspace";
import { getAppQueryClient } from "@/lib/query-client";
import { messageTemplatesQueryOptions } from "@/lib/repos/message-templates";

export interface TemplatesSearch {
	category?: MessageTemplateCategory;
	q?: string;
}

/** Chuẩn hóa search params — giá trị mặc định/lạ rơi về undefined (URL sạch). */
export function validateTemplatesSearch(input: {
	category?: unknown;
	q?: unknown;
}): TemplatesSearch {
	const category =
		typeof input.category === "string" &&
		isMessageTemplateCategory(input.category)
			? input.category
			: undefined;
	const rawQ =
		typeof input.q === "string"
			? input.q
			: typeof input.q === "number"
				? String(input.q)
				: "";
	const q =
		rawQ.trim().length > 0
			? rawQ.slice(0, MESSAGE_TEMPLATE_SEARCH_MAX)
			: undefined;
	return {
		...(category ? { category } : {}),
		...(q ? { q } : {}),
	};
}

export const Route = createFileRoute("/_auth/templates/")({
	validateSearch: validateTemplatesSearch,
	loader: ({ preload }) => {
		if (preload || typeof window === "undefined") return;
		void getAppQueryClient()
			.prefetchQuery(messageTemplatesQueryOptions())
			.catch(() => undefined);
	},
	component: TemplatesWorkspace,
});
