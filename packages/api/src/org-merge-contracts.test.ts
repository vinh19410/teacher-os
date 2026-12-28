import { expect, test } from "vitest";
import {
	ORG_MERGE_BLOCKER_MESSAGES,
	ORG_MERGE_REFERENCE_HEADINGS,
	ORG_MERGE_STEP_MESSAGES,
} from "./org-merge-contracts";

test("no message names a field of the answer", () => {
	const messages = [ORG_MERGE_BLOCKER_MESSAGES, ORG_MERGE_STEP_MESSAGES]
		.flatMap((group) => Object.values(group))
		.filter((message) => /[a-z][A-Z]|_/.test(message));
	expect(messages).toEqual([]);
});

test("the message about links uses the headings of the table", () => {
	for (const heading of Object.values(ORG_MERGE_REFERENCE_HEADINGS)) {
		expect(ORG_MERGE_BLOCKER_MESSAGES.LINKED_WITH_CENTER).toContain(
			`«${heading}»`,
		);
	}
});
