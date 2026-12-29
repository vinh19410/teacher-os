import { maintenanceWatch } from "@teacher-os/ui/lib/maintenance-watch";

/** Chỉ dùng trong test: đặt trạng thái bảo trì như thể máy chủ vừa trả lời vậy. */
export async function setMaintenanceForTest(enabled: boolean): Promise<void> {
	const realFetch = globalThis.fetch;
	globalThis.fetch = async () =>
		new Response(JSON.stringify({ enabled, startsAt: null, endsAt: null }));
	const stop = maintenanceWatch.start("http://maintenance.test");
	try {
		await maintenanceWatch.check();
	} finally {
		stop();
		globalThis.fetch = realFetch;
	}
}
