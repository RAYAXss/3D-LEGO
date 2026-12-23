# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
Hobbyists with a home 3D printer (Bambu Lab A1 mini, A1, P1, X1, H2D) who want to print brick-compatible models. They pick a model by its name, watch how it goes together, then download print-ready files. Beginners start with small models.

## Product Purpose
BrickForge 3D turns LDraw building plans into printable plates: a searchable catalogue of models, an animated step-by-step build in 3D, a parts catalogue with dimensions, and plate files (3MF, OBJ) with starting print settings. Success: a user finds the model they want by name, and leaves with files that print and fit on the first try.

## Positioning
Every plan is a full LDraw model with real part references, regenerated or closed into watertight meshes with a tunable fit clearance, and packed onto plates sized for the user's printer.

## Operating Context
Desktop browser next to the printer; files go into Bambu Studio or OrcaSlicer. Users often print a whole model in a single filament colour (no AMS), one plate after another.

## Capabilities and Constraints
- 1 422 LDraw plans and 13 inventory-only kits; plans with a single step, kits, and plans with missing parts are hidden by default; Fabuland, "My First", Elves and Friends are removed from the catalogue (user decisions, 2026-12-23).
- Home page: category blocks (universes as coloured bricks, themes as tiles). Plan page: the build plays automatically; a toggle shows the printed look in one filament colour; no full parts list, only the parts to watch when printing.
- Imports: LDraw .mpd/.ldr and BrickLink Studio .io (plain or password-protected ZIP holding model.ldr).
- UI colours follow the LEGO logo: red #E3000B shell, yellow #FFED00 marks.
- Default plate mode: the whole model in one colour; one colour per plate stays available.
- Static site (Vite, three.js), deployed on Cloudflare. French interface, informal "tu".
- Print settings are starting points; the calibration page is the reference for fit.

## Brand Commitments
Name: BrickForge 3D. Not affiliated with the LEGO Group; credits to LDraw.org (CC BY) and Rebrickable must stay visible.

## Evidence on Hand
Model thumbnails in `public/data/thumbs/`, model and part data in `public/data/`. No testimonials, user counts or print results exist; never invent them.

## Product Principles
- Find by name first: the model's name is the primary way in.
- Only show plans worth building; hide the rest, never delete it.
- Start small: small models are the first door for beginners.
- Files must be printable as downloaded, with the settings stated beside them.
