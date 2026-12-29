import { QueryClientProvider } from "@tanstack/react-query";
import { ReactQueryDevtools as TanStackQueryDevtools } from "@tanstack/react-query-devtools";
import { createRouter, RouterProvider } from "@tanstack/react-router";
import { MaintenanceGate } from "@teacher-os/ui/components/maintenance/maintenance-gate";
import { installGlobalAudioExclusivity } from "@teacher-os/ui/lib/audio-playback-coordinator";
import { maintenanceWatch } from "@teacher-os/ui/lib/maintenance-watch";
import ReactDOM from "react-dom/client";

import Loader from "./components/loader";
import NotFoundPage from "./components/not-found";
import { PORTAL_BASE_PATH } from "./lib/portal";
import { getAppQueryClient } from "./lib/query-client";
import { getApiBaseUrl } from "./lib/repos/api-base-url";
import { installWriteLockNotice } from "./lib/write-lock";
import { routeTree } from "./routeTree.gen";

installGlobalAudioExclusivity();
installWriteLockNotice();
maintenanceWatch.start(getApiBaseUrl());

const router = createRouter({
	routeTree,
	basepath: PORTAL_BASE_PATH,
	defaultPreload: "intent",
	defaultPendingMs: 100,
	defaultPendingMinMs: 0,
	scrollRestoration: true,
	defaultPendingComponent: () => <Loader />,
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

// Module scope: the QueryClient (and its cache) must survive re-renders.
const queryClient = getAppQueryClient();

/** Chỉ tải lại phần đã lỗi, để không đụng tới form đang nhập dở. */
function recoverAfterMaintenance() {
	void queryClient.refetchQueries({
		predicate: (query) => query.state.status === "error",
	});
	if (router.state.matches.some((match) => match.status === "error")) {
		void router.invalidate();
	}
}

document.getElementById("boot-status")?.remove();

if (!rootElement.innerHTML) {
	const root = ReactDOM.createRoot(rootElement);
	root.render(
		<QueryClientProvider client={queryClient}>
			<RouterProvider router={router} />
			<MaintenanceGate onReopen={recoverAfterMaintenance} />
			{/* Production-excluded by the devtools package itself. */}
			<TanStackQueryDevtools initialIsOpen={false} />
		</QueryClientProvider>,
	);
}
