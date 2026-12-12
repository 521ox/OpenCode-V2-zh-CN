import { OpenAIChat } from "../protocols/openai-chat.js"
import { XAIImages } from "../protocols/xai-images.js"
import { XAIResponses } from "../protocols/xai-responses.js"
import { XAISpeech } from "../protocols/xai-speech.js"
import { XAIVideo } from "../protocols/xai-video.js"
import { Provider } from "../provider.js"
import { HOSTED_SEARCH, supportsHostedSearch } from "../api-internal.js"
import { ToolDefinition, type LanguageModel, type LLMRequest } from "../schema/index.js"
import { statelessResponses } from "./open-responses-options.js"
import type { OpenAIOptionsInput } from "./openai-options.js"

export type XAINativeOptionsInput = OpenAIOptionsInput &
  XAIResponses.OptionsInput & { readonly contextManagement?: never }

export type { XAIImageOptions } from "../protocols/xai-images.js"
export type { XAISpeechCodec, XAISpeechOptions } from "../protocols/xai-speech.js"
export type { XAIVideoOptions } from "../protocols/xai-video.js"

export const xai = Provider.make({
  id: "xai",
  baseURL: "https://api.x.ai/v1",
  auth: Provider.apiKey("XAI_API_KEY"),
  apis: {
    language: [
      {
        ...XAIResponses.api.with<XAINativeOptionsInput>({ options: statelessResponses }),
        [HOSTED_SEARCH]: "xai",
      },
      {
        ...OpenAIChat.api,
        headers: ({ request }: { readonly request: LLMRequest }): Record<string, string> =>
          request.affinity ? { "x-grok-conv-id": request.affinity } : {},
      }.with<XAINativeOptionsInput>({}),
    ],
    image: XAIImages.api,
    video: XAIVideo.api,
    speech: XAISpeech.api,
  },
})

export type Settings = Provider.SettingsOf<typeof xai>

export const model = Provider.entrypoint(xai)

export * as XAI from "./xai.js"

export const supportsWebSearch = (model: LanguageModel) => supportsHostedSearch(model.api, "xai")

export const webSearch = () =>
  ToolDefinition.make({
    name: "web_search",
    description: "Search the web using xAI's hosted web search tool.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    native: { xai: { type: "web_search" } },
  })
