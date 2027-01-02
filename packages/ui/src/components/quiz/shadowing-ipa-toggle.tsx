import { Button } from "@teacher-os/ui/components/button";
import { cn } from "@teacher-os/ui/lib/utils";

/** Kiểu chung của các nút bật/tắt trong bài shadowing. */
export function shadowingToggleClassName(pressed: boolean): string {
	return cn(
		pressed
			? "border-primary bg-primary/5 dark:border-primary dark:bg-primary/15"
			: "text-muted-foreground",
	);
}

export interface ShadowingIpaToggleProps {
	label: string;
	pressed: boolean;
	onChange: (next: boolean, button: HTMLButtonElement) => void;
}

/** Nút bật/tắt phiên âm; `label` nói rõ nút này thuộc câu đang luyện hay danh sách. */
export function ShadowingIpaToggle({
	label,
	pressed,
	onChange,
}: ShadowingIpaToggleProps) {
	return (
		<Button
			type="button"
			variant="outline"
			size="xs"
			aria-label={label}
			aria-pressed={pressed}
			onClick={(event) => onChange(!pressed, event.currentTarget)}
			className={shadowingToggleClassName(pressed)}
		>
			IPA
		</Button>
	);
}
