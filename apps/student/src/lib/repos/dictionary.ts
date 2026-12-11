import {
	type DictionaryLookupResponse,
	dictionaryLookupResponseSchema,
} from "@teacher-os/api/contracts";
import { HttpError } from "@/lib/query-client";
import { getApiBaseUrl, getStudentHeaders } from "@/lib/repos/student";
import { getActiveStudentOrgId } from "@/lib/student-org-storage";

/**
 * Chuyển đường dẫn audio first-party (`/api/student/dictionary/audio/:wordId`)
 * thành URL cùng API origin (`VITE_SERVER_URL`), tự gắn `?org=<orgId>` cho học viên
 * đa tổ chức vì thẻ `<audio>` không gửi được header `x-student-org-id`.
 * Tuyệt đối không cho phép URL ngoài prefix `/api/student/`.
 */
export function resolveStudentDictionaryAudioUrl(audioPath: string): string {
	const trimmed = audioPath.trim();
	if (!trimmed.startsWith("/api/student/")) {
		return "";
	}
	const baseUrl = `${getApiBaseUrl()}${trimmed}`;
	const orgId = getActiveStudentOrgId();
	if (!orgId) {
		return baseUrl;
	}
	const [basePart, hashPart] = baseUrl.split("#");
	const [pathPart, queryPart] = (basePart ?? "").split("?");
	const params = new URLSearchParams(queryPart ?? "");
	if (!params.has("org")) {
		params.set("org", orgId);
	}
	const qs = params.toString();
	const rebuilt = qs ? `${pathPart}?${qs}` : pathPart;
	return hashPart !== undefined ? `${rebuilt}#${hashPart}` : rebuilt;
}

/**
 * Gọi `GET /api/student/dictionary?word=...` với session cookie và header org của học viên.
 */
export async function lookupStudentDictionary(
	word: string,
	signal?: AbortSignal,
): Promise<DictionaryLookupResponse> {
	const url = `${getApiBaseUrl()}/api/student/dictionary?word=${encodeURIComponent(word)}`;
	const res = await fetch(url, {
		method: "GET",
		credentials: "include",
		headers: getStudentHeaders(),
		signal,
	});

	if (!res.ok) {
		let code: string | undefined;
		let message = `Không thể tra từ (HTTP ${res.status}).`;
		try {
			const body = (await res.json()) as {
				error?: string;
				code?: string;
			} | null;
			if (body && typeof body === "object") {
				code = body.code;
				if (typeof body.error === "string" && body.error.trim()) {
					message = body.error;
				}
			}
		} catch {
			// Ignore malformed error body
		}
		throw new HttpError(res.status, message, { code });
	}

	const json: unknown = await res.json();
	return dictionaryLookupResponseSchema.parse(json);
}
