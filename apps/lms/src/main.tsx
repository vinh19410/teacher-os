import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRouter, RouterProvider } from "@tanstack/react-router";
import ReactDOM from "react-dom/client";
import Loader from "./components/loader";
import NotFoundPage from "./components/not-found";
import { captureStaffInvitationToken } from "./lib/staff-invitation";
import { routeTree } from "./routeTree.gen";

captureStaffInvitationToken();

const queryClient = new QueryClient({
	defaultOptions: {
		queries: {
			staleTime: 60_000,
			gcTime: 5 * 60_000,
			refetchOnWindowFocus: false,
			refetchOnReconnect: false,
			retry: false,
			networkMode: "offlineFirst",
		},
	},
});

const router = createRouter({
	routeTree,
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

document.getElementById("boot-status")?.remove();

if (!rootElement.innerHTML) {
	const root = ReactDOM.createRoot(rootElement);
	root.render(
		<QueryClientProvider client={queryClient}>
			<RouterProvider router={router} />
		</QueryClientProvider>,
	);
}
