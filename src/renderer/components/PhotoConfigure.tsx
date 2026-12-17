import { useEffect, useId, useRef, useState, type JSX } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'motion/react'
import {
  CheckField, gestures, lift, panelUnderTab, press, quietLift, quietPress,
  SelectField, TitleTab, useModalShell, veilIn, type ScreenTheme, type SelectFieldOption
} from '@vx/modkit/renderer'
import {
  animaModelPicks, DEFAULT_PHOTO_SETTINGS, GAME_PHOTO_CHECKPOINT, GAME_PHOTO_LORA,
  isPhotoEngine, isPhotoSettings, missingAnimaModels, PHOTO_SAMPLERS, PHOTO_SCHEDULERS,
  type PhotoEngine, type PhotoModelLists, type PhotoSettings
} from '../../shared/photoSettings'
import { refreshPhotoConfiguration, updatePhotoConfiguration } from '../stores/photoConfiguration'
import { PhotoPpmControl } from './PhotoPpmControl'
import '../vu_styles/PhotoInfo.css'
import '../vu_styles/PhotoConfigure.css'

export function PhotoConfigureButton(): JSX.Element {
  const [theme, setTheme] = useState<ScreenTheme | null>(null)
  return (
    <>
      <motion.button type="button" className="vu-btn vu-btn--quiet"
        {...gestures(false, quietLift, quietPress)}
        onClick={event => setTheme(event.currentTarget.closest('[data-theme]')?.getAttribute('data-theme') === 'day'
          ? 'day' : 'night')}
      >
        Configure
      </motion.button>
      <AnimatePresence>
        {theme && <PhotoConfigure theme={theme} onClose={() => setTheme(null)} />}
      </AnimatePresence>
    </>
  )
}

const EMPTY_LISTS: PhotoModelLists = {
  checkpoints: [], loras: [], diffusion_models: [], text_encoders: [], vae: []
}
// Select values in this namespace cannot collide with a model filename.
const GAME_MODEL = 'game'
const ENGINE_OPTIONS = [{ value: 'sdxl', label: 'SDXL' }, { value: 'anima', label: 'Anima' }]
const SAMPLER_OPTIONS = PHOTO_SAMPLERS.map(value => ({ value, label: value }))
const SCHEDULER_OPTIONS = PHOTO_SCHEDULERS.map(value => ({ value, label: value }))

function PhotoConfigure({ theme, onClose }: { theme: ScreenTheme; onClose: () => void }): JSX.Element | null {
  const id = useId()
  const [settings, setSettings] = useState<PhotoSettings | null>(null)
  const [models, setModels] = useState<PhotoModelLists>()
  const [modelError, setModelError] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const live = useRef(false)
  const savingNow = useRef(false)

  async function load(refresh: boolean): Promise<void> {
    setLoading(true)
    setError('')
    try {
      const result = await refreshPhotoConfiguration(true, refresh)
      if (!live.current) return
      if (!result.ok) {
        setError(result.error.message)
        return
      }
      const config = result.data
      setSettings(before => before ?? config.settings)
      setModels(config.models)
      setModelError(config.modelError ?? '')
    } finally {
      if (live.current) setLoading(false)
    }
  }

  useEffect(() => {
    live.current = true
    void load(false)
    return () => { live.current = false }
  }, [])

  const engine = settings?.engine ?? 'sdxl'
  const draft = settings && models ? { ...settings, anima: animaModelPicks(settings.anima, models) } : settings
  const section = draft?.[engine]
  const lists = models ?? EMPTY_LISTS

  async function save(): Promise<void> {
    if (!isPhotoSettings(draft) || savingNow.current) return
    savingNow.current = true
    setSaving(true)
    setError('')
    try {
      const result = await updatePhotoConfiguration(draft)
      if (!live.current) return
      if (result.ok) onClose()
      else setError(result.error.message)
    } finally {
      savingNow.current = false
      if (live.current) setSaving(false)
    }
  }

  const dismiss = (): void => { if (!savingNow.current) onClose() }
  const { host, overlayProps, primaryProps } = useModalShell(dismiss, 'panel', () => void save())

  function update<E extends PhotoEngine>(key: E, patch: Partial<PhotoSettings[E]>): void {
    setSettings(before => before && { ...before, [key]: { ...before[key], ...patch } })
  }

  function modelPicker(
    key: keyof PhotoModelLists, label: string, value: string,
    onChange: (name: string) => void, first: SelectFieldOption[],
    customNames = lists[key], required = false
  ): JSX.Element {
    const special = first.some(entry => entry.value === value)
    const missing = models ? (!special && !customNames.includes(value)) || (required && !value) : required && !value
    const filePrefix = 'file:'
    const options = [
      ...first,
      ...(value && !special && !customNames.includes(value)
        ? [{ value: filePrefix + value, label: value, disabled: true }] : []),
      ...customNames.map(name => ({ value: filePrefix + name, label: name }))
    ]
    return <SelectField id={`${id}-${key}`} label={label} value={special ? value : filePrefix + value}
      onChange={choice => onChange(choice.startsWith(filePrefix) ? choice.slice(filePrefix.length) : choice)}
      options={options}
      hint={missing ? `Not in models/${key}.`
        : models && !customNames.length ? `Place files in models/${key}.` : undefined} />
  }

  const valid = isPhotoSettings(draft)
  const unavailable = (loading && !draft) || saving
  if (!host) return null
  return createPortal(
    <motion.div className="vu-veil" data-theme={theme} variants={veilIn}
      initial="hidden" animate="shown" exit="gone" {...overlayProps}>
      <motion.section className="vu-photo-info vu-photo-configure vu-paper" role="dialog"
        aria-modal="true" aria-label="Configure photos" aria-busy={unavailable}
        variants={panelUnderTab} {...primaryProps}>
        <TitleTab>Configure photos</TitleTab>
        <div className="vu-photo-info-body">
          {draft && section && (
            <>
              <SelectField disabled={saving} id={`${id}-engine`} label="Engine" options={ENGINE_OPTIONS} value={engine}
                onChange={value => {
                  if (isPhotoEngine(value)) setSettings(before => before && { ...before, engine: value })
                }} />
              <fieldset className="vu-photo-configure-fields" disabled={saving} aria-label={engine === 'sdxl' ? 'SDXL' : 'Anima'}>
                {engine === 'sdxl' ? (
                  <>
                    {modelPicker('checkpoints', 'Checkpoint',
                      draft.sdxl.checkpoint === GAME_PHOTO_CHECKPOINT ? '' : draft.sdxl.checkpoint ?? '',
                      value => update('sdxl', { checkpoint: value || null }),
                      [{ value: '', label: "The game's checkpoint" }],
                      lists.checkpoints.filter(name => name !== GAME_PHOTO_CHECKPOINT))}
                    {modelPicker('loras', 'Style LoRA',
                      draft.sdxl.lora === GAME_PHOTO_LORA ? GAME_MODEL : draft.sdxl.lora ?? GAME_MODEL,
                      value => update('sdxl', { lora: value === GAME_MODEL ? null : value }),
                      [{ value: GAME_MODEL, label: "The game's style LoRA" }, { value: '', label: 'None' }],
                      lists.loras.filter(name => name !== GAME_PHOTO_LORA))}
                  </>
                ) : (
                  <>
                    {modelPicker('diffusion_models', 'Diffusion model', draft.anima.diffusionModel ?? '',
                      value => update('anima', { diffusionModel: value || null }),
                      [{ value: '', label: 'Choose a model' }], lists.diffusion_models, true)}
                    {modelPicker('text_encoders', 'Text encoder', draft.anima.textEncoder ?? '',
                      value => update('anima', { textEncoder: value || null }),
                      [{ value: '', label: 'Choose an encoder' }], lists.text_encoders, true)}
                    {modelPicker('vae', 'VAE', draft.anima.vae ?? '',
                      value => update('anima', { vae: value || null }),
                      [{ value: '', label: 'Choose a VAE' }], lists.vae, true)}
                    {modelPicker('loras', 'LoRA', draft.anima.lora ?? '',
                      value => update('anima', { lora: value || null }),
                      [{ value: '', label: 'None' }], lists.loras.filter(name => name !== GAME_PHOTO_LORA))}
                  </>
                )}
                <PhotoNumber label="LoRA weight" value={section.loraWeight} min={-10} max={10} step="any"
                  disabled={!section.lora || section.lora === GAME_PHOTO_LORA}
                  onChange={loraWeight => update(engine, { loraWeight })} />
                <PhotoNumber label="Steps" value={section.sampling.steps} min={1} max={10000} step={1}
                  onChange={steps => update(engine, { sampling: { ...section.sampling, steps } })} />
                <PhotoNumber label="CFG" value={section.sampling.cfg} min={0} max={100} step="any"
                  onChange={cfg => update(engine, { sampling: { ...section.sampling, cfg } })} />
                <SelectField id={`${id}-sampler`} label="Sampler" options={SAMPLER_OPTIONS}
                  value={section.sampling.sampler} onChange={value => {
                    const sampler = PHOTO_SAMPLERS.find(name => name === value)
                    if (sampler) update(engine, { sampling: { ...section.sampling, sampler } })
                  }} />
                <SelectField id={`${id}-scheduler`} label="Scheduler" options={SCHEDULER_OPTIONS}
                  value={section.sampling.scheduler} onChange={value => {
                    const scheduler = PHOTO_SCHEDULERS.find(name => name === value)
                    if (scheduler) update(engine, { sampling: { ...section.sampling, scheduler } })
                  }} />
                <div className="vu-photo-configure-group">
                  <CheckField id={`${id}-group`} label={engine === 'sdxl' ? 'Two in one photo' : 'Group photos'}
                    checked={section.groupPhotos} onChange={groupPhotos => update(engine, { groupPhotos })} />
                  {engine === 'sdxl' && <PhotoPpmControl on={section.groupPhotos || section.readerInScenePhotos === true} />}
                  {engine === 'anima' && section.groupPhotos && (
                    <span className="vu-check-note">Photos can show up to four friends. They start wide and can be redrawn portrait.</span>
                  )}
                </div>
                <div className="vu-photo-configure-group">
                  <CheckField id={`${id}-reader-${engine}`} label="Your place in scene photos"
                    checked={section.readerInScenePhotos === true}
                    onChange={readerInScenePhotos => update(engine, { readerInScenePhotos })} />
                  <span className="vu-check-note">
                    {engine === 'anima' ? 'You can be in candid scene photos of up to four.'
                      : 'You can pose with one character at the end of a scene. Needs ComfyUI-ppm.'}
                  </span>
                </div>
                <motion.button type="button" className="vu-btn vu-btn--quiet vu-photo-configure-reset"
                  {...gestures(saving, quietLift, quietPress)} onClick={() => setSettings(before =>
                    before && {
                      ...before,
                      [engine]: { ...structuredClone(DEFAULT_PHOTO_SETTINGS[engine]), groupPhotos: before[engine].groupPhotos,
                        readerInScenePhotos: before[engine].readerInScenePhotos }
                    })}>
                  Reset to defaults
                </motion.button>
              </fieldset>
              {engine === 'anima' && (!models || missingAnimaModels(draft.anima, lists)) && (
                <p className="vu-photo-info-note">Photos use SDXL until the Anima models are available.</p>
              )}
            </>
          )}
        </div>
        <div className="vu-foot-stack">
          <p className="vu-form-status" role="status">
            {error || modelError || (draft && !valid ? 'Check the sampler and LoRA values.' : loading ? 'Reading model files…' : '')}
          </p>
          <div className="vu-foot">
            <motion.button className="vu-btn vu-btn--quiet" type="button" onClick={dismiss} disabled={saving}
              {...gestures(saving, quietLift, quietPress)}>Cancel</motion.button>
            <motion.button className="vu-btn vu-btn--quiet" type="button" onClick={() => void load(true)}
              disabled={loading || saving} {...gestures(loading || saving, quietLift, quietPress)}>Refresh</motion.button>
            <motion.button className="vu-btn vu-btn--primary vu-btn--panel vu-paper" type="button"
              onClick={() => void save()} disabled={!valid || unavailable}
              {...gestures(!valid || unavailable, lift, press)}>Save</motion.button>
          </div>
        </div>
      </motion.section>
    </motion.div>, host
  )
}

function PhotoNumber({ label, value, min, max, step, disabled, onChange }: {
  label: string
  value: number
  min: number
  max: number
  step: number | 'any'
  disabled?: boolean
  onChange: (value: number) => void
}): JSX.Element {
  return (
    <label className="vu-field">
      <span className="vu-field-label">{label}</span>
      <input className="vu-input" type="number" min={min} max={max} step={step} disabled={disabled}
        value={Number.isFinite(value) ? value : ''} onChange={event => onChange(event.target.valueAsNumber)} />
    </label>
  )
}
