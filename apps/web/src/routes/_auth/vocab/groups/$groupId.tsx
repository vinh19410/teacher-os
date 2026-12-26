import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";
import {
	VocabGroupDetail,
	type VocabGroupDetailSearch,
	validateVocabGroupDetailSearch,
} from "@/components/vocab/vocab-group-detail";

export { validateVocabGroupDetailSearch };

export const Route = createFileRoute("/_auth/vocab/groups/$groupId")({
	validateSearch: validateVocabGroupDetailSearch,
	component: VocabGroupDetailRoute,
});

function VocabGroupDetailRoute() {
	const { groupId } = Route.useParams();
	const search = Route.useSearch();
	const navigate = useNavigate();

	const handleUpdateSearch = useCallback(
		(patch: Partial<VocabGroupDetailSearch>) => {
			const next = validateVocabGroupDetailSearch({
				...search,
				...patch,
			});
			void navigate({
				to: "/vocab/groups/$groupId",
				params: { groupId },
				search: next,
				replace: true,
				resetScroll: false,
			});
		},
		[groupId, navigate, search],
	);

	return (
		<VocabGroupDetail
			groupId={groupId}
			search={search}
			onUpdateSearch={handleUpdateSearch}
		/>
	);
}
