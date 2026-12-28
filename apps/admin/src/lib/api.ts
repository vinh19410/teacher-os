import { env } from "@teacher-os/env/web";
// Cùng một cơ chế resolve server URL với auth-client (export từ đó để hai
// module không drift).
import { getServerUrl } from "@/lib/auth-client";
import { NetworkError } from "@/lib/network-error";
import { HttpError } from "@/lib/query-client";

/**
 * Fetch JSON tới API server (cookie session, `credentials: include`).
 * Response không ok → ném `HttpError` với status và `code` trong body
 * (requireAdmin trả `{ error, code }` — dùng cho mapping guard admin).
 * Không tới được máy chủ → ném `NetworkError`.
 */
export async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
	const base = getServerUrl(env.VITE_SERVER_URL);
	const res = await fetch(`${base}${path}`, {
		credentials: "include",
		...init,
		headers: {
			accept: "application/json",
			...(init?.headers ?? {}),
		},
	}).catch((error: unknown) => {
		throw error instanceof TypeError ? new NetworkError(error) : error;
	});
	if (!res.ok) {
		let code: string | undefined;
		let serverMessage: string | undefined;
		let body: unknown;
		try {
			body = await res.json();
			if (body && typeof body === "object") {
				if ("code" in body && typeof body.code === "string") {
					code = body.code;
				}
				if (
					"error" in body &&
					typeof body.error === "string" &&
					body.error.trim().length > 0
				) {
					serverMessage = body.error.trim();
				}
			}
		} catch {
			// body không phải JSON — bỏ qua, vẫn ném theo status
		}
		const retryAfter = Number(res.headers?.get("Retry-After"));
		throw new HttpError(
			res.status,
			serverMessage ?? `API ${res.status} ${path}`,
			{
				code,
				serverMessage,
				retryAfterSeconds: retryAfter > 0 ? retryAfter : undefined,
				body,
			},
		);
	}
	return (await res.json()) as T;
}

/** `{email, name}` trả về từ `GET /api/admin/me` (requireAdmin, phase 3). */
export interface AdminMe {
	email: string;
	name: string;
}
