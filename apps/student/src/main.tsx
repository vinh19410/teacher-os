import { QueryClientProvider } from "@tanstack/react-query";
import { createRouter, RouterProvider } from "@tanstack/react-router";
import { env } from "@teacher-os/env/web";
import { MaintenanceGate } from "@teacher-os/ui/components/maintenance/maintenance-gate";
import { installGlobalAudioExclusivity } from "@teacher-os/ui/lib/audio-playback-coordinator";
import { maintenanceWatch } from "@teacher-os/ui/lib/maintenance-watch";
import { warmSpeechVoices } from "@teacher-os/ui/lib/speech-voice";
import ReactDOM from "react-dom/client";
import Loader from "./components/loader";
import NotFoundPage from "./components/not-found";
import { getServerUrl } from "./lib/auth-client";
import { studentQueryClient } from "./lib/query-client";
import { routeTree } from "./routeTree.gen";

installGlobalAudioExclusivity();
warmSpeechVoices();
maintenanceWatch.start(getServerUrl(env.VITE_SERVER_URL));

const router = createRouter({
	routeTree,
	basepath: "/student",
	defaultPreload: "intent",
	defaultPendingMs: 100,
	defaultPendingMinMs: 0,
	defaultPendingComponent: () => <Loader />,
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

/** Chỉ tải lại phần đã lỗi, để không đụng tới bài đang làm dở. */
function recoverAfterMaintenance() {
	void studentQueryClient.refetchQueries({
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
		<QueryClientProvider client={studentQueryClient}>
			<RouterProvider router={router} />
			<MaintenanceGate onReopen={recoverAfterMaintenance} />
		</QueryClientProvider>,
	);
}
