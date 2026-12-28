import { describe, expect, test } from "vitest";
import {
	adminCenterCreateSchema,
	adminCenterUpdateSchema,
	adminMemberSuspendSchema,
	CENTER_ACCESS_ERROR_CODES,
	CENTER_ACCESS_ERROR_MESSAGES,
	CENTER_ERROR_CODES,
	CENTER_ERROR_MESSAGES,
	STAFF_INVITATION_ERROR_CODES,
	STAFF_INVITATION_ERROR_MESSAGES,
	staffInvitationCreateSchema,
	staffInvitationLookupResponseSchema,
	staffInvitationTokenSchema,
} from "./center-contracts";

describe("staff invitations", () => {
	test("normalizes the email so that matching is exact later", () => {
		expect(
			staffInvitationCreateSchema.parse({
				email: "  Guest@Example.COM ",
				role: "owner",
			}),
		).toEqual({ email: "guest@example.com", role: "owner" });
	});

	test("only offers the two center roles", () => {
		for (const role of ["teacher", "admin", "ta", "student", ""]) {
			expect(
				staffInvitationCreateSchema.safeParse({
					email: "guest@example.com",
					role,
				}).success,
			).toBe(false);
		}
	});

	test("accepts nothing but a token from the person opening the link", () => {
		expect(staffInvitationTokenSchema.safeParse({ token: "abc" }).success).toBe(
			true,
		);
		for (const body of [
			{},
			{ token: "" },
			{ token: "x".repeat(201) },
			{ token: "abc", role: "owner" },
		]) {
			expect(staffInvitationTokenSchema.safeParse(body).success).toBe(false);
		}
	});

	test("describes why an account is blocked with a known code", () => {
		const lookup = {
			centerName: "Trung tâm",
			role: "class_teacher",
			emailHint: "g•••@example.com",
			expiresAt: "2026-06-08T00:00:00.000Z",
			state: "blocked",
			reason: {
				code: STAFF_INVITATION_ERROR_CODES.STUDENT_STUDYING,
				message: "…",
			},
		};
		expect(staffInvitationLookupResponseSchema.safeParse(lookup).success).toBe(
			true,
		);
		expect(
			staffInvitationLookupResponseSchema.safeParse({
				...lookup,
				reason: { code: "SOMETHING_ELSE", message: "…" },
			}).success,
		).toBe(false);
	});
});

describe("centers", () => {
	test("needs a real name and at least one change", () => {
		expect(adminCenterCreateSchema.parse({ displayName: "  Hà Nội " })).toEqual(
			{ displayName: "Hà Nội" },
		);
		expect(
			adminCenterCreateSchema.safeParse({ displayName: " " }).success,
		).toBe(false);
		expect(adminCenterUpdateSchema.safeParse({}).success).toBe(false);
		expect(
			adminCenterUpdateSchema.safeParse({ status: "inactive" }).success,
		).toBe(false);
	});

	test("needs a reason to suspend someone", () => {
		expect(adminMemberSuspendSchema.safeParse({ reason: " " }).success).toBe(
			false,
		);
		expect(adminMemberSuspendSchema.parse({ reason: " Nghỉ " })).toEqual({
			reason: "Nghỉ",
		});
	});
});

test("every error code has its own message", () => {
	const messages = {
		...CENTER_ACCESS_ERROR_MESSAGES,
		...CENTER_ERROR_MESSAGES,
		...STAFF_INVITATION_ERROR_MESSAGES,
	};
	const codes = [
		...Object.values(CENTER_ACCESS_ERROR_CODES),
		...Object.values(CENTER_ERROR_CODES),
		...Object.values(STAFF_INVITATION_ERROR_CODES),
	];
	expect(new Set(codes).size).toBe(codes.length);
	expect(Object.keys(messages).sort()).toEqual([...codes].sort());
	for (const code of codes) expect(messages[code].length).toBeGreaterThan(10);
});
