export const FEEDBACK_SNOOZE_STORAGE_PREFIX = "feedback_snoozed:";

export function buildFeedbackSnoozeKey(
	userId: string,
	orgId: string,
	sessionKey: string | null,
): string {
	const safeUser = userId.trim() || "anon";
	const safeOrg = orgId.trim() || "default";
	const safeSession = sessionKey?.trim() || "current";
	return `${FEEDBACK_SNOOZE_STORAGE_PREFIX}${safeUser}:${safeOrg}:${safeSession}`;
}

export function getSnoozedFeedbackDispatchIds(
	userId: string,
	orgId: string,
	sessionKey: string | null,
): string[] {
	if (typeof window === "undefined") return [];
	try {
		const raw = window.sessionStorage.getItem(
			buildFeedbackSnoozeKey(userId, orgId, sessionKey),
		);
		if (!raw) return [];
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed.filter((v): v is string => typeof v === "string");
	} catch {
		return [];
	}
}

export function markFeedbackSessionSnoozed(
	userId: string,
	orgId: string,
	sessionKey: string | null,
	dispatchIds: readonly string[],
): void {
	if (typeof window === "undefined" || dispatchIds.length === 0) return;
	const key = buildFeedbackSnoozeKey(userId, orgId, sessionKey);
	try {
		const existing = getSnoozedFeedbackDispatchIds(userId, orgId, sessionKey);
		const merged = Array.from(new Set([...existing, ...dispatchIds]));
		window.sessionStorage.setItem(key, JSON.stringify(merged));
	} catch {
		// Ignore sessionStorage quota or privacy mode errors
	}
}

export function clearAllFeedbackSnoozeStorage(): void {
	if (typeof window === "undefined") return;
	try {
		const toRemove: string[] = [];
		for (let i = 0; i < window.sessionStorage.length; i += 1) {
			const k = window.sessionStorage.key(i);
			if (k?.startsWith(FEEDBACK_SNOOZE_STORAGE_PREFIX)) {
				toRemove.push(k);
			}
		}
		for (const k of toRemove) {
			window.sessionStorage.removeItem(k);
		}
	} catch {
		// Ignore sessionStorage errors
	}
}
