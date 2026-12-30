import { describe, expect, it, test } from "vitest";
import {
	DEFAULT_DEV_LEAD_ORIGINS,
	PROD_APP_DOMAIN,
	PROD_PROFILE_DOMAIN,
	resolveAssumeEmailVerified,
	resolveCloudflareEmailConfig,
	resolveDomainTopology,
	resolveImageGenConfig,
	resolveLeadOrigins,
	resolveStudentPracticeEnabled,
	resolveTeacherEmails,
	resolveZoomHostUser,
} from "./topology";

describe("resolveDomainTopology", () => {
	it("derives the exact lms/app/api origins and portal URLs for a bare domain", () => {
		expect(resolveDomainTopology("teacher-os.edu.vn")).toEqual({
			lmsHost: "lms.teacher-os.edu.vn",
			lmsOrigin: "https://lms.teacher-os.edu.vn",
			lmsAliases: [
				"app.teacher-os.edu.vn",
				"student.teacher-os.edu.vn",
				"admin.teacher-os.edu.vn",
			],
			teacherUrl: "https://lms.teacher-os.edu.vn/teacher",
			centerUrl: "https://lms.teacher-os.edu.vn/admin",
			studentPortalUrl: "https://lms.teacher-os.edu.vn/student",
			adminUrl: "https://lms.teacher-os.edu.vn/platform",
			appHost: "app.teacher-os.edu.vn",
			apiHost: "api.teacher-os.edu.vn",
			appOrigin: "https://app.teacher-os.edu.vn",
			studentHost: "student.teacher-os.edu.vn",
			studentOrigin: "https://student.teacher-os.edu.vn",
			adminHost: "admin.teacher-os.edu.vn",
			adminOrigin: "https://admin.teacher-os.edu.vn",
			apiOrigin: "https://api.teacher-os.edu.vn",
			authBaseURL: "https://api.teacher-os.edu.vn/api/auth",
			googleRedirectURI:
				"https://api.teacher-os.edu.vn/api/auth/callback/google",
			cookieDomain: ".teacher-os.edu.vn",
			authCookiePrefix: undefined,
			appAliases: [],
			landingHost: "teacher-os.edu.vn",
			landingAliases: ["www.teacher-os.edu.vn"],
			profileHost: "profile.teacher-os.edu.vn",
			profileAliases: [],
			profileOrigins: ["https://profile.teacher-os.edu.vn"],
		});
	});

	it("derives the prod lms/legacy/api hosts on msmy.io.vn and leaves landing unattached", () => {
		const topology = resolveDomainTopology("msmy.io.vn");
		expect(topology.lmsHost).toBe("lms.msmy.io.vn");
		expect(topology.lmsOrigin).toBe("https://lms.msmy.io.vn");
		expect(topology.lmsAliases).toEqual([
			"app.msmy.io.vn",
			"student.msmy.io.vn",
			"admin.msmy.io.vn",
		]);
		expect(topology.teacherUrl).toBe("https://lms.msmy.io.vn/teacher");
		expect(topology.centerUrl).toBe("https://lms.msmy.io.vn/admin");
		expect(topology.studentPortalUrl).toBe("https://lms.msmy.io.vn/student");
		expect(topology.adminUrl).toBe("https://lms.msmy.io.vn/platform");
		expect(topology.appOrigin).toBe("https://app.msmy.io.vn");
		expect(topology.studentOrigin).toBe("https://student.msmy.io.vn");
		expect(topology.apiOrigin).toBe("https://api.msmy.io.vn");
		expect(topology.googleRedirectURI).toBe(
			"https://api.msmy.io.vn/api/auth/callback/google",
		);
		expect(topology.cookieDomain).toBe(".msmy.io.vn");
		expect(topology.landingHost).toBeUndefined();
		expect(topology.landingAliases).toEqual([]);
		expect(topology.profileHost).toBe("msmy.io.vn");
		expect(topology.appAliases).toEqual([]);
	});

	it("derives lms, portal URLs, and landing aliases for staging domain", () => {
		const topology = resolveDomainTopology("staging.teacheros.io.vn");
		expect(topology.lmsHost).toBe("lms.staging.teacheros.io.vn");
		expect(topology.lmsOrigin).toBe("https://lms.staging.teacheros.io.vn");
		expect(topology.lmsAliases).toEqual([
			"app.staging.teacheros.io.vn",
			"student.staging.teacheros.io.vn",
			"admin.staging.teacheros.io.vn",
		]);
		expect(topology.teacherUrl).toBe(
			"https://lms.staging.teacheros.io.vn/teacher",
		);
		expect(topology.studentPortalUrl).toBe(
			"https://lms.staging.teacheros.io.vn/student",
		);
		expect(topology.adminUrl).toBe(
			"https://lms.staging.teacheros.io.vn/platform",
		);
		expect(topology.landingHost).toBe("staging.teacheros.io.vn");
		expect(topology.landingAliases).toEqual(["www.staging.teacheros.io.vn"]);
		expect(topology.appAliases).toEqual([]);
	});

	it("derives msmy.io.vn profile host, www alias, and origins only for PROD_APP_DOMAIN (#536)", () => {
		const prod = resolveDomainTopology(PROD_APP_DOMAIN);
		expect(prod.profileHost).toBe(PROD_PROFILE_DOMAIN);
		expect(prod.profileAliases).toEqual([`www.${PROD_PROFILE_DOMAIN}`]);
		expect(prod.profileOrigins).toEqual([
			"https://msmy.io.vn",
			"https://www.msmy.io.vn",
		]);

		for (const nonProd of [
			"staging.teacheros.io.vn",
			"preview.teacheros.io.vn",
			"teacher-os.edu.vn",
		]) {
			const t = resolveDomainTopology(nonProd);
			expect(t.profileHost).toBe(`profile.${nonProd}`);
			expect(t.profileAliases).toEqual([]);
			expect(t.profileOrigins).toEqual([`https://profile.${nonProd}`]);
			expect(t.profileHost).not.toContain("msmy.io.vn");
			expect(t.profileOrigins.join(",")).not.toContain("msmy.io.vn");
		}
	});

	it("scopes staging into its own auth cookie namespace (issue #125: staging nests inside the former prod cookie zone)", () => {
		expect(
			resolveDomainTopology("staging.teacheros.io.vn").authCookiePrefix,
		).toBe("teacheros-staging");
	});

	it("keeps the prod domain on the default better-auth cookie namespace", () => {
		expect(
			resolveDomainTopology(PROD_APP_DOMAIN).authCookiePrefix,
		).toBeUndefined();
	});

	it("prefixes any other member of the prod or former-prod cookie zone, not just the staging label", () => {
		for (const domain of [
			"preview.teacheros.io.vn",
			"teacheros.io.vn",
			"staging.msmy.io.vn",
		]) {
			expect(resolveDomainTopology(domain).authCookiePrefix).toBe(
				"teacheros-staging",
			);
		}
	});

	it("leaves unrelated zones on the default namespace (no shared cookie zone with prod)", () => {
		expect(
			resolveDomainTopology("teacher-os.edu.vn").authCookiePrefix,
		).toBeUndefined();
	});

	it("supports a multi-label domain", () => {
		const topology = resolveDomainTopology("teacher-os.example.co.uk");
		expect(topology.lmsHost).toBe("lms.teacher-os.example.co.uk");
		expect(topology.lmsOrigin).toBe("https://lms.teacher-os.example.co.uk");
		expect(topology.lmsAliases).toEqual([
			"app.teacher-os.example.co.uk",
			"student.teacher-os.example.co.uk",
			"admin.teacher-os.example.co.uk",
		]);
		expect(topology.teacherUrl).toBe(
			"https://lms.teacher-os.example.co.uk/teacher",
		);
		expect(topology.studentPortalUrl).toBe(
			"https://lms.teacher-os.example.co.uk/student",
		);
		expect(topology.adminUrl).toBe(
			"https://lms.teacher-os.example.co.uk/platform",
		);
		expect(topology.appOrigin).toBe("https://app.teacher-os.example.co.uk");
		expect(topology.cookieDomain).toBe(".teacher-os.example.co.uk");
	});

	it("rejects a domain with a scheme", () => {
		expect(() => resolveDomainTopology("https://teacher-os.edu.vn")).toThrow(
			/bare domain/,
		);
	});

	it("rejects a domain with a path", () => {
		expect(() => resolveDomainTopology("teacher-os.edu.vn/app")).toThrow(
			/bare domain/,
		);
	});

	it("rejects a leading dot", () => {
		expect(() => resolveDomainTopology(".teacher-os.edu.vn")).toThrow(
			/bare domain/,
		);
	});

	it("rejects a trailing dot", () => {
		expect(() => resolveDomainTopology("teacher-os.edu.vn.")).toThrow(
			/bare domain/,
		);
	});

	it("rejects a domain with a port", () => {
		expect(() => resolveDomainTopology("teacher-os.edu.vn:8443")).toThrow(
			/bare domain/,
		);
	});

	it("rejects uppercase domains", () => {
		expect(() => resolveDomainTopology("Teacher-OS.edu.vn")).toThrow(
			/lowercase/,
		);
	});

	it("rejects an empty domain", () => {
		expect(() => resolveDomainTopology("")).toThrow(/bare domain/);
	});

	it("rejects a whitespace-only domain", () => {
		expect(() => resolveDomainTopology("   ")).toThrow(/bare domain/);
	});

	it("rejects a domain with internal whitespace", () => {
		expect(() => resolveDomainTopology("teacher os.edu.vn")).toThrow(
			/bare domain/,
		);
	});
});

describe("admin host (plan #413 phase 1)", () => {
	it("derives the admin portal host and origin from the bare domain", () => {
		const t = resolveDomainTopology("teacher-os.edu.vn");
		expect(t.adminHost).toBe("admin.teacher-os.edu.vn");
		expect(t.adminOrigin).toBe("https://admin.teacher-os.edu.vn");
	});
});

describe("resolveAssumeEmailVerified", () => {
	test("throws when enabled on the prod domain", () => {
		expect(() => resolveAssumeEmailVerified("true", PROD_APP_DOMAIN)).toThrow(
			/never be enabled on production/,
		);
	});

	test("enabled on staging, off by default", () => {
		expect(resolveAssumeEmailVerified("true", "staging.teacheros.io.vn")).toBe(
			true,
		);
		expect(resolveAssumeEmailVerified(undefined, PROD_APP_DOMAIN)).toBe(false);
	});
});

describe("resolveTeacherEmails (#513)", () => {
	test("throws when empty or comma-only on the prod domain", () => {
		expect(() => resolveTeacherEmails("", PROD_APP_DOMAIN)).toThrow(
			/TEACHER_EMAILS must be set/,
		);
		expect(() => resolveTeacherEmails(undefined, PROD_APP_DOMAIN)).toThrow(
			/TEACHER_EMAILS must be set/,
		);
		expect(() => resolveTeacherEmails(" , , ", PROD_APP_DOMAIN)).toThrow(
			/TEACHER_EMAILS must be set/,
		);
	});

	test("returns the value when set on the prod domain", () => {
		expect(resolveTeacherEmails("a@x.vn", PROD_APP_DOMAIN)).toBe("a@x.vn");
	});

	test("returns empty string on staging when unset or empty", () => {
		expect(resolveTeacherEmails("", "staging.teacheros.io.vn")).toBe("");
		expect(resolveTeacherEmails(undefined, "staging.teacheros.io.vn")).toBe("");
	});
});

describe("resolveLeadOrigins (#524, #536)", () => {
	test("falls back to topology.profileOrigins when topology is provided and raw is unset, empty, whitespace, or comma-only", () => {
		const prodTopology = resolveDomainTopology(PROD_APP_DOMAIN);
		const stagingTopology = resolveDomainTopology("staging.teacheros.io.vn");
		for (const raw of [undefined, "", "   ", " , , "]) {
			expect(
				resolveLeadOrigins(raw, { topology: prodTopology, isDev: false }),
			).toBe("https://msmy.io.vn,https://www.msmy.io.vn");
			expect(
				resolveLeadOrigins(raw, { topology: stagingTopology, isDev: false }),
			).toBe("https://profile.staging.teacheros.io.vn");
		}
	});

	test("trims and joins explicit origins when provided under topology", () => {
		const stagingTopology = resolveDomainTopology("staging.teacheros.io.vn");
		expect(
			resolveLeadOrigins(
				" https://profile.staging.teacheros.io.vn , https://msmy.io.vn , ",
				{ topology: stagingTopology, isDev: false },
			),
		).toBe("https://profile.staging.teacheros.io.vn,https://msmy.io.vn");
	});

	test("falls back to DEFAULT_DEV_LEAD_ORIGINS when topology is undefined and isDev is true", () => {
		for (const raw of [undefined, "", " , "]) {
			expect(
				resolveLeadOrigins(raw, { topology: undefined, isDev: true }),
			).toBe(DEFAULT_DEV_LEAD_ORIGINS);
		}
	});

	test("throws when deploying without APP_DOMAIN and LEAD_ORIGINS is empty", () => {
		expect(() =>
			resolveLeadOrigins(undefined, { topology: undefined, isDev: false }),
		).toThrow(/LEAD_ORIGINS must be set/);
		expect(() =>
			resolveLeadOrigins(" , ", { topology: undefined, isDev: false }),
		).toThrow(/LEAD_ORIGINS must be set/);
	});
});

describe("resolveStudentPracticeEnabled", () => {
	test("defaults to 'false' when unset, empty, whitespace, or 'false' on any domain", () => {
		for (const domain of [
			undefined,
			"staging.teacheros.io.vn",
			PROD_APP_DOMAIN,
		]) {
			for (const raw of [undefined, "", "   ", "false", " false "]) {
				expect(resolveStudentPracticeEnabled(raw, domain)).toBe("false");
			}
		}
	});

	test("returns 'true' on staging and local dev when explicitly set to 'true'", () => {
		expect(
			resolveStudentPracticeEnabled("true", "staging.teacheros.io.vn"),
		).toBe("true");
		expect(
			resolveStudentPracticeEnabled(" true ", "staging.teacheros.io.vn"),
		).toBe("true");
		expect(resolveStudentPracticeEnabled("true", undefined)).toBe("true");
	});

	test("fails closed when enabled on the production domain", () => {
		expect(() =>
			resolveStudentPracticeEnabled("true", PROD_APP_DOMAIN),
		).toThrow(/STUDENT_PRACTICE_ENABLED.*production/i);
		expect(() =>
			resolveStudentPracticeEnabled(" true ", ` ${PROD_APP_DOMAIN} `),
		).toThrow(/STUDENT_PRACTICE_ENABLED.*production/i);
	});

	test("fails loud on invalid non-empty values", () => {
		for (const invalid of ["1", "0", "TRUE", "FALSE", "ture", "yes"]) {
			expect(() =>
				resolveStudentPracticeEnabled(invalid, "staging.teacheros.io.vn"),
			).toThrow(/Invalid STUDENT_PRACTICE_ENABLED/);
		}
	});
});

describe("resolveZoomHostUser", () => {
	test("accepts and trims valid Zoom account emails and User IDs", () => {
		expect(resolveZoomHostUser("teacher@example.com")).toBe(
			"teacher@example.com",
		);
		expect(resolveZoomHostUser("  teacher+zoom@example.com  ")).toBe(
			"teacher+zoom@example.com",
		);
		expect(resolveZoomHostUser("KdFLUcR-azSHB8_1234567")).toBe(
			"KdFLUcR-azSHB8_1234567",
		);
		expect(resolveZoomHostUser("25f9c0dc-9feb-4766-a7de-70e6bb4f1276")).toBe(
			"25f9c0dc-9feb-4766-a7de-70e6bb4f1276",
		);
	});

	test("normalizes empty, whitespace, and 'me' variants to 'me'", () => {
		for (const raw of [undefined, "", "   ", "me", "ME", " me "]) {
			expect(resolveZoomHostUser(raw)).toBe("me");
		}
	});

	test("rejects display names and malformed values fail-loud", () => {
		for (const bad of [
			"Ms My",
			"MsMy",
			"Admin",
			"Ms My <teacher@example.com>",
			"a@b",
			"a@.b.com",
			"a@b..com",
			"a@-b.com",
			".a@gmail.com",
			"a.@gmail.com",
			"a..b@gmail.com",
			"foo/bar",
			"teacher@example.com extra",
		]) {
			expect(() => resolveZoomHostUser(bad)).toThrow(/Invalid ZOOM_HOST_USER/);
		}
	});
});

describe("resolveCloudflareEmailConfig", () => {
	test("defaults empty/whitespace mailerImpl to log and disables binding when unconfigured", () => {
		expect(resolveCloudflareEmailConfig({})).toEqual({
			mailerImpl: "log",
			from: "",
			verifiedAddresses: "",
			attachSendEmailBinding: false,
		});
		expect(
			resolveCloudflareEmailConfig({
				mailerImpl: "   ",
				from: "  ",
				verifiedAddresses: " , ",
			}),
		).toEqual({
			mailerImpl: "log",
			from: "",
			verifiedAddresses: "",
			attachSendEmailBinding: false,
		});
	});

	test("attaches binding and normalizes verified addresses when CLOUDFLARE_EMAIL_FROM is set", () => {
		expect(
			resolveCloudflareEmailConfig({
				mailerImpl: "resend",
				from: '  "Cô Mỹ" <notify@msmy.io.vn>  ',
				verifiedAddresses:
					" Teacher@msmy.io.vn , owner@msmy.io.vn,teacher@msmy.io.vn ",
			}),
		).toEqual({
			mailerImpl: "resend",
			from: '"Cô Mỹ" <notify@msmy.io.vn>',
			verifiedAddresses: "teacher@msmy.io.vn,owner@msmy.io.vn",
			attachSendEmailBinding: true,
		});
	});

	test("fails loud when mailerImpl is cloudflare without from, invalid mailerImpl, or malformed from", () => {
		expect(() =>
			resolveCloudflareEmailConfig({ mailerImpl: "cloudflare", from: "" }),
		).toThrow(/CLOUDFLARE_EMAIL_FROM/);

		expect(() =>
			resolveCloudflareEmailConfig({ mailerImpl: "smtp", from: "" }),
		).toThrow(/Invalid MAILER_IMPL/);

		for (const badFrom of [
			"not-an-email",
			"Cô Mỹ <bad>",
			"Cô Mỹ <a@b.vn",
			"a@.b.com",
		]) {
			expect(() =>
				resolveCloudflareEmailConfig({ mailerImpl: "log", from: badFrom }),
			).toThrow(/CLOUDFLARE_EMAIL_FROM/);
		}
	});
});

describe("resolveImageGenConfig", () => {
	test("defaults empty inputs to auto mode while preserving Workers AI and GLM size defaults", () => {
		expect(resolveImageGenConfig({})).toEqual({
			provider: "auto",
			workersAiModel: "@cf/black-forest-labs/flux-2-klein-4b",
			workersAiSize: "1024x1024",
			workersAiReadingSize: "1024x576",
			glmReadingImageSize: "1728x960",
		});
		expect(
			resolveImageGenConfig({
				provider: "  ",
				workersAiModel: "",
				workersAiSize: "",
				workersAiReadingSize: "",
				glmReadingImageSize: "",
			}),
		).toEqual({
			provider: "auto",
			workersAiModel: "@cf/black-forest-labs/flux-2-klein-4b",
			workersAiSize: "1024x1024",
			workersAiReadingSize: "1024x576",
			glmReadingImageSize: "1728x960",
		});
	});

	test("normalizes valid providers and custom dimensions", () => {
		expect(
			resolveImageGenConfig({
				provider: " OFF ",
				workersAiModel: " @cf/black-forest-labs/flux-1-schnell ",
				workersAiSize: "768X768",
				workersAiReadingSize: "1280X720",
				glmReadingImageSize: "1568X1056",
			}),
		).toEqual({
			provider: "disabled",
			workersAiModel: "@cf/black-forest-labs/flux-1-schnell",
			workersAiSize: "768x768",
			workersAiReadingSize: "1280x720",
			glmReadingImageSize: "1568x1056",
		});

		expect(resolveImageGenConfig({ provider: "Workers-AI" }).provider).toBe(
			"workers-ai",
		);
		expect(resolveImageGenConfig({ provider: "GLM" }).provider).toBe("glm");
		expect(resolveImageGenConfig({ provider: "AUTO" }).provider).toBe("auto");
	});

	test("fails loud on invalid provider or invalid dimensions", () => {
		expect(() => resolveImageGenConfig({ provider: "deepseek" })).toThrow(
			/Invalid IMAGE_GEN_PROVIDER/,
		);

		for (const badSize of [
			"2048x1024",
			"128x128",
			"1000x1000",
			"1728x965",
			"bad",
		]) {
			expect(() => resolveImageGenConfig({ workersAiSize: badSize })).toThrow(
				/Invalid WORKERS_AI_IMAGE_SIZE/,
			);
			expect(() =>
				resolveImageGenConfig({ workersAiReadingSize: badSize }),
			).toThrow(/Invalid WORKERS_AI_READING_IMAGE_SIZE/);
		}

		for (const badGlmSize of ["256x256", "2080x1024", "1000x1000", "bad"]) {
			expect(() =>
				resolveImageGenConfig({ glmReadingImageSize: badGlmSize }),
			).toThrow(/Invalid GLM_READING_IMAGE_SIZE/);
		}
	});
});
