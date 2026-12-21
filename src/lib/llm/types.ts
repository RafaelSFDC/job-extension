export type LlmGenerateOptions = {
  model?: string;
  temperature?: number;
};

export interface LlmProvider {
  readonly id: string;
  generateText(
    prompt: string,
    options?: LlmGenerateOptions,
  ): Promise<string>;
}