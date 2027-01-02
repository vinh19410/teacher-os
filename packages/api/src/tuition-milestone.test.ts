import { describe, expect, test } from "vitest";
import {
	installmentInvoiceType,
	installmentOfInvoiceType,
	isTuitionMilestoneLocked,
	splitTuitionFee,
} from "./tuition-milestone";

describe("splitTuitionFee", () => {
	test("splits an even fee into two equal installments", () => {
		expect(splitTuitionFee(10_000_000)).toEqual({ 1: 5_000_000, 2: 5_000_000 });
	});

	test("puts the odd đồng in the second installment so both still add up", () => {
		expect(splitTuitionFee(9_999_999)).toEqual({ 1: 4_999_999, 2: 5_000_000 });
	});
});

describe("isTuitionMilestoneLocked", () => {
	const fee = 10_000_000;

	test.each([
		["nothing paid", 0, true],
		["less than half", 4_999_999, true],
		["exactly half", 5_000_000, true],
		["one đồng over half", 5_000_001, false],
		["everything paid", fee, false],
	])("%s", (_label, paid, locked) => {
		expect(isTuitionMilestoneLocked({ tuitionFee: fee, paid })).toBe(locked);
	});

	test("the first installment of an odd fee never unlocks on its own", () => {
		const odd = 9_999_999;
		expect(
			isTuitionMilestoneLocked({
				tuitionFee: odd,
				paid: splitTuitionFee(odd)[1],
			}),
		).toBe(true);
	});

	test.each([null, 0])(
		"a class without a fee (%s) never locks",
		(tuitionFee) => {
			expect(isTuitionMilestoneLocked({ tuitionFee, paid: 0 })).toBe(false);
		},
	);
});

test("installmentInvoiceType names the installment", () => {
	expect(installmentInvoiceType(1)).toBe("Học phí lần 1");
	expect(installmentInvoiceType(2)).toBe("Học phí lần 2");
});

test("installmentOfInvoiceType reads back only the types this app writes", () => {
	expect(installmentOfInvoiceType(installmentInvoiceType(1))).toBe(1);
	expect(installmentOfInvoiceType(installmentInvoiceType(2))).toBe(2);
	expect(installmentOfInvoiceType("")).toBeNull();
	expect(installmentOfInvoiceType("Học phí lần 12")).toBeNull();
});
