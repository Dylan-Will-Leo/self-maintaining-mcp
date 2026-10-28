import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { AIMessageChunk, type BaseMessage } from '@langchain/core/messages';
import type { ChatResult } from '@langchain/core/outputs';

export type FakeModelCall = { readonly name: string; readonly messages: readonly BaseMessage[] };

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
    private readonly boundName?: string,
  ) {
    super({});
  }

  _llmType(): string {
    return 'fake';
  }

  override bindTools(tools: readonly unknown[]): FakeModel {
    return new FakeModel(this.responses, this.calls, toolName(tools));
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
    return Promise.resolve({ generations: [{ text: '', message }] });
  }

  private responseFor(name: string, turn: number): unknown {
    const response = this.responses.get(name) ?? EMPTY_RESPONSE;
    if (!(response instanceof InTurn)) return response;
    return response.responses[Math.min(turn, response.responses.length - 1)];
  }
}

export const createFakeModel = (responses: FakeResponses = {}): FakeModel => new FakeModel(new Map(Object.entries(responses)));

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
