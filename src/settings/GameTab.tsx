import { t, useTranslation } from "../i18n";
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Gamepad2, Keyboard, RotateCcw, Leaf, Rocket, Plus, X, Volume2 } from "lucide-react";
import { SettingRow } from "./SettingRow";

const DEFAULT_HOTKEY = "Ctrl+Alt+N";

interface GameTabProps {
	gameModeStyle: "always" | "hover";
	changeGameModeStyle: (style: "always" | "hover") => void;
	gameModeHotkey: string;
	changeGameModeHotkey: (hotkey: string) => Promise<string | null>;
	gameModeEnabled: boolean;
	toggleGameModeEnabled: () => void;
	gameSaver: boolean;
	toggleGameSaver: () => void;
	gameSound: boolean;
	toggleGameSound: () => void;
	gameModeGames: string;
	changeGameModeGames: (json: string) => void;
}

interface GameEntry {
	name: string;
	exe: string;
	/** The executable's full path, for its icon. */
	path?: string;
}

interface OpenApp {
	name: string;
	path: string;
}

function parseGames(json: string): GameEntry[] {
	try {
		const list = JSON.parse(json);
		return Array.isArray(list)
			? list.filter((g) => g && typeof g.exe === "string" && typeof g.name === "string")
			: [];
	} catch {
		return [];
	}
}

/** "C:\Games\Foo.exe" -> "foo.exe"; null for apps without an .exe path. */
function exeOf(path: string): string | null {
	const file = path.split(/[\\/]/).pop() ?? "";
	return /\.exe$/i.test(file) ? file.toLowerCase() : null;
}

/** A key press as "Ctrl+Alt+N", or null while only modifiers are held. */
function comboFrom(e: KeyboardEvent): string | null {
	let key: string | null = null;
	if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
	else if (/^Digit[0-9]$/.test(e.code)) key = e.code.slice(5);
	else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(e.code)) key = e.code;
	else if (e.code === "Space") key = "Space";
	if (!key) return null;
	const parts = [];
	if (e.ctrlKey) parts.push("Ctrl");
	if (e.altKey) parts.push("Alt");
	if (e.shiftKey) parts.push("Shift");
	if (e.metaKey) parts.push("Win");
	return [...parts, key].join("+");
}

export function GameTab({
	gameModeStyle,
	changeGameModeStyle,
	gameModeHotkey,
	changeGameModeHotkey,
	gameModeEnabled,
	toggleGameModeEnabled,
	gameSaver,
	toggleGameSaver,
	gameSound,
	toggleGameSound,
	gameModeGames,
	changeGameModeGames
}: GameTabProps) {
	useTranslation();
	const [recording, setRecording] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const games = parseGames(gameModeGames);
	// The open apps to pick a game from.
	const [picking, setPicking] = useState(false);
	const [openApps, setOpenApps] = useState<OpenApp[]>([]);

	useEffect(() => {
		if (!picking) return;
		invoke<OpenApp[]>("get_active_windows")
			.then((apps) => setOpenApps(apps.filter((a) => exeOf(a.path))))
			.catch(() => setOpenApps([]));
	}, [picking]);

	const addGame = (app: OpenApp) => {
		const exe = exeOf(app.path);
		if (!exe || games.some((g) => g.exe === exe)) return;
		changeGameModeGames(JSON.stringify([...games, { name: app.name, exe, path: app.path }]));
		setPicking(false);
	};
	const removeGame = (exe: string) =>
		changeGameModeGames(JSON.stringify(games.filter((g) => g.exe !== exe)));

	useEffect(() => {
		if (!gameModeEnabled) setRecording(false);
	}, [gameModeEnabled]);

	// Each game's icon, from its executable.
	const [icons, setIcons] = useState<Record<string, string>>({});
	useEffect(() => {
		for (const game of games) {
			if (!game.path || icons[game.exe] !== undefined) continue;
			setIcons((prev) => ({ ...prev, [game.exe]: "" }));
			invoke<string | null>("get_app_icon", { path: game.path, name: game.name, hwnd: null })
				.then((icon) => {
					if (icon) setIcons((prev) => ({ ...prev, [game.exe]: icon }));
				})
				.catch(() => {});
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [gameModeGames]);

	// Games added before icons were kept have no path: fill it in from an
	// open window of the game, when there is one.
	useEffect(() => {
		if (!games.some((g) => !g.path)) return;
		invoke<OpenApp[]>("get_active_windows")
			.then((apps) => {
				let changed = false;
				const next = games.map((g) => {
					if (g.path) return g;
					const app = apps.find((a) => exeOf(a.path) === g.exe);
					if (!app) return g;
					changed = true;
					return { ...g, path: app.path };
				});
				if (changed) changeGameModeGames(JSON.stringify(next));
			})
			.catch(() => {});
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	useEffect(() => {
		if (!recording) return;
		const onKey = (e: KeyboardEvent) => {
			e.preventDefault();
			e.stopPropagation();
			if (e.code === "Escape") {
				setRecording(false);
				return;
			}
			const combo = comboFrom(e);
			if (!combo) return;
			const hasModifier = e.ctrlKey || e.altKey || e.shiftKey || e.metaKey;
			if (!hasModifier && !/^F\d+$/.test(combo)) {
				setError("modifier");
				return;
			}
			setRecording(false);
			changeGameModeHotkey(combo).then((failure) => setError(failure));
		};
		window.addEventListener("keydown", onKey, true);
		return () => window.removeEventListener("keydown", onKey, true);
	}, [recording, changeGameModeHotkey]);

	const errorText =
		error === "modifier"
			? t("ui.gameTab.needsModifier")
			: error === "taken"
				? t("ui.gameTab.taken")
				: error
					? t("ui.gameTab.couldNotChange")
					: null;

	return (
		<>
			{/* The main switch, right under the page's title. */}
			<div className="game-main-switch">
				<label className="toggle-switch">
					<input
						type="checkbox"
						aria-label={t("settings.tabs.game")}
						title={t("ui.gameTab.enabledDesc")}
						checked={gameModeEnabled}
						onChange={toggleGameModeEnabled}
					/>
					<span className="slider"></span>
				</label>
			</div>

			<div
				className={`setting-group${gameModeEnabled ? "" : " setting-group-disabled"}`}
				aria-disabled={!gameModeEnabled}
			>
				<SettingRow
					previewId="game-mode-hotkey"
					icon={Keyboard}
					label={t("ui.gameTab.hotkey")}
					desc={
						recording
							? t("ui.gameTab.recording")
							: (errorText ?? t("ui.gameTab.hotkeyDesc"))
					}
				>
					<div className="settings-hotkey">
						<button
							type="button"
							className={`settings-keys${recording ? " recording" : ""}`}
							title={t("ui.gameTab.change")}
							onClick={() => {
								setError(null);
								setRecording((r) => !r);
							}}
						>
							{recording ? (
								<kbd>…</kbd>
							) : (
								gameModeHotkey.split("+").map((part) => <kbd key={part}>{part}</kbd>)
							)}
						</button>
						{gameModeHotkey !== DEFAULT_HOTKEY && !recording && (
							<button
								type="button"
								className="settings-hotkey-reset"
								title={t("ui.gameTab.reset")}
								onClick={() => {
									setError(null);
									changeGameModeHotkey(DEFAULT_HOTKEY).then((failure) => setError(failure));
								}}
							>
								<RotateCcw size={13} strokeWidth={1.8} />
							</button>
						)}
					</div>
				</SettingRow>

				<SettingRow
					previewId="game-mode-style"
					icon={Gamepad2}
					label={t("ui.gameTab.style")}
					desc={
						gameModeStyle === "always" ? t("ui.gameTab.styleAlwaysDesc") : t("ui.gameTab.styleHoverDesc")
					}
				>
					<select
						className="settings-select"
						value={gameModeStyle}
						onChange={(e) => changeGameModeStyle(e.target.value === "always" ? "always" : "hover")}
					>
						<option value="hover">{t("ui.notchTab.gameModeHover")}</option>
						<option value="always">{t("ui.notchTab.gameModeAlways")}</option>
					</select>
				</SettingRow>

				<SettingRow
					previewId="game-mode-sound"
					icon={Volume2}
					label={t("ui.gameTab.sound")}
					desc={t("ui.gameTab.soundDesc")}
					divider={false}
				>
					<label className="toggle-switch">
						<input type="checkbox" checked={gameSound} onChange={toggleGameSound} />
						<span className="slider"></span>
					</label>
				</SettingRow>
			</div>

			<div className={`setting-group${gameModeEnabled ? "" : " setting-group-disabled"}`}>
				<SettingRow
					previewId="game-mode-saver"
					icon={Leaf}
					label={t("ui.gameTab.saver")}
					desc={t("ui.gameTab.saverDesc")}
					divider={false}
				>
					<label className="toggle-switch">
						<input type="checkbox" checked={gameSaver} onChange={toggleGameSaver} />
						<span className="slider"></span>
					</label>
				</SettingRow>
			</div>

			<div className="setting-group-label">{t("ui.gameTab.autoGames")}</div>
			<div className={`setting-group${gameModeEnabled ? "" : " setting-group-disabled"}`}>
				<div
					data-preview-id="game-mode-games"
					className="setting-item"
					style={{ flexDirection: "column", alignItems: "flex-start", gap: "10px" }}
				>
					<div style={{ display: "flex", alignItems: "center", width: "100%" }}>
						<div className="setting-icon-bg">
							<Rocket size={14} strokeWidth={1.5} />
						</div>
						<div className="setting-info">
							<span className="setting-label">{t("ui.gameTab.autoGamesLabel")}</span>
							<span className="setting-desc">{t("ui.gameTab.autoGamesDesc")}</span>
						</div>
					</div>
					<div className="game-list">
						{games.map((game) => (
							<div key={game.exe} className="extra-folder-row">
								{icons[game.exe] ? (
									<img className="game-list-icon" src={icons[game.exe]} alt="" draggable={false} />
								) : (
									<span className="game-list-icon">
										<Gamepad2 size={14} strokeWidth={1.8} />
									</span>
								)}
								<span className="extra-folder-name">{game.name}</span>
								<span className="extra-folder-path">{game.exe}</span>
								<button
									type="button"
									className="extra-folder-remove"
									title={t("ui.gameTab.removeGame")}
									onClick={() => removeGame(game.exe)}
								>
									<X size={14} strokeWidth={2} />
								</button>
							</div>
						))}
						{picking ? (
							<div className="game-picker">
								<span className="setting-desc">{t("ui.gameTab.pickOpenApp")}</span>
								<div className="game-picker-apps">
									{openApps.map((app) => {
										const exe = exeOf(app.path);
										const added = games.some((g) => g.exe === exe);
										return (
											<button
												key={app.path}
												type="button"
												className={`folder-chip${added ? " active" : ""}`}
												disabled={added}
												onClick={() => addGame(app)}
											>
												{app.name}
											</button>
										);
									})}
									{openApps.length === 0 && (
										<span className="setting-desc">{t("ui.gameTab.noOpenApps")}</span>
									)}
									<button type="button" className="folder-chip" onClick={() => setPicking(false)}>
										{t("ui.gameTab.cancel")}
									</button>
								</div>
							</div>
						) : (
							<button type="button" className="folder-chip add" onClick={() => setPicking(true)}>
								<Plus size={13} strokeWidth={2} />
								{t("ui.gameTab.addGame")}
							</button>
						)}
					</div>
				</div>
			</div>
		</>
	);
}
