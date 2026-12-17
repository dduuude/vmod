import { useRevisedPhotoUrl } from '../stores/photoRevision'
import { photoUrl } from '../../shared/photoFiles'
import { photoInvoke } from '../stores/photoInvoke'
import { useEffect, useId, useLayoutEffect, useRef, useState, type JSX } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import {
  ConfirmModal,
  gestures,
  lift,
  panelUnderTab,
  press,
  quietLift,
  quietPress,
  TextField,
  TitleTab,
  useModalShell,
  veilIn,
  type ScreenTheme
} from '@vx/modkit/renderer'
import type { Character } from '@vx/modkit/shared'
import { photoGenerationOn } from '../../shared/photoSwitches'
import type {
  ChatPhoto,
  PhotoInfo,
  PhotoLoraChange,
  PhotoOrientation,
  PhotoPrompts,
  PhotoRenderOptions
} from '../../shared/photoTypes'
import { usePhotoSwitches } from '../stores/photoSwitchHooks'
import '../vu_styles/PhotoInfo.css'

interface PhotoInfoProps {
  playthroughId: string
  character: Character
  companions?: readonly Character[]
  photo: ChatPhoto & { file: string }
  onRedraw: (options: PhotoRenderOptions) => void
  redrawing?: boolean
}

/** The corner control opens only the photo's prompt editor. */
export function PhotoInfoButton({ redrawing = false, ...props }: PhotoInfoProps): JSX.Element {
  const [theme, setTheme] = useState<ScreenTheme | null>(null)
  return (
    <>
      {!redrawing && (
        <button
          type="button"
          className="vu-bb-photo-info"
          aria-label="Photo info"
          title="Photo info"
          onPointerDownCapture={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            setTheme(
              event.currentTarget.closest('[data-theme]')?.getAttribute('data-theme') === 'day'
                ? 'day'
                : 'night'
            )
          }}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            focusable="false"
          >
            <circle cx="12" cy="12" r="9" />
            <path d="m11 11 2-.5-2 6h2M13.5 7h.01" />
          </svg>
        </button>
      )}
      <AnimatePresence>
        {theme && (
          <PhotoInfoModal
            key={props.photo.file}
            {...props}
            theme={theme}
            onClose={() => setTheme(null)}
          />
        )}
      </AnimatePresence>
    </>
  )
}

/** A short-lived failure notice shared by every view of the old picture. */
export function PhotoRedrawFailure({ failed, reason }: { failed: boolean; reason?: string }): JSX.Element {
  const still = useReducedMotion() ?? false
  return (
    <AnimatePresence>
      {failed && (
        <motion.span
          className="vu-photo-redraw-failure"
          role="status"
          initial={{ opacity: still ? 1 : 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: still ? 0 : 0.14 }}
        >
          {reason ?? 'Redraw failed. This photo stays.'}
        </motion.span>
      )}
    </AnimatePresence>
  )
}

/** Inspects the exact request and keeps edits local until a redraw is asked for. */
function PhotoInfoModal({
  playthroughId,
  character,
  companions,
  photo,
  onRedraw,
  theme,
  onClose
}: PhotoInfoProps & {
  theme: ScreenTheme
  onClose: () => void
}): JSX.Element | null {
  const revision = useRevisedPhotoUrl(photoUrl(playthroughId, character.charId, photo.file))
  const [info, setInfo] = useState<PhotoInfo | null>(null)
  const [drawnEngine, setDrawnEngine] = useState<'anima' | 'sdxl' | null>(null)
  const [engineNow, setEngineNow] = useState<'anima' | 'sdxl' | null>(null)
  const [losing, setLosing] = useState<{ change: PhotoLoraChange; options: PhotoRenderOptions } | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const photosOn = photoGenerationOn(usePhotoSwitches())
  const id = useId()
  const body = useRef<HTMLDivElement>(null)
  const refitFields = useRef(true)

  const halves = info?.couple === 'ppm'
  // Each half under the name of the person drawn there: the recorded order, or poster then friend.
  const halfPeople = [character, ...(companions ?? [])]
  const halfNames = (info?.people?.length === 2
    ? info.people.map(charId => halfPeople.find(person => person.charId === charId)?.firstName)
    : [character.firstName, companions?.[0]?.firstName]) as [string | undefined, string | undefined]
  const shownCompanions = companions?.filter(person => !info?.people || info.people.includes(person.charId))
  // A scene photo redraws only on the engine that drew it.
  const locked = !!photo.sceneShot && !!engineNow && photo.sceneShot.engine !== engineNow
  const dead = busy || !info || !photosOn || locked
  const engineName = (engine: 'anima' | 'sdxl'): string => (engine === 'anima' ? 'Anima' : 'SDXL')
  // A seed only repeats a picture on the engine that drew it.
  const otherEngine = !!drawnEngine && !!engineNow && drawnEngine !== engineNow
  const seeded = info?.seed !== undefined && !otherEngine
  const send = (options: PhotoRenderOptions): void => {
    onClose()
    onRedraw(options)
  }
  const redraw = (same: boolean, orientation?: PhotoOrientation): void => {
    if (dead || !info) return
    const prompts: PhotoPrompts = {
      positive: info.positive,
      negative: info.negative,
      ...(halves ? { left: info.left ?? '', right: info.right ?? '' } : {})
    }
    const options: PhotoRenderOptions = {
      seed: same && !otherEngine ? info.seed : undefined,
      ...(halves || info.engine || !companions?.length || info.people?.length === 1 ? { prompts } : {}),
      orientation: orientation ?? info.orientation,
      ...(halves ? { couple: 'ppm' as const } : {}),
      ...(info.engine ? { engine: info.engine } : {})
    }
    // Asks first when the redraw would lose the LoRA this picture was drawn with.
    setBusy(true)
    void photoInvoke('loraChange', [playthroughId, character, photo.file, companions ?? []])
      .then((result) => {
        if (result.ok && result.data) setLosing({ change: result.data, options })
        else send(options)
      })
      .catch(() => send(options))
      .finally(() => setBusy(false))
  }
  const turned: PhotoOrientation = info?.orientation === 'wide' ? 'portrait' : 'wide'

  /** Changes the canvas while retaining the prompts currently in the fields. */
  const switchOrientation = (): void => redraw(true, turned)
  const { host, overlayProps, primaryProps } = useModalShell(onClose, 'panel', () =>
    redraw(seeded)
  )
  /** Fits loaded or rewrapped text, preserving a player's taller size while typing. */
  useLayoutEffect(() => {
    const fit = (reset: boolean): void => {
      for (const key of ['positive', 'left', 'right', 'negative']) {
        const area = document.getElementById(`${id}-${key}`)
        if (!(area instanceof HTMLTextAreaElement)) continue
        const style = getComputedStyle(area)
        const border = parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth)
        if (reset) area.style.height = 'auto'
        if (reset || area.scrollHeight > area.clientHeight) {
          const height = area.scrollHeight + border
          area.style.height = `${reset ? height : Math.max(height, area.offsetHeight)}px`
          const overflow = area.scrollHeight - area.clientHeight
          if (overflow > 0) {
            const fittedHeight = parseFloat(area.style.height)
            area.style.height = `${fittedHeight + overflow + 1}px`
          }
        }
      }
    }
    const reset = refitFields.current
    fit(reset)
    refitFields.current = false
    const element = body.current
    if (!element) return
    let width = reset ? -1 : element.clientWidth
    const observer = new ResizeObserver(() => {
      const nextWidth = element.clientWidth
      if (Math.abs(nextWidth - width) < 0.5) return
      width = nextWidth
      fit(true)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [info, host, id])
  useEffect(() => {
    let active = true
    void photoInvoke('info', [
      playthroughId,
      character,
      companions,
      photo.tier,
      photo.scene ?? '',
      photo.file, false, undefined, photo.sceneShot
    ])
      .then((result) => {
        if (!active) return
        if (result.ok) {
          refitFields.current = true
          setInfo(result.data)
          setDrawnEngine(result.data.engine ?? 'sdxl')
        } else setError('Could not read the photo prompt.')
      })
      .catch(() => {
        if (active) setError('Could not read the photo prompt.')
      })
      .finally(() => {
        if (active) setBusy(false)
      })
    void photoInvoke('configuration', [false, false])
      .then((result) => {
        if (active && result.ok) setEngineNow(result.data.engine)
      })
      .catch(() => {})
    return () => {
      active = false
    }
    // Opening captures this picture's recorded request; Rebuild reads the current character props.
  }, [revision, playthroughId, photo.file])

  /** Refills only the draft fields, retaining the seed the sidecar recorded. */
  const rebuild = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const result = await photoInvoke('info', [
        playthroughId,
        character,
        companions,
        photo.tier,
        photo.scene ?? '',
        photo.file,
        true,
        info?.orientation,
        photo.sceneShot
      ])
      if (result.ok) {
        refitFields.current = true
        setInfo(result.data)
      } else setError('Could not rebuild the photo prompt.')
    } catch {
      setError('Could not rebuild the photo prompt.')
    } finally {
      setBusy(false)
    }
  }

  /** Updates one prompt without changing the recorded seed or the photo's scene. */
  const field = (key: keyof PhotoPrompts, label: string, first = false): JSX.Element => (
    <TextField
      id={`${id}-${key}`}
      label={label}
      value={info?.[key] ?? ''}
      multiline
      rows={3}
      autoFocus={first}
      disabled={busy}
      onChange={(value) => setInfo((before) => before && { ...before, [key]: value })}
    />
  )
  if (!host) return null
  return createPortal(
    <motion.div
      className="vu-veil vu-photo-info-veil"
      data-theme={theme}
      variants={veilIn}
      initial="hidden"
      animate="shown"
      exit="gone"
      {...overlayProps}
    >
      <motion.section
        className="vu-photo-info vu-paper"
        role="dialog"
        aria-modal="true"
        aria-label="Photo info"
        aria-busy={busy}
        variants={panelUnderTab}
        {...primaryProps}
      >
        <TitleTab>Photo info</TitleTab>
        <div className="vu-photo-info-body" ref={body}>
          {info ? (
            <>
              <p className="vu-photo-info-meta">
                {drawnEngine && `Drawn with ${engineName(drawnEngine)} · `}
                {!info.recorded && `${info.engine === 'anima' ? 'Anima' : 'SDXL'} prompt · `}
                Seed: {info.seed ?? 'unknown'} · Tier: {info.tier} · LoRA:{' '}
                {info.lora ? `${info.lora.name} @ ${info.lora.weight}` : 'none'}
                {shownCompanions?.length ? ` · With: ${shownCompanions.map(person => person.firstName).join(', ')}` : ''}
              </p>
              {locked && photo.sceneShot && (
                <p className="vu-photo-info-note">
                  Drawn with {engineName(photo.sceneShot.engine)}. Switch to {engineName(photo.sceneShot.engine)} in Configure to redraw it.
                </p>
              )}
              {!locked && otherEngine && drawnEngine && engineNow && info.seed !== undefined && (
                <p className="vu-photo-info-note">
                  Redraws use {engineName(engineNow)} now, so the same seed won’t give this {engineName(drawnEngine)} picture back.
                </p>
              )}
              {!info.recorded && (
                <p className="vu-photo-info-note">
                  This prompt was rebuilt from the character’s current tags and settings.
                </p>
              )}
              <motion.button
                type="button"
                className="vu-btn vu-btn--quiet vu-photo-info-rebuild"
                disabled={busy}
                {...gestures(busy, quietLift, quietPress)}
                onClick={() => void rebuild()}
              >
                Rebuild
              </motion.button>
              {field('positive', halves ? 'Scene' : info.engine ? 'Prompt' : 'Positive', true)}
              {halves && halfNames[0] && field('left', halfNames[0])}
              {halves && halfNames[1] && field('right', halfNames[1])}
              {field('negative', 'Negative')}
            </>
          ) : (
            <p className="vu-photo-info-note">
              {busy ? 'Reading the photo prompt…' : 'The photo prompt could not be read.'}
            </p>
          )}
        </div>
        <div className="vu-foot-stack">
          <p className="vu-form-status" role="status">
            {(error || !photosOn) && (
              <>
                <span className="vu-form-dot vu-form-dot--warn" />
                {error || 'Photo generation is switched off.'}
              </>
            )}
          </p>
          <div className="vu-foot">
            <motion.button
              type="button"
              className="vu-btn vu-btn--quiet"
              {...gestures(false, quietLift, quietPress)}
              onClick={onClose}
            >
              Close
            </motion.button>
            {info && (
              <motion.button
                type="button"
                disabled={dead}
                className="vu-btn vu-btn--quiet"
                {...gestures(dead, quietLift, quietPress)}
                onClick={() => {
                  void switchOrientation()
                }}
              >
                {turned === 'wide' ? 'Switch to wide' : 'Switch to portrait'}
              </motion.button>
            )}
            <motion.button
              type="button"
              disabled={dead}
              className={
                !seeded
                  ? 'vu-btn vu-btn--primary vu-btn--panel vu-paper'
                  : 'vu-btn vu-btn--quiet'
              }
              {...gestures(
                dead,
                !seeded ? lift : quietLift,
                !seeded ? press : quietPress
              )}
              onClick={() => redraw(false)}
            >
              Redraw with new seed
            </motion.button>
            {seeded && (
              <motion.button
                type="button"
                disabled={dead}
                className="vu-btn vu-btn--primary vu-btn--panel vu-paper"
                {...gestures(dead, lift, press)}
                onClick={() => redraw(true)}
              >
                Redraw with same seed
              </motion.button>
            )}
          </div>
        </div>
      </motion.section>
      <AnimatePresence>
        {losing && (
          <ConfirmModal
            key="photo-lora-change"
            id="photo-lora-change"
            theme={theme}
            title={losing.change.missing ? 'Redraw without its LoRA?' : 'Redraw with another LoRA?'}
            message={[
              losing.change.unused
                ? `${losing.change.drawn} isn’t in models/loras anymore, so the ${engineName(losing.change.engine)} redraw won’t use a LoRA.`
                : losing.change.missing
                ? `This picture was drawn with ${losing.change.drawn}, which isn’t in models/loras anymore. The ${engineName(losing.change.engine)} redraw won’t use a LoRA.`
                : `This picture was drawn with ${losing.change.drawn}. An ${engineName(losing.change.engine)} redraw now uses ${losing.change.now ?? 'no LoRA'}.`,
              'The redraw replaces the current picture.'
            ]}
            confirmText="Redraw"
            onConfirm={() => {
              const { change, options } = losing
              setLosing(null)
              send(change.missing ? { ...options, noLora: true } : options)
            }}
            onCancel={() => setLosing(null)}
          />
        )}
      </AnimatePresence>
    </motion.div>,
    host
  )
}
