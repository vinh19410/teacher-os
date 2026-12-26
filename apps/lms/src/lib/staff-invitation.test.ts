// @vitest-environment jsdom
import { STAFF_INVITATION_PATH } from "@teacher-os/api/center-contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STAFF_INVITATION_ROUTE } from "@/routes-matcher";
import {
	captureStaffInvitationToken,
	clearStaffInvitationToken,
	readStaffInvitationToken,
	staffInvitationReturnUrl,
	withStaffInvitationReturn,
} from "./staff-invitation";

const TOKEN = "AbC-123_xyz";

beforeEach(() => {
	clearStaffInvitationToken();
});

afterEach(() => {
	vi.restoreAllMocks();
	window.history.replaceState(null, "", "/");
});

describe("staff invitation token", () => {
	it("moves the token from the fragment to the tab and cleans the address", () => {
		window.history.replaceState(
			{ key: "kept" },
			"",
			`${STAFF_INVITATION_PATH}?token=ignored#token=${TOKEN}`,
		);
		const entries = window.history.length;

		expect(captureStaffInvitationToken()).toBe(true);

		expect(window.location.href).toBe(
			`${window.location.origin}${STAFF_INVITATION_PATH}`,
		);
		expect(window.history.state).toEqual({ key: "kept" });
		expect(window.history.length).toBe(entries);
		expect(window.sessionStorage.length).toBe(1);
		expect(readStaffInvitationToken()).toBe(TOKEN);

		clearStaffInvitationToken();
		expect(readStaffInvitationToken()).toBeNull();
		expect(window.sessionStorage.length).toBe(0);
	});

	it("keeps the stored token when the page opens again without one", () => {
		window.history.replaceState(
			null,
			"",
			`${STAFF_INVITATION_PATH}/#token=${TOKEN}`,
		);
		captureStaffInvitationToken();
		window.history.replaceState(null, "", `${STAFF_INVITATION_PATH}#other=1`);

		expect(captureStaffInvitationToken()).toBe(false);
		expect(window.location.hash).toBe("");
		expect(readStaffInvitationToken()).toBe(TOKEN);
	});

	it("leaves the fragment of every other page alone", () => {
		window.history.replaceState(null, "", `/login#token=${TOKEN}`);
		expect(captureStaffInvitationToken()).toBe(false);
		expect(window.location.hash).toBe(`#token=${TOKEN}`);
		expect(readStaffInvitationToken()).toBeNull();
	});

	it("uses the new token when the browser can no longer store it", () => {
		window.history.replaceState(
			null,
			"",
			`${STAFF_INVITATION_PATH}#token=old-token`,
		);
		captureStaffInvitationToken();
		vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
			throw new Error("quota");
		});
		window.history.replaceState(
			null,
			"",
			`${STAFF_INVITATION_PATH}#token=${TOKEN}`,
		);
		expect(captureStaffInvitationToken()).toBe(true);
		expect(readStaffInvitationToken()).toBe(TOKEN);
	});

	it("still works when the browser refuses session storage", () => {
		for (const method of ["getItem", "setItem", "removeItem"] as const) {
			vi.spyOn(Storage.prototype, method).mockImplementation(() => {
				throw new Error("denied");
			});
		}
		window.history.replaceState(
			null,
			"",
			`${STAFF_INVITATION_PATH}#token=${TOKEN}`,
		);
		expect(captureStaffInvitationToken()).toBe(true);
		expect(readStaffInvitationToken()).toBe(TOKEN);
		clearStaffInvitationToken();
		expect(readStaffInvitationToken()).toBeNull();
	});
});

describe("return marker", () => {
	it("uses the address the invitation email links to", () => {
		expect(STAFF_INVITATION_ROUTE).toBe(STAFF_INVITATION_PATH);
	});

	it("accepts only the exact page, so a token can never travel with it", () => {
		expect(staffInvitationReturnUrl(STAFF_INVITATION_PATH)).toBe(
			STAFF_INVITATION_PATH,
		);
		for (const value of [
			`${STAFF_INVITATION_PATH}#token=${TOKEN}`,
			`${STAFF_INVITATION_PATH}?token=${TOKEN}`,
			`//evil.example${STAFF_INVITATION_PATH}`,
			"/teacher",
			undefined,
			1,
		]) {
			expect(staffInvitationReturnUrl(value)).toBeUndefined();
		}
	});

	it("adds the marker to links used by email and OAuth", () => {
		const { origin } = window.location;
		expect(
			withStaffInvitationReturn(
				"/verify-email?verified=ok",
				STAFF_INVITATION_PATH,
			),
		).toBe(`${origin}/verify-email?verified=ok&returnUrl=%2Fstaff-invitation`);
		expect(withStaffInvitationReturn("/login", "/teacher")).toBe(
			`${origin}/login`,
		);
	});
});
