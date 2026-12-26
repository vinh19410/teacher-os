import { NotFoundPage as SharedNotFoundPage } from "@teacher-os/ui/components/not-found-page";

export function NotFoundPage() {
	return (
		<SharedNotFoundPage homeHref="/platform" homeLabel="Về trang quản trị" />
	);
}

export default NotFoundPage;
