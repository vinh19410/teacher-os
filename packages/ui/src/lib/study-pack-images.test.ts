import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
	resolveAssignmentImageSrc,
	STUDY_PACK_IMAGE_REGISTRY,
	shouldShowReadingIllustration,
} from "@teacher-os/ui/lib/study-pack-images";
import { describe, expect, it } from "vitest";

const SEED_DIR = resolve(
	import.meta.dirname,
	"../../../../packages/db/seed-data/study-packs",
);

describe("resolveAssignmentImageSrc", () => {
	it("resolves registered /study-pack-images/... paths to Vite asset URLs", () => {
		const path =
			"/study-pack-images/first-step-gt2/b01-disney-middle-east.webp";
		expect(STUDY_PACK_IMAGE_REGISTRY[path]).toBeTruthy();
		expect(resolveAssignmentImageSrc(path)).toBe(
			STUDY_PACK_IMAGE_REGISTRY[path],
		);
		expect(resolveAssignmentImageSrc(`  ${path}  `)).toBe(
			STUDY_PACK_IMAGE_REGISTRY[path],
		);
	});

	it("returns trimmed https:// URLs unchanged", () => {
		const external = "https://cdn.example.com/diagrams/park.png";
		expect(resolveAssignmentImageSrc(external)).toBe(external);
		expect(resolveAssignmentImageSrc(`  ${external}  `)).toBe(external);
	});

	it("rejects unregistered internal paths, http://, data:, and empty strings", () => {
		expect(resolveAssignmentImageSrc("")).toBe("");
		expect(resolveAssignmentImageSrc("   ")).toBe("");
		expect(resolveAssignmentImageSrc(null)).toBe("");
		expect(resolveAssignmentImageSrc(undefined)).toBe("");
		expect(
			resolveAssignmentImageSrc("/study-pack-images/unknown/missing.webp"),
		).toBe("");
		expect(resolveAssignmentImageSrc("http://example.com/a.png")).toBe("");
		expect(
			resolveAssignmentImageSrc("data:image/png;base64,iVBORw0KGgo="),
		).toBe("");
	});
});

describe("shouldShowReadingIllustration", () => {
	const bundled =
		"/study-pack-images/first-step-gt2/b01-disney-middle-east.webp";

	it("returns true for non-diagram reading exercises with valid imageUrl", () => {
		expect(
			shouldShowReadingIllustration({
				skill: "reading",
				type: "tfng",
				questions: [{ type: "tfng" }, { type: "sa" }],
				imageUrl: bundled,
			}),
		).toBe(true);
		expect(
			shouldShowReadingIllustration({
				skill: "reading",
				type: "mcq",
				imageUrl: "https://cdn.example.com/theme-park.webp",
			}),
		).toBe(true);
	});

	it("returns false for reading diagram type or diagram questions/parts", () => {
		expect(
			shouldShowReadingIllustration({
				skill: "reading",
				type: "diagram",
				imageUrl: "https://cdn.example.com/diagram.png",
			}),
		).toBe(false);
		expect(
			shouldShowReadingIllustration({
				skill: "reading",
				type: "mixed",
				questions: [{ type: "diagram" }],
				imageUrl: "https://cdn.example.com/diagram.png",
			}),
		).toBe(false);
		expect(
			shouldShowReadingIllustration({
				skill: "reading",
				type: "mixed",
				parts: [{ typeId: "diagram" }],
				imageUrl: "https://cdn.example.com/diagram.png",
			}),
		).toBe(false);
	});

	it("returns false for non-reading skills or invalid/empty URLs", () => {
		expect(
			shouldShowReadingIllustration({
				skill: "listening",
				type: "map",
				imageUrl: "https://cdn.example.com/map.png",
			}),
		).toBe(false);
		expect(
			shouldShowReadingIllustration({
				skill: "grammar",
				type: "mcq",
				imageUrl: bundled,
			}),
		).toBe(false);
		expect(
			shouldShowReadingIllustration({
				skill: "reading",
				type: "tfng",
				imageUrl: "/study-pack-images/missing/none.webp",
			}),
		).toBe(false);
		expect(
			shouldShowReadingIllustration({
				skill: "reading",
				type: "tfng",
				imageUrl: "",
			}),
		).toBe(false);
	});
});

describe("study-pack seed image manifest integrity", () => {
	it("registers every /study-pack-images/... reference found in seed JSON packs", () => {
		const files = readdirSync(SEED_DIR).filter((f) => f.endsWith(".json"));
		const refs: string[] = [];
		for (const file of files) {
			const pack = JSON.parse(readFileSync(resolve(SEED_DIR, file), "utf-8"));
			for (const ex of pack.exercises ?? []) {
				const raw = ex?.imageUrl;
				if (typeof raw === "string" && raw.startsWith("/study-pack-images/")) {
					refs.push(raw);
				}
			}
		}
		expect(refs).toContain(
			"/study-pack-images/first-step-gt2/b01-disney-middle-east.webp",
		);
		for (const ref of refs) {
			expect(
				STUDY_PACK_IMAGE_REGISTRY[ref],
				`Missing registry entry for ${ref}`,
			).toBeTruthy();
		}
	});
});
