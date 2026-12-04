# Demo images

The demo salon uses **free-licence photos** (`apps/server/static/demo/*.webp`, listed below). The drawn artwork
(`*.svg`, made by `scripts/gen-demo-art.mjs`) stays as a fallback when a photo is missing.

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
| hero.webp | Unsplash photo 1522337360788-8b13dee7a37e | Unsplash License |
| staff-1.webp | Unsplash photo 1595152772835-219674b2a8a6 | Unsplash License |
| staff-2.webp | Unsplash photo 1610030469983-98e550d6193c | Unsplash License |
| staff-3.webp | Unsplash photo 1623091411395-09e79fdbfcf3 | Unsplash License |
| staff-4.webp | Unsplash photo 1583391733956-3750e0ff4e8b | Unsplash License |
| svc-haircut.webp | Unsplash photo 1562322140-8baeececf3df | Unsplash License |
| svc-spa.webp | Unsplash photo 1560750588-73207b1ef5b8 | Unsplash License |
| svc-colour.webp | Unsplash photo 1470259078422-826894b933aa | Unsplash License |
| svc-facial.webp | Unsplash photo 1570172619644-dfd03ed5d881 | Unsplash License |
| svc-beard.webp | Unsplash photo 1599351431202-1e0f0137899a | Unsplash License |
| svc-bridal.webp | Wikimedia Commons, "Happy bride with Indian bridal jewellery IMG 3589.jpg" | CC BY-SA 4.0 (cropped) |
| svc-shampoo.webp | Unsplash photo 1519735777090-ec97162dc266 | Unsplash License |
| gallery-1.webp | Unsplash photo 1521590832167-7bcbfaa6381f | Unsplash License |
| gallery-2.webp | Unsplash photo 1559599101-f09722fb4948 | Unsplash License |
| gallery-3.webp | Unsplash photo 1580618672591-eb180b1a973f | Unsplash License |
| gallery-4.webp | Unsplash photo 1595476108010-b4d1f102b1b1 | Unsplash License |
| gallery-5.webp | Unsplash photo 1633681926022-84c23e8cb2d6 | Unsplash License |
| gallery-6.webp | Unsplash photo 1560869713-7d0a29430803 | Unsplash License |

Find a photo at `https://unsplash.com/photos/<id>`. The Unsplash License allows free use, including commercial use, without
asking or crediting (credit is appreciated). The people in the staff photos are stock models, not the salon's staff: they are
placeholders for the demo only and must be replaced with the salon's own photos.

Real salons upload their own photos in the Control Centre; these files are only the demo data.
