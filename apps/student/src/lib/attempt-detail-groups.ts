import type { QuizAttemptDetail } from "@teacher-os/api/contracts";

/**
 * Resolves `groups` for `AttemptDetailScreen`: when the server explicitly
 * returned `attempt.optionBank` (a frozen snapshot or resolved bank), trust
 * `attempt.groups` (even if `undefined` for an ungrouped frozen snapshot)
 * instead of falling back to live `quizGroups` that may have been added later.
 */
export function resolveAttemptDetailGroups(
	attempt: Pick<QuizAttemptDetail, "optionBank" | "groups">,
	quizGroups: QuizAttemptDetail["groups"],
): QuizAttemptDetail["groups"] {
	return attempt.optionBank !== undefined
		? attempt.groups
		: (attempt.groups ?? quizGroups);
}
