import { randomUUID } from "node:crypto";
import { BedrockRuntimeClient } from "@aws-sdk/client-bedrock-runtime";
import { S3Client } from "@aws-sdk/client-s3";
import { SESClient } from "@aws-sdk/client-ses";
import { GoogleGenAI } from "@google/genai";
import type { Context } from "aws-lambda";
import ImageGeneratorService from "./ai/ImageGeneratorService.ts";
import TextGenerator, {
  type TextGeneratorResponse,
} from "./ai/TextGenerator.ts";
import { getBaseUrl, validateLines, validateTitle } from "./ai/textUtil.ts";
import {
  type ConfigOptions,
  getConfigOptions,
} from "./config/ConfigOptions.ts";
import { requireEnv } from "./config/env.ts";
import EmailService, { parseReviewOutcome } from "./email/EmailService.ts";
import FileService from "./s3/FileService.ts";

export const handler = async (event: any, _context: Context) => {
  console.log(`event= ${JSON.stringify(event)}`);

  const config = getConfigOptions();

  let result: unknown;
  if (event.Command === "GenerateText") {
    // Validated up front: the title becomes the review form's default, which
    // has the same length limit.
    const title = validateTitle(event.Title);
    const description = event.Description;
    result = await generateText(config, title, description);
  } else if (event.Command === "GenerateImages") {
    result = await generateImages(config, event);
  } else if (event.Command === "SendConfirmationEmail") {
    const title = event.Title;
    const toEmailAddress = event.ToEmailAddress;
    const siteUrl = event.SiteUrl;
    result = await sendConfirmationEmail(
      config,
      title,
      toEmailAddress,
      siteUrl,
    );
  } else if (event.Command === "SendReviewOutcomeEmail") {
    result = await sendReviewOutcomeEmail(config, event);
  } else {
    // Fail loudly: a typo in the state machine would otherwise "succeed".
    throw new Error(`Unknown Command: ${JSON.stringify(event.Command)}`);
  }

  console.log(`result= ${JSON.stringify(result)}`);

  return result;
};

const generateText = async (
  config: ConfigOptions,
  title: string,
  description: string,
): Promise<TextGeneratorResponse> => {
  const bedrockRuntimeClient = new BedrockRuntimeClient({
    region: config.aws.region,
  });
  const jobId = randomUUID();

  const textGenerator = new TextGenerator(bedrockRuntimeClient);
  const result = await textGenerator.generate(jobId, title, description);

  return result;
};

/** Title and Lines are the reviewer-approved values. LinesS3Bucket/Key is
 *  the pre-human-review input, kept so executions that started on the old
 *  state machine definition can finish. Remove once they have. */
const generateImages = async (config: ConfigOptions, event: any) => {
  const jobId: string = event.JobId;
  const title = validateTitle(event.Title);
  const description: string = event.Description;
  const artNote: string = event.ArtNote;

  const genAI = new GoogleGenAI({ apiKey: requireEnv("GEMINI_API_KEY") });
  const s3Client = new S3Client({
    region: config.aws.region,
  });
  const fileService = new FileService(config, s3Client);

  const lines =
    event.Lines !== undefined
      ? validateLines(event.Lines)
      : validateLines(
          await fileService.readJsonFromS3<string[]>(
            event.LinesS3Bucket,
            event.LinesS3Key,
          ),
        );

  const imageGenerator = new ImageGeneratorService(config, genAI, fileService);

  const result = await imageGenerator.generate(
    jobId,
    title,
    description,
    artNote,
    lines,
  );

  // The site path comes from the approved title, which may differ from the
  // requested one.
  return { ...result, baseUrl: getBaseUrl(title, jobId) };
};

/** Send confirmation email via SES */
const sendConfirmationEmail = async (
  config: ConfigOptions,
  title: string,
  toEmailAddress: string,
  siteUrl: string,
) => {
  const sesClient = new SESClient();
  const emailService = new EmailService(config, sesClient);

  await emailService.sendConfirmationEmail(title, toEmailAddress, siteUrl);

  return { status: "success" };
};

/** Tell the requester how the human review of their story went. */
const sendReviewOutcomeEmail = async (config: ConfigOptions, event: any) => {
  const outcome = parseReviewOutcome(event.Outcome);
  const sesClient = new SESClient();
  const emailService = new EmailService(config, sesClient);

  await emailService.sendReviewOutcomeEmail({
    outcome,
    title: event.Title,
    toEmail: event.ToEmailAddress,
    reason: event.Reason,
  });

  return { status: "success" };
};

export default handler;
