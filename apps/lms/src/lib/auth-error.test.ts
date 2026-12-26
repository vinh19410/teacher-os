import { ACCOUNT_ERROR_CODES } from "@teacher-os/api/contracts";
import { expect, it } from "vitest";
import {
	getBlockedErrorMessage,
	getLoginToastErrorMessage,
} from "./auth-error";

it("explains a pending invitation and a suspended membership", () => {
	const pending = ACCOUNT_ERROR_CODES.STAFF_INVITATION_PENDING;
	const suspended = ACCOUNT_ERROR_CODES.MEMBERSHIP_SUSPENDED;
	expect(getBlockedErrorMessage(pending)).toMatch(/email lời mời gần nhất/);
	expect(getBlockedErrorMessage(suspended)).toMatch(/tạm ngưng/);
	expect(getLoginToastErrorMessage(suspended)).toBe(
		getBlockedErrorMessage(suspended),
	);
});
