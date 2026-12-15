import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { ChatResult } from '@langchain/core/outputs';

// The model for a run that must not call one, such as adapt --rules-only. A missed path fails instead of calling OpenRouter.
class NoModel extends BaseChatModel {
  _llmType(): string {
    return 'none';
  }

  override bindTools(): this {
    return this;
  }

  _generate(): Promise<ChatResult> {
    return Promise.reject(new Error('this run takes no model, but a model step was called'));
  }
}

export const noModel = (): BaseChatModel => new NoModel({});
