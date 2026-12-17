# Photo Feature

An unofficial mod for Venus University by **naudh1r**. Version **1.10.0**, for the game with male characters and NPC relationships.

Characters send you photos in their DMs and post them on their feeds, with comments from the rest
of campus. Each contact gets a gallery, and characters can get optional body details. Photos are
drawn on your own machine by ComfyUI, the game's own or yours.

It is separate from the game's own **Photos** tab in the Bunnyboard, where you make pictures
yourself. This mod is about the photos characters send and post.

This is not made or supported by Venus Dev. Please do not report problems with it to them.

## What you need

- The desktop game, with image generation working: the game's own ComfyUI, or your own one set
  in Settings. The browser version never makes photos.
- SDXL uses the game's checkpoint and style LoRA by default. Photos of two need ComfyUI-ppm.
- Anima was tested with **Nova Anime AM**. Place the diffusion model in
  `models/diffusion_models`, the text encoder (`qwen_3_06b_base.safetensors`, Qwen3 0.6B) in
  `models/text_encoders`, the VAE (`qwen_image_vae.safetensors`) in `models/vae`, and any
  optional LoRA in `models/loras` on the ComfyUI you use. A different text encoder, such as a
  larger Qwen3, stops every Anima photo with a ComfyUI error. Photo does not download these files.

## Settings

Turn the mod on in **Mods → Photo Feature**. Under **Photo generation**, open **Configure** to
choose an engine for photos.

- **SDXL** starts with the game's checkpoint and style LoRA. Pick a different checkpoint or LoRA,
  set the custom LoRA's weight, or select **None**. You can also set steps, CFG, sampler and scheduler.
- **Anima** has its own model and sampler settings. Pick the diffusion model, text encoder and VAE.
  The text encoder and VAE are preselected when the matching default file or only one file is
  available. Select **Refresh** after adding files. If any required or selected Anima file is
  missing, photos use SDXL until it is available.

Each engine has its own **Reset to defaults** button. **Save** applies the settings to every game.

| Option | Default | What it does |
|---|---|---|
| Photo Feature | on | Off, nobody sends a new photo and posts get no new comments. Photos, galleries and comments already made are hidden, not deleted, and come back when it is on again. |
| Photo generation | on | Off, no new photos are made and characters are not told they can send one. Photos already sent stay visible. |
| Explicit photos | on | Off, nobody sends an undressed photo and ones already sent stay covered. The game's own "No NSFW images" turns them off too. |
| Body details | off | Characters get body details from fixed tag lists when they are made. Edit them in Manage Characters under Generation, including for the default characters. The details are used in sprites, CGs and photos. Off, what they have is kept but not used. |
| Save photos as WebP | on | New photos are saved as WebP, with no visible quality loss while taking much less space than PNG. Off, they are saved as PNG. Photos already saved stay as they are. |
| Loading animation | Bunny hop | What a photo shows while it is being drawn: Bunny hop, Dot shimmer or Typing dots. |

Male and female characters use the same settings. A bare male chest is ordinary; male nudity
below the waist is explicit. A girl’s coverage rules are unchanged. Explicit photos stay covered
while either Explicit photos is off or No NSFW images is on, regardless of gender.

The examples below use a female character; male photos follow the same steps with his own
appearance, wardrobe, body details and pronouns.

## How a photo is made

1. In a DM, she decides whether a picture fits the moment. She can send one when you ask, or on
   her own, and when she texts you first she can send one with it. On the feed, the game picks
   which of the slot's posts come with one, two at most (see below).
2. She writes one sentence describing it: where she is, what she wears, her pose, what her hands
   are doing, how close the shot is.
3. The game decides what the photo may show from your save and settings.
4. The mod turns her sentence into a prompt. On SDXL, it adds tags it reads from the sentence:
   - **Pose and framing**: standing, sitting, lying on her back, side or stomach; her face,
     close-up, waist up, knees up, full body; from above, from below, from behind, side view.
   - **Style**: a selfie, a mirror selfie, or a photo somebody took of her; on the feed also a
     candid one where she is not posing.
   - **Selfies**: her arm reaches out of the picture and no phone is drawn. A mirror selfie
     shows the phone and nothing else in her hands. Lying-down selfies are framed from the
     waist up. A selfie with both her hands on something is drawn as a photo somebody took.
   - **Hands**: one thing for her hands per photo, so nobody grows a third hand. Hands she is
     leaning on count.
   - **Her clothes**: her top is weighted where it names a colour, so a dark or neon-lit scene
     does not turn it black. "Topless" bares her top half only and "bottomless" her bottom
     half; what the sentence still names stays on.
   - **Her body**: only the parts in the shot, as far as her clothes allow.
   - **Cleanup**: names are taken out, a selfie loses the words about how she holds the phone, "the camera"
     becomes the viewer, whoever took the photo is left out (they were drawn in), colours named
     after food are said plainly (a "cream shirt" was drawn as cream), a "liquid" becomes a
     drink (it was splashed everywhere), and a bubble tea shop becomes a tea shop (it put a cup
     in her hand).
   - **Things kept out**: a phone or camera, anyone else in the picture, splashes and stains,
     and on everyday photos cleavage and undressing (a top slipping off a shoulder stays how
     she wears it). Nothing on her legs, under her skirt or between her legs is named in the
     negative: naming legwear, `pantyshot` or censoring there drew a smudge or a coloured leg
     in its place.
5. SDXL uses the configured style LoRA and each character's own LoRA: over the whole photo of one,
   or over that person's half of a photo of two. Anima keeps the
   sentence as written, uses the character's saved look and the optional Anima LoRA, and skips
   the face pass. The picture lands in the bubble or the post.

The earlier female tags were checked in ComfyUI on the photo checkpoint, side by side with the
same seed. The male additions use the game’s male subject and nude vocabulary. Many plain tags turned out to do nothing, so some rules use weights or special
combinations. The comment beside each rule in the code says what was tried.

## Two in one photo

Each slot, the feed has up to two pictures: one poster alone, and one poster with a friend or
current partner who is with them right now. That second one needs someone you know by name, who
has not been in a picture with the poster in the last week. When no poster has anyone like that
with them, it is a second picture of one poster alone.

Turn on **Two in one photo** in Configure's **SDXL** section. This needs
[ComfyUI-ppm](https://github.com/pamparamm/ComfyUI-ppm). Use the install button inside
the dialog for the game's own ComfyUI. For your own ComfyUI, update it, install the pack
there and restart it. SDXL draws solo photos until the pack is available.

In Configure's **Anima** section, turn on **Group photos**. It takes up to four people:
a feed photo holds up to four people who are in the same place when the time slot starts.
The same group won't post together again for a week.
Each person is named by their look, "the girl with black hair", and the prompt puts their
look, clothes and pose in one sentence, which keeps each one's own. It works without ppm.
Either engine starts group photos wide. Use the photo's info panel to redraw them in
portrait.

With the engine's group switch off, the slot's own feed pictures show one person alone. Any pairing
works: two girls, two guys or one of each. A breakup ends partner eligibility; someone who is
still a friend remains eligible as a friend.
The poster can be suggestive in these photos, but the others are shown only in everyday clothes
or swimwear: a picture whose words show someone else past that goes up as words alone. A feed
photo never goes past suggestive, and a mixed pair follows the same coverage rules for both people.

On SDXL, the two are drawn side by side. They can hug or reach across, but a
kiss or cheek to cheek is left out, since it drew one's lips onto the other. Each keeps their
own appearance, clothes, colours, expression and gestures in a separate half. Selfies give only
the poster the arm holding the phone. The picture belongs to the poster’s gallery. ppm needs a
recent ComfyUI, tested on 0.37.1, and the game's ComfyUI restarts once it is installed. Until the
pack's state is known, SDXL photos show one person. Older photos of two stay visible; their next
SDXL redraw uses ppm, with new halves shown in the info panel beforehand. Without ppm, an SDXL
redraw of a photo of two fails and keeps the old picture. A feed photo of three or four made while
Anima is chosen but has fallen back to SDXL is drawn as the poster alone, and so is its redraw; the
post still tags the others.

Still being tuned on SDXL: a face, outfit or colour sometimes comes out wrong. Close-ups and rear
views hold less well than plain shots. Where one person reaches into the other's half, a hand, an
arm or hair, the two can still meet in the middle and their colours can bleed. A wide photo makes
that rarer, and a reroll usually fixes it. A guy beside a girl is drawn taller, so in a portrait
photo or a close-up his head often leaves the top of the picture. Wide, from the waist up, keeps
both whole. A chin resting on a hand stays in the sentence, since tagging it made elbows merge
across the picture.

## After the scene

A scene with other characters can leave a photo on the feed once the scene ends. Photo uses the
scene recap to choose a safe moment. There may be no photo at all. The caption looks back on
what happened, and one of the people who were there posts it, with replies under it like any
other post. Like any post with a picture, it appears on the feed once its picture is drawn. Use
the person button on the picture to see who is in it. The slot's feed photos and scene photos share a week-long
cooldown for the same group.

A scene photo is taken one of four ways: candid, with the poster caught mid-action; posed, with
everyone facing you; a selfie, the poster's arm reaching out while the others join in or stay
busy; or a picture the poster took of the others, without the poster in it. The recap and how the
people get on decide which, and whether they would pose together at all. It shows everyone from
the chest up, the waist up or head to feet.

Anima shows up to four people, or three in a picture the poster took. Each has their own place,
side by side from left to right, or in front, behind, on top or underneath, holds one thing or
nothing, and looks somewhere of their own; only one of them leads the action. Everyone wears
their own outfit, whatever the moment says. With ComfyUI-ppm, SDXL shows two people side by side,
each on the side the recap gives them, with their own action and what they hold. Without it,
SDXL shows one person. Older group posts stay on the feed.

Turn on **Your place in scene photos** in either engine's Configure section to appear yourself.
The switches start off. Only a character who is at least your friend, or your partner, posts a
photo of you, so someone you have only just met never does. Anima can include you in a moment
you took part in. On SDXL you can be
in a photo of two with one character if ComfyUI-ppm is available. The character posts it and tags
you with your first name as a handle, such as `@minato`. If you use they/them, set **Draw as**
in **Your look** to appear in scene photos.

For modders, Photo uses the kit's `slotSettled` hook to read the recap and closing cast.
It skips held late nights, makes its own structured request, and files the resulting post
through `fileLatePost`. The scene's own prompts are unchanged. The optional reader entry uses
the key `reader` for both recap labels. Photo keeps the chosen outfit with the photo's prompt
data, leaving the saved look as it was. The prompt data also names the poster, how the photo was
taken and its frame; a picture the poster took of the others is kept in the poster's folder.

## After a night together

When a scene ends with you and a character having slept together, she can text you right after
with a photo of it. Unless she stayed the night, she looks back on your time together rather than a night.
Her texts know when the photo is from, who has left whose room since and that she is in her own
room as she sends it. It goes to your DMs, never the feed, so one scene can leave both a feed photo and this
one. Photo asks when the scene's ledger records sex with her, or after a night scene with your
partner, a friend with benefits or someone you have slept with. The recap decides, and there may
be no photo.

The photo can show her without you, the two of you, or what you see through your own eyes, with
only your hands or body at its edge. On Anima it can be candid, posed or a selfie she takes at
arm's length, and up to two others who shared the night can be in it, four people in all, each
in their own place, from side by side to on top or underneath. With Explicit photos on it can be
explicit, on Anima during the act too; otherwise it is suggestive at most. You appear only when
your engine's **Your place in scene photos** switch is on and **Your look** is filled in, with
**Draw as** set if you use they/them. An explicit photo draws you with **Nude body**. SDXL draws
the two of you side by side, each with your own action, with ComfyUI-ppm; with Explicit photos
on, you can be touching, each on your own side of the picture.

Her texts arrive as soon as they are written, with the photo loading under them, and only in the
slot right after the scene: one that comes later is not sent. From there it is an ordinary DM
photo: a picture that fails to draw can be rerolled, and redraw and the **i** panel work as for
any other.

For modders, Photo reads the same `slotSettled` call, makes its own `aftermath-photo` request,
sends her texts with the kit's `sendLateText` and hangs the waiting picture on the last one,
which then draws in place. The photo's prompt data keeps the framing and the outfit chosen for you.

## Your look

Open **Your look** with the camera beside your Bunnyboard profile picture. Edit the four tag fields,
reroll a field with its die, or lock fields to keep them when you **Reroll all**. If you use
they/them, choose how to draw the portrait in **Draw as**.

When either scene-photo switch is on, **Lower body** and **Nude body** have their own dice and
locks. Scene photos use your saved look and pick clothes to suit the moment. If no clothes were
picked, they use **Upper body** and **Lower body**. **Nude body** is used only in an explicit
photo after a night together.
If you set a LoRA in **Your look**, it is used for your half of an SDXL scene photo.

**Draw portrait** uses the current Photo engine. SDXL also offers your own LoRA; the
reload button beside it checks ComfyUI for LoRAs added since. The dialog keeps
your latest portrait and offers the original seed while its engine matches. Use **Set as profile
picture** to open the game's crop panel. The profile picture changes when you save the crop.

Click the portrait to see it full size. The **i** in its corner shows the exact prompt it was drawn from. Edit it and redraw to
try a change without touching your fields. The portrait stays clothed either way.

## Where photos are kept

`data/saves/<playthrough>/mod-data/photo-feature/<character>/`, with a random name such as
`k3f9x2ab7q.webp`. Older names still work. They belong to the playthrough and its saves.
Older photos move here automatically when you next view them.

Finished photos travel in the game's normal backup now. To restore an older backup, keep its
`.photos.zip` beside it; Photo reads that companion automatically.

## If a photo looks wrong

Hover the photo and open its **info icon**. It shows the engine, prompts, seed and LoRA.
Use **Rebuild** to get a prompt for the engine in Configure. Anima shows one prompt and
one negative, including for a group. SDXL shows separate prompts for each person in a
two-person photo.

**Redraw with same seed** keeps the seed, and **Switch to wide** or **Switch to portrait**
changes the shape. Redraw uses the current engine and keeps compatible prompt edits.
A scene or after-scene photo redraws only with the engine that drew it, so ComfyUI never has to
load the other model for it: with the other engine in Configure, its redraw buttons are off and
the panel says which engine to switch to.
When the photo was drawn by the other engine, the same seed can't bring it back, so only
**Redraw with new seed** is offered. If a redraw by the same engine would use a different LoRA,
no LoRA, or one no longer in `models/loras`, it asks before it replaces the picture.
An SDXL redraw of two people still needs ppm. A successful redraw replaces the same
picture for every save and replay that shows it. It stays even if you quit during a scene
without saving. A photo taken before 1.7.0 shows a rebuilt prompt and no seed, so it can only be
redrawn with a new one.

If a photo stays PNG while WebP is on, look in `data/app.log` for a `[photo] kept ... as PNG:` line.

If a photo leaves out a pose or a gesture her sentence asked for, look in `data/app.log` for a
`[photo] no tags read for` line: it names the part of her sentence the mod could not read, the pose
or the gesture.

## 1.10.0

- In a photo of two, a head resting on a pillow or a kiss blown across the room no longer costs
  that person their own action.
- Sitting on a towel or standing by the pool showers no longer costs a feed post its picture.
- A friend's part of an SDXL feed photo is judged on what the friend is doing.
- In a candid scene photo, someone looking at a phone, theirs or anyone's, looks at it, not out
  of the photo.
- A month in a scene photo stays a month even when someone shares its name.

- Draw and crop a portrait for your Bunnyboard profile from the **Your look** editor.
- Each engine has its own switch to include you in scene photos, using the look you saved. Only
  a friend or your partner posts a photo of you.

- Open **Configure** under **Photo generation** to choose a photo engine.
- SDXL can use its own checkpoint, style LoRA and sampler settings for photos.
- Anima uses a manually placed diffusion model, text encoder, VAE and optional LoRA.
  It has its own sampler and **Group photos** switch, with no face pass.
- The SDXL **Two in one photo** switch and its ppm install control are now in Configure.
- Photos fall back to SDXL when an Anima file is missing.
- Anima describes each person in one run of words: their look, their clothes for the tier and
  what they are doing. A bare "tan" is said as tan skin, and a look with no skin tone gets fair
  skin.
- A scene can leave a photo after it ends. Anima shows up to four people. SDXL draws one, or two
  with ComfyUI-ppm. The same group won't post together again for a week.
- A scene photo's post gets replies from whichever mod draws comments, the same way the slot's own
  posts get theirs, friends included. Followers ask who someone they don't know is.
- A scene photo can be candid, posed, a selfie, or a picture the poster took of the others, and
  shows everyone from the chest up, the waist up or head to feet. Anima can also put people in
  front, behind, on top or underneath, and leads each person's action with their look.
- An SDXL photo of two draws each person on their own side, with their own action, what they hold
  and where they look. They can touch, but never kiss.
- In an Anima scene photo of two or more, each person has their own place from left to right and
  holds one thing or nothing. Only one of them leads the action, so the others aren't drawn
  doing it too, and everyone wears their own outfit.
- When everyone in an Anima photo has fair skin, it is kept fair.
- After a night together, she can text you a photo of it in your DMs, with you in it when your
  engine's scene-photo switch is on. On Anima, others who shared the night can be in it too.
- Her texts are written from her own room after you part, and say when the photo is from.
- A scene photo from a PE class draws everyone in their PE kit, or their swimsuit in the water.
- An Anima photo of more than one person, up to four, keeps everyone's places when the model words
  one the way the prompt does.
- Someone bare under the covers is drawn under a bedsheet, not wearing one.
- A photo drawn by the other engine hides **Redraw with same seed**.
- An SDXL photo of two draws each person with their own LoRA, as a photo of one does.
- A redraw asks first when it would lose or change the photo's LoRA.
- A scene or after-scene photo redraws only with the engine that drew it.
- Anima solo photos add the gesture tag SDXL reads off the sentence, such as `middle finger` or `v`,
  and a look or gesture "at the camera" is said as at the viewer, so no camera is drawn.
- Incoming Texts can still send the player's own images, which it keeps with Photo's pictures.

## 1.9.1

- Photo Feature no longer needs a game with After Hours' hooks: it installs on Venus University
  0.9.2 with the mod kit alone.
- A contact's gallery shows a photo she sent once her text with it shows in your phone, and not
  before. That reads the game's own rule now, rather than Photo Feature's copy of it.

## 1.9.0

- Redrawing replaces the old picture, including in older saves and replays, even if you quit
  without saving. Pictures left over from earlier redraws are cleared up.
- New photos are saved under a random name instead of a numbered one. Clearing up old
  pictures frees their numbers, and a number handed out again could show a new picture in an
  older save that still expects the old one. Existing photos keep their names.
- Wide photos on feed posts and in DMs keep the height of a portrait photo, and can open
  twice as wide in the full view. Portrait photos keep their usual size.
- Wide photos take two tiles in a contact's gallery, cropped at the centre. Opening one shows
  the whole picture. Portraits fill the gaps, so the newest photos may stand slightly out of order.
- A photo's waiting frame follows the shape being drawn, including when switching between wide
  and portrait. A failed redraw brings back the old picture in its old shape.
- Photos of two need ComfyUI-ppm, installed under **Two in one photo** in Mods. On your own
  ComfyUI, install the pack there. Without it, every new photo shows one person.
- Photos of two start wide and can be redrawn portrait with ppm too.
- Older photos of two stay visible. Their next redraw uses ppm, with new halves shown in the
  info panel first. The recorded scene, negative and seed are kept.
- The photo info panel can switch a photo between wide and portrait and redraw it.
- A new photo of one person is wide about half the time. A standing head-to-toe shot or a
  standing mirror selfie stays portrait.
- In a photo of two, each person keeps their own hair colour more often, without the other's
  colour streaking into it.
- A face in a photo of two no longer shows a seam where the two meet in the middle.
- A guy and a girl in one photo keep their own looks: his no longer end up on her and hers on him.
- A feed post's picture shows what the post talks about, such as the rain or the coffee it names.
- A guy's own name in his caption becomes "him" or "his" instead of leaving a gap, and his photos
  no longer ask for a flat chest.
- A guy's body details are build, chest, backside, penis size and pubic hair.
- Photos from behind leave out the parts of the body facing away from the camera.
- Photos from behind keep poses such as kneeling or lying face down, and show handprints
  when the caption mentions them.
- Shoes and ankle socks appear only when the feet are in the picture.
- A photo of two can be full body or knees-up when the caption asks for it.
- The two in a photo of two stand side by side, not cuddling, hugging or lying on each other.
- A scene's photo of two shows a pair who are friends or a couple, as the feed's does. Two
  people who only share the scene get a photo of one of them instead.

## 1.8.0

- Guys can send photos in DMs, post them and keep them in the gallery, with the same settings
  and redraw controls as everyone else.
- Body details have build and chest choices for each character’s gender, under the same
  Generation controls. Existing choices for girls stay as they are.
- A guy without a shirt is an ordinary photo and stays uncovered. Nudity below the waist follows
  Explicit photos and No NSFW images, including the covers on pictures already sent.
- Two in one photo works for any pair. Feed duos can include a current partner as well as a friend.
- The game picks which posts carry a picture: two each slot on the feed, one person alone and one
  with a friend or partner they're with right now, and one more from a scene with two or more
  people. The same two aren't pictured together again for a week. With Two in one photo off,
  every one of them shows one person alone.

## 1.7.3

- **More of her gestures**: an OK sign, a salute, finger guns, a peace sign with both hands, cat
  claws, pointing at you or at herself, shushing, a hand over her mouth, a facepalm, hands on her
  cheeks, reaching out to you, a fist pump, a shrug, arms in the air, hands on her hips, and
  flipping you off.
- **Reads her sentence more ways**: "flips off" and "flipped off" as well as "flipping off", and a
  pose she puts in words of her own is no longer drawn standing.
- **Mirror selfies** she describes as facing the mirror with her phone up are drawn as mirror
  selfies again, and the mirror is left out of the picture's sentence so it draws no second her.
- **More varied shots**: she picks how close and from which angle to suit the moment, rather than
  the same one each time, and asks for the light. A photo she takes now is where she is, at that
  time of day. Standing, she no longer always has a hand on her hip.
- **Knees-up shots** are framed that way only while she stands. Sitting, kneeling or lying down,
  her sentence frames the shot.
- **Photos of two girls**: her friend's face is read past a comma ("an awkward, shy smile"), and
  what both of them do goes to both.

## 1.7.2

- **Closer to her sentence**: her photos follow what she wrote more closely: how she sits, leans
  or lies, what her hands are doing, and what she holds, one thing at most.
- **Her face up close**: a new shot, a close-up of her face, for her look rather than her outfit
  or the place.
- **Mirror selfies**: drawn as the picture she took, without a second her in the glass. A photo of
  her from behind has no mirror in it.
- **Photos of two girls**: each has her own face and hands, with a little room between them, and
  the shot is sometimes a selfie, sometimes a photo somebody took.

## 1.7.1

- Your older photos stay with their texts and posts, including pictures still waiting to appear
  and photos of two girls.
- A body tag her appearance already names is no longer doubled in sprites or CGs.
- Your photos are kept in Photo Feature's own folder now; older ones move there when you
  next view that playthrough's photos.

## 1.7.0

- **More than selfies**: her photos can be from earlier or taken by a friend, closer or wider,
  from different angles, in what she wore that day, and with her hands on what she's doing —
  a guitar, a book, a game.
- **Keep the place**: photos keep the place she described, and no longer put the name of her
  outfit into the picture's prompt once her own tags dress her.

- **See what drew a photo**: hover it and open the info icon for its prompt, negative, seed and
  LoRA. Photos taken before 1.7.0 show a rebuilt prompt and no seed.
- **Redraw a photo**: edit its prompts, or **Rebuild** them from her current tags first, and draw
  it again with the same seed or a new one. The new picture replaces it once it lands, and the old
  one is kept until a save has the new one. If it fails, the old one stays and says so for a few
  seconds. Nothing she said changes.
- **A head start on her photo**: it starts drawing as soon as she decides to send it, while she's
  still typing. It arrives on her last text as before.

## 1.6.0

- **Her friend tagged in the picture**: a person icon on a photo of two girls shows her friend's
  `@handle` when tapped, only while the two are friends with each other. Tap it again, or tap
  elsewhere on the picture, to hide her tag.
- **No enemy pairs**: a scene's group photo leaves enemy pairs out. Acquaintances can still be
  in one together; if no pair is left, no group photo is asked for.
- **Her own LoRA in her photos**: a LoRA set under her Generation settings is used in her solo
  photos too, as in her sprites. Photos of two girls stay as they were.
- **Body details kept with the mod**: her build, chest, hips, backside and hair are saved in Photo
  Feature's own place on her, rather than as a field of the game's. Her pictures don't change, and
  a character made before keeps hers: it moves over the first time she is saved. An older Photo
  Feature reading a character saved by 1.6.0 finds no body details on her.

## 1.5.0

- **Fixed**: a post waiting on its picture came out under the posts its slot already showed, as
  if it were older. It now goes on top when it comes out.
- **Two in one photo (experimental)**: a scene with two or more of the girls brings a photo of two of
  them, never more, that one of them posts, off by default. The scene's first call writes it, so the two are girls
  you are with, and its picture is drawn under that scene. Now and then a girl's own post is a
  picture with one of her friends too.
- **Food colours in her own tags**: a colour named after a food in her outfit tags is said plainly,
  as it already was in captions: Lia's `cream_…_sweater` drew cream on her lip and a hand at her
  mouth, and is now `ivory_…_sweater`.

## 1.4.2

- **No more "dorm" in a picture**: Gemini refused to answer a thread where an undressed picture was
  remembered as taken "on her dorm bed". She is told to call it her room, and a picture already
  written that way is read back without the word ("on her bed").

## 1.4.1

- **Selfies keep their whole description**: a selfie that mentioned the camera while she held
  something else ("holding a mug with both hands and smiling at the camera") lost everything after
  the comma. Only the words about holding the phone are dropped now.
- **Both hands full**: a selfie where she holds something with both hands is drawn as a photo
  somebody took, instead of with an arm reaching out of the picture.
- **No more coloured legs**: stockings and leggings in colours from her hair or the scene, often
  on one leg only, came from the photo's own list of legwear to avoid. That list is gone.
- **No smudge between her legs**: sitting in a short skirt, or undressed, sometimes drew a smear
  between her legs, caused by the photo's own refusals of `pantyshot` and of censoring. Both are
  gone; nothing is censored and nothing more shows than before.
- **Topless and bottomless mean half**: "topless in her skirt" no longer draws what is under the
  skirt, and "in just her crop top, nothing on below" keeps the crop top on.
- **Her hands where she leans**: leaning back on her hands or on all fours no longer adds a hand
  on her thigh or hip as well.
- **Her top keeps its colour**: in dark or neon-lit scenes a pink or white top could come out black.
- **Her own clothes on the feed**: posts with a picture now know her wardrobe, and both DMs and
  posts are told not to put her in an oversized knit sweater she does not own.

## 1.4.0

- **Photos when she texts first**: a girl who texts you just to talk (new in 0.5.0) can send a
  picture with it when it fits, a selfie in bed with her cold or something she wants to show you.
  The same limits as her other DMs apply.
- **Comments survive New Game+**: comments on posts carried into the next semester show as they
  did, instead of staying hidden until the new semester caught up with the old dates.

## 1.3.0

- **Comments and pictures go through the game's own places on a post**: the game now keeps a
  post's comments and draws whatever a mod puts there. Another mod can draw the comments in place
  of Photo Feature's stranger comments; when none does, comments work exactly as in 1.2.0.
- **Off by default**: like every mod on the build, it starts off. Turn it on in **Mods**; nothing
  it made is lost while it is off.

## 1.2.0

For Venus University 0.4.0, on the shared mod build, with a lot of photo tuning.

- **New**: "Save photos as WebP" option. Body details moved into the Mods menu too, so the mod
  keeps nothing in the game's own settings; your old choice carries over. All Photo Feature settings are in the Mods menu. Its
  description now says it is separate from the game's own Photos tab.
- **Selfies**: no phone or camera in her hand, her arm goes out of frame. Mirror selfies show the
  phone. Selfies lying down, from below and from above work. A peace sign is fine unless she is
  holding something. Mirror selfies keep her hands to the phone; anything else she held was
  drawn wrong.
- **Styles**: she picks a selfie, a mirror selfie or a photo somebody took, whichever fits, so
  not every photo is a selfie. Feed posts can also be candid shots.
- **Photos**: framing follows what she describes. From above, from below, side view and from
  behind work. Holding a drink, book or food no longer grows an extra hand. Lying poses stay in
  close-ups. Explicit photos where she is still partly dressed no longer go fully nude. One hand placement
  per photo. Sitting cross-legged is drawn cross-legged. Everyday photos no longer show undressing,
  or cleavage unless her outfit shows it.
- **Colours and words**: legwear she was not given stays off her legs, in any colour. Colours
  named after food are drawn as colours. A drink is no longer splashed over her, a bubble tea
  shop no longer hands her a cup, and no camera turns up in her hands.
- **Sprites**: petite and curvy builds show up more on character sprites.
- **Fixes**: the eye icon on hidden photos was dark in the day theme.

## Known limits

- Now and then a seed still gets something wrong that no tag changed: a coloured mark on her
  face, a small photo stuck over her in an undressed picture. A reroll clears it.
- Nude photos on her side or stomach can drift onto her back.
- A bikini can take its colour from her own swimsuit set instead of her sentence.

Some things come from a girl's own tags rather than from the mod, and are fixed in her profile:

- **Sara**: her swimsuit has `tie_side_bikini_bottom`, which is not a Danbooru tag. The model
  reads "tie" and draws a green necktie on her in most beach photos, and once a brown glove.
  `side-tie_bikini_bottom` drew neither on six seeds of six.
- **Florentine**: her tag says `light_purple_hair`, but her sprites draw it dark purple, and her
  photos come out either. `dark_purple_hair` would match her sprites.
- **Lia**: `black_lace_bralette` with `clothing_cutout` under her off-shoulder sweater often
  shows as a black turtleneck or inner top. Take either tag out if she should not wear one.

## For modders

How the mod plugs into the shared mod system. The system itself is in `MODDING.md`.

### Gender and body details

`photoGender.ts` owns Photo’s pronouns, adult subject tags and caption cue normalization. It reads
`Character.gender`; an absent gender is female. It imports only the kit. Original captions and
recorded prompts are kept intact. Caption matching accepts male pronouns without changing the
female cue tables.

`characterBody.ts` keeps the five fields for girls: build, breasts, hips and thighs, backside
and pubic hair. Guys get build, chest, backside, penis size and pubic hair from their own
pools. The torso uses the existing `breasts` key for both, and `penis` is a new key in Photo's
character data. An older guy without it reads as average. Penis size goes into a bare solo
photo only where the caption puts those parts in shot. Reads use the character's gender to
drop obsolete options. The editor carries that context until the player saves the character.
Character generation gets gender from the host's subject tags, falling back to the
gender-specific appearance shape when those tags have been customised. The model chooses
from the matching build pool.

`photoGate.ts` applies the same coverage rules across both engines. Male characters without a saved swim outfit get Photo’s swim-trunks fallback; a saved
swim outfit wins. Duo count bans follow both characters; mixed duos retain the full SFW guard.
Current partners join friends in the existing feed roll while their `dating` field is set.

### Switches

It is `anytime`, and it checks its own switch: `src/shared/photoSwitches.ts` answers whether the
mod is on and where each option stands, and everywhere the mod acts asks there. It reads them from
the kit when asked, so the game hands it nothing:

- Whether it is on: `sharedModOn`, which both sides bind.
- Its options: the `modOptionOn` of the side it runs on. Shared code cannot import either side's
  kit, so each entry plugs its own in with `bindPhotoOptionReader` (the renderer's in
  `src/renderer/modEntries/photo-feature.ts`, main's in `src/main/modEntries/photo-feature.ts`).
  Main needs them because body details are drawn there.
- In components, `usePhotoSwitches` draws again when a switch moves, through `useModOn` and
  `useModOption`.

Its entry, `src/shared/modEntries/photo-feature.ts`, is `PHOTO_FEATURE_MOD` from
`photoDefinition.ts` with the version added, so its name, text and options come from the mod.
Body details reach the game's sprite and CG prompts through an image-prompt draft. It is
registered once the mod catalogue has loaded, by the renderer entry and by Photo's main
startup, since both draw prompts; registering while the catalogue loads would find the kit
half-made.

Off, nobody sends a new photo, posts get no new comments, body details are not used and likes
are the game's own. Photos, galleries and comments already made are hidden, not deleted. Its
options:

- **Photo generation**: off, no new photos are made and characters are not told they can send
  one. Photos already sent stay visible.
- **Body details**: off by default. Girls get build, breasts, hips and thighs, backside and
  pubic hair. Guys get build, chest, backside, penis size and pubic hair. Edit them in
  Manage Characters under Generation, including for the default characters.
- **Save photos as WebP**: on by default. New photos are saved as WebP at 85% quality instead
  of PNG. Off, they are saved as PNG. Photos already saved stay as they are.
- **Loading animation**: a group of three, Bunny hop, Dot shimmer and Typing dots.

The Configure dialog stores engine, model names, LoRA weights, sampler values and group-photo
switches in `data/mod-data/photo-feature/settings.json`. Until that file exists, the SDXL
group switch carries over the saved `photo-feature:duo` option. A slot's own feed pictures
use the effective engine's switch; scene photos pick their size from the engine and ComfyUI-ppm.

### WebP photos

ComfyUI only saves PNG, and main has no image encoder. So a photo whose name is reserved as
`.webp` is rendered to the `.png` beside it; the renderer then gets the PNG's bytes through `invoke`,
encodes them with Chromium at 85%, and main keeps the WebP and deletes the PNG
(`src/renderer/stores/photoWebp.ts`, `storeWebpPhoto` in `localPhotoService.ts`).

Every reader takes whichever of the two is on disk: the `vxmod://photo-feature/@/photos/…` route, the check for a
photo that landed after its save, backups. So an encode that fails, or a render that finished
after the game closed, still shows as PNG.

### How a photo prompt is built

The character's AI writes one sentence describing the photo. `src/shared/photoPrompt.ts` keeps
that sentence and adds tags read off it:

- **Pose, framing, angle, selfie** (`photoPose.ts`, `photoFraming.ts`): "on her side", "waist
  up", "from below", "a selfie", "mirror" and so on become the tags that held on the photo
  checkpoint. Some need a weight or a special combination; the comment beside each rule says
  what was tried.
- **Her body** (`photoBody.ts`): only the parts in shot, as far as her clothes allow, following
  the same framing.
- **Clean-up of the sentence**: names are taken out, a selfie loses how she holds the phone
  (the model draws "holding the camera" as a camera), and colours named after food are said
  plainly ("cream shirt" was drawn as cream).
- **Weights on her clothes**: her top, where it names a colour, at 1.2. Not her shoes, skirt or
  what she wears under another top: weighting those drew shoes beside her, her hair in her
  clothes' colour, and her bralette as a top of its own.
- **Negatives**: a selfie's phone and camera; on a dressed photo nude, nipples, areolae and
  pussy, which tested harmless. Never what is on her legs, under her skirt or between her legs,
  nor censoring: a same-seed check drew a smudge or a coloured leg exactly where each of those
  pointed, and nothing they were meant to keep out showed without them.

Anima is told in words rather than tags (`buildAnimaPhotoPrompt`). Each person is one run:
"a girl with" their look, "wearing" their clothes as SDXL picks them, then what the sentence
has them do. In a group the brief gives each person a label from `photoPersonLabels`, "the girl
with black hair", and the prompt swaps each label's first mention for the whole person. Kept
apart this way, four people hold their own clothes and poses; with the looks listed after the
sentence, two people of one gender traded clothes, and twelve did not hold at all.

Every tag these files can write has to be in the verified list in `test/photoTags.test.ts`,
which fails on any other. A tag goes on that list once a same-seed ComfyUI check shows the
checkpoint draws it.

### The reader's portrait

Each playthrough keeps the look and latest portrait in Photo's `_player/` folder. It contains
`look.json`, `portrait.png` or `portrait.webp`, and a `portrait.json` sidecar with the seed,
engine and look used for the draw. Photo backs up and carries these files between semesters.
The character sweep skips this folder.

### A picture of two

`buildDuoPhotoPrompt(..., 'ppm')` in `photoPrompt.ts` writes the scene, sender's half,
friend's half and negative independently of orientation. SDXL photos of two use
`assets/photo/characterPhotoDuoWide.json` at 1216x832 or
`assets/photo/characterPhotoDuoPpm.json` at 832x1216. `AttentionCouplePPM` patches the model with
the scene over a full mask and each person's prompt over their half. Each half opens on its own person's subject, `1girl` or `1boy`, without `solo` or `male_focus`,
and `duoHeadCount` puts the picture's head count in the scene alone: said in both halves, it
named no side, and a guy's looks could land on her body. The older area graphs and their render/fallback
paths are removed.

The ppm graphs stay outside `assets/workflows`, which core checks against every server. Their face
pass is one FaceDetailer (node 58) over the whole picture, its wildcard filled per photo as
`[ASC]<left face>[SEP]<right face>`: faces sorted left to right, each redrawn under a face
prompt `faceHalfOf` cuts from that person's: the quality tags, their own subject with `solo`,
their eyes, any glasses, what is on their face (skin tone, facial hair, marks, makeup), their
earrings and piercings, and
their expression. Hair, clothes, body and pose stay with the
picture's own prompt. Its crop is 1.5 times
the face, since a wider crop took in the other face and copied its eye colour. Cutting the picture
into halves instead left a seam wherever a face or hand crossed the middle.
A solo wide photo keeps the solo graph with its latent set to 1216x832.

`main/photoNodePack.ts` pins the pack and the main entry registers it. `photoPpmState` directly
reads the kit's pack state without an option check. For a player's own ComfyUI, the kit checks
its loaded node classes with a two-second deadline and a one-minute cache. Unreachable or
unanswered probes return unmanaged, which does not permit duos. Managed probe behavior is unchanged.

The Configure dialog mounts `PhotoPpmControl` in the SDXL section. Photo checks ppm before
every SDXL group render, and the feed and scene gates check the state before choosing a group.

Anima uses `characterPhotoAnima.json` and `characterPhotoAnimaDuo.json` under `assets/photo`.
The group prompt keeps the poster on the left and the companion on the right unless the people
have places of their own. The builder and records use ordered lists of people.

A scene or aftermath pair on SDXL is drawn in the halves its people's places give, each half with
its own action and where it looks, and what it holds as a weighted tag, `(holding paper cup:1.3)`.
A selfie's outstretched arm goes in the taker's half. A pair's sentence loses only a kiss or cheek
to cheek, the reader's aftermath with her included, and its negative keeps `kiss`,
`cheek-to-cheek`, `face-to-face`, `heads_together` and `lying_on_person`: hugs and a hand across
held in tests, while faces brought together bled into each other. A pair framed head to feet starts portrait, any other
wide. Anima uses no character LoRA and runs no face pass.

Sidecars store `engine: 'anima'` for Anima, `couple: 'ppm'` for SDXL duos and
`orientation: 'wide'` for wide photos. Rebuild uses the configured engine and keeps the seed.
Redraw writes a complete temporary image and sidecar before replacing the originals.

### Wide pictures on screen

A loaded photo's own dimensions tell the feed, gallery and full view its orientation
(`renderer/stores/photoOrientation.ts`). A wide picture keeps the height of a portrait: about 482px on a post
(330px portrait width) and 409px in a DM (280px portrait width). Its width follows the wide
ratio, capped by its card or thread; both dimensions shrink together if needed. Photo's wrapper around the shared Lightbox raises only a wide photo's cap to 1520px.
The shared component and its stylesheet are unchanged.

The contact gallery keeps portrait tiles at 2:3. Wide pictures span two columns in a row of the
same height and crop at the centre; dense packing fills the slot they skip. At one column a wide
tile spans only that column. Opening either kind shows the whole picture.

Redraw state carries the requested orientation until that attempt ends, independently of the
saved photo. A failed attempt restores the old image and its dimensions. For a first duo the
waiting frame uses wide for Anima or after SDXL confirms ppm is installed. Named pending and failed
photos keep their gallery tile, source label and place in the count.

The SDXL duo graph has three prompt areas. `localPhotoService.ts` passes them through the kit's
`renderComfyImage`, using the same cancellation signal as Photo's main invocation.

### Comments and the picture on a post

A post's comments are the game's (`comments` on `SocialPost`, `shared/postComments.ts`), and the
game moves them with the post through New Game+. Photo Feature registers `postComments` to draw
its stranger comments and `postPicture` to draw her picture, both in
`components/PhotoPostSpots.tsx`. Only one mod draws comments at a time, the first that is on in
the mods list; Photo Feature asks the slot's opening for comments, and files them, only while it
is that mod (`ownsPostComments`). A scene's post asks the mod that draws comments through
`prompts['slot-posts']`, naming the scene's cast as `posters`. It never names any other mod.

### Source map

| Files | Kit APIs and responsibilities |
| --- | --- |
| `renderer/modEntries/photo-feature.ts` | `registerHooks`: prompts, DM/reach-out events, post filing, visibility, ordering, picture/comment slots, gallery and Lightbox. Initial pictures decorate `filing.post` through `recordField.with`; core files held posts without an early BunnyBot nudge. |
| `renderer/stores/photoRecords.ts` | Separate message and post `recordField` handles, with `legacy: ['photo']`. `read` accepts older records; `set`/`update` move a changed record into its `ex['photo-feature']` slice. Native record fields and other mods' slices stay intact. |
| `shared/photoTypes.ts`, `shared/heldPosts.ts` | Normalize attachment state and read the same payload for shared visibility. An explicitly cleared slice wins over an old field. |
| `renderer/stores/photoGame.ts` | Composes `character`, `characterInfo`, `conversation`, `rosterIds`, `npcRelationships`, `clock`, `gameFacts` and `currentRun` for Photo's decisions. |
| `renderer/stores/localPhotoStore.ts` | Scoped message/post writes through the handles and `RecordRef`; `saveChanges` with the current run saves arrivals now, or defers to the next loop save during playback. |
| `renderer/stores/photoTurn.ts`, `photoPost.ts`, `photoRecovery.ts`, `photoGroup.ts`, `photoComments.ts`, `photoTipDelivery.ts`, `photoScene.ts`, `photoAftermath.ts` | Kit game readers and run fences; post filing through `fileLatePost`, an aftermath photo's texts through `sendLateText`, one-shot tips through `bunnybotSays`, identity draws through the kit. Photo keeps a held post's release timestamp and nudges when it comes out. |
| `renderer/components/PhotoBubble.tsx`, `PhotoPostSpots.tsx`, `renderer/views/ContactGallery.tsx` | Reactive `useCharacter`, `useCharacterInfo`, `useConversation`, `useFeed`, `useNpcRelationships`, `useClock` and `useGameFacts`; saved attachments read through the handles. |
| `renderer/stores/photoInvoke.ts` | `invoke('photo-feature', name, args)`. Only `DESKTOP_ONLY` gets Photo's browser answer: carry succeeds empty; other calls retain Photo's note. |
| `main/modEntries/photo-feature.ts`, `main/photoIpc.ts` | Built-in main entry exports `invoke` handlers: `reserve-name`, `carry`, `landed`, `read`, `store-webp`, `info`, `lora-change`, `import-chat-photo`, `drop`, `reserve-redraw`, `replace`, `sweep`, `generate`, `generate-group`, `configuration`, `save-settings`, `ppm-state`, `install-ppm`, `player-look`, `save-player-look`, `read-portrait`, `portrait-setup`, `portrait-lora-change`, `draw-portrait`, `store-portrait-webp`, `scene-photo` and `aftermath-photo`. It registers ComfyUI-ppm. Redraw keeps orientation separate from the prompt's engine and method. |
| `main/photoProtocol.ts`, `shared/photoFiles.ts` | Main entry's `photos` protocol route, `vxmod://photo-feature/@/photos/<playthrough>/<character>/<file>`. Saves keep file names, including older names; the URL is built when displayed. |
| `main/services/localPhotoService.ts`, `main/photoFiles.ts` | `renderComfyImage`, random reserved names, and background orphan sweeps after migration on load and once per launch. Unreadable checkpoints or replays prevent deletion. Reserved and in-flight names are protected. |
| `renderer/stores/bunnyfeedsThreads.ts`, `pictureOf` only | Reads the versioned Photo slice as plain data, falling back to the old field. Companion names use kit `character`; no dependency on Photo's renderer is introduced. |

Off, the photo fields leave the reply's schema; old DMs omit their photo history note; a render
left unfinished from an earlier session is settled only once the mod is on again. Saved photos
are kept either way.

## Licence

The code is AGPL-3.0-only, like the game (`LICENSE`). Images, audio and video remain © Venus Dev
(`LICENSE-ASSETS.md`).

Wide photos of two use [ComfyUI-ppm](https://github.com/pamparamm/ComfyUI-ppm) by pamparamm,
AGPL-3.0, which the game downloads into its own ComfyUI only when you install it from Mods.

Redraws use an image-first swap with a hidden recovery journal. Main records the new image hash
and both prompt records, atomically writes the image and then its sidecar, removes the other
image format, and clears the temporary files and journal. Reads and sweeps finish an interrupted
swap before using the image or prompt. A failed write rolls back the original files. Prompts,
seed, shape and couple method stay in the sidecar, independent of saves. Renderer photo URLs
carry a shared revision after replacement, including the full view and an open info panel.
