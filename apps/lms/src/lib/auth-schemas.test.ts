import { describe, expect, it } from "vitest";
import {
	PASSWORD_MISMATCH,
	signUpSchema,
	TERMS_REQUIRED,
} from "./auth-schemas";

const valid = {
	name: "Nguyễn Văn A",
	email: "hocvien@example.com",
	password: "password-8chars",
	confirmPassword: "password-8chars",
	acceptTerms: true,
};

describe("signUpSchema", () => {
	it("accepts a matching password and accepted terms", () => {
		expect(signUpSchema.safeParse(valid).success).toBe(true);
	});

	it("rejects a mismatched confirmation and unchecked terms", () => {
		const result = signUpSchema.safeParse({
			...valid,
			confirmPassword: "khac-mat-khau",
			acceptTerms: false,
		});
		expect(result.success).toBe(false);
		if (!result.success) {
			const messages = result.error.issues.map((issue) => issue.message);
			expect(messages).toContain(PASSWORD_MISMATCH);
			expect(messages).toContain(TERMS_REQUIRED);
		}
	});
});
