import { describe, expect, test } from "vitest";
import {
	ANALYTICS_READ_ROLES,
	CLASS_MATERIAL_WRITE_ROLES,
	CLASS_SESSION_MANAGE_ROLES,
	CLASS_STATUS_MANAGE_ROLES,
	canAccessFinance,
	canManageClassSessions,
	canManageClassStatus,
	canManageContentBank,
	canManageWeeklyReports,
	canManageZoomMeetings,
	canPublishGrade,
	canReadAnalytics,
	canReadMaterials,
	canReadMessageTemplates,
	canReadWeeklyReports,
	canResetZoomPool,
	canReviewGrade,
	canUseMcp,
	canWriteClassMaterials,
	canWriteMaterials,
	canWriteMessageTemplates,
	FINANCE_ROLES,
	GRADING_PUBLISH_ROLES,
	GRADING_REVIEW_ROLES,
	isClassScopedRole,
	isPathForRole,
	MATERIAL_READ_ROLES,
	MATERIAL_WRITE_ROLES,
	MESSAGE_TEMPLATE_READ_ROLES,
	MESSAGE_TEMPLATE_WRITE_ROLES,
	ROLE_HOME_PATH,
	resolveAllowlistRole,
	resolvePostAuthRedirect,
	resolvePostAuthRedirectWithNotice,
	resolveRequestApp,
	resolveUserRole,
	roleHomePath,
	WEEKLY_REPORT_MANAGE_ROLES,
	WEEKLY_REPORT_READ_ROLES,
	ZOOM_MANAGE_ROLES,
} from "./role";

const STUDENT = ["http://localhost:8003", "https://portal.example.com"];
const TEACHER = ["http://localhost:8001", "https://app.example.com"];
const ADMIN = ["http://localhost:8004", "https://admin.example.com"];

describe("resolveUserRole", () => {
	test("student maps to student", () => {
		expect(resolveUserRole("student")).toBe("student");
	});

	test("teacher and NULL/undefined fall back to teacher", () => {
		expect(resolveUserRole("teacher")).toBe("teacher");
		expect(resolveUserRole(null)).toBe("teacher");
		expect(resolveUserRole(undefined)).toBe("teacher");
		expect(resolveUserRole("weird")).toBe("teacher");
	});
});

describe("resolveRequestApp", () => {
	test("exact student origin → student", () => {
		expect(
			resolveRequestApp({
				origin: "http://localhost:8003",
				studentOrigins: STUDENT,
				teacherOrigins: TEACHER,
			}),
		).toBe("student");
		expect(
			resolveRequestApp({
				origin: "https://portal.example.com",
				studentOrigins: STUDENT,
				teacherOrigins: TEACHER,
			}),
		).toBe("student");
	});

	test("exact teacher origin → teacher", () => {
		expect(
			resolveRequestApp({
				origin: "http://localhost:8001",
				studentOrigins: STUDENT,
				teacherOrigins: TEACHER,
			}),
		).toBe("teacher");
	});

	test("origin matching is exact and case/whitespace tolerant only", () => {
		expect(
			resolveRequestApp({
				origin: "  HTTP://LOCALHOST:8003 ",
				studentOrigins: STUDENT,
				teacherOrigins: TEACHER,
			}),
		).toBe("student");
		expect(
			resolveRequestApp({
				origin: "http://localhost:8003.evil.com",
				studentOrigins: STUDENT,
				teacherOrigins: TEACHER,
			}),
		).toBe("student");
		expect(
			resolveRequestApp({
				origin: "http://localhost:80030",
				studentOrigins: STUDENT,
				teacherOrigins: TEACHER,
			}),
		).toBe("student");
	});

	test("unknown origin falls to oauthApp stamp", () => {
		expect(
			resolveRequestApp({
				origin: "https://stranger.example.com",
				oauthApp: "teacher",
				studentOrigins: STUDENT,
				teacherOrigins: TEACHER,
			}),
		).toBe("teacher");
		expect(
			resolveRequestApp({
				origin: null,
				oauthApp: "student",
				studentOrigins: STUDENT,
				teacherOrigins: TEACHER,
			}),
		).toBe("student");
	});

	test('literal "null" origin is never trusted', () => {
		expect(
			resolveRequestApp({
				origin: "null",
				oauthApp: null,
				studentOrigins: STUDENT,
				teacherOrigins: TEACHER,
			}),
		).toBe("student");
		expect(
			resolveRequestApp({
				origin: "null",
				oauthApp: "teacher",
				studentOrigins: STUDENT,
				teacherOrigins: TEACHER,
			}),
		).toBe("teacher");
	});

	test("missing everything defaults to student (least privilege)", () => {
		expect(
			resolveRequestApp({
				origin: null,
				oauthApp: null,
				studentOrigins: STUDENT,
				teacherOrigins: TEACHER,
			}),
		).toBe("student");
	});
});

describe("resolveUserRole — admin (plan #413 phase 1)", () => {
	test("admin maps to admin", () => {
		expect(resolveUserRole("admin")).toBe("admin");
	});
});

describe("resolveRequestApp — admin origin (plan #413 phase 1)", () => {
	test("exact admin origin → admin", () => {
		expect(
			resolveRequestApp({
				origin: "http://localhost:8004",
				studentOrigins: STUDENT,
				teacherOrigins: TEACHER,
				adminOrigins: ADMIN,
			}),
		).toBe("admin");
		expect(
			resolveRequestApp({
				origin: "https://admin.example.com",
				studentOrigins: STUDENT,
				teacherOrigins: TEACHER,
				adminOrigins: ADMIN,
			}),
		).toBe("admin");
	});

	test("admin origin matching is exact — prefix/suffix spoofs stay student", () => {
		expect(
			resolveRequestApp({
				origin: "http://localhost:80040",
				studentOrigins: STUDENT,
				teacherOrigins: TEACHER,
				adminOrigins: ADMIN,
			}),
		).toBe("student");
		expect(
			resolveRequestApp({
				origin: "https://admin.example.com.evil.com",
				studentOrigins: STUDENT,
				teacherOrigins: TEACHER,
				adminOrigins: ADMIN,
			}),
		).toBe("student");
		expect(
			resolveRequestApp({
				origin: "https://evil-admin.example.com",
				studentOrigins: STUDENT,
				teacherOrigins: TEACHER,
				adminOrigins: ADMIN,
			}),
		).toBe("student");
	});

	test("unknown origin with admin oauthApp stamp → admin", () => {
		expect(
			resolveRequestApp({
				origin: "https://stranger.example.com",
				oauthApp: "admin",
				studentOrigins: STUDENT,
				teacherOrigins: TEACHER,
				adminOrigins: ADMIN,
			}),
		).toBe("admin");
	});

	test("missing adminOrigins behaves like an empty admin list", () => {
		expect(
			resolveRequestApp({
				origin: "http://localhost:8004",
				studentOrigins: STUDENT,
				teacherOrigins: TEACHER,
			}),
		).toBe("student");
	});
});

describe("canAccessFinance (TOS-17 #451)", () => {
	test("allows teacher (legacy org owner), owner, and admin", () => {
		expect(FINANCE_ROLES).toEqual(["teacher", "owner", "admin"]);
		expect(canAccessFinance("teacher")).toBe(true);
		expect(canAccessFinance("owner")).toBe(true);
		expect(canAccessFinance("admin")).toBe(true);
	});

	test("denies ta, class_teacher, empty, null/undefined, and unknown roles", () => {
		expect(canAccessFinance("ta")).toBe(false);
		expect(canAccessFinance("class_teacher")).toBe(false);
		expect(canAccessFinance("")).toBe(false);
		expect(canAccessFinance("student")).toBe(false);
		expect(canAccessFinance("xyz")).toBe(false);
		expect(canAccessFinance(null)).toBe(false);
		expect(canAccessFinance(undefined)).toBe(false);
	});
});

describe("canPublishGrade / canReviewGrade (TOS-33 #481 AC-004)", () => {
	const ROLES = [
		"teacher",
		"owner",
		"admin",
		"class_teacher",
		"ta",
		"student",
		"xyz",
		"",
	] as const;

	test("canPublishGrade allows teacher/owner/admin/class_teacher — NOT ta", () => {
		expect(GRADING_PUBLISH_ROLES).toEqual([
			"teacher",
			"owner",
			"admin",
			"class_teacher",
		]);
		expect(canPublishGrade("teacher")).toBe(true);
		expect(canPublishGrade("owner")).toBe(true);
		expect(canPublishGrade("admin")).toBe(true);
		expect(canPublishGrade("class_teacher")).toBe(true);
		expect(canPublishGrade("ta")).toBe(false);
	});

	test("canReviewGrade allows publishing roles PLUS ta (lưu bản nháp)", () => {
		expect(GRADING_REVIEW_ROLES).toEqual([
			"teacher",
			"owner",
			"admin",
			"class_teacher",
			"ta",
		]);
		for (const role of GRADING_REVIEW_ROLES) {
			expect(canReviewGrade(role)).toBe(true);
		}
	});

	test("both deny student, unknown, empty, null/undefined", () => {
		for (const fn of [canPublishGrade, canReviewGrade]) {
			expect(fn("student")).toBe(false);
			expect(fn("xyz")).toBe(false);
			expect(fn("")).toBe(false);
			expect(fn(null)).toBe(false);
			expect(fn(undefined)).toBe(false);
		}
		// Đủ bảng: teacher+owner+admin+class_teacher publish; ta chỉ review.
		expect(canPublishGrade("ta")).toBe(false);
		expect(canReviewGrade("ta")).toBe(true);
		void ROLES;
	});
});

describe("canWriteMaterials / canReadMaterials (#646)", () => {
	test("canWriteMaterials allows teacher/owner/admin — NOT class_teacher or ta", () => {
		expect(MATERIAL_WRITE_ROLES).toEqual(["teacher", "owner", "admin"]);
		expect(canWriteMaterials("teacher")).toBe(true);
		expect(canWriteMaterials("owner")).toBe(true);
		expect(canWriteMaterials("admin")).toBe(true);
		expect(canWriteMaterials("class_teacher")).toBe(false);
		expect(canWriteMaterials("ta")).toBe(false);
	});

	test("canWriteClassMaterials adds class_teacher to the bank writers — NOT ta", () => {
		expect(CLASS_MATERIAL_WRITE_ROLES).toEqual([
			"teacher",
			"owner",
			"admin",
			"class_teacher",
		]);
		for (const role of CLASS_MATERIAL_WRITE_ROLES) {
			expect(canWriteClassMaterials(role), role).toBe(true);
		}
		expect(canWriteClassMaterials("ta")).toBe(false);
	});

	test("canReadMaterials allows write roles PLUS class_teacher and ta", () => {
		expect(MATERIAL_READ_ROLES).toEqual([
			"teacher",
			"owner",
			"admin",
			"class_teacher",
			"ta",
		]);
		for (const role of MATERIAL_READ_ROLES) {
			expect(canReadMaterials(role)).toBe(true);
		}
	});

	test("all deny student, case-mismatch, unknown, empty, null/undefined", () => {
		for (const fn of [
			canWriteMaterials,
			canWriteClassMaterials,
			canReadMaterials,
		]) {
			expect(fn("student")).toBe(false);
			expect(fn("TEACHER")).toBe(false);
			expect(fn("unknown")).toBe(false);
			expect(fn("")).toBe(false);
			expect(fn(null)).toBe(false);
			expect(fn(undefined)).toBe(false);
		}
	});
});

describe("class status role allowlist (#694)", () => {
	test("canManageClassStatus allows teacher/owner/admin and denies class_teacher/ta/null/undefined/unknown", () => {
		expect(CLASS_STATUS_MANAGE_ROLES).toEqual(["teacher", "owner", "admin"]);
		expect(canManageClassStatus("teacher")).toBe(true);
		expect(canManageClassStatus("owner")).toBe(true);
		expect(canManageClassStatus("admin")).toBe(true);
		expect(canManageClassStatus("class_teacher")).toBe(false);
		expect(canManageClassStatus("ta")).toBe(false);
		expect(canManageClassStatus("student")).toBe(false);
		expect(canManageClassStatus("TEACHER")).toBe(false);
		expect(canManageClassStatus("")).toBe(false);
		expect(canManageClassStatus(null)).toBe(false);
		expect(canManageClassStatus(undefined)).toBe(false);
	});

	test("canManageClassSessions adds class_teacher without granting class management", () => {
		expect(CLASS_SESSION_MANAGE_ROLES).toEqual([
			"teacher",
			"owner",
			"admin",
			"class_teacher",
		]);
		for (const role of CLASS_SESSION_MANAGE_ROLES) {
			expect(canManageClassSessions(role), role).toBe(true);
		}
		for (const role of ["ta", "student", "TEACHER", "", null, undefined]) {
			expect(canManageClassSessions(role), String(role)).toBe(false);
		}
	});
});

describe("organization-wide capabilities never reach class_teacher", () => {
	test.each([
		["canResetZoomPool", canResetZoomPool],
		["canUseMcp", canUseMcp],
		["canManageContentBank", canManageContentBank],
	])("%s allows only teacher/owner/admin", (_name, check) => {
		for (const role of ["teacher", "owner", "admin"]) {
			expect(check(role), role).toBe(true);
		}
		for (const role of [
			"class_teacher",
			"ta",
			"student",
			"TEACHER",
			"",
			null,
			undefined,
			"__proto__",
		]) {
			expect(check(role), String(role)).toBe(false);
		}
	});

	test("isClassScopedRole matches only class_teacher", () => {
		expect(isClassScopedRole("class_teacher")).toBe(true);
		for (const role of ["teacher", "owner", "admin", "ta", "", null]) {
			expect(isClassScopedRole(role), String(role)).toBe(false);
		}
	});
});

describe("ROLE_HOME_PATH, roleHomePath, isPathForRole", () => {
	test("maps each app role to its canonical home path", () => {
		expect(ROLE_HOME_PATH).toEqual({
			teacher: "/teacher",
			student: "/student",
			admin: "/platform",
		});
		expect(roleHomePath("teacher")).toBe("/teacher");
		expect(roleHomePath("student")).toBe("/student");
		expect(roleHomePath("admin")).toBe("/platform");
		expect(roleHomePath(null)).toBe("/teacher");
		expect(roleHomePath(undefined)).toBe("/teacher");
		expect(roleHomePath("unknown")).toBe("/teacher");
	});

	test("isPathForRole matches exact prefix or nested segment only", () => {
		expect(isPathForRole("/teacher", "teacher")).toBe(true);
		expect(isPathForRole("/teacher/", "teacher")).toBe(true);
		expect(isPathForRole("/teacher/classes/123", "teacher")).toBe(true);
		expect(isPathForRole("/student/classes", "student")).toBe(true);
		expect(isPathForRole("/platform/library", "admin")).toBe(true);

		expect(isPathForRole("/teacher2", "teacher")).toBe(false);
		expect(isPathForRole("/student-portal", "student")).toBe(false);
		expect(isPathForRole("/administrator", "admin")).toBe(false);
		expect(isPathForRole("/student/classes", "teacher")).toBe(false);
		expect(isPathForRole("/platform/library", "student")).toBe(false);
		expect(isPathForRole("/teacher/leads", "admin")).toBe(false);
		expect(isPathForRole("/", "teacher")).toBe(false);
	});
});

describe("resolvePostAuthRedirect", () => {
	test("preserves valid role-scoped path, search, and hash", () => {
		expect(
			resolvePostAuthRedirect(
				"teacher",
				"/teacher/classes?status=active&sort=desc#top",
			),
		).toBe("/teacher/classes?status=active&sort=desc#top");
		expect(resolvePostAuthRedirect("student", "/student/assignments/a-1")).toBe(
			"/student/assignments/a-1",
		);
		expect(
			resolvePostAuthRedirect("admin", "/platform/library?tab=tests"),
		).toBe("/platform/library?tab=tests");
		expect(
			resolvePostAuthRedirect("student", "%2Fstudent%2Ftuition%3Fpaid%3D0"),
		).toBe("/student/tuition?paid=0");
		expect(
			resolvePostAuthRedirect(
				"teacher",
				encodeURIComponent(encodeURIComponent("/teacher/leads?status=new")),
			),
		).toBe("/teacher/leads?status=new");
	});

	test("sends a super admin's old /admin links to /platform", () => {
		for (const [returnUrl, target] of [
			["/admin", "/platform"],
			["/admin/", "/platform/"],
			["/admin/library/packs?q=ab#top", "/platform/library/packs?q=ab#top"],
			["/admin/feedback", "/platform/feedback"],
			["/admin/centers/c1", "/platform/centers/c1"],
			["/admin/dashboard", "/platform"],
			["/admin/tuition/inv-1", "/platform"],
		] as const) {
			expect(
				resolvePostAuthRedirectWithNotice("admin", returnUrl),
				returnUrl,
			).toEqual({ target, deniedArea: null });
		}
		expect(resolvePostAuthRedirect("admin", "/administrator")).toBe(
			"/platform",
		);
	});

	test.each([
		["teacher", "/teacher/tuition?q=a#b", "/teacher/tuition?q=a#b", null],
		["teacher", "/admin", "/admin", null],
		["teacher", "/admin/tuition?q=a#b", "/admin/tuition?q=a#b", null],
		["teacher", "/platform/centers", "/teacher", "admin"],
		["teacher", "/student/classes", "/teacher", "student"],
		["teacher", "/administrator", "/teacher", null],
		["student", "/admin", "/student", "admin"],
		["student", "/admin/tuition", "/student", "admin"],
		["student", "/teacher/tuition", "/student", "teacher"],
		["admin", "/teacher/tuition", "/platform", "teacher"],
	] as const)(
		"role %s with returnUrl %s goes to %s",
		(role, returnUrl, target, deniedArea) => {
			expect(resolvePostAuthRedirectWithNotice(role, returnUrl)).toEqual({
				target,
				deniedArea,
			});
		},
	);

	test("falls back to role home when returnUrl is empty or belongs to another role", () => {
		expect(resolvePostAuthRedirect("teacher", null)).toBe("/teacher");
		expect(resolvePostAuthRedirect("student", undefined)).toBe("/student");
		expect(resolvePostAuthRedirect("admin", "")).toBe("/platform");
		expect(resolvePostAuthRedirect("teacher", "/student/classes")).toBe(
			"/teacher",
		);
		expect(resolvePostAuthRedirect("student", "/teacher/classes")).toBe(
			"/student",
		);
		expect(resolvePostAuthRedirect("admin", "/teacher/leads")).toBe(
			"/platform",
		);
		expect(resolvePostAuthRedirect("student", "/student2/classes")).toBe(
			"/student",
		);
		expect(resolvePostAuthRedirect("teacher", "/")).toBe("/teacher");
		expect(resolvePostAuthRedirect(null, "/teacher/overview")).toBe(
			"/teacher/overview",
		);
	});

	test("rejects open-redirect payloads, traversal, control characters, and malformed URIs", () => {
		const malicious = [
			"https://evil.com/student/classes",
			"http://lms.invalid/student/classes",
			"//evil.com/student/classes",
			"///evil.com/student/classes",
			"%2F%2Fevil.com/student/classes",
			"%252F%252Fevil.com/student/classes",
			"/\\evil.com/student/classes",
			"/%5cevil.com/student/classes",
			"/%255cevil.com/student/classes",
			"javascript:alert(1)",
			"javascript%3Aalert(1)",
			"data:text/html,<script>alert(1)</script>",
			" /student/classes",
			"/student/classes\r\nSet-Cookie: a=1",
			"/student/classes\t",
			"/student/classes\u0000",
			"/student/classes\u007f",
			"/student/%0d%0aevil",
			"/student/%250aevil",
			"/student/%7f",
			"/student/%E0%A4%A",
			"/student/%ZZ",
			"/student/../teacher/classes",
			"/student/%2e%2e/platform/library",
			"/student/%252e%252e/platform/library",
		];

		for (const payload of malicious) {
			expect(resolvePostAuthRedirect("student", payload), payload).toBe(
				"/student",
			);
		}
	});
});

describe("resolvePostAuthRedirectWithNotice", () => {
	test("reports deniedArea for clean foreign portal paths", () => {
		expect(resolvePostAuthRedirectWithNotice("student", "/teacher")).toEqual({
			target: "/student",
			deniedArea: "teacher",
		});
		expect(resolvePostAuthRedirectWithNotice("student", "/teacher/")).toEqual({
			target: "/student",
			deniedArea: "teacher",
		});
		expect(
			resolvePostAuthRedirectWithNotice("student", "/teacher/dashboard?tab=1"),
		).toEqual({
			target: "/student",
			deniedArea: "teacher",
		});
		expect(
			resolvePostAuthRedirectWithNotice("student", "%2Fteacher%2Fclasses"),
		).toEqual({
			target: "/student",
			deniedArea: "teacher",
		});
		expect(
			resolvePostAuthRedirectWithNotice("student", "/platform/library"),
		).toEqual({
			target: "/student",
			deniedArea: "admin",
		});
		expect(
			resolvePostAuthRedirectWithNotice("teacher", "/student/schedule"),
		).toEqual({
			target: "/teacher",
			deniedArea: "student",
		});
		expect(
			resolvePostAuthRedirectWithNotice("admin", "/teacher/leads"),
		).toEqual({
			target: "/platform",
			deniedArea: "teacher",
		});
	});

	test("returns deniedArea: null for same-role paths and preserves destination", () => {
		expect(
			resolvePostAuthRedirectWithNotice("student", "/student/schedule?x=1"),
		).toEqual({
			target: "/student/schedule?x=1",
			deniedArea: null,
		});
		expect(
			resolvePostAuthRedirectWithNotice(
				"student",
				"/student/classes/c-1/materials/m-1",
			),
		).toEqual({
			target: "/student/classes/c-1/materials/m-1",
			deniedArea: null,
		});
		expect(
			resolvePostAuthRedirectWithNotice(
				"teacher",
				"/student/classes/c-1/materials/m-1",
			),
		).toEqual({
			target: "/teacher",
			deniedArea: "student",
		});
		expect(
			resolvePostAuthRedirectWithNotice(
				"admin",
				"/student/classes/c-1/materials/m-1",
			),
		).toEqual({
			target: "/platform",
			deniedArea: "student",
		});
	});

	test("keeps deniedArea: null on traversal and backslash payloads, including triple-encoded %2e%2e", () => {
		const traversalPayloads = [
			"/student/../teacher/classes",
			"/student/%2e%2e/platform/library",
			"/student/%25252e%25252e/teacher/classes",
			"/student/%252e.%2Fteacher/classes",
			"/teacher\\foo",
			"/student/..%2f..%2fteacher",
		];
		for (const payload of traversalPayloads) {
			expect(
				resolvePostAuthRedirectWithNotice("student", payload),
				payload,
			).toEqual({
				target: "/student",
				deniedArea: null,
			});
		}

		expect(
			resolvePostAuthRedirectWithNotice(
				"teacher",
				"/student/../teacher/classes",
			),
		).toEqual({
			target: "/teacher",
			deniedArea: null,
		});

		// Clean foreign pathname with '..' inside query string still identifies deniedArea.
		expect(
			resolvePostAuthRedirectWithNotice(
				"student",
				"/teacher/classes?note=a..b",
			),
		).toEqual({
			target: "/student",
			deniedArea: "teacher",
		});
	});

	test("returns deniedArea: null for external, non-portal, and empty returnUrls", () => {
		const nonPortal = [
			"https://evil.example/teacher",
			"//evil.example/teacher",
			"/teacher2/classes",
			"/",
			"/login",
			"/pay/tok-1",
			null,
			undefined,
			"",
		];
		for (const value of nonPortal) {
			expect(
				resolvePostAuthRedirectWithNotice("student", value),
				String(value),
			).toEqual({
				target: "/student",
				deniedArea: null,
			});
		}
	});
});

describe("resolveAllowlistRole", () => {
	test("assigns role with priority admin > teacher > student", () => {
		const options = {
			adminEmails: [" Admin@Example.COM ", "both@example.com"],
			teacherEmails: ["teacher@example.com", "BOTH@example.com"],
		};

		expect(resolveAllowlistRole("admin@example.com", options)).toBe("admin");
		expect(resolveAllowlistRole("  ADMIN@example.com ", options)).toBe("admin");
		expect(resolveAllowlistRole("both@example.com", options)).toBe("admin");
		expect(resolveAllowlistRole("Teacher@Example.com", options)).toBe(
			"teacher",
		);
		expect(resolveAllowlistRole("learner@example.com", options)).toBe(
			"student",
		);
	});

	test("falls back to student for empty or missing email and empty allowlists", () => {
		expect(
			resolveAllowlistRole("", {
				adminEmails: [""],
				teacherEmails: ["   "],
			}),
		).toBe("student");
		expect(
			resolveAllowlistRole("   ", {
				adminEmails: ["admin@example.com"],
			}),
		).toBe("student");
		expect(resolveAllowlistRole(null, {})).toBe("student");
		expect(resolveAllowlistRole(undefined, {})).toBe("student");
		expect(resolveAllowlistRole("anyone@example.com", {})).toBe("student");
	});
});

describe("canReadMessageTemplates & canWriteMessageTemplates", () => {
	test("exposes independent fail-closed role lists for message templates", () => {
		expect(MESSAGE_TEMPLATE_WRITE_ROLES).toEqual(["teacher", "owner", "admin"]);
		expect(MESSAGE_TEMPLATE_READ_ROLES).toEqual([
			"teacher",
			"owner",
			"admin",
			"class_teacher",
			"ta",
		]);
	});

	test("canReadMessageTemplates allows org staff including ta and rejects others fail-closed", () => {
		for (const role of ["teacher", "owner", "admin", "class_teacher", "ta"]) {
			expect(canReadMessageTemplates(role), role).toBe(true);
		}
		for (const role of [null, undefined, "", "student", "unknown", "TEACHER"]) {
			expect(canReadMessageTemplates(role), String(role)).toBe(false);
		}
	});

	test("canWriteMessageTemplates allows teacher/owner/admin and blocks class_teacher/ta fail-closed", () => {
		for (const role of ["teacher", "owner", "admin"]) {
			expect(canWriteMessageTemplates(role), role).toBe(true);
		}
		for (const role of [
			"class_teacher",
			"ta",
			null,
			undefined,
			"",
			"student",
			"unknown",
			"TA",
		]) {
			expect(canWriteMessageTemplates(role), String(role)).toBe(false);
		}
	});
});

describe("canReadAnalytics (TOS-17)", () => {
	test("allows all teaching roles in org and fails closed for all others", () => {
		expect(ANALYTICS_READ_ROLES).toEqual([
			"teacher",
			"owner",
			"admin",
			"class_teacher",
			"ta",
		]);
		for (const role of ANALYTICS_READ_ROLES) {
			expect(canReadAnalytics(role), role).toBe(true);
		}
		for (const role of ["student", "TEACHER", "unknown", "", null, undefined]) {
			expect(canReadAnalytics(role), String(role)).toBe(false);
		}
	});
});

describe("canReadWeeklyReports / canManageWeeklyReports (R-10)", () => {
	test("exposes exact independent allowlists", () => {
		expect(WEEKLY_REPORT_READ_ROLES).toEqual([
			"owner",
			"teacher",
			"admin",
			"ta",
		]);
		expect(WEEKLY_REPORT_MANAGE_ROLES).toEqual(["owner", "teacher", "admin"]);
	});

	test("canReadWeeklyReports allows teaching roles and fails closed for invalid inputs", () => {
		for (const role of WEEKLY_REPORT_READ_ROLES) {
			expect(canReadWeeklyReports(role), role).toBe(true);
		}
		for (const role of [
			"class_teacher",
			"student",
			"TEACHER",
			"OWNER",
			"unknown",
			"",
			null,
			undefined,
			"toString",
			"__proto__",
		]) {
			expect(canReadWeeklyReports(role), String(role)).toBe(false);
		}
	});

	test("canManageWeeklyReports allows only owner/teacher/admin and fails closed for others", () => {
		for (const role of WEEKLY_REPORT_MANAGE_ROLES) {
			expect(canManageWeeklyReports(role), role).toBe(true);
		}
		for (const role of [
			"class_teacher",
			"ta",
			"student",
			"TEACHER",
			"OWNER",
			"unknown",
			"",
			null,
			undefined,
			"toString",
			"__proto__",
		]) {
			expect(canManageWeeklyReports(role), String(role)).toBe(false);
		}
	});
});

describe("canManageZoomMeetings", () => {
	test("exposes exact independent allowlist", () => {
		expect(ZOOM_MANAGE_ROLES).toEqual([
			"teacher",
			"owner",
			"admin",
			"class_teacher",
		]);
	});

	test("allows teacher, owner, admin, class_teacher and fails closed for all others", () => {
		for (const role of ZOOM_MANAGE_ROLES) {
			expect(canManageZoomMeetings(role), role).toBe(true);
		}
		for (const role of [
			"ta",
			"student",
			"TEACHER",
			"OWNER",
			"unknown",
			"",
			null,
			undefined,
			"toString",
			"__proto__",
		]) {
			expect(canManageZoomMeetings(role), String(role)).toBe(false);
		}
	});
});
