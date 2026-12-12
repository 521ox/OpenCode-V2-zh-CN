import { TextAttributes, type ScrollBoxRenderable } from "@opentui/core"
import { useTerminalDimensions } from "../util/terminal-dimensions"
import { isShellNotFoundError, type LocationRef, type ShellInfo } from "@opencode/client"
import { createContext, createEffect, createMemo, createSignal, onCleanup, Show, untrack, useContext } from "solid-js"
import stripAnsi from "strip-ansi"
import { TextBoundary } from "@opencode/util/text-boundary"
import { useNewDesigns } from "../config"
import { useClient } from "../context/client"
import { useClipboard } from "../context/clipboard"
import { Keymap } from "../context/keymap"
import { useTheme } from "../context/theme"
import { DialogFooter, DialogHeader, DialogLayout, useDialog } from "../ui/dialog"
import { useI18n } from "../context/i18n"
import { type Key } from "../i18n"
import { useToast } from "../ui/toast"

const PAGE_BYTES = 64 * 1024

export const ShellOutputPollInterval = createContext(1_000)

export function DialogShellOutput(props: { shell: ShellInfo; location: LocationRef }) {
  const { t } = useI18n()
  const pollInterval = useContext(ShellOutputPollInterval)
  const client = useClient()
  const dialog = useDialog()
  const theme = useTheme().surface("dialog")
  const dimensions = useTerminalDimensions()
  const clipboard = useClipboard()
  const toast = useToast()
  const newDesigns = useNewDesigns()
  const [copied, setCopied] = createSignal<"command" | "output">()
  const [info, setInfo] = createSignal(props.shell)
  const [output, setOutput] = createSignal<string>()
  const [omitted, setOmitted] = createSignal(false)
  const [error, setError] = createSignal<Key | "">("")
  const text = createMemo(() => stripAnsi(output() ?? "").replace(/\r\n?/g, "\n"))
  const height = () => Math.max(3, Math.floor(dimensions().height * 0.6) - 6)
  let scroll: ScrollBoxRenderable | undefined

  dialog.setSize("xlarge")
  dialog.setCentered(true)

  createEffect(() => {
    // The running-shell inventory drops exited commands. Keep this view tied to
    // the opened ID and its original Location, not the list's current selection.
    const id = props.shell.id
    const location = { directory: props.location.directory }
    let cursor: number | undefined
    let disposed = false
    let missing = false
    let timer: ReturnType<typeof setTimeout> | undefined

    const load = async () => {
      if (untrack(info).status === "running") {
        const current = await client.api.shell.get({ id, location })
        if (disposed) return false
        setInfo(current.data)
      }
      if (cursor === undefined) {
        const head = await client.api.shell.output({ id, location, cursor: Number.MAX_SAFE_INTEGER })
        if (disposed) return false
        cursor = Math.max(0, head.data.size - PAGE_BYTES)
        setOmitted(cursor > 0)
      }
      const page = await client.api.shell.output({ id, location, cursor, limit: PAGE_BYTES })
      if (disposed) return false
      const advanced = page.data.cursor > cursor
      cursor = page.data.cursor
      setOutput((previous) => {
        const next = (previous ?? "") + page.data.output
        if (next.length > PAGE_BYTES) setOmitted(true)
        return TextBoundary.tail(next, PAGE_BYTES)
      })
      setError("")
      return advanced && cursor < page.data.size
    }

    const poll = () => {
      void load()
        .catch((cause: unknown) => {
          if (disposed) return
          missing = isShellNotFoundError(cause)
          setError(missing ? "main.shell.missing" : "main.shell.readFailed")
        })
        .then((more) => {
          // Poll only while the viewer is open, including after exit so the final
          // file flush is observed. Never overlap reads or reload earlier pages.
          if (!disposed && !missing) timer = setTimeout(poll, more ? 0 : pollInterval)
        })
    }
    poll()
    onCleanup(() => {
      disposed = true
      clearTimeout(timer)
    })
  })

  const status = () => {
    if (info().status === "running") return t("main.shell.running")
    if (info().status === "timeout") return t("main.shell.timeout")
    if (info().status === "killed") return t("main.shell.killed")
    return info().exit === undefined ? t("main.shell.exited") : t("main.shell.exitCode", { code: info().exit! })
  }

  const copy = (kind: "command" | "output") => {
    const value = kind === "command" ? props.shell.command : text()
    if (!value) return
    void clipboard
      .write(value)
      .then(() => setCopied(kind))
      .catch(toast.error)
  }

  const copyAction = (kind: "command" | "output", key: string) =>
    copied() === kind
      ? { title: t("main.shell.copied"), color: theme.text.feedback.success.base, onTrigger: () => copy(kind) }
      : {
          title: t(kind === "command" ? "main.shell.copyCommand" : "main.shell.copyOutput").toLowerCase(),
          key,
          onTrigger: () => copy(kind),
        }

  Keymap.createLayer(() => ({
    mode: "modal",
    commands: [
      ...(newDesigns()
        ? [
            { bind: "c", title: t("main.shell.copyCommand"), group: "Shell", run: () => copy("command") },
            { bind: "o", title: t("main.shell.copyOutput"), group: "Shell", run: () => copy("output") },
          ]
        : []),
      { bind: "up", title: t("main.shell.up"), group: "Shell", run: () => scroll?.scrollBy(-1) },
      { bind: "down", title: t("main.shell.down"), group: "Shell", run: () => scroll?.scrollBy(1) },
      { bind: "pageup", title: t("main.shell.previous"), group: "Shell", run: () => scroll?.scrollBy(-height()) },
      { bind: "pagedown", title: t("main.shell.next"), group: "Shell", run: () => scroll?.scrollBy(height()) },
      { bind: "home", title: t("main.shell.first"), group: "Shell", run: () => scroll?.scrollTo(0) },
      { bind: "end", title: t("main.shell.followOutput"), group: "Shell", run: () => scroll?.scrollTo(Infinity) },
    ],
  }))

  return (
    <DialogLayout
      header={
        <DialogHeader
          gap={dimensions().width < 60 ? 1 : 2}
          titleView={
            <text fg={theme.text.base} attributes={TextAttributes.BOLD} flexGrow={1}>
              {t("main.shell.output")}
            </text>
          }
        >
          <text fg={theme.text.muted}>{status()}</text>
        </DialogHeader>
      }
      footer={{
        actions: {
          primary: [
            { title: t("main.shell.follow"), key: "end", onTrigger: () => scroll?.scrollTo(Infinity) },
            copyAction("command", "c"),
            copyAction("output", "o"),
          ],
        },
      }}
      legacyFooter={
        <DialogFooter
          actions={{
            secondary: [
              { title: t("main.scroll"), key: "↑/↓" },
              { title: t("main.shell.follow"), key: "end" },
              { title: t("main.back"), key: "esc" },
            ],
          }}
        />
      }
    >
      <box gap={1}>
        <text fg={theme.text.muted} maxHeight={3} wrapMode="word">
          {props.shell.command}
        </text>
        <Show when={omitted()}>
          <text fg={theme.text.muted}>{t("main.shell.omitted")}</text>
        </Show>
        <scrollbox
          id="shell-output-scroll"
          ref={(value: ScrollBoxRenderable) => (scroll = value)}
          height={height()}
          stickyScroll
          stickyStart="bottom"
          scrollbarOptions={{ visible: false }}
        >
          <text fg={theme.text.base} wrapMode="word">
            {text() || (output() === undefined ? t("main.shell.loading") : t("main.shell.empty"))}
          </text>
        </scrollbox>
        <Show when={error() || undefined}>{(key) => <text fg={theme.text.feedback.error.base}>{t(key())}</text>}</Show>
      </box>
    </DialogLayout>
  )
}
