import { QueryClientProvider } from "@tanstack/react-query";
import { createRouter, RouterProvider } from "@tanstack/react-router";
import { installGlobalAudioExclusivity } from "@teacher-os/ui/lib/audio-playback-coordinator";
import ReactDOM from "react-dom/client";
import NotFoundPage from "./components/not-found";
import { adminQueryClient } from "./lib/query-client";
import { routeTree } from "./routeTree.gen";

installGlobalAudioExclusivity();

function PendingScreen() {
	return (
		<div
			role="status"
			className="flex min-h-svh items-center justify-center p-8 text-muted-foreground text-sm"
		>
			Đang tải…
		</div>
	);
}

const router = createRouter({
	routeTree,
	basepath: "/platform",
	defaultPreload: "intent",
	defaultPendingMs: 100,
	defaultPendingMinMs: 0,
	defaultPendingComponent: PendingScreen,
	scrollRestoration: true,
	defaultNotFoundComponent: NotFoundPage,
	context: {},
});

declare module "@tanstack/react-router" {
	interface Register {
		router: typeof router;
	}
}

const rootElement = document.getElementById("app");
if (!rootElement) {
	throw new Error("Root element not found");
}

document.getElementById("boot-status")?.remove();

if (!rootElement.innerHTML) {
	const root = ReactDOM.createRoot(rootElement);
	root.render(
		<QueryClientProvider client={adminQueryClient}>
			<RouterProvider router={router} />
		</QueryClientProvider>,
	);
}
