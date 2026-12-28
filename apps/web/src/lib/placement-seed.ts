import {
	type PlacementContent,
	placementContentSchema,
} from "@teacher-os/api/placement-test-contracts";

const cachedSeedQuestionsByUrl = new Map<string, Promise<PlacementContent>>();

export function resetPlacementSeedCacheForTest(): void {
	cachedSeedQuestionsByUrl.clear();
}

export async function loadPlacementSeedQuestions(
	seedUrl: string,
): Promise<PlacementContent> {
	let pending = cachedSeedQuestionsByUrl.get(seedUrl);
	if (!pending) {
		pending = (async () => {
			const seedRes = await fetch(seedUrl, { cache: "no-cache" });
			if (!seedRes.ok) {
				throw new Error(
					`Không tải được đề gốc (HTTP ${seedRes.status}). Vui lòng thử lại.`,
				);
			}
			const rawSeed = await seedRes.json();
			return placementContentSchema.parse(rawSeed);
		})().catch((error) => {
			cachedSeedQuestionsByUrl.delete(seedUrl);
			throw error;
		});
		cachedSeedQuestionsByUrl.set(seedUrl, pending);
	}
	return structuredClone(await pending);
}
