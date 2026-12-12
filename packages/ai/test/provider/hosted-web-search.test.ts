import { describe, expect, test } from "bun:test"
import { Effect, Ref, Stream } from "effect"
import { ai, StreamEvent, Message, ToolDefinition, ToolNamespace } from "../../src/effect.js"
import { Azure } from "../../src/providers/azure.js"
import { OpenAI } from "../../src/providers/openai.js"
import { OpenAICompatible } from "../../src/providers/openai-compatible.js"
import { XAI } from "../../src/providers/xai.js"
import { ProviderShared } from "../../src/protocols/shared.js"
import type { ChannelCheckpoint } from "../../src/route/transport/index.js"
import { compileRequest } from "../../src/route/client.js"
import { it } from "../lib/effect.js"
import { dynamicResponse, fixedResponse } from "../lib/http.js"
import { sseEvents } from "../lib/sse.js"
import { generateResponse, protocolStream } from "../lib/response.js"
import { session, through } from "../lib/websocket.js"

const openai = OpenAI.openai({ apiKey: "test", baseURL: "https://openai.test/v1" })
const xai = XAI.xai({ apiKey: "test", baseURL: "https://xai.test/v1" })
const providers = [
  {
    id: "openai",
    model: openai.model("gpt-5", { api: "responses" }),
    tool: OpenAI.webSearch(),
    supports: OpenAI.supportsWebSearch,
  },
  {
    id: "xai",
    model: xai.model("grok-4.6", { api: "responses" }),
    tool: XAI.webSearch(),
    supports: XAI.supportsWebSearch,
  },
] as const
const local = ToolDefinition.make({
  name: "read",
  description: "Read a file",
  inputSchema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
})

describe("native hosted web search", () => {
  test("uses the native API capability even when both APIs share the same name", () => {
    expect(providers[0].model.api.name).toBe(providers[1].model.api.name)
    for (const provider of providers) {
      expect(provider.supports(provider.model)).toBe(true)
      expect(provider.supports({ ...provider.model, provider: "configured-alias" })).toBe(true)
      expect(provider.tool.name).toBe("web_search")
      expect(provider.tool.native).toEqual({ [provider.id]: { type: "web_search" } })
      expect(provider.tool.inputSchema).toEqual({ type: "object", properties: {}, additionalProperties: false })
    }
    expect(OpenAI.supportsWebSearch(providers[1].model)).toBe(false)
    expect(XAI.supportsWebSearch(providers[0].model)).toBe(false)
    for (const model of [
      openai.model("gpt-5", { api: "chat-completions" }),
      xai.model("grok-4.6", { api: "chat-completions" }),
      Azure.azure({ apiKey: "test", resourceName: "test" }).model("deployment", { api: "responses" }),
      OpenAICompatible.openaiCompatible({
        provider: "openai",
        baseURL: "https://api.openai.com/v1",
      }).model("gpt-5", { api: "responses" }),
      OpenAICompatible.openaiCompatible({ provider: "xai", baseURL: "https://api.x.ai/v1" }).model("grok-4.6", {
        api: "responses",
      }),
    ]) {
      expect(OpenAI.supportsWebSearch(model)).toBe(false)
      expect(XAI.supportsWebSearch(model)).toBe(false)
    }
  })

  for (const provider of providers) {
    describe(provider.id, () => {
      it.effect("lowers typed search and local tools to the HTTP request without losing options", () =>
        Effect.gen(function* () {
          const calls = yield* Ref.make(0)
          yield* generateResponse(
            ai.request({
              model: provider.model,
              prompt: "Search the web",
              tools: [provider.tool, local],
              toolChoice: "auto",
              native: { parallelToolCalls: false },
            }),
          ).pipe(
            Effect.provide(
              dynamicResponse(({ text, respond }) =>
                Effect.gen(function* () {
                  yield* Ref.update(calls, (count) => count + 1)
                  expect(ProviderShared.decodeJson(text)).toMatchObject({
                    tools: [
                      { type: "web_search" },
                      { type: "function", name: "read", parameters: local.inputSchema, strict: false },
                    ],
                    tool_choice: "auto",
                    parallel_tool_calls: false,
                    stream: true,
                  })
                  return respond(sseEvents({ type: "response.completed", response: { id: "resp_1" } }), {
                    headers: { "content-type": "text/event-stream" },
                  })
                }),
              ),
            ),
          )
          expect(yield* Ref.get(calls)).toBe(1)
        }),
      )

      it.effect("preserves named, none and allowed tool choices", () =>
        Effect.gen(function* () {
          const aliased = yield* compileRequest(
            ai.request({
              model: { ...provider.model, provider: "configured-alias" },
              prompt: "Search",
              tools: [provider.tool],
            }),
          )
          expect(aliased.body.tools).toEqual([{ type: "web_search" }])
          for (const choice of ["auto", "none", "required"] as const) {
            const prepared = yield* compileRequest(
              ai.request({ model: provider.model, prompt: "Search", tools: [provider.tool], toolChoice: choice }),
            )
            expect(prepared.body.tools).toEqual([{ type: "web_search" }])
            expect(prepared.body.tool_choice).toBe(choice)
          }
          const named = yield* compileRequest(
            ai.request({
              model: provider.model,
              prompt: "Search",
              tools: [provider.tool],
              toolChoice: { type: "tool", name: "web_search" },
            }),
          )
          expect(named.body.tool_choice).toEqual({ type: "web_search" })
          const namedLocal = yield* compileRequest(
            ai.request({
              model: provider.model,
              prompt: "Read",
              tools: [provider.tool, local],
              toolChoice: { type: "tool", name: "read" },
            }),
          )
          expect(namedLocal.body.tool_choice).toEqual({ type: "function", name: "read" })
          const allowed = yield* compileRequest(
            ai.request({
              model: provider.model,
              prompt: "Search",
              tools: [provider.tool, local],
              native: { allowedTools: { toolNames: ["web_search", "read"], mode: "required" } },
            }),
          )
          expect(allowed.body.tool_choice).toEqual({
            type: "allowed_tools",
            mode: "required",
            tools: [{ type: "web_search" }, { type: "function", name: "read" }],
          })
        }),
      )

      it.effect("combines hosted search with freeform tools and their allowed choices", () =>
        Effect.gen(function* () {
          const custom = ToolDefinition.make({ ...local, freeform: { type: "text" } })
          const prepared = yield* compileRequest(
            ai.request({
              model: { ...provider.model, capabilities: { tools: { freeform: ["text"] } } },
              prompt: "Search then read",
              tools: [provider.tool, custom],
              native: { allowedTools: { toolNames: [provider.tool.name, custom.name], mode: "required" } },
            }),
          )
          expect(prepared.body.tools).toMatchObject([{ type: "web_search" }, { type: "custom", name: "read" }])
          expect(prepared.body.tool_choice).toEqual({
            type: "allowed_tools",
            mode: "required",
            tools: [{ type: "web_search" }, { type: "custom", name: "read" }],
          })
        }),
      )

      it.effect("rejects malformed and mixed-vendor native definitions rather than lowering a local function", () =>
        Effect.gen(function* () {
          for (const native of [
            { [provider.id]: {} },
            { [provider.id]: { type: "x_search" } },
            { [provider.id]: { type: "web_search", unsupported: true } },
            { [provider.id]: null },
            { openai: { type: "web_search" }, xai: { type: "web_search" } },
          ]) {
            const tool = ToolDefinition.make({ name: "web_search", description: "Search", inputSchema: {}, native })
            const error = yield* compileRequest(
              ai.request({ model: provider.model, prompt: "Search", tools: [tool] }),
            ).pipe(Effect.flip)
            expect(error.reason._tag).toBe("InvalidRequest")
          }
        }),
      )

      it.effect("resolves renamed hosted tools through named and allowed choices", () =>
        Effect.gen(function* () {
          const tool = ToolDefinition.make({ ...provider.tool, name: "find_sources" })
          const named = yield* compileRequest(
            ai.request({
              model: provider.model,
              prompt: "Search",
              tools: [local, tool],
              toolChoice: { type: "tool", name: tool.name },
            }),
          )
          expect(named.body.tool_choice).toEqual({ type: "web_search" })
          const allowed = yield* compileRequest(
            ai.request({
              model: provider.model,
              prompt: "Search",
              tools: [local, tool],
              native: { allowedTools: { toolNames: [tool.name, local.name], mode: "required" } },
            }),
          )
          expect(allowed.body.tool_choice).toEqual({
            type: "allowed_tools",
            mode: "required",
            tools: [{ type: "web_search" }, { type: "function", name: "read" }],
          })
        }),
      )

      it.effect("restricts allowed choices to the final tools after declared updates", () =>
        Effect.gen(function* () {
          const added = ToolDefinition.make({ ...local, name: "inspect" })
          const model = { ...provider.model, capabilities: { tools: { updates: ["add", "remove"] as const } } }
          const options = { allowedTools: { toolNames: ["web_search", "read", "inspect"], mode: "required" } }
          const prepared = yield* compileRequest(
            ai.request({
              model,
              tools: [local],
              messages: [Message.user("Read."), Message.tools({ add: [added], remove: [local.name] })],
              native: options,
            }),
          )
          expect(prepared.body.tool_choice).toEqual({
            type: "allowed_tools",
            mode: "required",
            tools: [{ type: "function", name: "inspect" }],
          })
          if (provider.id === "openai") {
            expect(prepared.body.input).toContainEqual(
              expect.objectContaining({
                type: "additional_tools",
                tools: [expect.objectContaining({ name: "inspect" })],
              }),
            )
          } else {
            expect(prepared.body.tools).toContainEqual(expect.objectContaining({ name: "inspect" }))
          }
          const empty = yield* compileRequest(ai.request({ model, prompt: "Reply.", native: options }))
          expect(empty.body.tools).toBeUndefined()
          expect(empty.body.tool_choice).toBeUndefined()
          const namespace = ToolNamespace.make({ type: "namespace", name: "files", tools: [added] })
          const namespaced = yield* compileRequest(
            ai.request({
              model,
              prompt: "Inspect.",
              tools: [namespace],
              native: { allowedTools: { toolNames: ["web_search", "inspect", "files_inspect"] } },
            }),
          )
          expect(namespaced.body.tool_choice).toEqual({
            type: "allowed_tools",
            mode: "auto",
            tools: [{ type: "function", name: provider.id === "openai" ? "inspect" : "files_inspect" }],
          })
        }),
      )

      it.effect("retains a hosted search error before a failed response terminates the stream", () =>
        Effect.gen(function* () {
          const events = yield* Ref.make<StreamEvent[]>([])
          const error = { code: "search_failed", message: "Search unavailable" }
          const failure = yield* protocolStream(
            ai.request({ model: provider.model, prompt: "Search", tools: [provider.tool] }),
          ).pipe(
            Stream.runForEach((event) => Ref.update(events, (values) => [...values, event])),
            Effect.provide(
              fixedResponse(
                sseEvents(
                  {
                    type: "response.output_item.done",
                    item: { type: "web_search_call", id: "ws_failed", status: "failed", error },
                  },
                  {
                    type: "response.failed",
                    response: { id: "resp_failed", error: { code: "server_error", message: "Unavailable" } },
                  },
                ),
              ),
            ),
            Effect.flip,
          )
          const received = yield* Ref.get(events)
          expect(received.filter((event) => event.type === "tool-result")).toMatchObject([
            { id: "ws_failed", providerExecuted: true, result: { type: "error", value: error } },
          ])
          expect(received.filter((event) => event.type === "finish")).toEqual([])
          expect(failure.reason).toMatchObject({ _tag: "Provider", problem: "internal" })
        }),
      )

      it.effect("parses hosted call/result events and replays them once without a local executor", () =>
        Effect.gen(function* () {
          const item = {
            type: "web_search_call",
            id: "ws_1",
            status: "completed",
            action: { type: "search", query: "news" },
          }
          const response = yield* generateResponse(
            ai.request({ model: provider.model, prompt: "Search", tools: [provider.tool] }),
          ).pipe(
            Effect.provide(
              fixedResponse(
                sseEvents(
                  { type: "response.output_item.done", item },
                  { type: "response.completed", response: { id: "resp_1" } },
                ),
              ),
            ),
          )
          expect(response.events.filter((event) => event.type === "tool-call")).toMatchObject([
            {
              name: "web_search",
              id: "ws_1",
              input: item.action,
              providerExecuted: true,
              native: { [provider.id]: { itemId: "ws_1" } },
            },
          ])
          expect(response.events.filter((event) => event.type === "tool-result")).toMatchObject([
            {
              name: "web_search",
              id: "ws_1",
              result: { type: "json", value: item },
              providerExecuted: true,
            },
          ])
          const replay = yield* compileRequest(
            ai.request({ model: provider.model, messages: [response.message], tools: [provider.tool] }),
          )
          expect(replay.body.input).toEqual([item])
          expect(replay.body.tools).toEqual([{ type: "web_search" }])
        }),
      )

      for (const store of [true, false]) {
        it.effect(`keeps hosted search on WebSocket requests and continuations (store=${store})`, () =>
          Effect.gen(function* () {
            const checkpoint = yield* Ref.make<ChannelCheckpoint | undefined>(undefined)
            const run = (messages: Message[]) =>
              generateResponse(
                ai.request({
                  model: provider.model,
                  messages,
                  tools: [provider.tool, local],
                  native: { store },
                }),
                { webSocket: session },
              ).pipe(
                Effect.provideContext(
                  through({
                    execute: (exchange) =>
                      Effect.gen(function* () {
                        const previous = yield* Ref.get(checkpoint)
                        const create = yield* exchange.driver.create(previous)
                        const body = ProviderShared.decodeJson(create.message)
                        expect(body).toMatchObject({
                          type: "response.create",
                          tools: [{ type: "web_search" }, { type: "function", name: "read" }],
                        })
                        if (!ProviderShared.isRecord(body)) throw new Error("Expected a request object")
                        expect(body.stream).toBeUndefined()
                        expect(create.mode).toBe(
                          previous && (provider.id === "openai" || store) ? "incremental" : "full",
                        )
                        if (create.mode === "incremental") expect(body.previous_response_id).toBe("resp_1")
                        const id = previous ? "resp_2" : "resp_1"
                        const frames = [
                          ProviderShared.encodeJson({ type: "response.created", response: { id } }),
                          ProviderShared.encodeJson({ type: "response.completed", response: { id } }),
                        ]
                        yield* exchange.driver.observe(create, frames[0]!)
                        const observation = yield* exchange.driver.observe(create, frames[1]!)
                        if (observation.type !== "completed" || !observation.checkpoint)
                          throw new Error("Expected checkpoint")
                        yield* Ref.set(checkpoint, observation.checkpoint)
                        return { frames: Stream.fromIterable(frames), complete: Effect.void }
                      }),
                  }),
                ),
                Effect.provide(dynamicResponse(() => Effect.die("Unexpected HTTP fallback"))),
              )
            yield* run([Message.user("First")])
            yield* run([Message.user("First"), Message.user("Second")])
          }),
        )
      }
    })
  }

  for (const [name, model] of [
    ["OpenAI", openai.model("gpt-5", { api: "chat-completions" })],
    ["xAI", xai.model("grok-4.6", { api: "chat-completions" })],
  ] as const) {
    it.effect(`${name} Chat preserves function tools and rejects other unsupported native definitions`, () =>
      Effect.gen(function* () {
        const prepared = yield* compileRequest(
          ai.request({
            model,
            prompt: "Read",
            tools: [local],
            toolChoice: { type: "tool", name: "read" },
            native: { reasoningEffort: "low" },
          }),
        )
        expect(prepared.body.tools).toMatchObject([
          {
            type: "function",
            function: { name: "read", parameters: local.inputSchema },
          },
        ])
        expect(prepared.body.tool_choice).toEqual({ type: "function", function: { name: "read" } })
        expect(prepared.body.reasoning_effort).toBe("low")
        for (const native of [{}, { openai: { type: "image_generation" } }, { xai: { type: "x_search" } }]) {
          const tool = ToolDefinition.make({
            name: "native",
            description: "Unsupported native tool",
            inputSchema: {},
            native,
          })
          const error = yield* compileRequest(ai.request({ model, prompt: "Search", tools: [tool] })).pipe(Effect.flip)
          expect(error.reason._tag).toBe("InvalidRequest")
        }
      }),
    )
  }

  for (const [name, model, tool] of [
    ["xAI tool on OpenAI", providers[0].model, XAI.webSearch()],
    ["OpenAI tool on xAI", providers[1].model, OpenAI.webSearch()],
    ["OpenAI Chat", openai.model("gpt-5", { api: "chat-completions" }), OpenAI.webSearch()],
    ["xAI Chat", xai.model("grok-4.6", { api: "chat-completions" }), XAI.webSearch()],
    [
      "Azure Responses",
      Azure.azure({ apiKey: "test", resourceName: "test" }).model("deployment", { api: "responses" }),
      OpenAI.webSearch(),
    ],
    [
      "OpenAI-compatible Responses",
      OpenAICompatible.openaiCompatible({
        apiKey: "test",
        provider: "openai",
        baseURL: "https://api.openai.com/v1",
      }).model("gpt-5", { api: "responses" }),
      OpenAI.webSearch(),
    ],
    [
      "xAI-compatible Responses",
      OpenAICompatible.openaiCompatible({
        apiKey: "test",
        provider: "xai",
        baseURL: "https://api.x.ai/v1",
      }).model("grok-4.6", { api: "responses" }),
      XAI.webSearch(),
    ],
  ] as const) {
    it.effect(`rejects hosted search: ${name}`, () =>
      Effect.gen(function* () {
        const outcome = yield* compileRequest(ai.request({ model, prompt: "Search", tools: [tool] })).pipe(
          Effect.match({ onFailure: (error) => error.reason._tag, onSuccess: () => "UnexpectedSuccess" }),
        )
        expect(outcome).toBe("InvalidRequest")
      }),
    )
  }
})
