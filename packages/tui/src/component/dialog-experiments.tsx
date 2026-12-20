import { createMemo, createSignal } from "solid-js"
import type { ConfigFlag } from "@opencode/schema/config/flag"
import { useConfig, useNewDesigns } from "../config"
import { flagEnabled, flagState } from "../config/flag"
import { useTuiApp } from "../context/runtime"
import { DIALOG_LIST_INSET } from "../ui/dialog"
import { DialogSelect } from "../ui/dialog-select"
import { useTheme } from "../context/theme"
import { useToast } from "../ui/toast"
import { useI18n } from "../context/i18n"
import type { Key } from "../i18n"

type Experiment = {
  id: string
  title: Key
  description: Key
  /** Whether the experiment is on when the config does not set it. */
  default?: boolean
  /**
   * The feature flag the entry switches, whose id is its key in the TUI config. A flag is on by default in local and
   * dev builds, so the entry shows its resolved value rather than only the config's.
   */
  flag?: ConfigFlag.Key
}

// In-flight features anyone can opt into. Each entry is temporary: an
// experiment either graduates (delete the entry, make the behavior
// unconditional) or dies (delete the entry and the branch it gated).
export const experiments: Experiment[] = [
  {
    id: "new-designs",
    title: "main.experiments.newDesigns",
    description: "main.experiments.newDesignsDescription",
    default: true,
  },
  {
    id: "client-mcp",
    title: "main.experiments.tuiTools",
    description: "main.experiments.tuiToolsDescription",
  },
  {
    id: "session-find",
    title: "session.find",
    description: "session.find.description",
  },
  {
    id: "compaction_fold",
    title: "main.experiment.fold",
    description: "main.experiment.foldDetail",
  },
  {
    id: "terminal-results",
    title: "main.experiment.results",
    description: "main.experiment.resultsDetail",
  },
  {
    id: "rich_media",
    title: "main.experiments.richMedia",
    description: "main.experiments.richMediaDescription",
    flag: "rich_media",
  },
]

export function DialogExperiments() {
  const { t } = useI18n()
  const config = useConfig()
  const app = useTuiApp()
  const newDesigns = useNewDesigns()
  const theme = useTheme()
  const toast = useToast()
  const [selected, setSelected] = createSignal<Experiment>()
  const [saving, setSaving] = createSignal(false)

  const enabled = (experiment: Experiment) =>
    experiment.flag
      ? flagEnabled(experiment.flag, config.data.experimental, app.channel)
      : (config.data.experimental?.[experiment.id] ?? experiment.default ?? false) === true

  const options = createMemo(() =>
    experiments.map((experiment) => ({
      title: t(experiment.title),
      searchText: t(experiment.description),
      footer: enabled(experiment) ? t("main.value.on") : t("main.value.off"),
      value: experiment,
    })),
  )

  // All experiments are booleans, so either direction toggles.
  async function change(experiment = selected()) {
    if (saving()) return
    if (!experiment) return
    if (experiment.flag && flagState(experiment.flag, config.data.experimental, app.channel).source === "env")
      return toast.show({
        message: t("main.experiments.envLocked", { title: t(experiment.title) }),
        variant: "warning",
      })
    const next = !enabled(experiment)
    setSaving(true)
    await config
      .update((draft) => {
        draft.experimental ??= {}
        draft.experimental[experiment.id] = next
      })
      .catch(toast.error)
      .finally(() => setSaving(false))
  }

  return (
    <DialogSelect
      title={t("main.experiments")}
      options={options()}
      renderFilter={experiments.length > 0}
      onMove={(option) => setSelected(option.value)}
      onSelect={(option) => void change(option.value)}
      emptyView={
        <box paddingLeft={DIALOG_LIST_INSET} paddingRight={DIALOG_LIST_INSET}>
          <text fg={theme.text.muted}>{t("main.experiments.empty")}</text>
        </box>
      }
      footerHints={experiments.length > 0 && !newDesigns() ? [{ title: t("main.change"), label: "←/→" }] : []}
      bindings={
        experiments.length > 0
          ? [
              {
                bind: "left",
                title: t("main.value.previous"),
                group: t("main.experiments"),
                run: () => void change(),
              },
              {
                bind: "right",
                title: t("main.value.next"),
                group: t("main.experiments"),
                run: () => void change(),
              },
            ]
          : []
      }
    />
  )
}
