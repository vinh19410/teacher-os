import { useShellLink } from "@teacher-os/ui/components/app-shell/nav-group";
import { Badge } from "@/components/ui/badge";

export function VersionBadge({ onNavigate }: { onNavigate?: () => void }) {
	const Link = useShellLink();
	const versionLabel = `v${__APP_VERSION__}`;
	return (
		<Link
			href="/changelog"
			data-testid="app-version"
			aria-label={`${versionLabel} — Xem nhật ký cập nhật`}
			title="Xem nhật ký cập nhật"
			onClick={onNavigate}
			className="inline-flex rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
		>
			<Badge
				variant="secondary"
				className="px-2 py-0.5 font-medium font-mono text-xs transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
			>
				{versionLabel}
			</Badge>
		</Link>
	);
}
