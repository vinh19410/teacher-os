import { describe, expect, it } from "vitest";
import {
	ONBOARDING_VIDEOS,
	parseSafeOnboardingVideoUrl,
	resolveOnboardingVideos,
} from "./onboarding-videos-config";

describe("onboarding-videos-config", () => {
	it("defines 4 onboarding videos with expected IDs, routes, and 45–90s durations", () => {
		expect(ONBOARDING_VIDEOS).toHaveLength(4);
		expect(
			ONBOARDING_VIDEOS.map((v) => ({
				id: v.id,
				ctaPath: v.ctaPath,
				envKey: v.envKey,
			})),
		).toEqual([
			{
				id: "schedule-zoom",
				ctaPath: "/schedule",
				envKey: "VITE_ONBOARDING_VIDEO_1_URL",
			},
			{
				id: "assignments-practice",
				ctaPath: "/practice",
				envKey: "VITE_ONBOARDING_VIDEO_2_URL",
			},
			{
				id: "vocab-srs",
				ctaPath: "/practice/vocabulary",
				envKey: "VITE_ONBOARDING_VIDEO_3_URL",
			},
			{
				id: "history-progress",
				ctaPath: "/history",
				envKey: "VITE_ONBOARDING_VIDEO_4_URL",
			},
		]);

		for (const video of ONBOARDING_VIDEOS) {
			expect(video.durationSeconds).toBeGreaterThanOrEqual(45);
			expect(video.durationSeconds).toBeLessThanOrEqual(90);
			expect(video.durationLabel.length).toBeGreaterThan(0);
		}
	});

	it("accepts valid https URLs and trims surrounding whitespace", () => {
		expect(parseSafeOnboardingVideoUrl("  https://youtu.be/abc123?t=5  ")).toBe(
			"https://youtu.be/abc123?t=5",
		);
		expect(
			parseSafeOnboardingVideoUrl(
				"https://www.loom.com/share/0123456789abcdef",
			),
		).toBe("https://www.loom.com/share/0123456789abcdef");
	});

	it("rejects empty, non-https, javascript, data, relative, credentialed, and malformed URLs", () => {
		const invalidCases: unknown[] = [
			"",
			"   ",
			null,
			undefined,
			123,
			"http://example.com/video.mp4",
			"javascript:alert(1)",
			"JAVASCRIPT:alert(1)",
			"data:text/html,<script>alert(1)</script>",
			"blob:https://example.com/abc",
			"file:///etc/passwd",
			"/schedule",
			"//example.com/video",
			"https://user:pass@example.com/video",
			"not a url",
		];

		for (const raw of invalidCases) {
			expect(parseSafeOnboardingVideoUrl(raw)).toBeNull();
		}
	});

	it("resolves env URLs with safe filtering and falls back cleanly to null/defaults", () => {
		const emptyResolved = resolveOnboardingVideos({});
		expect(emptyResolved.every((v) => v.url === null)).toBe(true);

		const envResolved = resolveOnboardingVideos(
			{
				VITE_ONBOARDING_VIDEO_1_URL: "https://youtu.be/vid1",
				VITE_ONBOARDING_VIDEO_2_URL: "javascript:alert(1)",
				VITE_ONBOARDING_VIDEO_3_URL: "http://insecure.example.com/v3",
				VITE_ONBOARDING_VIDEO_4_URL: "  ",
			},
			{
				"schedule-zoom": "",
				"assignments-practice": "",
				"vocab-srs": "",
				"history-progress": "https://vimeo.com/987654321",
			},
		);

		expect(envResolved.map((v) => v.url)).toEqual([
			"https://youtu.be/vid1",
			null,
			null,
			"https://vimeo.com/987654321",
		]);
	});
});
