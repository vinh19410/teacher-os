import { describe, expect, it } from "vitest";
import {
	formatMaintenanceTime,
	fromVietnamDateTimeInput,
	maintenanceWindowSchema,
	toVietnamDateTimeInput,
} from "./maintenance-contracts";

describe("maintenance window", () => {
	const startsAt = "2026-12-30T15:30:00.000Z";

	it("accepts an end after the start and rejects an equal, earlier or missing one", () => {
		const valid = (endsAt?: string) =>
			maintenanceWindowSchema.safeParse({ startsAt, endsAt }).success;
		expect(valid("2026-12-30T17:00:00.000Z")).toBe(true);
		expect(valid(startsAt)).toBe(false);
		expect(valid("2026-12-30T15:00:00.000Z")).toBe(false);
		expect(valid("22:30")).toBe(false);
		expect(valid()).toBe(false);
	});

	it("shows and reads times as Vietnam time, across midnight", () => {
		expect(formatMaintenanceTime(startsAt)).toBe("22:30, 30/12/2026");
		expect(formatMaintenanceTime("2026-12-31T17:05:00.000Z")).toBe(
			"00:05, 01/01/2027",
		);
		expect(fromVietnamDateTimeInput("2026-12-30T22:30")).toBe(startsAt);
		expect(toVietnamDateTimeInput(new Date(startsAt))).toBe("2026-12-30T22:30");
	});

	it("reads an empty or impossible input as no time", () => {
		expect(fromVietnamDateTimeInput("")).toBeNull();
		expect(fromVietnamDateTimeInput("2026-13-40T22:30")).toBeNull();
	});
});
