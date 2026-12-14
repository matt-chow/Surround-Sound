import { expect, test } from "vitest";
import { BRAND } from "../../src/shared/brand";

test("brand is defined in one place", () => {
  expect(BRAND.name).toBe("Surround Sound");
  expect(BRAND.slug).toMatch(/^[a-z0-9-]+$/);
});
