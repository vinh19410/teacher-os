import { STAFF_INVITATION_PATH } from "@teacher-os/api/center-contracts";
import { describe, expect, it } from "vitest";
import {
	isStaffInvitationPath,
	isValidLmsRootRoute,
	STAFF_INVITATION_ROUTE,
} from "./routes-matcher.ts";

describe("staff invitation route", () => {
	it("serves the exact address the invitation email links to", () => {
		expect(STAFF_INVITATION_ROUTE).toBe(STAFF_INVITATION_PATH);
		for (const path of [STAFF_INVITATION_PATH, `${STAFF_INVITATION_PATH}/`]) {
			expect(isValidLmsRootRoute(path)).toBe(true);
			expect(isStaffInvitationPath(path)).toBe(true);
		}
	});

	it("does not match neighbouring addresses", () => {
		for (const path of [
			`${STAFF_INVITATION_PATH}/extra`,
			`${STAFF_INVITATION_PATH}s`,
			`/teacher${STAFF_INVITATION_PATH}`,
		]) {
			expect(isValidLmsRootRoute(path)).toBe(false);
			expect(isStaffInvitationPath(path)).toBe(false);
		}
	});
});
