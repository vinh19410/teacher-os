import { useSyncExternalStore } from "react";

let placementBlocking = false;
const listeners = new Set<() => void>();

function notify(): void {
	for (const listener of listeners) {
		listener();
	}
}

export function setFeedbackPlacementBlocking(blocking: boolean): void {
	if (placementBlocking === blocking) return;
	placementBlocking = blocking;
	notify();
}

export function getFeedbackPlacementBlocking(): boolean {
	return placementBlocking;
}

export function subscribeFeedbackModalGate(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

export function useFeedbackPlacementBlocking(): boolean {
	return useSyncExternalStore(
		subscribeFeedbackModalGate,
		getFeedbackPlacementBlocking,
		getFeedbackPlacementBlocking,
	);
}

export function resetFeedbackModalGateForTests(): void {
	if (!placementBlocking) return;
	placementBlocking = false;
	notify();
}
