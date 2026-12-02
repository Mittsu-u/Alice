import { t, useTranslation } from "../i18n";
import {
	PanelTop,
	Calendar,
	BellRing,
	Music,
	Minimize2,
	LayoutList,
	Sparkles,
	Circle,
	CloudSun,
	Timer,
	Archive,
	Headphones,
	SlidersHorizontal,
	Monitor,
	EyeOff,
	Smartphone,
	X
} from "lucide-react";
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { SettingRow } from "./SettingRow";
import { StatusWidgetConfig } from "../components/StatusWidgetConfig";
import type { WidgetConfig } from "./types";

interface NotchMonitorInfo {
	/** Windows' device name, e.g. "\\.\DISPLAY2". */
	id: string;
	label: string;
	index: number;
	width: number;
	height: number;
	primary: boolean;
}

interface NotchTabProps {
	notchMode: string;
	setNotchModeValue: (mode: string) => void;
	notchEdgeDelay: number;
	handleNotchEdgeDelayChange: (val: number) => void;
	notchHideOnDesktop: boolean;
	toggleNotchHideOnDesktop: () => void;
	notchPeekAlerts: boolean;
	toggleNotchPeekAlerts: () => void;
	notchCornerSide: "left" | "right";
	changeNotchCornerSide: (side: "left" | "right") => void;
	notchMonitor: string;
	changeNotchMonitor: (id: string) => void;
	calendarMondayFirst: boolean;
	toggleCalendarMondayFirst: () => void;
	calendarEnabled: boolean;
	toggleCalendar: () => void;
	controlsPanelEnabled: boolean;
	toggleControlsPanel: () => void;
	devicesPanelEnabled: boolean;
	toggleDevicesPanel: () => void;
	enabledPanelCount: number;
	timerSoundEnabled: boolean;
	toggleTimerSound: () => void;
	musicModeEnabled: boolean;
	toggleMusicMode: () => void;
	musicCompactNotch: boolean;
	toggleMusicCompactNotch: () => void;
	shelfPersist: boolean;
	shareDownloadMinutes: number;
	handleShareDownloadMinutesChange: (val: number) => void;
	toggleShelfPersist: () => void;
	mediaLayout: "classic" | "compact";
	toggleMediaLayout: (layout: "classic" | "compact") => void;
	mediaAmbienceEnabled: boolean;
	toggleAmbience: () => void;
	mediaCompactGlowEnabled: boolean;
	toggleCompactGlow: () => void;
	weatherEnabled: boolean;
	toggleWeather: () => void;
	tempUnitFahrenheit: boolean;
	toggleTempUnit: () => void;
	cityName: string;
	setCityName: (name: string) => void;
	citySearchResults: Array<{ name: string; country: string; latitude: number; longitude: number }>;
	showCityDropdown: boolean;
	setShowCityDropdown: (show: boolean) => void;
	selectCity: (city: {
		name: string;
		country: string;
		latitude: number;
		longitude: number;
	}) => void;
	handleCityClear: () => void;
	statusWidgets: WidgetConfig;
	handleWidgetsChange: (config: WidgetConfig) => void;
}

export function NotchTab({
	notchMode,
	setNotchModeValue,
	notchEdgeDelay,
	handleNotchEdgeDelayChange,
	notchHideOnDesktop,
	toggleNotchHideOnDesktop,
	notchPeekAlerts,
	toggleNotchPeekAlerts,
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
	musicCompactNotch,
	toggleMusicCompactNotch,
	shelfPersist,
	shareDownloadMinutes,
	handleShareDownloadMinutesChange,
	toggleShelfPersist,
	mediaLayout,
	toggleMediaLayout,
	mediaAmbienceEnabled,
	toggleAmbience,
	mediaCompactGlowEnabled,
	toggleCompactGlow,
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
	statusWidgets,
	handleWidgetsChange
}: NotchTabProps) {
	useTranslation();
	// The connected displays, for choosing where the notch appears.
	const [monitors, setMonitors] = useState<NotchMonitorInfo[]>([]);
	useEffect(() => {
		invoke<NotchMonitorInfo[]>("list_monitors")
			.then(setMonitors)
			.catch(() => setMonitors([]));
	}, []);
	// While the hidden notch's light travels to the other corner, the choice
	// stays locked until it lands.
	const [cornerMoving, setCornerMoving] = useState(false);
	useEffect(() => {
		const unlisten = listen<boolean>("notch-corner-moving", (e) => setCornerMoving(!!e.payload));
		return () => {
			unlisten.then((fn) => fn()).catch(() => {});
		};
	}, []);
	// The notch needs at least one panel, so the last one on stays on.
	const isLastPanel = (on: boolean) => on && enabledPanelCount <= 1;
	const lastPanelTitle = (on: boolean) =>
		isLastPanel(on) ? "The notch needs at least one panel" : undefined;

	return (
		<>
			<div className="setting-group-label">{t("settings.tabs.notch")}</div>
			<div className="setting-group">
				<SettingRow
					previewId="notch-behavior"
					icon={PanelTop}
					label={t("settings.notch.behavior")}
					desc={
						notchMode === "fixed"
							? t("settings.notch.modeFixedDesc")
							: notchMode === "overlay"
								? t("settings.notch.modeOverlayDesc")
								: t("settings.notch.modeSmartDesc")
					}
				>
					<select
						className="settings-select"
						value={notchMode === "fixed" || notchMode === "overlay" ? notchMode : "smart"}
						onChange={(e) => setNotchModeValue(e.target.value)}
					>
						<option value="fixed">{t("settings.notch.modeFixed")}</option>
						<option value="overlay">{t("settings.notch.modeOverlay")}</option>
						<option value="smart">{t("settings.notch.modeSmart")}</option>
					</select>
				</SettingRow>

				{notchMode !== "fixed" && notchMode !== "overlay" && (
					<>
						<SettingRow
							previewId="peek-delay"
							icon={Timer}
							label={t("settings.notch.peekDelay")}
							desc={
								notchEdgeDelay === 0
									? t("settings.notch.peekInstant")
									: t("ui.notchTab.restOnTheTopEdgeForNotchedgedelayMsToReveal", {
											notchEdgeDelay: notchEdgeDelay
										})
							}
						>
							<input
								type="range"
								min="0"
								max="800"
								step="50"
								value={notchEdgeDelay}
								onChange={(e) => handleNotchEdgeDelayChange(parseInt(e.target.value))}
								className="settings-slider"
							/>
						</SettingRow>

						<SettingRow
							previewId="notch-behavior"
							icon={EyeOff}
							label={t("settings.notch.hideDesktop")}
							desc={t("settings.notch.hideDesktopDesc")}
						>
							<label className="toggle-switch">
								<input
									type="checkbox"
									checked={notchHideOnDesktop}
									onChange={toggleNotchHideOnDesktop}
								/>
								<span className="slider"></span>
							</label>
						</SettingRow>

						<SettingRow
							previewId="notch-behavior"
							icon={BellRing}
							label={t("settings.notch.peekAlerts")}
							desc={t("settings.notch.peekAlertsDesc")}
						>
							<label className="toggle-switch">
								<input type="checkbox" checked={notchPeekAlerts} onChange={toggleNotchPeekAlerts} />
								<span className="slider"></span>
							</label>
						</SettingRow>
					</>
				)}

				<SettingRow
					previewId="notch-behavior"
					icon={Monitor}
					label={t("ui.notchTab.display")}
					desc={t("ui.notchTab.displayDesc")}
				>
					<select
						className="settings-select"
						value={monitors.some((m) => m.id === notchMonitor) ? notchMonitor : ""}
						onChange={(e) => changeNotchMonitor(e.target.value)}
					>
						{monitors.length === 0 && <option value="">{t("ui.notchTab.primaryDisplay")}</option>}
						{monitors.map((m) => (
							<option key={m.id} value={m.primary ? "" : m.id}>
								{`${m.label || t("ui.notchTab.displayN", { n: m.index })} · ${m.width}×${m.height}${m.primary ? ` (${t("ui.notchTab.primary")})` : ""}`}
							</option>
						))}
					</select>
				</SettingRow>

				<SettingRow
					previewId="notch-behavior"
					icon={PanelTop}
					label={t("ui.notchTab.cornerSide")}
					desc={t("ui.notchTab.cornerSideDesc")}
				>
					<select
						className="settings-select"
						value={notchCornerSide}
						disabled={cornerMoving}
						onChange={(e) => changeNotchCornerSide(e.target.value === "right" ? "right" : "left")}
					>
						<option value="left">{t("ui.notchTab.topLeft")}</option>
						<option value="right">{t("ui.notchTab.topRight")}</option>
					</select>
				</SettingRow>
			</div>

			<div className="setting-group-label">{t("ui.notchTab.panels")}</div>
			<div className="setting-group">
				<SettingRow
					previewId="calendar-timer"
					icon={Calendar}
					label={t("settings.notch.calendar")}
					desc={t("settings.notch.calendarDesc")}
				>
					<label className="toggle-switch" title={lastPanelTitle(calendarEnabled)}>
						<input
							type="checkbox"
							checked={calendarEnabled}
							disabled={isLastPanel(calendarEnabled)}
							onChange={toggleCalendar}
						/>
						<span className="slider"></span>
					</label>
				</SettingRow>

				{calendarEnabled && (
					<SettingRow
						previewId="monday-first-calendar"
						icon={Calendar}
						label={t("ui.notchTab.mondayFirstCalendar")}
						desc={t("ui.notchTab.startEachWeekOnMondayInsteadOfSunday")}
					>
						<label className="toggle-switch">
							<input
								type="checkbox"
								checked={calendarMondayFirst}
								onChange={toggleCalendarMondayFirst}
							/>
							<span className="slider" />
						</label>
					</SettingRow>
				)}

				{calendarEnabled && (
					<SettingRow
						previewId="timer-sound"
						icon={BellRing}
						label={t("settings.notch.timerSound")}
						desc={t("settings.notch.timerSoundDesc")}
					>
						<label className="toggle-switch">
							<input type="checkbox" checked={timerSoundEnabled} onChange={toggleTimerSound} />
							<span className="slider"></span>
						</label>
					</SettingRow>
				)}

				<SettingRow
					previewId="command-center"
					icon={SlidersHorizontal}
					label={t("ui.notchTab.commandCenter")}
					desc={t("ui.notchTab.quickTogglesWiFiAndBluetooth")}
				>
					<label className="toggle-switch" title={lastPanelTitle(controlsPanelEnabled)}>
						<input
							type="checkbox"
							checked={controlsPanelEnabled}
							disabled={isLastPanel(controlsPanelEnabled)}
							onChange={toggleControlsPanel}
						/>
						<span className="slider"></span>
					</label>
				</SettingRow>

				<SettingRow
					previewId="connected-devices"
					icon={Headphones}
					label={t("ui.notchTab.connectedDevices")}
					desc={t("ui.notchTab.batteriesAndAudioOfYourConnectedDevices")}
				>
					<label className="toggle-switch" title={lastPanelTitle(devicesPanelEnabled)}>
						<input
							type="checkbox"
							checked={devicesPanelEnabled}
							disabled={isLastPanel(devicesPanelEnabled)}
							onChange={toggleDevicesPanel}
						/>
						<span className="slider"></span>
					</label>
				</SettingRow>
			</div>

			<div className="setting-group-label">{t("ui.dockExtras.music")}</div>
			<div className="setting-group">
				<SettingRow
					previewId="music-mode"
					icon={Music}
					label={t("settings.notch.music")}
					desc={t("settings.notch.musicDesc")}
				>
					<label className="toggle-switch">
						<input type="checkbox" checked={musicModeEnabled} onChange={toggleMusicMode} />
						<span className="slider"></span>
					</label>
				</SettingRow>

				{musicModeEnabled && (
					<details className="settings-disclosure">
						<summary>
							{t("ui.notchTab.musicOptions")}
							<span>{t("ui.notchTab.layoutAndVisualEffects")}</span>
						</summary>
						<SettingRow
							previewId="compact-mode"
							icon={Minimize2}
							label={t("settings.notch.compact")}
							desc={t("settings.notch.compactDesc")}
						>
							<label className="toggle-switch">
								<input
									type="checkbox"
									checked={musicCompactNotch}
									onChange={toggleMusicCompactNotch}
								/>
								<span className="slider"></span>
							</label>
						</SettingRow>

						<SettingRow
							previewId="media-layout"
							icon={LayoutList}
							label={t("settings.notch.mediaLayout")}
							desc={t("settings.notch.mediaLayoutDesc")}
						>
							<div className="unit-toggle-minimal wide">
								<span
									className={mediaLayout === "classic" ? "active" : ""}
									onClick={() => toggleMediaLayout("classic")}
								>
									{t("common.mediaLayout.classic")}
								</span>
								<span
									className={mediaLayout === "compact" ? "active" : ""}
									onClick={() => toggleMediaLayout("compact")}
								>
									{t("common.mediaLayout.compact")}
								</span>
							</div>
						</SettingRow>

						<SettingRow
							previewId="ambient-glow"
							icon={Sparkles}
							label={t("settings.notch.ambience")}
							desc={t("settings.notch.ambienceDesc")}
						>
							<label className="toggle-switch">
								<input type="checkbox" checked={mediaAmbienceEnabled} onChange={toggleAmbience} />
								<span className="slider"></span>
							</label>
						</SettingRow>

						<SettingRow
							previewId="compact-glow"
							icon={Circle}
							label={t("settings.notch.compactGlow")}
							desc={t("settings.notch.compactGlowDesc")}
							divider={false}
						>
							<label className="toggle-switch">
								<input
									type="checkbox"
									checked={mediaCompactGlowEnabled}
									onChange={toggleCompactGlow}
								/>
								<span className="slider"></span>
							</label>
						</SettingRow>
					</details>
				)}
			</div>

			<div className="setting-group-label">{t("ui.notchTab.shelf")}</div>
			<div className="setting-group">
				<SettingRow
					previewId="keep-items"
					icon={Archive}
					label={t("ui.notchTab.keepItems")}
					desc={t("ui.notchTab.keepShelfItemsAfterBloomCloses")}
				>
					<label className="toggle-switch">
						<input type="checkbox" checked={shelfPersist} onChange={toggleShelfPersist} />
						<span className="slider"></span>
					</label>
				</SettingRow>

				<SettingRow
					previewId="keep-items"
					icon={Smartphone}
					label={t("ui.notchTab.shareDownloadTime")}
					desc={t("ui.notchTab.shareDownloadTimeDesc", { minutes: shareDownloadMinutes })}
					divider={false}
				>
					<input
						type="range"
						min="1"
						max="60"
						step="1"
						value={shareDownloadMinutes}
						onChange={(e) => handleShareDownloadMinutesChange(parseInt(e.target.value))}
						onDoubleClick={() => handleShareDownloadMinutesChange(10)}
						className="settings-slider"
					/>
				</SettingRow>
			</div>

			<div className="setting-group-label">{t("settings.groups.weather")}</div>
			<div className="setting-group">
				<SettingRow
					previewId="weather-status"
					icon={CloudSun}
					label={t("settings.notch.weather")}
					desc={cityName || t("settings.notch.weatherAuto")}
				>
					<div className="weather-controls">
						<div className="unit-toggle-minimal" onClick={toggleTempUnit}>
							<span className={!tempUnitFahrenheit ? "active" : ""}>{t("ui.app.c")}</span>
							<span className={tempUnitFahrenheit ? "active" : ""}>{t("ui.app.f")}</span>
						</div>
						<label className="toggle-switch">
							<input type="checkbox" checked={weatherEnabled} onChange={toggleWeather} />
							<span className="slider"></span>
						</label>
					</div>
				</SettingRow>

				{weatherEnabled && (
					<div className="manual-city-input">
						<div className="city-input-row">
							<input
								type="text"
								placeholder={t("settings.notch.cityPlaceholder")}
								value={cityName}
								onChange={(e) => setCityName(e.target.value)}
								onFocus={() => citySearchResults.length > 0 && setShowCityDropdown(true)}
								onKeyDown={(e) => {
									if (e.key === "Enter" && citySearchResults.length > 0) {
										e.preventDefault();
										selectCity(citySearchResults[0]);
									}
									if (e.key === "Escape") {
										setShowCityDropdown(false);
									}
								}}
								onBlur={() => setTimeout(() => setShowCityDropdown(false), 150)}
							/>
							{cityName && (
								<button
									className="city-clear-btn"
									onMouseDown={(e) => {
										e.preventDefault();
										handleCityClear();
									}}
									title={t("settings.notch.cityClear")}
								>
									<X size={10} strokeWidth={2.5} />
								</button>
							)}
						</div>
						{showCityDropdown && citySearchResults.length > 0 && (
							<div className="city-dropdown">
								{citySearchResults.map((city) => (
									<button
										key={`${city.name}-${city.latitude}`}
										className="city-dropdown-item"
										onMouseDown={(e) => {
											e.preventDefault();
											selectCity(city);
										}}
									>
										<span className="city-dropdown-name">{city.name}</span>
										<span className="city-dropdown-country">{city.country}</span>
									</button>
								))}
							</div>
						)}
					</div>
				)}
			</div>

			<div className="setting-group-label">{t("settings.groups.widgets")}</div>
			<div className="setting-group">
				<details className="settings-disclosure settings-disclosure-standalone">
					<summary>
						{t("ui.notchTab.chooseStatusWidgets")}
						<span>{t("ui.notchTab.arrangeWhatAppearsBesideTheClock")}</span>
					</summary>
					<StatusWidgetConfig value={statusWidgets} onChange={handleWidgetsChange} />
				</details>
			</div>
		</>
	);
}
