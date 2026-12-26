import { ACCOUNT_ERROR_CODES } from "@teacher-os/api/contracts";
import { beforeEach, describe, expect, test } from "vitest";
import {
	beginSessionRevalidation,
	getRoleBlockReason,
	isRoleBlocked,
	markRoleBlocked,
	markRoleBlockedFromRead,
	resetRoleBlockedForTest,
	subscribeRoleBlocked,
} from "./role-block";

beforeEach(() => {
	resetRoleBlockedForTest();
});

describe("role-block single-flight flag", () => {
	test("starts clear; mark flips it and notifies subscribers exactly once", () => {
		expect(isRoleBlocked()).toBe(false);
		expect(getRoleBlockReason()).toBeUndefined();
		const notifications: number[] = [];
		const unsubscribe = subscribeRoleBlocked(() => {
			notifications.push(notifications.length);
		});

		markRoleBlocked();
		markRoleBlocked(); // second call is a no-op (single-flight)

		expect(isRoleBlocked()).toBe(true);
		expect(notifications).toEqual([0]);
		unsubscribe();
	});

	test("stores blockReason when marked with ACCOUNT_TEACHER_EMAIL_UNVERIFIED (#524)", () => {
		markRoleBlocked(ACCOUNT_ERROR_CODES.TEACHER_EMAIL_UNVERIFIED);
		expect(isRoleBlocked()).toBe(true);
		expect(getRoleBlockReason()).toBe(
			ACCOUNT_ERROR_CODES.TEACHER_EMAIL_UNVERIFIED,
		);
	});

	test("defers markRoleBlockedFromRead while SWR session revalidation is active and supports suppressPending (#960)", () => {
		const end1 = beginSessionRevalidation();
		markRoleBlockedFromRead(ACCOUNT_ERROR_CODES.STUDENT_ON_TEACHER_APP);
		expect(isRoleBlocked()).toBe(false);

		end1({ suppressPending: true });
		expect(isRoleBlocked()).toBe(false);

		const end2 = beginSessionRevalidation();
		markRoleBlockedFromRead(ACCOUNT_ERROR_CODES.STUDENT_ON_TEACHER_APP);
		expect(isRoleBlocked()).toBe(false);

		end2();
		expect(isRoleBlocked()).toBe(true);
		expect(getRoleBlockReason()).toBe(
			ACCOUNT_ERROR_CODES.STUDENT_ON_TEACHER_APP,
		);
	});
});
