// F712: two images of the whole Earth, defaults an application may replace (ADR 0194); downloaded from a folder the
// application chooses, or none (ADR 0198).
import { describe, expect, it, vi } from 'vitest';
import type { MercatorImageOptions } from './mercator-image.js';

const made: MercatorImageOptions[] = [];
vi.mock('./mercator-image.js', () => ({
  mercatorImage: (options: MercatorImageOptions) => (made.push(options), { id: options.id }),
}));

const { DAY_IMAGE_POLAR_CAPS, dayImageUrl, EARTH_IMAGES_URL, earthBase, NIGHT_LIGHTS_ID, nightImageUrl, nightLights } =
  await import('./earth-images.js');

describe('the images of the Earth (F712, ADR 0198)', () => {
  it('finds the day and night images in the default folder, or in the one given', () => {
    expect([dayImageUrl(), nightImageUrl()]).toEqual([`${EARTH_IMAGES_URL}day.webp`, `${EARTH_IMAGES_URL}night.webp`]);
    expect(dayImageUrl('/earth')).toBe('/earth/day.webp');
    expect(nightImageUrl('https://cdn.example.com/earth/')).toBe('https://cdn.example.com/earth/night.webp');
  });

  it('starts on the day image and its polar caps, or with false on a plain sea that downloads nothing', () => {
    expect(earthBase()).toEqual({ baseImageryUrl: dayImageUrl(), polarCapColors: DAY_IMAGE_POLAR_CAPS });
    expect(earthBase('/earth/').baseImageryUrl).toBe('/earth/day.webp');
    const { baseImageryUrl, polarCapColors } = earthBase(false);
    const png = Buffer.from(baseImageryUrl.replace('data:image/png;base64,', ''), 'base64');
    expect([png.toString('latin1', 1, 4), png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual(['PNG', 1, 1]);
    const sea = DAY_IMAGE_POLAR_CAPS.north;
    expect(polarCapColors).toEqual({ north: sea, south: sea });
  });

  it('lights the night side with the shipped image, or with the one given', () => {
    expect(nightLights()).toMatchObject({ id: NIGHT_LIGHTS_ID, blend: 'night', harmonize: false });
    nightLights('/lights.webp');
    expect(made.map((options) => options.image)).toEqual([nightImageUrl(), '/lights.webp']);
    expect(made[0]).toMatchObject({ id: NIGHT_LIGHTS_ID, maxLevel: 3 });
  });
});
