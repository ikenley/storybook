import {
  type BedrockRuntimeClient,
  InvokeModelCommand,
} from "@aws-sdk/client-bedrock-runtime";
import { parseStoryLines } from "./textUtil.ts";

/** Returned to Step Functions, which passes `lines` to the human review.
 *  Four short lines are far below the 256 KiB state payload limit. */
export type TextGeneratorResponse = {
  jobId: string;
  lines: string[];
};

export default class TextGenerator {
  private bedrockRuntimeClient: BedrockRuntimeClient;

  constructor(bedrockRuntimeClient: BedrockRuntimeClient) {
    this.bedrockRuntimeClient = bedrockRuntimeClient;
  }

  /** Generate the story's lines. */
  async generate(
    jobId: string,
    title: string,
    description: string,
  ): Promise<TextGeneratorResponse> {
    const lines = await this.generateText(title, description);
    return { jobId, lines };
  }

  /** Generate the text for the story.
   * Returns the last 4 non-blank lines of the generated text.
   */
  async generateText(title: string, description: string): Promise<string[]> {
    console.log("generateText", JSON.stringify({ title, description }));
    const payload = {
      anthropic_version: "bedrock-2023-05-31",
      max_tokens: 1000,
      messages: [
        {
          role: "user",
          content: `Write a 4-line rhyming children's poem. 

It has the title "${title}". It is about ${description}.`,
        },
      ],
    };

    const input = {
      // InvokeModelRequest
      body: JSON.stringify(payload),
      contentType: "application/json",
      accept: "*/*",
      modelId: "global.anthropic.claude-sonnet-4-6",
    };
    const command = new InvokeModelCommand(input);
    const response = await this.bedrockRuntimeClient.send(command);

    const decodedResponseBody = new TextDecoder().decode(response.body);
    const responseBody = JSON.parse(decodedResponseBody);
    const textResponse = responseBody.content[0].text;
    console.log("textResponse", JSON.stringify(textResponse));

    const lines = parseStoryLines(textResponse);
    console.log("lines", JSON.stringify({ lines }));

    return lines;
  }
}
