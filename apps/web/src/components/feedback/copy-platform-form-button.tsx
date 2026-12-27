import { useNavigate } from "@tanstack/react-router";
import type { CenterPlatformFormItem } from "@teacher-os/api/center-feedback-contracts";
import { useFeedbackWords } from "@teacher-os/ui/components/feedback/feedback-client";
import { feedbackErrorMessage } from "@teacher-os/ui/components/feedback/feedback-ui-utils";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useCopyPlatformForm } from "@/lib/repos/center-feedback";

/** Sao chép về trung tâm rồi mở bản nháp để sửa. */
export function CopyPlatformFormButton({
	form,
}: {
	form: Pick<CenterPlatformFormItem, "id" | "title">;
}) {
	const navigate = useNavigate();
	const copy = useCopyPlatformForm();
	const words = useFeedbackWords();

	async function onCopy() {
		try {
			const { form: created } = await copy.mutateAsync(form.id);
			toast.success(`Đã sao chép “${form.title}” thành bản nháp của bạn.`);
			void navigate({
				to: "/feedback/$formId",
				params: { formId: created.id },
				search: { tab: "builder" },
			});
		} catch (error) {
			toast.error(
				feedbackErrorMessage(
					error,
					"Chưa sao chép được. Vui lòng thử lại.",
					words,
				),
			);
		}
	}

	return (
		<Button
			variant="outline"
			size="sm"
			disabled={copy.isPending}
			onClick={() => void onCopy()}
			aria-label={`Sao chép ${form.title} về trung tâm`}
		>
			<Copy aria-hidden="true" className="size-3.5" />
			{copy.isPending ? "Đang sao chép…" : "Sao chép về trung tâm"}
		</Button>
	);
}
