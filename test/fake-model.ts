import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { AIMessageChunk, type BaseMessage } from '@langchain/core/messages';
import type { ChatResult } from '@langchain/core/outputs';

export type FakeModelCall = { readonly name: string; readonly messages: readonly BaseMessage[] };

// Token usage the fake reports on every call, as a provider would in usage metadata. 'none' reports no usage metadata at all.
export type FakeUsage = { readonly inputTokens: number; readonly outputTokens: number } | 'none';

const NO_TOKENS: FakeUsage = { inputTokens: 0, outputTokens: 0 };

export class InTurn {
  constructor(readonly responses: readonly unknown[]) {}
}

export const inTurn = (...responses: unknown[]): InTurn => new InTurn(responses);

// Keyed by analyser, or by agent step such as `tester-write`.
type FakeResponses = Readonly<Record<string, unknown>>;

const EMPTY_RESPONSE = { findings: [] };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const toolName = (tools: readonly unknown[]): string | undefined => {
  const fn = isRecord(tools[0]) ? tools[0]['function'] : undefined;
  return isRecord(fn) && typeof fn['name'] === 'string' ? fn['name'] : undefined;
};

// Non-object output can't ride in a tool call, so it is wrapped to fail the schema the way a bad tool call would.
const toolArgs = (response: unknown): Record<string, unknown> => (isRecord(response) ? response : { output: response });

export class FakeModel extends BaseChatModel {
  constructor(
    private readonly responses: ReadonlyMap<string, unknown>,
    readonly calls: FakeModelCall[] = [],
    private readonly usage: FakeUsage = NO_TOKENS,
    private readonly boundName?: string,
  ) {
    super({});
  }

  _llmType(): string {
    return 'fake';
  }

  override bindTools(tools: readonly unknown[]): FakeModel {
    return new FakeModel(this.responses, this.calls, this.usage, toolName(tools));
  }

  callsFor(name: string): FakeModelCall[] {
    return this.calls.filter((call) => call.name === name);
  }

  _generate(messages: BaseMessage[]): Promise<ChatResult> {
    const name = this.boundName ?? 'unbound';
    const response = this.responseFor(name, this.callsFor(name).length);
    this.calls.push({ name, messages });
    if (response instanceof Error) return Promise.reject(response);
    const message = new AIMessageChunk({
      content: '',
      tool_calls: [{ name, args: toolArgs(response), id: `call-${this.calls.length}`, type: 'tool_call' }],
    });
    // @langchain/core 1.3 types usage_metadata as undefined on a default AIMessageChunk, so it is set untyped.
    if (this.usage !== 'none') Object.assign(message, { usage_metadata: { input_tokens: this.usage.inputTokens, output_tokens: this.usage.outputTokens, total_tokens: this.usage.inputTokens + this.usage.outputTokens } });
    return Promise.resolve({ generations: [{ text: '', message }] });
  }

  private responseFor(name: string, turn: number): unknown {
    const response = this.responses.get(name) ?? EMPTY_RESPONSE;
    if (!(response instanceof InTurn)) return response;
    return response.responses[Math.min(turn, response.responses.length - 1)];
  }
}

export const createFakeModel = (responses: FakeResponses = {}, usage?: FakeUsage): FakeModel => new FakeModel(new Map(Object.entries(responses)), [], usage);

class UnusedModel extends BaseChatModel {
  _llmType(): string {
    return 'unused';
  }

  override bindTools(): this {
    return this;
  }

  _generate(): Promise<ChatResult> {
    return Promise.reject(new Error('unusedModel was called'));
  }
}

export const unusedModel = (): BaseChatModel => new UnusedModel({});

// Answers with withMarker when any message holds marker, else with without. Each keeps its own turns and usage.
class PromptRoutedModel extends BaseChatModel {
  constructor(
    private readonly marker: string,
    private readonly withMarker: FakeModel,
    private readonly without: FakeModel,
  ) {
    super({});
  }

  _llmType(): string {
    return 'fake-routed';
  }

  override bindTools(tools: readonly unknown[]): PromptRoutedModel {
    return new PromptRoutedModel(this.marker, this.withMarker.bindTools(tools), this.without.bindTools(tools));
  }

  _generate(messages: BaseMessage[]): Promise<ChatResult> {
    return (messages.some((message) => message.text.includes(this.marker)) ? this.withMarker : this.without)._generate(messages);
  }
}

export const routeByPrompt = (marker: string, withMarker: FakeModel, without: FakeModel): BaseChatModel => new PromptRoutedModel(marker, withMarker, without);
