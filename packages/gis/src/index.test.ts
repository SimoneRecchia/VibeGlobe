// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0. Copyright Simone Recchia. Free for noncommercial use;
// commercial use needs a license from the owner: https://github.com/SimoneRecchia/VibeGlobe/blob/main/COMMERCIAL.md
import { describe, expect, it } from 'vitest';
import * as gis from './index.js';

describe('@vibeglobe/gis', () => {
  it('exports generic GIS functions and nothing of one application domain, such as solar tables (F692)', () => {
    expect(Object.keys(gis).sort()).toEqual(
      expect.arrayContaining(['formatCoordinate', 'gridLines', 'measureDistance', 'parseCoordinate', 'toUtm']),
    );
    for (const name of Object.keys(gis)) expect(name).not.toMatch(/panel|solar|turbine|inverter/i);
  });
});
