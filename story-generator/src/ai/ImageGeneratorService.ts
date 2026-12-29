import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import * as path from "node:path";
import type { ConfigOptions } from "../config/ConfigOptions.ts";
import type FileService from "../s3/FileService.ts";
import type { S3Result } from "../s3/FileService.ts";
import type OpenRouterClient from "./OpenRouterClient.ts";
import * as textUtil from "./textUtil.ts";

export const IMAGE_MODEL = "google/gemini-nano-banana-3";

/** The parts of an OpenRouter image response that we read. */
type ImageResponse = {
  data?: { b64_json?: string; media_type?: string }[];
};

/** File extension for each image type a model may return. */
const IMAGE_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

type GeneratedImage = { filePath: string; extension: string };

export type StoryBookPage = {
  pageNumber: number;
  line: string;
  imgSrc: string;
};

export type StorybookConfig = {
  cover: StoryBookPage;
  pages: StoryBookPage[];
};

export default class ImageGeneratorService {
  private config: ConfigOptions;
  private openRouter: OpenRouterClient;
  private fileService: FileService;

  constructor(
    config: ConfigOptions,
    openRouter: OpenRouterClient,
    fileService: FileService,
  ) {
    this.config = config;
    this.openRouter = openRouter;
    this.fileService = fileService;
  }

  /** Generate an image based on a prompt, save it to S3, and send image link. */
  public async generate(
    jobId: string,
    title: string,
    description: string,
    artNote: string,
    lines: string[],
  ): Promise<S3Result> {
    console.log(
      "generateImages",
      JSON.stringify({ jobId, title, description, lines }),
    );

    // For the title + each line, generate an image
    const storyConfig: StorybookConfig = {
      cover: {
        pageNumber: 0,
        line: title,
        imgSrc: "",
      },
      pages: lines.map((line, ix) => {
        return { pageNumber: ix + 1, line, imgSrc: "" };
      }),
    };
    storyConfig.cover = await this.generatePage(
      jobId,
      title,
      description,
      artNote,
      lines,
      storyConfig.cover,
    );
    for (let i = 0; i < storyConfig.pages.length; i++) {
      const page = storyConfig.pages[i];
      storyConfig.pages[i] = await this.generatePage(
        jobId,
        title,
        description,
        artNote,
        lines,
        page,
      );
    }

    const storyConfigS3 = await this.uploadStorybookConfig(storyConfig);

    return storyConfigS3;
  }

  /** Generates the image for a given page and uploads it to S3.
   * Returns a new StoryBookPage with the imgSrc set to the S3 URL.
   */
  private async generatePage(
    jobId: string,
    title: string,
    description: string,
    artNote: string,
    lines: string[],
    page: StoryBookPage,
  ): Promise<StoryBookPage> {
    const isCover = page.pageNumber === 0;

    // Generate image
    const prompt = textUtil.createPrompt(
      title,
      description,
      artNote,
      lines,
      page.line,
      isCover,
    );

    const { filePath, extension } = await this.createImage(prompt);

    // Upload to S3
    const fileName = textUtil.getFileName(page.line, extension);
    const fileKeySuffix = `${jobId}/${fileName}`;
    const { bucketName, keyPrefix } = this.config.s3.static;
    const { s3Key } = await this.fileService.uploadToS3(
      filePath,
      fileKeySuffix,
      bucketName,
      keyPrefix,
    );

    // Return Page configuration
    const imgSrc = `https://${this.config.cdnDomain}/${s3Key}`;
    return { ...page, imgSrc };
  }

  /** Generate an image based on a prompt.
   * Returns the generated image's path and file extension.
   */
  async createImage(prompt: string): Promise<GeneratedImage> {
    const imageId = randomUUID();
    console.log("createImage", JSON.stringify({ imageId, prompt }));

    const response = await this.openRouter.post<ImageResponse>("/images", {
      model: IMAGE_MODEL,
      prompt,
      // Otherwise the model picks a shape, which can differ between pages.
      aspect_ratio: "1:1",
      resolution: "1K",
    });

    const image = response.data?.[0];
    if (!image?.b64_json) {
      throw new Error("No image data in OpenRouter response");
    }
    const extension = IMAGE_EXTENSIONS[image.media_type ?? ""];
    if (!extension) {
      throw new Error(`Unexpected image type: ${image.media_type}`);
    }

    const filePath = path.join("/tmp", `${imageId}.${extension}`);
    await writeFile(filePath, image.b64_json, { encoding: "base64" });
    return { filePath, extension };
  }

  /** Upload StoryBookConfig JSON file to S3 data lake */
  private async uploadStorybookConfig(
    storyconfig: StorybookConfig,
  ): Promise<S3Result> {
    const storyConfigFilePath =
      await this.fileService.writeToJsonFile(storyconfig);
    const fileName = `${randomUUID()}-story-config.json`;
    const storyConfigS3 = await this.fileService.uploadToS3(
      storyConfigFilePath,
      fileName,
    );

    return storyConfigS3;
  }
}
