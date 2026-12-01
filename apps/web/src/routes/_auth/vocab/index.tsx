import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";
import { PageHead } from "@/components/ui/page-head";
import { Tabs } from "@/components/ui/tabs";
import { VocabHubDecks } from "@/components/vocab/vocab-hub-decks";
import {
	buildVocabSearchParams,
	type VocabSearchParams,
	validateVocabSearch,
} from "@/components/vocab/vocab-progress-helpers";
import { VocabProgressTab } from "@/components/vocab/vocab-progress-tab";
import { useData } from "@/lib/data-store";

export { validateVocabSearch };

export const Route = createFileRoute("/_auth/vocab/")({
	validateSearch: validateVocabSearch,
	component: VocabHubRoute,
});

function VocabHubRoute() {
	const { data } = useData();
	const search = Route.useSearch();
	const navigate = useNavigate();
	const tab = search.tab === "progress" ? "progress" : "decks";

	const handleUpdateSearch = useCallback(
		(patch: Partial<VocabSearchParams>) => {
			const next = buildVocabSearchParams({
				...search,
				...patch,
			});
			void navigate({
				to: "/vocab",
				search: next,
				replace: true,
				resetScroll: false,
			});
		},
		[navigate, search],
	);

	const independentCount = data.vocabDecks.filter(
		(d) => d.classId === null,
	).length;
	const classDeckCount = data.vocabDecks.length - independentCount;
	const pendingSuggestionsCount = (data.vocabSuggestions ?? []).length;

	return (
		<div>
			<PageHead
				kicker={`${independentCount} bộ ngân hàng · ${classDeckCount} theo lớp · ${pendingSuggestionsCount} gợi ý chờ`}
				title="Từ vựng"
			/>

			<Tabs
				tabs={[
					{ id: "decks", label: "Bộ từ vựng" },
					{ id: "progress", label: "Tiến độ" },
				]}
				active={tab}
				onChange={(id) =>
					handleUpdateSearch({
						tab: id === "progress" ? "progress" : "decks",
					})
				}
			/>

			{tab === "decks" ? (
				<VocabHubDecks />
			) : (
				<VocabProgressTab search={search} onUpdateSearch={handleUpdateSearch} />
			)}
		</div>
	);
}
