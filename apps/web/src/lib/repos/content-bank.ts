import type {
	ContentBankShareInput,
	ContentBankShareResponse,
} from "@teacher-os/api/contracts";
import { HttpError } from "@/lib/kernel-load-state";
import { getApiBaseUrl } from "./api-base-url";
import { parseErrorOptions } from "./kernel";

/** Đưa một nội dung riêng của giáo viên đứng lớp vào kho chung của trung tâm. */
export async function shareToContentBank(
	input: ContentBankShareInput,
	baseUrl: string = getApiBaseUrl(),
): Promise<ContentBankShareResponse> {
	const res = await fetch(`${baseUrl}/api/content-bank/share`, {
		method: "POST",
		credentials: "include",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(input),
	});
	if (!res.ok) {
		throw new HttpError(
			res.status,
			`Failed to share content: ${res.status}`,
			await parseErrorOptions(res),
		);
	}
	return (await res.json()) as ContentBankShareResponse;
}
