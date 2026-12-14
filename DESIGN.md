---
name: Surround Sound
description: Several devices, one speaker system. A warm modern-retro hi-fi in cream, walnut, charcoal and amber.
colors:
  walnut: "#6b4528"
  walnut-deep: "#4b2f1b"
  walnut-hi: "#8a5c37"
  amber: "#e8a33d"
  amber-dim: "#b07f36"
  brick: "#a1371f"
  signal-red: "#d4573a"
  cream: "#f3ecdf"
  paper: "#fbf7ef"
  field-white: "#ffffff"
  rule: "#ddd1bc"
  rule-strong: "#c9b99f"
  charcoal: "#2b2622"
  ink-2: "#5d534a"
  deck: "#24201c"
  deck-2: "#332d28"
  deck-window: "#15120f"
  deck-ink: "#e9e0d0"
  deck-ink-2: "#b3a796"
typography:
  display:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(1.6rem, 1.2rem + 1.6vw, 2.1rem)"
    fontWeight: 700
    lineHeight: 1.15
    letterSpacing: "-0.01em"
    fontVariation: "'wdth' 112"
  headline:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(1.35rem, 1.1rem + 1vw, 1.75rem)"
    fontWeight: 700
    lineHeight: 1.15
    letterSpacing: "-0.01em"
    fontVariation: "'wdth' 112"
  title:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.05rem"
    fontWeight: 700
    lineHeight: 1.15
    fontVariation: "'wdth' 112"
  body:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 600
    lineHeight: 1.3
  counter:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.375rem"
    fontWeight: 600
    letterSpacing: "0.04em"
    fontFeature: "'tnum'"
    fontVariation: "'wdth' 90"
  spine:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 750
    letterSpacing: "0.3em"
    fontVariation: "'wdth' 120"
  room-code:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.75rem"
    fontWeight: 750
    lineHeight: 1
    letterSpacing: "0.16em"
rounded:
  hairline: "4px"
  sm: "6px"
  md: "10px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.walnut}"
    textColor: "{colors.paper}"
    rounded: "{rounded.sm}"
    padding: "0 16px"
    height: "44px"
  button-primary-hover:
    backgroundColor: "{colors.walnut-hi}"
  button-secondary:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.charcoal}"
    rounded: "{rounded.sm}"
    padding: "0 16px"
    height: "44px"
  button-secondary-hover:
    backgroundColor: "{colors.field-white}"
  button-pressed:
    backgroundColor: "{colors.charcoal}"
    textColor: "{colors.paper}"
  button-start:
    backgroundColor: "{colors.walnut}"
    textColor: "{colors.paper}"
    rounded: "{rounded.md}"
    height: "72px"
    width: "min(100%, 420px)"
  transport-key:
    backgroundColor: "{colors.deck-2}"
    textColor: "{colors.deck-ink}"
    rounded: "{rounded.sm}"
    size: "44px"
  chip:
    backgroundColor: "transparent"
    textColor: "{colors.ink-2}"
    rounded: "{rounded.pill}"
    padding: "0 12px"
    height: "32px"
  chip-pressed:
    backgroundColor: "{colors.charcoal}"
    textColor: "{colors.paper}"
  input:
    backgroundColor: "{colors.field-white}"
    textColor: "{colors.charcoal}"
    rounded: "{rounded.sm}"
    padding: "0 12px"
    height: "44px"
  tab:
    textColor: "{colors.ink-2}"
    padding: "10px 12px 12px"
  tab-selected:
    textColor: "{colors.charcoal}"
  counter:
    backgroundColor: "{colors.deck-window}"
    textColor: "{colors.amber}"
    typography: "{typography.counter}"
    rounded: "{rounded.hairline}"
    padding: "4px 10px"
  jcard-spine:
    backgroundColor: "{colors.charcoal}"
    textColor: "{colors.paper}"
    typography: "{typography.spine}"
    width: "44px"
  panel:
    backgroundColor: "{colors.paper}"
    rounded: "{rounded.md}"
    padding: "16px"
---

# Design System: Surround Sound

## Overview

**Creative North Star: "The Mixtape J-card"**

Every screen is a cassette and the deck that plays it. The page is cream card stock; content sits on paper-white J-cards and panels with a dark charcoal spine down the left edge, printed sideways with the room code the way a tape spine carries its title. Above it, a sticky walnut-cheeked transport strip is the hardware: dark lacquer, chunky keys with real travel, and an amber tape counter in a recessed window. The paper half is quiet and legible; the hardware half is tactile and warm.

Density is moderate and calm: one sans family, a small type ramp, thin warm rules for structure, and soft ambient depth rather than borders. Ornament is earned by function: knurled knobs are the real volume, balance and EQ controls; the segmented meter shows real output; the lamp reports real sync state. Amber is reserved for what is live. Motion is short (180 ms) and restrained, and drops to near-instant under reduced motion.

**Key Characteristics:**
- Cream card stock, paper-white cards, charcoal ink; walnut for action, amber only for live signal.
- A walnut-cheeked dark transport strip pinned to the top of every room screen.
- J-cards with a 44px charcoal spine carrying the room code in vertical, wide-tracked type.
- Knurled dark knobs with a walnut value arc on a warm track.
- One variable family (Archivo) doing all the work through weight and width.

## Colors

A warm, low-chroma paper-and-wood palette with a single hot accent that means "this is live".

### Primary
- **Walnut** (#6b4528): the action colour. Primary buttons, the full-width "Tap to start sound" key, toggle-on tracks, knob value arcs, focus rings, text selection, native accent-color. Deepens to **Walnut Deep** (#4b2f1b) for button edges and key skirts and the deck cheeks' outer grain; lifts to **Walnut Highlight** (#8a5c37) on hover.

### Secondary
- **Tape Amber** (#e8a33d): live signal only. The tape counter digits, the "ok" lamp, the meter segments, the seek accent, the now-playing dot in the tracklist. **Dim Amber** (#b07f36) carries secondary counter text (separator, duration) and seek progress fill.

### Tertiary
- **Brick** (#a1371f): errors and failure text on paper, danger buttons, the recording dot.
- **Signal Red** (#d4573a): the lamp's "bad" state and the two peak segments of the meter, both on the dark deck where Brick would sink.

### Neutral
- **Cream** (#f3ecdf): page ground, disabled inputs, the segmented control's recessed well.
- **Paper** (#fbf7ef): J-cards, panels, quiet banners, text on walnut and charcoal.
- **Field White** (#ffffff): text inputs and selects, secondary button hover.
- **Rule** (#ddd1bc) and **Rule Strong** (#c9b99f): row dividers and tab baseline; control borders, knob ticks, chip outlines.
- **Charcoal** (#2b2622): body ink, the J-card spine, pressed chips and pressed toggles, the tracklist's 2px header rule.
- **Ink 2** (#5d534a): secondary text, unselected tabs, readouts.
- **Deck** (#24201c), **Deck 2** (#332d28), **Deck Window** (#15120f): the transport strip, its key faces, and the recessed counter and seek-bar window.
- **Deck Ink** (#e9e0d0) and **Deck Ink 2** (#b3a796): text and icons on the deck.

### Named Rules
**The Amber Is Live Rule.** Amber appears only on things reporting live state (counter, lamp, meter, seek, the playing track). It is never a button, link or decoration colour; actions are walnut.

**The Two Halves Rule.** Paper surfaces take charcoal ink and walnut actions; deck surfaces take deck ink and amber readouts. Don't carry deck colours onto paper or paper colours onto the deck.

## Typography

**Display Font:** Archivo (variable weight 100-900, width 62-125%), with ui-sans-serif, system-ui fallback
**Body Font:** Archivo
**Label/Mono Font:** none; numbers use Archivo with tabular figures

**Character:** One grotesque stretched and squeezed like hi-fi faceplate lettering: headings widened (112-120%) and bold for a stamped, label-maker feel; the counter narrowed (90%) with tabular figures like a mechanical readout; body left at normal width for reading.

### Hierarchy
- **Display** (700, clamp(1.6rem to 2.1rem), 1.15, width 112%): page headings on landing and the "now playing" level.
- **Headline** (700, clamp(1.35rem to 1.75rem), 1.15): the now-playing track title; wraps anywhere rather than truncating.
- **Title** (700, 1.05rem, 1.15): panel headings ("Invite speakers", "Speakers", "Tracklist").
- **Body** (400, 16px, 1.5): running text and notes; notes and table text step down to 0.875rem.
- **Label** (600, 0.8125rem): knob labels, lamp text, tags, field labels (0.875rem).
- **Counter** (600, 1.375rem, 0.04em, width 90%, tabular): the amber tape counter on the deck.
- **Spine** (750, 0.9375rem, 0.3em, width 120%, vertical): the room code on the J-card spine. **Room Code** (750, 1.75rem, 0.16em) is its horizontal twin in the share panel.

### Named Rules
**The Tabular Numbers Rule.** Every changing number (times, percentages, ms offsets, device counts) uses tabular figures so readouts don't jitter.

**The Width Not Weight Rule.** Hierarchy comes from weight plus Archivo's width axis, not from additional families or all-caps labels. Wide tracking is reserved for the room code.

## Layout

Single column on phones, two columns from 900px: a main column (1.65fr) holding the tape J-card and the settings desk, and a 300px-minimum side column holding invite and speakers panels. Content caps at 1240px and centres. Page gutter is 16px on phones and 24px from 900px; gaps between cards follow the same 16/24 step. The host sees the tape first; listeners see their own speaker desk first (grid areas reorder by role), and on phones the side column sits above the desk.

The landing is a single 560px column of J-cards. The transport strip is sticky at the top on every room screen, spans full bleed between walnut cheeks (10px on phones, 28px from 900px), and re-flows from one row on desktop to brand-plus-transport over counter-plus-status on phones. Spacing steps are 4, 8, 12, 16, 24px. Touch targets are at least 44px for buttons, inputs and transport keys (36px for icon buttons and small buttons inside dense rows). Breakpoints in use: 360, 400, 480, 640, 900px.

## Elevation & Depth

A hybrid: paper surfaces are lifted by one soft, warm ambient shadow with a faint inner highlight, while hardware surfaces (keys, knobs, recessed windows) use physical, object-like shading. There are no visible borders around cards; the shadow and the cream-to-paper step separate them.

### Shadow Vocabulary
- **Card lift** (`box-shadow: 0 1px 0 rgb(255 255 255 / 0.6) inset, 0 1px 2px rgb(43 38 34 / 0.08), 0 8px 24px -12px rgb(43 38 34 / 0.25)`): J-cards, panels, quiet banners.
- **Key skirt** (`box-shadow: 0 1px 0 rgb(255 255 255 / 0.18) inset, 0 2px 0 #4b2f1b`): primary walnut buttons; on the deck `0 1px 0 rgb(255 255 255 / 0.1) inset, 0 2px 0 #0f0d0b`. The 2px skirt is key travel: the key moves down 1-2px on press and the skirt collapses.
- **Deck edge** (`box-shadow: 0 2px 0 #14110f, 0 8px 18px -10px rgb(0 0 0 / 0.6)`): the sticky transport strip over the page.
- **Recess** (`box-shadow: inset 0 1px 3px rgb(0 0 0 / 0.7)`): the counter window; lighter insets for the toggle track and segmented well.
- **Knob body** (`box-shadow: 0 0 0 1px #14110f, 0 3px 6px rgb(43 38 34 / 0.35), inset 0 1px 0 rgb(255 255 255 / 0.12)`).

### Named Rules
**The Key Travel Rule.** A hard bottom edge exists only on pressable keys, and it must collapse on press. It is never a static decoration on cards or panels.

## Shapes

Gently rounded and object-like: 6px on controls (buttons, inputs, keys, segmented well), 10px on cards, panels and the start key, 4px on small inner pieces (counter window, segments, QR), full pills for chips and the toggle, and true circles for knobs, lamps and step numbers. The J-card clips its spine inside the card radius. Dividers are 1px Rule lines; the one heavier line is the 2px charcoal rule under the tracklist header, like the printed line on a tape insert.

## Components

### Buttons
Tactile and confident, like hi-fi keys.
- **Shape:** gently rounded (6px), 44px tall, 600 weight at 0.9375rem.
- **Primary:** walnut fill, paper text, walnut-deep edge and 2px key skirt; hover lifts to walnut highlight; press moves down 1px.
- **Secondary:** paper fill, charcoal text, Rule Strong border with a faint inset highlight; hover goes to white with an Ink 2 border.
- **Quiet:** transparent, borderless; hover tints with 8% walnut.
- **Toggle-pressed:** charcoal fill, paper text (aria-pressed).
- **Start sound:** the primary key at full strength, 72px tall, 1.25rem, 10px radius, up to 420px wide, centred under the deck with a one-line plain explanation beneath.

### Transport keys
Dark lacquer keys on the deck: 44px square (play 56px wide), vertical gradient #3a342e to #2a2520, near-black edge and 2px skirt; press drops 2px and the skirt disappears. Icons are the house 20px, 1.75px-stroke set.

### Chips
- **Style:** transparent pill, 32px tall, Rule Strong outline, Ink 2 text at 500/0.8125rem.
- **State:** pressed fills charcoal with paper text. Used for repeat, shuffle and EQ presets.

### Cards / Containers
- **Corner Style:** 10px.
- **Background:** Paper on Cream ground.
- **Shadow Strategy:** Card lift (see Elevation).
- **Border:** none.
- **Internal Padding:** 16px on phones, 20px from 900px; tape J-card body 20px, 24px 28px from 900px.

### Inputs / Fields
- **Style:** white field, 1px Rule Strong border, 6px radius, 44px tall, 1rem text.
- **Focus:** 2px walnut outline, 2px offset (global focus style).
- **Disabled:** cream fill, Ink 2 text. The room-code input is 1.25rem, 700, 0.2em tracking, uppercase.
- **Toggle:** 44x26 pill track (Rule Strong, walnut when on) with a paper thumb. **Segmented:** cream recessed well; the checked option is a paper chip with a small shadow.

### Navigation
Text tabs on a 1px Rule baseline: 600 weight, Ink 2 unselected, charcoal with a 2px charcoal underline when selected. One row always; padding and size step down at 640 and 400px instead of wrapping.

### J-card (signature)
A paper card with a 44px charcoal spine on its left edge. The spine carries the room code (or product word on the landing) set vertically, read bottom to top, 750 weight, 120% width, 0.3em tracking, with an inner shadow where it meets the card.

### Deck strip (signature)
Sticky full-bleed transport strip: walnut cheeks either side (wood-grain gradient walnut-deep to walnut to walnut-deep), dark deck between, holding brand, transport keys, the amber tape counter in its recessed window with a thin seek bar beneath, and the status lamp plus meter at the right.

### Knob (signature)
A slider with a knurled cap: 88px default, 270-degree sweep with 11 ticks, a 3px warm track and walnut value arc (bipolar knobs arc from centre), a dark knurled cap (repeating 4-degree conic grooves) with a paper pointer. Label beneath in Label style, value readout in Ink 2. Drag vertically, arrow keys step, Page keys move a tenth, double-click resets. Exposes slider semantics.

### Lamp and Meter
**Lamp:** a 9px dot plus text, never colour alone. Ok is glowing amber (glow only on the deck), warn is an amber ring, bad is signal red, off is warm grey. **Meter:** twelve 4px amber segments rising from 8px, the last two signal red; unlit segments rest at 15% opacity; fast attack, slow release; refresh slows to 2 Hz under reduced motion.

## Do's and Don'ts

### Do:
- **Do** keep amber (#e8a33d) for live readouts only: counter, lamp, meter, seek, the playing track dot.
- **Do** use walnut (#6b4528) for every primary action and for focus rings (2px, 2px offset).
- **Do** put the room code on the J-card spine in vertical wide-tracked type.
- **Do** give every status a text label next to its lamp or colour.
- **Do** use tabular figures for all changing numbers.
- **Do** keep transitions at 180ms with cubic-bezier(0.2, 0.7, 0.2, 1), and collapse them under reduced motion.
- **Do** use real knobs for continuous audio controls (volume, offset, balance, EQ) and keep their slider semantics.

### Don't:
- **Don't** use amber for buttons, links or decoration.
- **Don't** add borders around cards; separate them with the card-lift shadow on cream.
- **Don't** put a hard bottom edge on anything that can't be pressed.
- **Don't** introduce a second type family or uppercase tracked labels above headings.
- **Don't** let the tabs wrap to two rows; tighten padding instead.
- **Don't** make it look like a generic dashboard: no cold greys, no blue accents, no flat white page.
