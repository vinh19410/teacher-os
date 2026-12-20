import {
	type SyncClassSessionsPreviewResponse,
	syncClassSessionsPreviewResponseSchema,
} from "@teacher-os/api/contracts";
import { HttpError } from "@/lib/kernel-load-state";
import { getApiBaseUrl } from "./api-base-url";
import { parseErrorOptions } from "./kernel";

export async function fetchSessionSyncPreview(input: {
	classId: string;
	source: "class-copy" | "template";
	templateId?: string;
	markPastCompleted: boolean;
	signal?: AbortSignal;
	baseUrl?: string;
}): Promise<SyncClassSessionsPreviewResponse> {
	const baseUrl = input.baseUrl ?? getApiBaseUrl();
	const path = `/api/classes/${encodeURIComponent(input.classId)}/curriculum/sync-sessions`;
	const res = await fetch(`${baseUrl}${path}`, {
		method: "POST",
		credentials: "include",
		headers: { "content-type": "application/json" },
		signal: input.signal,
		body: JSON.stringify({
			mode: "preview",
			source: input.source,
			...(input.source === "template" && input.templateId
				? { templateId: input.templateId }
				: {}),
			markPastCompleted: input.markPastCompleted,
		}),
	});
	if (!res.ok) {
		const details = await parseErrorOptions(res);
		throw new HttpError(
			res.status,
			`POST ${path} failed: ${res.status}`,
			details,
		);
	}
	const json: unknown = await res.json();
	return syncClassSessionsPreviewResponseSchema.parse(json);
}
