import {
	getLocale,
	normalizeLanguageSetting,
	resolveLanguage,
	setLocale,
	t,
	useTranslation,
	type LanguageSetting
} from "../i18n";
import { useState, useEffect, useCallback, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen, emit } from "@tauri-apps/api/event";
import { enable, disable, isEnabled } from "@tauri-apps/plugin-autostart";
import { getName, getVersion } from "@tauri-apps/api/app";
import type { UpdateCheckResult } from "../updater";
import { useSettingsSync } from "../hooks/useSettingsSync";
import { reloadIfMirrorWasStale } from "../hooks/settingsMirror";
import { hexToHsl } from "../theme";
import { waitForPendingSaves } from "./pendingSaves";
import { DEFAULT_OVERLAY_TRANSPARENCY, readTransparency } from "../transparency";
import {
	addCustomFolder,
	removeCustomFolder,
	toggleEnabledFolder,
	toggleHiddenDrive,
	DEFAULT_ENABLED_FOLDERS
} from "../dockExtras";
import type { WidgetConfig } from "./types";

function readBool(val: string | null): boolean {
	return val === "true";
}

/** The notch panels a click can open. */
export type NotchPanelChoice = "calendar" | "command-center" | "devices";

function asPanelChoice(val: unknown): NotchPanelChoice {
	return val === "command-center" || val === "devices" ? val : "calendar";
}

export function useSettings() {
	useTranslation();
	const [isLoaded, setIsLoaded] = useState(false);
	const [saveError, setSaveError] = useState(
		() => sessionStorage.getItem("bloom-settings-save-error") !== null
	);
	const [saveErrorDetail, setSaveErrorDetail] = useState(
		() => sessionStorage.getItem("bloom-settings-save-error-detail") || ""
	);
	const saveQueue = useRef<Promise<void>>(Promise.resolve());
	const saveFailed = useRef(false);
	// When each key was last changed from this window. A save comes back as a
	// "settings-changed" event a moment later; while a slider is dragged those
	// echoes carry older values and would throw the thumb back, so they are
	// ignored for a short while.
	const localEditAt = useRef<Record<string, number>>({});
	const flushPendingSaves = useCallback(async () => {
		await waitForPendingSaves(() => saveQueue.current);
		return !saveFailed.current;
	}, []);
	const [autostart, setAutostart] = useState(false);
	const [agentAlertsEnabled, setAgentAlertsEnabled] = useState(() => localStorage.getItem("bloom-agent-alerts-enabled") !== "false");
	useEffect(() => {
		const unlisten = listen<boolean>("autostart-changed", ({ payload }) => setAutostart(payload));
		return () => {
			void unlisten.then((stop) => stop());
		};
	}, []);
	const [weatherEnabled, setWeatherEnabled] = useState(true);
	const [calendarMondayFirst, setCalendarMondayFirst] = useState(false);
	const [calendarEnabled, setCalendarEnabled] = useState(true);
	const [controlsPanelEnabled, setControlsPanelEnabled] = useState(true);
	const [devicesPanelEnabled, setDevicesPanelEnabled] = useState(false);
	const [timerSoundEnabled, setTimerSoundEnabled] = useState(
		() => localStorage.getItem("bloom-timer-sound-enabled") !== "false"
	);
	const [musicModeEnabled, setMusicModeEnabled] = useState(true);
	const [notchRememberPanel, setNotchRememberPanel] = useState(
		() =>
			(localStorage.getItem("bloom-notch-remember-panel") ??
				localStorage.getItem("bloom-notch-click-to-open")) !== "false"
	);
	const [notchDefaultPanel, setNotchDefaultPanel] = useState<NotchPanelChoice>(() =>
		asPanelChoice(localStorage.getItem("bloom-notch-default-panel"))
	);
	const [musicCompactNotch, setMusicCompactNotch] = useState(true);
	const [shelfPersist, setShelfPersist] = useState(
		() => localStorage.getItem("bloom-shelf-persist") === "true"
	);
	const [volumeOverlayEnabled, setVolumeOverlayEnabled] = useState(true);
	const [volumeEdgeEnabled, setVolumeEdgeEnabled] = useState(
		() => localStorage.getItem("bloom-volume-edge-enabled") !== "false"
	);
	const [brightnessOverlayEnabled, setBrightnessOverlayEnabled] = useState(
		() => localStorage.getItem("bloom-brightness-overlay-enabled") !== "false"
	);
	const [brightnessEdgeEnabled, setBrightnessEdgeEnabled] = useState(
		() => localStorage.getItem("bloom-brightness-edge-enabled") !== "false"
	);
	const [mediaAmbienceEnabled, setMediaAmbienceEnabled] = useState(true);
	const [mediaCompactGlowEnabled, setMediaCompactGlowEnabled] = useState(true);
	const [mediaLayout, setMediaLayout] = useState<"classic" | "compact">(
		() => (localStorage.getItem("bloom-media-layout") as "classic" | "compact") || "classic"
	);
	const [cornersEnabled, setCornersEnabled] = useState(
		() => localStorage.getItem("bloom-corners-enabled") === "true"
	);
	const [edgeShineEnabled, setEdgeShineEnabled] = useState(
		() => localStorage.getItem("bloom-edge-shine-enabled") !== "false"
	);
	const [showUpdateIndicator, setShowUpdateIndicator] = useState(
		() => localStorage.getItem("bloom-show-update-indicator") !== "false"
	);
	const [timeFormat24h, setTimeFormat24h] = useState(
		() => localStorage.getItem("bloom-time-format-24h") === "true"
	);
	const [tempUnitFahrenheit, setTempUnitFahrenheit] = useState(false);
	const [cityName, setCityName] = useState("");
	const [citySearchResults, setCitySearchResults] = useState<
		Array<{ name: string; country: string; latitude: number; longitude: number }>
	>([]);
	const [showCityDropdown, setShowCityDropdown] = useState(false);
	const [statusWidgets, setStatusWidgets] = useState<WidgetConfig>({
		left: ["weather"],
		right: ["battery"]
	});
	const [dockEnabled, setDockEnabled] = useState(true);
	const [dockPreviewEnabled, setDockPreviewEnabled] = useState(true);
	const [dockIconOnly, setDockIconOnly] = useState(
		() => localStorage.getItem("bloom-dock-icon-only") === "true"
	);
	const [dockShowBackgroundApps, setDockShowBackgroundApps] = useState(
		() => localStorage.getItem("bloom-dock-show-background-apps") !== "false"
	);
	const [dockSeparatorEnabled, setDockSeparatorEnabled] = useState(
		() => localStorage.getItem("bloom-dock-separator-enabled") !== "false"
	);
	const [startIcon, setStartIcon] = useState(
		() => localStorage.getItem("bloom-start-icon") || "default"
	);
	const [dockAdaptive, setDockAdaptive] = useState(
		() => localStorage.getItem("bloom-dock-adaptive") === "true"
	);
	const [dockWinNumberEnabled, setDockWinNumberEnabled] = useState(
		() => localStorage.getItem("bloom-dock-win-number-enabled") !== "false"
	);
	const [dockExtrasPosition, setDockExtrasPosition] = useState(
		() => localStorage.getItem("bloom-dock-extras-position") || "off"
	);
	const [dockExtrasDrives, setDockExtrasDrives] = useState(
		() => localStorage.getItem("bloom-dock-extras-drives") !== "false"
	);
	const [dockExtrasHiddenDrives, setDockExtrasHiddenDrives] = useState(
		() => localStorage.getItem("bloom-dock-extras-hidden-drives") || ""
	);
	const [dockExtrasRecycleBin, setDockExtrasRecycleBin] = useState(
		() => localStorage.getItem("bloom-dock-extras-recycle-bin") !== "false"
	);
	// Off unless turned on, so existing docks don't change.
	const [dockTaskView, setDockTaskView] = useState(
		() => localStorage.getItem("bloom-dock-task-view") === "true"
	);
	const [dockExtrasFolders, setDockExtrasFolders] = useState(
		() => localStorage.getItem("bloom-dock-extras-folders") ?? DEFAULT_ENABLED_FOLDERS
	);
	const [dockExtrasCustomFolders, setDockExtrasCustomFolders] = useState(
		() => localStorage.getItem("bloom-dock-extras-custom-folders") || "[]"
	);
	const [dockMode, setDockMode] = useState(() => {
		// "smart" is the fresh-install default — keep in step with App.tsx,
		// Dock.tsx, and the backend fallback in commands.rs.
		const raw = localStorage.getItem("bloom-dock-mode") || "smart";
		return raw === "auto-hide" || raw === "peek" ? "smart" : raw;
	});
	// The dock's "^" button for notification-area icons; on unless turned off.
	const [dockTrayButton, setDockTrayButton] = useState(
		() => localStorage.getItem("bloom-dock-tray-button") !== "false"
	);
	const [dockIconSize, setDockIconSize] = useState(() => {
		const val = localStorage.getItem("bloom-dock-icon-size");
		return val !== null ? parseInt(val) : 28;
	});
	// The taskbar's "Show desktop" strip at the dock's right end; on by default.
	const [dockShowDesktop, setDockShowDesktop] = useState(
		() => localStorage.getItem("bloom-dock-show-desktop") !== "false"
	);
	// Dock-only adjustments on top of the theme: tone -50 (darker) to 50
	// (lighter), opacity 40% to 160% of the theme's.
	const [dockTone, setDockTone] = useState(() => {
		const val = localStorage.getItem("bloom-dock-tone");
		return val !== null ? parseInt(val) : 0;
	});
	// Notch and dock transparency, 0% solid to 100% clear (Appearance).
	const [dockTransparency, setDockTransparency] = useState(() =>
		readTransparency(
			localStorage.getItem("bloom-dock-transparency"),
			localStorage.getItem("bloom-theme-opacity"),
			localStorage.getItem("bloom-dock-opacity")
		)
	);
	// Game mode over full-screen apps (Ctrl+Alt+N): always on screen, or
	// hidden until the cursor reaches the top edge.
	const [gameModeStyle, setGameModeStyle] = useState<"always" | "hover">(() =>
		localStorage.getItem("bloom-game-mode") === "always" ? "always" : "hover"
	);
	const changeGameModeStyle = (style: "always" | "hover") => {
		setGameModeStyle(style);
		saveSetting("bloom-game-mode", style);
	};
	// Game mode's main switch, Bloom's resource saver while it's on, and the
	// games that turn it on by themselves ([{ name, exe }] as JSON).
	const [gameModeEnabled, setGameModeEnabled] = useState(
		() => localStorage.getItem("bloom-game-mode-enabled") !== "false"
	);
	const toggleGameModeEnabled = () => {
		const next = !gameModeEnabled;
		setGameModeEnabled(next);
		saveSetting("bloom-game-mode-enabled", String(next));
		invoke("set_game_mode_enabled", { enabled: next }).catch(console.error);
	};
	const [gameSaver, setGameSaver] = useState(
		() => localStorage.getItem("bloom-game-mode-saver") === "true"
	);
	const toggleGameSaver = () => {
		const next = !gameSaver;
		setGameSaver(next);
		saveSetting("bloom-game-mode-saver", String(next));
	};
	const [gameSound, setGameSound] = useState(
		() => localStorage.getItem("bloom-game-mode-sound") !== "false"
	);
	const toggleGameSound = () => {
		const next = !gameSound;
		setGameSound(next);
		saveSetting("bloom-game-mode-sound", String(next));
	};
	const [gameModeGames, setGameModeGames] = useState(
		() => localStorage.getItem("bloom-game-mode-games") || "[]"
	);
	const changeGameModeGames = (json: string) => {
		setGameModeGames(json);
		saveSetting("bloom-game-mode-games", json);
	};
	// The shortcut that toggles game mode, e.g. "Ctrl+Alt+N".
	const [gameModeHotkey, setGameModeHotkey] = useState(
		() => localStorage.getItem("bloom-game-mode-hotkey") || "Ctrl+Alt+N"
	);
	/** Registers the shortcut first; saved only if Windows accepted it. */
	const changeGameModeHotkey = async (hotkey: string): Promise<string | null> => {
		try {
			await invoke("set_game_mode_hotkey", { hotkey });
		} catch (error) {
			return String(error);
		}
		setGameModeHotkey(hotkey);
		saveSetting("bloom-game-mode-hotkey", hotkey);
		return null;
	};
	// Minutes the phone keeps to download files after sharing ends.
	const [shareDownloadMinutes, setShareDownloadMinutes] = useState(() => {
		const val = localStorage.getItem("bloom-share-download-minutes");
		return val !== null ? parseInt(val) || 10 : 10;
	});
	const [notchTransparency, setNotchTransparency] = useState(() =>
		readTransparency(
			localStorage.getItem("bloom-notch-transparency"),
			localStorage.getItem("bloom-theme-opacity"),
			localStorage.getItem("bloom-notch-opacity")
		)
	);
	// Opacity of the volume and brightness bars together (Settings > Overlays),
	// stored as transparency like the notch and dock. Solid by default.
	const [overlayTransparency, setOverlayTransparency] = useState(() => {
		const n = parseInt(localStorage.getItem("bloom-overlay-transparency") ?? "");
		return Number.isFinite(n) ? n : DEFAULT_OVERLAY_TRANSPARENCY;
	});
	const [dockEdgeDelay, setDockEdgeDelay] = useState(() => {
		const val = localStorage.getItem("bloom-dock-edge-delay");
		return val !== null ? parseInt(val) : 200;
	});
	const [notchMode, setNotchMode] = useState("fixed");
	// Se esconde solo (notch): also hidden over an empty desktop; peek out on
	// alerts while hidden. Old "peek" is smart with both on.
	const [notchHideOnDesktop, setNotchHideOnDesktop] = useState(
		() => localStorage.getItem("bloom-notch-hide-desktop") === "true"
	);
	const [notchPeekAlerts, setNotchPeekAlerts] = useState(
		() => localStorage.getItem("bloom-notch-peek-alerts") !== "false"
	);
	// Se esconde solo (dock): also hidden over an empty desktop. Old "peek".
	const [dockHideOnDesktop, setDockHideOnDesktop] = useState(
		() =>
			localStorage.getItem("bloom-dock-hide-desktop") === "true" ||
			localStorage.getItem("bloom-dock-mode") === "peek"
	);
	const [notchEdgeDelay, setNotchEdgeDelay] = useState(() => {
		const val = localStorage.getItem("bloom-notch-edge-delay");
		return val !== null ? parseInt(val) : 200;
	});
	const [notchCornerSide, setNotchCornerSide] = useState<"left" | "right">(() =>
		localStorage.getItem("bloom-notch-corner-side") === "right" ? "right" : "left"
	);
	// The display the notch appears on, by its Windows device name; "" is the
	// primary display.
	const [notchMonitor, setNotchMonitor] = useState(
		() => localStorage.getItem("bloom-notch-monitor") ?? ""
	);
	const [lowBatteryThreshold, setLowBatteryThreshold] = useState(20);
	const [updateStatus, setUpdateStatus] = useState<
		"idle" | "checking" | "available" | "uptodate" | "error" | "downloading" | "installing"
	>("idle");
	const [updateVersion, setUpdateVersion] = useState("");
	const [appVersion, setAppVersion] = useState("");
	const [autoUpdate, setAutoUpdate] = useState(
		() => localStorage.getItem("bloom-auto-update") === "true"
	);
	const [scale, setScale] = useState(() =>
		parseFloat(localStorage.getItem("bloom-scale") || "1.0")
	);
	const [themeMode, setThemeMode] = useState(
		() => localStorage.getItem("bloom-theme-mode") || "dark"
	);
	const [themeColor, setThemeColor] = useState(
		() => localStorage.getItem("bloom-theme-color") || "#007aff"
	);
	const [themeOpacity, setThemeOpacity] = useState(() => {
		const val = localStorage.getItem("bloom-theme-opacity");
		return val !== null ? parseFloat(val) : 0.8;
	});
	const [themeSaturation, setThemeSaturation] = useState(() => {
		const val = localStorage.getItem("bloom-theme-saturation");
		return val !== null ? parseFloat(val) : 0.5;
	});
	const [themeBrightness, setThemeBrightness] = useState(() => {
		const val = localStorage.getItem("bloom-theme-brightness");
		return val !== null ? parseFloat(val) : 0.15;
	});
	const [exportStatus, setExportStatus] = useState<"idle" | "exporting" | "success" | "error">(
		"idle"
	);
	const [importStatus, setImportStatus] = useState<"idle" | "importing" | "success" | "error">(
		"idle"
	);
	const [language, setLanguage] = useState<LanguageSetting>(() =>
		normalizeLanguageSetting(localStorage.getItem("bloom-language"))
	);

	// ── Load all settings from backend + localStorage ──
	const loadAllSettings = useCallback(async () => {
		try {
			const settings: Record<string, string> = await invoke("load_settings");
			if (await reloadIfMirrorWasStale(settings)) return;
			const getVal = (key: string) => {
				const val = settings[key];
				if (val !== undefined && val !== null) return String(val);
				return localStorage.getItem(key);
			};

			const apply = <T>(
				val: string | null,
				setter: (v: T) => void,
				transform: (v: string) => T
			) => {
				if (val !== null) setter(transform(val));
			};

			apply(getVal("bloom-weather-enabled"), setWeatherEnabled, readBool);
			apply(getVal("bloom-agent-alerts-enabled"), setAgentAlertsEnabled, readBool);
			apply(getVal("bloom-calendar-enabled"), setCalendarEnabled, readBool);
			apply(getVal("bloom-calendar-monday-first"), setCalendarMondayFirst, readBool);
			apply(getVal("bloom-notch-command-center-enabled"), setControlsPanelEnabled, readBool);
			apply(getVal("bloom-notch-devices-enabled"), setDevicesPanelEnabled, readBool);
			apply(getVal("bloom-timer-sound-enabled"), setTimerSoundEnabled, readBool);
			apply(getVal("bloom-music-mode-enabled"), setMusicModeEnabled, readBool);
			apply(
				getVal("bloom-notch-remember-panel") ?? getVal("bloom-notch-click-to-open"),
				setNotchRememberPanel,
				readBool
			);
			apply(getVal("bloom-notch-default-panel"), setNotchDefaultPanel, asPanelChoice);
			apply(getVal("bloom-music-compact-notch"), setMusicCompactNotch, readBool);
			apply(getVal("bloom-shelf-persist"), setShelfPersist, readBool);
			apply(getVal("bloom-volume-overlay-enabled"), setVolumeOverlayEnabled, readBool);
			apply(getVal("bloom-brightness-overlay-enabled"), setBrightnessOverlayEnabled, readBool);
			apply(getVal("bloom-media-ambience-enabled"), setMediaAmbienceEnabled, readBool);
			apply(getVal("bloom-media-compact-glow-enabled"), setMediaCompactGlowEnabled, readBool);
			apply(getVal("bloom-corners-enabled"), setCornersEnabled, readBool);
			setEdgeShineEnabled(getVal("bloom-edge-shine-enabled") !== "false");
			apply(getVal("bloom-time-format-24h"), setTimeFormat24h, readBool);
			apply(getVal("bloom-show-update-indicator"), setShowUpdateIndicator, readBool);
			apply(getVal("bloom-auto-update"), setAutoUpdate, readBool);
			apply(getVal("bloom-volume-edge-enabled"), setVolumeEdgeEnabled, readBool);
			apply(getVal("bloom-brightness-edge-enabled"), setBrightnessEdgeEnabled, readBool);
			apply(getVal("bloom-dock-enabled"), setDockEnabled, readBool);
			apply(getVal("bloom-dock-preview-enabled"), setDockPreviewEnabled, readBool);
			setDockShowBackgroundApps(getVal("bloom-dock-show-background-apps") !== "false");
			apply(getVal("bloom-dock-icon-only"), setDockIconOnly, readBool);
			apply(getVal("bloom-dock-separator-enabled"), setDockSeparatorEnabled, readBool);
			apply(getVal("bloom-start-icon"), setStartIcon, (v) => v);
			apply(getVal("bloom-dock-adaptive"), setDockAdaptive, readBool);
			apply(getVal("bloom-dock-win-number-enabled"), setDockWinNumberEnabled, readBool);
			apply(getVal("bloom-dock-extras-position"), setDockExtrasPosition, (v) => v);
			apply(getVal("bloom-dock-extras-drives"), setDockExtrasDrives, readBool);
			apply(getVal("bloom-dock-extras-recycle-bin"), setDockExtrasRecycleBin, readBool);
			apply(getVal("bloom-dock-task-view"), setDockTaskView, readBool);
			apply(getVal("bloom-dock-extras-hidden-drives"), setDockExtrasHiddenDrives, (v) => v);
			apply(getVal("bloom-dock-extras-folders"), setDockExtrasFolders, (v) => v);
			apply(getVal("bloom-dock-extras-custom-folders"), setDockExtrasCustomFolders, (v) => v);

			apply(getVal("bloom-temp-unit"), setTempUnitFahrenheit, (v) => v === "fahrenheit");
			apply(getVal("bloom-scale"), setScale, parseFloat);
			apply(getVal("bloom-low-battery-threshold"), setLowBatteryThreshold, parseInt);

			apply(getVal("bloom-notch-hide-desktop"), setNotchHideOnDesktop, readBool);
			apply(getVal("bloom-notch-peek-alerts"), setNotchPeekAlerts, (v) => v !== "false");
			apply(getVal("bloom-dock-hide-desktop"), setDockHideOnDesktop, readBool);
			apply(getVal("bloom-notch-mode"), setNotchMode, (v) => {
				if (v === "peek") {
					setNotchHideOnDesktop(true);
					setNotchPeekAlerts(true);
				}
				return v === "auto-hide" || v === "peek" ? "smart" : v;
			});
			apply(getVal("bloom-notch-edge-delay"), setNotchEdgeDelay, parseInt);
			apply(getVal("bloom-notch-corner-side"), setNotchCornerSide, (v) =>
				v === "right" ? "right" : "left"
			);
			apply(getVal("bloom-notch-monitor"), setNotchMonitor, (v) => v);
			apply(getVal("bloom-dock-mode"), setDockMode, (v) => {
				if (v === "peek") setDockHideOnDesktop(true);
				return v === "auto-hide" || v === "peek" ? "smart" : v;
			});
			apply(getVal("bloom-dock-edge-delay"), setDockEdgeDelay, parseInt);
			apply(getVal("bloom-dock-tray-button"), setDockTrayButton, (v) => v !== "false");
			apply(getVal("bloom-dock-show-desktop"), setDockShowDesktop, (v) => v !== "false");
			apply(getVal("bloom-dock-icon-size"), setDockIconSize, parseInt);
			apply(getVal("bloom-dock-tone"), setDockTone, parseInt);
			setDockTransparency(
				readTransparency(
					getVal("bloom-dock-transparency"),
					getVal("bloom-theme-opacity"),
					getVal("bloom-dock-opacity")
				)
			);
			setNotchTransparency(
				readTransparency(
					getVal("bloom-notch-transparency"),
					getVal("bloom-theme-opacity"),
					getVal("bloom-notch-opacity")
				)
			);
			apply(getVal("bloom-overlay-transparency"), setOverlayTransparency, (v) => {
				const n = parseInt(v);
				return Number.isFinite(n) ? n : DEFAULT_OVERLAY_TRANSPARENCY;
			});
			apply(getVal("bloom-share-download-minutes"), setShareDownloadMinutes, (v) => parseInt(v) || 10);
			apply(getVal("bloom-game-mode-hotkey"), setGameModeHotkey, (v) => v || "Ctrl+Alt+N");
			apply(getVal("bloom-game-mode-enabled"), setGameModeEnabled, (v) => v !== "false");
			apply(getVal("bloom-game-mode-saver"), setGameSaver, (v) => v === "true");
			apply(getVal("bloom-game-mode-sound"), setGameSound, (v) => v !== "false");
			apply(getVal("bloom-game-mode-games"), setGameModeGames, (v) => v || "[]");
			apply(getVal("bloom-game-mode"), setGameModeStyle, (v) => (v === "always" ? "always" : "hover"));

			const savedCity = getVal("bloom-weather-city");
			if (savedCity) setCityName(savedCity);

			const savedLanguage = normalizeLanguageSetting(getVal("bloom-language"));
			setLanguage(savedLanguage);
			setLocale(resolveLanguage(savedLanguage));

			apply(getVal("bloom-theme-mode"), setThemeMode, (v) => v);
			apply(getVal("bloom-theme-color"), setThemeColor, (v) => v);
			apply(getVal("bloom-theme-opacity"), setThemeOpacity, parseFloat);
			apply(getVal("bloom-theme-saturation"), setThemeSaturation, parseFloat);
			apply(getVal("bloom-theme-brightness"), setThemeBrightness, parseFloat);

			const widgetsVal = getVal("bloom-status-widgets");
			if (widgetsVal) {
				try {
					const parsed = JSON.parse(widgetsVal);
					if (parsed && Array.isArray(parsed.left) && Array.isArray(parsed.right)) {
						setStatusWidgets(parsed);
					}
				} catch {}
			}
		} catch (e) {
			console.error("Failed to load settings:", e);
		}
		// Also reveal the controls on failure, so a load error cannot trap the
		// user behind the opening indicator. A stale-mirror reload returns above.
		setIsLoaded(true);
	}, []);

	// The file write is authoritative. Serialize controls that change several
	// settings, and update the local mirror only after the backend confirms the
	// write. A failed save reloads the page from persisted values and leaves a
	// visible error instead of keeping an optimistic control value on screen.
	const saveSetting = (key: string, value: string | null): Promise<boolean> => {
		localEditAt.current[key] = Date.now();
		const operation = saveQueue.current.then(async () => {
			if (saveFailed.current) return false;
			try {
				await invoke<void>("save_setting", { key, value });
			} catch (error) {
				console.error(`Failed to save ${key}:`, error);
				saveFailed.current = true;
				sessionStorage.setItem("bloom-settings-save-error", "true");
				sessionStorage.setItem("bloom-settings-save-error-detail", String(error));
				setSaveErrorDetail(String(error));
				setSaveError(true);
				window.setTimeout(() => window.location.reload(), 0);
				return false;
			}
			try {
				if (value === null) localStorage.removeItem(key);
				else localStorage.setItem(key, value);
				sessionStorage.removeItem("bloom-settings-save-error");
				sessionStorage.removeItem("bloom-settings-save-error-detail");
			} catch (error) {
				// The file is saved; a mirror failure must not be reported as a failed write.
				console.warn("Settings mirror update failed:", error);
			}
			setSaveError(false);
			return true;
		});
		saveQueue.current = operation.then(() => {});
		return operation;
	};

	// Coordinates only need the backend settings file. Keep them out of the
	// browser's localStorage mirror while preserving the same queued/error path.
	const saveLocation = (
		key: "bloom-weather-lat" | "bloom-weather-lon",
		value: string | null
	): Promise<boolean> => {
		const operation = saveQueue.current.then(async () => {
			if (saveFailed.current) return false;
			try {
				await invoke<void>("save_setting", { key, value });
			} catch (error) {
				console.error(`Failed to save ${key}:`, error);
				saveFailed.current = true;
				sessionStorage.setItem("bloom-settings-save-error", "true");
				sessionStorage.setItem("bloom-settings-save-error-detail", String(error));
				setSaveErrorDetail(String(error));
				setSaveError(true);
				window.setTimeout(() => window.location.reload(), 0);
				return false;
			}
			try {
				localStorage.removeItem(key);
				sessionStorage.removeItem("bloom-settings-save-error");
				sessionStorage.removeItem("bloom-settings-save-error-detail");
			} catch (error) {
				console.warn("Settings mirror cleanup failed:", error);
			}
			setSaveError(false);
			return true;
		});
		saveQueue.current = operation.then(() => {});
		return operation;
	};

	const dismissSaveError = () => {
		sessionStorage.removeItem("bloom-settings-save-error");
		sessionStorage.removeItem("bloom-settings-save-error-detail");
		setSaveErrorDetail("");
		setSaveError(false);
	};

	// ── Initialize on mount ──
	useEffect(() => {
		loadAllSettings();

		isEnabled()
			.then(setAutostart)
			.catch(() => {});

		// A build with its own product name (a local test build, say) shows it
		// beside the version so it can't be mistaken for the official app.
		Promise.all([getVersion(), getName().catch(() => "Alice")])
			.then(([ver, name]) => {
				const version = ver || "1.0.0";
				setAppVersion(name && name.toLowerCase() !== "alice" ? `${version} (${name})` : version);
			})
			.catch(() => setAppVersion("1.0.0"));

		checkForUpdates(false);
	}, []);

	// ── Sync settings from other windows ──
	useSettingsSync(ignoreOwnEchoes(localEditAt, {
		"bloom-agent-alerts-enabled": setAgentAlertsEnabled,
		"bloom-dock-mode": (v: unknown) => {
			if (v === "peek") setDockHideOnDesktop(true);
			setDockMode(v === "auto-hide" || v === "peek" ? "smart" : String(v));
		},
		"bloom-dock-hide-desktop": (v: unknown) => setDockHideOnDesktop(String(v) === "true"),
		"bloom-notch-hide-desktop": (v: unknown) => setNotchHideOnDesktop(String(v) === "true"),
		"bloom-notch-peek-alerts": (v: unknown) => setNotchPeekAlerts(String(v) !== "false"),
		"bloom-dock-edge-delay": setDockEdgeDelay,
		"bloom-dock-tray-button": (v: unknown) => setDockTrayButton(String(v) !== "false"),
		"bloom-dock-show-desktop": (v: unknown) => setDockShowDesktop(String(v) !== "false"),
		"bloom-dock-icon-size": (v: unknown) => setDockIconSize(parseInt(String(v)) || 28),
		"bloom-dock-tone": (v: unknown) => setDockTone(parseInt(String(v)) || 0),
		"bloom-dock-transparency": (v: unknown) => {
			const n = parseInt(String(v));
			if (Number.isFinite(n)) setDockTransparency(n);
		},
		"bloom-notch-transparency": (v: unknown) => {
			const n = parseInt(String(v));
			if (Number.isFinite(n)) setNotchTransparency(n);
		},
		"bloom-overlay-transparency": (v: unknown) => {
			const n = parseInt(String(v));
			if (Number.isFinite(n)) setOverlayTransparency(n);
		},
		"bloom-share-download-minutes": (v: unknown) => setShareDownloadMinutes(parseInt(String(v)) || 10),
		"bloom-game-mode-hotkey": (v: unknown) => setGameModeHotkey(String(v || "Ctrl+Alt+N")),
		"bloom-game-mode-enabled": (v: unknown) => setGameModeEnabled(String(v) !== "false"),
		"bloom-game-mode-saver": (v: unknown) => setGameSaver(String(v) === "true"),
		"bloom-game-mode-sound": (v: unknown) => setGameSound(String(v) !== "false"),
		"bloom-game-mode-games": (v: unknown) => setGameModeGames(String(v || "[]")),
		"bloom-game-mode": (v: unknown) => setGameModeStyle(String(v) === "always" ? "always" : "hover"),
		"bloom-notch-mode": (v: unknown) => {
			if (v === "peek") {
				setNotchHideOnDesktop(true);
				setNotchPeekAlerts(true);
			}
			setNotchMode(v === "auto-hide" || v === "peek" ? "smart" : String(v));
		},
		"bloom-notch-edge-delay": setNotchEdgeDelay,
		"bloom-notch-corner-side": (v: unknown) => setNotchCornerSide(String(v) === "right" ? "right" : "left"),
		"bloom-notch-monitor": (v: unknown) => setNotchMonitor(String(v ?? "")),
		"bloom-dock-enabled": setDockEnabled,
		"bloom-dock-icon-only": setDockIconOnly,
		"bloom-dock-separator-enabled": setDockSeparatorEnabled,
		"bloom-start-icon": setStartIcon,
		"bloom-dock-preview-enabled": setDockPreviewEnabled,
		"bloom-dock-show-background-apps": { set: setDockShowBackgroundApps, defaultValue: true },
		"bloom-dock-adaptive": setDockAdaptive,
		"bloom-dock-win-number-enabled": setDockWinNumberEnabled,
		"bloom-dock-extras-position": setDockExtrasPosition,
		"bloom-dock-extras-drives": setDockExtrasDrives,
		"bloom-dock-extras-recycle-bin": setDockExtrasRecycleBin,
		"bloom-dock-task-view": setDockTaskView,
		"bloom-dock-extras-hidden-drives": setDockExtrasHiddenDrives,
		"bloom-dock-extras-folders": setDockExtrasFolders,
		"bloom-dock-extras-custom-folders": setDockExtrasCustomFolders,
		"bloom-weather-enabled": setWeatherEnabled,
		"bloom-calendar-enabled": setCalendarEnabled,
		"bloom-calendar-monday-first": setCalendarMondayFirst,
		"bloom-notch-command-center-enabled": setControlsPanelEnabled,
		"bloom-notch-devices-enabled": setDevicesPanelEnabled,
		"bloom-timer-sound-enabled": setTimerSoundEnabled,
		"bloom-music-mode-enabled": setMusicModeEnabled,
		"bloom-notch-remember-panel": setNotchRememberPanel,
		"bloom-notch-default-panel": (v: unknown) => setNotchDefaultPanel(asPanelChoice(v)),
		"bloom-music-compact-notch": setMusicCompactNotch,
		"bloom-media-ambience-enabled": setMediaAmbienceEnabled,
		"bloom-media-compact-glow-enabled": setMediaCompactGlowEnabled,
		"bloom-media-layout": setMediaLayout,
		"bloom-corners-enabled": setCornersEnabled,
		"bloom-edge-shine-enabled": setEdgeShineEnabled,
		"bloom-show-update-indicator": setShowUpdateIndicator,
		"bloom-time-format-24h": setTimeFormat24h,
		"bloom-low-battery-threshold": setLowBatteryThreshold,
		"bloom-scale": setScale,
		"bloom-temp-unit": (v) => setTempUnitFahrenheit(v === "fahrenheit"),
		"bloom-auto-update": setAutoUpdate,
		"bloom-volume-overlay-enabled": setVolumeOverlayEnabled,
		"bloom-volume-edge-enabled": setVolumeEdgeEnabled,
		"bloom-brightness-overlay-enabled": setBrightnessOverlayEnabled,
		"bloom-brightness-edge-enabled": setBrightnessEdgeEnabled,
		"bloom-theme-mode": setThemeMode,
		"bloom-theme-color": setThemeColor,
		"bloom-theme-opacity": setThemeOpacity,
		"bloom-theme-saturation": setThemeSaturation,
		"bloom-theme-brightness": setThemeBrightness,
		"bloom-weather-city": (v) => setCityName(v || ""),
		"bloom-language": {
			set: (v) => {
				const next = normalizeLanguageSetting(v);
				setLanguage(next);
				setLocale(resolveLanguage(next));
			},
			defaultValue: "system"
		}
	}));

	// ── Listen for system accent changes (adaptive theme) ──
	useEffect(() => {
		const unlisten = listen<string>("system-accent-changed", (event) => {
			const mode = localStorage.getItem("bloom-theme-mode") || "dark";
			if (mode === "adaptive") {
				try {
					const hsl = hexToHsl(event.payload);
					setThemeSaturation(hsl.s / 100);
					setThemeBrightness(hsl.l / 100);
				} catch (e) {
					console.error("Failed to parse system accent color change HSL:", e);
				}
			}
		});
		return () => {
			unlisten.then((fn) => fn());
		};
	}, []);

	// ── City search debounce ──
	useEffect(() => {
		if (cityName.trim().length < 2) {
			setCitySearchResults([]);
			setShowCityDropdown(false);
			return;
		}

		const timeout = setTimeout(async () => {
			try {
				const res = await fetch(
					`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(cityName)}&count=5&language=${getLocale()}&format=json`
				);
				const data = await res.json();
				if (data.results && data.results.length > 0) {
					setCitySearchResults(
						data.results.map((r: any) => ({
							name: r.name,
							country: r.country || "",
							latitude: r.latitude,
							longitude: r.longitude
						}))
					);
					setShowCityDropdown(true);
				} else {
					setCitySearchResults([]);
				}
			} catch {
				setCitySearchResults([]);
			}
		}, 300);

		return () => clearTimeout(timeout);
	}, [cityName]);

	// ── Update checker ──
	const checkForUpdates = async (manual = true) => {
		setUpdateStatus("checking");
		try {
			const result = await invoke<UpdateCheckResult>("check_for_updates", { force: manual });
			if (result.available) {
				setUpdateStatus("available");
				setUpdateVersion(result.version ?? "");
			} else {
				setUpdateStatus("uptodate");
			}
		} catch (e) {
			console.error("Updater error:", e);
			setUpdateStatus("error");
		}
	};

	const installUpdate = async () => {
		try {
			setUpdateStatus("downloading");
			await invoke("install_update");
			setUpdateStatus("idle");
		} catch (e) {
			console.error(e);
			setUpdateStatus("error");
		}
	};

	// Reflect install progress triggered from any window (including auto-update).
	useEffect(() => {
		const unlisten = listen<{ status: string; progress?: number }>(
			"auto-update-status",
			(event) => {
				switch (event.payload.status) {
					case "downloading":
						setUpdateStatus("downloading");
						break;
					case "installing":
						setUpdateStatus("installing");
						break;
					case "done":
						setUpdateStatus((prev) =>
							prev === "downloading" || prev === "installing" ? "idle" : prev
						);
						break;
				}
			}
		);
		return () => {
			unlisten.then((fn) => fn());
		};
	}, []);

	// ── Autostart ──
	const toggleAutostart = async () => {
		try {
			const currentlyEnabled = await isEnabled();
			if (currentlyEnabled) {
				await disable();
				setAutostart(false);
			} else {
				await enable();
				setAutostart(true);
			}
		} catch (err) {}
	};

	// ── Simple boolean toggles ──
	const toggleWeather = () => {
		const next = !weatherEnabled;
		setWeatherEnabled(next);
		saveSetting("bloom-weather-enabled", String(next));
	};

	// The notch needs at least one panel, so the last one on can't be turned off.
	const enabledPanelCount =
		Number(calendarEnabled) + Number(controlsPanelEnabled) + Number(devicesPanelEnabled);

	const toggleCalendarMondayFirst = () => {
		const next = !calendarMondayFirst;
		setCalendarMondayFirst(next);
		saveSetting("bloom-calendar-monday-first", String(next));
	};

	const toggleCalendar = () => {
		const next = !calendarEnabled;
		if (!next && enabledPanelCount <= 1) return;
		setCalendarEnabled(next);
		saveSetting("bloom-calendar-enabled", String(next));
	};

	const toggleControlsPanel = () => {
		const next = !controlsPanelEnabled;
		if (!next && enabledPanelCount <= 1) return;
		setControlsPanelEnabled(next);
		saveSetting("bloom-notch-command-center-enabled", String(next));
	};

	const toggleDevicesPanel = () => {
		const next = !devicesPanelEnabled;
		if (!next && enabledPanelCount <= 1) return;
		setDevicesPanelEnabled(next);
		saveSetting("bloom-notch-devices-enabled", String(next));
	};

	const toggleTimerSound = () => {
		const next = !timerSoundEnabled;
		setTimerSoundEnabled(next);
		saveSetting("bloom-timer-sound-enabled", String(next));
	};

	const toggleMusicMode = () => {
		const next = !musicModeEnabled;
		setMusicModeEnabled(next);
		saveSetting("bloom-music-mode-enabled", String(next));
	};

	const toggleNotchRememberPanel = () => {
		const next = !notchRememberPanel;
		setNotchRememberPanel(next);
		saveSetting("bloom-notch-remember-panel", String(next));
	};

	const changeNotchDefaultPanel = (panel: NotchPanelChoice) => {
		setNotchDefaultPanel(panel);
		saveSetting("bloom-notch-default-panel", panel);
	};

	// Settings > General: what the notch opens with, either the panel last
	// left open or always the same one.
	const setNotchOpeningPanel = (choice: "last" | NotchPanelChoice) => {
		const remember = choice === "last";
		if (remember !== notchRememberPanel) {
			setNotchRememberPanel(remember);
			saveSetting("bloom-notch-remember-panel", String(remember));
		}
		if (!remember) changeNotchDefaultPanel(choice);
	};

	const toggleMusicCompactNotch = () => {
		const next = !musicCompactNotch;
		setMusicCompactNotch(next);
		saveSetting("bloom-music-compact-notch", String(next));
	};

	const toggleShelfPersist = () => {
		const next = !shelfPersist;
		setShelfPersist(next);
		saveSetting("bloom-shelf-persist", String(next));
	};

	const toggleMediaLayout = (layout: "classic" | "compact") => {
		setMediaLayout(layout);
		saveSetting("bloom-media-layout", layout);
	};

	const toggleVolumeOverlay = () => {
		const next = !volumeOverlayEnabled;
		setVolumeOverlayEnabled(next);
		saveSetting("bloom-volume-overlay-enabled", String(next));
	};

	const toggleVolumeEdge = () => {
		const next = !volumeEdgeEnabled;
		setVolumeEdgeEnabled(next);
		saveSetting("bloom-volume-edge-enabled", String(next));
	};

	const toggleBrightnessOverlay = () => {
		const next = !brightnessOverlayEnabled;
		setBrightnessOverlayEnabled(next);
		saveSetting("bloom-brightness-overlay-enabled", String(next));
	};

	const toggleBrightnessEdge = () => {
		const next = !brightnessEdgeEnabled;
		setBrightnessEdgeEnabled(next);
		saveSetting("bloom-brightness-edge-enabled", String(next));
	};

	const toggleAmbience = () => {
		const next = !mediaAmbienceEnabled;
		setMediaAmbienceEnabled(next);
		saveSetting("bloom-media-ambience-enabled", String(next));
	};

	const toggleCompactGlow = () => {
		const next = !mediaCompactGlowEnabled;
		setMediaCompactGlowEnabled(next);
		saveSetting("bloom-media-compact-glow-enabled", String(next));
	};

	const toggleEdgeShine = () => {
		const next = !edgeShineEnabled;
		setEdgeShineEnabled(next);
		saveSetting("bloom-edge-shine-enabled", String(next));
	};
	const toggleCorners = () => {
		const next = !cornersEnabled;
		setCornersEnabled(next);
		saveSetting("bloom-corners-enabled", String(next));
	};

	const toggleUpdateIndicator = () => {
		const next = !showUpdateIndicator;
		setShowUpdateIndicator(next);
		saveSetting("bloom-show-update-indicator", String(next));
	};

	const toggleTimeFormat24h = () => {
		const next = !timeFormat24h;
		setTimeFormat24h(next);
		saveSetting("bloom-time-format-24h", String(next));
	};

	const toggleTempUnit = () => {
		const next = !tempUnitFahrenheit;
		setTempUnitFahrenheit(next);
		saveSetting("bloom-temp-unit", next ? "fahrenheit" : "celsius");
	};

	const toggleDock = () => {
		const next = !dockEnabled;
		setDockEnabled(next);
		saveSetting("bloom-dock-enabled", String(next));
	};

	const toggleDockPreview = () => {
		const next = !dockPreviewEnabled;
		setDockPreviewEnabled(next);
		saveSetting("bloom-dock-preview-enabled", String(next));
	};

	const toggleDockShowBackgroundApps = () => {
		const next = !dockShowBackgroundApps;
		setDockShowBackgroundApps(next);
		saveSetting("bloom-dock-show-background-apps", String(next));
	};

	const toggleDockIconOnly = () => {
		const next = !dockIconOnly;
		setDockIconOnly(next);
		saveSetting("bloom-dock-icon-only", String(next));
	};

	const toggleDockSeparator = () => {
		const next = !dockSeparatorEnabled;
		setDockSeparatorEnabled(next);
		saveSetting("bloom-dock-separator-enabled", String(next));
	};

	const handleStartIconChange = (icon: string) => {
		setStartIcon(icon);
		saveSetting("bloom-start-icon", icon);
	};

	const toggleDockAdaptive = () => {
		const next = !dockAdaptive;
		setDockAdaptive(next);
		saveSetting("bloom-dock-adaptive", String(next));
	};

	const toggleDockWinNumber = () => {
		const next = !dockWinNumberEnabled;
		setDockWinNumberEnabled(next);
		saveSetting("bloom-dock-win-number-enabled", String(next));
	};

	const handleDockExtrasPositionChange = (position: string) => {
		setDockExtrasPosition(position);
		saveSetting("bloom-dock-extras-position", position);
	};

	const toggleDockExtrasDrives = () => {
		const next = !dockExtrasDrives;
		setDockExtrasDrives(next);
		saveSetting("bloom-dock-extras-drives", String(next));
	};

	const toggleDockExtrasDrive = (letter: string) => {
		const next = toggleHiddenDrive(dockExtrasHiddenDrives, letter);
		setDockExtrasHiddenDrives(next);
		saveSetting("bloom-dock-extras-hidden-drives", next);
	};

	const toggleDockExtrasRecycleBin = () => {
		const next = !dockExtrasRecycleBin;
		setDockExtrasRecycleBin(next);
		saveSetting("bloom-dock-extras-recycle-bin", String(next));
	};

	const toggleDockTaskView = () => {
		const next = !dockTaskView;
		setDockTaskView(next);
		saveSetting("bloom-dock-task-view", String(next));
	};

	const toggleDockExtraFolder = (id: string) => {
		const next = toggleEnabledFolder(dockExtrasFolders, id);
		setDockExtrasFolders(next);
		saveSetting("bloom-dock-extras-folders", next);
	};

	const handleAddDockExtraFolder = async () => {
		try {
			const { open: openDialog } = await import("@tauri-apps/plugin-dialog");
			const selected = await openDialog({
				title: t("ui.useSettings.addAFolderToTheDock"),
				directory: true,
				multiple: false
			});
			if (typeof selected === "string") {
				const next = addCustomFolder(dockExtrasCustomFolders, selected);
				setDockExtrasCustomFolders(next);
				saveSetting("bloom-dock-extras-custom-folders", next);
			}
		} catch (e) {
			console.error("Folder picker failed:", e);
		}
	};

	const handleRemoveDockExtraFolder = (path: string) => {
		const next = removeCustomFolder(dockExtrasCustomFolders, path);
		setDockExtrasCustomFolders(next);
		saveSetting("bloom-dock-extras-custom-folders", next);
	};

	const toggleAutoUpdate = () => {
		const next = !autoUpdate;
		setAutoUpdate(next);
		saveSetting("bloom-auto-update", String(next));
	};

	const handleLanguageChange = (code: string) => {
		const next = normalizeLanguageSetting(code);
		setLanguage(next);
		setLocale(resolveLanguage(next));
		saveSetting("bloom-language", next);
	};

	// ── Value setters ──
	const setDockModeValue = (newMode: string) => {
		setDockMode(newMode);
		saveSetting("bloom-dock-mode", newMode);
	};

	const setNotchModeValue = (newMode: string) => {
		setNotchMode(newMode);
		saveSetting("bloom-notch-mode", newMode);
	};

	const toggleNotchHideOnDesktop = () => {
		const next = !notchHideOnDesktop;
		setNotchHideOnDesktop(next);
		saveSetting("bloom-notch-hide-desktop", String(next));
	};

	const toggleNotchPeekAlerts = () => {
		const next = !notchPeekAlerts;
		setNotchPeekAlerts(next);
		saveSetting("bloom-notch-peek-alerts", String(next));
	};

	const toggleDockHideOnDesktop = () => {
		const next = !dockHideOnDesktop;
		setDockHideOnDesktop(next);
		saveSetting("bloom-dock-hide-desktop", String(next));
	};

	const toggleDockTrayButton = () => {
		const next = !dockTrayButton;
		setDockTrayButton(next);
		saveSetting("bloom-dock-tray-button", String(next));
	};

	const handleDockIconSizeChange = (val: number) => {
		setDockIconSize(val);
		saveSetting("bloom-dock-icon-size", val.toString());
	};

	const toggleDockShowDesktop = () => {
		const next = !dockShowDesktop;
		setDockShowDesktop(next);
		saveSetting("bloom-dock-show-desktop", String(next));
	};

	const handleDockToneChange = (val: number) => {
		setDockTone(val);
		saveSetting("bloom-dock-tone", val.toString());
	};

	const handleShareDownloadMinutesChange = (val: number) => {
		setShareDownloadMinutes(val);
		saveSetting("bloom-share-download-minutes", val.toString());
	};

	const handleNotchTransparencyChange = (val: number) => {
		setNotchTransparency(val);
		saveSetting("bloom-notch-transparency", val.toString());
	};

	const handleOverlayTransparencyChange = (val: number) => {
		setOverlayTransparency(val);
		saveSetting("bloom-overlay-transparency", val.toString());
	};

	const handleDockTransparencyChange = (val: number) => {
		setDockTransparency(val);
		saveSetting("bloom-dock-transparency", val.toString());
	};

	const handleDockEdgeDelayChange = (val: number) => {
		setDockEdgeDelay(val);
		saveSetting("bloom-dock-edge-delay", val.toString());
	};

	const changeNotchCornerSide = (side: "left" | "right") => {
		setNotchCornerSide(side);
		saveSetting("bloom-notch-corner-side", side);
	};

	const changeNotchMonitor = (id: string) => {
		setNotchMonitor(id);
		saveSetting("bloom-notch-monitor", id);
	};

	const handleNotchEdgeDelayChange = (val: number) => {
		setNotchEdgeDelay(val);
		saveSetting("bloom-notch-edge-delay", val.toString());
	};

	const handleThresholdChange = (val: number) => {
		setLowBatteryThreshold(val);
		saveSetting("bloom-low-battery-threshold", val.toString());
	};

	const handleScaleChange = (val: number) => {
		setScale(val);
		saveSetting("bloom-scale", val.toString());
	};

	const handleWidgetsChange = (config: WidgetConfig) => {
		setStatusWidgets(config);
		saveSetting("bloom-status-widgets", JSON.stringify(config));
	};

	// ── Theme handlers ──
	const handleThemeModeChange = async (mode: string) => {
		setThemeMode(mode);
		saveSetting("bloom-theme-mode", mode);

		if (mode === "adaptive") {
			try {
				const accentHex = await invoke<string>("get_system_accent_color");
				const hsl = hexToHsl(accentHex);
				setThemeSaturation(hsl.s / 100);
				saveSetting("bloom-theme-saturation", String(hsl.s / 100));
				setThemeBrightness(hsl.l / 100);
				saveSetting("bloom-theme-brightness", String(hsl.l / 100));
			} catch (e) {
				console.error("Failed to parse adaptive accent HSL:", e);
			}
		}
	};

	const handleThemeColorChange = (color: string) => {
		setThemeColor(color);
		saveSetting("bloom-theme-color", color);

		try {
			const hsl = hexToHsl(color);
			setThemeSaturation(hsl.s / 100);
			saveSetting("bloom-theme-saturation", String(hsl.s / 100));
			setThemeBrightness(hsl.l / 100);
			saveSetting("bloom-theme-brightness", String(hsl.l / 100));
		} catch (e) {
			console.error("Failed to parse custom color HSL:", e);
		}
	};

	const handleOpacityChange = (value: number) => {
		setThemeOpacity(value);
		saveSetting("bloom-theme-opacity", String(value));
	};

	const handleSaturationChange = (value: number) => {
		setThemeSaturation(value);
		saveSetting("bloom-theme-saturation", String(value));
	};

	const handleBrightnessChange = (value: number) => {
		setThemeBrightness(value);
		saveSetting("bloom-theme-brightness", String(value));
	};

	// ── City search ──
	const selectCity = async (city: {
		name: string;
		country: string;
		latitude: number;
		longitude: number;
	}) => {
		setCityName(city.name);
		setShowCityDropdown(false);
		setCitySearchResults([]);
		const saved =
			(await saveLocation("bloom-weather-lat", city.latitude.toString())) &&
			(await saveLocation("bloom-weather-lon", city.longitude.toString())) &&
			(await saveSetting("bloom-weather-city", city.name));
		if (saved) emit("weather-refresh", { lat: city.latitude, lon: city.longitude });
	};

	const handleCityClear = async () => {
		setCityName("");
		setShowCityDropdown(false);
		setCitySearchResults([]);
		const saved =
			(await saveLocation("bloom-weather-lat", null)) &&
			(await saveLocation("bloom-weather-lon", null)) &&
			(await saveSetting("bloom-weather-city", null));
		if (saved) emit("weather-refresh", true);
	};

	// ── Reset to defaults ──
	const resetToDefaults = async () => {
		try {
			const { ask } = await import("@tauri-apps/plugin-dialog");
			const confirmed = await ask(t("settings.dialogs.resetBody"), {
				title: t("settings.dialogs.resetTitle"),
				kind: "warning",
				okLabel: t("settings.dialogs.resetConfirm"),
				cancelLabel: t("common.cancel")
			});
			if (!confirmed) return;

			await invoke("reset_settings");

			// settings.json is cleared, but every window also caches bloom keys
			// in localStorage; drop them so the restart can't resurrect values.
			// The first-run/version sentinels are lifecycle markers, not
			// preferences — keeping them avoids replaying the splash, which
			// would also re-trigger the first-run autostart enable.
			const keep = new Set(["bloom-first-run", "bloom-app-version"]);
			for (const key of Object.keys(localStorage)) {
				if (key.startsWith("bloom-") && !keep.has(key)) localStorage.removeItem(key);
			}

			await invoke("restart_bloom").catch(console.error);
		} catch (e) {
			console.error("Reset failed:", e);
		}
	};

	// ── Export / Import ──
	// The backend opens the native dialog and owns the file path, so these
	// cannot be used to read or write arbitrary files from a webview.
	const handleExportSettings = async () => {
		setExportStatus("exporting");
		try {
			const filePath = await invoke<string | null>("export_settings_to_file");
			if (filePath) {
				setExportStatus("success");
				setTimeout(() => setExportStatus("idle"), 2000);
			} else {
				setExportStatus("idle");
			}
		} catch (e) {
			console.error("Export failed:", e);
			setExportStatus("error");
			setTimeout(() => setExportStatus("idle"), 3000);
		}
	};

	const handleImportSettings = async () => {
		setImportStatus("importing");
		try {
			const filePath = await invoke<string | null>("import_settings_from_file");
			if (filePath) {
				await loadAllSettings();
				setImportStatus("success");
				setTimeout(() => setImportStatus("idle"), 2000);
			} else {
				setImportStatus("idle");
			}
		} catch (e) {
			console.error("Import failed:", e);
			setImportStatus("error");
			setTimeout(() => setImportStatus("idle"), 3000);
		}
	};

	return {
		agentAlertsEnabled,
		toggleAgentAlerts: () => { void saveSetting("bloom-agent-alerts-enabled", String(!agentAlertsEnabled)); },
		isLoaded,
		flushPendingSaves,
		saveError,
		saveErrorDetail,
		dismissSaveError,
		// System
		autostart,
		toggleAutostart,
		language,
		handleLanguageChange,
		autoUpdate,
		toggleAutoUpdate,
		lowBatteryThreshold,
		handleThresholdChange,
		timeFormat24h,
		toggleTimeFormat24h,
		showUpdateIndicator,
		toggleUpdateIndicator,
		scale,
		handleScaleChange,
		cornersEnabled,
		toggleCorners,
		edgeShineEnabled,
		toggleEdgeShine,

		// Theme
		themeMode,
		handleThemeModeChange,
		themeColor,
		handleThemeColorChange,
		themeOpacity,
		handleOpacityChange,
		themeSaturation,
		handleSaturationChange,
		themeBrightness,
		handleBrightnessChange,

		// Notch
		notchMode,
		setNotchModeValue,
		notchHideOnDesktop,
		toggleNotchHideOnDesktop,
		notchPeekAlerts,
		toggleNotchPeekAlerts,
		dockHideOnDesktop,
		toggleDockHideOnDesktop,
		notchEdgeDelay,
		handleNotchEdgeDelayChange,
		notchCornerSide,
		changeNotchCornerSide,
		notchMonitor,
		changeNotchMonitor,
		calendarMondayFirst,
		toggleCalendarMondayFirst,
		calendarEnabled,
		toggleCalendar,
		controlsPanelEnabled,
		toggleControlsPanel,
		devicesPanelEnabled,
		toggleDevicesPanel,
		enabledPanelCount,
		timerSoundEnabled,
		toggleTimerSound,
		musicModeEnabled,
		toggleMusicMode,
		notchRememberPanel,
		toggleNotchRememberPanel,
		notchDefaultPanel,
		changeNotchDefaultPanel,
		setNotchOpeningPanel,
		musicCompactNotch,
		toggleMusicCompactNotch,
		shelfPersist,
		toggleShelfPersist,
		mediaLayout,
		toggleMediaLayout,
		mediaAmbienceEnabled,
		toggleAmbience,
		mediaCompactGlowEnabled,
		toggleCompactGlow,

		// Weather
		weatherEnabled,
		toggleWeather,
		tempUnitFahrenheit,
		toggleTempUnit,
		cityName,
		setCityName,
		citySearchResults,
		showCityDropdown,
		setShowCityDropdown,
		selectCity,
		handleCityClear,

		// Widgets
		statusWidgets,
		handleWidgetsChange,

		// Dock
		dockEnabled,
		toggleDock,
		dockMode,
		setDockModeValue,
		dockEdgeDelay,
		handleDockEdgeDelayChange,
		dockTrayButton,
		toggleDockTrayButton,
		dockShowDesktop,
		toggleDockShowDesktop,
		dockIconSize,
		handleDockIconSizeChange,
		dockTone,
		handleDockToneChange,
		dockTransparency,
		handleDockTransparencyChange,
		notchTransparency,
		overlayTransparency,
		handleOverlayTransparencyChange,
		handleNotchTransparencyChange,
		shareDownloadMinutes,
		handleShareDownloadMinutesChange,
		gameModeStyle,
		gameModeHotkey,
		changeGameModeHotkey,
		gameModeEnabled,
		toggleGameModeEnabled,
		gameSaver,
		toggleGameSaver,
		gameSound,
		toggleGameSound,
		gameModeGames,
		changeGameModeGames,
		changeGameModeStyle,
		dockPreviewEnabled,
		toggleDockPreview,
		dockShowBackgroundApps,
		toggleDockShowBackgroundApps,
		dockIconOnly,
		toggleDockIconOnly,
		dockSeparatorEnabled,
		toggleDockSeparator,
		startIcon,
		handleStartIconChange,
		dockAdaptive,
		toggleDockAdaptive,
		dockWinNumberEnabled,
		toggleDockWinNumber,
		dockExtrasPosition,
		handleDockExtrasPositionChange,
		dockExtrasDrives,
		toggleDockExtrasDrives,
		dockExtrasHiddenDrives,
		toggleDockExtrasDrive,
		dockExtrasRecycleBin,
		toggleDockExtrasRecycleBin,
		dockTaskView,
		toggleDockTaskView,
		dockExtrasFolders,
		toggleDockExtraFolder,
		dockExtrasCustomFolders,
		handleAddDockExtraFolder,
		handleRemoveDockExtraFolder,

		// Overlays
		volumeOverlayEnabled,
		toggleVolumeOverlay,
		volumeEdgeEnabled,
		toggleVolumeEdge,
		brightnessOverlayEnabled,
		toggleBrightnessOverlay,
		brightnessEdgeEnabled,
		toggleBrightnessEdge,

		// Updates
		updateStatus,
		updateVersion,
		appVersion,
		checkForUpdates,
		installUpdate,

		// Import / Export
		exportStatus,
		importStatus,
		handleExportSettings,
		handleImportSettings,

		// Utilities
		restartBloom: () => invoke("restart_bloom"),
		resetToDefaults,
		quitBloom: () => invoke("quit_bloom")
	};
}

type SyncHandler = ((value: any) => void) | { set: (value: any) => void; defaultValue: unknown };

/** Drop "settings-changed" echoes of this window's own recent saves. */
function ignoreOwnEchoes(
	localEditAt: { current: Record<string, number> },
	handlers: Record<string, SyncHandler>
): Record<string, SyncHandler> {
	const recent = (key: string) => Date.now() - (localEditAt.current[key] ?? 0) < 1500;
	const out: Record<string, SyncHandler> = {};
	for (const [key, handler] of Object.entries(handlers)) {
		if (typeof handler === "function") {
			out[key] = (value: any) => {
				if (!recent(key)) handler(value);
			};
		} else {
			out[key] = {
				set: (value: any) => {
					if (!recent(key)) handler.set(value);
				},
				defaultValue: handler.defaultValue
			};
		}
	}
	return out;
}
