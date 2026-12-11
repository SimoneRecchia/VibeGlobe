// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0. Copyright Simone Recchia. Free for noncommercial use;
// commercial use needs a license from the owner: https://github.com/SimoneRecchia/VibeGlobe/blob/main/COMMERCIAL.md

/** How drags move the camera, set by the controls on the `NavigationApi` (F620, F623). */
export interface NavigationModeSettings {
  /**
   * How a drag moves the camera: 'free' (the default) turns the globe as a trackball, so the grabbed point stays under
   * the cursor over the poles and the heading turns with it; 'north-up' holds the heading, horizontal drags turning
   * about the polar axis and vertical ones changing latitude up to {@link NavigationModeSettings.northUpMaxLatitudeDeg}. Any other value acts
   * as 'free'.
   */
  navigationMode?: 'free' | 'north-up';
  /**
   * The highest latitude, degrees, of the point a 'north-up' camera looks at (default 85; above 0 and below 90, the
   * controls validate it): drags and zooms stop there, short of the pole, where the view would spin about it.
   */
  northUpMaxLatitudeDeg?: number;
  /**
   * The tilt policy (F625), which the controls write: `[0]` the distance from the eye to the point looked at beyond
   * which the view is flat and cannot tilt, meters (0, the default: no policy), `[1]` the distance within which the
   * automatic tilt rises, reaching `[2]` (radians) at a quarter of it, and `[4]` the octaves from the lock to where
   * the policy stops capping the tilt (F641; 0: one). The engine writes `[3]` each frame, 1 while the camera may tilt
   * and 0 beyond the lock, and `[5]`, the largest tilt the frame allowed, radians (F642).
   */
  readonly tiltPolicy?: Float64Array;
}
