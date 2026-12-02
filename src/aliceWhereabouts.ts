import { useEffect, useState } from "react";
import { emit, listen } from "@tauri-apps/api/event";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";

/**
 * There is only one Alice on screen. She lives in the notch; while Settings is
 * open she is its host, and while a volume or brightness bar is out she rides
 * along with it, then goes back.
 *
 * Settings says it is open with "alice-settings" (true on load; Rust sends
 * false when its window is destroyed). The overlay says which bar is out with
 * "alice-hud" ("volume", "brightness" or null).
 */
export type AliceHud = "volume" | "brightness" | null;
export type AliceHome = "notch" | "settings" | AliceHud;

export const ALICE_SETTINGS_EVENT = "alice-settings";
export const ALICE_HUD_EVENT = "alice-hud";

export function announceSettingsOpen() {
	emit(ALICE_SETTINGS_EVENT, true).catch(() => {});
}

export function announceHud(hud: AliceHud) {
	emit(ALICE_HUD_EVENT, hud).catch(() => {});
}

/** Where Alice is right now, as seen from one window. */
export function useAliceHome(self: "notch" | "settings"): { home: AliceHome; hud: AliceHud; settingsOpen: boolean } {
	const [settingsOpen, setSettingsOpen] = useState(self === "settings");
	const [hud, setHud] = useState<AliceHud>(null);

	useEffect(() => {
		let alive = true;
		const offs: Array<() => void> = [];
		listen<boolean>(ALICE_SETTINGS_EVENT, (e) => setSettingsOpen(!!e.payload)).then((off) =>
			alive ? offs.push(off) : off()
		);
		listen<AliceHud>(ALICE_HUD_EVENT, (e) => setHud(e.payload ?? null)).then((off) =>
			alive ? offs.push(off) : off()
		);
		// The notch may start (or reload) while Settings is already open.
		if (self === "notch") {
			WebviewWindow.getByLabel("settings")
				.then((win) => alive && win && setSettingsOpen(true))
				.catch(() => {});
		}
		return () => {
			alive = false;
			offs.forEach((off) => off());
		};
	}, [self]);

	const home: AliceHome = hud ?? (settingsOpen ? "settings" : "notch");
	return { home, hud, settingsOpen };
}

/**
 * How Alice leaves a place, toward where she is going: down to Settings, out
 * to the left for the volume bar, to the right for brightness.
 */
export function aliceExitToward(destination: AliceHome) {
	const base = { opacity: 0, scale: 0.3, transition: { duration: 0.22, ease: [0.4, 0, 1, 1] as const } };
	if (destination === "volume") return { ...base, x: -18, y: 0 };
	if (destination === "brightness") return { ...base, x: 18, y: 0 };
	if (destination === "settings") return { ...base, x: 0, y: 14 };
	return { ...base, x: 0, y: -12 };
}

/** How Alice arrives: a short pause (the trip), then a pop with a bounce. */
export const ALICE_ARRIVE = {
	initial: { opacity: 0, scale: 0.3, y: -8 },
	animate: {
		opacity: 1,
		scale: 1,
		y: 0,
		x: 0,
		transition: { delay: 0.22, type: "spring" as const, stiffness: 520, damping: 18 }
	}
};

/**
 * Variants for Alice's slot: give AnimatePresence `custom={home}` so the exit
 * knows where she is going (it is decided after she has been unmounted).
 */
export const ALICE_VARIANTS = {
	away: ALICE_ARRIVE.initial,
	here: ALICE_ARRIVE.animate,
	leave: (destination: AliceHome) => aliceExitToward(destination)
};
