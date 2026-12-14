# 0198. The images of the Earth are downloaded from a folder, and may be turned off

- Status: Accepted
- Date: 2026-12-14
- Milestone: M7 (F723, replacing F712; supersedes ADR 0194)

## Context

The owner's brief of 2026-12-14: the two images of the whole Earth (ADR 0194) stay the library's defaults, but they are
replaced without a release of the package, and an application can turn them off. The library is public and belongs to
no application: the images are hosted where any application can reach them, not on an application's servers.

The engine reads both images with `fetch` and uploads them as textures, so their host must send CORS headers. Measured
on 2026-12-14 with an `Origin` header:

| Host                                       | CORS                 | Cache               | Replacing a file                  |
| ------------------------------------------ | -------------------- | ------------------- | --------------------------------- |
| GitHub release asset (`releases/download`) | none on the redirect | `no-cache`          | `gh release upload --clobber`     |
| GitHub Pages                               | `*`                  | `max-age=600`, ETag | a commit in the site's repository |
| `raw.githubusercontent.com`                | `*`                  | `max-age=300`       | a commit; not a CDN, rate-limited |
| jsDelivr from GitHub                       | `*`                  | 7 days (`s-maxage`) | a commit, then a purge            |

A release asset cannot be fetched from a page: neither `github.com`'s redirect nor the storage it points to sends
`Access-Control-Allow-Origin`, and the file is served as an `application/octet-stream` attachment.

## Decision

- The images leave the package. `EARTH_IMAGES_URL` of `@vibeglobe/sources` is the folder they are downloaded from by
  default, `https://simonerecchia.github.io/vibeglobe-earth/`, the GitHub Pages site of the repository
  `SimoneRecchia/vibeglobe-earth`, which holds `day.webp` and `night.webp` and their credits. An image is replaced by
  committing a new file of the same name there; browsers see it within ten minutes.
- `dayImageUrl(folder?)` and `nightImageUrl(folder?)` find the images in that folder or in the application's own, for a
  network without internet.
- `createVibeGlobe` and the Vue component take `earthImages`: the folder, or `false` for no image. `earthBase` gives
  their base image and polar caps: the day image with `DAY_IMAGE_POLAR_CAPS`, or a one-pixel PNG of the day image's
  deep sea in a data URL, with caps of the same color, so the engine's required base image downloads nothing.
  `baseImageryUrl` still wins over both.

## Consequences

- The package is 0.96 MB lighter, and an image changes for every application without a release.
- An application that shows the default images reaches a third-party host: its Content Security Policy lists the
  folder's origin in `connect-src`, and a network without internet hosts its own copies or passes `false`.
- To go back to ADR 0194: put the two files back in `packages/sources/src/earth/` with their records in
  `scripts/release/assets.json`, and return `new URL('../src/earth/<file>', import.meta.url).href` from the two
  functions; the comments at each changed place say what to undo.
