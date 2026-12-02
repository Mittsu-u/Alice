import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AliceFace, type AliceExpression } from "../components/AliceFace";
import { ALICE_VARIANTS, announceSettingsOpen, useAliceHome } from "../aliceWhereabouts";
import { t, useTranslation } from "../i18n";

/** What a changed setting was: a switch turned on or off, or anything else. */
export type AliceNudge = { n: number; kind: "on" | "off" | "other" };

// Her resting face on each tab.
const TAB_MOOD: Record<string, AliceExpression> = {
	game: "determined",
	appearance: "sparkly",
	about: "blushing"
};

// Her faces for a switch turned on, one turned off, and any other change.
const NUDGE_FACES: Record<AliceNudge["kind"], AliceExpression[]> = {
	on: ["happy", "wink", "excited", "love", "smug", "sparkly"],
	off: ["oh", "pout", "meh", "sad"],
	other: ["curious", "wink", "smug", "happy", "excited"]
};

const SLEEP_AFTER_MS = 60_000;
const DIZZY_SWITCHES = 4; // tab changes...
const DIZZY_WINDOW_MS = 1600; // ...within this long

/**
 * Alice greeting at the top of Settings' sidebar: her face as a small notch.
 * She follows the cursor with her eyes, reacts to each changed setting (happy
 * when a switch goes on, "oh" when it goes off), has a face for some tabs, gets
 * scared when the cursor is on Quit, dizzy when tabs change too fast, focused
 * while you type or record a shortcut, laughs when clicked, and falls asleep
 * when nothing moves for a minute.
 */
export function AliceHost({ nudge, tab }: { nudge: AliceNudge; tab: string }) {
	useTranslation();
	const faceRef = useRef<HTMLButtonElement>(null);
	const [reaction, setReaction] = useState<AliceExpression | null>(null);
	const [gaze, setGaze] = useState({ x: 0, y: 0 });
	const [asleep, setAsleep] = useState(false);
	const [scared, setScared] = useState(false);
	const [focused, setFocused] = useState(false);
	const reactionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const tabSwitches = useRef<number[]>([]);
	// Only one Alice: she came here from the notch, and steps out to ride
	// along with a volume or brightness bar.
	const { home } = useAliceHome("settings");
	const here = home === "settings";
	useEffect(() => {
		announceSettingsOpen();
	}, []);

	const react = (expression: AliceExpression, ms: number) => {
		setReaction(expression);
		if (reactionTimer.current) clearTimeout(reactionTimer.current);
		reactionTimer.current = setTimeout(() => setReaction(null), ms);
	};

	// A changed setting: a face picked from a few that fit (never the same
	// one twice in a row), so she doesn't feel like a switch herself.
	const lastNudgeFace = useRef<AliceExpression | null>(null);
	useEffect(() => {
		if (nudge.n === 0) return;
		const options = NUDGE_FACES[nudge.kind].filter((face) => face !== lastNudgeFace.current);
		const face = options[Math.floor(Math.random() * options.length)];
		lastNudgeFace.current = face;
		react(face, face === "excited" || face === "love" ? 1400 : 1100);
	}, [nudge]);

	// Too many tab changes in a row make her dizzy.
	const firstTab = useRef(true);
	useEffect(() => {
		if (firstTab.current) {
			firstTab.current = false;
			return;
		}
		const now = Date.now();
		tabSwitches.current = [...tabSwitches.current.filter((at) => now - at < DIZZY_WINDOW_MS), now];
		if (tabSwitches.current.length >= DIZZY_SWITCHES) {
			tabSwitches.current = [];
			react("dizzy", 1800);
		}
	}, [tab]);

	// Gaze, sleep, and the cursor on Quit.
	useEffect(() => {
		let sleepTimer = setTimeout(() => setAsleep(true), SLEEP_AFTER_MS);
		const wake = () => {
			setAsleep(false);
			clearTimeout(sleepTimer);
			sleepTimer = setTimeout(() => setAsleep(true), SLEEP_AFTER_MS);
		};
		const onMove = (e: MouseEvent) => {
			wake();
			const box = faceRef.current?.getBoundingClientRect();
			if (!box) return;
			const dx = e.clientX - (box.left + box.width / 2);
			const dy = e.clientY - (box.top + box.height / 2);
			setGaze({
				x: Math.max(-1, Math.min(1, dx / 300)),
				y: Math.max(-1, Math.min(1, dy / 200))
			});
		};
		const onOver = (e: MouseEvent) => {
			setScared(!!(e.target as HTMLElement | null)?.closest?.(".title-btn--quit"));
		};
		const onLeave = () => setScared(false);
		window.addEventListener("mousemove", onMove);
		window.addEventListener("keydown", wake);
		window.addEventListener("wheel", wake);
		document.addEventListener("mouseover", onOver);
		document.documentElement.addEventListener("mouseleave", onLeave);
		return () => {
			clearTimeout(sleepTimer);
			window.removeEventListener("mousemove", onMove);
			window.removeEventListener("keydown", wake);
			window.removeEventListener("wheel", wake);
			document.removeEventListener("mouseover", onOver);
			document.documentElement.removeEventListener("mouseleave", onLeave);
		};
	}, []);

	// Typing in a field or recording a shortcut.
	useEffect(() => {
		const check = () => {
			const active = document.activeElement as HTMLInputElement | null;
			const typing =
				!!active &&
				(active.tagName === "TEXTAREA" ||
					(active.tagName === "INPUT" && !["checkbox", "radio", "range", "color"].includes(active.type)));
			setFocused(typing || !!document.querySelector(".settings-keys.recording"));
		};
		const id = setInterval(check, 300);
		return () => clearInterval(id);
	}, []);

	useEffect(
		() => () => {
			if (reactionTimer.current) clearTimeout(reactionTimer.current);
		},
		[]
	);

	const expression: AliceExpression = asleep
		? "asleep"
		: (reaction ?? (scared ? "scared" : focused ? "focused" : (TAB_MOOD[tab] ?? "normal")));

	const line = asleep
		? t("ui.alice.sleeping")
		: scared
			? t("ui.alice.leaving")
			: tab === "about" && !reaction
				? t("ui.alice.aboutMe")
				: t("ui.alice.whatToAdjust");

	return (
		<div className="alice-host">
			<button
				ref={faceRef}
				type="button"
				className={`alice-face${asleep ? " alice-face--asleep" : ""}`}
				aria-label="Alice"
				onClick={() => {
					setAsleep(false);
					react("laughing", 1300);
				}}
			>
				<AnimatePresence custom={home}>
					{here && (
						<motion.span
							key="alice"
							className="alice-face-slot"
							variants={ALICE_VARIANTS}
							custom={home}
							initial="away"
							animate="here"
							exit="leave"
						>
							<AliceFace expression={expression} width={104} gaze={gaze} />
						</motion.span>
					)}
				</AnimatePresence>
				{here && asleep && (
					<span className="alice-zz" aria-hidden="true">
						z<small>z</small>
					</span>
				)}
			</button>
			<div className="alice-greeting">
				<strong>{here ? t("ui.alice.hello") : t("ui.alice.away")}</strong>
				<span>{here ? line : t("ui.alice.backSoon")}</span>
			</div>
		</div>
	);
}

/** Alice's flower, drawn in the current text colour (the tile) and background. */
export function AliceLogo({ size = 22 }: { size?: number }) {
	return (
		<svg className="alice-logo" width={size} height={size} viewBox="0 0 1024 1024" aria-hidden="true">
			<rect x="32" y="32" width="960" height="960" rx="232" fill="currentColor" />
			<g className="alice-logo-flower">
				{[0, 60, 120, 180, 240, 300].map((angle) => (
					<ellipse key={angle} cx="512" cy="338" rx="96" ry="176" transform={`rotate(${angle} 512 512)`} />
				))}
			</g>
			<circle cx="512" cy="512" r="70" fill="currentColor" />
		</svg>
	);
}
