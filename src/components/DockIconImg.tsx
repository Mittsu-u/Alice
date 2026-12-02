import { useState, type ImgHTMLAttributes, type SyntheticEvent } from "react";

// Icons that bring their own square plate (many Store and Electron apps) sit
// awkwardly among the dock's shaped icons. Their corners are opaque, which a
// transparent-background icon's never are, so they're detected from the pixels
// and rounded to match. Results are cached per image source.
const squaredCache = new Map<string, boolean>();

function hasOpaqueCorners(img: HTMLImageElement): boolean {
	const size = 32;
	const canvas = document.createElement("canvas");
	canvas.width = size;
	canvas.height = size;
	const ctx = canvas.getContext("2d", { willReadFrequently: true });
	if (!ctx) return false;
	ctx.drawImage(img, 0, 0, size, size);
	// One pixel in from each corner, so an antialiased edge doesn't count.
	const corners = [
		[1, 1],
		[size - 2, 1],
		[1, size - 2],
		[size - 2, size - 2]
	];
	let opaque = 0;
	for (const [x, y] of corners) {
		if (ctx.getImageData(x, y, 1, 1).data[3] > 200) opaque++;
	}
	// Three of four: a badge or notch in one corner still counts as a plate.
	return opaque >= 3;
}

export function DockIconImg({
	src,
	className,
	onLoad,
	...rest
}: ImgHTMLAttributes<HTMLImageElement> & { src: string }) {
	const [squared, setSquared] = useState(() => squaredCache.get(src) ?? false);

	const handleLoad = (e: SyntheticEvent<HTMLImageElement>) => {
		let result = squaredCache.get(src);
		if (result === undefined) {
			try {
				result = hasOpaqueCorners(e.currentTarget);
			} catch {
				// A cross-origin image taints the canvas; leave it as it is.
				result = false;
			}
			squaredCache.set(src, result);
		}
		setSquared(result);
		onLoad?.(e);
	};

	return (
		<img
			{...rest}
			src={src}
			className={[className, squared ? "dock-icon-squared" : ""].filter(Boolean).join(" ")}
			onLoad={handleLoad}
		/>
	);
}
