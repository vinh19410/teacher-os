import { createFileRoute } from "@tanstack/react-router";
import { ChangelogPage } from "@/components/changelog/changelog-page";
import { validateChangelogSearch } from "@/lib/changelog-search";

export { validateChangelogSearch };

export const Route = createFileRoute("/_auth/changelog")({
	validateSearch: validateChangelogSearch,
	component: ChangelogRoute,
});

function ChangelogRoute() {
	return <ChangelogPage />;
}
