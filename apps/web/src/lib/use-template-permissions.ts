import { canWriteMessageTemplates } from "@teacher-os/auth/role";
import { useData } from "@/lib/data-store";

/**
 * Đọc quyền ghi Ngân hàng mẫu tin nhắn từ `useData().data.viewer` để đồng bộ
 * tuyệt đối với `canAccessFinance` ở cả app thật lẫn test mock `useData()`.
 */
export function useTemplatePermissions(): {
	canAccessFinance: boolean;
	canWrite: boolean;
} {
	const { data } = useData();
	const role = data.viewer?.role ?? "teacher";
	const financeAllowed = data.viewer?.canAccessFinance ?? true;
	return {
		canAccessFinance: financeAllowed,
		canWrite: canWriteMessageTemplates(role),
	};
}
