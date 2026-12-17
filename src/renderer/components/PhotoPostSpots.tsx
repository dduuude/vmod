import { useEffect, useId, useState, type CSSProperties, type JSX } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { hashString, shownComments } from '@vx/modkit/shared'
import { type PostCommentsProps, type PostPictureProps, noteIn } from '@vx/modkit/renderer'
import { SCENE_READER_KEY, sceneReaderHandle } from '../../shared/photoScene'
import { photoCompanionIds } from '../../shared/photoTypes'
import { usePhotoCompanionInfo } from '../stores/photoPeople'
import { photoFriendHandle } from '../../shared/photoDuo'
import { character, useFeed, useGameFacts, useNpcRelationships, useClock } from '@vx/modkit/renderer'
import { postPhoto } from '../stores/photoRecords'
import { usePhotosVisible } from '../stores/photoSwitchHooks'
import { photoRedrawKey, usePhotoRedraw } from '../stores/photoRedraw'
import { PostPhoto } from './PhotoBubble'
import '../vu_styles/PostComments.css'

/**
 * What Photo Feature draws on a post, through the game's places for it: her picture, and what
 * other students said under it.
 */

/** Her picture under the post's text, read off the post itself. */
export function PhotoPostPicture({ charId, postId }: PostPictureProps): JSX.Element | null {
  const post = useFeed(charId).find(post => post.id === postId)
  const photo = post ? postPhoto.read(post) : null
  const playthroughId = useGameFacts().playthroughId
  const redraw = usePhotoRedraw(photoRedrawKey(playthroughId, charId, photo?.file))
  const relationships = useNpcRelationships()
  const companions = usePhotoCompanionInfo(photo)
  const tags = photoCompanionIds(photo).flatMap((id, index) => {
    const info = companions[index]
    const reader = id === SCENE_READER_KEY ? photo?.sceneShot?.reader : undefined
    const handle = reader ? sceneReaderHandle(reader.name) : photo?.sceneShot
      ? info?.handle || character(id)?.firstName.toLowerCase()
      : photoFriendHandle(relationships, charId, id, info ? { [id]: info } : {})
    return handle ? [{ id, label: `@${handle}` }] : []
  })
  const tagLabels = tags.map(tag => tag.label).join(' ')
  const visible = usePhotosVisible()
  const [tagShown, setTagShown] = useState(false)
  const tagId = useId()
  useEffect(() => {
    setTagShown(false)
  }, [charId, postId, photo?.file, photo?.pending, photo?.failed, tagLabels, visible])
  if (!photo || !visible) return null
  const taggable = Boolean(tags.length && photo.file && !photo.pending && !photo.failed && redraw !== 'drawing')
  const showing = taggable && tagShown
  return (
    <div
      className="vu-bb-post-shot"
      onClickCapture={(event) => {
        if ((event.target as Element).closest('.vu-bb-photo-info, .vu-photo-info-veil')) return
        if (!showing) return
        event.preventDefault()
        event.stopPropagation()
        setTagShown(false)
      }}
    >
      <PostPhoto charId={charId} postId={postId} photo={photo} />
      {taggable && (
        <>
          <button
            type="button"
            className="vu-bb-photo-tags-toggle"
            aria-label={showing ? 'Hide who is in this photo' : 'Show who is in this photo'}
            aria-expanded={showing}
            aria-controls={tagId}
            onClick={(event) => {
              event.stopPropagation()
              setTagShown((shown) => !shown)
            }}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.85"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              focusable="false"
            >
              <circle cx="12" cy="7.5" r="4" />
              <path d="M4.5 20.5a7.5 7.5 0 0 1 15 0" />
            </svg>
          </button>
          <span className="vu-bb-photo-tag-seat">
            <AnimatePresence>
              {showing && (
                <motion.span
                  id={tagId}
                  className="vu-bb-photo-tag-row"
                  role="status"
                  variants={noteIn}
                  initial="hidden"
                  animate="shown"
                  exit="gone"
                >
                  {tags.map(tag => <span key={tag.id} className="vu-bb-photo-tag">{tag.label}</span>)}
                </motion.span>
              )}
            </AnimatePresence>
          </span>
        </>
      )}
    </div>
  )
}

/**
 * What other students said under one post, as much of it as has arrived.
 *
 * Every reply was written when the post was filed, but each carries the slot it turns up in, so a
 * post picks up answers over the day rather than arriving finished. The date and slot are read
 * from the store rather than taken as props, so the row that draws this keeps its own signature.
 *
 * The face is the handle's own: a hue hashed off the name, so one stranger is the same colour
 * every time she comments without anything being stored about her.
 */
export function PhotoComments({ comments }: PostCommentsProps): JSX.Element | null {
  const { date = 0, time = 0 } = useClock() ?? {}
  const visible = usePhotosVisible()
  const said = shownComments(comments, date, time)
  // The mod's comments, hidden with the rest of it while it is off unless the player keeps them.
  if (!visible || said.length === 0) return null

  return (
    <ul className="vu-bb-comments">
      {said.map((comment) => (
        <li className="vu-bb-comment" key={comment.id}>
          <span
            className="vu-bb-comment-face"
            style={{ '--vu-face-hue': hashString(comment.handle) % 360 } as CSSProperties}
            aria-hidden
          >
            {comment.emoji}
          </span>
          <span className="vu-bb-comment-said">
            <span className="vu-bb-comment-who">@{comment.handle}</span> {comment.text}
          </span>
        </li>
      ))}
    </ul>
  )
}
