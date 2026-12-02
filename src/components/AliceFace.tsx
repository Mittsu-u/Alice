import "./AliceFace.css";

/**
 * Alice's face: eyes and mouth on one line, drawn in currentColor inside a
 * 112x38 box. Used in Settings (her sidebar greeting), the notch and the
 * volume and brightness bars.
 *
 * Every part (each eye, the mouth, each brow) is always the same kind of
 * path: a move and exactly four cubic curves. Only the numbers change between
 * expressions, so the browser animates the CSS `d` property and one face
 * melts into the next instead of swapping pictures. Every part is stroked with
 * round caps and joins, so lines end round; solid parts (round eyes, an open
 * mouth) are also filled, and lines are drawn out and back along themselves.
 */
export type AliceExpression =
	| "normal"
	| "happy"
	| "oh"
	| "determined"
	| "sparkly"
	| "blushing"
	| "scared"
	| "dizzy"
	| "asleep"
	| "laughing"
	| "focused"
	| "squint"
	| "wink"
	| "smug"
	| "excited"
	| "love"
	| "pout"
	| "meh"
	| "sad"
	| "curious";

const L = 36;
const R = 76;
const Y = 19;
const M = 56;
const K = 0.5523;
const STROKE = 2.2;

type P = [number, number];
const f = (n: number) => Math.round(n * 100) / 100;
const pt = ([x, y]: P) => `${f(x)} ${f(y)}`;

/** An ellipse as four cubic curves. */
function ellipse(cx: number, cy: number, rx: number, ry: number): string {
	return (
		`M${pt([cx, cy - ry])}` +
		`C${pt([cx + K * rx, cy - ry])} ${pt([cx + rx, cy - K * ry])} ${pt([cx + rx, cy])}` +
		`C${pt([cx + rx, cy + K * ry])} ${pt([cx + K * rx, cy + ry])} ${pt([cx, cy + ry])}` +
		`C${pt([cx - K * rx, cy + ry])} ${pt([cx - rx, cy + K * ry])} ${pt([cx - rx, cy])}` +
		`C${pt([cx - rx, cy - K * ry])} ${pt([cx - K * rx, cy - ry])} ${pt([cx, cy - ry])}`
	);
}

/** A four-pointed sparkle, as four cubic curves pinched at the centre. */
function star(cx: number, cy: number, r: number): string {
	const c = pt([cx, cy]);
	return (
		`M${pt([cx, cy - r])}` +
		`C${c} ${c} ${pt([cx + r, cy])}` +
		`C${c} ${c} ${pt([cx, cy + r])}` +
		`C${c} ${c} ${pt([cx - r, cy])}` +
		`C${c} ${c} ${pt([cx, cy - r])}`
	);
}

/** Two cubic segments through three points: [p0, c1a, c1b, p1, c2a, c2b, p2]. */
type Line = [P, P, P, P, P, P, P];

/** A straight two-part line (an angle) through three points. */
function angle(a: P, b: P, c: P): Line {
	return [a, a, b, b, b, c, c];
}

/** A soft curve from a through b to c. */
function curve(a: P, b: P, c: P): Line {
	const w1 = (b[0] - a[0]) * 0.45;
	const w2 = (c[0] - b[0]) * 0.45;
	return [a, [a[0] + w1, b[1] - (b[1] - a[1]) * 0.1], [b[0] - w1, b[1]], b, [b[0] + w2, b[1]], [c[0] - w2, b[1] - (b[1] - c[1]) * 0.1], c];
}

/**
 * A line, drawn out along its two segments and back again, so it has no area
 * and its stroke (with round caps) is what shows. Four cubic curves.
 */
function line(l: Line): string {
	return (
		`M${pt(l[0])}` +
		`C${pt(l[1])} ${pt(l[2])} ${pt(l[3])}` +
		`C${pt(l[4])} ${pt(l[5])} ${pt(l[6])}` +
		`C${pt(l[5])} ${pt(l[4])} ${pt(l[3])}` +
		`C${pt(l[2])} ${pt(l[1])} ${pt(l[0])}`
	);
}

/** An open mouth: a flat top and a round bottom, as four cubic curves. */
function grin(w: number, top: number, depth: number): string {
	const y0 = Y + top;
	return (
		`M${pt([M - w, y0])}` +
		`C${pt([M - w / 2, y0])} ${pt([M - w / 2, y0])} ${pt([M, y0])}` +
		`C${pt([M + w / 2, y0])} ${pt([M + w / 2, y0])} ${pt([M + w, y0])}` +
		`C${pt([M + w, y0 + depth * 0.9])} ${pt([M + w * 0.45, y0 + depth])} ${pt([M, y0 + depth])}` +
		`C${pt([M - w * 0.45, y0 + depth])} ${pt([M - w, y0 + depth * 0.9])} ${pt([M - w, y0])}`
	);
}

/** A spiral winding out from the centre: four quarter turns, a curve each. */
function spiral(cx: number, cy: number): string {
	const radii = [0.5, 1.6, 2.7, 3.8, 4.9];
	const at = (r: number, a: number): P => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
	const tangent = (r: number, a: number): P => [-r * Math.sin(a) * K, r * Math.cos(a) * K];
	let d = `M${pt(at(radii[0], 0))}`;
	for (let i = 0; i < 4; i++) {
		const a0 = (i * Math.PI) / 2;
		const a1 = a0 + Math.PI / 2;
		const p0 = at(radii[i], a0);
		const p3 = at(radii[i + 1], a1);
		const t0 = tangent(radii[i], a0);
		const t1 = tangent(radii[i + 1], a1);
		d += `C${pt([p0[0] + t0[0], p0[1] + t0[1]])} ${pt([p3[0] - t1[0], p3[1] - t1[1]])} ${pt(p3)}`;
	}
	return d;
}

/** A heart, point down, as four cubic curves. */
function heart(cx: number, cy: number, r: number): string {
	return (
		`M${pt([cx, cy + 0.9 * r])}` +
		`C${pt([cx - 0.2 * r, cy + 0.6 * r])} ${pt([cx - r, cy + 0.2 * r])} ${pt([cx - r, cy - 0.3 * r])}` +
		`C${pt([cx - r, cy - 0.95 * r])} ${pt([cx - 0.2 * r, cy - 1.05 * r])} ${pt([cx, cy - 0.45 * r])}` +
		`C${pt([cx + 0.2 * r, cy - 1.05 * r])} ${pt([cx + r, cy - 0.95 * r])} ${pt([cx + r, cy - 0.3 * r])}` +
		`C${pt([cx + r, cy + 0.2 * r])} ${pt([cx + 0.2 * r, cy + 0.6 * r])} ${pt([cx, cy + 0.9 * r])}`
	);
}

// The stroke is 2.2 wide, so solid shapes are drawn 1.1 smaller to end up the
// size they look.
const S = STROKE / 2;
const dot = (cx: number, cy: number, rx: number, ry = rx) => ellipse(cx, cy, Math.max(0.2, rx - S), Math.max(0.2, ry - S));

const wavy = (w: number, amp: number) =>
	line([[M - w, Y + 1], [M - w * 0.7, Y + 1 - amp], [M - w * 0.3, Y + 1 + amp], [M, Y + 1], [M + w * 0.3, Y + 1 - amp], [M + w * 0.7, Y + 1 + amp], [M + w, Y + 1]]);
const flat = (w: number, dy = 0, tilt = 0) => line(angle([M - w, Y + dy + tilt], [M, Y + dy], [M + w, Y + dy - tilt]));
const smile = (w: number, depth: number, lift = 1) => line(curve([M - w, Y - lift], [M, Y - lift + depth], [M + w, Y - lift]));
const hat = (cx: number, up: number, half = 5) => line(angle([cx - half, Y + up / 2], [cx, Y - up / 2], [cx + half, Y + up / 2]));
// Eyes turned sideways, pointing in towards the mouth: > <
const side = (cx: number, dir: 1 | -1) => line(angle([cx - 4 * dir, Y - 5], [cx + 3 * dir, Y], [cx - 4 * dir, Y + 5]));
// Brows sit above the eyes; `inward` slants them down towards the middle.
const brow = (cx: number, dir: 1 | -1, inward: number) =>
	line(angle([cx - 6 * dir, Y - 9.5], [cx - 0.5 * dir, Y - 9.5 + inward / 2], [cx + 5 * dir, Y - 9.5 + inward]));

/** A part's outline, and whether it is filled (solid) or only stroked. */
type Part = { d: string; solid: boolean };
const solid = (d: string): Part => ({ d, solid: true });
const stroked = (d: string): Part => ({ d, solid: false });

interface Shape {
	left: Part;
	right: Part;
	mouth: Part;
	leftBrow?: Part;
	rightBrow?: Part;
	blush?: boolean;
	blink?: boolean;
}

const RESTING_BROW_L = stroked(brow(L, 1, 0));
const RESTING_BROW_R = stroked(brow(R, -1, 0));

const SHAPES: Record<AliceExpression, Shape> = {
	normal: { left: solid(dot(L, Y, 4, 6)), right: solid(dot(R, Y, 4, 6)), mouth: stroked(smile(7, 3)), blink: true },
	happy: { left: stroked(hat(L, 6)), right: stroked(hat(R, 6)), mouth: stroked(smile(8, 4.5, 2)) },
	oh: { left: solid(dot(L, Y, 4)), right: solid(dot(R, Y, 4)), mouth: stroked(dot(M, Y, 2.6 + S, 3 + S)) },
	determined: {
		left: solid(dot(L, Y + 1.5, 4, 4.5)),
		right: solid(dot(R, Y + 1.5, 4, 4.5)),
		mouth: stroked(flat(5, 1)),
		leftBrow: stroked(brow(L, 1, 3.5)),
		rightBrow: stroked(brow(R, -1, 3.5))
	},
	sparkly: { left: solid(star(L, Y, 6)), right: solid(star(R, Y, 6)), mouth: stroked(smile(7, 3)) },
	blushing: { left: stroked(hat(L, 5)), right: stroked(hat(R, 5)), mouth: stroked(smile(3, 2.5)), blush: true },
	scared: { left: solid(dot(L, Y, 5.5)), right: solid(dot(R, Y, 5.5)), mouth: stroked(wavy(8, 3)) },
	// The dots of her eyes wind out into spirals (and spin, see the CSS).
	dizzy: { left: stroked(spiral(L - 1, Y)), right: stroked(spiral(R - 1, Y)), mouth: stroked(wavy(9, 3.5)) },
	// Closed eyes: a gentle curve where each eye was.
	asleep: {
		left: stroked(line(curve([L - 5, Y - 1], [L, Y + 2], [L + 5, Y - 1]))),
		right: stroked(line(curve([R - 5, Y - 1], [R, Y + 2], [R + 5, Y - 1]))),
		mouth: solid(dot(M, Y, 1.8))
	},
	laughing: { left: stroked(side(L, 1)), right: stroked(side(R, -1)), mouth: solid(grin(7 - S, -3 + S, 9 - STROKE)) },
	focused: {
		left: solid(dot(L, Y + 1.5, 5, 2)),
		right: solid(dot(R, Y - 1.5, 5, 2)),
		mouth: stroked(flat(5, 1, 1.2)),
		rightBrow: stroked(line(angle([R - 4, Y - 8.5], [R + 1, Y - 9.5], [R + 6, Y - 11])))
	},
	squint: { left: stroked(side(L, 1)), right: stroked(side(R, -1)), mouth: stroked(flat(5)) },
	// One eye open, the other closed in a happy curve.
	wink: {
		left: solid(dot(L, Y, 4, 6)),
		right: stroked(line(curve([R - 5, Y + 1], [R, Y - 2.5], [R + 5, Y + 1]))),
		mouth: stroked(smile(7, 3.5))
	},
	// Half-lidded, with a crooked little smile: "I know".
	smug: {
		left: solid(dot(L, Y + 1.5, 4.5, 2.8)),
		right: solid(dot(R, Y + 1.5, 4.5, 2.8)),
		mouth: stroked(line(curve([M - 6, Y], [M + 1, Y + 2.5], [M + 7, Y - 2.5]))),
		rightBrow: stroked(line(angle([R - 5, Y - 8], [R, Y - 9.5], [R + 5, Y - 9])))
	},
	// Big eyes and an open grin.
	excited: { left: solid(dot(L, Y - 0.5, 4.8, 6.8)), right: solid(dot(R, Y - 0.5, 4.8, 6.8)), mouth: solid(grin(6 - S, -2 + S, 7 - STROKE)) },
	love: { left: solid(heart(L, Y, 6.2 - S)), right: solid(heart(R, Y, 6.2 - S)), mouth: stroked(smile(6, 3)) },
	// A little frown.
	pout: { left: solid(dot(L, Y, 4, 6)), right: solid(dot(R, Y, 4, 6)), mouth: stroked(line(curve([M - 5, Y + 2], [M, Y - 1.5], [M + 5, Y + 2]))) },
	// Droopy lids and a straight mouth: "meh".
	meh: { left: solid(dot(L, Y + 2, 4.5, 2.4)), right: solid(dot(R, Y + 2, 4.5, 2.4)), mouth: stroked(flat(4, 1.5)) },
	// Brows raised in the middle, a frown.
	sad: {
		left: solid(dot(L, Y + 1, 3.6, 5)),
		right: solid(dot(R, Y + 1, 3.6, 5)),
		mouth: stroked(line(curve([M - 5, Y + 3], [M, Y], [M + 5, Y + 3]))),
		leftBrow: stroked(brow(L, 1, -3)),
		rightBrow: stroked(brow(R, -1, -3))
	},
	// One eye a bit bigger under a raised brow, and a small "o".
	curious: {
		left: solid(dot(L, Y + 0.5, 3.8, 5.5)),
		right: solid(dot(R, Y - 0.5, 4.6, 6.6)),
		mouth: solid(dot(M, Y + 1, 2.2)),
		rightBrow: stroked(line(angle([R - 5, Y - 10.5], [R, Y - 12.5], [R + 5, Y - 11.5])))
	}
};

const BLUSH = [L - 2, R]
	.map((x) => `M${x - 4} ${Y + 10}l3 -4M${x} ${Y + 10}l3 -4M${x + 4} ${Y + 10}l3 -4`)
	.join("");

/** The path as an inline style, so changing it can be animated. */
const shape = (part: Part) =>
	({ d: `path("${part.d}")`, fillOpacity: part.solid ? 1 : 0 }) as React.CSSProperties;

export function AliceFace({
	expression = "normal",
	width = 112,
	gaze,
	className
}: {
	expression?: AliceExpression;
	width?: number;
	/** Where the eyes look, each axis in -1..1 (only the resting face). */
	gaze?: { x: number; y: number };
	className?: string;
}) {
	const s = SHAPES[expression] ?? SHAPES.normal;
	const look = expression === "normal" && gaze ? `translate(${gaze.x * 3}px, ${gaze.y * 1.5}px)` : undefined;
	const partProps = (part: Part, extra = "") => ({
		className: `alice-part${extra}`,
		d: part.d,
		style: shape(part),
		fill: "currentColor",
		stroke: "currentColor",
		strokeWidth: STROKE,
		strokeLinecap: "round" as const,
		strokeLinejoin: "round" as const
	});
	return (
		<svg
			className={`alice-face-svg alice-face-svg--${expression}${className ? ` ${className}` : ""}`}
			width={width}
			height={(width * 38) / 112}
			viewBox="0 0 112 38"
			aria-hidden="true"
		>
			<g className="alice-face-gaze" style={look ? { transform: look } : undefined}>
				<g className={`alice-eyes${s.blink ? " alice-eyes--blink" : ""}`}>
					<path {...partProps(s.left, " alice-eye")} />
					<path {...partProps(s.right, " alice-eye")} />
				</g>
				<path {...partProps(s.mouth)} />
				<path {...partProps(s.leftBrow ?? RESTING_BROW_L, ` alice-brow${s.leftBrow ? " on" : ""}`)} />
				<path {...partProps(s.rightBrow ?? RESTING_BROW_R, ` alice-brow${s.rightBrow ? " on" : ""}`)} />
			</g>
			<path
				className={`alice-extra${s.blush ? " on" : ""}`}
				d={BLUSH}
				fill="none"
				stroke="currentColor"
				strokeOpacity={0.6}
				strokeWidth={1.6}
				strokeLinecap="round"
			/>
		</svg>
	);
}
