import { motion, AnimatePresence, useAnimation } from "framer-motion";
import { useEffect, useLayoutEffect, useState, useCallback, useMemo, useRef, memo } from "react";
import { emit, listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { getVersion } from "@tauri-apps/api/app";
import type { UpdateCheckResult } from "./updater";
import { batteryTooltip, type BatteryDetails } from "./batteryTooltip";
import { createRegionSender, measureElements, notchPillBox, type RegionRect } from "./windowRegion";
import "./App.css";
import { useOnboardingReveal } from "./hooks/useOnboardingReveal";
import { initTheme } from "./theme";
import {
	PlayIcon,
	PauseIcon,
	SkipBackIcon,
	SkipForwardIcon,
	VolumeLowIcon,
	VolumeHighIcon,
	MusicNoteIcon,
	HeadphonesIcon
} from "./icons";
import { CompactMediaPlayer } from "./CompactMediaPlayer";
import { EdgeBeam } from "./components/EdgeBeam";
import { useWeather } from "./hooks/useWeather";
import { useSettingsSync } from "./hooks/useSettingsSync";
import { t, tCount, resolveLanguage, setLocale, useTranslation, getLocale } from "./i18n";
import { useTrailingThrottle } from "./hooks/useTrailingThrottle";
import { useAnnouncement } from "./hooks/useAnnouncement";
import { useAgentAlerts } from "./hooks/useAgentAlerts";
import { AGENT_NAMES } from "./agentAlerts";
import { AgentAlert, AgentLogo } from "./components/AgentAlert";
import { reloadIfMirrorWasStale } from "./hooks/settingsMirror";
import { openUrl } from "@tauri-apps/plugin-opener";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { startDrag } from "@crabnebula/tauri-plugin-drag";
import type { WidgetConfig } from "./components/StatusWidgetConfig";
import { AliceFace } from "./components/AliceFace";
import { ALICE_VARIANTS, useAliceHome } from "./aliceWhereabouts";
import { EdgeSurface } from "./components/EdgeSurface";
import { ShelfTypeIcon } from "./components/ShelfTypeIcon";
import { WifiPanel } from "./components/WifiPanel";
import { BluetoothPanel } from "./components/BluetoothPanel";
import { DeviceArt, DeviceArtDefs } from "./devices/DeviceArt";
import { deviceArtFor } from "./devices/deviceArtFor";
import { deviceLookFor } from "./devices/deviceLooks";
import type { BudLevel, BudsBattery } from "./devices/connectedDevices";
import { ConnectedDevicesPanel } from "./components/ConnectedDevicesPanel";
import { Calendar, calendarRows } from "./components/Calendar";
import { useConnectedDevices } from "./hooks/useConnectedDevices";
import { isWiredAudio, usbArtFor, usbDisplayName, type UsbIdentity } from "./devices/usbArtFor";
import type { DeviceArtKey } from "./devices/art";
import {
	Cpu,
	MemoryStick,
	HardDrive,
	ArrowUpDown,
	BellRing,
	Play,
	Pause,
	RotateCcw,
	Megaphone,
	Type,
	X,
	ChevronLeft,
	ChevronRight,
	Inbox,
	Music,
	Zap,
	VolumeX,
	Volume,
	Volume1,
	Volume2,
	SunDim,
	SunMedium,
	Sun,
	Smartphone,
	Check,
	Gamepad2
} from "lucide-react";
import { PhoneShare, SaveRing } from "./components/PhoneShare";
import { readTransparency, transparencyAlpha } from "./transparency";

/**
 * The notch has two kinds of content:
 * - Panels are tools the user chooses. A click opens the last-used panel by
 *   default, or a selected fixed panel when panel memory is turned off.
 * - Live activities (music, a set timer, a filled shelf) show a compact form in
 *   the pill or a bubble beside it, and opening one shows its own view, which
 *   stands alone (no panel arrows) and is never remembered as the last panel.
 *   Dragging files onto the notch also opens the shelf. Wheel/swipe switches
 *   between tool panels, including when a live activity occupies the pill.
 */
type NotchPanel = "calendar" | "command-center" | "devices";
// Dot mode: how long the light takes to travel, and the phase that holds it
// (the travel plus its tail gathering into the head).
const BEAM_DURATION = 520;
// The orb the notch gathers into before turning into light: its size and how
// far it hangs below the top edge.
const ORB_SIZE = 16;
const ORB_DROP = 7;
// Corner to corner crosses the whole screen, so the light takes longer.
const MOVE_BEAM_DURATION = 800;

const NOTCH_PANELS: readonly NotchPanel[] = ["calendar", "command-center", "devices"];
const asNotchPanel = (value: unknown): NotchPanel | null =>
	NOTCH_PANELS.includes(value as NotchPanel) ? (value as NotchPanel) : null;

// The Connected devices panel grows with its list between these heights;
// the maximum is the size the panel had before it grew to fit.
const COMMAND_CENTER_WIDTH = 375;
// Alice's face beside the collapsed clock, and the room it takes with its gap.
const NOTCH_FACE_WIDTH = 46;
const NOTCH_FACE_ROOM = NOTCH_FACE_WIDTH + 8;
// The row above the open music player where her face sits, and its size.
const MUSIC_ALICE_ROW = 32;
const MUSIC_FACE_WIDTH = 68;
const DEVICES_MIN_HEIGHT = 150;
const DEVICES_MAX_HEIGHT = 300;

// Timer limit: like a microwave, up to 99 minutes and 99 seconds.
const MAX_TIMER_SECONDS = 99 * 60 + 99;
// Each wheel notch over the clock adds or takes away a minute.
const TIMER_WHEEL_STEP = 60;

// Accept both mm:ss and compact digits, microwave style: the last two digits
// are seconds and may go up to 99 ("130" -> 1:30, "99" -> 1:39).
const timerDigitsToSeconds = (value: string): number | null => {
	if (!/^\d{1,4}$/.test(value) && !/^\d{1,2}:\d{1,2}$/.test(value)) return null;
	const [minutes, seconds] = value.includes(":")
		? value.split(":")
		: [value.slice(0, -2) || "0", value.slice(-2)];
	const total = Number(minutes) * 60 + Number(seconds);
	return total > 0 && total <= MAX_TIMER_SECONDS ? total : null;
};

const timerSecondsToDigits = (seconds: number): string => {
	const mins = Math.floor(seconds / 60);
	const secs = seconds % 60;
	return `${mins}${secs.toString().padStart(2, "0")}`.replace(/^0+(?=\d)/, "");
};

const formatTimerDigits = (digits: string): string => {
	digits = digits.replace(/\D/g, "");
	if (!digits) return "0:00";
	const secs = digits.slice(-2).padStart(2, "0");
	const mins = parseInt(digits.slice(0, -2) || "0", 10);
	return `${mins}:${secs}`;
};

// Completion chime for the Pomodoro timer. Synthesized with the Web Audio API
// so no audio asset is needed; created on the Start click so the webview's
// autoplay policy lets it play when the timer ends.
let timerChimeCtx: AudioContext | null = null;

const getTimerChimeCtx = (): AudioContext | null => {
	try {
		if (!timerChimeCtx) timerChimeCtx = new AudioContext();
		if (timerChimeCtx.state === "suspended") timerChimeCtx.resume().catch(() => {});
		return timerChimeCtx;
	} catch {
		return null;
	}
};

const playTimerChime = () => {
	const ctx = getTimerChimeCtx();
	if (!ctx) return;
	const start = ctx.currentTime + 0.02;
	const master = ctx.createGain();
	master.gain.value = 0.45;
	master.connect(ctx.destination);

	// Soft rising bell arpeggio (A5–C#6–E6) with a quiet octave harmonic.
	const notes = [
		{ freq: 880.0, at: 0 },
		{ freq: 1108.73, at: 0.18 },
		{ freq: 1318.51, at: 0.36 }
	];
	notes.forEach(({ freq, at }) => {
		const osc = ctx.createOscillator();
		const harmonic = ctx.createOscillator();
		const gain = ctx.createGain();
		const harmonicGain = ctx.createGain();
		osc.type = "sine";
		osc.frequency.value = freq;
		harmonic.type = "sine";
		harmonic.frequency.value = freq * 2.01;
		harmonicGain.gain.value = 0.12;
		gain.gain.setValueAtTime(0.0001, start + at);
		gain.gain.exponentialRampToValueAtTime(0.32, start + at + 0.02);
		gain.gain.exponentialRampToValueAtTime(0.0001, start + at + 1.4);
		osc.connect(gain);
		harmonic.connect(harmonicGain);
		harmonicGain.connect(gain);
		gain.connect(master);
		osc.start(start + at);
		harmonic.start(start + at);
		osc.stop(start + at + 1.5);
		harmonic.stop(start + at + 1.5);
	});
};

// Game mode on: a quick rising sweep that lands on a bright two-note
// sparkle. Off: the same voice falling back down, softer and shorter.
const playGameModeSound = (on: boolean) => {
	const ctx = getTimerChimeCtx();
	if (!ctx) return;
	const start = ctx.currentTime + 0.02;
	const master = ctx.createGain();
	master.gain.value = 0.35;
	master.connect(ctx.destination);

	const tone = (
		type: OscillatorType,
		from: number,
		to: number,
		at: number,
		length: number,
		peak: number
	) => {
		const osc = ctx.createOscillator();
		const gain = ctx.createGain();
		osc.type = type;
		osc.frequency.setValueAtTime(from, start + at);
		osc.frequency.exponentialRampToValueAtTime(to, start + at + length * 0.6);
		gain.gain.setValueAtTime(0.0001, start + at);
		gain.gain.exponentialRampToValueAtTime(peak, start + at + 0.015);
		gain.gain.exponentialRampToValueAtTime(0.0001, start + at + length);
		osc.connect(gain);
		gain.connect(master);
		osc.start(start + at);
		osc.stop(start + at + length + 0.05);
	};

	if (on) {
		tone("triangle", 330, 660, 0, 0.22, 0.28);
		tone("sine", 987.77, 987.77, 0.12, 0.35, 0.22);
		tone("sine", 1318.51, 1318.51, 0.22, 0.55, 0.2);
	} else {
		tone("triangle", 660, 330, 0, 0.24, 0.22);
		tone("sine", 659.25, 659.25, 0.1, 0.3, 0.14);
		tone("sine", 493.88, 493.88, 0.2, 0.45, 0.12);
	}
};

// Simple SVG icons
function WifiIcon({ enabled, connected }: { enabled: boolean; connected: boolean }) {
	return (
		<svg
			width="18"
			height="18"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2.5"
			strokeLinecap="round"
			strokeLinejoin="round"
			opacity={!enabled ? 0.4 : connected ? 1 : 0.7}
		>
			<path d="M5 12.55a11 11 0 0 1 14.08 0" />
			<path d="M1.42 9a16 16 0 0 1 21.16 0" />
			<path d="M8.53 16.11a6 6 0 0 1 6.95 0" />
			<line x1="12" y1="20" x2="12.01" y2="20" />
		</svg>
	);
}

function TrayIcon() {
	return (
		<svg
			width="14"
			height="14"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2.5"
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			<rect x="3" y="3" width="6" height="6" rx="1" />
			<rect x="15" y="3" width="6" height="6" rx="1" />
			<rect x="15" y="15" width="6" height="6" rx="1" />
			<rect x="3" y="15" width="6" height="6" rx="1" />
		</svg>
	);
}

// Shown instead of the battery on desktops, which run on mains power only.
function PlugIcon() {
	return (
		<svg
			width="13"
			height="13"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2.2"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
		>
			<path d="M12 22v-5" />
			<path d="M9 8V2" />
			<path d="M15 8V2" />
			<path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z" />
		</svg>
	);
}

function BatteryIcon({
	charging,
	level,
	threshold = 20
}: {
	charging: boolean;
	level: number;
	threshold?: number;
}) {
	const percentage = Math.min(Math.max(level, 0), 100);

	return (
		<div
			style={{
				display: "flex",
				alignItems: "center",
				position: "relative",
				height: "14px",
				justifyContent: "center"
			}}
		>
			<svg width="20" height="10" viewBox="0 0 20 10" fill="none">
				{/* Battery Shell - Centered at 9px within 20px width, ignoring the tip's offset */}
				<rect
					x="2"
					y="0.75"
					width="14"
					height="8.5"
					rx="2.4"
					stroke="currentColor"
					strokeOpacity={0.35}
					strokeWidth="1.1"
				/>
				{/* Battery Tip */}
				<path
					d="M17.5 3.5V6.5"
					stroke="currentColor"
					strokeOpacity={0.35}
					strokeWidth="1.2"
					strokeLinecap="round"
				/>
				{/* Fill */}
				<rect
					x="3.8"
					y="2.5"
					width={Math.max(0.5, (percentage / 100) * 10.4)}
					height="5"
					rx="1"
					fill={charging ? "#32D74B" : percentage <= threshold ? "#FF453A" : "white"}
				/>
			</svg>
			{/* Charging Bolt - Centered on the battery body */}
			{charging && (
				<div
					style={{
						position: "absolute",
						top: "50%",
						left: "9px",
						transform: "translate(-50%, -50%)",
						color: "white",
						filter: "drop-shadow(0px 0px 1.5px rgba(0,0,0,0.8))"
					}}
				>
					<svg width="7" height="10" viewBox="0 0 8 12" fill="currentColor">
						<path d="M4.5 0L0 7H3.5L2.5 12L8 5H4.5L5.5 0H4.5Z" />
					</svg>
				</div>
			)}
		</div>
	);
}

function GreenDownArrowIcon() {
	return (
		<div
			style={{
				display: "inline-flex",
				alignItems: "center",
				justifyContent: "center",
				width: "18px",
				height: "18px",
				borderRadius: "50%",
				background: "rgba(50, 215, 75, 0.15)",
				border: "1px solid rgba(50, 215, 75, 0.35)",
				boxShadow: "0 0 8px rgba(50, 215, 75, 0.25)",
				flexShrink: 0,
				verticalAlign: "middle"
			}}
		>
			<svg
				width="10"
				height="10"
				viewBox="0 0 24 24"
				fill="none"
				stroke="#32D74B"
				strokeWidth="3"
				strokeLinecap="round"
				strokeLinejoin="round"
			>
				<line x1="12" y1="4" x2="12" y2="16"></line>
				<polyline points="18 10 12 16 6 10"></polyline>
				<line x1="6" y1="20" x2="18" y2="20"></line>
			</svg>
		</div>
	);
}

export const Visualizer = memo(function Visualizer({
	isPlaying,
	bars = 5,
	height = 20
}: {
	isPlaying: boolean;
	bars?: number;
	height?: number;
}) {
	const [audioData, setAudioData] = useState<number[]>(new Array(bars).fill(0.18));

	useEffect(() => {
		if (!isPlaying) {
			setAudioData(new Array(bars).fill(0.18));
			return;
		}

		const unlisten = listen<{ frequencies: number[] }>("audio-visualization", (event) => {
			// If we receive fewer frequencies than bars, repeat or interpolate
			// If more, slice
			let data = event.payload.frequencies;
			if (data.length > bars) data = data.slice(0, bars);
			while (data.length < bars) data.push(0.18);
			setAudioData(data);
		});

		return () => {
			unlisten.then((fn) => fn());
		};
	}, [isPlaying, bars]);

	return (
		<div
			className="visualizer-horizontal"
			style={{ height: `${height}px`, width: `${bars * 6}px` }}
		>
			{audioData.map((value, i) => (
				<motion.div
					key={i}
					className="bar-horizontal"
					animate={{
						scaleY: isPlaying ? Math.max(0.2, value) : 0.1,
						opacity: isPlaying ? 0.95 : 0.5
					}}
					transition={{
						type: "spring",
						stiffness: 600,
						damping: 30,
						mass: 0.5
					}}
				/>
			))}
		</div>
	);
});

// The ring around the timer: a thin track, the part already passed in the
// text colour, and a knob where it ends.
function TimerRing({ fraction }: { fraction: number }) {
	const r = 56;
	const length = 2 * Math.PI * r;
	const angle = 2 * Math.PI * fraction;
	return (
		<svg className="timer-ring" width="120" height="120" viewBox="0 0 120 120" aria-hidden="true">
			<circle className="timer-ring-track" cx="60" cy="60" r={r} fill="none" strokeWidth="1.5" />
			{fraction > 0 && (
				<circle
					cx="60"
					cy="60"
					r={r}
					fill="none"
					stroke="currentColor"
					strokeWidth="1.5"
					strokeLinecap="round"
					strokeDasharray={`${length * fraction} ${length}`}
					transform="rotate(-90 60 60)"
				/>
			)}
			<circle cx={60 + r * Math.sin(angle)} cy={60 - r * Math.cos(angle)} r="4.5" fill="currentColor" />
		</svg>
	);
}

// Odometer-style digit for the timer clock. When the value changes the old
// digit rolls up and out while the new one rolls in from below with a slight
// 3D tilt — no card chrome, just the numerals.
const RollDigit = memo(function RollDigit({
	value,
	compact = false
}: {
	value: string;
	compact?: boolean;
}) {
	return (
		<span className={`roll-digit ${compact ? "compact" : ""}`}>
			<AnimatePresence initial={false}>
				<motion.span
					key={value}
					className="roll-num"
					initial={{ y: "72%", rotateX: -50, opacity: 0 }}
					animate={{ y: "0%", rotateX: 0, opacity: 1 }}
					exit={{ y: "-72%", rotateX: 50, opacity: 0 }}
					transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
				>
					{value}
				</motion.span>
			</AnimatePresence>
		</span>
	);
});

interface MediaInfo {
	title: string;
	artist: string;
	is_playing: boolean;
	has_media: boolean;
	artwork?: string[];
	position_ms?: number;
	duration_ms?: number;
	seek_enabled?: boolean;
	position_updated_at?: number;
}

interface WifiStatus {
	enabled: boolean;
	connected: boolean;
	ssid: string | null;
}

// A shelf file's preview from the backend: a picture when one can be made,
// else the opening text of a document or text file, and whether it's a folder
// (for the placeholder icon).
interface ShelfPreview {
	thumb: string | null;
	text: string | null;
	folder: boolean;
}

interface ShelfItem {
	id: string;
	type: "file" | "text";
	name: string;
	path?: string;
	text?: string;
	timestamp: number;
}

type BloomMode =
	| "music"
	| "calendar"
	| "command-center"
	| "announcement"
	| "status"
	| "shelf"
	| "wifi"
	| "bluetooth"
	| "devices"
	| "device";

// A device that just connected or disconnected, shown briefly in the pill.
interface DeviceAlert {
	// The device's id, so a later battery report can find its alert.
	id: string;
	art: DeviceArtKey;
	name: string;
	connected: boolean;
	battery: number | null;
	// Each bud's and the case's battery, for earbuds that report them.
	buds?: BudsBattery | null;
	// A USB device, which has no list to open when the alert is clicked.
	usb?: boolean;
	// Changes on every alert, so the drawing replays its animation.
	runId: number;
}

// As sent by the backend's `bluetooth-connection` event.
interface BluetoothConnection {
	id: string;
	name: string;
	kind: string;
	form: string | null;
	connected: boolean;
	battery: number | null;
}

/** A USB device plugged in or removed, from the backend's `usb-connection`. */
interface UsbConnection extends UsbIdentity {
	/** The device's container id. */
	id: string;
	connected: boolean;
}

// What a device alert says: wired and USB devices are plugged in, cards
// inserted, everything else connected.
const PLUGGED_ART = new Set<DeviceArtKey>([
	"headphones-wired",
	"earbuds-usbc",
	"earbuds-jack",
	"flash-drive",
	"ssd",
	"hub",
	"webcam",
	"microphone"
]);
function deviceAlertStatus(art: DeviceArtKey, connected: boolean, wired = false): string {
	if (art === "sd-card") return connected ? t("ui.app.inserted") : t("ui.app.removed");
	// A wired device is plugged in whatever it was picked to look like.
	if (wired || PLUGGED_ART.has(art))
		return connected ? t("ui.featurePreview.pluggedIn") : t("ui.app.unplugged");
	return connected ? t("notch.commandCenter.connected") : t("ui.app.disconnected");
}

// How long a device alert stays in the pill.
const DEVICE_ALERT_MS = { connected: 4200, disconnected: 2600 };
// How many alerts for other devices can wait behind the one showing.
const DEVICE_ALERT_QUEUE = 3;

/** A small ring showing a device's battery, with the level in the middle. */
function DeviceBatteryRing({ level, charging = false }: { level: number; charging?: boolean }) {
	const r = 10.5;
	const circumference = 2 * Math.PI * r;
	const low = level <= 20 && !charging;
	return (
		<div
			className={`device-alert-battery${low ? " low" : ""}${charging ? " charging" : ""}`}
			title={charging ? t("battery.chargingPercent", { level }) : `${level}%`}
		>
			<svg viewBox="0 0 28 28" width="28" height="28">
				<circle cx="14" cy="14" r={r} className="track" />
				<circle
					cx="14"
					cy="14"
					r={r}
					className="level"
					strokeDasharray={`${(circumference * level) / 100} ${circumference}`}
					transform="rotate(-90 14 14)"
				/>
			</svg>
			<span>{level}</span>
		</div>
	);
}

// Each bud's and the case's battery, for earbuds that report them: a ring
// per part with its label underneath. Parts with no reading are left out.
function DeviceBudsBattery({ buds }: { buds: BudsBattery }) {
	const parts: [string, BudLevel][] = [];
	if (buds.left) parts.push(["L", buds.left]);
	if (buds.right) parts.push(["R", buds.right]);
	if (buds.case) parts.push([t("ui.app.case"), buds.case]);
	return (
		<div className="device-alert-buds">
			{parts.map(([label, part]) => (
				<div key={label} className="device-alert-bud">
					<DeviceBatteryRing level={part.level} charging={part.charging} />
					<span className="device-alert-bud-label">
						{label}
						{part.charging && <Zap className="device-alert-bud-charging" />}
					</span>
				</div>
			))}
		</div>
	);
}

// The shelf is a short-lived stash: one row, newest first, oldest evicted.
const SHELF_MAX_ITEMS = 10;

const MARQUEE_SPEED = 30; // px/s — constant for all titles
const MARQUEE_MIN_DURATION = 5; // floor so short titles don't flicker

const TitleMarquee = ({ title }: { title: string }) => {
	const textRef = useRef<HTMLSpanElement>(null);
	const containerRef = useRef<HTMLDivElement>(null);
	const [isOverflowing, setIsOverflowing] = useState(false);
	const [scrollDistance, setScrollDistance] = useState(0);
	const [scrollDuration, setScrollDuration] = useState(8);

	useEffect(() => {
		const check = () => {
			if (textRef.current && containerRef.current) {
				const textWidth = textRef.current.scrollWidth;
				const containerWidth = containerRef.current.clientWidth;
				const overflow = textWidth > containerWidth;
				setIsOverflowing(overflow);
				if (overflow) {
					const distance = textWidth - containerWidth;
					setScrollDistance(distance);
					setScrollDuration(Math.max(distance / MARQUEE_SPEED, MARQUEE_MIN_DURATION));
				}
			}
		};
		check();
		const observer = new ResizeObserver(check);
		if (containerRef.current) observer.observe(containerRef.current);
		return () => observer.disconnect();
	}, [title]);

	return (
		<div
			ref={containerRef}
			className="premium-title-wrap"
			style={{ width: "100%", overflow: "hidden" }}
		>
			<span
				ref={textRef}
				className={`premium-title ${isOverflowing ? "marquee" : ""}`}
				style={
					{
						"--scroll-distance": isOverflowing ? `-${scrollDistance}px` : undefined,
						"--scroll-duration": `${scrollDuration}s`
					} as React.CSSProperties
				}
			>
				{title}
			</span>
		</div>
	);
};

function App() {
	useTranslation();

	useEffect(() => {
		return initTheme();
	}, []);

	const [time, setTime] = useState("");
	const [isHovered, setIsHovered] = useState(false);
	// Expanded into a panel by a click. Hover alone only peeks.
	const [isOpen, setIsOpen] = useState(false);
	const isOpenRef = useRef(false);
	isOpenRef.current = isOpen;
	const [isReady, setIsReady] = useState(false);
	const [scale, setScale] = useState(() =>
		parseFloat(localStorage.getItem("bloom-scale") || "1.0")
	);
	const [timeFormat24h, setTimeFormat24h] = useState(
		() => localStorage.getItem("bloom-time-format-24h") === "true"
	);

	const [batteryLevel, setBatteryLevel] = useState(100);
	const [isCharging, setIsCharging] = useState(false);
	// Fetched when the pointer reaches the battery widget, for its tooltip.
	const [batteryDetails, setBatteryDetails] = useState<BatteryDetails | null>(null);
	// Whether this PC has a battery at all. The web Battery API reports a
	// desktop as "100%, charging", so ask Windows instead (null until known).
	const [hasBattery, setHasBattery] = useState<boolean | null>(null);
	useEffect(() => {
		invoke<BatteryDetails>("get_battery_details")
			.then((details) => {
				setBatteryDetails(details);
				setHasBattery(details.present);
			})
			.catch(() => {});
	}, []);
	// The status widget whose tooltip is open, the side of the pill it hangs
	// from, and the distance from the widget to just past that edge.
	const [statusTooltip, setStatusTooltip] = useState<{
		id: string;
		side: "below" | "left" | "right";
		offset: number;
	} | null>(null);
	const statusTooltipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	// Width the hovered status strip needs so neither side runs into the clock.
	const [statusFitWidth, setStatusFitWidth] = useState(0);
	const [showPowerPulse, setShowPowerPulse] = useState(false);
	const [showLowBatteryPulse, setShowLowBatteryPulse] = useState(false);
	const [lowBatteryThreshold, setLowBatteryThreshold] = useState(() =>
		parseInt(localStorage.getItem("bloom-low-battery-threshold") || "20")
	);
	const prevChargingRef = useRef<boolean | null>(null);
	const powerPulseTimeoutRef = useRef<any>(null);
	const lowBatteryPulseShownRef = useRef<boolean>(false);

	const [eventPeek, setEventPeek] = useState(false);
	const eventPeekTimeoutRef = useRef<any>(null);
	const updatePulseTimerRef = useRef<any>(null);
	const triggerEventPeek = useCallback((duration = 3000) => {
		setEventPeek(true);
		if (eventPeekTimeoutRef.current) clearTimeout(eventPeekTimeoutRef.current);
		eventPeekTimeoutRef.current = setTimeout(() => setEventPeek(false), duration);
	}, []);

	// The notch's own transparency, 0% solid to 100% clear (Settings > Appearance).
	const [notchTransparency, setNotchTransparency] = useState(() =>
		readTransparency(
			localStorage.getItem("bloom-notch-transparency"),
			localStorage.getItem("bloom-theme-opacity"),
			localStorage.getItem("bloom-notch-opacity")
		)
	);

	// Which top corner the notch tucks into in dot mode.
	const [cornerSide, setCornerSide] = useState<"left" | "right">(() =>
		localStorage.getItem("bloom-notch-corner-side") === "right" ? "right" : "left"
	);

	const [notchMode, setNotchMode] = useState(() => {
		const raw = localStorage.getItem("bloom-notch-mode") || "fixed";
		// "Peek" is now "Se esconde solo" with both of its switches on.
		if (raw === "auto-hide" || raw === "peek") return "smart";
		return raw;
	});
	// Se esconde solo: also hidden over an empty desktop, and peeking out for
	// a few seconds on alerts while hidden.
	const [notchHideOnDesktop, setNotchHideOnDesktop] = useState(() => {
		if (localStorage.getItem("bloom-notch-mode") === "peek") return true;
		return localStorage.getItem("bloom-notch-hide-desktop") === "true";
	});
	const [notchPeekAlerts, setNotchPeekAlerts] = useState(
		() => localStorage.getItem("bloom-notch-peek-alerts") !== "false"
	);
	const peeksOnAlerts = notchMode === "smart" && notchPeekAlerts;

	useEffect(() => {
		if (
			hasBattery !== false &&
			isReady &&
			prevChargingRef.current !== null &&
			prevChargingRef.current !== isCharging
		) {
			setShowPowerPulse(true);
			if (peeksOnAlerts) triggerEventPeek(4000);
			if (powerPulseTimeoutRef.current) clearTimeout(powerPulseTimeoutRef.current);
			powerPulseTimeoutRef.current = setTimeout(() => {
				setShowPowerPulse(false);
			}, 4000);
		}
		prevChargingRef.current = isCharging;
	}, [hasBattery, isCharging, isReady, peeksOnAlerts, triggerEventPeek]);

	useEffect(() => {
		// Trigger pulse when dropping below threshold while discharging
		if (
			hasBattery !== false &&
			isReady &&
			batteryLevel <= lowBatteryThreshold &&
			!isCharging &&
			!lowBatteryPulseShownRef.current
		) {
			setShowLowBatteryPulse(true);
			if (peeksOnAlerts) triggerEventPeek(5000);
			lowBatteryPulseShownRef.current = true;
			setTimeout(() => setShowLowBatteryPulse(false), 5000);
		}

		// Reset the "shown" state if battery is charged or threshold is lowered
		if (isCharging || batteryLevel > lowBatteryThreshold) {
			lowBatteryPulseShownRef.current = false;
		}
	}, [batteryLevel, hasBattery, isCharging, lowBatteryThreshold, isReady, peeksOnAlerts, triggerEventPeek]);

	// Weather state (managed by useWeather hook)

	// Media state
	const [isPlaying, setIsPlaying] = useState(false);
	const [mediaInfo, setMediaInfo] = useState<MediaInfo>({
		title: "",
		artist: "",
		is_playing: false,
		has_media: false
	});
	const [albumArtUrl, setAlbumArtUrl] = useState<string | null>(null);
	// The album art's average colour, which tints the notch (and its edge
	// flares) behind the ambient glow so no dark corner shows beside it.
	const [albumTint, setAlbumTint] = useState<string | null>(null);
	useEffect(() => {
		if (!albumArtUrl) {
			setAlbumTint(null);
			return;
		}
		let cancelled = false;
		const img = new Image();
		img.onload = () => {
			if (cancelled) return;
			try {
				const size = 16;
				const canvas = document.createElement("canvas");
				canvas.width = size;
				canvas.height = size;
				const ctx = canvas.getContext("2d", { willReadFrequently: true });
				if (!ctx) return;
				ctx.drawImage(img, 0, 0, size, size);
				const data = ctx.getImageData(0, 0, size, size).data;
				let r = 0;
				let g = 0;
				let b = 0;
				let n = 0;
				for (let i = 0; i < data.length; i += 4) {
					if (data[i + 3] < 128) continue;
					r += data[i];
					g += data[i + 1];
					b += data[i + 2];
					n++;
				}
				if (n > 0) {
					setAlbumTint(`rgb(${Math.round(r / n)} ${Math.round(g / n)} ${Math.round(b / n)})`);
				}
			} catch {
				// A cross-origin image taints the canvas; keep the theme colour.
				setAlbumTint(null);
			}
		};
		img.src = albumArtUrl;
		return () => {
			cancelled = true;
		};
	}, [albumArtUrl]);
	// A light album colour turns the notch's text and icons dark, since the
	// glow behind them (the art, blurred and brightened) is light too.
	const albumTintLight = useMemo(() => {
		const m = albumTint?.match(/rgb\((\d+) (\d+) (\d+)\)/);
		if (!m) return false;
		const lin = (v: number) => {
			const c = v / 255;
			return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
		};
		const [r, g, b] = [m[1], m[2], m[3]].map((v) => lin(Number(v)));
		return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.32;
	}, [albumTint]);
	const [albumArtKey, setAlbumArtKey] = useState(0);
	const [volume, setVolume] = useState(0.5);
	const [isMuted, setIsMuted] = useState(false);
	// Sliders show 0 while muted, matching the overlay HUD.
	const displayVolume = isMuted ? 0 : volume;
	// Null until the first successful fetch so the pill can't flash a wrong
	// default on startup.
	const [wifiStatus, setWifiStatus] = useState<WifiStatus | null>(null);
	const wifiEnabled = wifiStatus?.enabled ?? false;
	const wifiConnected = wifiStatus?.connected ?? false;
	const [bluetoothEnabled, setBluetoothEnabled] = useState(true);
	// Names of connected Bluetooth devices, for the controls tile.
	const [btConnectedNames, setBtConnectedNames] = useState<string[]>([]);
	const [batterySaverEnabled, setBatterySaverEnabled] = useState(false);
	const [currentBrightness, setCurrentBrightness] = useState(50);
	const previousVolume = useRef(0.5);
	const previousBrightness = useRef(50);
	const [calendarMonth, setCalendarMonth] = useState(() => {
		const now = new Date();
		return new Date(now.getFullYear(), now.getMonth(), 1);
	});

	// System metrics for status widgets
	const [cpuUsage, setCpuUsage] = useState(0);
	const [ramUsage, setRamUsage] = useState(0);
	const [diskSpace, setDiskSpace] = useState(0);
	const [netUpSpeed, setNetUpSpeed] = useState(0);
	const [netDownSpeed, setNetDownSpeed] = useState(0);
	const [statusWidgets, setStatusWidgets] = useState<WidgetConfig>({
		left: ["weather"],
		right: ["battery"]
	});

	const [windowLabel, setWindowLabel] = useState<string>("");
	// A notch still saved as "peek" (an older version, or onboarding)
	// becomes "smart" with the matching switches; the main window saves it.
	const applyNotchMode = useCallback(
		(value: unknown) => {
			const raw = String(value ?? "fixed");
			if (raw === "peek") {
				setNotchMode("smart");
				setNotchHideOnDesktop(true);
				setNotchPeekAlerts(true);
				if (getCurrentWebviewWindow().label === "main") {
					for (const [key, v] of [
						["bloom-notch-hide-desktop", "true"],
						["bloom-notch-peek-alerts", "true"],
						["bloom-notch-mode", "smart"]
					]) {
						localStorage.setItem(key, v);
						invoke("save_setting", { key, value: v }).catch(console.error);
					}
				}
				return;
			}
			setNotchMode(raw === "auto-hide" ? "smart" : raw);
		},
		[]
	);
	useEffect(() => {
		setWindowLabel(getCurrentWebviewWindow().label);
	}, []);

	// Update state
	const [updateAvailable, setUpdateAvailable] = useState(false);
	const [showUpdateIndicator, setShowUpdateIndicator] = useState(
		() => localStorage.getItem("bloom-show-update-indicator") !== "false"
	);
	const [showUpdatePulse, setShowUpdatePulse] = useState(false);

	useEffect(() => {
		if (windowLabel !== "main") return;

		let unlisten: (() => void) | undefined;
		let disposed = false;

		listen<UpdateCheckResult>("update-available", (event) => {
			setUpdateAvailable(event.payload.available);
			if (!event.payload.available) {
				setShowUpdatePulse(false);
				if (updatePulseTimerRef.current) clearTimeout(updatePulseTimerRef.current);
				return;
			}
			setShowUpdatePulse(true);
			if (peeksOnAlerts) triggerEventPeek(6000);
			if (updatePulseTimerRef.current) clearTimeout(updatePulseTimerRef.current);
			updatePulseTimerRef.current = setTimeout(() => {
				setShowUpdatePulse(false);
			}, 6000);
		}).then((fn) => {
			if (disposed) fn();
			else unlisten = fn;
		});

		invoke<UpdateCheckResult>("get_update_state")
			.then((state) => {
				// Only restore a badge; clearing is left to check results so a
				// late mount read cannot race an "update-available" event.
				if (state.available) setUpdateAvailable(true);
			})
			.catch((e) => console.error("Failed to read update state:", e));

		return () => {
			disposed = true;
			unlisten?.();
			if (updatePulseTimerRef.current) clearTimeout(updatePulseTimerRef.current);
		};
	}, [windowLabel, peeksOnAlerts, triggerEventPeek]);

	// Remote announcement shown as a persistent notch card until dismissed.
	const {
		announcement,
		dismissed: announcementDismissed,
		dismiss: dismissAnnouncement
	} = useAnnouncement();
	const [deviceAlert, setDeviceAlert] = useState<DeviceAlert | null>(null);
	// Each connected earbud's own levels, as last reported, for Connected devices.
	const [budsById, setBudsById] = useState<Record<string, BudsBattery>>({});
	// The height the Connected devices panel's content needs; the open notch
	// follows it up to DEVICES_MAX_HEIGHT, past which the list scrolls.
	const [devicesContentHeight, setDevicesContentHeight] = useState(DEVICES_MAX_HEIGHT);
	const devicesPanelHeight = Math.min(
		DEVICES_MAX_HEIGHT,
		Math.max(DEVICES_MIN_HEIGHT, devicesContentHeight)
	);
	// True from an alert appearing until its exit animation has finished, so
	// the clock row only comes back once the alert has faded out.
	const [deviceAlertOnScreen, setDeviceAlertOnScreen] = useState(false);
	const deviceAlertRef = useRef<DeviceAlert | null>(null);
	deviceAlertRef.current = deviceAlert;
	const deviceAlertTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	useEffect(
		() => () => {
			if (deviceAlertTimerRef.current) clearTimeout(deviceAlertTimerRef.current);
		},
		[]
	);
	const announcementShownRef = useRef<string | null>(null);
	const announcementOpen = !!announcement && !announcementDismissed;
	const announcementOpenRef = useRef(false);
	announcementOpenRef.current = announcementOpen;

	// Hidden for a full-screen app (systemVisible false) unless game mode
	// (Ctrl+Alt+N) keeps the notch over it.
	const [systemVisible, setIsVisible] = useState(true);
	const [gameModeActive, setGameModeActive] = useState(false);
	const [gameModeStyle, setGameModeStyle] = useState<"always" | "hover">(() =>
		localStorage.getItem("bloom-game-mode") === "always" ? "always" : "hover"
	);
	// Bloom's resource saver while game mode is on (Settings > Game mode).
	const [gameSaverEnabled, setGameSaverEnabled] = useState(
		() => localStorage.getItem("bloom-game-mode-saver") === "true"
	);
	const saverActive = gameModeActive && gameSaverEnabled;
	// A sound when game mode turns on or off (Settings > Game mode).
	const gameSoundRef = useRef(localStorage.getItem("bloom-game-mode-sound") !== "false");
	// A short notice when game mode turns on or off.
	const [gameToast, setGameToast] = useState<{ on: boolean; id: number } | null>(null);
	const gameToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const isVisible = systemVisible || gameModeActive || !!gameToast;
	// Game mode over a full-screen app, in its "until the cursor comes" style.
	const gameModeHover = gameModeActive && !systemVisible && gameModeStyle === "hover";
	const [isImpacted, setIsImpacted] = useState(false);
	// "Dot" mode: right-click the clock and the notch shrinks, a light carries
	// it to a small dot near the top-left corner, and clicking the dot brings it
	// back. Phases run in order: collapsing -> toDot -> dot, then fromDot ->
	// expanding -> off. Remembered across restarts.
	// "moving": tucked away, the light runs along the top edge to the other
	// corner after the corner setting changes.
	type DotPhase = "off" | "collapsing" | "toDot" | "dot" | "fromDot" | "expanding" | "moving";
	const [dotPhase, setDotPhase] = useState<DotPhase>(() =>
		localStorage.getItem("bloom-notch-dot") === "true" ? "dot" : "off"
	);
	const dotRef = useRef<HTMLDivElement>(null);
	// While tucked into the corner: the last thing the notch would have shown
	// (a new song, a device, low battery, an agent), lighting up the corner tab
	// until it's hovered; and a play/pause button beside it while music plays.
	const [cornerNotice, setCornerNotice] = useState<{ id: number; text: string } | null>(null);
	const [cornerHover, setCornerHover] = useState(false);
	const cornerPlayRef = useRef<HTMLButtonElement>(null);
	const cornerNoticeRef = useRef<HTMLDivElement>(null);
	const cornerTimerRef = useRef<HTMLDivElement>(null);
	// The red pulse for a finished timer stops once the tab has been hovered;
	// the tab stays red until the timer is dealt with.
	const [timerDoneSeen, setTimerDoneSeen] = useState(false);
	// Hovered mid-pulse: wait for the pulse to fade back before stopping, so
	// it always settles on the same soft red.
	const timerDoneStopPendingRef = useRef(false);
	// The cursor near the top-left corner (reported by the backend, which
	// watches it without making that area take clicks): reveals play/pause.
	const [cornerNear, setCornerNear] = useState(false);
	useEffect(() => {
		// Leaving waits a moment, so a quick swipe past doesn't flicker them.
		let hideTimer: number | null = null;
		const unlisten = listen<boolean>("notch-corner-near", (e) => {
			if (hideTimer !== null) {
				window.clearTimeout(hideTimer);
				hideTimer = null;
			}
			if (e.payload) setCornerNear(true);
			else
				hideTimer = window.setTimeout(() => {
					hideTimer = null;
					setCornerNear(false);
				}, 250);
		});
		return () => {
			if (hideTimer !== null) window.clearTimeout(hideTimer);
			unlisten.then((f) => f());
		};
	}, []);
	const dotTimersRef = useRef<number[]>([]);
	// The light along the top edge. It lives apart from dotPhase so it always
	// finishes its landing, and the phase after it (the tab, or the notch
	// growing back) starts when the light actually arrives rather than after
	// a fixed time a slow frame could outrun.
	const [beam, setBeam] = useState<{ id: number; from: number; to: number; duration: number } | null>(
		null
	);
	const beamIdRef = useRef(0);
	const beamArrivedRef = useRef(0);
	const beamArriveRef = useRef<() => void>(() => {});
	const dotLater = (fn: () => void, ms: number) => {
		dotTimersRef.current.push(window.setTimeout(fn, ms));
	};
	const arriveBeam = (id: number) => {
		if (beamArrivedRef.current === id || beamIdRef.current !== id) return;
		beamArrivedRef.current = id;
		beamArriveRef.current();
	};
	const startBeam = (from: number, to: number, duration: number, onArrive: () => void) => {
		const id = ++beamIdRef.current;
		beamArriveRef.current = onArrive;
		setBeam({ id, from, to, duration });
		// If frames stall altogether (window hidden), don't wait forever.
		dotLater(() => arriveBeam(id), duration * 2.5);
	};

	const runDotPhases = (steps: [DotPhase, number][]) => {
		dotTimersRef.current.forEach((id) => window.clearTimeout(id));
		dotTimersRef.current = [];
		let at = 0;
		for (const [phase, delay] of steps) {
			at += delay;
			if (at === 0) setDotPhase(phase);
			else dotTimersRef.current.push(window.setTimeout(() => setDotPhase(phase), at));
		}
	};
	// The corner the tab is drawn in. It follows the setting, but while tucked
	// away a change travels there first; the Settings window keeps the choice
	// locked until the light lands (notch-corner-moving).
	const [cornerShown, setCornerShown] = useState(cornerSide);
	const cornerShownRef = useRef(cornerShown);
	cornerShownRef.current = cornerShown;
	// Where the light starts and lands, from the latest render.
	const cornerXRef = useRef<(side: "left" | "right") => number>(() => 0);
	const notchCenterXRef = useRef(0);
	useEffect(() => {
		if (cornerSide === cornerShown) return;
		if (dotPhase === "dot") {
			setCornerShown(cornerSide);
			emit("notch-corner-moving", true).catch(() => {});
			runDotPhases([["moving", 0]]);
			startBeam(cornerXRef.current(cornerShown), cornerXRef.current(cornerSide), MOVE_BEAM_DURATION, () => {
				setDotPhase("dot");
				emit("notch-corner-moving", false).catch(() => {});
			});
		} else if (dotPhase === "off") {
			setCornerShown(cornerSide);
		}
		// Mid-way into or out of the corner: wait, this runs again once it lands.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [cornerSide, dotPhase, cornerShown]);
	const [isExpanded, setIsExpanded] = useState(false);
	const [startupAnimating, setStartupAnimating] = useState(false);
	const [bloomMode, setBloomMode] = useState<BloomMode>("status");
	const agentAlerts = useAgentAlerts(
		windowLabel === "main",
		!isReady || !isVisible || startupAnimating || isOpen || announcementOpen || deviceAlertOnScreen || bloomMode === "shelf"
	);
	const agentAlert = agentAlerts.active;
	const [agentActivityFitWidth, setAgentActivityFitWidth] = useState(264);
	const [agentAlertOnScreen, setAgentAlertOnScreen] = useState(false);
	const agentAlertRef = useRef(agentAlert);
	agentAlertRef.current = agentAlert;
	useLayoutEffect(() => {
		if (agentAlert) setAgentAlertOnScreen(true);
	}, [agentAlert]);

	const [dockMode, setDockMode] = useState(() => {
		const raw = localStorage.getItem("bloom-dock-mode") || "smart";
		if (raw === "auto-hide") return "smart";
		return raw;
	});
	const [dockEnabled, setDockEnabled] = useState(
		() => localStorage.getItem("bloom-dock-enabled") !== "false"
	);
	const [isNotchHovered, setIsNotchHovered] = useState(false);

	const [isEdgeHovered, setIsEdgeHovered] = useState(false);
	const [isOverlapped, setIsOverlapped] = useState(false);
	const [interactionState, setInteractionState] = useState<"active" | "grace" | "none">("none");
	const bloomRef = useRef<HTMLDivElement>(null);
	// Measured to fit the hovered status strip; see statusFitWidth.
	const leftWidgetsRef = useRef<HTMLDivElement>(null);
	const rightWidgetsRef = useRef<HTMLDivElement>(null);
	const timeCenterRef = useRef<HTMLDivElement>(null);
	const { home: aliceHome } = useAliceHome("notch");
	const musicBubbleRef = useRef<HTMLButtonElement>(null);
	const shelfBubbleRef = useRef<HTMLButtonElement>(null);
	const agentBubbleRef = useRef<HTMLButtonElement>(null);
	const reportNotchRect = useRef<() => void>(() => {});
	// The pill's target box in window CSS px, and the sender that applies the
	// notch window's region (holding earlier regions while it shrinks).
	const pillTargetRef = useRef<RegionRect | null>(null);
	// The dot-mode light's travel path, while it moves (see dotPhase).
	const dotRegionRef = useRef<RegionRect | null>(null);
	// While the corner notice is open: the tab, the card and the leave margin.
	const cornerHoverRegionRef = useRef<RegionRect | null>(null);
	const sendNotchRegion = useMemo(
		() =>
			createRegionSender((rects) => {
				invoke("set_window_region", { rects }).catch(() => {});
			}),
		[]
	);

	// Recomputes the notch window's region from the pill's target box and the
	// floating parts drawn around it, and sends it if it changed. Reads only
	// refs and the DOM, so it is safe to call from any callback.
	const updateNotchRegion = () => {
		const wanted: RegionRect[] = [];
		if (pillTargetRef.current) wanted.push(pillTargetRef.current);
		if (dotRegionRef.current) wanted.push(dotRegionRef.current);
		if (cornerHoverRegionRef.current) wanted.push(cornerHoverRegionRef.current);
		// Each floating part, padded to cover what it paints outside its box: a
		// tooltip card's shadow reaches 20px out plus a 6px drop, a bubble's
		// glow less, and the screen corners nothing.
		wanted.push(
			...measureElements([
				[".activity-bubble", 16],
				[".status-tooltip", 28],
				[".screen-corner", 0],
				[".notch-corner-tab", 16],
				[".notch-corner-play", 16],
				[".notch-corner-notice", 24],
				[".notch-corner-timer", 24]
			])
		);
		sendNotchRegion(wanted);
	};
	const [systemSettingsReady, setSystemSettingsReady] = useState(false);
	const [waitForStartupSplash, setWaitForStartupSplash] = useState(false);
	const initialSystemSyncDone = useRef(false);
	const splashDone = useRef(false);
	const systemSyncQueue = useRef<Promise<void>>(Promise.resolve());
	const appliedDock = useRef<{ enabled: boolean; mode: string } | null>(null);
	const appliedNotchMode = useRef<string | null>(null);

	const isAnyInteraction = isHovered || isNotchHovered || isEdgeHovered;
	const onboardingReveal = useOnboardingReveal("island");
	const isHidden =
		!onboardingReveal &&
		!startupAnimating &&
		!agentAlert &&
		!agentAlertOnScreen &&
		!deviceAlertOnScreen &&
		!gameToast &&
		((notchMode === "smart" &&
			(isOverlapped || notchHideOnDesktop) &&
			interactionState === "none" &&
			!(peeksOnAlerts && eventPeek)) ||
			(gameModeHover && interactionState === "none"));

	useEffect(() => {
		if (isAnyInteraction) {
			setInteractionState("active");
		} else if (interactionState !== "none") {
			setInteractionState("grace");
			const timer = setTimeout(() => setInteractionState("none"), 800);
			return () => clearTimeout(timer);
		}
	}, [isAnyInteraction]);

	useEffect(() => {
		if (windowLabel === "main") {
			invoke("set_notch_hovered", { hovered: isNotchHovered }).catch(() => {});
		}
	}, [isNotchHovered, windowLabel]);

	// Tell the backend whether the notch is actually on screen so a hidden
	// notch (smart/peek mode) stays click-through instead of swallowing clicks
	// in its footprint.
	useEffect(() => {
		if (windowLabel === "main") {
			invoke("set_notch_visible", { visible: isVisible && !isHidden }).catch(() => {});
		}
	}, [isVisible, isHidden, windowLabel]);

	useEffect(() => {
		const updateRect = () => {
			if (bloomRef.current && windowLabel === "main") {
				// Activity bubbles sit beside the pill and must stay clickable too.
				const rects = (
					dotPhase === "dot" && dotRef.current
						? [dotRef.current, cornerPlayRef.current, cornerNoticeRef.current, cornerTimerRef.current]
						: [bloomRef.current, musicBubbleRef.current, shelfBubbleRef.current, agentBubbleRef.current]
				)
					.filter((el): el is NonNullable<typeof el> => el !== null)
					.map((el) => el.getBoundingClientRect());
				const left = Math.min(...rects.map((r) => r.left));
				const top = Math.min(...rects.map((r) => r.top));
				const right = Math.max(...rects.map((r) => r.right));
				const bottom = Math.max(...rects.map((r) => r.bottom));
				invoke("update_notch_rect", {
					rect: {
						x: Math.round(left),
						y: Math.round(top),
						width: Math.round(right - left),
						height: Math.round(bottom - top)
					}
				}).catch(() => {});
				// Bubbles finishing their entrance land here too.
				updateNotchRegion();
			}
		};
		reportNotchRect.current = updateRect;

		updateRect();
		window.addEventListener("resize", updateRect);
		const observer = new ResizeObserver(updateRect);
		if (bloomRef.current) observer.observe(bloomRef.current);

		return () => {
			window.removeEventListener("resize", updateRect);
			observer.disconnect();
		};
	}, [isExpanded, isHidden, windowLabel, scale, dotPhase, mediaInfo.has_media, cornerNear, cornerHover]);

	useEffect(() => {
		if (!windowLabel) return;

		// Only animate the main top-bar
		if (windowLabel !== "main") {
			setIsReady(true);
			setIsImpacted(true);
			setIsExpanded(true);
			return;
		}

		const proceedWithStartup = () => {
			const checkVisibility = async () => {
				try {
					const win = getCurrentWebviewWindow();
					const visible = await win.isVisible();
					if (visible) {
						setStartupAnimating(true);
						setIsReady(true);
						// The window is shown here; WebView2 may only create its
						// render child now, so refresh the drop targets.
						invoke("setup_shelf_drop").catch(() => {});
						setTimeout(() => {
							setIsImpacted(true);
							setIsExpanded(true);
						}, 240);
						setTimeout(() => setStartupAnimating(false), 1500);
						return true;
					}
				} catch (e) {}
				return false;
			};

			const interval = setInterval(async () => {
				if (await checkVisibility()) clearInterval(interval);
			}, 100);

			checkVisibility();
			return interval;
		};

		// Mirror Overlay.tsx's splash decision so we only wait when a splash will actually fire.
		// Overlay always emits splash-done, but on a normal relaunch it emits it near-instantly
		// (after one async getVersion() call) — before this listener would be registered.
		// By making the same decision here we avoid a race and avoid any unnecessary delay.
		const firstRun = localStorage.getItem("bloom-first-run") === null;
		const storedVersion = localStorage.getItem("bloom-app-version");

		const waitForSplash = () => {
			// Splash is definitely coming — register listener now (2800ms animation gives us plenty of time)
			let started = false;
			let interval: any;
			const unlistenSplash = listen("splash-done", () => {
				if (started) return;
				started = true;
				interval = proceedWithStartup();
				unlistenSplash.then((fn) => fn());
			});
			const safetyTimer = setTimeout(() => {
				if (started) return;
				started = true;
				interval = proceedWithStartup();
				unlistenSplash.then((fn) => fn());
			}, 6000);
			return () => {
				clearTimeout(safetyTimer);
				if (interval) clearInterval(interval);
				unlistenSplash.then((fn) => fn());
			};
		};

		if (firstRun || storedVersion === null) {
			// Splash is definitely showing — wait for it
			return waitForSplash();
		}

		// Has a version key — need async check to know if version changed
		let interval: any;
		getVersion()
			.then((currentVersion) => {
				if (storedVersion !== currentVersion) {
					// Version changed — splash is coming, wait for it
					// (splash takes 2800ms so there's plenty of time to register the listener)
					waitForSplash();
				} else {
					// Same version — no splash, start immediately
					interval = proceedWithStartup();
				}
			})
			.catch(() => {
				interval = proceedWithStartup();
			});
		return () => {
			if (interval) clearInterval(interval);
		};
	}, [windowLabel]);

	// Settings state
	const [settingsWeatherEnabled, setSettingsWeatherEnabled] = useState(
		() => localStorage.getItem("bloom-weather-enabled") !== "false"
	);
	const [calendarMondayFirst, setCalendarMondayFirst] = useState(
		() => localStorage.getItem("bloom-calendar-monday-first") === "true"
	);
	const [settingsCalendarEnabled, setSettingsCalendarEnabled] = useState(
		() => localStorage.getItem("bloom-calendar-enabled") !== "false"
	);
	// Which panels the notch shows. Calendar and Controls are on by default;
	// Connected devices (and panels added later) are opt-in.
	const [settingsControlsPanelEnabled, setSettingsControlsPanelEnabled] = useState(
		() => localStorage.getItem("bloom-notch-command-center-enabled") !== "false"
	);
	const [settingsDevicesPanelEnabled, setSettingsDevicesPanelEnabled] = useState(
		() => localStorage.getItem("bloom-notch-devices-enabled") === "true"
	);
	const connectedDevices = useConnectedDevices(
		windowLabel === "main" && settingsDevicesPanelEnabled
	);
	const [settingsTimerSoundEnabled, setSettingsTimerSoundEnabled] = useState(
		() => localStorage.getItem("bloom-timer-sound-enabled") !== "false"
	);
	const [settingsMusicModeEnabled, setSettingsMusicModeEnabled] = useState(
		() => localStorage.getItem("bloom-music-mode-enabled") !== "false"
	);
	const [rememberPanelEnabled, setRememberPanelEnabled] = useState(
		() =>
			(localStorage.getItem("bloom-notch-remember-panel") ??
				localStorage.getItem("bloom-notch-click-to-open")) !== "false"
	);
	const rememberPanelEnabledRef = useRef(rememberPanelEnabled);
	rememberPanelEnabledRef.current = rememberPanelEnabled;
	const [defaultPanel, setDefaultPanel] = useState<NotchPanel>(
		() => asNotchPanel(localStorage.getItem("bloom-notch-default-panel")) ?? "calendar"
	);
	// The panel the open notch was last left on. Opening the notch returns to it,
	// across restarts too (bloom-notch-last-panel).
	const [lastPanel, setLastPanel] = useState<NotchPanel | null>(() =>
		asNotchPanel(localStorage.getItem("bloom-notch-last-panel"))
	);
	const [settingsMusicCompactNotch, setSettingsMusicCompactNotch] = useState(
		() => localStorage.getItem("bloom-music-compact-notch") !== "false"
	);
	const [shelfPersist, setShelfPersist] = useState(
		() => localStorage.getItem("bloom-shelf-persist") === "true"
	);
	const [settingsVisualizerEnabled, setSettingsVisualizerEnabled] = useState(
		() => localStorage.getItem("bloom-visualizer-enabled") !== "false"
	);
	const [settingsAlbumArtEnabled, setSettingsAlbumArtEnabled] = useState(
		() => localStorage.getItem("bloom-media-album-art-enabled") !== "false"
	);
	const [settingsAmbienceEnabled, setSettingsAmbienceEnabled] = useState(
		() => localStorage.getItem("bloom-media-ambience-enabled") !== "false"
	);
	const [settingsCompactGlowEnabled, setSettingsCompactGlowEnabled] = useState(
		() => localStorage.getItem("bloom-media-compact-glow-enabled") !== "false"
	);
	const [settingsCornersEnabled, setSettingsCornersEnabled] = useState(
		() => localStorage.getItem("bloom-corners-enabled") === "true"
	);
	const [edgeShineEnabled, setEdgeShineEnabled] = useState(
		() => localStorage.getItem("bloom-edge-shine-enabled") !== "false"
	);
	const [mediaLayout, setMediaLayout] = useState<"classic" | "compact">(
		() => (localStorage.getItem("bloom-media-layout") as "classic" | "compact") || "classic"
	);
	const [compactVolumeExpanded, setCompactVolumeExpanded] = useState(false);

	// Weather hook
	const {
		temperature,
		weatherCondition,
		weatherIcon: WeatherIcon,
		cityName,
		tempUnit
	} = useWeather(settingsWeatherEnabled);

	useEffect(() => {
		if (!windowLabel) return;
		let cancelled = false;

		invoke("load_settings")
			.then(async (settings: any) => {
				if (await reloadIfMirrorWasStale(settings)) return;
				if (cancelled) return;
				const getVal = (key: string, fallback: string | null = null) => {
					const val = settings[key];
					if (val !== undefined && val !== null) return String(val);
					const local = localStorage.getItem(key);
					if (local !== null) return local;
					return fallback;
				};

				setLocale(resolveLanguage(getVal("bloom-language")));
				setSettingsWeatherEnabled(getVal("bloom-weather-enabled", "true") !== "false");
				setSettingsCalendarEnabled(getVal("bloom-calendar-enabled", "true") !== "false");
				setCalendarMondayFirst(getVal("bloom-calendar-monday-first", "false") === "true");
				setSettingsControlsPanelEnabled(
					getVal("bloom-notch-command-center-enabled", "true") !== "false"
				);
				setSettingsDevicesPanelEnabled(getVal("bloom-notch-devices-enabled", "false") === "true");
				setSettingsTimerSoundEnabled(getVal("bloom-timer-sound-enabled", "true") !== "false");
				setSettingsMusicModeEnabled(getVal("bloom-music-mode-enabled", "true") !== "false");
				setRememberPanelEnabled(
					(getVal("bloom-notch-remember-panel") ?? getVal("bloom-notch-click-to-open", "true")) !==
						"false"
				);
				setDefaultPanel(asNotchPanel(getVal("bloom-notch-default-panel")) ?? "calendar");
				setShelfPersist(getVal("bloom-shelf-persist", "false") === "true");
				setSettingsMusicCompactNotch(getVal("bloom-music-compact-notch", "true") !== "false");
				setLastPanel(asNotchPanel(getVal("bloom-notch-last-panel")));
				const viz =
					getVal("bloom-media-visualizer-enabled") ?? getVal("bloom-visualizer-enabled", "true");
				setSettingsVisualizerEnabled(viz !== "false");
				setSettingsAlbumArtEnabled(getVal("bloom-media-album-art-enabled", "true") !== "false");
				setSettingsAmbienceEnabled(getVal("bloom-media-ambience-enabled", "true") !== "false");
				setSettingsCompactGlowEnabled(
					getVal("bloom-media-compact-glow-enabled", "true") !== "false"
				);
				setSettingsCornersEnabled(getVal("bloom-corners-enabled", "false") === "true");
				setEdgeShineEnabled(getVal("bloom-edge-shine-enabled", "true") !== "false");
				setTimeFormat24h(getVal("bloom-time-format-24h") === "true");

				const thresholdStr = getVal("bloom-low-battery-threshold", "20");
				if (thresholdStr) setLowBatteryThreshold(parseInt(thresholdStr as string));

				setCornerSide(getVal("bloom-notch-corner-side", "left") === "right" ? "right" : "left");
				const savedTransparency = getVal("bloom-notch-transparency");
				const transparency = readTransparency(
					savedTransparency,
					getVal("bloom-theme-opacity"),
					getVal("bloom-notch-opacity")
				);
				setNotchTransparency(transparency);
				// Older versions kept a share of the theme's opacity: save what it
				// worked out to, so it no longer follows the theme.
				if (savedTransparency === null && getCurrentWebviewWindow().label === "main") {
					localStorage.setItem("bloom-notch-transparency", String(transparency));
					invoke("save_setting", {
						key: "bloom-notch-transparency",
						value: String(transparency)
					}).catch(console.error);
				}

				setNotchHideOnDesktop(getVal("bloom-notch-hide-desktop") === "true");
				setGameSaverEnabled(getVal("bloom-game-mode-saver") === "true");
				gameSoundRef.current = getVal("bloom-game-mode-sound") !== "false";
				setNotchPeekAlerts(getVal("bloom-notch-peek-alerts") !== "false");
				const nMode = getVal("bloom-notch-mode", "fixed");
				if (nMode) applyNotchMode(nMode);

				if (windowLabel === "main") {
					const firstRun = localStorage.getItem("bloom-first-run") === null;
					if (firstRun) {
						// Startup is an explicit choice in first-time setup.
						localStorage.setItem("bloom-first-run", "done");
					}
					const rawDockMode = getVal("bloom-dock-mode", "smart") as string;
					const dockMode = rawDockMode === "auto-hide" ? "smart" : rawDockMode;
					setDockMode(dockMode);
					setDockEnabled(getVal("bloom-dock-enabled", "true") === "true");
					const storedVersion = localStorage.getItem("bloom-app-version");
					let waitForSplash = firstRun || storedVersion === null;
					if (!waitForSplash) {
						try {
							waitForSplash = storedVersion !== (await getVersion());
						} catch {
							// Version lookup is optional; continue startup without a splash.
						}
					}
					if (cancelled) return;
					setWaitForStartupSplash(waitForSplash);
					setSystemSettingsReady(true);
				}

				const scaleVal = getVal("bloom-scale");
				if (scaleVal !== null) setScale(parseFloat(scaleVal));

				const widgetsVal = getVal("bloom-status-widgets");
				if (widgetsVal) {
					try {
						const parsed = JSON.parse(widgetsVal);
						if (parsed && Array.isArray(parsed.left) && Array.isArray(parsed.right)) {
							setStatusWidgets(parsed);
						}
					} catch {}
				}
			})
			.catch((error) => {
				console.error(error);
				if (!cancelled && windowLabel === "main") setSystemSettingsReady(true);
			});
		return () => {
			cancelled = true;
		};
	}, [windowLabel]); // eslint-disable-line react-hooks/exhaustive-deps

	useEffect(() => {
		// Disable context menu globally
		const preventContext = (e: MouseEvent) => e.preventDefault();
		document.addEventListener("contextmenu", preventContext);

		const unlistenVisibility = listen<boolean>("visibility-change", (event) => {
			setIsVisible(event.payload);
		});
		const unlistenGameMode = listen<boolean>("game-mode-changed", (event) => {
			const on = !!event.payload;
			setGameModeActive(on);
			if (gameSoundRef.current && getCurrentWebviewWindow().label === "main") {
				playGameModeSound(on);
			}
			setGameToast({ on, id: Date.now() });
			if (gameToastTimerRef.current) clearTimeout(gameToastTimerRef.current);
			gameToastTimerRef.current = setTimeout(() => setGameToast(null), 2200);
		});
		invoke<boolean>("get_game_mode")
			.then((active) => setGameModeActive(!!active))
			.catch(() => {});

		const unlistenNotchOverlap = listen<boolean>("notch-overlap", (event) => {
			setIsOverlapped(event.payload);
		});

		const unlistenNotchEdgeHover = listen<boolean>("notch-edge-hover", (event) => {
			setIsEdgeHovered(event.payload);
		});

		// The backend emits this when the window flips to click-through while
		// the webview still thinks the pointer is inside the notch (it cannot
		// receive the mouseleave once the window is click-through).
		const unlistenNotchPointerLeft = listen("notch-pointer-left", () => {
			releaseNotchHover();
		});

		return () => {
			unlistenVisibility.then((f) => f());
			unlistenGameMode.then((f) => f());
			unlistenNotchOverlap.then((f) => f());
			unlistenNotchEdgeHover.then((f) => f());
			unlistenNotchPointerLeft.then((f) => f());
			document.removeEventListener("contextmenu", preventContext);
		};
	}, [windowLabel]);

	// Settings sync — consolidated dispatch for all settings events
	useSettingsSync(
		{
			"bloom-weather-enabled": setSettingsWeatherEnabled,
			"bloom-calendar-enabled": setSettingsCalendarEnabled,
			"bloom-calendar-monday-first": setCalendarMondayFirst,
			"bloom-notch-command-center-enabled": setSettingsControlsPanelEnabled,
			"bloom-notch-devices-enabled": setSettingsDevicesPanelEnabled,
			"bloom-timer-sound-enabled": setSettingsTimerSoundEnabled,
			"bloom-music-mode-enabled": setSettingsMusicModeEnabled,
			"bloom-notch-remember-panel": setRememberPanelEnabled,
			"bloom-notch-default-panel": (v: unknown) => setDefaultPanel(asNotchPanel(v) ?? "calendar"),
			"bloom-shelf-persist": setShelfPersist,
			"bloom-music-compact-notch": setSettingsMusicCompactNotch,
			"bloom-notch-last-panel": (v: unknown) => setLastPanel(asNotchPanel(v)),
			"bloom-media-visualizer-enabled": setSettingsVisualizerEnabled,
			"bloom-visualizer-enabled": setSettingsVisualizerEnabled,
			"bloom-media-album-art-enabled": setSettingsAlbumArtEnabled,
			"bloom-media-ambience-enabled": setSettingsAmbienceEnabled,
			"bloom-media-compact-glow-enabled": setSettingsCompactGlowEnabled,
			"bloom-media-layout": setMediaLayout,
			"bloom-corners-enabled": setSettingsCornersEnabled,
			"bloom-edge-shine-enabled": setEdgeShineEnabled,
			"bloom-scale": setScale,
			"bloom-low-battery-threshold": setLowBatteryThreshold,
			"bloom-dock-enabled": setDockEnabled,
			"bloom-dock-mode": setDockMode,
			"bloom-notch-mode": applyNotchMode,
			"bloom-notch-hide-desktop": (value) => setNotchHideOnDesktop(String(value) === "true"),
			"bloom-game-mode-saver": (value) => setGameSaverEnabled(String(value) === "true"),
			"bloom-game-mode-sound": (value) => {
				gameSoundRef.current = String(value) !== "false";
			},
			"bloom-notch-peek-alerts": (value) => setNotchPeekAlerts(String(value) !== "false"),
			"bloom-notch-transparency": (value) => {
				const n = parseInt(String(value));
				if (Number.isFinite(n)) setNotchTransparency(Math.min(100, Math.max(0, n)));
			},
			"bloom-game-mode": (value) => setGameModeStyle(String(value) === "always" ? "always" : "hover"),
			"bloom-notch-corner-side": (value) =>
				setCornerSide(String(value) === "right" ? "right" : "left"),
			"bloom-status-widgets": (value) => {
				try {
					const parsed = JSON.parse(value);
					if (parsed && Array.isArray(parsed.left) && Array.isArray(parsed.right)) {
						setStatusWidgets(parsed);
					}
				} catch {}
			},
			"bloom-show-update-indicator": (value) => setShowUpdateIndicator(String(value) === "true"),
			"bloom-time-format-24h": setTimeFormat24h,
			"bloom-language": {
				set: (value) => setLocale(resolveLanguage(String(value))),
				defaultValue: "system"
			}
		},
		[windowLabel]
	);

	// One owner applies the latest window settings. Superseded splash timers and
	// retries are cancelled; an in-flight command finishes before the new state
	// is applied, so an old startup retry cannot overwrite a user change.
	useEffect(() => {
		if (windowLabel !== "main" || !systemSettingsReady) return;

		let cancelled = false;
		let started = false;
		let attempts = 0;
		let startTimer: number | undefined;
		let splashTimer: number | undefined;
		let retryTimer: number | undefined;
		let settleTimer: number | undefined;
		let unlistenSplash: (() => void) | undefined;

		const reconcile = () => {
			systemSyncQueue.current = systemSyncQueue.current
				.catch(() => {})
				.then(async () => {
					if (cancelled) return;
					try {
						if (dockEnabled) {
							if (!appliedDock.current?.enabled) {
								await invoke("init_dock", { mode: dockMode });
								appliedDock.current = { enabled: true, mode: dockMode };
							} else if (appliedDock.current.mode !== dockMode) {
								await invoke("change_dock_mode", { mode: dockMode });
								appliedDock.current = { enabled: true, mode: dockMode };
							}
						} else if (appliedDock.current?.enabled !== false) {
							await invoke("toggle_dock", { enable: false });
							appliedDock.current = { enabled: false, mode: dockMode };
						}
						if (cancelled) return;
						if (appliedNotchMode.current !== notchMode) {
							await invoke("change_notch_mode", { mode: notchMode });
							appliedNotchMode.current = notchMode;
						}
						if (cancelled) return;
						await invoke("sync_appbar");
						if (cancelled) return;
						const wasInitialSync = !initialSystemSyncDone.current;
						initialSystemSyncDone.current = true;
						if (wasInitialSync) {
							settleTimer = window.setTimeout(() => {
								if (!cancelled) {
									systemSyncQueue.current = systemSyncQueue.current
										.catch(() => {})
										.then(() => invoke<void>("sync_appbar"))
										.catch((error) => console.error("AppBar settle failed", error));
								}
							}, 1000);
						}
					} catch (error) {
						console.error("Window reconciliation failed", error);
						if (!cancelled && attempts++ < 1) {
							retryTimer = window.setTimeout(reconcile, 1000);
						}
					}
				});
		};

		const start = () => {
			if (cancelled || started) return;
			started = true;
			splashDone.current = true;
			if (splashTimer !== undefined) window.clearTimeout(splashTimer);
			unlistenSplash?.();
			startTimer = window.setTimeout(reconcile, initialSystemSyncDone.current ? 0 : 400);
		};

		if (waitForStartupSplash && !splashDone.current && !initialSystemSyncDone.current) {
			void listen("splash-done", start)
				.then((unlisten) => {
					if (cancelled || started) unlisten();
					else unlistenSplash = unlisten;
				})
				.catch(() => start());
			splashTimer = window.setTimeout(start, 6000);
		} else {
			start();
		}

		return () => {
			cancelled = true;
			for (const timer of [startTimer, splashTimer, retryTimer, settleTimer]) {
				if (timer !== undefined) window.clearTimeout(timer);
			}
			unlistenSplash?.();
		};
	}, [windowLabel, systemSettingsReady, waitForStartupSplash, dockEnabled, dockMode, notchMode]);

	// Shelf: files and selected text stashed in the notch via drag-and-drop.
	// Files are stored as plain paths (references, never copies). Session-scoped
	// by default; the bloom-shelf-persist setting keeps items across restarts.
	const [shelfItems, setShelfItems] = useState<ShelfItem[]>(() => {
		if (localStorage.getItem("bloom-shelf-persist") !== "true") return [];
		try {
			const saved = localStorage.getItem("bloom-shelf-items");
			const parsed = saved ? JSON.parse(saved) : [];
			if (!Array.isArray(parsed)) return [];
			return parsed
				.filter((i): i is ShelfItem => {
					if (typeof i?.id !== "string" || typeof i?.name !== "string") return false;
					// Items stored before text support have no `type`; treat as files.
					if (i.type === "text") return typeof i.text === "string";
					return typeof i.path === "string";
				})
				.map((i) => ({ ...i, type: i.type === "text" ? "text" : "file" }));
		} catch {
			return [];
		}
	});
	useEffect(() => {
		try {
			if (shelfPersist) {
				localStorage.setItem("bloom-shelf-items", JSON.stringify(shelfItems));
			} else {
				localStorage.removeItem("bloom-shelf-items");
			}
		} catch {
			/* storage full or unavailable — shelf just won't persist */
		}
	}, [shelfItems, shelfPersist]);

	// Drop file references whose files are gone (moved/deleted/drive unplugged)
	// once at startup, so a persisted shelf does not accumulate dead entries.
	// Text items are always kept.
	const shelfPrunedRef = useRef(false);
	useEffect(() => {
		if (shelfPrunedRef.current) return;
		shelfPrunedRef.current = true;
		const filePaths = shelfItems
			.filter((i) => i.type === "file" && i.path)
			.map((i) => i.path as string);
		if (filePaths.length === 0) return;
		invoke<string[]>("shelf_prune", { paths: filePaths })
			.then((existing) => {
				const alive = new Set(existing);
				setShelfItems((prev) => {
					const kept = prev.filter(
						(i) => i.type !== "file" || (i.path !== undefined && alive.has(i.path))
					);
					return kept.length === prev.length ? prev : kept;
				});
			})
			.catch(() => {});
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	// Previews are generated lazily per path and cached. Images, PDFs, Office
	// files with a saved thumbnail, and anything Windows can thumbnail (videos,
	// folders...) show a picture; documents and text files show their opening
	// text; the rest fall back to an icon for their type. Text items render
	// their content.
	const [shelfThumbs, setShelfThumbs] = useState<Record<string, ShelfPreview>>({});
	const shelfThumbPending = useRef<Set<string>>(new Set());
	useEffect(() => {
		for (const item of shelfItems) {
			if (item.type !== "file" || !item.path) continue;
			const path = item.path;
			if (shelfThumbs[path] !== undefined || shelfThumbPending.current.has(path)) continue;
			shelfThumbPending.current.add(path);
			// The item may be removed while this is in flight; don't resurrect
			// a stale cache entry.
			const storeThumb = (preview: ShelfPreview) =>
				setShelfThumbs((prev) => {
					if (!shelfItemsRef.current.some((i) => i.path === path)) return prev;
					return { ...prev, [path]: preview };
				});
			invoke<ShelfPreview>("shelf_thumbnail", { path })
				.then(storeThumb)
				.catch(() => storeThumb({ thumb: null, text: null, folder: false }))
				.finally(() => shelfThumbPending.current.delete(path));
		}
	}, [shelfItems, shelfThumbs]);

	// Drop cached thumbnails for items that left the shelf so the cache cannot
	// grow without bound over a long session (each entry is a data URI).
	useEffect(() => {
		const current = new Set(shelfItems.filter((i) => i.path).map((i) => i.path as string));
		setShelfThumbs((prev) => {
			const keys = Object.keys(prev);
			if (keys.every((k) => current.has(k))) return prev;
			const next: Record<string, ShelfPreview> = {};
			for (const k of keys) {
				if (current.has(k)) next[k] = prev[k];
			}
			return next;
		});
	}, [shelfItems]);

	// Native drag preview for items without a thumbnail.
	const [shelfDragIcon, setShelfDragIcon] = useState<string | null>(null);
	useEffect(() => {
		invoke<string | null>("shelf_drag_icon")
			.then(setShelfDragIcon)
			.catch(() => {});
	}, []);

	// Picking a file back up is a drag-out gesture: press, move past a small
	// threshold, and the OS takes over the drag. A press without movement is a
	// plain click that opens the file (or copies text items).
	const shelfPointerRef = useRef<{ id: string; x: number; y: number; dragging: boolean } | null>(
		null
	);
	// Timestamp of the last drop onto the notch. A drop recorded during our
	// own drag-out means the item came back to the notch (pointer still over
	// it), which decides whether the drag cleanup clears the hover flags.
	const shelfSelfDropAtRef = useRef(0);
	// True while our own drag-out is running, so the drag-enter we receive when
	// it starts over the notch does not flash the hover outline or re-open it.
	const shelfSelfDragRef = useRef(false);
	const handleShelfPointerDown = (e: React.PointerEvent<HTMLDivElement>, item: ShelfItem) => {
		if (e.button !== 0) return;
		// Text items have no native drag-out; a click copies them.
		if (item.type !== "file" || !item.path) return;
		// The remove button must keep receiving its own click; capturing the
		// pointer on the tile would retarget it.
		if ((e.target as HTMLElement).closest(".shelf-tile-remove")) return;
		e.stopPropagation();
		e.currentTarget.setPointerCapture(e.pointerId);
		shelfPointerRef.current = { id: item.id, x: e.clientX, y: e.clientY, dragging: false };
	};
	const handleShelfPointerMove = (e: React.PointerEvent<HTMLDivElement>, item: ShelfItem) => {
		const st = shelfPointerRef.current;
		if (!st || st.id !== item.id || st.dragging) return;
		if (Math.hypot(e.clientX - st.x, e.clientY - st.y) < 6) return;
		if (!item.path) return;
		const path = item.path;
		const icon = shelfThumbs[path]?.thumb ?? shelfDragIcon;
		if (!icon) return;
		st.dragging = true;
		// Picking an item up is a deliberate act; don't let the post-drop
		// auto-close fire mid-drag.
		clearShelfCollapse();
		shelfSelfDragRef.current = true;
		const dragStartedAt = Date.now();
		startDrag({ item: [path], icon })
			.catch((err) => console.error("[shelf] drag out failed:", path, err))
			.finally(() => {
				shelfSelfDragRef.current = false;
				// A drop recorded during this drag means it landed back on the
				// notch, so the pointer is still over it. Otherwise the native
				// drag owned the pointer and the webview never saw it leave —
				// release the hover state (flags AND the resting mode) or the
				// shelf panel stays expanded. The command also makes the
				// backend re-evaluate its edge-hover state immediately.
				const droppedOnSelf = shelfSelfDropAtRef.current >= dragStartedAt;
				if (!droppedOnSelf) {
					releaseNotchHover();
					invoke("set_notch_hovered", { hovered: false }).catch(() => {});
				}
			});
	};
	const handleShelfTileClick = (e: React.MouseEvent<HTMLDivElement>, item: ShelfItem) => {
		e.stopPropagation();
		const st = shelfPointerRef.current;
		shelfPointerRef.current = null;
		// Only this tile's own drag suppresses the click; a stale flag from a
		// previous tile's drag-out must not swallow it.
		if (st && st.id === item.id && st.dragging) return;
		// While sharing with a phone, a click saves the file to Downloads.
		if ((phoneShareActive || phoneShareEnded) && item.type === "file" && item.path) {
			saveShelfFile(item.path);
			return;
		}
		openShelfItem(item);
	};

	// Wheel scrolling for the shelf strip: ease towards a target instead of
	// jumping, so wheel and trackpad input both feel fluid.
	const shelfScrollTargetRef = useRef<number | null>(null);
	const shelfGridRef = useRef<HTMLDivElement>(null);
	// Whether the shelf row overflows, so it gets room for its scrollbar.
	const [shelfOverflowing, setShelfOverflowing] = useState(false);
	// Measured against the open shelf's width (380px minus its 14px side
	// padding) rather than the live one, which is still growing while the
	// notch animates open. A removed tile stays in the row until its exit
	// animation ends, so the row is measured again then.
	const measureShelfOverflow = useCallback(() => {
		const el = shelfGridRef.current;
		setShelfOverflowing(!!el && el.scrollWidth > 380 - 28 + 1);
	}, []);
	useLayoutEffect(measureShelfOverflow, [shelfItems, bloomMode, measureShelfOverflow]);
	const shelfScrollRafRef = useRef<number | null>(null);
	// The wheel scrolls the row from anywhere over the shelf view, not just
	// over the tiles. Mice that report lines instead of pixels are scaled up.
	const handleShelfWheel = (e: React.WheelEvent<HTMLDivElement>) => {
		const el = shelfGridRef.current;
		if (!el) return;
		const max = el.scrollWidth - el.clientWidth;
		if (max <= 0) return;
		const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? el.clientWidth : 1;
		const base = shelfScrollTargetRef.current ?? el.scrollLeft;
		shelfScrollTargetRef.current = Math.max(0, Math.min(max, base + (e.deltaY + e.deltaX) * unit));
		if (shelfScrollRafRef.current !== null) return;
		const step = () => {
			const target = shelfScrollTargetRef.current;
			if (target === null) {
				shelfScrollRafRef.current = null;
				return;
			}
			const diff = target - el.scrollLeft;
			if (Math.abs(diff) < 0.5) {
				el.scrollLeft = target;
				shelfScrollTargetRef.current = null;
				shelfScrollRafRef.current = null;
				return;
			}
			const before = el.scrollLeft;
			el.scrollLeft += diff * 0.22;
			// At fractional display scales a small step can round back to the
			// same position; finish the move instead of stalling short of it.
			if (el.scrollLeft === before) {
				el.scrollLeft = target;
				shelfScrollTargetRef.current = null;
				shelfScrollRafRef.current = null;
				return;
			}
			shelfScrollRafRef.current = requestAnimationFrame(step);
		};
		shelfScrollRafRef.current = requestAnimationFrame(step);
	};

	// The shelf closes itself shortly after a drop so the notch does not stay
	// expanded. Hovering it cancels the timer; leaving collapses it.
	const shelfCollapseTimer = useRef<number | null>(null);
	// What the collapsed notch shows (see collapsedMode). Refs let the drop
	// listener and the backend pointer-left event, both mounted once, act on
	// the current state.
	const restingModeRef = useRef<BloomMode>("status");
	const bloomModeRef = useRef<BloomMode>("status");
	const rememberPanelRef = useRef<(panel: NotchPanel) => void>(() => {});
	const notchPinnedRef = useRef(false);
	const releaseDeferredRef = useRef(false);

	// Leaving the notch's box does not close it right away: the pointer gets
	// HOVER_RELEASE_MARGIN px of slack around it, so overshooting the edge of an
	// expanded panel (the music player, say) by a little keeps it open. The
	// backend widens the interactive rect by more than this while hovered, so
	// the webview keeps seeing the pointer inside the margin.
	const HOVER_RELEASE_MARGIN = 80;
	const hoverReleaseCleanupRef = useRef<(() => void) | null>(null);
	const cancelHoverRelease = () => {
		hoverReleaseCleanupRef.current?.();
		hoverReleaseCleanupRef.current = null;
	};
	const beginHoverRelease = () => {
		cancelHoverRelease();
		const finish = () => {
			cancelHoverRelease();
			releaseNotchHover();
		};
		const onMove = (e: MouseEvent) => {
			const el = bloomRef.current;
			if (!el) return finish();
			const r = el.getBoundingClientRect();
			const m = HOVER_RELEASE_MARGIN;
			if (
				e.clientX < r.left - m ||
				e.clientX > r.right + m ||
				e.clientY < r.top - m ||
				e.clientY > r.bottom + m
			) {
				finish();
			}
		};
		window.addEventListener("mousemove", onMove);
		document.documentElement.addEventListener("mouseleave", finish);
		hoverReleaseCleanupRef.current = () => {
			window.removeEventListener("mousemove", onMove);
			document.documentElement.removeEventListener("mouseleave", finish);
		};
	};

	// Shared hover-release, called on DOM hover end and when the backend
	// reports the pointer left the (now click-through) notch window. Closes an
	// open notch, remembering its panel, and returns to the resting mode.
	const releaseNotchHover = () => {
		cancelHoverRelease();
		// A view being typed into (a Wi-Fi password) keeps the notch open; the
		// release happens once it lets go, if the pointer is still away.
		if (notchPinnedRef.current) {
			releaseDeferredRef.current = true;
			return;
		}
		setIsHovered(false);
		setIsNotchHovered(false);
		if (isOpenRef.current) {
			const panel = asNotchPanel(bloomModeRef.current);
			if (panel && rememberPanelEnabledRef.current) rememberPanelRef.current(panel);
			setIsOpen(false);
		}
		setBloomMode((prev) =>
			prev === "music" ||
			prev === "command-center" ||
			prev === "calendar" ||
			prev === "status" ||
			prev === "shelf" ||
			prev === "wifi" ||
			prev === "bluetooth" ||
			prev === "devices"
				? restingModeRef.current
				: prev
		);
	};

	const clearShelfCollapse = () => {
		if (shelfCollapseTimer.current !== null) {
			window.clearTimeout(shelfCollapseTimer.current);
			shelfCollapseTimer.current = null;
		}
	};

	const clearShelfCollapseRef = useRef<() => void>(() => {});
	clearShelfCollapseRef.current = clearShelfCollapse;

	const collapseShelfSoon = (delay = 1800) => {
		clearShelfCollapse();
		shelfCollapseTimer.current = window.setTimeout(() => {
			shelfCollapseTimer.current = null;
			if (bloomModeRef.current !== "shelf") return;
			// Kept open while a phone is on the share page.
			if (notchPinnedRef.current) return;
			setIsOpen(false);
			setBloomMode(restingModeRef.current);
		}, delay);
	};

	const removeShelfItem = (id: string) => {
		const next = shelfItems.filter((i) => i.id !== id);
		setShelfItems(next);
		if (next.length === 0 && bloomMode === "shelf") {
			// Nothing left to show: an open notch moves to the remembered panel,
			// a closed one to its resting mode, instead of an empty shelf.
			clearShelfCollapse();
			setBloomMode(isOpen ? openingPanel() : restingModeRef.current);
		}
	};

	// A full shelf never evicts silently: whatever fits is added and the rest
	// is reported. Reads through a ref so the drop listener (mounted once) sees
	// the current list.
	const shelfItemsRef = useRef<ShelfItem[]>(shelfItems);
	shelfItemsRef.current = shelfItems;
	// Tiles that were just added get an entrance animation; ones restored when
	// the panel reopens do not (the panel itself already fades in).
	const shelfNewIdsRef = useRef<Set<string>>(new Set());
	const markShelfNew = (ids: string[]) => {
		for (const id of ids) shelfNewIdsRef.current.add(id);
		window.setTimeout(() => {
			for (const id of ids) shelfNewIdsRef.current.delete(id);
		}, 900);
	};
	const [shelfNotice, setShelfNotice] = useState<string | null>(null);
	const shelfNoticeTimer = useRef<number | null>(null);
	const showShelfNotice = (message: string) => {
		setShelfNotice(message);
		if (shelfNoticeTimer.current !== null) window.clearTimeout(shelfNoticeTimer.current);
		shelfNoticeTimer.current = window.setTimeout(() => {
			shelfNoticeTimer.current = null;
			setShelfNotice(null);
		}, 2600);
	};
	const showShelfNoticeRef = useRef(showShelfNotice);
	showShelfNoticeRef.current = showShelfNotice;

	const addShelfItems = (paths: string[]) => {
		if (paths.length === 0) return;
		const prev = shelfItemsRef.current;
		const existing = new Set(prev.filter((i) => i.path).map((i) => i.path));
		const fresh: ShelfItem[] = [];
		for (const p of paths) {
			if (existing.has(p)) continue;
			existing.add(p);
			fresh.push({
				id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
				type: "file",
				name: p.split("\\").pop()?.split("/").pop() || p,
				path: p,
				timestamp: Date.now()
			});
		}
		if (fresh.length === 0) return;

		const room = Math.max(0, SHELF_MAX_ITEMS - prev.length);
		if (room === 0) {
			showShelfNotice(
				t("ui.app.shelfIsFullShelfMaxItemsRemoveAnItemFirst", { SHELF_MAX_ITEMS: SHELF_MAX_ITEMS })
			);
			return;
		}
		if (fresh.length > room) {
			showShelfNotice(
				t("ui.app.shelfIsFullAddedRoomOfValue2Items", { room: room, value2: fresh.length })
			);
		}
		const added = fresh.slice(0, room);
		markShelfNew(added.map((i) => i.id));
		setShelfItems([...added, ...prev]);
	};

	// Passing files with a phone (see phone_share.rs): the shelf's files are
	// offered on a page the phone opens from a QR code, and files sent from
	// the phone land in Downloads\Bloom and on the shelf.
	const [phoneShareUrl, setPhoneShareUrl] = useState<string | null>(null);
	const [phoneShareActive, setPhoneShareActive] = useState(false);
	const [phoneShareEnded, setPhoneShareEnded] = useState(false);
	// Windows has the network marked as Public: the link isn't encrypted.
	const [phonePublicNetwork, setPhonePublicNetwork] = useState(false);
	const phoneShareActiveRef = useRef(false);
	phoneShareActiveRef.current = phoneShareActive;
	const [phoneShareView, setPhoneShareView] = useState(false);
	const [phoneShareError, setPhoneShareError] = useState<string | null>(null);
	const [phoneConnected, setPhoneConnected] = useState(false);
	// Files on their way from the phone: a tile with a progress bar each, and
	// the paths just saved, which show a green check over their tile for a moment.
	const [phoneUploads, setPhoneUploads] = useState<
		{ id: number; name: string; received: number; total: number; state: "progress" | "error" }[]
	>([]);
	const [phoneUploadDone, setPhoneUploadDone] = useState<Set<string>>(new Set());
	const phoneLastPingRef = useRef(0);
	// While sharing, clicking a file on the shelf saves it to Downloads: a ring
	// fills round an arrow on its tile, then a check.
	const [shelfSaves, setShelfSaves] = useState<
		Record<string, { fraction: number; state: "progress" | "done" | "error"; started: number }>
	>({});
	const shelfSavesRef = useRef(shelfSaves);
	shelfSavesRef.current = shelfSaves;
	const dropShelfSave = (path: string) =>
		setShelfSaves((all) => {
			const next = { ...all };
			delete next[path];
			return next;
		});
	const saveShelfFile = (path: string) => {
		if (shelfSavesRef.current[path]) return;
		setShelfSaves((all) => ({ ...all, [path]: { fraction: 0, state: "progress", started: Date.now() } }));
		invoke("shelf_save_to_downloads", { path }).catch(() => {
			setShelfSaves((all) => ({ ...all, [path]: { ...all[path], state: "error" } }));
			window.setTimeout(() => dropShelfSave(path), 2200);
		});
	};
	// Where the phone view's back button goes: the Command Center when it
	// was opened from there, otherwise the shelf's files.
	const [phoneShareFrom, setPhoneShareFrom] = useState<"shelf" | "command-center">("shelf");
	const shelfFilePaths = (items: ShelfItem[]) =>
		items.filter((i) => i.type === "file" && i.path).map((i) => i.path as string);
	const startPhoneShare = () => {
		setPhoneShareView(true);
		setPhoneShareActive(true);
		setPhoneShareError(null);
		invoke<{ url: string; public_network: boolean }>("phone_share_start", {
			files: shelfFilePaths(shelfItemsRef.current)
		})
			.then((info) => {
				setPhoneShareUrl(info.url);
				setPhonePublicNetwork(info.public_network);
			})
			.catch((e) => {
				setPhoneShareActive(false);
				setPhoneShareUrl(null);
				setPhoneShareError(
					String(e) === "no-network" ? t("ui.phoneShare.noNetwork") : t("ui.phoneShare.failed")
				);
			});
	};
	// Ends sharing from the PC (the phone's page has its own Finish button,
	// which arrives as phone-share-stopped).
	const stopPhoneShare = () => {
		invoke("phone_share_end").catch(() => {});
		markPhoneShareEnded();
	};
	// Ended, from either side: the shelf keeps everything, a click still
	// saves to Downloads, and "All done" closes it all.
	const markPhoneShareEnded = () => {
		setPhoneShareEnded(true);
		setPhoneShareActive(false);
		setPhoneShareUrl(null);
		setPhoneShareView(false);
		setPhoneConnected(false);
		setPhoneShareError(null);
		setPhoneUploads([]);
		phoneLastPingRef.current = 0;
		setNotchPinnedRef.current(false);
	};
	const markPhoneShareEndedRef = useRef(markPhoneShareEnded);
	markPhoneShareEndedRef.current = markPhoneShareEnded;
	// "All done": leaves sharing for good, emptying the shelf and closing it.
	const finishPhoneShare = () => {
		setPhoneShareEnded(false);
		setShelfSaves({});
		setPhoneUploadDone(new Set());
		setShelfItems([]);
		clearShelfCollapseRef.current();
		setIsOpen(false);
		setBloomMode(restingModeRef.current);
	};
	const addShelfItemsRef = useRef<(paths: string[]) => void>(() => {});
	const setNotchPinnedRef = useRef<(pinned: boolean) => void>(() => {});
	useEffect(() => {
		if (windowLabel !== "main") return;
		const unlisteners: Promise<() => void>[] = [
			// The phone opened the page: show the shelf and keep the notch open
			// while the phone is there, to drop files for it or watch uploads.
			listen("phone-share-connected", () => {
				phoneLastPingRef.current = Date.now();
				setPhoneConnected(true);
				setPhoneShareView(false);
				clearShelfCollapseRef.current();
				setIsHovered(true);
				setIsOpen(true);
				setBloomMode("shelf");
				setNotchPinnedRef.current(true);
			}),
			listen<{ path: string; copied: number; total: number; state: "progress" | "done" | "error" }>(
				"shelf-download",
				(e) => {
					const { path, copied, total, state } = e.payload;
					const entry = shelfSavesRef.current[path];
					if (!entry) return;
					if (state === "progress") {
						setShelfSaves((all) =>
							all[path] ? { ...all, [path]: { ...all[path], fraction: total > 0 ? copied / total : 0 } } : all
						);
						return;
					}
					// Small files copy in an instant; let the ring be seen filling.
					const wait = Math.max(0, 700 - (Date.now() - entry.started));
					setShelfSaves((all) =>
						all[path] ? { ...all, [path]: { ...all[path], fraction: state === "done" ? 1 : all[path].fraction } } : all
					);
					window.setTimeout(() => {
						setShelfSaves((all) => (all[path] ? { ...all, [path]: { ...all[path], state } } : all));
						window.setTimeout(() => dropShelfSave(path), 2200);
					}, wait);
				}
			),
			listen("phone-share-ping", () => {
				phoneLastPingRef.current = Date.now();
			}),
			listen<{
				id: number;
				name: string;
				received: number;
				total: number;
				state: "progress" | "done" | "error";
				path: string | null;
			}>("phone-share-upload", (e) => {
				const u = e.payload;
				if (u.state === "done" && u.path) {
					const path = u.path;
					setPhoneUploads((list) => list.filter((x) => x.id !== u.id));
					addShelfItemsRef.current([path]);
					setPhoneUploadDone((done) => new Set(done).add(path));
					window.setTimeout(() => {
						setPhoneUploadDone((done) => {
							const next = new Set(done);
							next.delete(path);
							return next;
						});
					}, 2600);
					return;
				}
				const state: "progress" | "error" = u.state === "error" ? "error" : "progress";
				setPhoneUploads((list) => {
					const entry = {
						id: u.id,
						name: u.name,
						received: u.received,
						total: u.total,
						state
					};
					return list.some((x) => x.id === u.id)
						? list.map((x) => (x.id === u.id ? entry : x))
						: [entry, ...list];
				});
				if (state === "error") {
					window.setTimeout(
						() => setPhoneUploads((list) => list.filter((x) => x.id !== u.id)),
						2600
					);
				} else if (bloomModeRef.current !== "shelf") {
					setIsOpen(true);
					setBloomMode("shelf");
				}
			}),
			listen("phone-share-stopped", () => {
				if (phoneShareActiveRef.current) markPhoneShareEndedRef.current();
			})
		];
		// The page asks for its list every few seconds while it's open; once
		// that stops (closed, or the phone locked), the notch is free to close.
		const presence = window.setInterval(() => {
			if (phoneLastPingRef.current && Date.now() - phoneLastPingRef.current > 12000) {
				phoneLastPingRef.current = 0;
				setPhoneConnected(false);
				setNotchPinnedRef.current(false);
			}
		}, 2000);
		return () => {
			window.clearInterval(presence);
			unlisteners.forEach((p) => p.then((fn) => fn()).catch(() => {}));
		};
	}, [windowLabel]);
	// The files offered follow the shelf while sharing.
	useEffect(() => {
		if (!phoneShareActive) return;
		invoke("phone_share_update", { files: shelfFilePaths(shelfItems) }).catch(() => {});
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [shelfItems, phoneShareActive]);

	// Opens the shelf on the phone view, from the Command Center.
	const openPhoneShare = () => {
		setPhoneShareFrom("command-center");
		setIsHovered(true);
		setIsOpen(true);
		setBloomMode("shelf");
		// An ended share waits for "All done" on the shelf first.
		if (!phoneShareEnded) startPhoneShare();
	};

	addShelfItemsRef.current = addShelfItems;

	const addShelfText = (text: string) => {
		const prev = shelfItemsRef.current;
		if (prev.some((i) => i.type === "text" && i.text === text)) return;
		if (prev.length >= SHELF_MAX_ITEMS) {
			showShelfNotice(
				t("ui.app.shelfIsFullShelfMaxItemsRemoveAnItemFirst", { SHELF_MAX_ITEMS: SHELF_MAX_ITEMS })
			);
			return;
		}
		const item: ShelfItem = {
			id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
			type: "text",
			name: text.trim().replace(/\s+/g, " ").slice(0, 48),
			text,
			timestamp: Date.now()
		};
		markShelfNew([item.id]);
		setShelfItems([item, ...prev]);
	};

	// Files open in their default app; text items are copied to the clipboard
	// so they can be pasted anywhere. A file that no longer exists is reported
	// and dropped from the shelf.
	const openShelfItem = (item: ShelfItem) => {
		if (item.type === "text") {
			if (!item.text) return;
			writeText(item.text)
				.then(() => showShelfNotice(t("ui.app.copiedToClipboard")))
				.catch((e) => console.error("[shelf] copy failed:", e));
			return;
		}
		if (item.path) {
			const path = item.path;
			invoke("shelf_open", { path }).catch(async (e) => {
				console.error("[shelf] open failed:", path, e);
				// Only a confirmed-missing file leaves the shelf; a transient
				// failure (e.g. no association) must not remove it.
				const alive = await invoke<string[]>("shelf_prune", { paths: [path] }).catch(() => null);
				if (alive && alive.length === 0) {
					showShelfNotice(t("ui.app.fileNoLongerExistsRemovedFromShelf"));
					removeShelfItem(item.id);
				} else {
					showShelfNotice(t("ui.app.couldnTOpenTheFile"));
				}
			});
		}
	};

	// Shelf drag-and-drop plumbing. The backend registers its own OLE drop
	// target (src-tauri/src/shelf.rs) because wry's target can go stale when
	// WebView2 recreates its render child; it emits the shelf-drag-* events
	// below. Drag-enter switches to the shelf panel (restoring the previous
	// mode on cancel); drop stashes the real file paths.
	const [isDragHovering, setIsDragHovering] = useState(false);
	const shelfPrevModeRef = useRef<BloomMode>("status");
	const shelfPrevOpenRef = useRef(false);
	const shelfDragActiveRef = useRef(false);
	useEffect(() => {
		let unlisteners: (() => void)[] = [];
		let cancelled = false;

		const enter = (event: { payload: { paths?: string[]; text?: string } }) => {
			// Our own drag-out starts with the cursor over the notch; ignore
			// the enter it causes instead of flashing the hover state.
			if (shelfSelfDragRef.current) return;
			console.info("[shelf] drag-enter:", event.payload.paths ?? event.payload.text);
			setIsDragHovering(true);
			const prev = bloomModeRef.current;
			if (prev === "announcement" || prev === "shelf") return;
			shelfPrevModeRef.current = prev;
			shelfPrevOpenRef.current = isOpenRef.current;
			shelfDragActiveRef.current = true;
			setIsOpen(true);
			setBloomMode("shelf");
		};
		const leave = () => {
			setIsDragHovering(false);
			if (shelfDragActiveRef.current) {
				shelfDragActiveRef.current = false;
				if (bloomModeRef.current === "shelf") {
					setIsOpen(shelfPrevOpenRef.current);
					setBloomMode(shelfPrevModeRef.current);
				}
			}
		};
		const drop = (event: { payload: { paths?: string[]; text?: string } }) => {
			setIsDragHovering(false);
			shelfDragActiveRef.current = false;
			shelfSelfDropAtRef.current = Date.now();
			const paths = event.payload.paths ?? [];
			const text = event.payload.text;
			console.info("[shelf] drop:", paths.length > 0 ? paths : text);
			if (paths.length === 0 && !text) return;
			if (paths.length > 0) addShelfItems(paths);
			if (text) addShelfText(text);
			if (bloomModeRef.current !== "announcement") {
				setIsOpen(true);
				setBloomMode("shelf");
			}
			collapseShelfSoon();
		};

		Promise.all([
			listen<{ paths?: string[]; text?: string }>("shelf-drag-enter", enter),
			listen("shelf-drag-leave", leave),
			listen<{ paths?: string[]; text?: string }>("shelf-drag-drop", drop)
		])
			.then((fns) => {
				if (cancelled) {
					fns.forEach((fn) => fn());
				} else {
					unlisteners = fns;
				}
			})
			.catch((e) => console.error("[shelf] drag-drop listener failed:", e));

		invoke("setup_shelf_drop").catch((e) => console.error("[shelf] drop target setup failed:", e));

		return () => {
			cancelled = true;
			unlisteners.forEach((fn) => fn());
		};
	}, []);

	// Open the notch on an unseen announcement; stays open until dismissed.
	useEffect(() => {
		if (!announcement || announcementDismissed) return;
		if (announcementShownRef.current === announcement.id) return;
		announcementShownRef.current = announcement.id;
		setBloomMode("announcement");
		if (peeksOnAlerts) triggerEventPeek(6000);
	}, [announcement, announcementDismissed, peeksOnAlerts, triggerEventPeek]);

	// Leave the announcement view once it is dismissed (or gone).
	useEffect(() => {
		if (bloomMode === "announcement" && (!announcement || announcementDismissed)) {
			setBloomMode(mediaInfo.has_media && isPlaying ? "music" : "status");
		}
	}, [bloomMode, announcement, announcementDismissed, mediaInfo.has_media, isPlaying]);

	// Window height is now kept constant to prevent rendering layout lag and sharp corners

	const lastScrollTime = useRef(0);
	const handleWheel = (e: React.WheelEvent) => {
		const target = e.target as HTMLElement;
		if (
			target.closest(".calendar-container") ||
			target.closest(".timer-column") ||
			target.closest(".shelf-content") ||
			target.closest(".qp-list")
		) {
			return;
		}

		const now = Date.now();
		if (now - lastScrollTime.current < 250) return;

		// Use absolute values to detect horizontal swipe gestures on trackpad
		const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
		if (Math.abs(delta) < 5) return; // Ignore tiny movements

		if (cycleBloomMode(delta > 0 ? 1 : -1)) lastScrollTime.current = now;
	};

	function panelEnabled(panel: NotchPanel) {
		if (panel === "calendar") return settingsCalendarEnabled;
		if (panel === "command-center") return settingsControlsPanelEnabled;
		return settingsDevicesPanelEnabled;
	}

	// Settings keeps at least one panel on; if a hand-edited settings file turns
	// them all off, Controls stays so the open notch is never empty.
	function panelAvailable(panel: NotchPanel) {
		if (!NOTCH_PANELS.some(panelEnabled)) return panel === "command-center";
		return panelEnabled(panel);
	}

	// Wheel and swipe navigate panels, even from a collapsed live activity.
	// Music and shelf remain entry points through their activity affordances.
	const cycleBloomMode = (direction: 1 | -1) => {
		if (bloomMode === "announcement") return false;
		const panels = NOTCH_PANELS.filter(panelAvailable);
		const currentIndex = panels.indexOf(bloomMode as NotchPanel);
		const nextMode =
			currentIndex === -1
				? openingPanel()
				: panels[(currentIndex + direction + panels.length) % panels.length];
		setIsOpen(true);
		setBloomMode(nextMode);
		return true;
	};

	// Arrows and wheel both stay within panels once one is open.
	const cyclePanel = (direction: 1 | -1) => {
		const panels = NOTCH_PANELS.filter(panelAvailable);
		const index = panels.indexOf(bloomMode as NotchPanel);
		if (index === -1 || panels.length < 2) return;
		setBloomMode(panels[(index + direction + panels.length) % panels.length]);
	};

	// Timer state
	const [timerSeconds, setTimerSeconds] = useState(0);
	const [isTimerRunning, setIsTimerRunning] = useState(false);
	const [isTimerFinished, setIsTimerFinished] = useState(false);
	const [isEditingTimer, setIsEditingTimer] = useState(false);
	const [timerEditDigits, setTimerEditDigits] = useState("");
	const [lastDurationSeconds, setLastDurationSeconds] = useState(() => {
		const stored = parseInt(localStorage.getItem("bloom-timer-last-duration") || "", 10);
		return Number.isFinite(stored) && stored > 0 ? stored : 25 * 60;
	});
	const timerInputRef = useRef<HTMLInputElement>(null);
	const timerEditActiveRef = useRef(false);
	const timerIntervalRef = useRef<any>(null);
	const prevTimerFinishedRef = useRef(false);

	const formatTimerTime = (totalSeconds: number) => {
		const mins = Math.floor(Math.abs(totalSeconds) / 60);
		const secs = Math.abs(totalSeconds) % 60;
		return `${mins}:${secs.toString().padStart(2, "0")}`;
	};

	const startTimer = (seconds: number) => {
		// Unlock audio here (user gesture) so the completion chime can play later.
		getTimerChimeCtx();
		timerEditActiveRef.current = false;
		setIsEditingTimer(false);
		setTimerSeconds(seconds);
		setLastDurationSeconds(seconds);
		localStorage.setItem("bloom-timer-last-duration", String(seconds));
		setIsTimerRunning(true);
		setIsTimerFinished(false);
	};

	const resetTimer = () => {
		timerEditActiveRef.current = false;
		setIsEditingTimer(false);
		setIsTimerRunning(false);
		setTimerSeconds(0);
		setIsTimerFinished(false);
	};

	// Idle/finished play restarts the last duration; paused play resumes.
	const handlePrimaryTimerAction = () => {
		if (isEditingTimer) {
			commitTimerEdit(true);
		} else if (isTimerRunning) {
			setIsTimerRunning(false);
		} else if (timerSeconds > 0) {
			getTimerChimeCtx();
			setIsTimerRunning(true);
		} else {
			startTimer(lastDurationSeconds);
		}
	};

	// Keep raw digits in the input; the clock adds the colon without moving the caret.
	// A running timer pauses to be edited, like a microwave's door.
	const beginTimerEdit = () => {
		if (isEditingTimer) return;
		if (isTimerRunning) setIsTimerRunning(false);
		if (isTimerFinished) resetTimer();
		const base = timerSeconds > 0 ? timerSeconds : lastDurationSeconds;
		setTimerEditDigits(timerSecondsToDigits(base));
		timerEditActiveRef.current = true;
		setIsEditingTimer(true);
	};

	// The wheel over the clock: a minute per notch, up or down, running or not.
	const timerWheelAccum = useRef(0);
	const nudgeTimer = (direction: 1 | -1) => {
		if (isEditingTimer) {
			const current = timerDigitsToSeconds(timerEditDigits) ?? 0;
			const next = Math.min(MAX_TIMER_SECONDS, Math.max(0, current + direction * TIMER_WHEEL_STEP));
			setTimerEditDigits(next > 0 ? timerSecondsToDigits(next) : "");
			return;
		}
		const base = timerSeconds > 0 ? timerSeconds : isTimerFinished ? 0 : lastDurationSeconds;
		const next = Math.min(MAX_TIMER_SECONDS, Math.max(0, base + direction * TIMER_WHEEL_STEP));
		if (next === 0) {
			resetTimer();
			return;
		}
		setIsTimerFinished(false);
		setTimerSeconds(next);
		if (!isTimerRunning) {
			setLastDurationSeconds(next);
			localStorage.setItem("bloom-timer-last-duration", String(next));
		}
	};
	const handleTimerWheel = (e: React.WheelEvent) => {
		e.stopPropagation();
		// Touchpads send many small deltas: a step per ~50px of scrolling.
		timerWheelAccum.current += e.deltaY;
		if (Math.abs(timerWheelAccum.current) < 50 && Math.abs(e.deltaY) < 50) return;
		const direction = timerWheelAccum.current < 0 ? 1 : -1;
		timerWheelAccum.current = 0;
		nudgeTimer(direction);
	};

	const commitTimerEdit = (start: boolean) => {
		if (!timerEditActiveRef.current) return;
		const total = timerDigitsToSeconds(timerEditDigits);
		if (total === null && start) {
			timerInputRef.current?.focus();
			return;
		}
		timerEditActiveRef.current = false;
		setIsEditingTimer(false);
		if (total === null) return;
		const base = timerSeconds > 0 ? timerSeconds : lastDurationSeconds;
		// A tap that changes nothing (e.g. paused timer) must not reset the state.
		if (!start && total === base) return;
		localStorage.setItem("bloom-timer-last-duration", String(total));
		setLastDurationSeconds(total);
		setTimerSeconds(total);
		setIsTimerRunning(start);
		setIsTimerFinished(false);
		if (start) getTimerChimeCtx();
	};

	useEffect(() => {
		if (isEditingTimer) {
			// The notch uses WS_EX_NOACTIVATE: DOM focus alone cannot receive typing.
			let cancelled = false;
			void getCurrentWebviewWindow()
				.setFocus()
				.then(() => {
					if (cancelled) return;
					timerInputRef.current?.focus();
					timerInputRef.current?.select();
				})
				.catch(console.error);
			return () => {
				cancelled = true;
			};
		}
	}, [isEditingTimer]);

	const timerEditValid = timerDigitsToSeconds(timerEditDigits) !== null;
	useEffect(() => {
		if (!isTimerFinished) {
			setTimerDoneSeen(false);
			timerDoneStopPendingRef.current = false;
		}
	}, [isTimerFinished]);

	const timerState: "idle" | "running" | "paused" | "finished" = isEditingTimer
		? "idle"
		: isTimerFinished
			? "finished"
			: isTimerRunning
				? "running"
				: timerSeconds > 0
					? "paused"
					: "idle";
	const timerDisplaySeconds =
		timerSeconds > 0 || isTimerFinished ? timerSeconds : lastDurationSeconds;
	const primaryTimerLabel = isTimerRunning
		? t("notch.calendar.pause")
		: timerSeconds > 0
			? t("notch.calendar.resume")
			: isTimerFinished
				? t("notch.calendar.restart")
				: t("notch.calendar.start");
	const timerEndTime =
		timerSeconds > 0 && !isTimerFinished
			? new Date(Date.now() + timerSeconds * 1000).toLocaleTimeString(getLocale(), {
					hour: "2-digit",
					minute: "2-digit",
					hour12: !timeFormat24h
				})
			: null;

	// How much of the run has passed, for the ring around the timer: none while
	// idle, all of it once finished.
	const timerRingFraction = isTimerFinished
		? 1
		: timerSeconds > 0 && lastDurationSeconds > 0
			? Math.min(1, Math.max(0, 1 - timerSeconds / lastDurationSeconds))
			: 0;

	// Split the display time into individual flip-clock digits. Keys are counted
	// from the right so existing digits keep their identity when minutes grow
	// from two digits to three. The editor occupies the same clock row.
	const clockText = isEditingTimer
		? formatTimerDigits(timerEditDigits)
		: formatTimerTime(timerDisplaySeconds);
	const [clockMinutesText, clockSecondsText] = clockText.split(":");
	const clockMinutesPadded = clockMinutesText.padStart(2, "0");
	const clockCompact = clockMinutesPadded.length > 2;
	const minuteDigitItems = clockMinutesPadded
		.split("")
		.map((digit, i, arr) => ({ digit, key: `m${arr.length - i}` }));
	const secondDigitItems = clockSecondsText
		.split("")
		.map((digit, i, arr) => ({ digit, key: `s${arr.length - i}` }));

	useEffect(() => {
		if (isTimerRunning && timerSeconds > 0) {
			timerIntervalRef.current = setInterval(() => {
				setTimerSeconds((s) => s - 1);
			}, 1000);
		} else if (isTimerRunning && timerSeconds === 0) {
			setIsTimerRunning(false);
			setIsTimerFinished(true);
		}
		return () => {
			if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
		};
	}, [isTimerRunning, timerSeconds === 0]);

	// Completion moment: chime once and reveal the notch in peek mode.
	useEffect(() => {
		if (isTimerFinished && !prevTimerFinishedRef.current) {
			if (settingsTimerSoundEnabled) playTimerChime();
			if (peeksOnAlerts) triggerEventPeek(6000);
		}
		prevTimerFinishedRef.current = isTimerFinished;
	}, [isTimerFinished, settingsTimerSoundEnabled, peeksOnAlerts, triggerEventPeek]);

	const lastTrackRef = useRef<string | null>(null);
	const lastPlayingRef = useRef<boolean>(false);
	const [musicActivityVisible, setMusicActivityVisible] = useState(false);

	// Keep a paused media session visible briefly so it can be resumed, then
	// clear its compact activity even if Windows retains the media session.
	useEffect(() => {
		if (!settingsMusicModeEnabled || !mediaInfo.has_media) {
			setMusicActivityVisible(false);
			return;
		}
		setMusicActivityVisible(true);
		if (isPlaying) return;
		const timeout = window.setTimeout(() => setMusicActivityVisible(false), 5000);
		return () => window.clearTimeout(timeout);
	}, [settingsMusicModeEnabled, mediaInfo.has_media, isPlaying]);

	// Like the Dynamic Island, the collapsed notch shows one live activity at a
	// time. Music fades a few seconds after playback stops. A set timer
	// (running, paused or just finished) takes the pill, and music then moves to
	// its own bubble beside it.
	const timerActive = timerSeconds > 0 || isTimerFinished;
	const musicActivity =
		settingsMusicModeEnabled &&
		settingsMusicCompactNotch &&
		mediaInfo.has_media &&
		musicActivityVisible;
	const collapsedMode = musicActivity && !timerActive && !agentAlert ? "music" : "status";
	// Tucked into the corner, nothing stays beside the (hidden) pill.
	const showMusicBubble =
		musicActivity &&
		(timerActive || !!agentAlert) &&
		!isOpen &&
		isVisible &&
		!isHidden &&
		dotPhase === "off";
	const showShelfBubble =
		shelfItems.length > 0 &&
		!isOpen &&
		isVisible &&
		!isHidden &&
		bloomMode !== "announcement" &&
		dotPhase === "off";
	restingModeRef.current = collapsedMode;
	bloomModeRef.current = bloomMode;

	// A click opens the last-used panel when memory is enabled, otherwise the
	// selected default. If that panel is turned off, the first one that's on.
	const openingPanel = (): NotchPanel => {
		const preferred = rememberPanelEnabled ? (lastPanel ?? defaultPanel) : defaultPanel;
		if (panelAvailable(preferred)) return preferred;
		return NOTCH_PANELS.find(panelAvailable) ?? "command-center";
	};

	// Whether Connected devices was opened from the music player's
	// headphones button, so its header offers a way back to the player.
	const [devicesFromMusic, setDevicesFromMusic] = useState(false);
	useEffect(() => {
		if (bloomMode !== "devices") setDevicesFromMusic(false);
	}, [bloomMode]);

	// Expands the notch into a panel, or into an activity's own view.
	const openNotch = (view: NotchPanel | "music" | "shelf") => {
		if (bloomMode === "announcement") return;
		// Clicking a live activity skips hover expansion, so enter the same
		// interaction state as opening the ordinary notch.
		setIsHovered(true);
		setIsOpen(true);
		setBloomMode(view);
	};

	// The music player's headphones button: the Connected devices panel lists
	// the audio outputs, or Sound settings if that panel is turned off.
	const showAudioDevices = () => {
		if (panelAvailable("devices")) {
			setDevicesFromMusic(true);
			openNotch("devices");
		} else invoke("open_sound_settings").catch(() => {});
	};

	const enterDotMode = () => {
		if (dotPhase !== "off") return;
		cancelHoverRelease();
		setIsOpen(false);
		setIsHovered(false);
		setIsNotchHovered(false);
		localStorage.setItem("bloom-notch-dot", "true");
		runDotPhases([["collapsing", 0]]);
		dotLater(() => {
			setDotPhase("toDot");
			startBeam(notchCenterXRef.current, cornerXRef.current(cornerShownRef.current), BEAM_DURATION, () =>
				setDotPhase("dot")
			);
		}, 280);
	};

	const exitDotMode = () => {
		if (dotPhase !== "dot") return;
		localStorage.setItem("bloom-notch-dot", "false");
		runDotPhases([["fromDot", 0]]);
		startBeam(cornerXRef.current(cornerShownRef.current), notchCenterXRef.current, BEAM_DURATION, () => {
			setDotPhase("expanding");
			dotLater(() => setDotPhase("off"), 260);
		});
	};

	// Hovering the corner tab opens its notice; it closes only once the pointer
	// is CORNER_RELEASE_MARGIN px away from the tab and the notice card.
	const CORNER_RELEASE_MARGIN = 60;
	const cornerReleaseCleanupRef = useRef<(() => void) | null>(null);
	const cancelCornerRelease = () => {
		cornerReleaseCleanupRef.current?.();
		cornerReleaseCleanupRef.current = null;
	};
	const finishCornerHover = () => {
		cancelCornerRelease();
		setCornerHover(false);
		setCornerNotice(null);
		invoke("set_notch_hovered", { hovered: false }).catch(() => {});
	};
	const beginCornerRelease = () => {
		cancelCornerRelease();
		const onMove = (e: MouseEvent) => {
			const boxes = [dotRef.current, cornerNoticeRef.current]
				.filter((el): el is HTMLDivElement => el !== null)
				.map((el) => el.getBoundingClientRect());
			if (boxes.length === 0) return finishCornerHover();
			const m = CORNER_RELEASE_MARGIN;
			const inside = boxes.some(
				(r) =>
					e.clientX >= r.left - m &&
					e.clientX <= r.right + m &&
					e.clientY >= r.top - m &&
					e.clientY <= r.bottom + m
			);
			if (!inside) finishCornerHover();
		};
		window.addEventListener("mousemove", onMove);
		document.documentElement.addEventListener("mouseleave", finishCornerHover);
		cornerReleaseCleanupRef.current = () => {
			window.removeEventListener("mousemove", onMove);
			document.documentElement.removeEventListener("mouseleave", finishCornerHover);
		};
	};

	// Corner-mode notices. Each source reports only while tucked away; leaving
	// the corner clears what's pending.
	const notifyCorner = (text: string) => {
		if (dotPhase !== "dot" || !text) return;
		setCornerNotice({ id: Date.now(), text });
	};
	useEffect(() => {
		if (dotPhase !== "dot" && dotPhase !== "moving") {
			cancelCornerRelease();
			setCornerNotice(null);
			setCornerHover(false);
		}
	}, [dotPhase]);
	const lastSongRef = useRef("");
	useEffect(() => {
		const song = mediaInfo.has_media && mediaInfo.title ? `${mediaInfo.title} — ${mediaInfo.artist}` : "";
		if (song && lastSongRef.current && song !== lastSongRef.current) notifyCorner(`♪ ${song}`);
		lastSongRef.current = song;
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [mediaInfo.title, mediaInfo.artist, mediaInfo.has_media]);
	useEffect(() => {
		if (!deviceAlert) return;
		notifyCorner(
			`${deviceAlert.name} · ${deviceAlert.connected ? t("notch.commandCenter.connected") : t("ui.app.disconnected")}`
		);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [deviceAlert?.runId]);
	useEffect(() => {
		if (showLowBatteryPulse) notifyCorner(t("notch.status.lowBattery"));
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [showLowBatteryPulse]);
	useEffect(() => {
		if (agentAlert) notifyCorner(`${AGENT_NAMES[agentAlert.agent]} · ${agentAlert.project}`);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [agentAlert?.session, agentAlert?.kind]);

	const rememberPanel = (panel: NotchPanel) => {
		if (panel === lastPanel) return;
		setLastPanel(panel);
		localStorage.setItem("bloom-notch-last-panel", panel);
		invoke("save_setting", { key: "bloom-notch-last-panel", value: panel }).catch(console.error);
	};
	rememberPanelRef.current = rememberPanel;

	// Called by views that take typed input; see releaseNotchHover.
	const setNotchPinned = useCallback((pinned: boolean) => {
		notchPinnedRef.current = pinned;
		if (!pinned && releaseDeferredRef.current) {
			releaseDeferredRef.current = false;
			releaseNotchHover();
		}
		// releaseNotchHover only touches refs and state setters.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);
	setNotchPinnedRef.current = setNotchPinned;

	// In peek mode, briefly show the notch when a new track starts or playback
	// resumes. The notch itself never switches views for media; the collapsed
	// pill follows the live-activity rule below.
	useEffect(() => {
		const isNewTrackWhilePlaying = mediaInfo.title !== lastTrackRef.current && isPlaying;
		const justStartedPlaying = isPlaying && !lastPlayingRef.current;

		// Peek notch on media events (play start or track change)
		if (peeksOnAlerts && (isNewTrackWhilePlaying || justStartedPlaying)) {
			triggerEventPeek(3000);
		}

		lastTrackRef.current = mediaInfo.title;
		lastPlayingRef.current = isPlaying;
	}, [isPlaying, mediaInfo.title, peeksOnAlerts, triggerEventPeek]);

	// Leave a panel that has just been turned off in Settings.
	useEffect(() => {
		const panel = asNotchPanel(bloomMode);
		if (panel && !panelAvailable(panel)) {
			setBloomMode(isOpen ? openingPanel() : collapsedMode);
		}
	}, [
		settingsCalendarEnabled,
		settingsControlsPanelEnabled,
		settingsDevicesPanelEnabled,
		bloomMode,
		isOpen
	]);

	// Leave the music view when music is turned off or the player ends its media
	// session: an open notch falls back to the remembered panel.
	useEffect(() => {
		if (bloomMode === "music" && !(settingsMusicModeEnabled && mediaInfo.has_media)) {
			setBloomMode(isOpen ? openingPanel() : collapsedMode);
		}
	}, [settingsMusicModeEnabled, mediaInfo.has_media, bloomMode, isOpen]);

	// A device connecting or disconnecting takes the pill for a few seconds,
	// like the Dynamic Island: its drawing, name and battery. It never takes
	// over a notch the user has open, an announcement or the shelf. In peek
	// and smart modes it shows the notch for as long as it lasts.
	//
	// Alerts for other devices wait their turn (two drives plugged in
	// together show one after the other); a newer alert for the device on
	// screen replaces it. The queue is short: a burst of devices shouldn't
	// hold the notch for long.
	const deviceAlertQueueRef = useRef<Omit<DeviceAlert, "runId">[]>([]);
	const presentDeviceAlertRef = useRef<(alert: Omit<DeviceAlert, "runId">) => void>(() => {});
	presentDeviceAlertRef.current = (alert) => {
		const duration = alert.connected ? DEVICE_ALERT_MS.connected : DEVICE_ALERT_MS.disconnected;
		setDeviceAlert({ ...alert, runId: Date.now() });
		setDeviceAlertOnScreen(true);
		setBloomMode("device");
		if (peeksOnAlerts) triggerEventPeek(duration);
		if (deviceAlertTimerRef.current) clearTimeout(deviceAlertTimerRef.current);
		deviceAlertTimerRef.current = setTimeout(() => {
			const next = deviceAlertQueueRef.current.shift();
			if (next && !isOpenRef.current) presentDeviceAlertRef.current(next);
			else {
				deviceAlertQueueRef.current = [];
				setDeviceAlert(null);
			}
		}, duration);
	};
	const showDeviceAlert = useCallback((alert: Omit<DeviceAlert, "runId">) => {
		const mode = bloomModeRef.current;
		if (isOpenRef.current || mode === "announcement" || mode === "shelf") return;
		const current = deviceAlertRef.current;
		if (current && current.id !== alert.id) {
			const queue = deviceAlertQueueRef.current.filter((queued) => queued.id !== alert.id);
			deviceAlertQueueRef.current = [...queue, alert].slice(-DEVICE_ALERT_QUEUE);
			return;
		}
		presentDeviceAlertRef.current(alert);
	}, []);

	useEffect(() => {
		if (windowLabel !== "main") return;
		const unlistenConnection = listen<BluetoothConnection>(
			"bluetooth-connection",
			({ payload }) => {
				showDeviceAlert({
					id: payload.id,
					art: deviceLookFor(payload.name) ?? deviceArtFor(payload),
					name: payload.name,
					connected: payload.connected,
					battery: payload.battery
				});
				// A disconnected device's bud levels are out of date by its next connect.
				if (!payload.connected) {
					setBudsById((all) => {
						if (!(payload.id in all)) return all;
						const { [payload.id]: _gone, ...rest } = all;
						return rest;
					});
				}
			}
		);
		// Windows often reports a battery level a moment after the device
		// connects; fill it into the alert if that device is still showing.
		const unlistenBattery = listen<{ id: string; battery: number }>(
			"bluetooth-battery",
			({ payload }) => {
				setDeviceAlert((alert) =>
					alert && alert.id === payload.id && alert.connected
						? { ...alert, battery: payload.battery }
						: alert
				);
			}
		);
		// Earbuds that report each bud's and the case's level send them a
		// moment after connecting.
		const unlistenBuds = listen<BudsBattery & { id: string }>("bluetooth-buds", ({ payload }) => {
			const { id, ...buds } = payload;
			setDeviceAlert((alert) =>
				alert && alert.id === id && alert.connected ? { ...alert, buds } : alert
			);
			setBudsById((all) => ({ ...all, [id]: buds }));
		});
		// USB devices, and what's plugged into the 3.5 mm jack. A wired audio
		// device's drawing can be picked in Connected devices.
		const showWired = ({ payload }: { payload: UsbConnection }) => {
			const name = usbDisplayName(payload);
			showDeviceAlert({
				id: payload.id,
				art: (isWiredAudio(payload.class) ? deviceLookFor(name) : null) ?? usbArtFor(payload),
				name,
				connected: payload.connected,
				battery: null,
				usb: true
			});
		};
		const unlistenUsb = listen<UsbConnection>("usb-connection", showWired);
		const unlistenJack = listen<UsbConnection>("wired-audio-connection", showWired);
		return () => {
			unlistenConnection.then((f) => f());
			unlistenBattery.then((f) => f());
			unlistenUsb.then((f) => f());
			unlistenJack.then((f) => f());
			unlistenBuds.then((f) => f());
		};
	}, [windowLabel, showDeviceAlert]);

	// In a dev build, any drawing can be shown from the console, e.g.
	// __bloomDeviceAlert("stem-buds", "AirPods Pro", true, 82), and a late
	// battery report sent with __bloomDeviceBattery("dev", 64).
	useEffect(() => {
		if (!import.meta.env.DEV) return;
		const w = window as unknown as Record<string, unknown>;
		w.__bloomDeviceAlert = (
			art: DeviceArtKey,
			name: string,
			connected = true,
			battery: number | null = null
		) => showDeviceAlert({ id: "dev", art, name, connected, battery });
		// __bloomUsb("disk", "SanDisk Cruzer Blade USB Device", true, "a")
		// stands in for the backend's usb-connection event.
		w.__bloomUsb = (kind: string, name: string, connected = true, id = "usb-dev") =>
			showDeviceAlert({
				id,
				art: usbArtFor({ class: kind, name }),
				name: usbDisplayName({ class: kind, name }),
				connected,
				battery: null,
				usb: true
			});
		// __bloomDeviceBuds("dev", [90, false], [80, true], [40, false]) stands
		// in for bluetooth-buds; pass null for a part with no reading.
		const part = (p: [number, boolean] | null) => (p ? { level: p[0], charging: p[1] } : null);
		w.__bloomDeviceBuds = (
			id: string,
			left: [number, boolean] | null,
			right: [number, boolean] | null,
			caseLevel: [number, boolean] | null
		) =>
			setDeviceAlert((alert) =>
				alert && alert.id === id && alert.connected
					? { ...alert, buds: { left: part(left), right: part(right), case: part(caseLevel) } }
					: alert
			);
		w.__bloomDeviceBattery = (id: string, battery: number) =>
			setDeviceAlert((alert) =>
				alert && alert.id === id && alert.connected ? { ...alert, battery } : alert
			);
	}, [showDeviceAlert]);

	// The clock row normally returns when the alert's exit animation ends.
	// If the alert never rendered (the notch was still starting up), there's
	// no exit to wait for, so bring it back shortly after the alert ends.
	useEffect(() => {
		if (deviceAlert) return;
		const timer = setTimeout(() => setDeviceAlertOnScreen(false), 400);
		return () => clearTimeout(timer);
	}, [deviceAlert]);

	// Back to the resting view once the alert is over.
	useEffect(() => {
		if (bloomMode === "device" && !deviceAlert) {
			setBloomMode(isOpenRef.current ? openingPanel() : collapsedMode);
		}
		// openingPanel only reads settings state already in this render.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [bloomMode, deviceAlert, collapsedMode]);

	// The collapsed notch always shows its current live activity: music while a
	// session exists, the timer (with music in its bubble) once one is set, and
	// the clock otherwise. An open notch is left alone.
	useEffect(() => {
		if (isOpen || announcementOpenRef.current) return;
		if ((bloomMode === "status" || bloomMode === "music") && bloomMode !== collapsedMode) {
			setBloomMode(collapsedMode);
		}
	}, [collapsedMode, bloomMode, isOpen]);

	// Update time
	useEffect(() => {
		const updateTime = () => {
			const now = new Date();
			setTime(
				now.toLocaleTimeString(getLocale(), {
					hour: "2-digit",
					minute: "2-digit",
					hour12: !timeFormat24h
				})
			);
		};

		updateTime();
		const interval = setInterval(updateTime, 1000);

		return () => {
			clearInterval(interval);
		};
	}, [timeFormat24h]);

	// Battery API
	useEffect(() => {
		let battery: any = null;

		const initBattery = async () => {
			try {
				battery = await (navigator as any).getBattery();

				const updateBattery = () => {
					setBatteryLevel(Math.round(battery.level * 100));
					setIsCharging(battery.charging);
				};

				updateBattery();

				battery.addEventListener("levelchange", updateBattery);
				battery.addEventListener("chargingchange", updateBattery);

				return () => {
					battery.removeEventListener("levelchange", updateBattery);
					battery.removeEventListener("chargingchange", updateBattery);
				};
			} catch (e) {
				// Battery API not supported
			}
		};

		initBattery();
	}, []);

	// Listen for Volume Changes
	useEffect(() => {
		const unlisten = listen<{ volume: number; is_muted: boolean }>("volume-change", (event) => {
			setVolume(event.payload.volume);
			setIsMuted(event.payload.is_muted);
		});
		return () => {
			unlisten.then((fn) => fn());
		};
	}, []);

	// Wi-Fi is a three-state control: Off, on-but-not-connected, Connected.
	// The radio state alone can't tell those apart, so get_wifi_status returns
	// both flags, plus the connected network's name. Returns false so the startup loader knows to retry.
	const refreshWifiStatus = useCallback(async (): Promise<boolean> => {
		try {
			setWifiStatus(await invoke<WifiStatus>("get_wifi_status"));
			return true;
		} catch {
			return false;
		}
	}, []);

	// Seed the Wi-Fi pill at startup. The first call can fail while the WLAN
	// service is still coming up, so retry instead of leaving the pill stuck on
	// its default.
	useEffect(() => {
		let cancelled = false;
		let retryTimer: ReturnType<typeof setTimeout> | undefined;
		const initializeWifiStatus = async (attempt: number) => {
			const loaded = await refreshWifiStatus();
			if (!loaded && !cancelled && attempt < 3) {
				retryTimer = setTimeout(() => void initializeWifiStatus(attempt + 1), (attempt + 1) * 1000);
			}
		};
		void initializeWifiStatus(0);
		return () => {
			cancelled = true;
			if (retryTimer) clearTimeout(retryTimer);
		};
	}, [refreshWifiStatus]);

	// Connected Bluetooth devices for the tile, refreshed whenever the backend
	// reports a device connecting, disconnecting, pairing or being removed.
	useEffect(() => {
		if (!bluetoothEnabled) {
			setBtConnectedNames([]);
			return;
		}
		const refresh = () =>
			invoke<{ name: string; connected: boolean }[]>("bluetooth_list_devices")
				.then((devices) =>
					setBtConnectedNames(devices.filter((d) => d.connected).map((d) => d.name))
				)
				.catch(() => {});
		let debounce: ReturnType<typeof setTimeout> | undefined;
		void refresh();
		const unlisten = listen("bluetooth-changed", () => {
			clearTimeout(debounce);
			debounce = setTimeout(() => void refresh(), 400);
		});
		return () => {
			clearTimeout(debounce);
			unlisten.then((f) => f());
		};
	}, [bluetoothEnabled]);

	// The backend reports connection changes and finished scans as they
	// happen, so the pill follows without waiting for the next poll.
	useEffect(() => {
		let debounce: ReturnType<typeof setTimeout> | undefined;
		const unlisten = listen("wifi-changed", () => {
			clearTimeout(debounce);
			debounce = setTimeout(() => void refreshWifiStatus(), 300);
		});
		return () => {
			clearTimeout(debounce);
			unlisten.then((f) => f());
		};
	}, [refreshWifiStatus]);

	// Load bluetooth/volume/brightness state on mount
	useEffect(() => {
		invoke<boolean>("get_bluetooth_state")
			.then(setBluetoothEnabled)
			.catch(() => {});
		invoke<boolean>("get_battery_saver_state")
			.then(setBatterySaverEnabled)
			.catch(() => {});
		invoke<{ volume: number; is_muted: boolean }>("get_volume_state")
			.then((state) => {
				setVolume(state.volume);
				setIsMuted(state.is_muted);
			})
			.catch(() => {});
		invoke<number>("get_brightness")
			.then(setCurrentBrightness)
			.catch(() => {});

		// Poll battery saver state every 5s (since we can't listen for changes)
		const interval = setInterval(() => {
			invoke<boolean>("get_battery_saver_state")
				.then(setBatterySaverEnabled)
				.catch(() => {});
		}, 5000);
		return () => clearInterval(interval);
	}, []);

	// Refresh Wi-Fi status while the command center is open so changes made
	// outside Bloom (keyboard toggle, Windows quick settings) show up.
	useEffect(() => {
		if (bloomMode !== "command-center") return;
		void refreshWifiStatus();
		const interval = setInterval(() => void refreshWifiStatus(), 5000);
		return () => clearInterval(interval);
	}, [bloomMode, refreshWifiStatus]);

	// Poll system metrics for status widgets
	useEffect(() => {
		const fetchMetrics = () => {
			invoke<number>("get_cpu_usage")
				.then(setCpuUsage)
				.catch((e) => console.warn("CPU:", e));
			invoke<number>("get_ram_usage")
				.then(setRamUsage)
				.catch((e) => console.warn("RAM:", e));
			invoke<number>("get_disk_space")
				.then(setDiskSpace)
				.catch((e) => console.warn("Disk:", e));
			invoke<[number, number]>("get_network_speed")
				.then(([up, down]) => {
					setNetUpSpeed(up);
					setNetDownSpeed(down);
				})
				.catch(() => {});
		};
		fetchMetrics();
		const interval = setInterval(fetchMetrics, 3000);
		return () => clearInterval(interval);
	}, []);

	// Listen for brightness changes
	useEffect(() => {
		const unlisten = listen<{ brightness: number }>("brightness-change", (event) => {
			setCurrentBrightness(event.payload.brightness);
		});
		return () => {
			unlisten.then((fn) => fn());
		};
	}, []);

	// Native Windows Media Controls - Listen for updates from background worker
	useEffect(() => {
		const unlisten = listen<MediaInfo>("media-update", (event) => {
			const info = event.payload;
			if (!info) return;

			setMediaInfo((prev) => {
				// Find if artwork changed by checking the first element
				const prevArt = prev.artwork?.[0];
				const nextArt = info.artwork?.[0];
				const artChanged = prevArt !== nextArt;

				if (
					prev.title === info.title &&
					prev.artist === info.artist &&
					prev.is_playing === info.is_playing &&
					prev.has_media === info.has_media &&
					!artChanged &&
					prev.position_ms === info.position_ms &&
					prev.duration_ms === info.duration_ms
				) {
					return prev;
				}

				// Update playing state separately for the hook triggers
				setIsPlaying(info.is_playing);

				if (info.artwork && info.artwork.length > 0) {
					const newArt = info.artwork[0];
					setAlbumArtUrl((prev) => {
						if (prev !== newArt) {
							setAlbumArtKey((k) => k + 1);
							return newArt;
						}
						return prev;
					});
				} else {
					setAlbumArtUrl(null);
				}

				return info;
			});
		});

		return () => {
			unlisten.then((fn) => fn());
		};
	}, []);

	// Media controls via Tauri commands
	/* Unused saveAndBroadcast removed to fix TS build error */
	const togglePlayPause = useCallback(async () => {
		try {
			await invoke("media_play_pause");
			setIsPlaying(!isPlaying);
		} catch (e) {
			console.error("Failed to toggle play/pause:", e);
		}
	}, [isPlaying]);

	const skipNext = useCallback(async () => {
		try {
			await invoke("media_next");
		} catch (e) {
			console.error("Failed to skip next:", e);
		}
	}, []);

	const skipPrevious = useCallback(async () => {
		try {
			await invoke("media_previous");
		} catch (e) {
			console.error("Failed to skip previous:", e);
		}
	}, []);

	// Slide-push animation for prev/next buttons
	const prevFront = useAnimation();
	const prevBack = useAnimation();
	const nextFront = useAnimation();
	const nextBack = useAnimation();

	const animatePrev = useCallback(async () => {
		prevFront.set({ x: 0 });
		prevBack.set({ x: 30 });
		prevFront.start({ x: -30, transition: { duration: 0.18, ease: [0.4, 0, 0.2, 1] } });
		await prevBack.start({ x: 0, transition: { duration: 0.18, ease: [0.4, 0, 0.2, 1] } });
		skipPrevious();
	}, [skipPrevious, prevFront, prevBack]);

	const animateNext = useCallback(async () => {
		nextFront.set({ x: 0 });
		nextBack.set({ x: -30 });
		nextFront.start({ x: 30, transition: { duration: 0.18, ease: [0.4, 0, 0.2, 1] } });
		await nextBack.start({ x: 0, transition: { duration: 0.18, ease: [0.4, 0, 0.2, 1] } });
		skipNext();
	}, [skipNext, nextFront, nextBack]);

	const sendVolume = useTrailingThrottle((newVol: number) => {
		invoke("set_volume", { volume: newVol }).catch(() => {});
	}, 50);

	const handleVolumeChange = useCallback(
		(newVol: number) => {
			if (volume > 0 && !isMuted) previousVolume.current = volume;
			setVolume(newVol);
			// set_volume unmutes for any non-zero level.
			setIsMuted(newVol === 0);
			sendVolume(newVol);
		},
		[sendVolume, volume, isMuted]
	);
	// The music player's volume is the playing app's own (Spotify's in-app
	// slider is its Windows mixer volume), not the system's. Found by matching
	// the media source's executable to its audio sessions; with none found the
	// player falls back to the system volume.
	const [mediaAppVolume, setMediaAppVolume] = useState<{ pids: number[]; volume: number } | null>(
		null
	);
	const mediaAppDraggingRef = useRef(false);
	const mediaAppDragTimer = useRef<number | undefined>(undefined);
	useEffect(() => {
		if (!isOpen || bloomMode !== "music" || !mediaInfo.has_media) return;
		let cancelled = false;
		const refresh = async () => {
			try {
				const source = await invoke<string | null>("media_source_name");
				const sessions = await invoke<
					{ pid: number; name: string; process_path: string | null; volume: number; is_muted: boolean }[]
				>("get_audio_sessions");
				if (cancelled || mediaAppDraggingRef.current) return;
				const stem = (path: string | null) =>
					(path ?? "").split(/[\\/]/).pop()?.replace(/\.exe$/i, "").toLowerCase() ?? "";
				const matches = source ? sessions.filter((s) => stem(s.process_path) === source) : [];
				setMediaAppVolume(
					matches.length > 0
						? {
								pids: matches.map((m) => m.pid),
								volume: matches[0].is_muted ? 0 : matches[0].volume
							}
						: null
				);
			} catch {
				if (!cancelled) setMediaAppVolume(null);
			}
		};
		refresh();
		const timer = window.setInterval(refresh, 1500);
		return () => {
			cancelled = true;
			window.clearInterval(timer);
		};
	}, [isOpen, bloomMode, mediaInfo.has_media, mediaInfo.title]);
	const sendMediaAppVolume = useTrailingThrottle((pids: number[], v: number) => {
		pids.forEach((pid) => invoke("set_app_volume", { pid, volume: v }).catch(() => {}));
	}, 60);
	const musicVolume = mediaAppVolume ? mediaAppVolume.volume : displayVolume;
	const handleMusicVolumeChange = (v: number) => {
		const next = Math.min(1, Math.max(0, v));
		if (!mediaAppVolume) {
			handleVolumeChange(next);
			return;
		}
		mediaAppDraggingRef.current = true;
		window.clearTimeout(mediaAppDragTimer.current);
		mediaAppDragTimer.current = window.setTimeout(() => {
			mediaAppDraggingRef.current = false;
		}, 600);
		setMediaAppVolume({ ...mediaAppVolume, volume: next });
		sendMediaAppVolume(mediaAppVolume.pids, next);
	};
	// The wheel over the player's volume bar: a small step per notch.
	const musicWheelAccum = useRef(0);
	const handleMusicVolumeWheel = (e: React.WheelEvent) => {
		e.stopPropagation();
		musicWheelAccum.current += e.deltaY;
		if (Math.abs(musicWheelAccum.current) < 40 && Math.abs(e.deltaY) < 40) return;
		const direction = musicWheelAccum.current < 0 ? 1 : -1;
		musicWheelAccum.current = 0;
		handleMusicVolumeChange(Math.round((musicVolume + direction * 0.04) * 100) / 100);
	};

	// The wheel over the Command Center's volume and brightness bars.
	const ccWheelAccum = useRef(0);
	const wheelDirection = (e: React.WheelEvent): 0 | 1 | -1 => {
		e.stopPropagation();
		ccWheelAccum.current += e.deltaY;
		if (Math.abs(ccWheelAccum.current) < 40 && Math.abs(e.deltaY) < 40) return 0;
		const direction = ccWheelAccum.current < 0 ? 1 : -1;
		ccWheelAccum.current = 0;
		return direction;
	};
	const handleVolumeWheel = (e: React.WheelEvent) => {
		const direction = wheelDirection(e);
		if (direction === 0) return;
		handleVolumeChange(Math.min(1, Math.max(0, Math.round((displayVolume + direction * 0.04) * 100) / 100)));
	};

	const CommandVolumeIcon =
		displayVolume === 0
			? VolumeX
			: displayVolume < 0.33
				? Volume
				: displayVolume < 0.67
					? Volume1
					: Volume2;
	const CommandBrightnessIcon =
		currentBrightness < 34 ? SunDim : currentBrightness < 67 ? SunMedium : Sun;
	const toggleVolumeLevel = () => {
		handleVolumeChange(
			displayVolume > 0 ? 0 : isMuted && volume > 0 ? volume : previousVolume.current
		);
	};

	// WiFi toggle
	const toggleWifi = useCallback(async () => {
		const previous = wifiStatus;
		const newState = !(previous?.enabled ?? false);
		setWifiStatus({
			enabled: newState,
			connected: newState ? (previous?.connected ?? false) : false,
			ssid: newState ? (previous?.ssid ?? null) : null
		});
		try {
			await invoke("set_wifi_state", { enabled: newState });
			// The radio and association take a moment to settle.
			setTimeout(() => void refreshWifiStatus(), 800);
		} catch (e) {
			setWifiStatus(previous);
			console.error("Failed to toggle WiFi:", e);
		}
	}, [wifiStatus, refreshWifiStatus]);

	// Bluetooth toggle
	const toggleBluetooth = useCallback(async () => {
		const newState = !bluetoothEnabled;
		setBluetoothEnabled(newState);
		try {
			await invoke("set_bluetooth_state", { enabled: newState });
		} catch (e) {
			setBluetoothEnabled(!newState);
			console.error("Failed to toggle Bluetooth:", e);
		}
	}, [bluetoothEnabled]);

	// The notch never takes focus, and native `title` tooltips only show for an
	// active window, so the status widgets draw their own. A tooltip opens
	// after a tooltip-like delay, by which time the battery details fetched on
	// enter are in. Under the status strip it hangs below the pill; once the
	// notch is open the pill is the tall panel, so it sits beside the pill on
	// the widget's side instead, level with the widget.
	const showStatusTooltip = useCallback(
		(id: string, widget: HTMLElement) => {
			if (statusTooltipTimerRef.current) clearTimeout(statusTooltipTimerRef.current);
			statusTooltipTimerRef.current = setTimeout(() => {
				// The widget moved or left (a panel switch, the notch opening)
				// without a mouse leave: no card for it.
				if (!widget.isConnected || !widget.matches(":hover")) return;
				const pill = bloomRef.current?.getBoundingClientRect();
				const own = widget.getBoundingClientRect();
				// Client rects are zoomed by the notch scale; offsets are not.
				if (!pill) {
					setStatusTooltip({ id, side: "below", offset: 8 });
				} else if (!isOpen) {
					const gap = (pill.bottom - own.bottom) / scale;
					setStatusTooltip({ id, side: "below", offset: Math.max(0, gap) + 8 });
				} else if (own.left + own.width / 2 >= pill.left + pill.width / 2) {
					const gap = (pill.right - own.right) / scale;
					setStatusTooltip({ id, side: "right", offset: Math.max(0, gap) + 10 });
				} else {
					const gap = (own.left - pill.left) / scale;
					setStatusTooltip({ id, side: "left", offset: Math.max(0, gap) + 10 });
				}
			}, 400);
		},
		[scale, isOpen]
	);

	const hideStatusTooltip = useCallback(() => {
		if (statusTooltipTimerRef.current) clearTimeout(statusTooltipTimerRef.current);
		statusTooltipTimerRef.current = null;
		setStatusTooltip(null);
	}, []);

	// Widgets unmount when the notch collapses, without a mouse leave, and an
	// open card is placed for the notch's shape when it opened. Switching
	// panels moves the widgets from under the card too.
	useEffect(() => {
		hideStatusTooltip();
	}, [isHovered, isOpen, bloomMode, hideStatusTooltip]);

	// Both sides of the status strip get equal width around the centered
	// clock, so the notch must fit the clock plus twice the wider side. Widget
	// widths vary (network speed especially), so they are measured rather than
	// counted. The width only grows during a hover, so a live label getting
	// shorter doesn't make the notch jitter. Layout widths are unaffected by
	// the notch scale.
	useLayoutEffect(() => {
		if (!isHovered || bloomMode !== "status") {
			if (statusFitWidth !== 0) setStatusFitWidth(0);
			return;
		}
		// offsetWidth, not scrollWidth: an open tooltip card overflows its
		// widget and must not widen the notch.
		const side = Math.max(
			leftWidgetsRef.current?.offsetWidth ?? 0,
			rightWidgetsRef.current?.offsetWidth ?? 0
		);
		const clock = timeCenterRef.current?.offsetWidth ?? 0;
		// The pill's 12px padding on each side, and a 10px gap to the clock.
		const needed = Math.ceil(clock + 2 * (side + 10) + 24);
		if (side > 0 && needed > statusFitWidth) setStatusFitWidth(needed);
	});

	const refreshBatteryDetails = useCallback(() => {
		invoke<BatteryDetails>("get_battery_details")
			.then((details) => {
				setBatteryDetails(details);
				setHasBattery(details.present);
			})
			.catch((err) => console.error("Failed to read battery details:", err));
	}, []);

	// Battery Saver - opens settings (no public API to toggle without admin)
	const openBatterySaverSettings = useCallback(async () => {
		try {
			await invoke("open_battery_saver_settings");
		} catch (e) {
			console.error("Failed to open Battery Saver settings:", e);
		}
	}, []);

	// Brightness change with throttling
	const sendBrightness = useTrailingThrottle((newVal: number) => {
		invoke("set_brightness", { brightness: newVal }).catch(() => {});
	}, 50);

	const handleBrightnessWheel = (e: React.WheelEvent) => {
		const direction = wheelDirection(e);
		if (direction === 0) return;
		handleBrightnessChange(Math.min(100, Math.max(0, currentBrightness + direction * 5)));
	};
	const handleBrightnessChange = useCallback(
		(newVal: number) => {
			if (currentBrightness > 0) previousBrightness.current = currentBrightness;
			setCurrentBrightness(newVal);
			sendBrightness(newVal);
		},
		[sendBrightness, currentBrightness]
	);
	const toggleBrightnessLevel = () => {
		handleBrightnessChange(currentBrightness > 0 ? 0 : previousBrightness.current);
	};

	// Open system tray (unhide taskbar and invoke Win+B)
	const openSystemTray = useCallback(async (e: React.MouseEvent) => {
		e.stopPropagation();
		try {
			await invoke("open_system_tray");
		} catch (e) {
			console.error("Failed to open system tray:", e);
		}
	}, []);

	const openSettingsWindow = useCallback(async () => {
		try {
			await invoke("open_settings_window");
		} catch (e) {
			console.error("Failed to open settings window:", e);
		}
	}, []);

	// Right-click opens the tile's own view, the same as its › button.
	const handleWifiRightClick = useCallback((e: React.MouseEvent) => {
		e.preventDefault();
		e.stopPropagation();
		setBloomMode("wifi");
	}, []);

	const toggleDockModeSetting = useCallback(
		async (e: React.MouseEvent) => {
			e.stopPropagation();
			const nextMode = dockMode === "fixed" ? "smart" : "fixed";
			setDockMode(nextMode);
			localStorage.setItem("bloom-dock-mode", nextMode);
			invoke("save_setting", { key: "bloom-dock-mode", value: nextMode }).catch(console.error);
			try {
				await invoke("change_dock_mode", { mode: nextMode });
			} catch (err) {
				console.error("Failed to change dock mode:", err);
			}
		},
		[dockMode]
	);

	const toggleNotchModeSetting = useCallback(
		async (e: React.MouseEvent) => {
			e.stopPropagation();
			const order = ["fixed", "overlay", "smart"];
			const nextMode = order[(order.indexOf(notchMode) + 1) % order.length];
			setNotchMode(nextMode);
			localStorage.setItem("bloom-notch-mode", nextMode);
			invoke("save_setting", { key: "bloom-notch-mode", value: nextMode }).catch(console.error);
			try {
				await invoke("change_notch_mode", { mode: nextMode });
			} catch (err) {
				console.error("Failed to change notch mode:", err);
			}
		},
		[notchMode]
	);

	const handleBluetoothRightClick = useCallback((e: React.MouseEvent) => {
		e.preventDefault();
		e.stopPropagation();
		setBloomMode("bluetooth");
	}, []);

	const toggleCalendarMode = (e: React.MouseEvent) => {
		e.stopPropagation();
		if (isTimerFinished) {
			resetTimer();
			return;
		}
		// The time is part of the notch: a click opens it like anywhere else.
		// Once open, it is a shortcut to the calendar.
		if (!isOpen) {
			openNotch(openingPanel());
		} else if (settingsCalendarEnabled) {
			setBloomMode("calendar");
		}
	};

	// Where a status tooltip card sits and how it slides in, by placement.
	const statusTooltipMotion = (side: "below" | "left" | "right", offset: number) => {
		if (side === "below") {
			return {
				style: { top: `calc(100% + ${offset}px)`, left: "50%" },
				hidden: { opacity: 0, x: "-50%", y: -4 },
				shown: { opacity: 1, x: "-50%", y: 0 }
			};
		}
		// Top-aligned with the widget rather than centered on it: the widgets
		// sit near the top of the screen, which would cut a centered card off.
		const nudge = side === "right" ? -4 : 4;
		return {
			style: { top: -8, [side === "right" ? "left" : "right"]: `calc(100% + ${offset}px)` },
			hidden: { opacity: 0, x: nudge, y: 0 },
			shown: { opacity: 1, x: 0, y: 0 }
		};
	};

	// A status widget with its tooltip card, which hangs outside the pill.
	const statusWidget = (
		id: string,
		tooltip: string,
		content: React.ReactNode,
		onEnter?: () => void
	) => (
		<div
			className="passive-feature"
			key={id}
			onMouseEnter={(e) => {
				onEnter?.();
				showStatusTooltip(id, e.currentTarget);
			}}
			onMouseLeave={hideStatusTooltip}
		>
			{content}
			<AnimatePresence>
				{statusTooltip?.id === id &&
					(() => {
						const placed = statusTooltipMotion(statusTooltip.side, statusTooltip.offset);
						return (
							<motion.div
								className="status-tooltip"
								style={placed.style}
								initial={placed.hidden}
								animate={placed.shown}
								exit={placed.hidden}
								transition={{ duration: 0.15 }}
							>
								{tooltip}
							</motion.div>
						);
					})()}
			</AnimatePresence>
		</div>
	);

	// Render a status widget by ID
	const renderStatusWidget = (id: string) => {
		switch (id) {
			case "weather":
				if (!settingsWeatherEnabled || temperature === null) return null;
				return statusWidget(
					"weather",
					cityName ? `${weatherCondition} — ${cityName}` : weatherCondition,
					<>
						<WeatherIcon size={12} strokeWidth={2.2} />
						<span className="label">
							{temperature}°{tempUnit === "fahrenheit" ? t("ui.app.f") : t("ui.app.c")}
						</span>
					</>
				);
			case "battery":
				if (hasBattery === false) {
					return statusWidget("battery", t("ui.batteryTooltip.noBattery"), <PlugIcon />);
				}
				return statusWidget(
					"battery",
					batteryTooltip(
						batteryDetails,
						{ level: batteryLevel, charging: isCharging },
						batterySaverEnabled
					),
					<>
						<BatteryIcon
							charging={isCharging}
							level={batteryLevel}
							threshold={lowBatteryThreshold}
						/>
						<span className="label">{batteryLevel}%</span>
					</>,
					refreshBatteryDetails
				);
			case "cpu":
				return statusWidget(
					"cpu",
					t("notch.status.cpuUsage"),
					<>
						<Cpu size={12} strokeWidth={2} />
						<span className="label">{cpuUsage}%</span>
					</>
				);
			case "ram":
				return statusWidget(
					"ram",
					t("notch.status.ramUsage"),
					<>
						<MemoryStick size={12} strokeWidth={2} />
						<span className="label">{Math.round(ramUsage)}%</span>
					</>
				);
			case "disk":
				return statusWidget(
					"disk",
					t("notch.status.freeDiskSpace"),
					<>
						<HardDrive size={12} strokeWidth={2} />
						<span className="label">{diskSpace}GB</span>
					</>
				);
			case "net":
				return statusWidget(
					"net",
					t("notch.status.networkSpeed"),
					<>
						<ArrowUpDown size={12} strokeWidth={2} />
						<span className="label">
							↑{formatBytes(netUpSpeed)} ↓{formatBytes(netDownSpeed)}
						</span>
					</>
				);
			default:
				return null;
		}
	};

	const formatBytes = (bytes: number) => {
		if (bytes < 1024) return `${bytes}B`;
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}K`;
		return `${(bytes / (1024 * 1024)).toFixed(1)}M`;
	};

	// Music mode shows any time we have media info (playing or paused) and music mode setting is enabled
	const isMusicMode = mediaInfo.has_media && bloomMode === "music" && settingsMusicModeEnabled;
	// A media session remains reachable on hover after its activity fades, or
	// whenever the compact music display is disabled.
	const showMusicOnStatusHover =
		!isOpen &&
		isHovered &&
		bloomMode === "status" &&
		settingsMusicModeEnabled &&
		mediaInfo.has_media &&
		(!musicActivityVisible || !settingsMusicCompactNotch);
	const showCompactMusicIcons = isMusicMode || showMusicOnStatusHover;

	// Alice's face sits left of the collapsed clock while the notch just shows
	// the time, and only while she's home (not hosting Settings or riding along
	// with a volume or brightness bar).
	const showNotchFace = aliceHome === "notch" && !showCompactMusicIcons && timerSeconds <= 0 && !isTimerFinished;
	const notchAlice = (key: string, width = NOTCH_FACE_WIDTH) => (
		<AnimatePresence custom={aliceHome}>
			{aliceHome === "notch" && (
				<motion.span
					key={key}
					className="notch-alice-slot"
					variants={ALICE_VARIANTS}
					custom={aliceHome}
					initial="away"
					animate="here"
					exit="leave"
				>
					<AliceFace width={width} />
				</motion.span>
			)}
		</AnimatePresence>
	);

	// The 24-hour clock is ~16px narrower than the 12-hour one.
	const clock24hTrim = timeFormat24h ? 16 : 0;

	// Calculate width dynamically based on enabled features
	const getDynamicWidth = () => {
		if (agentAlert || (agentAlertOnScreen && !isOpen && !deviceAlertOnScreen)) return agentActivityFitWidth + 24;
		if (bloomMode === "announcement" && announcement && !announcementDismissed) return 380;
		if (bloomMode === "device" && deviceAlert) return 330;
		if (isCalendarMode) return 480;
		if (bloomMode === "shelf") return 380;
		if (bloomMode === "command-center" && isOpen) return COMMAND_CENTER_WIDTH;
		if (bloomMode === "wifi" || bloomMode === "bluetooth") return COMMAND_CENTER_WIDTH;
		if (bloomMode === "devices") return 350;
		if (showMusicOnStatusHover) {
			return 170 + (settingsVisualizerEnabled ? 30 : 0);
		}
		if (bloomMode === "status" && isHovered) {
			const totalWidgets = statusWidgets.left.length + statusWidgets.right.length;
			return Math.max(Math.min(200 + totalWidgets * 50, 380) - clock24hTrim, statusFitWidth);
		}
		if (isMusicMode && isOpen) return mediaLayout === "compact" ? 300 : 340;
		if (gameToast && !isOpen) return 236;
		if ((showPowerPulse || showLowBatteryPulse || showUpdatePulse) && !isHovered) return 200;

		let w = 140 - clock24hTrim + (showNotchFace ? NOTCH_FACE_ROOM : 0);
		if (isMusicMode) {
			if (settingsVisualizerEnabled && isPlaying) w += 30;
			if (settingsAlbumArtEnabled) w += 30;
		}

		return w;
	};

	const getDynamicHeight = () => {
		if (!isExpanded || !isVisible || isHidden) {
			return isImpacted ? 28.9 : 44.2;
		}
		if (agentAlert || (agentAlertOnScreen && !isOpen && !deviceAlertOnScreen)) return 36;
		// Announcement card: body is line-clamped, so a fixed size fits both cases.
		if (bloomMode === "announcement" && announcement && !announcementDismissed) {
			return announcement.url ? 168 : 148;
		}
		// Device alert: the drawing, with room for its motion.
		if (bloomMode === "device" && deviceAlert) return 76;
		// Sized to the calendar's week-row count plus the timer's fixed content.
		if (bloomMode === "calendar")
			return 112 + calendarRows(calendarMonth, calendarMondayFirst) * 30;
		// Shelf expands on mode alone (no hover needed: there is no cursor
		// hover during an OS drag) and is sized to exactly one row of tiles,
		// plus room for the scrollbar once the tiles overflow it.
		if (bloomMode === "shelf") {
			if (phoneShareView) return 176;
			// The phone buttons take a row of their own above the tiles.
			if (shelfItems.length === 0 && phoneUploads.length === 0) return 160;
			return shelfOverflowing ? 220 : 206;
		}
		if (bloomMode === "command-center") return isOpen ? 230 : 36;
		if (bloomMode === "devices") {
			return devicesPanelHeight;
		}
		if (bloomMode === "wifi" || bloomMode === "bluetooth") return 300;
		if (bloomMode === "status") return 36;
		if (isMusicMode && isOpen) {
			const hasProgressBar = (mediaInfo.duration_ms ?? 0) > 0;
			let h = (mediaLayout === "compact" ? (hasProgressBar ? 132 : 116) : 120) + MUSIC_ALICE_ROW;
			if (mediaLayout === "compact") {
				if (compactVolumeExpanded) h += 36;
			}
			return h;
		}
		return 36;
	};

	const isCalendarMode = bloomMode === "calendar";
	// Arrows switch between the two tool panels; wheel/swipe can also open one
	// directly from the collapsed pill or a live activity.
	const showPanelArrows =
		isOpen && asNotchPanel(bloomMode) !== null && NOTCH_PANELS.filter(panelAvailable).length > 1;

	// Close compact media player expansions when notch is unhovered or mode changes
	useEffect(() => {
		if (mediaLayout === "compact") {
			setCompactVolumeExpanded(false);
		}
	}, [isHovered, mediaLayout, bloomMode]);

	// The pill's target geometry: the animation springs toward it, and the
	// window region below is cut from it, so the region is already at the
	// final size while the pill animates.
	const pillTargetY = !isReady ? 250 : isVisible ? (isHidden ? -100 : 0) : -150;
	const pillTargetWidth = !isReady
		? 34
		: isExpanded && isVisible && !isHidden
			? getDynamicWidth()
			: isImpacted
				? 39.1
				: 30.6;
	const pillTargetHeight = !isReady ? 34 : getDynamicHeight();
	// The ambient glow shows the album art inside the pill only; tint the
	// notch's own colour to match so the flares beside it aren't left dark.
	const ambientTinted =
		!!albumTint &&
		isMusicMode &&
		settingsAmbienceEnabled &&
		!saverActive &&
		!!albumArtUrl &&
		isOpen &&
		!isCalendarMode;

	// Shadow and the edge flares beside the pill. While the pointer is on the
	// notch, the region also covers the leave margin (HOVER_RELEASE_MARGIN):
	// outside the region Windows never delivers the pointer to the webview, so
	// without this the margin could not be measured and the panel would still
	// close the instant the pointer crossed its edge.
	// Dot mode overrides: the pill gathers into a glowing orb at its centre,
	// which bursts into the light while it travels and the tab shows.
	const dotActive = dotPhase !== "off";
	const pillShrunk = dotPhase === "collapsing" || dotPhase === "expanding";
	// The light lands on the corner tab, a CORNER_TAB_WIDTH sliver at the
	// screen's top corner (like the dock's "Show desktop" strip, mirrored).
	const CORNER_TAB_WIDTH = 10;
	const CORNER_TAB_HEIGHT = 34;
	// Going into the corner the notch gathers into a small glowing orb just
	// under the edge, which bursts into the light; coming back, the light
	// lands as that orb and the notch grows out of it.
	const effPillY = dotActive ? pillTargetY + ORB_DROP : pillTargetY;
	const effPillWidth = dotActive ? ORB_SIZE : pillTargetWidth;
	const effPillHeight = dotActive ? ORB_SIZE : pillTargetHeight;
	// The light's colour: the album's while music plays, else a dimmer white.
	const dotPlaying = mediaInfo.is_playing && !!albumTint;
	const dotGlow = dotPlaying && albumTint ? albumTint : "rgb(240 240 240)";
	const dotGlowIntensity = dotPlaying ? 1 : 0.6;
	const notchCenterX = window.innerWidth / scale / 2;
	// The light that runs along the top edge between the notch and the dot (see
	// EdgeBeam). While it travels the region covers its path with room for its
	// glow, so nothing of it is clipped.
	const cornerRight = cornerShown === "right";
	const screenCssWidth = window.innerWidth / scale;
	const cornerX = (side: "left" | "right") =>
		side === "right" ? screenCssWidth - CORNER_TAB_WIDTH / 2 : CORNER_TAB_WIDTH / 2;
	cornerXRef.current = cornerX;
	notchCenterXRef.current = notchCenterX;
	dotRegionRef.current =
		dotPhase === "moving"
			? { x: 0, y: 0, width: window.innerWidth, height: 56 * scale }
			: dotPhase === "toDot" || dotPhase === "fromDot"
			? cornerRight
				? {
						x: (notchCenterX - 70) * scale,
						y: 0,
						width: (screenCssWidth - notchCenterX + 70) * scale,
						height: 56 * scale
					}
				: {
						x: 0,
						y: 0,
						width: (notchCenterX + 70) * scale,
						height: 56 * scale
					}
			: null;

	const cornerHoverWidth = (16 + 300 + CORNER_RELEASE_MARGIN) * scale;
	cornerHoverRegionRef.current =
		dotPhase === "dot" && cornerHover
			? {
					x: cornerRight ? window.innerWidth - cornerHoverWidth : 0,
					y: 0,
					width: cornerHoverWidth,
					height: (40 + CORNER_RELEASE_MARGIN) * scale
				}
			: null;

	pillTargetRef.current = notchPillBox(
		window.innerWidth,
		scale,
		effPillY,
		effPillWidth,
		effPillHeight,
		isNotchHovered || isHovered ? Math.max(24, (HOVER_RELEASE_MARGIN + 8) / Math.min(scale, 1)) : 24
	);

	// Clip the notch window to what it draws (see window_region.rs): outside
	// these rectangles the window takes no clicks, whatever its click-through
	// state. Sent after every render, but only when the region changes.
	useEffect(() => {
		if (windowLabel === "main") updateNotchRegion();
	});

	return (
		<div
			className="screen"
			data-notch-alpha="custom"
			style={{ overflow: "hidden", "--notch-alpha": transparencyAlpha(notchTransparency) } as any}
		>
			{/* Screen Corners (Top) */}
			<AnimatePresence>
				{isVisible && settingsCornersEnabled && (
					<>
						<motion.div
							className="screen-corner top-left"
							initial={{ opacity: 0 }}
							animate={{ opacity: 1, filter: "blur(0px)" }}
							exit={{ opacity: 0, filter: "blur(10px)" }}
						/>
						<motion.div
							className="screen-corner top-right"
							initial={{ opacity: 0 }}
							animate={{ opacity: 1, filter: "blur(0px)" }}
							exit={{ opacity: 0, filter: "blur(10px)" }}
						/>
					</>
				)}
			</AnimatePresence>

			<div
				style={{
					zoom: scale,
					width: "100%",
					display: "flex",
					justifyContent: "center",
					position: "relative"
				}}
			>
				<DeviceArtDefs />
				{/* Dot mode: a light runs along the top edge, from the shrunken notch
				    to the dot (or back), with a short fading tail behind it. */}
				{beam && (
					<EdgeBeam
						key={`edge-beam-${beam.id}`}
						fromX={beam.from}
						toX={beam.to}
						color={dotGlow}
						intensity={dotGlowIntensity}
						scale={scale}
						duration={beam.duration}
						onArrive={() => arriveBeam(beam.id)}
						onDone={() => setBeam((b) => (b && b.id === beam.id ? null : b))}
					/>
				)}
				<AnimatePresence>
					{dotPhase === "dot" && isVisible && (
						<motion.div
							key="notch-corner-tab"
							ref={dotRef}
							className={`notch-corner-tab ${cornerNotice ? "has-notice" : ""} ${isTimerFinished ? `timer-done ${timerDoneSeen ? "seen" : ""}` : ""} ${cornerRight ? "corner-right" : ""}`}
							onAnimationIteration={(e) => {
								// Each pulse ends on its dimmest point.
								if (e.animationName === "notch-corner-tab-timer" && timerDoneStopPendingRef.current) {
									timerDoneStopPendingRef.current = false;
									setTimerDoneSeen(true);
								}
							}}
							onMouseEnter={() => {
								if (isTimerFinished) timerDoneStopPendingRef.current = true;
								// Only a pending notice opens on hover; with none, the tab
								// is just a target and play/pause stays beside it.
								if (!cornerNotice) return;
								cancelCornerRelease();
								setCornerHover(true);
								// Widens the backend's interactive band around the
								// corner, like the notch's own hover margin.
								invoke("set_notch_hovered", { hovered: true }).catch(() => {});
							}}
							onMouseLeave={() => {
								if (cornerHover) beginCornerRelease();
							}}
							role="button"
							aria-label={t("ui.app.restoreNotch")}
							style={
								{
									width: CORNER_TAB_WIDTH,
									height: CORNER_TAB_HEIGHT,
									"--orb-color": dotGlow
								} as any
							}
							initial={{ opacity: 0 }}
							animate={{ opacity: 1 }}
							exit={{ opacity: 0, transition: { duration: 0.18 } }}
							transition={{ duration: 0.2 }}
							onClick={(e) => {
								e.stopPropagation();
								exitDotMode();
							}}
						/>
					)}
				</AnimatePresence>
				{/* The latest notice while tucked away, shown on hovering the tab. */}
				<AnimatePresence>
					{dotPhase === "dot" && cornerHover && cornerNotice && (
						<motion.div
							key="corner-notice-card"
							ref={cornerNoticeRef}
							className={`notch-corner-notice ${cornerRight ? "corner-right" : ""}`}
							style={{ "--orb-color": dotGlow } as any}
							initial={{ opacity: 0, x: cornerRight ? 6 : -6 }}
							animate={{ opacity: 1, x: 0 }}
							exit={{ opacity: 0, x: cornerRight ? 6 : -6 }}
							transition={{ duration: 0.15 }}
						>
							{cornerNotice.text}
						</motion.div>
					)}
				</AnimatePresence>
				{/* A running timer while tucked away: shown on coming near the corner,
				    unless a notice is waiting (that shows first, on the tab). */}
				<AnimatePresence>
					{dotPhase === "dot" && isVisible && timerActive && cornerNear && !cornerNotice && (
						<motion.div
							key="corner-timer"
							ref={cornerTimerRef}
							className={`notch-corner-timer ${cornerRight ? "corner-right" : ""} ${
								mediaInfo.has_media ? "beside-play" : ""
							} state-${timerState}`}
							style={{ "--orb-color": dotGlow } as any}
							initial={{ opacity: 0, x: cornerRight ? 6 : -6 }}
							animate={{ opacity: 1, x: 0 }}
							exit={{ opacity: 0, x: cornerRight ? 6 : -6 }}
							transition={{ duration: 0.15 }}
						>
							<span className="notch-corner-timer-dot" />
							{isTimerFinished ? t("ui.app.timerDone") : formatTimerTime(timerSeconds)}
						</motion.div>
					)}
				</AnimatePresence>
				{/* Play/pause, the one control kept while music plays and the notch
				    is tucked away. */}
				<AnimatePresence>
					{dotPhase === "dot" &&
						isVisible &&
						mediaInfo.has_media &&
						cornerNear &&
						!(cornerHover && cornerNotice) && (
						<motion.button
							key="corner-play"
							ref={cornerPlayRef}
							type="button"
							className={`notch-corner-play ${cornerRight ? "corner-right" : ""}`}
							style={{ "--orb-color": dotGlow } as any}
							aria-label={isPlaying ? t("ui.app.pauseMusic") : t("ui.app.resumeMusic")}
							title={isPlaying ? t("ui.app.pauseMusic") : t("ui.app.resumeMusic")}
							initial={{ opacity: 0, scale: 0.7 }}
							animate={{ opacity: 1, scale: 1 }}
							exit={{ opacity: 0, scale: 0.7 }}
							whileTap={{ scale: 0.88 }}
							transition={{ duration: 0.18 }}
							onClick={(e) => {
								e.stopPropagation();
								void togglePlayPause();
							}}
						>
							{isPlaying ? (
								<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
									<rect x="1.5" y="1" width="2.4" height="8" rx="0.8" fill="currentColor" />
									<rect x="6.1" y="1" width="2.4" height="8" rx="0.8" fill="currentColor" />
								</svg>
							) : (
								<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
									<path d="M2.5 1.2v7.6a.6.6 0 0 0 .9.5l6-3.8a.6.6 0 0 0 0-1L3.4.7a.6.6 0 0 0-.9.5z" fill="currentColor" />
								</svg>
							)}
						</motion.button>
					)}
				</AnimatePresence>
				<motion.div
					ref={bloomRef}
					className={`bloom ${isHovered && !agentAlert && !dotActive ? "expanded" : ""} ${isImpacted && !dotActive ? "is-impacted" : ""} ${isDragHovering ? "drag-hover" : ""} ${ambientTinted && !dotActive ? "ambient-tinted" : ""} ${ambientTinted && albumTintLight && !dotActive ? "light-mode tint-light" : ""} ${dotActive ? "dotting" : ""} ${dotActive && pillShrunk ? "orb" : ""}`}
					onMouseEnter={() => setIsNotchHovered(true)}
					onWheel={handleWheel}
					initial={{
						y: 250,
						width: 30.6,
						height: 44.2,
						borderTopLeftRadius: 18,
						borderTopRightRadius: 18,
						borderBottomLeftRadius: 18,
						borderBottomRightRadius: 18,
						scaleX: 1,
						scaleY: 1,
						opacity: 0
					}}
					animate={{
						y: effPillY,
						width: effPillWidth,
						height: effPillHeight,
						opacity: isVisible && (!dotActive || pillShrunk) ? 1 : 0,
						// The orb swells as it turns into light, and lands small.
						scaleX: dotActive && !pillShrunk ? 1.7 : 1,
						scaleY: dotActive && !pillShrunk ? 1.7 : 1,
						borderTopLeftRadius: dotActive ? ORB_SIZE / 2 : isImpacted ? 0 : 18,
						borderTopRightRadius: dotActive ? ORB_SIZE / 2 : isImpacted ? 0 : 18,
						// Attached to the top and closed, it's a tab with tighter corners.
						borderBottomLeftRadius: dotActive ? ORB_SIZE / 2 : isCalendarMode ? 28 : isImpacted && !isOpen ? 12 : 18,
						borderBottomRightRadius: dotActive ? ORB_SIZE / 2 : isCalendarMode ? 28 : isImpacted && !isOpen ? 12 : 18,
						filter: isVisible ? "blur(0px)" : "blur(8px)",
						pointerEvents: isVisible && !dotActive ? "auto" : "none"
					}}
					onClick={(e) => {
						e.stopPropagation();
						if (!isOpen) openNotch(openingPanel());
					}}
					onHoverStart={() => {
						if (dotActive) return;
						cancelHoverRelease();
						releaseDeferredRef.current = false;
						if (!agentAlert) setIsHovered(true);
						// Hovering the shelf cancels its post-drop auto-close.
						if (bloomMode === "shelf") clearShelfCollapse();
					}}
					onHoverEnd={beginHoverRelease}
					style={
						{
							originY: 0,
							"--album-tint": ambientTinted ? albumTint : undefined,
							"--orb-color": dotGlow
							// CSS custom properties aren't part of motion's style type.
						} as any
					}
					transition={{
						width: { type: "spring", stiffness: 400, damping: 31 },
						height: { type: "spring", stiffness: 450, damping: 29 },
						y: { type: "spring", stiffness: 550, damping: 45, mass: 0.8, restDelta: 0.001 },
						opacity: { duration: 0.2 },
						borderTopLeftRadius: { type: "spring", stiffness: 1000, damping: 40 },
						borderTopRightRadius: { type: "spring", stiffness: 1000, damping: 40 },
						borderBottomLeftRadius: { type: "spring", stiffness: 1000, damping: 40 },
						borderBottomRightRadius: { type: "spring", stiffness: 1000, damping: 40 },
						default: { type: "spring", stiffness: 500, damping: 30, mass: 1 }
					}}
				>
					<EdgeSurface
						edge="top"
						flares={isImpacted && !dotActive}
						reflective={edgeShineEnabled && !dotActive && !saverActive}
						resolutionScale={scale}
					/>
					<AnimatePresence>
						{isMusicMode && settingsAmbienceEnabled && !saverActive && albumArtUrl && isOpen && !isCalendarMode && (
							<motion.div
								className="notch-ambient-glow"
								initial={{ opacity: 0 }}
								animate={{ opacity: 1 }}
								exit={{ opacity: 0 }}
								transition={{ duration: 0.15 }}
							>
								<AnimatePresence mode="wait">
									<motion.img
										key={albumArtUrl}
										src={albumArtUrl}
										alt=""
										draggable={false}
										initial={{ opacity: 0, scale: 1.1 }}
										animate={{ opacity: 1, scale: 1.8 }}
										exit={{ opacity: 0 }}
										transition={{ duration: 0.3 }}
									/>
								</AnimatePresence>
							</motion.div>
						)}
					</AnimatePresence>
					<AnimatePresence mode="wait">
						{isExpanded && (
							<motion.div
								key="bloom-content"
								initial={{ opacity: 0 }}
								animate={{ opacity: 1 }}
								exit={{ opacity: 0 }}
								transition={{ duration: 0.1 }}
								style={{
									width: "100%",
									height: "100%",
									display: "flex",
									flexDirection: "column",
									alignItems: "center",
									position: "relative",
									borderRadius: "inherit"
								}}
							>
								{/* Faster Waiting Transition Area */}
								<AnimatePresence mode="wait">
									{isOpen && isMusicMode && !isCalendarMode ? (
										<motion.div
											key="expanded-music"
											className="expanded-music-container"
											initial={{ opacity: 0, scale: 0.98 }}
											animate={{ opacity: 1, scale: 1 }}
											exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.1 } }}
											transition={{ type: "spring", stiffness: 500, damping: 30 }}
										>
											{/* Option C: Alice's face crowns the open player. */}
											<div className="music-alice-row">{notchAlice("music", MUSIC_FACE_WIDTH)}</div>
											{mediaLayout === "compact" ? (
												<CompactMediaPlayer
													mediaInfo={mediaInfo}
													albumArtUrl={albumArtUrl}
													albumArtKey={albumArtKey}
													isPlaying={isPlaying}
													volume={musicVolume}
													volumeExpanded={compactVolumeExpanded}
													onVolumeExpandedChange={setCompactVolumeExpanded}
													onTogglePlayPause={togglePlayPause}
													onVolumeChange={handleMusicVolumeChange}
													onVolumeWheel={handleMusicVolumeWheel}
													prevFront={prevFront}
													prevBack={prevBack}
													nextFront={nextFront}
													nextBack={nextBack}
													onAnimatePrev={animatePrev}
													onAnimateNext={animateNext}
													onAudioOutputClick={showAudioDevices}
													onLayoutChange={(layout) => {
														setMediaLayout(layout);
														localStorage.setItem("bloom-media-layout", layout);
														invoke("save_setting", {
															key: "bloom-media-layout",
															value: layout
														}).catch(console.error);
														window.dispatchEvent(
															new CustomEvent("settings-changed", {
																detail: { key: "media-layout", value: layout }
															})
														);
													}}
												/>
											) : (
												<div className="compact-premium-layout">
													<div className="album-art-section">
														<motion.div
															className="premium-album-art"
															whileHover={{ scale: 1.05 }}
															whileTap={{ scale: 0.95 }}
															onClick={(e) => {
																e.stopPropagation();
																setMediaLayout("compact");
																localStorage.setItem("bloom-media-layout", "compact");
																invoke("save_setting", {
																	key: "bloom-media-layout",
																	value: "compact"
																}).catch(console.error);
																window.dispatchEvent(
																	new CustomEvent("settings-changed", {
																		detail: { key: "media-layout", value: "compact" }
																	})
																);
															}}
															style={{ cursor: "pointer" }}
														>
															<AnimatePresence mode="wait" initial={false}>
																{albumArtUrl ? (
																	<motion.img
																		key={`art-${albumArtKey}`}
																		src={albumArtUrl}
																		alt={t("notch.music.artAlt")}
																		initial={{ rotateY: 90, opacity: 0 }}
																		animate={{ rotateY: 0, opacity: 1 }}
																		exit={{ rotateY: -90, opacity: 0 }}
																		transition={{ duration: 0.3, ease: "easeInOut" }}
																		style={{ width: "100%", height: "100%", objectFit: "cover" }}
																	/>
																) : (
																	<motion.div
																		key="placeholder"
																		className="art-placeholder-mini"
																		initial={{ rotateY: 90, opacity: 0 }}
																		animate={{ rotateY: 0, opacity: 1 }}
																		exit={{ rotateY: -90, opacity: 0 }}
																		transition={{ duration: 0.3, ease: "easeInOut" }}
																	>
																		<MusicNoteIcon size={32} className="music-placeholder-svg" />
																	</motion.div>
																)}
															</AnimatePresence>
														</motion.div>
													</div>

													<div className="metadata-controls-section-middle">
														<div className="track-header-row">
															<div className="track-info-middle">
																<TitleMarquee title={mediaInfo.title} />
																<span className="premium-artist">{mediaInfo.artist}</span>
															</div>
															<div className="header-visualizer-wrap">
																<div className="header-visualizer">
																	<Visualizer isPlaying={isPlaying && !saverActive} bars={5} height={18} />
																</div>
																<motion.button
																	className="classic-audio-output-btn"
																	onClick={(e) => {
																		e.stopPropagation();
																		showAudioDevices();
																	}}
																	whileTap={{ scale: 0.9 }}
																	title={t("notch.music.audioOutput")}
																>
																	<HeadphonesIcon size={20} style={{ opacity: 0.5 }} />
																</motion.button>
															</div>
														</div>

														<div className="controls-row-sleek">
															<motion.button
																className="sleek-btn previous-btn"
																onClick={(e) => {
																	e.stopPropagation();
																	animatePrev();
																}}
																whileHover={{ scale: 1.2 }}
																whileTap={{ scale: 0.9 }}
																transition={{ type: "spring", stiffness: 400, damping: 25 }}
															>
																<div
																	style={{
																		position: "relative",
																		width: 32,
																		height: 16,
																		overflow: "hidden"
																	}}
																>
																	<motion.div
																		animate={prevBack}
																		style={{
																			position: "absolute",
																			inset: 0,
																			display: "flex",
																			alignItems: "center",
																			justifyContent: "center"
																		}}
																	>
																		<SkipBackIcon size={32} />
																	</motion.div>
																	<motion.div
																		animate={prevFront}
																		style={{
																			position: "absolute",
																			inset: 0,
																			display: "flex",
																			alignItems: "center",
																			justifyContent: "center"
																		}}
																	>
																		<SkipBackIcon size={32} />
																	</motion.div>
																</div>
															</motion.button>

															<motion.button
																className="sleek-btn play-pause-btn-floating"
																onClick={(e) => {
																	e.stopPropagation();
																	togglePlayPause();
																}}
																whileHover={{ scale: 1.2 }}
																whileTap={{ scale: 0.95 }}
																transition={{ type: "spring", stiffness: 400, damping: 25 }}
															>
																<AnimatePresence mode="wait" initial={false}>
																	<motion.div
																		key={isPlaying ? "pause" : "play"}
																		initial={{ opacity: 0, scale: 0.8 }}
																		animate={{ opacity: 1, scale: 1 }}
																		exit={{ opacity: 0, scale: 0.8 }}
																		transition={{ duration: 0.15 }}
																		style={{
																			display: "flex",
																			alignItems: "center",
																			justifyContent: "center"
																		}}
																	>
																		{isPlaying ? <PauseIcon size={26} /> : <PlayIcon size={26} />}
																	</motion.div>
																</AnimatePresence>
															</motion.button>

															<motion.button
																className="sleek-btn next-btn"
																onClick={(e) => {
																	e.stopPropagation();
																	animateNext();
																}}
																whileHover={{ scale: 1.2 }}
																whileTap={{ scale: 0.9 }}
																transition={{ type: "spring", stiffness: 400, damping: 25 }}
															>
																<div
																	style={{
																		position: "relative",
																		width: 32,
																		height: 16,
																		overflow: "hidden"
																	}}
																>
																	<motion.div
																		animate={nextBack}
																		style={{
																			position: "absolute",
																			inset: 0,
																			display: "flex",
																			alignItems: "center",
																			justifyContent: "center"
																		}}
																	>
																		<SkipForwardIcon size={32} />
																	</motion.div>
																	<motion.div
																		animate={nextFront}
																		style={{
																			position: "absolute",
																			inset: 0,
																			display: "flex",
																			alignItems: "center",
																			justifyContent: "center"
																		}}
																	>
																		<SkipForwardIcon size={32} />
																	</motion.div>
																</div>
															</motion.button>
														</div>

														<div className="volume-slider-container" onWheel={handleMusicVolumeWheel}>
															<VolumeLowIcon size={12} style={{ opacity: 0.5 }} />
															<div className="slider-track-premium">
																<input
																	type="range"
																	min="0"
																	max="1"
																	step="0.01"
																	aria-label={t("notch.music.volume")}
																	value={musicVolume}
																	onChange={(e) => handleMusicVolumeChange(parseFloat(e.target.value))}
																	onPointerDown={(e) => e.stopPropagation()}
																	onClick={(e) => e.stopPropagation()}
																	className="premium-slider"
																/>
																<div
																	className="slider-progress-fill"
																	style={{ width: `${musicVolume * 100}%` }}
																/>
															</div>
															<VolumeHighIcon size={14} style={{ opacity: 0.5 }} />
														</div>
													</div>
												</div>
											)}
										</motion.div>
									) : (
										<motion.div
											key="standard-view-group"
											initial={{ opacity: 0, y: -5 }}
											animate={{ opacity: 1, y: 0 }}
											exit={{ opacity: 0, y: 5, transition: { duration: 0.1 } }}
											transition={{ duration: 0.2 }}
											style={{ width: "100%" }}
										>
											<div
												className="main-row"
												// Compact activities yield the entire normal row as soon as a panel opens.
												style={
													(!isOpen && (agentAlert || agentAlertOnScreen)) ||
													bloomMode === "device" ||
													deviceAlertOnScreen
														? { visibility: "hidden" }
														: undefined
												}
											>
												<AnimatePresence mode="wait">
													{gameToast && !agentAlert && !agentAlertOnScreen ? (
														<motion.div
															key={`game-toast-${gameToast.id}`}
															initial={{ opacity: 0, scale: 0.9, filter: "blur(6px)" }}
															animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
															exit={{ opacity: 0, scale: 1.04, filter: "blur(6px)" }}
															transition={{ type: "spring", stiffness: 420, damping: 30 }}
															className={`power-pulse-content game-toast ${gameToast.on ? "on" : "off"}`}
														>
															<motion.span
																className="game-toast-icon"
																initial={{ scale: 0.3, rotate: gameToast.on ? -25 : 25 }}
																animate={{ scale: 1, rotate: 0 }}
																transition={{ type: "spring", stiffness: 520, damping: 14, delay: 0.05 }}
															>
																<Gamepad2 size={16} strokeWidth={2} />
															</motion.span>
															<span className="label game-toast-label">
																{gameToast.on ? t("ui.gameTab.toastOn") : t("ui.gameTab.toastOff")}
															</span>
														</motion.div>
													) : !agentAlert && !agentAlertOnScreen && (showPowerPulse || showLowBatteryPulse || showUpdatePulse) &&
													!isHovered ? (
														showUpdatePulse ? (
															<motion.div
																key="update-pulse-view"
																initial={{ opacity: 0, scale: 0.95, filter: "blur(4px)" }}
																animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
																exit={{ opacity: 0, scale: 1.05, filter: "blur(4px)" }}
																className="power-pulse-content"
															>
																<GreenDownArrowIcon />
																<span className="label" style={{ color: "#32D74B" }}>
																	{t("notch.status.updateAvailable")}
																</span>
															</motion.div>
														) : (
															<motion.div
																key="pulse-view"
																initial={{ opacity: 0, scale: 0.95, filter: "blur(4px)" }}
																animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
																exit={{ opacity: 0, scale: 1.05, filter: "blur(4px)" }}
																className="power-pulse-content"
															>
																{updateAvailable && <GreenDownArrowIcon />}
																<BatteryIcon
																	charging={isCharging}
																	level={batteryLevel}
																	threshold={lowBatteryThreshold}
																/>
																<span
																	className="label"
																	style={{ color: showLowBatteryPulse ? "#FF453A" : "inherit" }}
																>
																	{showLowBatteryPulse
																		? t("notch.status.lowBattery")
																		: isCharging
																			? t("notch.status.charging")
																			: t("notch.status.onBattery")}{" "}
																	• {batteryLevel}%
																</span>
															</motion.div>
														)
													) : (
														<motion.div
															key="standard-view"
															className="main-row-inner"
															initial={{ opacity: 0 }}
															animate={{ opacity: 1 }}
															exit={{ opacity: 0 }}
														>
															{/* Left: music on hover while a paused session remains, otherwise status widgets */}
															<div className="side-content left">
																{showCompactMusicIcons && settingsVisualizerEnabled ? (
																	<AnimatePresence>
																		{settingsVisualizerEnabled && (
																			<motion.div
																				key="visualizer"
																				initial={{ scale: 0.8, opacity: 0 }}
																				animate={{ scale: 1, opacity: 1 }}
																				exit={{ scale: 0.8, opacity: 0 }}
																			>
																				<Visualizer isPlaying={isPlaying && !saverActive} />
																			</motion.div>
																		)}
																	</AnimatePresence>
																) : !showCompactMusicIcons &&
																  isHovered &&
																  statusWidgets.left.length > 0 ? (
																	<motion.div
																		key="left-widgets"
																		ref={leftWidgetsRef}
																		className="passive-features-group"
																		initial={{ opacity: 0 }}
																		animate={{ opacity: 1 }}
																		exit={{ opacity: 0 }}
																		transition={{ duration: 0.2 }}
																	>
																		{statusWidgets.left.map(renderStatusWidget)}
																	</motion.div>
																) : null}
															</div>

															{/* Center - Time (always visible) */}
															<div
																className="time-center"
																ref={timeCenterRef}
																// The wheel button (middle click) tucks the notch away.
																onMouseDown={(e) => {
																	if (e.button !== 1) return;
																	e.preventDefault();
																	e.stopPropagation();
																	enterDotMode();
																}}
																onAuxClick={(e) => {
																	if (e.button === 1) e.preventDefault();
																}}
															>
																<AnimatePresence>
																	{showPanelArrows && (
																		<motion.button
																			key="panel-prev"
																			type="button"
																			className="panel-arrow prev"
																			aria-label={t("ui.app.previousPanel")}
																			initial={{ opacity: 0, x: 4 }}
																			animate={{ opacity: 1, x: 0 }}
																			exit={{ opacity: 0, x: 4 }}
																			transition={{ duration: 0.15 }}
																			onClick={(e) => {
																				e.stopPropagation();
																				cyclePanel(-1);
																			}}
																		>
																			<ChevronLeft size={12} strokeWidth={2.5} />
																		</motion.button>
																	)}
																</AnimatePresence>
																{!showCompactMusicIcons &&
																	timerSeconds <= 0 &&
																	!isTimerFinished &&
																	notchAlice("clock")}
																<div className="time-flip-container" onClick={toggleCalendarMode}>
																	<AnimatePresence initial={false}>
																		{timerSeconds > 0 || isTimerFinished ? (
																			<motion.span
																				key="timer"
																				className={`time compact-timer ${isTimerFinished ? "timer-finished" : ""}`}
																				initial={{ rotateX: -90, opacity: 0 }}
																				animate={{ rotateX: 0, opacity: 1 }}
																				exit={{ rotateX: 90, opacity: 0 }}
																				transition={{ type: "spring", stiffness: 600, damping: 30 }}
																			>
																				{isTimerFinished && (
																					<BellRing
																						size={13}
																						strokeWidth={2.5}
																						className="timer-bell"
																					/>
																				)}
																				{formatTimerTime(timerSeconds)}
																			</motion.span>
																		) : (
																			<motion.span
																				key="clock"
																				className="time"
																				initial={{ rotateX: -90, opacity: 0 }}
																				animate={{ rotateX: 0, opacity: 1 }}
																				exit={{ rotateX: 90, opacity: 0 }}
																				transition={{ type: "spring", stiffness: 600, damping: 30 }}
																			>
																				{time}
																			</motion.span>
																		)}
																	</AnimatePresence>
																</div>
																<AnimatePresence>
																	{showPanelArrows && (
																		<motion.button
																			key="panel-next"
																			type="button"
																			className="panel-arrow next"
																			aria-label={t("ui.app.nextPanel")}
																			initial={{ opacity: 0, x: -4 }}
																			animate={{ opacity: 1, x: 0 }}
																			exit={{ opacity: 0, x: -4 }}
																			transition={{ duration: 0.15 }}
																			onClick={(e) => {
																				e.stopPropagation();
																				cyclePanel(1);
																			}}
																		>
																			<ChevronRight size={12} strokeWidth={2.5} />
																		</motion.button>
																	)}
																</AnimatePresence>
																{updateAvailable && showUpdateIndicator && (
																	<div className="update-dot" />
																)}
															</div>

															{/* Right: album art on a retained music session, otherwise status widgets */}
															<div className="side-content right">
																{showCompactMusicIcons &&
																(settingsAlbumArtEnabled || showMusicOnStatusHover) ? (
																	<AnimatePresence mode="wait">
																		<motion.div
																			key="album-art"
																			className="album-art-glow-wrapper"
																			initial={{ opacity: 0, scale: 0.8 }}
																			animate={{ opacity: 1, scale: 1 }}
																			exit={{ opacity: 0, y: -20, scale: 0.8, filter: "blur(8px)" }}
																			transition={{ duration: 0.12 }}
																		>
																			{settingsAlbumArtEnabled &&
																				albumArtUrl &&
																				settingsCompactGlowEnabled && (
																					<img
																						src={albumArtUrl}
																						alt=""
																						className="album-art-glow-bg"
																						draggable={false}
																					/>
																				)}
																			<button
																				className={`album-art album-art-activity${!isPlaying ? " paused" : ""}`}
																				aria-label={t("ui.app.openMusic")}
																				onClick={(e) => {
																					e.stopPropagation();
																					openNotch("music");
																				}}
																				onContextMenu={(e) => {
																					e.preventDefault();
																					e.stopPropagation();
																					skipPrevious();
																				}}
																			>
																				<div className="album-art-inner">
																					<AnimatePresence mode="wait" initial={false}>
																						{settingsAlbumArtEnabled && albumArtUrl ? (
																							<motion.img
																								key={`compact-art-${albumArtKey}`}
																								src={albumArtUrl}
																								alt={t("notch.music.artAlt")}
																								draggable={false}
																								initial={{ rotateY: 90, opacity: 0 }}
																								animate={{ rotateY: 0, opacity: 1 }}
																								exit={{ rotateY: -90, opacity: 0 }}
																								transition={{ duration: 0.25, ease: "easeInOut" }}
																								style={{
																									width: "100%",
																									height: "100%",
																									objectFit: "cover"
																								}}
																							/>
																						) : (
																							<motion.div
																								key="compact-placeholder"
																								className="album-art-placeholder"
																								initial={{ rotateY: 90, opacity: 0 }}
																								animate={{ rotateY: 0, opacity: 1 }}
																								exit={{ rotateY: -90, opacity: 0 }}
																								transition={{ duration: 0.25, ease: "easeInOut" }}
																							>
																								<MusicNoteIcon className="music-placeholder-svg-small" />
																							</motion.div>
																						)}
																					</AnimatePresence>
																				</div>
																			</button>
																		</motion.div>
																	</AnimatePresence>
																) : !showCompactMusicIcons &&
																  isHovered &&
																  (statusWidgets.right.length > 0 ||
																		(mediaInfo.has_media &&
																			bloomMode !== "music" &&
																			!(bloomMode === "devices" && devicesFromMusic))) ? (
																	<motion.div
																		key="right-widgets"
																		ref={rightWidgetsRef}
																		className="passive-features-group"
																		initial={{ opacity: 0 }}
																		animate={{ opacity: 1 }}
																		exit={{ opacity: 0 }}
																		transition={{ duration: 0.2 }}
																	>
																		{/* Music is playing: a note to jump to the player. */}
																		{/* Not when Connected devices was opened from the
																		    player: its back button already goes there. */}
																		{mediaInfo.has_media &&
																			bloomMode !== "music" &&
																			!(bloomMode === "devices" && devicesFromMusic) && (
																			<button
																				type="button"
																				className="passive-feature status-music-btn"
																				aria-label={t("ui.app.openMusic")}
																				onMouseEnter={(e) =>
																					showStatusTooltip("music-shortcut", e.currentTarget)
																				}
																				onMouseLeave={hideStatusTooltip}
																				onClick={(e) => {
																					e.stopPropagation();
																					hideStatusTooltip();
																					openNotch("music");
																				}}
																			>
																				<Music size={12} strokeWidth={2.2} />
																				<AnimatePresence>
																					{statusTooltip?.id === "music-shortcut" &&
																						(() => {
																							const placed = statusTooltipMotion(
																								statusTooltip.side,
																								statusTooltip.offset
																							);
																							return (
																								<motion.div
																									className="status-tooltip"
																									style={placed.style}
																									initial={placed.hidden}
																									animate={placed.shown}
																									exit={placed.hidden}
																									transition={{ duration: 0.15 }}
																								>
																									{t("ui.app.openMusic")}
																								</motion.div>
																							);
																						})()}
																				</AnimatePresence>
																			</button>
																		)}
																		{statusWidgets.right.map(renderStatusWidget)}
																	</motion.div>
																) : null}
															</div>
														</motion.div>
													)}
												</AnimatePresence>
											</div>
										</motion.div>
									)}
								</AnimatePresence>

								{/* Wi-Fi networks, opened from the controls panel's Wi-Fi tile */}
								<AnimatePresence>
									{bloomMode === "wifi" && (
										<motion.div
											key="wifi-view"
											initial={{ opacity: 0 }}
											animate={{ opacity: 1 }}
											exit={{ opacity: 0, filter: "blur(4px)", transition: { duration: 0.1 } }}
											transition={{ type: "spring", stiffness: 400, damping: 30 }}
										>
											<WifiPanel
												enabled={wifiEnabled}
												onToggle={toggleWifi}
												onBack={() => setBloomMode("command-center")}
												onPinChange={setNotchPinned}
											/>
										</motion.div>
									)}
								</AnimatePresence>

								{/* Bluetooth devices, opened from the controls panel's Bluetooth tile */}
								<AnimatePresence>
									{bloomMode === "bluetooth" && (
										<motion.div
											key="bluetooth-view"
											initial={{ opacity: 0 }}
											animate={{ opacity: 1 }}
											exit={{ opacity: 0, filter: "blur(4px)", transition: { duration: 0.1 } }}
											transition={{ type: "spring", stiffness: 400, damping: 30 }}
										>
											<BluetoothPanel
												enabled={bluetoothEnabled}
												onToggle={toggleBluetooth}
												onBack={() => setBloomMode("command-center")}
												onPinChange={setNotchPinned}
											/>
										</motion.div>
									)}
								</AnimatePresence>

								{/* Connected devices: everything connected, with its battery, by priority */}
								<AnimatePresence>
									{bloomMode === "devices" && (
										<motion.div
											key="devices-view"
											initial={{ opacity: 0 }}
											animate={{ opacity: 1 }}
											exit={{ opacity: 0, filter: "blur(4px)", transition: { duration: 0.1 } }}
											transition={{ type: "spring", stiffness: 400, damping: 30 }}
										>
											<ConnectedDevicesPanel
												data={connectedDevices}
												height={devicesPanelHeight}
												buds={budsById}
												lowThreshold={lowBatteryThreshold}
												onContentHeight={setDevicesContentHeight}
												onBack={
													devicesFromMusic && mediaInfo.has_media
														? () => openNotch("music")
														: undefined
												}
											/>
										</motion.div>
									)}
								</AnimatePresence>

								{/* Command Center Panel */}
								<AnimatePresence>
									{bloomMode === "command-center" && (
										<motion.div
											className="command-center-content-minimal"
											onClick={(e) => e.stopPropagation()}
											initial={{ opacity: 0 }}
											animate={{ opacity: 1 }}
											exit={{ opacity: 0, filter: "blur(4px)", transition: { duration: 0.1 } }}
											transition={{ type: "spring", stiffness: 400, damping: 30 }}
										>
											{/* Pills Grid */}
											<div className="cc-pills-grid">
												{/* Wi-Fi Pill */}
												<div
													className={`cc-pill-tile ${wifiEnabled ? "active" : ""}`}
													onClick={(e) => {
														e.stopPropagation();
														toggleWifi();
													}}
													onContextMenu={handleWifiRightClick}
													title={t("ui.app.leftClickToToggleRightClickForNetworks")}
												>
													<div className="cc-pill-icon-wrapper">
														<WifiIcon enabled={wifiEnabled} connected={wifiConnected} />
													</div>
													<div className="cc-pill-info">
														<span className="cc-pill-title">Wi-Fi</span>
														<span className="cc-pill-status">
															{wifiStatus === null
																? "…"
																: !wifiEnabled
																	? t("notch.commandCenter.off")
																	: wifiConnected
																		? (wifiStatus?.ssid ?? t("notch.commandCenter.connected"))
																		: t("notch.commandCenter.notConnected")}
														</span>
													</div>
													<button
														className="cc-pill-more"
														aria-label={t("ui.app.wiFiNetworks")}
														title={t("ui.app.wiFiNetworks")}
														onClick={(e) => {
															e.stopPropagation();
															setBloomMode("wifi");
														}}
													>
														<ChevronRight />
													</button>
												</div>

												{/* Dock Mode Pill */}
												<div
													className={`cc-pill-tile ${dockMode === "fixed" ? "active" : ""}`}
													onClick={toggleDockModeSetting}
													title={t("notch.commandCenter.cycleDockMode", {
														fixed: t("common.behavior.fixed"),
														smart: t("common.behavior.smart")
													})}
												>
													<div className="cc-pill-icon-wrapper">
														<DockIcon />
													</div>
													<div className="cc-pill-info">
														<span className="cc-pill-title">
															{t("notch.commandCenter.dockMode")}
														</span>
														<span className="cc-pill-status">
															{dockMode === "fixed"
																? t("common.behavior.fixed")
																: t("common.behavior.smart")}
														</span>
													</div>
												</div>

												{/* Bluetooth Pill */}
												<div
													className={`cc-pill-tile ${bluetoothEnabled ? "active" : ""}`}
													onClick={(e) => {
														e.stopPropagation();
														toggleBluetooth();
													}}
													onContextMenu={handleBluetoothRightClick}
													title={t("ui.app.leftClickToToggleRightClickForDevices")}
												>
													<div className="cc-pill-icon-wrapper">
														<BluetoothIcon />
													</div>
													<div className="cc-pill-info">
														<span className="cc-pill-title">Bluetooth</span>
														<span className="cc-pill-status">
															{!bluetoothEnabled
																? t("notch.commandCenter.off")
																: btConnectedNames.length === 1
																	? btConnectedNames[0]
																	: btConnectedNames.length > 1
																		? t("ui.app.value1Connected", {
																				value1: btConnectedNames.length
																			})
																		: t("notch.commandCenter.on")}
														</span>
													</div>
													<button
														className="cc-pill-more"
														aria-label={t("ui.app.bluetoothDevices")}
														title={t("ui.app.bluetoothDevices")}
														onClick={(e) => {
															e.stopPropagation();
															setBloomMode("bluetooth");
														}}
													>
														<ChevronRight />
													</button>
												</div>

												{/* Notch Mode Pill */}
												<div
													className={`cc-pill-tile ${notchMode === "fixed" || notchMode === "overlay" ? "active" : ""}`}
													onClick={toggleNotchModeSetting}
													title={t("notch.commandCenter.cycleNotchMode", {
														fixed: t("settings.notch.modeFixed"),
														overlay: t("settings.notch.modeOverlay"),
														smart: t("settings.notch.modeSmart")
													})}
												>
													<div className="cc-pill-icon-wrapper">
														<NotchIcon />
													</div>
													<div className="cc-pill-info">
														<span className="cc-pill-title">
															{t("notch.commandCenter.notchMode")}
														</span>
														<span className="cc-pill-status">
															{notchMode === "fixed"
																? t("settings.notch.modeFixed")
																: notchMode === "overlay"
																	? t("settings.notch.modeOverlay")
																	: t("settings.notch.modeSmart")}
														</span>
													</div>
												</div>
											</div>

											{/* Circular Actions Row */}
											<div className="cc-circular-actions-row">
												<button
													className="cc-circular-btn"
													onClick={(e) => {
														e.stopPropagation();
														invoke("open_app", { appName: "ms-settings:notifications" }).catch(
															console.error
														);
													}}
													title={t("ui.app.doNotDisturbOpenWindowsNotificationSettings")}
												>
													<MoonIcon />
												</button>
												<button
													className={`cc-circular-btn ${batterySaverEnabled ? "active" : ""}`}
													onClick={(e) => {
														e.stopPropagation();
														openBatterySaverSettings();
													}}
													title={t("notch.commandCenter.energySaver", {
														state: batterySaverEnabled
															? t("notch.commandCenter.on")
															: t("notch.commandCenter.off")
													})}
												>
													<BatterySaverIcon />
												</button>
												<button
													className="cc-circular-btn"
													onClick={(e) => {
														e.stopPropagation();
														openSystemTray(e);
													}}
													title={t("notch.commandCenter.systemTray")}
												>
													<TrayIcon />
												</button>
												<button
													className="cc-circular-btn"
													onClick={(e) => {
														e.stopPropagation();
														invoke("open_notification_center");
													}}
													title={t("notch.commandCenter.notificationCenter")}
												>
													<BellIcon />
												</button>
												<button
													className={`cc-circular-btn ${phoneShareActive ? "active" : ""}`}
													onClick={(e) => {
														e.stopPropagation();
														openPhoneShare();
													}}
													title={t("ui.phoneShare.title")}
												>
													<Smartphone size={15} strokeWidth={2} />
												</button>
												<button
													className="cc-circular-btn"
													onClick={(e) => {
														e.stopPropagation();
														openSettingsWindow();
													}}
													title={t("notch.commandCenter.bloomSettings")}
												>
													<SettingsIcon />
												</button>
												<button
													className="cc-circular-btn"
													onClick={(e) => {
														e.stopPropagation();
														invoke("restart_bloom");
													}}
													title={t("notch.commandCenter.restartBloom")}
												>
													<ReloadIcon />
												</button>
											</div>

											{/* Classic Sliders Area */}
											<div className="cc-classic-sliders-area">
												{/* Volume Slider */}
												<div className="cc-classic-slider-row" onWheel={handleVolumeWheel}>
													<div className="cc-classic-slider-label">
														<button
															type="button"
															className="cc-level-toggle"
															onClick={toggleVolumeLevel}
															aria-label={
																displayVolume > 0
																	? t("ui.app.muteVolume")
																	: t("ui.app.restoreVolume")
															}
															aria-pressed={displayVolume === 0}
															title={
																displayVolume > 0
																	? t("ui.app.muteVolume")
																	: t("ui.app.restoreVolume")
															}
														>
															<CommandVolumeIcon />
														</button>
														<span>{t("notch.music.volume")}</span>
													</div>
													<div className="cc-classic-slider-track">
														<input
															type="range"
															min="0"
															max="1"
															step="0.01"
															aria-label={t("notch.music.volume")}
															value={displayVolume}
															onChange={(e) => handleVolumeChange(parseFloat(e.target.value))}
															onPointerDown={(e) => e.stopPropagation()}
															onClick={(e) => e.stopPropagation()}
															className="cc-classic-input"
														/>
														<div
															className="cc-classic-fill"
															style={{ width: `${displayVolume * 100}%` }}
														/>
													</div>
													<span className="cc-classic-percentage">
														{Math.round(displayVolume * 100)}%
													</span>
												</div>

												{/* Brightness Slider */}
												<div className="cc-classic-slider-row" onWheel={handleBrightnessWheel}>
													<div className="cc-classic-slider-label">
														<button
															type="button"
															className="cc-level-toggle"
															onClick={toggleBrightnessLevel}
															aria-label={
																currentBrightness > 0
																	? t("ui.app.minimizeBrightness")
																	: t("ui.app.restoreBrightness")
															}
															aria-pressed={currentBrightness === 0}
															title={
																currentBrightness > 0
																	? t("ui.app.minimizeBrightness")
																	: t("ui.app.restoreBrightness")
															}
														>
															<CommandBrightnessIcon />
														</button>
														<span>{t("notch.commandCenter.brightness")}</span>
													</div>
													<div className="cc-classic-slider-track">
														<input
															type="range"
															min="0"
															max="100"
															step="1"
															aria-label={t("notch.commandCenter.brightness")}
															value={currentBrightness}
															onChange={(e) => handleBrightnessChange(parseInt(e.target.value))}
															onPointerDown={(e) => e.stopPropagation()}
															onClick={(e) => e.stopPropagation()}
															className="cc-classic-input"
														/>
														<div
															className="cc-classic-fill"
															style={{ width: `${currentBrightness}%` }}
														/>
													</div>
													<span className="cc-classic-percentage">{currentBrightness}%</span>
												</div>
											</div>
										</motion.div>
									)}
								</AnimatePresence>

								<AnimatePresence onExitComplete={() => setAgentAlertOnScreen(agentAlertRef.current !== null)}>
									{agentAlert && (
										<AgentAlert
											key={`${agentAlert.agent}:${agentAlert.session}`}
											alert={agentAlert}
											onWidthChange={setAgentActivityFitWidth}
										/>
									)}
								</AnimatePresence>

								{/* Device alert: a device connected or disconnected. A
								    click opens the Bluetooth view. */}
								<AnimatePresence
									// An alert arriving while the last one fades out keeps the
									// clock row hidden.
									onExitComplete={() => setDeviceAlertOnScreen(deviceAlertRef.current !== null)}
								>
									{bloomMode === "device" && deviceAlert && (
										<motion.div
											className="device-alert"
											onClick={(e) => {
												e.stopPropagation();
												const usb = deviceAlert.usb;
												deviceAlertQueueRef.current = [];
												setDeviceAlert(null);
												// Bluetooth devices open their list; USB ones
												// have none, so the click just dismisses.
												if (usb) return;
												setIsOpen(true);
												setBloomMode("bluetooth");
											}}
											initial={{ opacity: 0 }}
											animate={{ opacity: 1 }}
											exit={{ opacity: 0, filter: "blur(4px)", transition: { duration: 0.12 } }}
											transition={{ duration: 0.2 }}
										>
											<DeviceArt
												art={deviceAlert.art}
												phase={deviceAlert.connected ? "play" : "leave"}
												runId={deviceAlert.runId}
												size={60}
											/>
											<div className="device-alert-text">
												<span className="device-alert-name">{deviceAlert.name}</span>
												<span className="device-alert-status">
													{deviceAlertStatus(
														deviceAlert.art,
														deviceAlert.connected,
														deviceAlert.usb
													)}
												</span>
											</div>
											{deviceAlert.connected && deviceAlert.buds ? (
												<DeviceBudsBattery buds={deviceAlert.buds} />
											) : (
												deviceAlert.connected &&
												deviceAlert.battery !== null && (
													<DeviceBatteryRing level={deviceAlert.battery} />
												)
											)}
										</motion.div>
									)}
								</AnimatePresence>

								{/* Announcement Card */}
								<AnimatePresence>
									{bloomMode === "announcement" && announcement && !announcementDismissed && (
										<motion.div
											className={`announcement-content severity-${announcement.severity}`}
											onClick={(e) => e.stopPropagation()}
											initial={{ opacity: 0 }}
											animate={{ opacity: 1 }}
											exit={{
												opacity: 0,
												filter: "blur(4px)",
												transition: { duration: 0.1 }
											}}
											transition={{ type: "spring", stiffness: 400, damping: 30 }}
										>
											<div className="announcement-header">
												<div className="announcement-heading">
													<Megaphone size={14} className="announcement-icon" />
													<span className="announcement-title">{announcement.title}</span>
												</div>
												<button
													className="announcement-close"
													onClick={dismissAnnouncement}
													title={t("common.dismiss")}
												>
													<X size={13} strokeWidth={2.2} />
												</button>
											</div>
											{announcement.body && (
												<p className="announcement-body">{announcement.body}</p>
											)}
											{announcement.url && (
												<button
													className="announcement-link"
													onClick={() => openUrl(announcement.url!)}
												>
													{t("common.learnMore")}
												</button>
											)}
										</motion.div>
									)}
								</AnimatePresence>

								{/* Calendar & Timer Split View */}
								<AnimatePresence>
									{settingsCalendarEnabled && isCalendarMode && (
										<motion.div
											className="calendar-timer-content split-view"
											onClick={(e) =>
												e.stopPropagation()
											} /* Block mode switches when clicking inside */
											initial={{ opacity: 0 }}
											animate={{ opacity: 1 }}
											exit={{ opacity: 0, filter: "blur(4px)", transition: { duration: 0.1 } }}
											transition={{ type: "spring", stiffness: 400, damping: 30 }}
										>
											<div className="calendar-column">
												<Calendar
													mondayFirst={calendarMondayFirst}
													month={calendarMonth}
													onMonthChange={setCalendarMonth}
												/>
											</div>

											<div className="timer-column">
												<div className={`timer-section-new state-${timerState}`}>
													<div className="timer-main">
														<TimerRing fraction={timerRingFraction} />
														<div className="timer-status">
															{isEditingTimer
																? t("ui.app.typeToSetDuration")
																: isTimerFinished
																	? t("notch.calendar.timesUp")
																	: timerEndTime
																		? t(
																				timerState === "paused"
																					? "notch.calendar.pausedEndsAt"
																					: "notch.calendar.endsAt",
																				{ time: timerEndTime }
																			)
																		: t("notch.calendar.clickToEdit")}
														</div>

														<div className={`timer-clock-row ${isEditingTimer ? "editing" : ""}`}>
															<div
																className={`timer-clock ${isEditingTimer && !timerEditValid ? "invalid" : ""}`}
																onClick={beginTimerEdit}
																onWheel={handleTimerWheel}
																// While typing, a click or drag on the numbers keeps
																// the typing going (and selects it all, so Backspace
																// clears it) instead of ending it.
																onMouseDown={(e) => {
																	if (!isEditingTimer) return;
																	e.preventDefault();
																	timerInputRef.current?.focus();
																	timerInputRef.current?.select();
																}}
																onDragStart={(e) => e.preventDefault()}
																title={t("ui.app.timerClockHint")}
															>
																{minuteDigitItems.map(({ digit, key }) => (
																	<RollDigit key={key} value={digit} compact={clockCompact} />
																))}
																<span className="timer-colon">:</span>
																{secondDigitItems.map(({ digit, key }) => (
																	<RollDigit key={key} value={digit} compact={clockCompact} />
																))}
															</div>
															<span className="timer-edit-underline" aria-hidden="true" />
															{isEditingTimer && (
																<input
																	ref={timerInputRef}
																	className="timer-edit-input"
																	type="text"
																	inputMode="numeric"
																	aria-label={t(
																		"ui.app.setTimerDurationAsMinutesAndSecondsForExample1230"
																	)}
																	maxLength={4}
																	aria-invalid={!timerEditValid}
																	value={timerEditDigits}
																	onChange={(e) =>
																		setTimerEditDigits(
																			e.target.value.replace(/\D/g, "").slice(0, 4)
																		)
																	}
																	onKeyDown={(e) => {
																		if (e.key === "Enter") commitTimerEdit(true);
																		if (e.key === "Escape") {
																			timerEditActiveRef.current = false;
																			setIsEditingTimer(false);
																		}
																	}}
																	onBlur={() => commitTimerEdit(false)}
																	onWheel={handleTimerWheel}
																/>
															)}
														</div>
													</div>

													<div className="timer-controls-row">
														<span className="timer-controls-spacer" aria-hidden="true" />
														<button
															onClick={handlePrimaryTimerAction}
															onMouseDown={(e) => e.preventDefault()}
															className="timer-btn-play"
															title={primaryTimerLabel}
														>
															{isTimerRunning ? (
																<Pause size={14} strokeWidth={2} fill="currentColor" />
															) : (
																<Play size={14} strokeWidth={2} fill="currentColor" />
															)}
															<span>{primaryTimerLabel}</span>
														</button>
														<button
															onClick={resetTimer}
															className="timer-btn-reset"
															disabled={timerSeconds === 0 && !isTimerFinished}
															title={t("notch.calendar.reset")}
														>
															<RotateCcw size={14} strokeWidth={2.5} />
														</button>
													</div>

													<div className="timer-preset-group">
														{[5, 15, 25, 50].map((mins) => (
															<button
																key={mins}
																onClick={() => startTimer(mins * 60)}
																className={`timer-preset-segment ${lastDurationSeconds === mins * 60 && !isTimerFinished ? "active" : ""}`}
															>
																{t("notch.calendar.presetMinutes", { count: mins })}
															</button>
														))}
													</div>
												</div>
											</div>
										</motion.div>
									)}
								</AnimatePresence>

								{/* Shelf Panel */}
								<AnimatePresence>
									{bloomMode === "shelf" && (
										<motion.div
											className="shelf-content"
											onClick={(e) => e.stopPropagation()}
											onWheel={handleShelfWheel}
											initial={{ opacity: 0 }}
											animate={{ opacity: 1 }}
											exit={{ opacity: 0, filter: "blur(4px)", transition: { duration: 0.1 } }}
											transition={{ type: "spring", stiffness: 400, damping: 30 }}
										>
											{shelfNotice && <div className="shelf-notice">{shelfNotice}</div>}
											{!phoneShareView &&
												(phoneShareEnded ? (
													<div className="shelf-phone-actions sharing">
														<span className="shelf-phone-ended">{t("ui.phoneShare.ended")}</span>
														<button
															className="shelf-phone-btn done"
															onClick={(e) => {
																e.stopPropagation();
																finishPhoneShare();
															}}
														>
															<Check size={11} strokeWidth={2.8} />
															{t("ui.phoneShare.allDone")}
														</button>
													</div>
												) : phoneShareActive ? (
													// Sharing: back to the code, or end it.
													<div className="shelf-phone-actions sharing">
														<button
															className="shelf-phone-btn end"
															onClick={(e) => {
																e.stopPropagation();
																stopPhoneShare();
															}}
														>
															{t("ui.phoneShare.finish")}
														</button>
														<button
															className="shelf-phone-btn back"
															onClick={(e) => {
																e.stopPropagation();
																setPhoneShareView(true);
															}}
														>
															<ChevronLeft size={11} strokeWidth={2.5} />
															{t("ui.phoneShare.back")}
														</button>
													</div>
												) : (
													<div className="shelf-phone-actions">
														<button
															className="shelf-phone-btn"
															onClick={(e) => {
																e.stopPropagation();
																setPhoneShareFrom("shelf");
																startPhoneShare();
															}}
														>
															<Smartphone size={11} strokeWidth={2.2} />
															{t("ui.phoneShare.button")}
														</button>
													</div>
												))}
											{phoneShareView ? (
												<PhoneShare
													url={phoneShareUrl}
													error={phoneShareError}
													connected={phoneConnected}
													publicNetwork={phonePublicNetwork}
													onBack={() => {
														setPhoneShareView(false);
														if (!phoneShareActive) setPhoneShareError(null);
														if (phoneShareFrom === "command-center") setBloomMode("command-center");
													}}
												/>
											) : shelfItems.length === 0 && phoneUploads.length === 0 ? (
												<div className="shelf-empty">
													<span>{t("ui.app.dropFilesOrSelectedTextHere")}</span>
												</div>
											) : (
												<div
													className={`shelf-items-grid ${shelfOverflowing ? "overflowing" : ""}`}
													ref={shelfGridRef}
												>
													<AnimatePresence mode="popLayout" onExitComplete={measureShelfOverflow}>
														{phoneUploads.map((u) => (
															<motion.div
																key={`upload-${u.id}`}
																layout
																initial={{ opacity: 0, scale: 0.82 }}
																animate={{ opacity: 1, scale: 1 }}
																exit={{ opacity: 0, scale: 0.82, transition: { duration: 0.16 } }}
																className="shelf-tile is-uploading"
															>
																<div className="shelf-tile-preview">
																	<div className="shelf-tile-placeholder">
																		<ShelfTypeIcon name={u.name} folder={false} />
																	</div>
																	<div className="shelf-upload-overlay">
																		{u.state === "error" ? (
																			<SaveRing fraction={0} state="error" />
																		) : (
																			<div className="shelf-upload-bar">
																				<span
																					style={{
																						width: `${u.total > 0 ? Math.max(4, (u.received / u.total) * 100) : 4}%`
																					}}
																				/>
																			</div>
																		)}
																	</div>
																</div>
																<span className="shelf-tile-name">{u.name}</span>
															</motion.div>
														))}
														{shelfItems.map((item) => {
															const preview = item.path ? shelfThumbs[item.path] : undefined;
															const thumb = preview?.thumb;
															return (
																<motion.div
																	key={item.id}
																	layout
																	initial={
																		shelfNewIdsRef.current.has(item.id)
																			? { opacity: 0, scale: 0.82 }
																			: false
																	}
																	animate={{ opacity: 1, scale: 1 }}
																	exit={{
																		opacity: 0,
																		scale: 0.82,
																		transition: { duration: 0.16, ease: "easeOut" }
																	}}
																	transition={{
																		type: "spring",
																		stiffness: 520,
																		damping: 38,
																		mass: 0.7
																	}}
																	className={`shelf-tile ${item.type === "text" || (!thumb && preview?.text) ? "is-text" : ""}`}
																	title={
																		item.type === "text" ? item.text?.slice(0, 1000) : item.path
																	}
																	onPointerDown={(e) => handleShelfPointerDown(e, item)}
																	onPointerMove={(e) => handleShelfPointerMove(e, item)}
																	onClick={(e) => handleShelfTileClick(e, item)}
																>
																	<div className="shelf-tile-preview">
																		{item.type === "text" ? (
																			<div className="shelf-tile-text">
																				<Type
																					size={11}
																					strokeWidth={2}
																					className="shelf-tile-text-icon"
																				/>
																				<span className="shelf-tile-text-body">{item.text}</span>
																			</div>
																		) : !thumb && preview?.text ? (
																			// A document or text file: its opening text,
																			// marked with its type's icon.
																			<div className="shelf-tile-text">
																				<ShelfTypeIcon
																					name={item.name}
																					folder={false}
																					size={11}
																					className="shelf-tile-text-icon"
																				/>
																				<span className="shelf-tile-text-body">{preview.text}</span>
																			</div>
																		) : (
																			<>
																				<div className="shelf-tile-placeholder">
																					{preview && !thumb ? (
																						<ShelfTypeIcon
																							name={item.name}
																							folder={preview.folder}
																						/>
																					) : null}
																				</div>
																				{thumb ? (
																					<img src={thumb} alt="" draggable={false} />
																				) : null}
																			</>
																		)}
																		{/* Being saved to Downloads. */}
																		<AnimatePresence>
																			{item.path && shelfSaves[item.path] && (
																				<motion.div
																					key="saving"
																					className="shelf-upload-overlay saving"
																					initial={{ opacity: 0 }}
																					animate={{ opacity: 1 }}
																					exit={{ opacity: 0, transition: { duration: 0.3 } }}
																				>
																					<SaveRing
																						fraction={shelfSaves[item.path].fraction}
																						state={shelfSaves[item.path].state}
																					/>
																				</motion.div>
																			)}
																		</AnimatePresence>
																		{/* Just arrived from the phone. */}
																		<AnimatePresence>
																			{item.path && phoneUploadDone.has(item.path) && (
																				<motion.div
																					key="upload-done"
																					className="shelf-upload-overlay done"
																					initial={{ opacity: 1 }}
																					exit={{ opacity: 0, transition: { duration: 0.4 } }}
																				>
																					<SaveRing fraction={1} state="done" />
																				</motion.div>
																			)}
																		</AnimatePresence>
																	</div>
																	<span className="shelf-tile-name">
																		{item.type === "text"
																			? t("ui.app.textValue1Chars", {
																					value1: item.text?.length ?? 0
																				})
																			: item.name}
																	</span>
																	<button
																		className="shelf-tile-remove"
																		title={t("ui.app.removeFromShelf")}
																		onClick={(e) => {
																			e.stopPropagation();
																			removeShelfItem(item.id);
																		}}
																	>
																		<X size={11} strokeWidth={2.5} />
																	</button>
																</motion.div>
															);
														})}
													</AnimatePresence>
												</div>
											)}
										</motion.div>
									)}
								</AnimatePresence>
							</motion.div>
						)}
					</AnimatePresence>
				</motion.div>
				<AnimatePresence onExitComplete={() => reportNotchRect.current()}>
					{agentAlerts.attention.length > 0 && agentAlert?.kind !== "attention" && !isOpen && isVisible && !isHidden && dotPhase === "off" && (
						<motion.button ref={agentBubbleRef} type="button" className="activity-bubble agent-bubble"
							style={{ right: "50%", marginRight: getDynamicWidth() / 2 + (showShelfBubble ? 62 : 8) }}
							initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
							onAnimationComplete={() => reportNotchRect.current()}
							aria-label={tCount("agentActivity.attentionBadge", agentAlerts.attention.length)}
							onClick={(event) => { event.stopPropagation(); agentAlerts.replay(); }}>
							<AgentLogo agent={agentAlerts.attention[0].agent} /><span>{agentAlerts.attention.length}</span>
						</motion.button>
					)}
				</AnimatePresence>
				{/* The shelf's items, as a bubble on the left of the collapsed pill */}
				<AnimatePresence onExitComplete={() => reportNotchRect.current()}>
					{showShelfBubble && (
						<motion.button
							key="shelf-bubble"
							ref={shelfBubbleRef}
							type="button"
							className={`activity-bubble shelf-bubble ${isHovered ? "expanded" : ""}`}
							aria-label={t("ui.app.openShelfValue1ItemValue2", {
								value1: shelfItems.length,
								value2: shelfItems.length === 1 ? "" : "s"
							})}
							// Anchored at the pill's centre, offset past its left edge.
							style={{ right: "50%" }}
							initial={{ opacity: 0, scale: 0.4, x: 28, marginRight: getDynamicWidth() / 2 + 8 }}
							animate={{ opacity: 1, scale: 1, x: 0, marginRight: getDynamicWidth() / 2 + 8 }}
							exit={{ opacity: 0, scale: 0.4, x: 28 }}
							transition={{
								type: "spring",
								stiffness: 400,
								damping: 31,
								opacity: { duration: 0.15 }
							}}
							onAnimationComplete={() => reportNotchRect.current()}
							onClick={(e) => {
								e.stopPropagation();
								setIsHovered(true);
								openNotch("shelf");
							}}
						>
							<Inbox size={12} strokeWidth={2.4} />
							<span>{shelfItems.length}</span>
						</motion.button>
					)}
				</AnimatePresence>
				{/* Music moves beside the pill while a timer or agent holds it. */}
				<AnimatePresence onExitComplete={() => reportNotchRect.current()}>
					{showMusicBubble && (
						<motion.button
							key="music-bubble"
							ref={musicBubbleRef}
							type="button"
							className={`activity-bubble ${isHovered ? "expanded" : ""}`}
							aria-label={
								mediaInfo.title
									? t("ui.app.openMusicValue1", { value1: mediaInfo.title })
									: t("ui.app.openMusic")
							}
							// Anchored at the pill's centre, offset past its right edge.
							style={{ left: "50%" }}
							initial={{ opacity: 0, scale: 0.4, x: -28, marginLeft: getDynamicWidth() / 2 + 8 }}
							animate={{ opacity: 1, scale: 1, x: 0, marginLeft: getDynamicWidth() / 2 + 8 }}
							exit={{ opacity: 0, scale: 0.4, x: -28 }}
							transition={{
								type: "spring",
								stiffness: 400,
								damping: 31,
								opacity: { duration: 0.15 }
							}}
							onAnimationComplete={() => reportNotchRect.current()}
							onClick={(e) => {
								e.stopPropagation();
								setIsHovered(true);
								openNotch("music");
							}}
						>
							{settingsAlbumArtEnabled && albumArtUrl ? (
								<img src={albumArtUrl} alt="" draggable={false} />
							) : (
								<Music size={14} strokeWidth={2.2} />
							)}
						</motion.button>
					)}
				</AnimatePresence>
			</div>
		</div>
	);
}

function BluetoothIcon() {
	return (
		<svg
			width="18"
			height="18"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2.5"
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			<path d="M6.5 6.5l11 11L12 23V1l5.5 5.5-11 11" />
		</svg>
	);
}

function SettingsIcon() {
	return (
		<svg
			width="14"
			height="14"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2.5"
			strokeLinecap="round"
			strokeLinejoin="round"
			style={{ opacity: 0.9 }}
		>
			<circle cx="12" cy="12" r="3" />
			<path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
		</svg>
	);
}

function MoonIcon() {
	return (
		<svg
			width="18"
			height="18"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2.5"
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
		</svg>
	);
}

function DockIcon() {
	return (
		<svg
			width="18"
			height="18"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2.5"
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			<rect x="2" y="14" width="20" height="8" rx="2" />
			<line x1="6" y1="18" x2="6.01" y2="18" strokeWidth="3.5" strokeLinecap="round" />
			<line x1="10" y1="18" x2="10.01" y2="18" strokeWidth="3.5" strokeLinecap="round" />
			<line x1="14" y1="18" x2="14.01" y2="18" strokeWidth="3.5" strokeLinecap="round" />
			<line x1="18" y1="18" x2="18.01" y2="18" strokeWidth="3.5" strokeLinecap="round" />
		</svg>
	);
}

function NotchIcon() {
	return (
		<svg
			width="18"
			height="18"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2.5"
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			<path d="M4 3h16a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" />
			<path d="M9 9v4a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2V9" />
		</svg>
	);
}

function BellIcon() {
	return (
		<svg
			width="14"
			height="14"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2.5"
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9z" />
			<path d="M13.73 21a2 2 0 0 1-3.46 0" />
		</svg>
	);
}

function ReloadIcon() {
	return (
		<svg
			width="14"
			height="14"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2.5"
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			<path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67" />
		</svg>
	);
}

function BatterySaverIcon() {
	return (
		<svg
			width="18"
			height="18"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2.5"
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			<rect x="2" y="7" width="16" height="10" rx="2" />
			<path d="M22 11v2" />
			<path d="M6 12h4l2-3v6l-2-3H6" />
		</svg>
	);
}

export default App;
