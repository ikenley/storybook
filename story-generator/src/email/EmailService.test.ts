import type { SESClient, SendEmailCommand } from "@aws-sdk/client-ses";
import { describe, expect, it, vi } from "vitest";
import type { ConfigOptions } from "../config/ConfigOptions.ts";
import EmailService, { parseReviewOutcome } from "./EmailService.ts";

const config = { fromEmailAddress: "storybook@example.com" } as ConfigOptions;

const setup = () => {
  const send = vi.fn(async (_command: SendEmailCommand) => ({
    MessageId: "m-1",
  }));
  const service = new EmailService(config, { send } as unknown as SESClient);
  const sent = () => {
    const input = send.mock.calls[0][0].input;
    return {
      to: input.Destination?.ToAddresses,
      subject: input.Message?.Subject?.Data,
      text: input.Message?.Body?.Text?.Data,
      html: input.Message?.Body?.Html?.Data,
    };
  };
  return { service, send, sent };
};

describe("sendReviewOutcomeEmail", () => {
  it("tells the requester their story was approved", async () => {
    const { service, sent } = setup();
    await service.sendReviewOutcomeEmail({
      outcome: "APPROVED",
      title: "Dragon Season",
      toEmail: "kid@example.com",
    });

    expect(sent().to).toEqual(["kid@example.com"]);
    expect(sent().subject).toBe('Your story "Dragon Season" was approved');
    expect(sent().text).toMatch(/being illustrated/);
  });

  it("includes the reviewer's reason when denied", async () => {
    const { service, sent } = setup();
    await service.sendReviewOutcomeEmail({
      outcome: "DENIED",
      title: "Dragon Season",
      toEmail: "kid@example.com",
      reason: "Too scary",
    });

    expect(sent().subject).toBe('Your story "Dragon Season" was not approved');
    expect(sent().text).toMatch(/The reviewer said: Too scary/);
  });

  it("explains an expired review", async () => {
    const { service, sent } = setup();
    await service.sendReviewOutcomeEmail({
      outcome: "EXPIRED",
      title: "Dragon Season",
      toEmail: "kid@example.com",
    });

    expect(sent().subject).toMatch(/wasn't reviewed in time/);
  });

  it("escapes user text in the HTML part", async () => {
    const { service, sent } = setup();
    await service.sendReviewOutcomeEmail({
      outcome: "DENIED",
      title: "<b>Bold</b>",
      toEmail: "kid@example.com",
      reason: '<img src=x onerror="alert(1)">',
    });

    expect(sent().html).not.toMatch(/<img|<b>/);
    expect(sent().html).toMatch(
      /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/,
    );
    // The plain-text part keeps the text as written.
    expect(sent().text).toMatch(/<img/);
  });
});

describe("parseReviewOutcome", () => {
  it.each(["APPROVED", "DENIED", "EXPIRED"])("accepts %s", (outcome) => {
    expect(parseReviewOutcome(outcome)).toBe(outcome);
  });

  it.each(["approve", "", undefined])("rejects %s", (outcome) => {
    expect(() => parseReviewOutcome(outcome)).toThrow(/Outcome must be/);
  });
});
