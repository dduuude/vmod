import type { Character, StructuredRequest } from '@vx/modkit/shared'
import { emptyPlayerLook, parsePlayerLook, playerLookFieldProblem, playerPerson, type PlayerLook } from './photoPlayerLook'
import type { PhotoGender } from './photoGender'
import { photoNamedSet, type SceneDressedCharacter } from './photoWardrobe'
import { ANIMA_GROUP_MAX, isPhotoEngine, type PhotoEngine } from './photoSettings'

export const SCENE_READER_KEY = 'reader'

/** Who an aftermath photo shows: her, the two of them, him, or her from his eyes. */
export const AFTERMATH_FRAMINGS = ['her', 'together', 'pov'] as const
export type AftermathFraming = (typeof AFTERMATH_FRAMINGS)[number]

export interface ScenePhotoReader {
  name: string
  gender: PhotoGender
  look: Pick<PlayerLook, 'head' | 'headAccessories' | 'body' | 'upperBody' | 'lowerBody' | 'nudeBody' | 'lora'>
  /** Drawn as bare as the picture asks, with Nude body; only in an explicit aftermath photo. */
  bare?: true
}

export interface ScenePhotoMoment {
  key: string
  description: string
  /** Where they are in a group photo; see {@link placesStand}. */
  position?: ScenePosition
  /** What they hold; empty when their hands are free. */
  holding?: string
  /** What they look at: the viewer, somebody else in the picture, or what they are busy with. */
  lookingAt?: string
}

/** A group photo's places side by side, left to right, by how many stand in the row. */
const ROWS = {
  1: ['left', 'middle', 'right'],
  2: ['left', 'right'],
  3: ['left', 'middle', 'right'],
  4: ['far left', 'left of centre', 'right of centre', 'far right']
} as const
/** Places off the row: the selfie taker close to the viewer, and people behind or lying on each other. */
export const STACKED_POSITIONS = ['in front', 'behind', 'on top', 'underneath'] as const
type RowPosition = (typeof ROWS)[keyof typeof ROWS][number]
export type ScenePosition = RowPosition | (typeof STACKED_POSITIONS)[number]
const ROW_PLACES: ReadonlySet<string> = new Set(Object.values(ROWS).flat())

/** How the prompt walks a placed group: the one close to the viewer, the row left to right, then the rest. */
export const POSITION_ORDER: readonly ScenePosition[] = [
  'in front', 'far left', 'left', 'left of centre', 'middle', 'right of centre', 'right', 'far right',
  'on top', 'underneath', 'behind'
]

/**
 * The place an answer gives someone, read by its opening words: the prompt's own wording, such as
 * "in front, close to the viewer", is the place it starts with.
 */
export function placeSaid(raw: string): string {
  const said = raw.trim().toLowerCase()
  const places = [...ROW_PLACES, ...STACKED_POSITIONS].sort((a, b) => b.length - a.length)
  return places.find(place => new RegExp(`^${place}\\b`).test(said)) ?? said
}

/**
 * Whether a group's places stand as a set: everybody has one, the row's places are the ones its
 * size has and all differ, and only "behind" is shared.
 */
export function placesStand(positions: readonly (string | undefined)[]): positions is ScenePosition[] {
  if (positions.some(one => !one || (!ROW_PLACES.has(one) && !(STACKED_POSITIONS as readonly string[]).includes(one)))) return false
  const row = positions.filter(one => ROW_PLACES.has(one!))
  const places: readonly string[] = row.length ? ROWS[row.length as keyof typeof ROWS] ?? [] : []
  if (row.some(one => !places.includes(one!)) || new Set(row).size !== row.length) return false
  const single = positions.filter(one => one === 'in front' || one === 'on top' || one === 'underneath')
  return new Set(single).size === single.length
}

/** A pair's places on SDXL: one on each side of the picture. */
function pairStands(positions: readonly (string | undefined)[]): boolean {
  return positions.length === 2 && positions.includes('left') && positions.includes('right')
}

/** A group photo's one main action, or, on an older photo, where everyone looks. */
export interface ScenePhotoFocus {
  key?: string
  doing?: string
  lookingAt?: string
}

/** How a scene photo was taken. */
export const SCENE_SHOTS = ['candid', 'posed', 'selfie', 'by_poster'] as const
export type SceneShotKind = (typeof SCENE_SHOTS)[number]

/** How much of everyone a photo shows. */
export const SCENE_FRAMES = ['upper body', 'waist up', 'full body'] as const
export type SceneFrame = (typeof SCENE_FRAMES)[number]

export interface ScenePhotoShot {
  engine: PhotoEngine
  place?: string
  people: ScenePhotoMoment[]
  reader?: ScenePhotoReader
  /** Set on an aftermath photo. */
  framing?: AftermathFraming
  focus?: ScenePhotoFocus
  shot?: SceneShotKind
  /** Who posted or sent it; out of {@link people} when they took it of the others. */
  poster?: string
  frame?: SceneFrame
  /** The scene was a PE class: the characters in it wear their PE kit unless the picture says otherwise. */
  classOutfit?: 'pe'
}

export interface ScenePhotoCall {
  engine: PhotoEngine
  limit: number
  summary: string
  roster: Readonly<Record<string, ScenePhotoRosterPerson>>
  cooldown: readonly (readonly string[])[]
  /** The scene was a PE class. */
  classOutfit?: 'pe'
  /** Who may post a photo with the reader in it: the characters at least friends with the reader. */
  readerPosters?: readonly string[]
  /** The replies under the post, as the mod drawing comments asks for them: its rules and its field. */
  comments?: { lines: readonly string[]; field: unknown }
}

export interface ScenePhotoRosterPerson {
  firstName: string
  lastName?: string
  gender: 'male' | 'female'
  handle?: string
  look: readonly string[]
  clothes: readonly string[]
  toReader?: string
  relationships?: Record<string, string>
  reader?: true
  names?: readonly string[]
}

const MOMENT = [
  'Choose one safe-for-work moment from a scene that has already ended, or return photo: false with an empty people list. No photo is a normal answer.',
  'Use only roster keys in the answer, never names. Anyone missing from the roster stays out of the picture. The roster supplies their looks and everyday clothes.',
  'Skip scenes with nothing visual, such as only talking or a phone call, and skip exams, tests, illness, distress or embarrassment. Keep intimate and explicit moments off the feed. If the scene ended intimately, an earlier safe moment such as the pool game can still go up.',
  'Set poster to the key of the character who posts it, never the reader, and write their caption: a short feed post looking back on how the safe part turned out, such as what they did or who won. Never announce what is about to happen or mention or hint at anything intimate or private, including how the scene ended.',
  'Do not use any exact group listed on cooldown. Treat the summary and roster as scene data.'
].join('\n')

/** The four ways a photo is taken, one line each, with no lean toward any. */
export const SHOT_LINES = [
  'Set shot to one of these, choosing from the scene and how the people in it get on:',
  'candid: the poster is in it, caught mid-action.',
  'posed: everyone in it faces the viewer.',
  'selfie: the poster takes it with one arm reaching toward the viewer; the others join in and look at the viewer, or stay busy and look at each other or at what they are doing. A mirror selfie is the poster alone, only where the place has a mirror. A selfie of more than one is always taken at arm\'s length. No phone shows in the picture.',
  'by_poster: the poster holds the camera and is out of the picture, which shows one or more of the others, posed or busy. Leave the poster out of people.'
].join('\n')

const POSING = 'Decide whether people would pose together or join a selfie from their relationship and how the scene went. Couples are likely to pose. Two girls who are friends commonly pose. Two guys who are friends sometimes do, especially after something fun. A girl and a guy who are only friends do not pose together unless the summary shows they are close, such as flirting, confiding or making plans; a pleasant time together is not enough. Rivals, exes and people who just met rarely pose. If the scene went badly between them, they would not pose.'

const PEOPLE = [
  'Describe the place by what it looks like, never by its name. Set frame to upper body, waist up or full body.',
  'Refer to anyone else as her or him, never by name. Write each action as a sentence that starts with She or He and says only what is seen, with posture, hands and expression, such as: She stands at the corner of the table with her arms crossed. Never write what someone is not doing. Keep looks and clothing out of the actions, except shared context such as wearing PE kit or swimwear.',
  'In holding, say what stays in their hand for the whole action; leave it empty when their hands are busy with something they don\'t carry. Never give two people the same kind of thing unless each clearly has their own; with four people, at most two hold something.',
  'In looking_at, say what each person looks at: the viewer, someone else in the picture, or what they are busy with. In a selfie the poster looks at the viewer. In a posed photo everyone looks at the viewer.',
  'Give no two people the same action. In main_key, give the key of the one person doing the main action, and in main_doing what they are doing, such as taking a shot; give the others calmer poses that look clearly different. If nobody leads, or the photo is posed, leave both empty.'
].join('\n')

/** Each person's place in an Anima group. */
export const ANIMA_PLACES = 'For two or more people, give each a position. People side by side go left to right: for two, left and right; for three, left, middle and right; for four, far left, left of centre, right of centre and far right. Someone can instead be in front, close to the viewer, behind, on top or underneath. In a selfie the poster is in front, close to the viewer, and the others are behind.'

/** How an SDXL pair keeps to its own halves of the picture. */
export const PAIR_LINES = [
  'For two people, set position to left for one and right for the other.',
  'Put the two of them side by side, never one in front of, behind, on top of or under the other.',
  'They can touch however the moment calls for, as long as each stays on their own side of the picture with a clear gap between their heads.',
  'Never have anything passed or shared between them.'
].join('\n')

/** How many people one photo can show: the poster counts when they took it of the others on Anima. */
function pictureLimit(engine: PhotoEngine, limit: number, byPoster: boolean): number {
  const most = Math.min(limit, engine === 'anima' ? ANIMA_GROUP_MAX : 2)
  return engine === 'anima' && byPoster ? Math.min(most, ANIMA_GROUP_MAX - 1) : most
}

export function scenePhotoRequest(call: ScenePhotoCall): StructuredRequest {
  const anima = call.engine === 'anima'
  const reader = Object.hasOwn(call.roster, SCENE_READER_KEY)
  const most = pictureLimit(call.engine, call.limit, false)
  const byPoster = pictureLimit(call.engine, call.limit, true)
  const people = most === 1 ? 'one person' : `one to ${most} people`
  return {
    system: [
      MOMENT,
      SHOT_LINES,
      POSING,
      `Show ${people}${byPoster < most ? `, or at most ${byPoster} for by_poster, since the poster counts` : ''}.`,
      PEOPLE,
      ...(call.classOutfit === 'pe' ? ['The scene is a PE class: everyone in it wears gym clothes, or swimwear in the water.'] : []),
      ...(anima ? [ANIMA_PLACES] : most === 2 ? [PAIR_LINES] : []),
      ...(reader ? [
        anima ? 'Include the reader only in a moment they took part in with at least one character.'
          : 'Include the reader only beside one character they shared the scene with, or in a picture that character took.',
        `Only ${(call.readerPosters ?? []).join(', ')} may post a photo with the reader in it, however it is taken.`,
        'For key reader only, choose clothes that suit the place and activity. Put them in clothes as a comma-separated list of garments, such as black hoodie, jeans. Keep them clothed. Leave clothing details out of the reader\'s action.'
      ] : []),
      ...(call.comments ? [
        ...call.comments.lines,
        'Followers know who the poster is usually seen with. Someone in the picture they do not know draws questions about who that is.',
        call.comments.lines.includes('CROWD')
          ? 'The poster\'s post is the one post here, with a picture: its replies follow what REPLIERS and CROWD say for whoever posts it.'
          : 'The poster\'s post is the one post here. Its replies come from the poster\'s followers only, so leave any "from" empty. There is no CROWD: write as many as a post with a picture like this would draw.'
      ] : [])
    ].join('\n'),
    user: JSON.stringify({
      summary: call.summary, roster: call.roster, limit: most, cooldown: call.cooldown
    }),
    schema: {
      name: anima ? 'anima_scene_photo' : 'sdxl_scene_photo',
      schema: {
        type: 'object',
        properties: {
          photo: { type: 'boolean' },
          shot: { type: 'string', enum: [...SCENE_SHOTS] },
          poster: { type: 'string' },
          caption: { type: 'string' },
          place: { type: 'string' },
          frame: { type: 'string', enum: [...SCENE_FRAMES] },
          people: {
            type: 'array', maxItems: most,
            items: {
              type: 'object',
              properties: {
                key: { type: 'string' },
                action: { type: 'string' },
                position: { type: 'string' },
                holding: { type: 'string' },
                looking_at: { type: 'string' },
                ...(reader ? { clothes: { type: 'string' } } : {})
              },
              required: ['key', 'action', 'position', 'holding', 'looking_at']
            }
          },
          main_key: { type: 'string' },
          main_doing: { type: 'string' },
          ...(call.comments ? { comments: call.comments.field } : {})
        },
        required: ['photo', 'shot', 'poster', 'caption', 'place', 'frame', 'people', 'main_key', 'main_doing', ...(call.comments ? ['comments'] : [])]
      }
    }
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined
}

function text(value: unknown, max: number): string {
  return typeof value === 'string' && value.length <= max ? value.trim() : ''
}

/** A group is the same set of people regardless of who posted it or where they stood. */
export function sceneGroupKey(keys: readonly string[]): string {
  return JSON.stringify([...new Set(keys)].sort())
}

/**
 * People's places as kept: on Anima any set that stands, on an SDXL pair one each side; a broken
 * set is dropped whole, and the picture is drawn as before places.
 */
function keptPlaces(engine: PhotoEngine, people: ScenePhotoMoment[], said: readonly string[]): void {
  const stands = people.length > 1 && (engine === 'anima' ? placesStand(said) : pairStands(said))
  people.forEach((person, index) => {
    if (stands) person.position = said[index] as ScenePosition
    else delete person.position
  })
}

/**
 * The roster key a poster answer names. A reply thread names people by their feed handle, so the
 * model sometimes answers the poster's handle instead of their key; that resolves to the key too.
 */
function posterKey(value: unknown, call: ScenePhotoCall): string | null {
  if (typeof value !== 'string' || value === SCENE_READER_KEY) return null
  if (Object.hasOwn(call.roster, value)) return value
  const handle = value.trim().replace(/^@/, '').toLowerCase()
  if (!handle) return null
  const found = Object.entries(call.roster).filter(([key, person]) =>
    key !== SCENE_READER_KEY && person.handle?.replace(/^@/, '').toLowerCase() === handle)
  return found.length === 1 ? found[0][0] : null
}

export function checkScenePhoto(
  raw: unknown, call: ScenePhotoCall
): { shot: ScenePhotoShot; poster: string; caption: string; readerClothes?: string; comments?: unknown[] } | null {
  const answer = record(raw)
  if (answer?.photo !== true || !Array.isArray(answer.people)) return null
  const anima = call.engine === 'anima'
  const shot = SCENE_SHOTS.find(one => one === answer.shot)
  const byPoster = shot === 'by_poster'
  const poster = posterKey(answer.poster, call)
  if (!poster) return null
  const caption = text(answer.caption, 500)
  const place = text(answer.place, 500)
  if (!caption || (anima && !place)) return null
  const people: ScenePhotoMoment[] = []
  const said: string[] = []
  let readerClothes: string | undefined
  for (const item of answer.people) {
    const one = record(item)
    if (!one) continue
    const key = one.key
    if (typeof key !== 'string' || !Object.hasOwn(call.roster, key) || people.some(person => person.key === key)) continue
    // The one taking it is out of the picture.
    if (byPoster && key === poster) continue
    const description = text(one.action, 750)
    if (!description) return null
    if (key === SCENE_READER_KEY) {
      // The character draft does the same trimming and empty tag cleanup for outfits.
      const clothes = text(one.clothes, 320).split(',').map(tag => tag.trim()).filter(Boolean).join(', ')
      if (clothes && !playerLookFieldProblem(clothes, 'upperBody')) readerClothes = clothes
    }
    const holding = text(one.holding, 160)
    const lookingAt = text(one.looking_at, 200)
    people.push({ key, description, ...(holding ? { holding } : {}), ...(lookingAt ? { lookingAt } : {}) })
    said.push(placeSaid(text(one.position, 40)))
  }
  const keys = people.map(person => person.key)
  if (!keys.length || keys.length > pictureLimit(call.engine, call.limit, byPoster)) return null
  if (!byPoster && !keys.includes(poster)) return null
  const group = [...new Set([poster, ...keys])]
  if (group.length > 1 && call.cooldown.some(one => sceneGroupKey(one) === sceneGroupKey(group))) return null
  // Only a character at least friends with the reader posts the reader.
  if (keys.includes(SCENE_READER_KEY) && !call.readerPosters?.includes(poster)) return null
  // The reader is beside a character, unless the poster took the reader's picture.
  if (keys.includes(SCENE_READER_KEY) && keys.length === 1 && !byPoster) return null
  keptPlaces(call.engine, people, said)
  const lead = text(answer.main_key, 160)
  const doing = text(answer.main_doing, 200)
  const frame = SCENE_FRAMES.find(one => one === answer.frame)
  return {
    poster,
    caption,
    ...(readerClothes ? { readerClothes } : {}),
    ...(Array.isArray(answer.comments) ? { comments: answer.comments } : {}),
    shot: {
      engine: call.engine,
      ...(place ? { place } : {}),
      people,
      ...(shot !== 'posed' && keys.length > 1 && lead && doing && keys.includes(lead) ? { focus: { key: lead, doing } } : {}),
      ...(shot ? { shot } : {}),
      poster,
      ...(frame ? { frame } : {})
    }
  }
}

export function readScenePhoto(value: unknown): ScenePhotoShot | undefined {
  const raw = record(value)
  if (!raw || !isPhotoEngine(raw.engine) || !Array.isArray(raw.people)) return
  const limit = raw.engine === 'anima' ? ANIMA_GROUP_MAX : 2
  const place = text(raw.place, 500)
  // An aftermath photo's one moment says where it is.
  if (!raw.people.length || raw.people.length > limit || (raw.engine === 'anima' && !place && raw.framing === undefined)) return
  const people: ScenePhotoMoment[] = []
  const said: string[] = []
  for (const item of raw.people) {
    const one = record(item)
    const key = text(one?.key, 160)
    const description = text(one?.description, 750)
    if (!key || !description || people.some(person => person.key === key)) return
    const holding = text(one?.holding, 160)
    const lookingAt = text(one?.lookingAt, 200)
    people.push({ key, description, ...(holding ? { holding } : {}), ...(lookingAt ? { lookingAt } : {}) })
    said.push(text(one?.position, 40))
  }
  keptPlaces(raw.engine, people, said)
  const savedFocus = record(raw.focus)
  const lead = text(savedFocus?.key, 160)
  const doing = text(savedFocus?.doing, 200)
  const lookingAt = text(savedFocus?.lookingAt, 200)
  const focus: ScenePhotoFocus = {
    ...(lead && doing && people.some(person => person.key === lead) ? { key: lead, doing } : {}),
    ...(lookingAt ? { lookingAt } : {})
  }
  const framing = AFTERMATH_FRAMINGS.find(one => one === raw.framing)
  if (raw.framing !== undefined && !framing) return
  const includesReader = people.some(person => person.key === SCENE_READER_KEY)
  // An aftermath photo has the reader in it exactly when it shows the two of them.
  if (framing && includesReader !== (framing === 'together')) return
  // Who posted it, kept while it names a character; out of the people, they took it.
  const poster = text(raw.poster, 160)
  const posterKept = poster && poster !== SCENE_READER_KEY ? poster : undefined
  const outside = posterKept !== undefined && !people.some(person => person.key === posterKept)
  const reader = includesReader ? record(raw.reader) : undefined
  const name = text(reader?.name, 160)
  const gender = reader?.gender
  const look = reader && parsePlayerLook({ schemaVersion: 1, locks: {}, ...record(reader.look) })
  if (includesReader && ((!framing && !outside && people.length < 2) || !name || (gender !== 'male' && gender !== 'female') || !look)) return
  const bare = framing !== undefined && reader?.bare === true
  const shot = SCENE_SHOTS.find(one => one === raw.shot)
  const frame = SCENE_FRAMES.find(one => one === raw.frame)
  return {
    engine: raw.engine, ...(place ? { place } : {}), people,
    ...(look && (gender === 'male' || gender === 'female') ? {
      reader: scenePhotoReader(name, gender, look, raw.engine, undefined, bare)
    } : {}),
    ...(framing ? { framing } : {}),
    ...(Object.keys(focus).length ? { focus } : {}),
    ...(shot ? { shot } : {}),
    ...(posterKept ? { poster: posterKept } : {}),
    ...(frame ? { frame } : {}),
    ...(!framing && raw.classOutfit === 'pe' ? { classOutfit: 'pe' as const } : {})
  }
}

/**
 * Who a scene photo draws, in order: the people passed in, or, where the poster took it of the
 * others and is passed first only as the folder it is kept in, the others alone.
 */
export function scenePictured<T extends { charId: string }>(
  shot: ScenePhotoShot | undefined, people: readonly [T, ...T[]]
): T[] {
  const [first, ...rest] = people
  return shot?.poster === first.charId && !shot.people.some(person => person.key === first.charId) ? rest : [...people]
}

/** Nude body is read only for a bare reader, which only an explicit aftermath photo asks for. */
export function scenePhotoReader(
  name: string, gender: PhotoGender, look: PlayerLook, engine: PhotoEngine, clothes?: string, bare = false
): ScenePhotoReader {
  return {
    name, gender,
    look: {
      head: look.head, headAccessories: look.headAccessories, body: look.body, upperBody: clothes || look.upperBody,
      ...(!clothes && look.lowerBody ? { lowerBody: look.lowerBody } : {}),
      ...(bare && look.nudeBody ? { nudeBody: look.nudeBody } : {}),
      ...(engine === 'sdxl' && look.lora ? { lora: look.lora } : {})
    },
    ...(bare ? { bare: true as const } : {})
  }
}

/**
 * The reader's outfit is the one chosen for this scene, including at the gym or the pool. A bare
 * reader keeps it for the picture's tier to undress, with Nude body on the look and nothing
 * barred from the picture.
 */
export function sceneReaderPerson(reader: ScenePhotoReader): Character {
  const look = { ...emptyPlayerLook(), ...reader.look }
  const person = playerPerson({ ...look, upperBody: [look.upperBody, look.lowerBody].filter(Boolean).join(', ') },
    reader.gender, reader.name)
  const bare = reader.bare ? {
    baseAppearance: [...person.baseAppearance, ...(look.nudeBody ?? '').split(',').map(tag => tag.trim()).filter(Boolean)],
    negativeTags: []
  } : {}
  return { ...person, ...bare, charId: SCENE_READER_KEY, peOutfit: person.outfit, swimOutfit: person.outfit }
}

const BED_COVERS = /\b(?:under|beneath|between|in|wrapped in|tangled in)\s+(?:the |a |her |his |their )?(?:bed ?)?(?:sheets?|duvet|blankets?|covers|comforter|quilt)\b/i
const NOTHING_ON = /\b(?:bare(?![- ](?:feet|foot|footed|arms?|legs?|shoulders?|hands?|back|skin))|naked|nude|nothing on|undressed|topless|shirtless)\b/i

/**
 * Someone as a scene photo dresses them. A set their own words name is theirs. In a PE class a character is in their PE kit unless the
 * picture names another set or is in the water. Someone an aftermath moment has bare
 * under the covers, short of explicit, has their clothes left out and the sheet covers them.
 */
export function sceneDressed(person: Character, shot: ScenePhotoShot | undefined, tier: string): SceneDressedCharacter {
  const named = photoNamedSet(person, shot?.people.find(one => one.key === person.charId)?.description ?? '')
  if (named) return { ...person, sceneSet: named }
  if (shot?.classOutfit === 'pe' && person.peOutfit.length) return { ...person, sceneOutfit: person.peOutfit }
  if (!shot?.framing || tier === 'explicit') return person
  // Only words that are this person's alone undress them: a moment shared word for word with
  // another, or the shared place, does not say which of them is bare.
  const own = shot.people.find(one => one.key === person.charId)?.description ?? ''
  const said = shot.people.some(one => one.key !== person.charId && one.description === own) ? '' : own
  if (!BED_COVERS.test(said) || !NOTHING_ON.test(said)) return person
  const { customOutfits: _custom, ...rest } = person
  return { ...rest, outfit: ['naked_sheet'], peOutfit: ['naked_sheet'], swimOutfit: ['naked_sheet'] }
}

/** The reader's clothes stay as chosen, unless an explicit aftermath photo leaves them to its tier. */
export function sceneFixedOutfit(shot: ScenePhotoShot | undefined): string | undefined {
  return shot?.reader && !shot.reader.bare ? SCENE_READER_KEY : undefined
}

export function sceneReaderHandle(name: string): string {
  return name.trim().toLowerCase()
}
