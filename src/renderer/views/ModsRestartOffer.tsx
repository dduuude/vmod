import { andList } from '@shared/sentences'
import { ModAction, ModRowError } from './ModsInstallPanels'
import type { ModInstallerPanel } from './useModInstallerPanel'

export function ModsRestartOffer({ panel }: { panel: ModInstallerPanel }) {
  if (panel.pendingUnreadable) return <section id="mods-discard-bar" className="vu-mods-restart" aria-label="Mod changes can’t be read">
    <div>
      <strong>Mod changes can’t be read</strong>
      <p>This version of the game can’t read the mod changes waiting for a restart. Discard them to install, update or remove mods here.</p>
      <ModRowError panel={panel} id="pending" />
    </div>
    <div className="vu-mods-actions">
      <ModAction id="mods-discard-pending" disabled={Boolean(panel.busy)} onClick={panel.discardPending} primary>Discard</ModAction>
    </div>
  </section>
  if (!panel.parts.length && !panel.devFoldersChanged) return null
  const verbs = { install: 'install', update: 'update', remove: 'remove', restore: 'go back to' } as const
  const groups = new Map<keyof typeof verbs, string[]>()
  for (const part of panel.parts) {
    if (part.library) continue
    const names = groups.get(part.action) ?? []
    names.push(part.version ? `${part.name} ${part.version}` : part.name)
    groups.set(part.action, names)
  }
  const phrases = Array.from(groups, ([action, names]) => `${verbs[action]} ${andList(names)}`)
  if (panel.devFoldersChanged) phrases.push('apply your mod folder changes')
  const summary = phrases.join(', ')
  const sentence = summary && summary[0].toUpperCase() + summary.slice(1)
  return <section id="mods-restart-bar" className="vu-mods-restart" aria-label="Restart to apply">
    <div>
      <strong>Restart to apply</strong>
      <p>{sentence || 'Apply mod changes'}</p>
      <ModRowError panel={panel} id="pending" />
    </div>
    <div className="vu-mods-actions">
      {panel.parts.length > 0 && <ModAction id="mods-undo-all" disabled={Boolean(panel.busy)} onClick={panel.undoAll}>Undo</ModAction>}
      <ModAction id="mods-restart" disabled={Boolean(panel.busy)} onClick={panel.restart} primary>Restart</ModAction>
    </div>
  </section>
}
