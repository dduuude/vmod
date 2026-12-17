import { useEffect, useRef, useState, type JSX } from 'react'
import { compareModVersions } from '@shared/modUpdates'
import { compatibilityWarning } from '@shared/modCompatibility'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'motion/react'
import {
  BUILD,
  missingRequirement,
  MODS,
  modsOn,
  optionOn,
  switchedOn,
  type ModDef,
  type ModSwitches
} from '@shared/mods'
import { isBuiltInRow, sessionRow, type ModSessionEntry } from '@shared/modSession'
import { ConfirmModal } from '../components/ConfirmModal'
import { useModalShell } from '../components/useModalShell'
import { TitleTab } from '../components/TitleTab'
import { modDetail, optionControl, optionPreview } from '../mods/hooks'
import { SlotBoundary } from '../mods/ModSlot'
import { ModAction, ModRowError, ModVersionUnavailable, ModsInstallQuestion, ModsProgress, ModsSources } from './ModsInstallPanels'
import { ModsBrowse, type BrowseSelection } from './ModsBrowse'
import { ModsRestartOffer } from './ModsRestartOffer'
import { useModInstallerPanel } from './useModInstallerPanel'
import { ModsAuthorsFold } from './ModsAuthorsFold'
import { notRunningLine, useModSessionStore } from '../stores/modSessionStore'
import { useModsStore } from '../stores/modsStore'
import { useUiStore } from '../stores/uiStore'
import { openModMigration, useModMigrationStore } from '../stores/modMigrationStore'
import { gestures, lift, press, panelUnderTab, veilIn } from './motion'
import '../vu_styles/Mods.css'

/** What a mod's row says of it, and the colour that goes with the word. */
type Standing = 'on' | 'off' | 'needs'

function standingOf(switches: ModSwitches, mod: ModDef, running: boolean): { kind: Standing; text: string } {
  if (!running) return { kind: 'needs', text: 'not running' }
  if (!switchedOn(switches, mod.id)) return { kind: 'off', text: 'off' }
  const missing = missingRequirement(switches, mod.id)
  // A mod that needs something this build lacks names itself; there is nothing else to name.
  if (missing) return { kind: 'needs', text: missing.id === mod.id ? 'unavailable' : `needs ${missing.name}` }
  return { kind: 'on', text: 'on' }
}

/** When a mod's switch takes effect, in the two words the legend explains. */
function scopeWords(mod: ModDef): string {
  return mod.scope === 'playthrough' ? 'per playthrough' : 'any time'
}

/** Where a mod came from, in a word for its tag. */
function originWords(session: ModSessionEntry | undefined): string {
  // A built-in with a main entry has a session row too.
  if (!session || isBuiltInRow(session)) return 'part of this build'
  return session.dev ? 'developer folder' : 'installed folder'
}

/** The folder's own name, which is what a row has room for. */
function folderName(folder: string): string {
  return folder.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? folder
}

interface SwitchProps {
  id: string
  label: string
  on: boolean
  disabled?: boolean
  onChange: (on: boolean) => void
}

/** A yes-or-no switch: a real button that says which way it stands. */
function Switch({ id, label, on, disabled = false, onChange }: SwitchProps): JSX.Element {
  return (
    <button
      id={id}
      className="vu-mods-switch"
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
    >
      <span className="vu-mods-switch-track">
        <span className="vu-mods-switch-knob" />
      </span>
    </button>
  )
}

export interface ModsModalProps {
  /** Drawn by whatever opened this — a portal inherits neither palette nor state rules. */
  theme: 'day' | 'night'
  /** Given by a screen that holds this itself, a game or a break; absent on the Main Menu. */
  onClose?: () => void
  /** Opened over a game in progress, which a per-playthrough switch does not reach. */
  inGame?: boolean
  /**
   * Asked before a change is made: what it would do to the screen underneath right now, where
   * that is something he could not take back. Null, or absent, and the change is simply made.
   */
  warn?: (change: ModChange) => ModWarning | null
}

/** One switch about to move: a mod's own where `optionId` is null, else one of its options. */
export interface ModChange {
  modId: string
  optionId: string | null
  on: boolean
}

/** What he is asked before a change that costs something at once. */
export interface ModWarning {
  title: string
  message: string
  confirmText: string
}

/**
 * The list of the community mods in this build: which are on, who wrote each, and each one's
 * own options. Every change is written as it is made. Opened from the Main Menu, and from the
 * menu of a game or a break.
 */
export function ModsModal({ theme, onClose, inGame = false, warn }: ModsModalProps): JSX.Element | null {
  const closeModal = useUiStore((s) => s.closeModal)
  const panel = useModInstallerPanel(inGame || useUiStore.getState().view === 'game')
  const [tab, setTab] = useState<'Installed' | 'Browse' | 'Sources'>('Installed')
  const [browseMod, setBrowseMod] = useState<BrowseSelection | null>(null)
  const tabs = ['Installed', 'Browse', 'Sources'] as const
  const close = (): void => {
    if (panel.busy) return
    if (onClose) onClose()
    else closeModal('mods')
  }
  const [asking, setAsking] = useState<{ change: ModChange; warning: ModWarning } | null>(null)
  const migration = useModMigrationStore((state) => state.offer)
  const migrating = useModMigrationStore((state) => state.open)
  // The offer installs on its own panel: once it closes, this screen reads the disk again.
  const wasMigrating = useRef(migrating)
  useEffect(() => {
    if (wasMigrating.current && !migrating) void panel.reread().catch(() => {})
    wasMigrating.current = migrating
  }, [migrating])
  const migrationNames = panel.desktop && !inGame && useUiStore.getState().view !== 'game'
    ? (migration?.rows ?? []).filter((row) => !Object.hasOwn(panel.pending?.current ?? {}, row.id)).map((row) => row.name)
    : []

  /** Makes a change, or asks first where the screen underneath says it costs something. */
  function request(change: ModChange): void {
    const existing = warn?.(change) ?? null
    const mod = MODS.find((entry) => entry.id === change.modId)
    const compatibility = change.on && change.optionId === null && mod
      ? compatibilityWarning(mod, __APP_VERSION__) : null
    const warning = compatibility
      ? { title: 'Compatibility unconfirmed', message: [compatibility, existing?.message].filter(Boolean).join('\n\n'), confirmText: existing?.confirmText ?? 'Enable anyway' }
      : existing
    if (warning) setAsking({ change, warning })
    else apply(change)
  }

  function apply(change: ModChange): void {
    if (change.optionId === null) void setMod(change.modId, change.on)
    else void setOption(change.modId, change.optionId, change.on)
  }
  const switches = useModsStore((s) => s.switches)
  const setMod = useModsStore((s) => s.setMod)
  const setOption = useModsStore((s) => s.setOption)
  const table = useModSessionStore((s) => s.table)
  const shiftStart = useModSessionStore((s) => s.shiftStart)
  const running = useModSessionStore((s) => s.running)
  const dataNotes = useModSessionStore((s) => s.dataNotes)
  // A library has no switch and no row; the mods that need it name it on theirs.
  const priority = new Set(panel.updates.filter(({ mod, offer }) => offer && mod.status === 'needs-update').map(({ mod }) => mod.id))
  const listed = MODS.filter((mod) => !mod.library)
    .sort((a, b) => Number(priority.has(b.id)) - Number(priority.has(a.id)))
  // A folder whose manifest could not be read has no entry in the list: it gets a row of its own, by folder.
  const unreadable = table.mods.filter((mod) => mod.def === null)
  const sessionOf = (id: string): ModSessionEntry | undefined => sessionRow(table, id)
  const [selectedId, setSelectedId] = useState(listed[0]?.id ?? null)

  const { host, overlayProps } = useModalShell(() => {
    if (tab === 'Browse' && browseMod) setBrowseMod(null)
    else close()
  })
  if (!host) return null

  const selected = listed.find((mod) => mod.id === selectedId) ?? null
  const selectedSession = selected ? sessionOf(selected.id) : undefined
  const missing = selected ? missingRequirement(switches, selected.id) : null
  const count = modsOn(switches, listed).length
  // A mod's own page, where one of the mods that are on has one for it.
  const Detail = selected ? modDetail(selected) : undefined

  return createPortal(
    <motion.div
      className="vu-veil"
      data-theme={theme}
      variants={veilIn}
      initial="hidden"
      animate="shown"
      exit="gone"
      {...overlayProps}
    >
      <motion.div
        id="mods-modal"
        className="vu-sheet vu-mods vu-paper"
        role="dialog"
        aria-modal="true"
        aria-label="Mods"
        variants={panelUnderTab}
      >
        <TitleTab>Mods</TitleTab>

        <header className="vu-mods-head">
          <div>
            <h2 className="vu-mods-build">{BUILD.name}</h2>
            <p className="vu-mods-about">
              version {BUILD.version} · unofficial community mods · not made or supported by Venus
              Dev
            </p>
          </div>
          <span id="mods-count" className="vu-mods-count">
            {count} of {listed.length} on
          </span>
        </header>

        {panel.desktop && <>
          <ModsRestartOffer panel={panel} />
          <nav className="vu-mods-tabs" role="tablist" aria-label="Mods" onKeyDown={(event) => {
            const index = tabs.indexOf(tab)
            const next = event.key === 'ArrowRight' ? tabs[(index + 1) % tabs.length]
              : event.key === 'ArrowLeft' ? tabs[(index + tabs.length - 1) % tabs.length]
              : event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs[tabs.length - 1] : undefined
            if (next) {
              event.preventDefault()
              setTab(next)
              document.getElementById(`mods-tab-${next.toLowerCase()}`)?.focus()
            }
          }}>
            {tabs.map((one) => <motion.button id={`mods-tab-${one.toLowerCase()}`} key={one} role="tab"
              aria-selected={one === tab} aria-controls="mods-tab-panel" tabIndex={one === tab ? 0 : -1}
              className="vu-btn vu-btn--quiet" type="button" {...gestures(false, lift, press)}
              onClick={() => setTab(one)}>{one}</motion.button>)}
          </nav>
          <ModRowError panel={panel} id="screen" />
          <ModRowError panel={panel} id="updates" />
        </>}

        {panel.desktop && <div className="vu-mods-tab-panel" id={tab === 'Browse' ? 'mods-tab-panel' : undefined}
          role="tabpanel" aria-labelledby="mods-tab-browse" hidden={tab !== 'Browse'}>
          <ModsBrowse panel={panel} active={tab === 'Browse'} selectedId={browseMod} setSelectedId={setBrowseMod} />
        </div>}
        {panel.desktop && tab === 'Sources' && <div className="vu-mods-tab-panel" id="mods-tab-panel" role="tabpanel" aria-labelledby="mods-tab-sources">
          <ModsSources panel={panel} authors={<ModsAuthorsFold onChanged={panel.reread} />} trustSwitch={<Switch
            id="mods-allow-main" label="Allow unreviewed main code" on={panel.allowMain} disabled={Boolean(panel.busy)} onChange={panel.setTrust} />} />
        </div>}

        {tab === 'Installed' && <div className="vu-mods-tab-panel" id="mods-tab-panel" role={panel.desktop ? 'tabpanel' : undefined}
          aria-labelledby={panel.desktop ? 'mods-tab-installed' : undefined}>

        {migrationNames.length > 0 && <section id="mods-migrate-banner" className="vu-mods-restart" aria-label="Bring your mods across">
          <div>
            <strong>Bring your mods across</strong>
            <p>{migrationNames.join(' and ')} {migrationNames.length === 1 ? 'is' : 'are'} no longer part of this build.</p>
          </div>
          <div className="vu-mods-actions">
            <ModAction id="mods-migrate-review" disabled={Boolean(panel.busy)} onClick={openModMigration}>Review</ModAction>
          </div>
        </section>}

        {panel.desktop && panel.downloads.length > 0 && <div className="vu-mods-actions">
          <ModAction id="mods-update-all" disabled={Boolean(panel.busy)} onClick={panel.updateAll}>Update all</ModAction>
          <ModsProgress panel={panel} operation="updates" />
        </div>}

        <div className="vu-mods-panes">
          {listed.length === 0 && unreadable.length === 0 && (
            <p id="mods-none" className="vu-mods-blurb">
              This build carries no mods yet. It is the game as released, with this screen ready
              for them.
            </p>
          )}
          <ul className="vu-mods-list">
            {listed.map((mod) => {
              const session = sessionOf(mod.id)
              const isRunning = running(mod.id)
              const standing = standingOf(switches, mod, isRunning)
              const install = panel.installed.find((entry) => entry.id === mod.id)
              const update = panel.updates.find((entry) => entry.mod.id === mod.id)
              const offer = update?.offer
              const unavailable = update?.unavailable
              const pending = panel.parts.some((entry) => entry.id === mod.id)
              const previous = !isRunning && !shiftStart && !table.safeStart && install?.otherVersions.find((version) => compareModVersions(version, mod.version) < 0)
              const libraries = mod.requires?.filter((id) => MODS.find((entry) => entry.id === id)?.library) ?? []
              return (
                <li key={mod.id} className="vu-mods-row" data-selected={mod.id === selectedId}>
                  <button
                    id={`mods-pick-${mod.id}`}
                    className="vu-mods-pick"
                    type="button"
                    aria-pressed={mod.id === selectedId}
                    onClick={() => setSelectedId(mod.id)}
                  >
                    <span className="vu-mods-name">{mod.name}</span>
                    <span className="vu-mods-meta">
                      {mod.author} · {scopeWords(mod)}
                      {panel.desktop ? ` · ${mod.version}` : ''}
                      {panel.desktop ? ` · ${install?.approved ? 'approved' : install?.source ? `from ${install.source}` : originWords(session)}` : ''}
                      {session?.dev ? ` · from folder ${folderName(session.folder)}` : ''}
                    </span>
                    {session && !isRunning && (
                      <span className="vu-mods-row-line" data-kind="needs">
                        Not running this session: {notRunningLine(session, table, shiftStart)}
                      </span>
                    )}
                    {session && isRunning && session.warnings.length > 0 && (
                      <span className="vu-mods-row-line">{session.warnings.join(' · ')}</span>
                    )}
                    {libraries.length > 0 && <span className="vu-mods-row-line">Uses {libraries.map(panel.nameOf).join(', ')}</span>}
                    {install?.withdrawn && <span className="vu-mods-row-line" data-kind="needs">Withdrawn · {install.withdrawn}</span>}
                    {install?.origin === 'installed' && !install.source && !install.approved && !install.listedSource &&
                      <span className="vu-mods-row-line">Updates are unavailable because this mod's source is unknown.</span>}
                    {unavailable?.problem && <ModVersionUnavailable version={unavailable.version} problem={unavailable.problem} />}
                    {dataNotes[mod.id] && <span className="vu-mods-row-line">{dataNotes[mod.id]}</span>}
                  </button>
                  <span className="vu-mods-standing" data-kind={standing.kind}>
                    {standing.text}
                  </span>
                  <Switch
                    id={`mods-switch-${mod.id}`}
                    label={`${mod.name}, ${standing.text}`}
                    on={switchedOn(switches, mod.id)}
                    disabled={!isRunning}
                    onChange={(on) => {
                      setSelectedId(mod.id)
                      request({ modId: mod.id, optionId: null, on })
                    }}
                  />
                  {panel.desktop && (install?.origin === 'installed' || pending || panel.error?.key === mod.id) && <div className="vu-mods-row-actions">
                    <div className="vu-mods-actions">
                      {pending ? <ModAction disabled={Boolean(panel.busy)} onClick={() => panel.undo(mod.id)}>Undo</ModAction> : <>
                        {offer && <ModAction disabled={Boolean(panel.busy)} onClick={() =>
                          install?.otherVersions.includes(offer.release.version)
                            ? panel.goBack(mod.id, offer.release.version)
                            : panel.plan({
                              kind: 'install', mods: { [mod.id]: { version: offer.release.version, source: offer.source.url } }
                            }, mod.id)}>Update to {offer.release.version}</ModAction>}
                        {previous && <ModAction disabled={Boolean(panel.busy)} onClick={() => panel.goBack(mod.id, previous)}>Go back to {previous}</ModAction>}
                        <ModAction disabled={Boolean(panel.busy)} onClick={() => panel.plan({ kind: 'remove', id: mod.id }, mod.id)}>Remove</ModAction>
                      </>}
                    </div>
                    <ModsProgress panel={panel} operation={mod.id} />
                    <ModRowError panel={panel} id={mod.id} />
                  </div>}
                </li>
              )
            })}
            {unreadable.map((mod) => (
              <li key={`unreadable-${mod.folder}`} className="vu-mods-row" data-kind="unreadable">
                <span className="vu-mods-pick">
                  <span className="vu-mods-name">{folderName(mod.folder)}</span>
                  <span className="vu-mods-meta">{mod.dev ? 'developer folder' : 'installed folder'}</span>
                  <span className="vu-mods-row-line" data-kind="needs">
                    Not running this session: {mod.message}
                  </span>
                </span>
                {panel.desktop && !mod.dev && <div className="vu-mods-row-actions">
                  <div className="vu-mods-actions">
                    {panel.parts.some((entry) => entry.id === mod.id)
                      ? <ModAction disabled={Boolean(panel.busy)} onClick={() => panel.undo(mod.id)}>Undo</ModAction>
                      : <ModAction disabled={Boolean(panel.busy)} onClick={() => panel.plan({ kind: 'remove', id: mod.id }, mod.id)}>Remove</ModAction>}
                  </div>
                  <ModRowError panel={panel} id={mod.id} />
                </div>}
              </li>
            ))}
          </ul>

          {selected && (
            <section className="vu-mods-detail" aria-live="polite">
              <div>
                <h3 className="vu-mods-detail-name">{selected.name}</h3>
                <p className="vu-mods-about">
                  by {selected.author} · version {selected.version}
                </p>
              </div>
              <p className="vu-mods-note">
                Supports Venus University: {selected.game ?? 'not declared'} · running {__APP_VERSION__}
              </p>
              {compatibilityWarning(selected, __APP_VERSION__) && (
                <p className="vu-mods-note" data-kind="needs" role="status">
                  {compatibilityWarning(selected, __APP_VERSION__)}
                </p>
              )}
              <p className="vu-mods-blurb">{selected.blurb}</p>
              <p className="vu-mods-tags">
                <span className="vu-mods-tag">{panel.installed.find((row) => row.id === selected.id)?.approved ? 'approved' : originWords(selectedSession)}</span>
                <span className="vu-mods-tag">{scopeWords(selected)}</span>
                {selectedSession?.manifest && <span className="vu-mods-tag">kit {selectedSession.manifest.kit}</span>}
              </p>
              {selectedSession?.manifest && (
                <p className="vu-mods-about" data-cursor="text">
                  {selectedSession.dev ? selectedSession.folder : selectedSession.manifest.source}
                </p>
              )}
              {selected.offNote && <p className="vu-mods-note">{selected.offNote}</p>}
              {selectedSession && !running(selected.id) && (
                <p className="vu-mods-note" data-kind="needs">
                  Not running this session: {notRunningLine(selectedSession, table, shiftStart)}. Its switch stays
                  where you left it, and what it saved is kept.
                </p>
              )}
              {selectedSession?.warnings.map((warning) => (
                <p key={warning} className="vu-mods-note">
                  {warning}
                </p>
              ))}
              {inGame && selected.scope === 'playthrough' && (
                <p className="vu-mods-note" data-kind="needs">
                  Set when a playthrough starts. A change here leaves the game you are in as it is.
                </p>
              )}
              {missing && missing.id !== selected.id && (
                <p className="vu-mods-note" data-kind="needs">
                  Needs {missing.name}. Switch that on first.
                </p>
              )}

              <hr className="vu-rule" />
              {Detail && (
                <Detail
                  key={selected.id}
                  mod={selected}
                  Switch={Switch}
                  optionOn={(optionId) => optionOn(switches, selected.id, optionId)}
                  setOption={(optionId, on) => request({ modId: selected.id, optionId, on })}
                />
              )}
              {!Detail && <h4 className="vu-mods-label">Options</h4>}
              {Detail ? null : selected.options?.length ? (
                <ul className="vu-mods-options">
                  {selected.options.map((option, index, all) => {
                    if (!option.group) {
                      const Control = optionControl(selected.id, option.id)
                      return (
                        <li key={option.id} className="vu-mods-option">
                          <span className="vu-mods-option-text">
                            <span className="vu-mods-option-label">{option.label}</span>
                            <span className="vu-mods-option-hint">{option.hint}</span>
                            {Control && (
                              <span className="vu-mods-option-control">
                                <SlotBoundary slot="optionControls" modId={selected.id}>
                                  <Control
                                    optionId={option.id}
                                    on={optionOn(switches, selected.id, option.id)}
                                  />
                                </SlotBoundary>
                              </span>
                            )}
                          </span>
                          <Switch
                            id={`mods-option-${selected.id}-${option.id}`}
                            label={option.label}
                            on={optionOn(switches, selected.id, option.id)}
                            onChange={(on) => request({ modId: selected.id, optionId: option.id, on })}
                          />
                        </li>
                      )
                    }
                    // A group is drawn once, where its first option stands, with all of them.
                    if (all.findIndex((o) => o.group === option.group) !== index) return null
                    const group = selected.optionGroups?.find((g) => g.id === option.group)
                    const members = all.filter((o) => o.group === option.group)
                    const Preview = optionPreview(selected.id, option.group)
                    return (
                      <li key={`group-${option.group}`} className="vu-mods-option vu-mods-group">
                        <span className="vu-mods-option-text">
                          <span className="vu-mods-option-label">{group?.label ?? option.group}</span>
                          {group?.hint && <span className="vu-mods-option-hint">{group.hint}</span>}
                        </span>
                        <ul className="vu-mods-group-list">
                          {members.map((member) => (
                            <li key={member.id} className="vu-mods-group-row">
                              <span className="vu-mods-group-label">{member.label}</span>
                              <Switch
                                id={`mods-option-${selected.id}-${member.id}`}
                                label={member.label}
                                on={optionOn(switches, selected.id, member.id)}
                                onChange={(on) =>
                                  request({ modId: selected.id, optionId: member.id, on })
                                }
                              />
                            </li>
                          ))}
                        </ul>
                        {Preview && (
                          <div className="vu-mods-group-preview">
                            <Preview
                              optionId={
                                members.find((member) => optionOn(switches, selected.id, member.id))
                                  ?.id ?? null
                              }
                            />
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ul>
              ) : (
                <p className="vu-mods-option-hint">This mod has no options.</p>
              )}
            </section>
          )}
        </div>

        <div className="vu-mods-legend">
          <p>
            <b>any time</b> · can be switched on or off whenever you like.
          </p>
          <p>
            <b>per playthrough</b> · set when a playthrough starts. A change applies to new
            playthroughs.
          </p>
        </div>

        </div>}

        <div className="vu-foot">
          <motion.button
            id="mods-close"
            className="vu-btn vu-btn--primary vu-paper vu-btn--panel"
            type="button"
            disabled={Boolean(panel.busy)}
            {...gestures(Boolean(panel.busy), lift, press)}
            onClick={close}
          >
            Close
          </motion.button>
        </div>
      </motion.div>

      <AnimatePresence>
        {panel.question && <ModsInstallQuestion key="mods-installer-question" panel={panel} theme={theme} />}
      </AnimatePresence>
      <AnimatePresence>
        {asking && (
          <ConfirmModal
            key="mods-warning"
            id="mods-warning"
            theme={theme}
            title={asking.warning.title}
            message={asking.warning.message}
            confirmText={asking.warning.confirmText}
            cancelText="Cancel"
            onConfirm={() => {
              apply(asking.change)
              setAsking(null)
            }}
            onCancel={() => setAsking(null)}
          />
        )}
      </AnimatePresence>
    </motion.div>,
    host
  )
}
