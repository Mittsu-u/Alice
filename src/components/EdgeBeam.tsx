import { useEffect, useRef } from "react";

/** `rgb(r g b)` with an alpha, for gradient stops. */
function withAlpha(color: string, alpha: number): string {
	const m = color.match(/^rgb\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)\s*\)$/);
	return m ? `rgba(${m[1]}, ${m[2]}, ${m[3]}, ${alpha})` : color;
}

/**
 * A light running along the screen's top edge from `fromX` to `toX` (CSS px in
 * the notch's container), drawn frame by frame on a canvas: a bright head
 * exactly where the light is, and a short tail of the path it just passed,
 * fading behind it. Nothing else of the path is lit. When the head arrives,
 * the tail gathers into it and the head fades into the dot (or the notch).
 */
export function EdgeBeam({
	fromX,
	toX,
	color,
	scale,
	intensity = 1,
	duration = 520,
	onArrive,
	onDone
}: {
	fromX: number;
	toX: number;
	/** An opaque `rgb(r g b)` colour. */
	color: string;
	scale: number;
	/** 0-1: how bright the light is (dimmer with nothing playing). */
	intensity?: number;
	duration?: number;
	/** The head reached `toX`: what it carries can appear now. */
	onArrive?: () => void;
	/** The light has faded out completely. */
	onDone?: () => void;
}) {
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const onArriveRef = useRef(onArrive);
	onArriveRef.current = onArrive;
	const onDoneRef = useRef(onDone);
	onDoneRef.current = onDone;
	const MARGIN = 60;
	const HEIGHT = 44;
	const left = Math.min(fromX, toX) - MARGIN;
	const width = Math.abs(toX - fromX) + MARGIN * 2;

	useEffect(() => {
		const canvas = canvasRef.current;
		const ctx = canvas?.getContext("2d");
		if (!canvas || !ctx) return;
		const ratio = (window.devicePixelRatio || 1) * scale;
		canvas.width = Math.ceil(width * ratio);
		canvas.height = Math.ceil(HEIGHT * ratio);
		ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

		// Same easing as the rest of the notch: quick start, gentle landing.
		const ease = (t: number) => {
			const c = Math.min(1, Math.max(0, t));
			return 1 - Math.pow(1 - c, 3);
		};
		const from = fromX - left;
		const to = toX - left;
		const at = (t: number) => from + (to - from) * ease(t);
		// How far behind the head the tail reaches, as a share of the trip.
		const TAIL = 0.22;
		// Time runs from the first frame drawn, and a slow frame (the page busy
		// re-rendering) advances it by at most two frames' worth, so a hitch
		// slows the light for a moment instead of making it jump or skip.
		let elapsed = 0;
		let previous: number | null = null;
		let arrived = false;
		let frame = 0;

		const draw = (now: number) => {
			elapsed += previous === null ? 0 : Math.min(now - previous, 34);
			previous = now;
			const t = elapsed / duration;
			if (!arrived && t >= 1) {
				arrived = true;
				onArriveRef.current?.();
			}
			ctx.clearRect(0, 0, width, HEIGHT);
			ctx.globalCompositeOperation = "lighter";

			const headX = at(t);
			const tailX = at(t - TAIL);
			// Fade in briefly at the start; the head fades out once the tail
			// has gathered into it.
			const fadeIn = Math.min(1, t / 0.12);
			const landing = Math.max(0, (t - 1) / TAIL);
			const alpha = fadeIn * (1 - landing);

			// The tail: the edge line and a soft glow under it, fading from
			// nothing at its end to full at the head.
			if (Math.abs(headX - tailX) > 0.5) {
				const line = ctx.createLinearGradient(tailX, 0, headX, 0);
				line.addColorStop(0, "transparent");
				line.addColorStop(1, color);
				ctx.globalAlpha = alpha * intensity;
				ctx.fillStyle = line;
				ctx.fillRect(Math.min(tailX, headX), 0, Math.abs(headX - tailX), 2);

				// A blurred band under the line, graded along the tail like it.
				ctx.save();
				ctx.filter = "blur(5px)";
				ctx.globalAlpha = alpha * 0.45 * intensity;
				ctx.fillStyle = line;
				ctx.fillRect(Math.min(tailX, headX), 0, Math.abs(headX - tailX), 9);
				ctx.restore();
			}

			// The head: a soft glow, a long thin flare along the edge, and a
			// near-white core, all centred exactly where the light is.
			ctx.globalAlpha = alpha * intensity;
			const glow = ctx.createRadialGradient(headX, 0, 0, headX, 0, 22);
			glow.addColorStop(0, color);
			glow.addColorStop(0.45, withAlpha(color, 0.35));
			glow.addColorStop(1, "transparent");
			ctx.fillStyle = glow;
			ctx.fillRect(headX - 22, 0, 44, 22);

			ctx.save();
			ctx.translate(headX, 0);
			ctx.scale(3.2, 1);
			const flare = ctx.createRadialGradient(0, 0, 0, 0, 0, 10);
			flare.addColorStop(0, "rgba(255, 255, 255, 0.9)");
			flare.addColorStop(0.4, color);
			flare.addColorStop(1, "transparent");
			ctx.fillStyle = flare;
			ctx.fillRect(-10, 0, 20, 10);
			ctx.restore();

			const core = ctx.createRadialGradient(headX, 0, 0, headX, 0, 6);
			core.addColorStop(0, "rgba(255, 255, 255, 0.95)");
			core.addColorStop(1, "transparent");
			ctx.fillStyle = core;
			ctx.fillRect(headX - 6, 0, 12, 6);

			if (t < 1 + TAIL) frame = requestAnimationFrame(draw);
			else {
				ctx.clearRect(0, 0, width, HEIGHT);
				onDoneRef.current?.();
			}
		};
		frame = requestAnimationFrame(draw);
		return () => cancelAnimationFrame(frame);
	}, [fromX, toX, color, scale, intensity, duration, left, width]);

	return (
		<canvas
			ref={canvasRef}
			className="notch-edge-beam"
			style={{ left, width, height: HEIGHT }}
			aria-hidden="true"
		/>
	);
}
