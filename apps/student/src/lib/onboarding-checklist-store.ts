import { useCallback, useEffect, useState } from "react";
import {
	isOnboardingVideoId,
	type OnboardingVideoId,
} from "./onboarding-videos-config";

export const ONBOARDING_CHECKLIST_STORAGE_PREFIX =
	"student_onboarding_checklist_v1:";

export interface OnboardingChecklistState {
	watchedIds: OnboardingVideoId[];
	collapsed: boolean;
	dismissed: boolean;
}

export type OnboardingChecklistStorageLike = Pick<
	Storage,
	"getItem" | "setItem" | "removeItem"
>;

const DEFAULT_CHECKLIST_STATE: Readonly<OnboardingChecklistState> = {
	watchedIds: [],
	collapsed: false,
	dismissed: false,
};

function createEmptyState(): OnboardingChecklistState {
	return {
		watchedIds: [],
		collapsed: false,
		dismissed: false,
	};
}

function getDefaultStorage(): OnboardingChecklistStorageLike | null {
	if (typeof window === "undefined") {
		return null;
	}
	try {
		return window.localStorage;
	} catch {
		return null;
	}
}

export function onboardingChecklistStorageKey(userId: string): string {
	return `${ONBOARDING_CHECKLIST_STORAGE_PREFIX}${userId.trim()}`;
}

function sanitizeChecklistState(raw: unknown): OnboardingChecklistState {
	if (!raw || typeof raw !== "object") {
		return createEmptyState();
	}
	const record = raw as Record<string, unknown>;
	const watchedSet = new Set<OnboardingVideoId>();
	if (Array.isArray(record.watchedIds)) {
		for (const entry of record.watchedIds) {
			if (isOnboardingVideoId(entry)) {
				watchedSet.add(entry);
			}
		}
	}
	return {
		watchedIds: Array.from(watchedSet),
		collapsed: record.collapsed === true,
		dismissed: record.dismissed === true,
	};
}

export function readOnboardingChecklistState(
	userId: string,
	storage: OnboardingChecklistStorageLike | null = getDefaultStorage(),
): OnboardingChecklistState {
	const trimmedUserId = userId.trim();
	if (!trimmedUserId || !storage) {
		return createEmptyState();
	}
	try {
		const raw = storage.getItem(onboardingChecklistStorageKey(trimmedUserId));
		if (!raw) {
			return createEmptyState();
		}
		return sanitizeChecklistState(JSON.parse(raw));
	} catch {
		return createEmptyState();
	}
}

export function writeOnboardingChecklistState(
	userId: string,
	state: OnboardingChecklistState,
	storage: OnboardingChecklistStorageLike | null = getDefaultStorage(),
): boolean {
	const trimmedUserId = userId.trim();
	if (!trimmedUserId || !storage) {
		return false;
	}
	try {
		const normalized = sanitizeChecklistState(state);
		storage.setItem(
			onboardingChecklistStorageKey(trimmedUserId),
			JSON.stringify(normalized),
		);
		return true;
	} catch {
		return false;
	}
}

export function clearOnboardingChecklistState(
	userId: string,
	storage: OnboardingChecklistStorageLike | null = getDefaultStorage(),
): void {
	const trimmedUserId = userId.trim();
	if (!trimmedUserId || !storage) {
		return;
	}
	try {
		storage.removeItem(onboardingChecklistStorageKey(trimmedUserId));
	} catch {
		// Bỏ qua an toàn khi trình duyệt khóa bộ nhớ cục bộ.
	}
}

export function applyWatchedState(
	state: OnboardingChecklistState,
	videoId: OnboardingVideoId,
	watched: boolean,
): OnboardingChecklistState {
	const nextSet = new Set(state.watchedIds);
	if (watched) {
		nextSet.add(videoId);
	} else {
		nextSet.delete(videoId);
	}
	return {
		...state,
		watchedIds: Array.from(nextSet),
	};
}

export interface OnboardingChecklistController {
	state: OnboardingChecklistState;
	markWatched: (videoId: OnboardingVideoId) => void;
	setWatched: (videoId: OnboardingVideoId, watched: boolean) => void;
	toggleWatched: (videoId: OnboardingVideoId) => void;
	setCollapsed: (collapsed: boolean) => void;
	setDismissed: (dismissed: boolean) => void;
}

export function useOnboardingChecklist(
	userId: string,
	storage?: OnboardingChecklistStorageLike | null,
): OnboardingChecklistController {
	const resolvedStorage = storage === undefined ? getDefaultStorage() : storage;
	const [state, setState] = useState<OnboardingChecklistState>(() =>
		readOnboardingChecklistState(userId, resolvedStorage),
	);

	useEffect(() => {
		setState(readOnboardingChecklistState(userId, resolvedStorage));
	}, [userId, resolvedStorage]);

	const updateState = useCallback(
		(updater: (prev: OnboardingChecklistState) => OnboardingChecklistState) => {
			setState((prev) => {
				const next = updater(prev);
				writeOnboardingChecklistState(userId, next, resolvedStorage);
				return next;
			});
		},
		[userId, resolvedStorage],
	);

	const markWatched = useCallback(
		(videoId: OnboardingVideoId) => {
			updateState((prev) => applyWatchedState(prev, videoId, true));
		},
		[updateState],
	);

	const setWatched = useCallback(
		(videoId: OnboardingVideoId, watched: boolean) => {
			updateState((prev) => applyWatchedState(prev, videoId, watched));
		},
		[updateState],
	);

	const toggleWatched = useCallback(
		(videoId: OnboardingVideoId) => {
			updateState((prev) =>
				applyWatchedState(prev, videoId, !prev.watchedIds.includes(videoId)),
			);
		},
		[updateState],
	);

	const setCollapsed = useCallback(
		(collapsed: boolean) => {
			updateState((prev) => ({ ...prev, collapsed }));
		},
		[updateState],
	);

	const setDismissed = useCallback(
		(dismissed: boolean) => {
			updateState((prev) => ({
				...prev,
				dismissed,
				collapsed: dismissed ? prev.collapsed : false,
			}));
		},
		[updateState],
	);

	return {
		state: state ?? DEFAULT_CHECKLIST_STATE,
		markWatched,
		setWatched,
		toggleWatched,
		setCollapsed,
		setDismissed,
	};
}
