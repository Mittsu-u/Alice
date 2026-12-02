import { t, useTranslation, initI18n } from "./i18n";
import { StrictMode, useState, useEffect, useRef, useCallback } from "react";
import { createRoot } from "react-dom/client";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { Effect } from "@tauri-apps/api/window";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { X, Megaphone, Power } from "lucide-react";
import { IntegrationsTab } from "./settings/IntegrationsTab";
import {
	useSettings,
	GeneralTab,
	AppearanceTab,
	NotchTab,
	DockTab,
	OverlaysTab,
	GameTab,
	AboutTab
} from "./settings/index";
import type { SettingsTab } from "./settings/index";
import { useAnnouncement } from "./hooks/useAnnouncement";
import { initTheme } from "./theme";
import { FeaturePreview } from "./settings/FeaturePreview";
import { AliceHost, AliceLogo, type AliceNudge } from "./settings/AliceHost";
import "./Settings.css";

const appWindow = getCurrentWebviewWindow();

// In the sidebar's order; "Acerca de" sits apart at the bottom.
const TABS: { id: SettingsTab }[] = [
	{ id: "general" },
	{ id: "appearance" },
	{ id: "notch" },
	{ id: "dock" },
	{ id: "overlays" },
	{ id: "game" },
	{ id: "integrations" },
	{ id: "about" }
];

function getTAB_COPY(): Record<SettingsTab, string> {
	return {
		general: t("ui.settings.theEssentialsForHowBloomStartsAndRuns"),
		appearance: t("ui.settings.makeEverySurfaceFeelAtHomeOnYourDesktop"),
		notch: t("ui.settings.chooseWhatAppearsAtTheTopOfYourScreen"),
		dock: t("ui.settings.shapeTheTaskbarReplacementAroundYourWorkflow"),
		overlays: t("ui.settings.keepQuickControlsVisibleOnlyWhenYouNeedThem"),
		game: t("ui.gameTab.tabCopy"),
		integrations: t("ui.settings.connectYourAppsAndServicesToBloom"),
		about: t("ui.settings.versionUpdatesAndYourSettingsData")
	};
}

function SettingsApp() {
	useTranslation();
	const [activeTab, setActiveTab] = useState<SettingsTab>("general");
	const [previewFocus, setPreviewFocus] = useState("");
	const [aliceNudge, setAliceNudge] = useState<AliceNudge>({ n: 0, kind: "other" });
	const contentRef = useRef<HTMLDivElement>(null);
	const settings = useSettings();
	useEffect(() => {
		if (!settings.isLoaded) return;
		document.documentElement.dataset.settingsReady = "true";
		document.getElementById("settings-loading")?.setAttribute("aria-hidden", "true");
		document.getElementById("root")?.setAttribute("aria-busy", "false");
	}, [settings.isLoaded]);
	const closingRef = useRef(false);
	const [isClosing, setIsClosing] = useState(false);
	const { flushPendingSaves } = settings;
	const closeSettings = useCallback(async () => {
		if (closingRef.current) return;
		closingRef.current = true;
		setIsClosing(true);
		try {
			if (await flushPendingSaves()) await invoke("close_settings_window");
		} catch (error) {
			console.error("Failed to close Settings:", error);
		} finally {
			closingRef.current = false;
			setIsClosing(false);
		}
	}, [flushPendingSaves]);

	useEffect(() => {
		const unlisten = appWindow.onCloseRequested((event) => {
			event.preventDefault();
			return closeSettings();
		});
		return () => {
			void unlisten.then((fn) => fn());
		};
	}, [closeSettings]);
	const { announcement, dismissed, dismiss } = useAnnouncement();

	useEffect(() => {
		return initTheme();
	}, []);

	useEffect(() => {
		const preventContext = (e: MouseEvent) => e.preventDefault();
		document.addEventListener("contextmenu", preventContext as any);

		appWindow
			.setEffects({
				effects: ["mica" as Effect],
				state: "active" as any
			})
			.catch(() => {});

		return () => {
			document.removeEventListener("contextmenu", preventContext as any);
		};
	}, []);

	useEffect(() => {
		invoke("resize_settings_window", {
			width: 740 * settings.scale,
			height: 560 * settings.scale
		}).catch(console.error);
	}, [settings.scale]);

	useEffect(() => {
		if (contentRef.current) contentRef.current.scrollTop = 0;
	}, [activeTab]);

	const handleClose = async (e: React.MouseEvent) => {
		e.preventDefault();
		e.stopPropagation();
		await closeSettings();
	};

	return (
		<div
			className="settings-container"
			// Windows rounds the window itself (8px, with its own border); the
			// page's corner matches it at any interface scale, so the two
			// don't show as a double corner.
			style={{ zoom: settings.scale, borderRadius: 8 / (settings.scale || 1) }}
			inert={isClosing}
		>
			<div className="title-bar" data-tauri-drag-region>
				<span className="title-brand" data-tauri-drag-region>
					<AliceLogo />
					<span className="title-text" data-tauri-drag-region>
						Alice
					</span>
				</span>
				<div className="title-actions">
					{/* Quits Alice entirely: notch, dock and this window. */}
					<button
						className="title-btn title-btn--quit"
						onClick={settings.quitBloom}
						title={t("ui.settings.quitBloom")}
						aria-label={t("ui.settings.quitBloom")}
					>
						<Power size={13} strokeWidth={2} />
					</button>
					<button
						className="title-btn"
						onClick={handleClose}
						title={t("settings.closeTitle")}
						aria-label={t("settings.closeTitle")}
					>
						<X size={12} strokeWidth={2} className="close-btn-icon" />
					</button>
				</div>
			</div>

			<div className="settings-body">
				<div className="settings-sidebar">
					<AliceHost nudge={aliceNudge} tab={activeTab} />
					{TABS.map(({ id }) => (
						<button
							key={id}
							className={`sidebar-tab ${activeTab === id ? "active" : ""}${id === "about" ? " sidebar-tab--last" : ""}`}
							onClick={() => setActiveTab(id)}
						>
							<span className="sidebar-tab-dot" aria-hidden="true" />
							<span>{t(`settings.tabs.${id}`)}</span>
						</button>
					))}
				</div>

				<div
					className="settings-content"
					ref={contentRef}
					onChangeCapture={(event) => {
						// Alice reacts to every change: happy for a switch turned on, "oh" when off.
						const target = event.target as HTMLElement;
						const input = target as HTMLInputElement;
						const kind =
							input.tagName === "INPUT" && input.type === "checkbox" ? (input.checked ? "on" : "off") : "other";
						setAliceNudge((prev) => ({ n: prev.n + 1, kind }));
						const id =
							target.closest<HTMLElement>("[data-preview-id]")?.dataset.previewId ??
							(target.closest(".settings-disclosure-standalone") ? "status-widgets" : undefined);
						if (id) setPreviewFocus(activeTab + ":" + id + ":" + Date.now());
					}}
					onClickCapture={(event) => {
						const id = (event.target as HTMLElement).closest<HTMLElement>("[data-preview-id]")
							?.dataset.previewId;
						if (id === "start-menu-icon" || id === "weather-status") {
							setPreviewFocus(activeTab + ":" + id + ":" + Date.now());
						}
					}}
				>
					{settings.saveError && (
						<div className="settings-save-error" role="alert">
							<span>
								{t("ui.settings.changesCouldNotBeSavedYourSavedSettingsHaveBeen")}
								{settings.saveErrorDetail && (
									<small style={{ display: "block" }}>{settings.saveErrorDetail}</small>
								)}
							</span>
							<button
								onClick={settings.dismissSaveError}
								aria-label={t("ui.settings.dismissSaveError")}
							>
								<X size={14} strokeWidth={2} />
							</button>
						</div>
					)}
					{announcement && !dismissed && (
						<div className={`announcement-banner severity-${announcement.severity}`}>
							<Megaphone size={14} className="announcement-banner-icon" />
							<div className="announcement-banner-text">
								<span className="announcement-banner-title">{announcement.title}</span>
								{announcement.body && (
									<span className="announcement-banner-body">{announcement.body}</span>
								)}
							</div>
							{announcement.url && (
								<button
									className="announcement-banner-link"
									onClick={() => openUrl(announcement.url!)}
								>
									{t("common.learnMore")}
								</button>
							)}
							<button
								className="announcement-banner-close"
								onClick={dismiss}
								title={t("common.dismiss")}
							>
								<X size={12} strokeWidth={2.2} />
							</button>
						</div>
					)}
					<div className="settings-page-heading">
						<h1>
							{t(`settings.tabs.${activeTab}`)}
							{activeTab === "game" && (
								<span className="settings-page-tag">{t("ui.gameTab.experimental")}</span>
							)}
						</h1>
						<p>{getTAB_COPY()[activeTab]}</p>
					</div>
					<FeaturePreview tab={activeTab} settings={settings} focus={previewFocus} />
					{activeTab === "general" && (
						<GeneralTab
							autostart={settings.autostart}
							toggleAutostart={settings.toggleAutostart}
							notchRememberPanel={settings.notchRememberPanel}
							notchDefaultPanel={settings.notchDefaultPanel}
							setNotchOpeningPanel={settings.setNotchOpeningPanel}
							panelOn={{
								calendar: settings.calendarEnabled,
								"command-center": settings.controlsPanelEnabled,
								devices: settings.devicesPanelEnabled
							}}
							language={settings.language}
							handleLanguageChange={settings.handleLanguageChange}
							timeFormat24h={settings.timeFormat24h}
							toggleTimeFormat24h={settings.toggleTimeFormat24h}
							showUpdateIndicator={settings.showUpdateIndicator}
							toggleUpdateIndicator={settings.toggleUpdateIndicator}
							lowBatteryThreshold={settings.lowBatteryThreshold}
							handleThresholdChange={settings.handleThresholdChange}
							restartBloom={settings.restartBloom}
							resetToDefaults={settings.resetToDefaults}
							quitBloom={settings.quitBloom}
							openOnboarding={async () => {
								if (!(await flushPendingSaves()))
									throw new Error("Save your settings successfully before opening setup.");
								await invoke("open_onboarding");
							}}
						/>
					)}
					{activeTab === "integrations" && <IntegrationsTab agentAlertsEnabled={settings.agentAlertsEnabled} onToggleAgentAlerts={settings.toggleAgentAlerts} />}
					{activeTab === "appearance" && (
						<AppearanceTab
							themeMode={settings.themeMode}
							handleThemeModeChange={settings.handleThemeModeChange}
							themeColor={settings.themeColor}
							handleThemeColorChange={settings.handleThemeColorChange}
							themeOpacity={settings.themeOpacity}
							handleOpacityChange={settings.handleOpacityChange}
							themeSaturation={settings.themeSaturation}
							handleSaturationChange={settings.handleSaturationChange}
							themeBrightness={settings.themeBrightness}
							handleBrightnessChange={settings.handleBrightnessChange}
							cornersEnabled={settings.cornersEnabled}
							toggleCorners={settings.toggleCorners}
							edgeShineEnabled={settings.edgeShineEnabled}
							toggleEdgeShine={settings.toggleEdgeShine}
							scale={settings.scale}
							handleScaleChange={settings.handleScaleChange}
							notchTransparency={settings.notchTransparency}
							handleNotchTransparencyChange={settings.handleNotchTransparencyChange}
							dockEnabled={settings.dockEnabled}
							dockTransparency={settings.dockTransparency}
							handleDockTransparencyChange={settings.handleDockTransparencyChange}
							dockTone={settings.dockTone}
							handleDockToneChange={settings.handleDockToneChange}
						/>
					)}
					{activeTab === "notch" && (
						<NotchTab
							notchMode={settings.notchMode}
							setNotchModeValue={settings.setNotchModeValue}
							notchEdgeDelay={settings.notchEdgeDelay}
							handleNotchEdgeDelayChange={settings.handleNotchEdgeDelayChange}
							notchHideOnDesktop={settings.notchHideOnDesktop}
							toggleNotchHideOnDesktop={settings.toggleNotchHideOnDesktop}
							notchPeekAlerts={settings.notchPeekAlerts}
							toggleNotchPeekAlerts={settings.toggleNotchPeekAlerts}
							shareDownloadMinutes={settings.shareDownloadMinutes}
							handleShareDownloadMinutesChange={settings.handleShareDownloadMinutesChange}
							notchCornerSide={settings.notchCornerSide}
							changeNotchCornerSide={settings.changeNotchCornerSide}
							notchMonitor={settings.notchMonitor}
							changeNotchMonitor={settings.changeNotchMonitor}
							calendarMondayFirst={settings.calendarMondayFirst}
							toggleCalendarMondayFirst={settings.toggleCalendarMondayFirst}
							calendarEnabled={settings.calendarEnabled}
							toggleCalendar={settings.toggleCalendar}
							controlsPanelEnabled={settings.controlsPanelEnabled}
							toggleControlsPanel={settings.toggleControlsPanel}
							devicesPanelEnabled={settings.devicesPanelEnabled}
							toggleDevicesPanel={settings.toggleDevicesPanel}
							enabledPanelCount={settings.enabledPanelCount}
							timerSoundEnabled={settings.timerSoundEnabled}
							toggleTimerSound={settings.toggleTimerSound}
							musicModeEnabled={settings.musicModeEnabled}
							toggleMusicMode={settings.toggleMusicMode}
							musicCompactNotch={settings.musicCompactNotch}
							toggleMusicCompactNotch={settings.toggleMusicCompactNotch}
							shelfPersist={settings.shelfPersist}
							toggleShelfPersist={settings.toggleShelfPersist}
							mediaLayout={settings.mediaLayout}
							toggleMediaLayout={settings.toggleMediaLayout}
							mediaAmbienceEnabled={settings.mediaAmbienceEnabled}
							toggleAmbience={settings.toggleAmbience}
							mediaCompactGlowEnabled={settings.mediaCompactGlowEnabled}
							toggleCompactGlow={settings.toggleCompactGlow}
							weatherEnabled={settings.weatherEnabled}
							toggleWeather={settings.toggleWeather}
							tempUnitFahrenheit={settings.tempUnitFahrenheit}
							toggleTempUnit={settings.toggleTempUnit}
							cityName={settings.cityName}
							setCityName={settings.setCityName}
							citySearchResults={settings.citySearchResults}
							showCityDropdown={settings.showCityDropdown}
							setShowCityDropdown={settings.setShowCityDropdown}
							selectCity={settings.selectCity}
							handleCityClear={settings.handleCityClear}
							statusWidgets={settings.statusWidgets}
							handleWidgetsChange={settings.handleWidgetsChange}
						/>
					)}
					{activeTab === "dock" && (
						<DockTab
							dockEnabled={settings.dockEnabled}
							toggleDock={settings.toggleDock}
							dockMode={settings.dockMode}
							setDockModeValue={settings.setDockModeValue}
							dockEdgeDelay={settings.dockEdgeDelay}
							handleDockEdgeDelayChange={settings.handleDockEdgeDelayChange}
							dockPreviewEnabled={settings.dockPreviewEnabled}
							toggleDockPreview={settings.toggleDockPreview}
							dockShowBackgroundApps={settings.dockShowBackgroundApps}
							toggleDockShowBackgroundApps={settings.toggleDockShowBackgroundApps}
							dockIconOnly={settings.dockIconOnly}
							toggleDockIconOnly={settings.toggleDockIconOnly}
							dockSeparatorEnabled={settings.dockSeparatorEnabled}
							toggleDockSeparator={settings.toggleDockSeparator}
							dockAdaptive={settings.dockAdaptive}
							toggleDockAdaptive={settings.toggleDockAdaptive}
							dockWinNumberEnabled={settings.dockWinNumberEnabled}
							toggleDockWinNumber={settings.toggleDockWinNumber}
							dockExtrasPosition={settings.dockExtrasPosition}
							handleDockExtrasPositionChange={settings.handleDockExtrasPositionChange}
							dockExtrasDrives={settings.dockExtrasDrives}
							toggleDockExtrasDrives={settings.toggleDockExtrasDrives}
							dockExtrasHiddenDrives={settings.dockExtrasHiddenDrives}
							toggleDockExtrasDrive={settings.toggleDockExtrasDrive}
							dockExtrasRecycleBin={settings.dockExtrasRecycleBin}
							toggleDockExtrasRecycleBin={settings.toggleDockExtrasRecycleBin}
							dockTaskView={settings.dockTaskView}
							toggleDockTaskView={settings.toggleDockTaskView}
							dockTrayButton={settings.dockTrayButton}
							dockHideOnDesktop={settings.dockHideOnDesktop}
							toggleDockHideOnDesktop={settings.toggleDockHideOnDesktop}
							toggleDockTrayButton={settings.toggleDockTrayButton}
							dockShowDesktop={settings.dockShowDesktop}
							toggleDockShowDesktop={settings.toggleDockShowDesktop}
							dockIconSize={settings.dockIconSize}
							handleDockIconSizeChange={settings.handleDockIconSizeChange}
							dockExtrasFolders={settings.dockExtrasFolders}
							toggleDockExtraFolder={settings.toggleDockExtraFolder}
							dockExtrasCustomFolders={settings.dockExtrasCustomFolders}
							handleAddDockExtraFolder={settings.handleAddDockExtraFolder}
							handleRemoveDockExtraFolder={settings.handleRemoveDockExtraFolder}
							startIcon={settings.startIcon}
							handleStartIconChange={settings.handleStartIconChange}
						/>
					)}
					{activeTab === "game" && (
						<GameTab
							gameModeStyle={settings.gameModeStyle}
							changeGameModeStyle={settings.changeGameModeStyle}
							gameModeHotkey={settings.gameModeHotkey}
							changeGameModeHotkey={settings.changeGameModeHotkey}
							gameModeEnabled={settings.gameModeEnabled}
							toggleGameModeEnabled={settings.toggleGameModeEnabled}
							gameSaver={settings.gameSaver}
							toggleGameSaver={settings.toggleGameSaver}
							gameSound={settings.gameSound}
							toggleGameSound={settings.toggleGameSound}
							gameModeGames={settings.gameModeGames}
							changeGameModeGames={settings.changeGameModeGames}
						/>
					)}
					{activeTab === "overlays" && (
						<OverlaysTab
							volumeOverlayEnabled={settings.volumeOverlayEnabled}
							toggleVolumeOverlay={settings.toggleVolumeOverlay}
							volumeEdgeEnabled={settings.volumeEdgeEnabled}
							toggleVolumeEdge={settings.toggleVolumeEdge}
							brightnessOverlayEnabled={settings.brightnessOverlayEnabled}
							toggleBrightnessOverlay={settings.toggleBrightnessOverlay}
							brightnessEdgeEnabled={settings.brightnessEdgeEnabled}
							toggleBrightnessEdge={settings.toggleBrightnessEdge}
							overlayTransparency={settings.overlayTransparency}
							onOverlayTransparencyChange={settings.handleOverlayTransparencyChange}
						/>
					)}
					{activeTab === "about" && (
						<AboutTab
							appVersion={settings.appVersion}
							autoUpdate={settings.autoUpdate}
							toggleAutoUpdate={settings.toggleAutoUpdate}
							updateStatus={settings.updateStatus}
							updateVersion={settings.updateVersion}
							checkForUpdates={settings.checkForUpdates}
							installUpdate={settings.installUpdate}
							exportStatus={settings.exportStatus}
							importStatus={settings.importStatus}
							handleExportSettings={settings.handleExportSettings}
							handleImportSettings={settings.handleImportSettings}
						/>
					)}
				</div>
			</div>
		</div>
	);
}

initI18n();

createRoot(document.getElementById("root") as HTMLElement).render(
	<StrictMode>
		<SettingsApp />
	</StrictMode>
);
