import { useSyncExternalStore } from "react";

type PlacementGateState = "unknown" | "blocking" | "clear";

let placementGateState: PlacementGateState = "unknown";
const listeners = new Set<() => void>();

function notify(): void {
	for (const listener of listeners) {
		listener();
	}
}

export function isStudentOverviewHomePath(pathname: string): boolean {
	const normalized = pathname.replace(/^\/student(?=\/|$)/, "") || "/";
	return normalized === "/";
}

function resolveEffectiveBlocking(
	state: PlacementGateState,
	pathname?: string,
): boolean {
	if (state === "blocking") return true;
	if (state === "clear") return false;
	const effectivePath =
		pathname ?? (typeof window !== "undefined" ? window.location.pathname : "");
	return effectivePath ? isStudentOverviewHomePath(effectivePath) : false;
}

export function setFeedbackPlacementBlocking(blocking: boolean): void {
	const next: PlacementGateState = blocking ? "blocking" : "clear";
	if (placementGateState === next) return;
	placementGateState = next;
	notify();
}

export function resetFeedbackPlacementBlocking(): void {
	if (placementGateState === "unknown") return;
	placementGateState = "unknown";
	notify();
}

export function getFeedbackPlacementBlocking(pathname?: string): boolean {
	return resolveEffectiveBlocking(placementGateState, pathname);
}

export function subscribeFeedbackModalGate(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

function getPlacementGateState(): PlacementGateState {
	return placementGateState;
}

export function useFeedbackPlacementBlocking(pathname?: string): boolean {
	const state = useSyncExternalStore(
		subscribeFeedbackModalGate,
		getPlacementGateState,
		getPlacementGateState,
	);
	return resolveEffectiveBlocking(state, pathname);
}

export function resetFeedbackModalGateForTests(): void {
	resetFeedbackPlacementBlocking();
}
