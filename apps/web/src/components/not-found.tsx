import { NotFoundPage as SharedNotFoundPage } from "@teacher-os/ui/components/not-found-page";
import { PORTAL_BASE_PATH } from "@/lib/portal";

export function NotFoundPage() {
	return (
		<SharedNotFoundPage
			homeHref={`${PORTAL_BASE_PATH}/dashboard`}
			homeLabel="Về bảng điều khiển"
		/>
	);
}

export default NotFoundPage;
