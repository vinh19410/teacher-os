import { Badge } from "@/components/ui/badge";

export function VersionBadge() {
	return (
		<Badge
			variant="secondary"
			data-testid="app-version"
			className="px-2 py-0.5 font-medium font-mono text-xs"
		>
			v{__APP_VERSION__}
		</Badge>
	);
}
