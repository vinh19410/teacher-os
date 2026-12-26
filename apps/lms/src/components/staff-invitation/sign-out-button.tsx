import { Button } from "@teacher-os/ui/components/web-kit/button";
import { useState } from "react";
import { authClient } from "@/lib/auth-client";
import { redirectAssign } from "@/lib/navigation";

export function SignOutButton({
	label,
	target,
}: {
	label: string;
	target: string;
}) {
	const [state, setState] = useState<"idle" | "busy" | "failed">("idle");

	const signOut = async () => {
		setState("busy");
		try {
			const { error } = await authClient.signOut();
			if (error) {
				setState("failed");
				return;
			}
			redirectAssign(target);
		} catch {
			setState("failed");
		}
	};

	return (
		<div className="grid gap-2">
			<Button
				className="w-full"
				disabled={state === "busy"}
				onClick={() => void signOut()}
			>
				{state === "busy" ? "Đang đăng xuất…" : label}
			</Button>
			{state === "failed" && (
				<p role="alert" className="text-center text-destructive text-sm">
					Không thể đăng xuất. Vui lòng thử lại.
				</p>
			)}
		</div>
	);
}
