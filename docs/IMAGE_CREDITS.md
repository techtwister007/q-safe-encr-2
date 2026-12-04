# Demo images

The demo salon ships with **original generated artwork** (`apps/server/static/demo/*.svg`, made by
`scripts/gen-demo-art.mjs`). No third-party photos are committed.

## Using real photos in the demo

Put licensed photos in `apps/server/static/demo/` with these names (`.webp`, `.jpg` or `.png`; the seed prefers them over the `.svg`),
then run `npm run seed -- --reset`:

| Name | Used for |
|---|---|
| `hero` | Welcome screen and website hero (portrait, dark areas work best) |
| `staff-1` ... `staff-4` | Stylist portraits (square) |
| `svc-haircut`, `svc-spa`, `svc-colour`, `svc-facial`, `svc-beard`, `svc-bridal`, `svc-shampoo` | Service photos (square) |
| `gallery-1` ... `gallery-6` | "Our work" gallery (square) |

Only use images you have the right to publish (the salon's own photos, or a licence that allows redistribution such as
CC0 / Unsplash / Pexels). List every file here with its source and licence:

| File | Source | Licence |
|---|---|---|
| (none yet) | | |

Real salons upload their own photos in the Control Centre; these files are only the demo data.
