import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	type TeacherNotificationInboxResponse,
	type TeacherNotificationReadAllResponse,
	type TeacherNotificationReadResponse,
	teacherNotificationInboxResponseSchema,
	teacherNotificationReadAllResponseSchema,
	teacherNotificationReadResponseSchema,
} from "@teacher-os/api/contracts";
import { toast } from "sonner";
import { HttpError, isHttpError } from "@/lib/kernel-load-state";
import { isNetworkError, NETWORK_ERROR_MESSAGE } from "@/lib/network-error";
import { splitPortalPath } from "@/lib/portal";
import { reauth } from "@/lib/reauth";
import { isWriteLockedError } from "@/lib/write-lock";
import { getApiBaseUrl } from "./api-base-url";

export const teacherNotificationsQueryKey = ["teacher-notifications"] as const;

export const TEACHER_NOTIF_STALE_MS = 30_000;
export const TEACHER_NOTIF_POLL_MS = 60_000;

export interface ParsedTeacherNotificationTarget {
	to: string;
	search?: Record<string, string>;
}

/**
 * Parse an internal notification `linkPath` safely into a TanStack Router target:
 * - Rejects empty strings, protocol-relative URLs (`//...`), backslashes, and schemes (`http:`, `javascript:`).
 * - Strips the router base path (`/teacher` or `/admin`) when present.
 */
export function parseTeacherNotificationTarget(
	linkPath: string,
): ParsedTeacherNotificationTarget | null {
	const raw = linkPath.trim();
	if (!raw?.startsWith("/") || raw.startsWith("//")) return null;
	if (raw.includes("\\")) return null;

	let parsed: URL;
	try {
		parsed = new URL(raw, "http://localhost");
	} catch {
		return null;
	}
	if (parsed.origin !== "http://localhost") return null;

	const pathname = splitPortalPath(parsed.pathname)?.subPath ?? parsed.pathname;
	if (!pathname.startsWith("/") || pathname.startsWith("//")) return null;

	const searchEntries: [string, string][] = [];
	parsed.searchParams.forEach((value, key) => {
		searchEntries.push([key, value]);
	});
	if (searchEntries.length === 0) {
		return { to: pathname };
	}
	return {
		to: pathname,
		search: Object.fromEntries(searchEntries),
	};
}

export async function fetchTeacherNotifications(
	baseUrl: string = getApiBaseUrl(),
	signal?: AbortSignal,
): Promise<TeacherNotificationInboxResponse> {
	const res = await fetch(`${baseUrl}/api/teacher-notifications`, {
		credentials: "include",
		signal,
	});
	if (!res.ok) {
		throw new HttpError(
			res.status,
			`Failed to load teacher notifications: ${res.status}`,
		);
	}
	return teacherNotificationInboxResponseSchema.parse(await res.json());
}

export async function markTeacherNotificationRead(
	id: string,
	baseUrl: string = getApiBaseUrl(),
): Promise<TeacherNotificationReadResponse> {
	const res = await fetch(
		`${baseUrl}/api/teacher-notifications/${encodeURIComponent(id)}/read`,
		{
			method: "POST",
			credentials: "include",
			headers: { "content-type": "application/json" },
			body: "{}",
		},
	);
	if (!res.ok) {
		throw new HttpError(
			res.status,
			`Failed to mark notification read: ${res.status}`,
		);
	}
	return teacherNotificationReadResponseSchema.parse(await res.json());
}

export async function markAllTeacherNotificationsRead(
	baseUrl: string = getApiBaseUrl(),
): Promise<TeacherNotificationReadAllResponse> {
	const res = await fetch(`${baseUrl}/api/teacher-notifications/read-all`, {
		method: "POST",
		credentials: "include",
		headers: { "content-type": "application/json" },
		body: "{}",
	});
	if (!res.ok) {
		throw new HttpError(
			res.status,
			`Failed to mark all notifications read: ${res.status}`,
		);
	}
	return teacherNotificationReadAllResponseSchema.parse(await res.json());
}

export function useTeacherNotifications() {
	return useQuery({
		queryKey: teacherNotificationsQueryKey,
		queryFn: ({ signal }) => fetchTeacherNotifications(undefined, signal),
		staleTime: TEACHER_NOTIF_STALE_MS,
		refetchInterval: TEACHER_NOTIF_POLL_MS,
		refetchIntervalInBackground: false,
		throwOnError: false,
	});
}

export function useMarkTeacherNotificationRead() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (id: string) => markTeacherNotificationRead(id),
		onMutate: async () => {
			await queryClient.cancelQueries({
				queryKey: teacherNotificationsQueryKey,
			});
		},
		onSuccess: (_res, id) => {
			const readAtIso = new Date().toISOString();
			queryClient.setQueryData<TeacherNotificationInboxResponse>(
				teacherNotificationsQueryKey,
				(prev) => {
					if (!prev) return prev;
					let decremented = 0;
					const items = prev.items.map((item) => {
						if (item.id !== id) return item;
						if (item.readAt === null) decremented = 1;
						return { ...item, readAt: readAtIso };
					});
					return {
						items,
						unread: Math.max(0, prev.unread - decremented),
					};
				},
			);
		},
		onError: (error) => {
			if (isHttpError(error) && error.status === 401) {
				reauth();
			}
		},
	});
}

export function useMarkAllTeacherNotificationsRead() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: () => markAllTeacherNotificationsRead(),
		onMutate: async () => {
			await queryClient.cancelQueries({
				queryKey: teacherNotificationsQueryKey,
			});
		},
		onSuccess: () => {
			const nowIso = new Date().toISOString();
			queryClient.setQueryData<TeacherNotificationInboxResponse>(
				teacherNotificationsQueryKey,
				(prev) => {
					if (!prev) return prev;
					return {
						items: prev.items.map((item) =>
							item.readAt === null ? { ...item, readAt: nowIso } : item,
						),
						unread: 0,
					};
				},
			);
		},
		onError: (error) => {
			if (isHttpError(error) && error.status === 401) {
				reauth();
				return;
			}
			// Lúc bị khóa ghi thì lời báo chung đã hiện và nói đúng lý do.
			if (isWriteLockedError(error)) return;
			toast.error(
				isNetworkError(error)
					? NETWORK_ERROR_MESSAGE
					: "Chưa đánh dấu đã đọc được. Vui lòng thử lại.",
			);
		},
	});
}
