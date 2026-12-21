import { type SESClient, SendEmailCommand } from "@aws-sdk/client-ses";
import type { ConfigOptions } from "../config/ConfigOptions.ts";

export const REVIEW_OUTCOMES = ["APPROVED", "DENIED", "EXPIRED"] as const;
export type ReviewOutcome = (typeof REVIEW_OUTCOMES)[number];

export const parseReviewOutcome = (value: unknown): ReviewOutcome => {
  if (!REVIEW_OUTCOMES.includes(value as ReviewOutcome)) {
    throw new Error(
      `Outcome must be one of ${REVIEW_OUTCOMES.join(", ")}; got ${JSON.stringify(value)}`,
    );
  }
  return value as ReviewOutcome;
};

export type ReviewOutcomeEmail = {
  outcome: ReviewOutcome;
  title: string;
  toEmail: string;
  /** The reviewer's reason, for DENIED. */
  reason?: string;
};

/** Escapes text for the HTML part: titles and reasons come from users. */
const escapeHtml = (text: string) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/** Handles sending emails via AWS SES */
export default class EmailService {
  private config: ConfigOptions;
  private sesClient: SESClient;

  constructor(config: ConfigOptions, sesClient: SESClient) {
    this.config = config;
    this.sesClient = sesClient;
  }

  /** Tells the requester their story is ready. */
  public async sendConfirmationEmail(
    title: string,
    toEmail: string,
    siteUrl: string,
  ): Promise<void> {
    console.log(
      "Sending confirmation email",
      JSON.stringify({ title, siteUrl }),
    );

    const subject = this.getSubject(title);
    const body = this.getBody(title, siteUrl);

    await this.sendEmail(toEmail, subject, body);
  }

  /** Tells the requester how the human review of their story went. */
  public async sendReviewOutcomeEmail({
    outcome,
    title,
    toEmail,
    reason,
  }: ReviewOutcomeEmail): Promise<void> {
    console.log(
      "Sending review outcome email",
      JSON.stringify({ outcome, title }),
    );

    const { subject, body } = this.getReviewOutcomeContent(
      outcome,
      title,
      reason,
    );
    await this.sendEmail(toEmail, subject, body);
  }

  private getReviewOutcomeContent(
    outcome: ReviewOutcome,
    title: string,
    reason: string | undefined,
  ): { subject: string; body: string } {
    switch (outcome) {
      case "APPROVED":
        return {
          subject: `Your story "${title}" was approved`,
          body: `Your story "${title}" was approved and is being illustrated. We'll email you again when it's ready.`,
        };
      case "DENIED":
        return {
          subject: `Your story "${title}" was not approved`,
          body: reason
            ? `Your story "${title}" was not approved. The reviewer said: ${reason}`
            : `Your story "${title}" was not approved.`,
        };
      case "EXPIRED":
        return {
          subject: `Your story "${title}" wasn't reviewed in time`,
          body: `Nobody reviewed your story "${title}" in time, so it wasn't illustrated. Feel free to request it again.`,
        };
    }
  }

  private getSubject(title: string): string {
    return `Your story "${title}" is ready`;
  }

  private getBody(title: string, siteUrl: string): string {
    return `Your story "${title}" is ready! View it at: ${siteUrl}`;
  }

  /** Send email via SES */
  private async sendEmail(toEmail: string, subject: string, body: string) {
    console.log("sendEmail", JSON.stringify({ toEmail, subject }));
    const fromEmail = this.config.fromEmailAddress;

    const params = {
      Destination: {
        ToAddresses: [toEmail],
      },
      Message: {
        Body: {
          Html: {
            Charset: "UTF-8",
            Data: `<html><body>${escapeHtml(body)}<br/><br/>Best,<br/>-The Storybook team</body></html>`,
          },
          Text: {
            Charset: "UTF-8",
            Data: `${body}`,
          },
        },
        Subject: {
          Charset: "UTF-8",
          Data: `${subject}`,
        },
      },
      Source: fromEmail,
      ReplyToAddresses: [fromEmail],
    };

    try {
      const command = new SendEmailCommand(params);
      const response = await this.sesClient.send(command);
      console.log("MessageId", response.MessageId);
    } catch (err) {
      console.error(err);
    }
  }
}
