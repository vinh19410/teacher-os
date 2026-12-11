import {
	type DictionaryLookupResponse,
	dictionaryLookupResponseSchema,
} from "@teacher-os/api/contracts";
import { HttpError } from "@/lib/query-client";
import { getApiBaseUrl, getStudentHeaders } from "@/lib/repos/student";

/**
 * Chuyển đường dẫn audio first-party (`/api/student/dictionary/audio/:wordId`)
 * thành URL cùng API origin (`VITE_SERVER_URL`). Tuyệt đối không cho phép URL ngoài.
 */
export function resolveStudentDictionaryAudioUrl(audioPath: string): string {
	if (!audioPath.startsWith("/api/student/")) {
		return "";
	}
	return `${getApiBaseUrl()}${audioPath}`;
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
