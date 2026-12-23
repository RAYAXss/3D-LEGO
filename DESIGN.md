---
name: BrickForge 3D
description: Print-shop catalogue of LDraw plans, each model on its own build plate.
colors:
  brick-red: "#d0000a"
  brick-red-night: "#ff6b5e"
  accent-ink: "#ffffff"
  accent-ink-night: "#1d0705"
  red-wash: "#fbe8e5"
  red-wash-night: "#3b1714"
  brick-shell: "#e3000b"
  shell-ink: "#ffffff"
  shell-soft: "#f6cfca"
  signal-yellow: "#ffed00"
  graphite-toast: "#16181b"
  cool-desk: "#f2f3f5"
  cool-desk-night: "#111316"
  surface: "#ffffff"
  surface-night: "#191c20"
  sunk: "#e9ebee"
  sunk-night: "#15181b"
  plate: "#e4e7ea"
  plate-night: "#c3c8cd"
  plate-grid: "#d6dade"
  plate-grid-night: "#b2b8be"
  ink: "#15181b"
  ink-night: "#eceef1"
  soft-ink: "#575e67"
  soft-ink-night: "#a3aab3"
  hairline: "#dcdfe3"
  hairline-night: "#2b3036"
  ok-green: "#1d7a45"
  ok-green-night: "#5fd08f"
  amber-flag: "#9a5b00"
  amber-flag-night: "#f0b45a"
typography:
  display:
    fontFamily: "Rethink Sans Variable, system-ui, sans-serif"
    fontSize: "clamp(28px, 3.2vw, 40px)"
    fontWeight: 700
    lineHeight: 1.12
    letterSpacing: "-0.025em"
  headline:
    fontFamily: "Rethink Sans Variable, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 700
    lineHeight: 1.12
    letterSpacing: "-0.015em"
  title:
    fontFamily: "Rethink Sans Variable, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "-0.005em"
  body:
    fontFamily: "Rethink Sans Variable, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.5
    fontFeature: "tnum"
  label:
    fontFamily: "Rethink Sans Variable, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 600
    lineHeight: 1.4
    fontFeature: "tnum"
  step-number:
    fontFamily: "Rethink Sans Variable, system-ui, sans-serif"
    fontSize: "clamp(48px, 6.5vw, 88px)"
    fontWeight: 700
    lineHeight: 0.9
    letterSpacing: "-0.04em"
    fontFeature: "tnum"
rounded:
  tag: "4px"
  control: "8px"
  plate: "10px"
  floating: "12px"
  pill: "999px"
  circle: "50%"
spacing:
  hairline: "1px"
  xs: "6px"
  sm: "12px"
  md: "16px"
  lg: "24px"
  xl: "40px"
components:
  button-primary:
    backgroundColor: "{colors.brick-red}"
    textColor: "{colors.accent-ink}"
    rounded: "{rounded.control}"
    padding: "8px 18px"
    height: "42px"
    typography: "{typography.title}"
  button-ghost:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "8px 18px"
    height: "42px"
  input-field:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "7px 11px"
    height: "40px"
  search-combo:
    backgroundColor: "{colors.cool-desk}"
    textColor: "{colors.ink}"
    rounded: "{rounded.floating}"
    padding: "12px 16px 12px 50px"
    height: "56px"
  segmented:
    backgroundColor: "{colors.sunk}"
    textColor: "{colors.soft-ink}"
    rounded: "9px"
    padding: "3px"
  segmented-selected:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "7px"
  theme-filter-selected:
    backgroundColor: "{colors.red-wash}"
    textColor: "{colors.brick-red}"
    rounded: "7px"
    padding: "4px 10px"
  top-bar:
    backgroundColor: "{colors.brick-shell}"
    textColor: "{colors.shell-soft}"
    height: "56px"
    padding: "0 24px"
  plate-tile:
    backgroundColor: "{colors.plate}"
    rounded: "{rounded.plate}"
  pla-chip:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "3px 8px 3px 7px"
  tag-delicate:
    textColor: "{colors.amber-flag}"
    rounded: "{rounded.tag}"
    padding: "0 6px"
  tag-non:
    backgroundColor: "{colors.red-wash}"
    textColor: "{colors.brick-red}"
    rounded: "{rounded.tag}"
    padding: "0 6px"
  transport-deck:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.floating}"
    padding: "6px 10px 6px 6px"
  toast:
    backgroundColor: "{colors.graphite-toast}"
    textColor: "{colors.shell-ink}"
    rounded: "{rounded.plate}"
    padding: "12px 18px"
---

# Design System: BrickForge 3D

## Overview

**Creative North Star: "The Print-Shop Catalogue"**

BrickForge is a workshop counter dressed in brick red. A red shell runs across the top, marked by one yellow brand block and a yellow underline on the current section; below it, a calm cool-neutral work surface, where every model sits on its own pale build plate with a faint printer grid. Inside the work surface the interface speaks through one red accent; the models, in their real LDraw colours, carry everything else. Density is compact and catalogue-like: names first, counts in tabular numerals beneath, a filter rail beside a fluid grid.

The world is found by name. The search field is the most prominent object on the plans page, and every card answers with the same facts: name, pieces and steps, set number, and a small PLA chip saying how much of the model prints cleanly. Models are photographed from the front. Motion is earned by attention: a model's plate turns into a live turntable on hover, and the build workspace animates step by step. Everything else stays still.

The red lives in the shell and the actions, not across the page: no hero banner, no tinted panels, no generic card wall of shadowed boxes.

**Key Characteristics:**
- Brick-red top bar (56px) with white ink and a yellow brand mark, over a cool neutral desk; light and dark schemes via `light-dark()`.
- One red accent inside the work surface for selection, focus and primary actions; models carry all other colour.
- Pale build-plate tiles with a 1px grid (20px on thumbnails, 32px on the 3D stage), pale in both schemes, models shown from the front.
- A white PLA pill pinned top-left on each plate: coloured dot plus "PLA nn %".
- Rethink Sans throughout, tabular numerals on by default, bold tight headings.
- Flat at rest; a soft two-layer shadow appears only on hover, floating controls and selected segments.
- Signature move: hover turntable, the card's plate swaps its still for a live spinning model.

## Colors

A cool grey workshop under a brick-red shell, with one red voice inside; colour belongs to the models.

### Primary
- **Brick Red** (light / night variants in frontmatter): primary buttons, links, focus rings, active tab underline, range, checkbox and progress accents, selected swatch ring, pressed table toggles, text selection. Night is a lighter coral so it holds contrast on the dark desk; its ink flips to near-black (Accent Ink night).
- **Red Wash**: the quiet selected state: active theme in the rail, highlighted search suggestion, the picked-part summary in the build panel, the focus halo around the search field, and the "Pas en PLA" tag.

### Secondary
- **Brick Shell**: the top bar only, constant across schemes, a shade deeper than the accent so the bar reads as a frame and not a button.
- **Shell Ink / Shell Soft**: active and resting nav text on the red bar (white and a pale pink).
- **Signal Yellow**: two marks on the shell only, the brand block and the 3px active-nav underline. Never used inside the work surface.

### Tertiary (status)
- **OK Green**: printable-in-full status (100 % PLA).
- **Amber Flag**: partial status: incomplete-plan flags on cards ("Pièces manquantes", "Une seule étape", "Inventaire seul") and the "Délicate en PLA" tag.

### Neutral
- **Graphite Toast**: the toast, the one dark object left from the shell; constant across schemes.
- **Cool Desk**: page background; also the resting fill of the big search field.
- **Surface**: the search band, side panel, ghost buttons, floating deck and callout, hovered card, PLA pill.
- **Sunk**: recessed wells: segmented control track, deck selects, BOM thumbnails, summary boxes, hover fill on rail items.
- **Build Plate / Plate Grid**: the plate tile and 3D stage floor with its grid lines. Plate stays pale in dark mode (night value is a light grey) so model colours read the same in both schemes; text and chips laid on a plate are therefore pinned to light-scheme values.
- **Ink / Soft Ink**: primary text; secondary text, metadata, legends, placeholders.
- **Hairline**: 1px borders, row dividers, input strokes.

### Named Rules
**The Models Carry the Colour Rule.** Below the shell, the interface stays grey with one red accent. Saturated colour in the work surface comes from model renders, LDraw colour swatches and plate previews, never from decorative chrome.

**The One Red Rule.** Red marks selection, focus and the primary action, nothing decorative. One filled red button per panel; everything else is ghost or link. The shell is the only large red field.

**The Yellow Stays Up Top Rule.** Signal yellow appears only on the red shell: brand mark and active-section underline.

## Typography

**Display Font:** Rethink Sans Variable (with system-ui, sans-serif)
**Body Font:** Rethink Sans Variable
**Label Font:** Rethink Sans Variable, smaller and semibold

**Character:** One humanist grotesque doing everything, set tight and bold in headings, with tabular numerals so piece counts, step counts, weights, PLA percentages and set numbers align like a parts list.

### Hierarchy
- **Display** (700, clamp 28–40px, 1.12, -0.025em): the page's single H1 ("Trouve un modèle par son nom", parts page title).
- **Headline** (700, 20px, 1.12): section heads such as "Pour commencer", calibration columns.
- **Title** (600, 14–15px): card names, tab labels, button text, rail items.
- **Body** (400, 15px, 1.5): running text; lede at 16px capped at 60ch.
- **Label** (600, 13px, soft ink): legends and field labels in sentence case; metadata at 13px regular, set numbers at 12px; PLA chip at 12px 700; parts tags at 11px 700.
- **Step Number** (700, clamp 48–88px, 0.9, -0.04em): the giant step counter on the build stage.

### Named Rules
**The Tabular Rule.** `font-variant-numeric: tabular-nums` is set on the body and never turned off; every count, weight, percentage and dimension aligns.

**The Sentence-Case Rule.** Labels, legends and tags are sentence case. No uppercase tracked labels.

## Layout

Content sits in a 1320px column with 24px gutters (16px under 900px). The plans page stacks a surface-coloured search band (44px / 36px padding), a starter row of eight small models (four under 1280px, two under 560px), then a two-column catalogue: a 252px sticky filter rail and a fluid grid of `minmax(224px, 1fr)` cards with 30px / 20px gaps. Under 900px the rail collapses into a bordered disclosure above the grid.

The build workspace is a full-height split: 3D stage on the left, a 400px surface panel on the right with sticky two-tab header. Overlays float on the stage at a 24px inset: title top-left with the PLA line under it (capped at 52ch), step callout below, giant step number bottom-left, transport deck pinned 16px from the edges. Under 900px the stage becomes 62dvh and the panel flows below.

Rhythm runs on 6 / 12 / 16 / 24 / 40px with in-between values (18, 20, 22, 28) where density needs it; vertical rhythm is compact. Chips on a plate sit at an 8px inset.

## Elevation & Depth

Flat by default, with tonal layering doing most of the work: desk, surface, sunk well. One soft two-layer shadow lifts things that float or respond.

### Shadow Vocabulary
- **Lift** (`0 1px 2px #0000000f, 0 6px 18px -8px #00000029`, token `--shadow`): hovered card, selected segment, transport deck, stage callout.
- **Popover** (`0 18px 40px -16px #0000004d`): search suggestions dropdown.
- **Toast** (`0 12px 30px -10px #0006`): the graphite toast.
- **Plate edge** (`inset 0 0 0 1px #0000000d`): the faint rim on every plate tile.
- **Chip** (`0 1px 2px #0000001f`): the PLA pill resting on a plate.

### Named Rules
**The Flat-At-Rest Rule.** Cards have no shadow at rest; the lift appears on hover with a surface fill. Shadows mean "floating" or "responding", never decoration.

## Shapes

Gently rounded. Controls use 8px corners, plate tiles and panels 10px, floating objects (search field, suggestions, transport deck) 12px. The hovered card's hit area is 14px (plate radius plus its 4px padding). Segments nest 9px track / 7px thumb. Parts tags are small 4px lozenges. True pills are reserved for the PLA chip; colour swatches, status dots and the main play button are circles. Borders are 1px hairlines or inset 1px box-shadows.

## Components

### Buttons
- **Shape:** gently rounded (8px), 42px min height, 8px / 18px padding, 600 weight.
- **Primary:** red fill, accent ink; hover brightens slightly (`filter: brightness(1.08)`); disabled at 55% opacity with a progress cursor.
- **Ghost:** surface fill with an inset 1px hairline; hover darkens the hairline to soft ink.
- **Link:** red, 600, underlined at 1px with 3px offset.
- **Focus:** 2px red outline, 2px offset, everywhere except the shell (white there).

### Segmented control
- **Style:** sunk track (3px padding, 9px radius), soft-ink options; the pressed option gets a surface thumb with the Lift shadow and ink text. Used for size filter, PLA filter ("Tous / 90 % et + / 100 %") and plate colour mode.

### Inputs / Fields
- **Style:** 1px hairline, 8px radius, surface fill, 40px min height; selects carry a drawn chevron.
- **Hero search:** 56px tall, 18px text, 12px radius, desk fill at rest; on focus the border turns red with a 3px red-wash halo and the fill lifts to surface.

### Cards / Plate tiles
- **Plate:** 4:3, 10px radius, pale plate fill with a 1px grid every 20px and a 5% inset rim. The model render, seen from the front, fades in (0.35s); unloaded plates pulse gently.
- **Card:** no frame; on hover the area gains a surface fill and Lift. Name in Title, then pieces and steps, then the set number; an amber flag line under incomplete plans.

### PLA chip (signature)
A near-opaque white pill pinned 8px from the plate's top-left corner: a 7px status dot, then "PLA nn %" at 12px 700 in dark ink, with the Chip shadow. The dot is green at 100 %, amber from 90 %, red below. Because it sits on the always-pale plate, its colours are pinned to light-scheme values in both schemes. In the plan header it reappears unpinned, inline at the head of the PLA line, followed by the explanatory note at 13px.

### Parts tags
Inline 11px 700 lozenges after a part name (4px radius, 0 / 6px padding): "Délicate en PLA" in amber on a pale amber wash, "Pas en PLA" in red on red wash. Parts that print fine carry no tag.

### Navigation
- **Top bar:** brick red, 56px, yellow brand mark plus white wordmark, then nav links in shell-soft at 500; hover and active go to white, active carries a 3px yellow underline. Focus rings turn white inside the bar.
- **Panel tabs:** two equal tabs, 50px, soft ink; selected is ink with a 2px red underline.
- **Filter rail:** theme list of quiet rows with right-aligned counts; hover fills sunk, selected gets red wash and red text.

### Hover turntable (signature)
On fine-pointer devices with motion allowed, hovering a card mounts a canvas over its plate and spins the live model on the same grid; the still fades out as the canvas fades in (0.25s). Touch and reduced motion keep the still image.

### Build stage and transport deck
The stage floor is the plate with a 32px grid. A floating surface deck at the bottom holds a round red play button, square ghost icon buttons, a step scrubber and selects in sunk wells. A translucent surface callout shows the parts added at the current step.

## Do's and Don'ts

### Do:
- **Do** put every model on a pale gridded plate tile, shown from the front, in both schemes.
- **Do** keep red for selection, focus and the one primary action per panel; the shell is the only large red field.
- **Do** show counts and PLA percentages in tabular numerals with the soft-ink metadata line under the name.
- **Do** use the Lift shadow only for hover, selection and floating controls.
- **Do** keep the brick shell and the graphite toast constant across light and dark.

### Don't:
- **Don't** spread red or yellow into the work surface: no red panels, tinted bands or yellow highlights below the shell; the models carry colour.
- **Don't** add a hero banner or a shadowed card wall; cards are frameless until hovered.
- **Don't** add uppercase tracked labels or kickers above headings.
- **Don't** use green, amber or the PLA dot colours as brand accents; they are status only.
