import { describe, expect, it } from "vitest";
import {
  DYNAMIC_VARIABLES,
  dynamicValue,
  isDynamicVariable,
} from "./dynamicVariables";
import { FAKE_DATA } from "./fakeData";
import { interpolate, withDynamicVariables } from "./variables";

describe("fake-data variables (#141)", () => {
  it("are all dynamic variables with a description", () => {
    for (const name of Object.keys(FAKE_DATA)) {
      expect(isDynamicVariable(name)).toBe(true);
      expect(DYNAMIC_VARIABLES[name].description).not.toBe("");
    }
  });

  it("each give a non-empty string, many times over", () => {
    for (const name of Object.keys(FAKE_DATA))
      for (let i = 0; i < 50; i++) {
        const value = dynamicValue(name);
        expect(typeof value).toBe("string");
        expect(value!.length, name).toBeGreaterThan(0);
      }
  });

  it("give values of the expected shape", () => {
    const check = (name: string, pattern: RegExp) => {
      for (let i = 0; i < 30; i++) expect(dynamicValue(name)).toMatch(pattern);
    };
    check("$randomEmail", /^[a-z._]+\d+@[a-z]+\.[a-z]+$/);
    check("$randomExampleEmail", /@example\.(com|org|net)$/);
    check("$randomIP", /^(\d{1,3}\.){3}\d{1,3}$/);
    check("$randomIPV6", /^([0-9a-f]{4}:){7}[0-9a-f]{4}$/);
    check("$randomMACAddress", /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/);
    check("$randomHexColor", /^#[0-9a-f]{6}$/);
    check("$randomBoolean", /^(true|false)$/);
    check("$randomPrice", /^\d+\.\d{2}$/);
    check("$randomSemver", /^\d+\.\d+\.\d+$/);
    check("$randomPhoneNumber", /^\d{3}-\d{3}-\d{4}$/);
    check("$randomCountryCode", /^[A-Z]{2}$/);
    check("$randomUrl", /^https?:\/\/[a-z]+\.[a-z]+$/);
    check("$randomPassword", /^[a-z0-9]{15}$/);
    check("$randomLoremSlug", /^[a-z]+-[a-z]+-[a-z]+$/);
    check("$randomFullName", /^\S+ \S+$/);
  });

  it("put dates on the right side of now", () => {
    const now = Date.now();
    for (let i = 0; i < 30; i++) {
      expect(Date.parse(dynamicValue("$randomDateFuture")!)).toBeGreaterThan(
        now,
      );
      expect(Date.parse(dynamicValue("$randomDatePast")!)).toBeLessThan(now);
    }
  });

  it("are filled in when sending, each use with its own value", () => {
    const out = interpolate(
      "{{$randomFirstName}}|{{$randomInt}}",
      withDynamicVariables({}),
    );
    expect(out).toMatch(/^\S+\|\d+$/);
  });

  it("lose to a variable of your own with the same name", () => {
    expect(
      interpolate(
        "{{$randomEmail}}",
        withDynamicVariables({ $randomEmail: "me@test" }),
      ),
    ).toBe("me@test");
  });
});
