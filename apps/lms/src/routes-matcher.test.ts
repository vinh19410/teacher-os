import { readdirSync } from "node:fs";
import path from "node:path";
import { STAFF_INVITATION_PATH } from "@teacher-os/api/center-contracts";
import { FORMER_CONSOLE_SEGMENTS } from "@teacher-os/auth/role";
import { describe, expect, it } from "vitest";
import {
	FORMER_CONSOLE_ROUTE_OWNERS,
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

/** First URL segments of an app's file routes; the index route is `""`. */
function routeSegments(app: "admin" | "web"): Set<string> {
	const root = path.resolve(import.meta.dirname, "../..", app, "src/routes");
	const segments = ["", "_auth"].flatMap((folder) =>
		readdirSync(path.join(root, folder), { withFileTypes: true })
			.map((entry) =>
				entry.isDirectory() ? entry.name : entry.name.split(".")[0],
			)
			.filter(
				(name) =>
					!/\.test\.tsx?$/.test(name ?? "") &&
					!["__root", "_auth", "route", "code-splitting-guard"].includes(
						name ?? "",
					),
			)
			.map((name) => (name === "index" ? "" : (name ?? ""))),
	);
	return new Set(segments);
}

describe("who owns a path under /admin", () => {
	const consoleRoutes = routeSegments("admin");
	const webRoutes = routeSegments("web");

	it("has a decision for every route of the console", () => {
		expect(consoleRoutes).toContain("library");
		expect(webRoutes).toContain("tuition");
		for (const segment of consoleRoutes) {
			expect(
				Object.hasOwn(FORMER_CONSOLE_ROUTE_OWNERS, segment),
				`decide in FORMER_CONSOLE_ROUTE_OWNERS who owns /admin/${segment}`,
			).toBe(true);
		}
	});

	it("gives a name that exists in both apps to the center portal", () => {
		for (const [segment, owner] of Object.entries(
			FORMER_CONSOLE_ROUTE_OWNERS,
		)) {
			if (webRoutes.has(segment)) {
				expect(owner, `/admin/${segment} is a page of apps/web`).toBe("center");
			}
		}
	});

	it("keeps the console pages known to the sign-in redirect in step", () => {
		const signInPages = [
			"login",
			"forgot-password",
			"reset-password",
			"register",
		];
		expect([...FORMER_CONSOLE_SEGMENTS].sort()).toEqual(
			Object.keys(FORMER_CONSOLE_ROUTE_OWNERS)
				.filter((segment) => !signInPages.includes(segment))
				.sort(),
		);
	});
});
