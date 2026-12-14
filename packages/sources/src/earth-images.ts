// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0. Copyright Simone Recchia. Free for noncommercial use;
// commercial use needs a license from the owner: https://github.com/SimoneRecchia/VibeGlobe/blob/main/COMMERCIAL.md
import type { Attribution, ImageryLayerOptions, PolarCapColors } from '@vibeglobe/core';
import { mercatorImage } from './mercator-image.js';

/**
 * The folder the two images of the whole Earth are downloaded from by default (ADR 0198): the GitHub Pages site of
 * `SimoneRecchia/vibeglobe-earth`, holding `day.webp` and `night.webp`. An image is replaced there, with no release of
 * the package. An application passes its own folder, or `false` for no image, as `earthImages`.
 *
 * Before ADR 0198 the images shipped in the package (ADR 0194). To ship them again: put `day.webp` and `night.webp`
 * back in `src/earth/` with their records in `scripts/release/assets.json`, and make {@link dayImageUrl} and
 * {@link nightImageUrl} return `new URL('../src/earth/day.webp', import.meta.url).href` (`night.webp`) again.
 */
export const EARTH_IMAGES_URL = 'https://simonerecchia.github.io/vibeglobe-earth/';

const inFolder = (folder: string, file: string): string => `${folder.replace(/\/?$/, '/')}${file}`;

/**
 * The world by day in `folder` (default {@link EARTH_IMAGES_URL}): NASA Blue Marble with shaded relief and bathymetry
 * (public domain, from NASA GIBS), equirectangular, 4096 × 2048 pixels in WebP (0.85 MB), sharp to about level 4. It
 * is the base image of `createVibeGlobe` and of the Vue component when they are given none.
 */
export const dayImageUrl = (folder: string = EARTH_IMAGES_URL): string => inFolder(folder, 'day.webp');

/** The credit of {@link dayImageUrl}'s image. */
export const DAY_IMAGE_CREDIT: Attribution = {
  text: "Imagery: NASA Blue Marble, from NASA's Global Imagery Browse Services (GIBS), part of NASA's ESDIS",
  url: 'https://www.earthdata.nasa.gov/gibs',
};

const DEEP_SEA = '#0e295a';

/** The polar caps that continue {@link dayImageUrl}'s image beyond ±85.05°: its deep sea north, its ice south. */
export const DAY_IMAGE_POLAR_CAPS: PolarCapColors = { north: DEEP_SEA, south: '#eeefef' };

/**
 * City lights by night in `folder` (default {@link EARTH_IMAGES_URL}): NASA Black Marble 2016 (VIIRS, public domain)
 * in Web Mercator, 2048 × 2048 pixels in WebP (0.1 MB).
 */
export const nightImageUrl = (folder: string = EARTH_IMAGES_URL): string => inFolder(folder, 'night.webp');

/** One pixel of the day image's deep sea, {@link DEEP_SEA}. */
const SEA_IMAGE_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPg04wCAADaAJKv4l7yAAAAAElFTkSuQmCC';

/**
 * The base image and polar caps for `earthImages` (ADR 0198): the day image from that folder (default
 * {@link EARTH_IMAGES_URL}) with {@link DAY_IMAGE_POLAR_CAPS}, or with `false` nothing downloaded, the globe a plain
 * sea of the day image's deep-sea color (a 1 × 1 PNG in a data URL) up to the poles. To go back to the day image
 * shipped in the package, see {@link EARTH_IMAGES_URL}.
 */
export function earthBase(earthImages?: string | false): { baseImageryUrl: string; polarCapColors: PolarCapColors } {
  if (earthImages !== false) return { baseImageryUrl: dayImageUrl(earthImages), polarCapColors: DAY_IMAGE_POLAR_CAPS };
  return { baseImageryUrl: SEA_IMAGE_URL, polarCapColors: { north: DEEP_SEA, south: DEEP_SEA } };
}

/** The id of the {@link nightLights} layer, to show or hide it with `globe.imageryLayers.set`. */
export const NIGHT_LIGHTS_ID = 'night-lights';

/** Levels cut at full resolution from a 2048-pixel image: it is seen only from afar. */
const NIGHT_LEVELS = 3;

/**
 * The night side's city lights as an imagery layer (`blend: 'night'`, shown with `AtmosphereSettings.dayNight`): the
 * Black Marble of {@link EARTH_IMAGES_URL}, or `image`, the application's own Web Mercator image of the whole world.
 */
export function nightLights(image: string = nightImageUrl()): ImageryLayerOptions {
  return {
    id: NIGHT_LIGHTS_ID,
    blend: 'night',
    harmonize: false,
    sources: [
      mercatorImage({
        id: NIGHT_LIGHTS_ID,
        image,
        maxLevel: NIGHT_LEVELS,
        attribution: [
          { text: 'Night lights: NASA Black Marble', url: 'https://earthobservatory.nasa.gov/features/NightLights' },
        ],
      }),
    ],
  };
}
