import { describe, expect, it } from "vitest";
import {
	resolveStudentInternalNavigation,
	toStudentReturnUrl,
	validateReturnUrl,
} from "./validate-return-url";

describe("validate-return-url", () => {
	it("preserves safe /student deep-links and prefixes internal hrefs via toStudentReturnUrl", () => {
		const path = "/student/classes/cls-1/materials/mat-1";
		expect(validateReturnUrl(path)).toBe(path);
		expect(toStudentReturnUrl("/classes/cls-1/materials/mat-1")).toBe(path);
		expect(toStudentReturnUrl("/")).toBe("/student");
		expect(toStudentReturnUrl("/?tab=1")).toBe("/student?tab=1");
		expect(toStudentReturnUrl("/#top")).toBe("/student#top");
		expect(toStudentReturnUrl("//evil.example/foo")).toBe("/student");
		expect(toStudentReturnUrl("/\\evil.example/foo")).toBe("/student");
	});

	it("resolves safe internal navigation with search and hash", () => {
		expect(
			resolveStudentInternalNavigation(
				"/student/classes/cls-1/materials/mat-1",
			),
		).toEqual({
			to: "/classes/cls-1/materials/mat-1",
			search: undefined,
			hash: undefined,
		});
		expect(
			resolveStudentInternalNavigation(
				"/student/classes/cls-1?tab=materials&mk=file#pinned",
			),
		).toEqual({
			to: "/classes/cls-1",
			search: { tab: "materials", mk: "file" },
			hash: "pinned",
		});
		expect(resolveStudentInternalNavigation("/student")).toEqual({
			to: "/",
			search: undefined,
			hash: undefined,
		});
	});

	it("blocks open-redirect, foreign role, traversal, double-slash after /student, and control chars", () => {
		for (const payload of [
			"https://evil.example/student/classes/c/materials/m",
			"//evil.example/student/classes/c/materials/m",
			"/\\evil.example/foo",
			"/student//evil.example/foo",
			"/student/\\evil.example/foo",
			"/teacher/classes/cls-1",
			"/platform/library",
			"/student/../teacher/classes",
			"/student/%2e%2e/teacher",
			"/student/classes/c\u0000/materials/m",
			"/student/classes/c\n/materials/m",
		]) {
			expect(resolveStudentInternalNavigation(payload), payload).toEqual({
				to: "/",
				search: undefined,
				hash: undefined,
			});
		}
	});

	it("blocks onboarding self-loop when disallowOnboarding is true while allowing prefix-similar routes", () => {
		for (const onboardingPath of [
			"/student/onboarding",
			"/student/onboarding?x=1",
			"/student/onboarding/step",
			"/student/ONBOARDING",
		]) {
			expect(
				resolveStudentInternalNavigation(onboardingPath, {
					disallowOnboarding: true,
				}),
				onboardingPath,
			).toEqual({ to: "/" });
		}

		expect(
			resolveStudentInternalNavigation("/student/onboarding-guide", {
				disallowOnboarding: true,
			}),
		).toEqual({
			to: "/onboarding-guide",
			search: undefined,
			hash: undefined,
		});
	});
});
