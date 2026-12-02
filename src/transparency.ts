// Notch and dock transparency (Settings > Appearance): 0% solid, 100% clear.
//
// Older versions stored a percentage of the theme's opacity instead
// ("bloom-notch-opacity", "bloom-dock-opacity"). Until a transparency is
// saved, it is worked out from those so the notch and dock look the same.

export const DEFAULT_TRANSPARENCY = 20;

// The volume and brightness bars (Settings > Overlays) start out solid.
export const DEFAULT_OVERLAY_TRANSPARENCY = 0;

function clampPercent(value: number): number {
	return Math.min(100, Math.max(0, Math.round(value)));
}

/** The transparency an older version showed: theme opacity x the scale. */
export function legacyTransparency(
	themeOpacity: string | null | undefined,
	scalePercent: string | null | undefined
): number {
	const op = parseFloat(themeOpacity ?? "");
	const base = Number.isFinite(op) ? op : 0.8;
	const scale = parseInt(scalePercent ?? "") || 100;
	const alpha = Math.min(1, Math.max(0, (base * scale) / 100));
	return clampPercent((1 - alpha) * 100);
}

/** A saved transparency, or the one an older version showed. */
export function readTransparency(
	saved: string | null | undefined,
	themeOpacity: string | null | undefined,
	legacyScale: string | null | undefined
): number {
	const value = parseInt(saved ?? "");
	if (Number.isFinite(value)) return clampPercent(value);
	return legacyTransparency(themeOpacity, legacyScale);
}

/** The background alpha (0..1) for a transparency. */
export function transparencyAlpha(transparency: number): number {
	return (100 - clampPercent(transparency)) / 100;
}
