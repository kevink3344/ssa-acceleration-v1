import { describe, expect, it } from "vitest";
import { classifyWebhookOrigin } from "./intake.js";

describe("classifyWebhookOrigin", () => {
  it("treats the Apps Script User-Agent as a Form submission", () => {
    expect(
      classifyWebhookOrigin(
        "Mozilla/5.0 (compatible; Google-Apps-Script; beanserver; +https://script.google.com; id: abc)",
        { form_key: "ssa-standard", answers: [{ label: "email", value: "a@b.c" }] }
      )
    ).toBe("form");
  });

  it("treats a payload carrying Google item_ids as a Form submission", () => {
    expect(
      classifyWebhookOrigin("curl/8.4.0", {
        form_key: "ssa-standard",
        answers: [{ label: "parent_name", item_id: "1009165240", value: "Tom Smith" }]
      })
    ).toBe("form");
  });

  it("treats a hand-built payload without item_ids as an API call", () => {
    expect(
      classifyWebhookOrigin("curl/8.4.0", {
        form_key: "ssa-standard",
        answers: [{ label: "parent_name", value: "Tom Smith" }]
      })
    ).toBe("api");
  });

  it("does not count an empty item_id as Form metadata", () => {
    expect(
      classifyWebhookOrigin("PostmanRuntime/7.43.0", {
        form_key: "ssa-standard",
        answers: [{ label: "email", item_id: "", value: "a@b.c" }]
      })
    ).toBe("api");
  });

  it("falls back to api when the body is not a payload", () => {
    expect(classifyWebhookOrigin(null, null)).toBe("api");
  });
});
