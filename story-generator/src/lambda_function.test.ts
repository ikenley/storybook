import { beforeEach, describe, expect, it, vi } from "vitest";
import handler from "./lambda_function.ts";

const context = {} as Parameters<typeof handler>[1];

beforeEach(() => {
  for (const [key, value] of Object.entries({
    AWS_REGION: "us-east-1",
    CDN_DOMAIN: "cdn.example.com",
    FROM_EMAIL_ADDRESS: "storybook@example.com",
    DATA_LAKE_S3_BUCKET_NAME: "data-lake",
    DATA_LAKE_S3_BUCKET_KEY_PREFIX: "storybook",
    STATIC_S3_BUCKET_NAME: "static",
    STATIC_S3_BUCKET_KEY_PREFIX: "storybook",
  })) {
    vi.stubEnv(key, value);
  }
});

describe("handler input checks", () => {
  it("rejects an unknown Command", async () => {
    await expect(handler({ Command: "GenerateTxt" }, context)).rejects.toThrow(
      /Unknown Command: "GenerateTxt"/,
    );
  });

  it("rejects an unknown review Outcome before sending anything", async () => {
    await expect(
      handler(
        {
          Command: "SendReviewOutcomeEmail",
          Outcome: "MAYBE",
          Title: "T",
          ToEmailAddress: "kid@example.com",
        },
        context,
      ),
    ).rejects.toThrow(/Outcome must be/);
  });

  it("rejects invalid approved lines before generating images", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
    await expect(
      handler(
        {
          Command: "GenerateImages",
          JobId: "job-1",
          Title: "Dragon Season",
          Lines: ["one", ""],
        },
        context,
      ),
    ).rejects.toThrow(/Line 2 must be a non-empty string/);
  });
});
