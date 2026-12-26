import { useId, useState } from "react";
import { Field, Select } from "@/components/ui/field";
import { useIsClassScoped } from "@/lib/class-scope";
import { defaultAuthoringClassId } from "@/lib/content-ownership";
import { useData } from "@/lib/data-store";

export interface AuthoringClass {
	/** Chỉ giáo viên đứng lớp chọn lớp; vai trò khác soạn thẳng vào kho chung. */
	enabled: boolean;
	classId: string;
	setClassId: (classId: string) => void;
	/** Phần thêm vào payload tạo đề hoặc bộ đề. */
	payload: { classId?: string };
}

export function useAuthoringClass(
	preferredClassId?: string | null,
	/** Lựa chọn trước đó, ví dụ khi quay lại từ trang xem trước. */
	initialClassId?: string,
): AuthoringClass {
	const { data } = useData();
	const enabled = useIsClassScoped();
	const classes = enabled ? data.classes : [];
	const [picked, setPicked] = useState(initialClassId);
	// Lớp đã chọn có thể vừa bị rút khỏi phân công; khi đó quay về mặc định.
	const stillAssigned =
		picked === "" || classes.some((cls) => cls.id === picked);
	const classId = !enabled
		? ""
		: picked !== undefined && stillAssigned
			? picked
			: (defaultAuthoringClassId(classes, preferredClassId) ?? "");
	return {
		enabled,
		classId,
		setClassId: setPicked,
		payload: classId ? { classId } : {},
	};
}

/** Chọn lớp dùng chung nội dung sắp tạo. */
export function AuthoringClassField({
	value,
	disabled = false,
}: {
	value: AuthoringClass;
	disabled?: boolean;
}) {
	const { data } = useData();
	const selectId = useId();
	if (!value.enabled) return null;
	return (
		<Field
			label="Dùng cho lớp"
			htmlFor={selectId}
			help={
				value.classId
					? "Giáo viên khác của lớp này cũng thấy và giao được."
					: "Chỉ bạn và chủ trung tâm thấy."
			}
		>
			<Select
				id={selectId}
				value={value.classId}
				disabled={disabled}
				onChange={(event) => value.setClassId(event.target.value)}
			>
				<option value="">Chỉ mình tôi</option>
				{data.classes.map((cls) => (
					<option key={cls.id} value={cls.id}>
						{cls.name}
					</option>
				))}
			</Select>
		</Field>
	);
}
