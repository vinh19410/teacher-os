// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getApiBaseUrl } from "@/lib/repos/student";
import {
	clearActiveStudentOrgId,
	setActiveStudentOrgId,
} from "@/lib/student-org-storage";
import { resolveStudentDictionaryAudioUrl } from "./dictionary";

describe("resolveStudentDictionaryAudioUrl (DEFECT-W3-02)", () => {
	beforeEach(() => {
		clearActiveStudentOrgId();
	});

	afterEach(() => {
		clearActiveStudentOrgId();
	});

	it("(a) gắn ?org=<orgId> khi học viên có activeOrgId", () => {
		setActiveStudentOrgId("org_multi_42");
		const base = getApiBaseUrl();

		expect(
			resolveStudentDictionaryAudioUrl("/api/student/dictionary/audio/word-1"),
		).toBe(`${base}/api/student/dictionary/audio/word-1?org=org_multi_42`);

		// Giữ nguyên query param có sẵn và không ghi đè khi đã có org
		expect(
			resolveStudentDictionaryAudioUrl(
				"/api/student/dictionary/audio/word-2?v=3",
			),
		).toBe(`${base}/api/student/dictionary/audio/word-2?v=3&org=org_multi_42`);
		expect(
			resolveStudentDictionaryAudioUrl(
				"/api/student/dictionary/audio/word-3?org=explicit_org",
			),
		).toBe(`${base}/api/student/dictionary/audio/word-3?org=explicit_org`);
	});

	it("(b) giữ nguyên đường dẫn sạch khi không có activeOrgId", () => {
		const base = getApiBaseUrl();

		expect(
			resolveStudentDictionaryAudioUrl("/api/student/dictionary/audio/word-1"),
		).toBe(`${base}/api/student/dictionary/audio/word-1`);
	});

	it("(c) từ chối tuyệt đối mọi URL ngoài prefix /api/student/", () => {
		setActiveStudentOrgId("org_multi_42");

		expect(
			resolveStudentDictionaryAudioUrl("https://cdn.example.com/audio.mp3"),
		).toBe("");
		expect(
			resolveStudentDictionaryAudioUrl("http://cdn.example.com/audio.mp3"),
		).toBe("");
		expect(resolveStudentDictionaryAudioUrl("javascript:alert(1)")).toBe("");
		expect(
			resolveStudentDictionaryAudioUrl(
				"//evil.example.com/api/student/dictionary/audio/word-1",
			),
		).toBe("");
		expect(resolveStudentDictionaryAudioUrl("/api/public/audio/word-1")).toBe(
			"",
		);
		expect(resolveStudentDictionaryAudioUrl("")).toBe("");
	});
});
