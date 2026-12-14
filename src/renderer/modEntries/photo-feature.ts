import { PhotoPlayerLookAction } from '../components/PhotoPlayerLook'
import { cancelPhotoRedraws } from '../stores/photoRedraw'
import { refreshPhotoPpm, startPhotoPpm } from '../stores/photoPpm'
import { photoInvoke } from '../stores/photoInvoke'
import { registerImagePromptDraft } from '@vx/modkit/shared'
import { registerPhotoDraft } from '../../shared/photoDraft'
import { reachOf, rollAudienceLikes } from '../../shared/postAudience'
import { postIsOut } from '../../shared/heldPosts'
import {
  photoLines,
  photoStub,
  PHOTO_SCHEMA_FIELDS,
  PHOTO_SCHEMA_REQUIRED,
  postCommentLines,
  postPhotoLines,
  posterPhotoLines,
  POST_PHOTO_SCHEMA_FIELD,
  POST_PHOTO_SCHEMA_REQUIRED
} from '../prompts/photoBrief'
import {
  bodyBriefLines,
  bodyOfDraft,
  bodyDraftGender,
  bodySchemaFields,
  bodySchemaRequired,
  type DraftBody
} from '../prompts/bodyBrief'
import { canSendPhotos, noExplicitPhotos } from '../stores/localPhotoStore'
import { postLikes, rollComments, strangerLikes } from '../stores/photoComments'
import { holdPostPhoto, preparePostPhoto, startHeldPostPhoto } from '../stores/photoPost'
import { settlePendingPhotos } from '../stores/photoRecovery'
import { clearEarlyPhotos, sendPhoto, startDmPhoto } from '../stores/photoTurn'
import { feedCompanionsFor, withFeedPicturesRequest } from '../stores/photoGroup'
import { requestScenePhoto, sceneFilings } from '../stores/photoScene'
import { requestAftermathPhoto, resumeAftermathPhotos } from '../stores/photoAftermath'
import { character, currentRun, gameFacts, modOptionOn, runStale, subscribeClock } from '@vx/modkit/renderer'
import { postPhoto } from '../stores/photoRecords'
import { registerTermFiles } from '@vx/modkit/shared'
import { ownsPostComments, registerHooks } from '@vx/modkit/renderer'
import { BODY_EDITOR_FIELD, writeBody } from '../views/bodyFields'
import { PhotoComments, PhotoPostPicture } from '../components/PhotoPostSpots'
import { MessagePhotoAttachment, PhotoLightboxHost } from '../components/PhotoBubble'
import { GalleryPanel, galleryShown, PostPhotoExtra } from '../views/ContactGallery'
import { PhotoConfigureButton } from '../components/PhotoConfigure'
import { refreshPhotoConfiguration, startPhotoConfiguration } from '../stores/photoConfiguration'
import { PHOTO_FEATURE_ID, bindPhotoOptionReader } from '../../shared/photoSwitches'

bindPhotoOptionReader((option) => modOptionOn(PHOTO_FEATURE_ID, option))
registerPhotoDraft(registerImagePromptDraft)
startPhotoPpm()
startPhotoConfiguration()

/**
 * Photo Feature, plugged into the game through its hooks. Everything it adds to the game's own
 * files is here; the game only asks. The mods store skips it while it is off.
 */
/** Whether a held aftermath is asked for again whenever the clock moves, as a held night's morning does. */
let followingClock = false

registerHooks(PHOTO_FEATURE_ID, {
  readerPictureAction: PhotoPlayerLookAction,
  // A picture opened at full size, over the phone.
  phoneOverlay: PhotoLightboxHost,
  // Her picture in a bubble of its own after a message's words.
  messageAttachment: MessagePhotoAttachment,
  // The photo pill beside a post's like on her contact page.
  contactPostExtra: PostPhotoExtra,
  // Her gallery, as a tab beside Profile on her contact page.
  contactTab: { id: 'gallery', label: 'Gallery', Panel: GalleryPanel, shown: galleryShown },
  // Her body, as a field in the character editor.
  editorField: BODY_EDITOR_FIELD,
  optionControls: { photos: PhotoConfigureButton },
  prompts: {
    dm: {
      lead: true,
      // What she may photograph is settled from the save before she is asked anything.
      lines: ({ character, info, state }) =>
        photoLines(character, info, {
          ...state,
          canRenderImages: canSendPhotos(),
          noNsfwImages: noExplicitPhotos()
        }),
      fields: () => PHOTO_SCHEMA_FIELDS,
      required: () => PHOTO_SCHEMA_REQUIRED
    },
    // A girl texting first may send a picture with it, under the same gate as her replies.
    'slot-reach-outs': {
      lines: ({ character, info, date }) =>
        photoLines(
          character,
          info,
          { date, canRenderImages: canSendPhotos(), noNsfwImages: noExplicitPhotos() },
          'reachOut'
        ),
      fields: () => PHOTO_SCHEMA_FIELDS,
      required: () => PHOTO_SCHEMA_REQUIRED
    },
    'slot-posts': {
      // The replies are asked for only while Photo Feature is the mod drawing them.
      lines: () => [
        ...postPhotoLines(canSendPhotos()),
        ...(ownsPostComments(PHOTO_FEATURE_ID) ? postCommentLines(true) : [])
      ],
      fields: () =>
        ownsPostComments(PHOTO_FEATURE_ID)
          ? POST_PHOTO_SCHEMA_FIELD
          : { image: POST_PHOTO_SCHEMA_FIELD.image },
      required: () => (ownsPostComments(PHOTO_FEATURE_ID) ? POST_PHOTO_SCHEMA_REQUIRED : ['image'])
    },
    // What each poster owns, for a post whose picture has her in it.
    'slot-poster': {
      lines: ({ character }) => [
        ...posterPhotoLines(character, canSendPhotos())
      ]
    },
    character: {
      lines: () => bodyBriefLines(),
      fields: () => bodySchemaFields(),
      required: () => bodySchemaRequired()
    }
  },

  requests: {
    // Which of the slot's posts carry a picture, decided by the game, not the model.
    'slot-intro': (request, { input }) => withFeedPicturesRequest(request, input)
  },

  dmHistoryNote: (message) =>
    photoStub(
      message,
      (text) => text,
      (charId) => character(charId)?.firstName
    ),

  characterFromDraft: (draft, { baseAppearance }) => {
    const gender = bodyDraftGender(draft, baseAppearance)
    return writeBody(bodyOfDraft(draft.body as DraftBody | undefined, baseAppearance, undefined, gender), gender)
  },

  // Her streamed decision starts drawing; the completed reply claims that same render.
  dmReplyLead: ({ charId, character, lead, signal }) =>
    startDmPhoto(charId, character, lead, signal),
  afterDmReply: ({ charId, character, reply }) => void sendPhoto(charId, character, reply, true),

  // The same for a girl texting first, read off her entry in the slot's opening: a custom
  // endpoint's JSON is not held to the schema, so each field is taken only as the type it should
  // be.
  afterReachOut: ({ charId, character, reply }) =>
    void sendPhoto(
      charId,
      character,
      {
        sendPhoto: reply.sendPhoto === true,
        photoPrompt: typeof reply.photoPrompt === 'string' ? reply.photoPrompt : '',
        ...(typeof reply.photoTier === 'string' ? { photoTier: reply.photoTier } : {})
      },
      false
    ),

  // The slot's held feed pictures, now that he is busy with something: they draw under the scene
  // and the posts are waiting on the feed when he is free again. An aftermath held back by a late
  // night is asked for once its slot has come.
  playerActs: () => {
    startHeldPostPhoto()
    resumeAftermathPhotos()
  },

  // Each slot asks again whether ComfyUI-ppm is there, so a ComfyUI started or given ppm mid-game
  // is noticed by the next slot's pictures. Main keeps the answer for a minute, so this is cheap.
  // The engine is read fresh first, so a ComfyUI that came up mid-game draws on the engine main expects.
  slotSettled: (ctx) => {
    const run = currentRun()
    void Promise.allSettled([refreshPhotoPpm(), refreshPhotoConfiguration(false, true)]).then(() => {
      if (runStale(run)) return
      requestScenePhoto(ctx)
      requestAftermathPhoto(ctx)
      resumeAftermathPhotos()
    })
  },

  // A picture whose render outlived the save that asked for it: found on disk, or given up on.
  gameEntered: () => {
    if (!followingClock) {
      followingClock = true
      subscribeClock(resumeAftermathPhotos)
    }
    cancelPhotoRedraws()
    const pid = gameFacts().playthroughId
    if (pid) void photoInvoke('sweep', [pid])
    void refreshPhotoPpm()
    void refreshPhotoConfiguration()
    clearEarlyPhotos()
    void settlePendingPhotos()
  },

  // Switched back on mid-game: a render that landed while it was off could not be written, so its
  // bubble is still waiting.
  switchedOn: ({ atBoot }) => {
    void refreshPhotoPpm()
    void refreshPhotoConfiguration()
    if (!atBoot) void settlePendingPhotos()
  },

  fileFeedPost: async (filing, { nudge }) => {
    const reply = filing.reply as { image?: string; comments?: unknown }
    const scene = sceneFilings.get(filing.reply)
    // Awaited: the picture's name has to be in the post the slot save is about to write down.
    const shot = scene?.prepared ?? await preparePostPhoto(
      filing.charId, reply.image, feedCompanionsFor(filing.charId)
    )
    // Another mod drawing the replies has filed its own already.
    const comments = ownsPostComments(PHOTO_FEATURE_ID)
      ? rollComments(filing.charId, reply.comments as string[] | undefined, shot?.shot.tier)
      : (filing.post.comments ?? [])
    filing.post = {
      ...filing.post,
      likes: postLikes(filing.charId, shot?.shot.tier),
      ...(scene ? { date: scene.date, time: scene.time } : {}),
      // Left off entirely where nobody answered, rather than an empty array in every post.
      ...(comments.length > 0 ? { comments } : {})
    }
    if (!shot) return
    // The post waits for its picture to land, scene or slot.
    filing.post = holdPostPhoto(filing.charId, filing.post, shot, nudge)
    filing.featured = true
  },

  postLikes: (ask) => {
    if (ask.kind === 'ending') return postLikes(ask.author)
    if (ask.kind === 'stranger') return strangerLikes(ask.author)
    const playthroughId = ask.playthroughId ?? gameFacts().playthroughId
    return rollAudienceLikes({
      reach: reachOf(playthroughId, ask.author, ask.character),
      friends: ask.friends,
      photoTier: 'none'
    })
  },

  postVisible: postIsOut,
  postOutAt: (post) => postPhoto.read(post)?.outAt,

  // Strangers' replies under a post, while no mod ahead of it in the list draws them instead.
  postComments: { View: PhotoComments },

  // Her picture under the post's text.
  postPicture: PhotoPostPicture
})

// A continued semester carries her threads and feed into a new playthrough; the pictures on them
// are files in the old one's folder, copied across as they are, PNG or WebP. Like the carried
// fields this runs with the mod off too, so switching it off at the wrong time loses nothing.
registerTermFiles(PHOTO_FEATURE_ID, async ({ from, to }) => {
  const result = await photoInvoke('carry', [from, to])
  if (!result.ok) throw Error(result.error.message)
})
