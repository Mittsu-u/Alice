import { Download, FileDown, Upload } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { GithubIcon } from "../icons";
import { SettingRow } from "./SettingRow";
import { t, useTranslation } from "../i18n";

interface AboutTabProps {
	appVersion: string;
	autoUpdate: boolean;
	toggleAutoUpdate: () => void;
	updateStatus: string;
	updateVersion: string;
	checkForUpdates: () => void;
	installUpdate: () => void;
	exportStatus: string;
	importStatus: string;
	handleExportSettings: () => void;
	handleImportSettings: () => void;
}

/** Where Alice's new versions are published. */
const RELEASES_URL = "https://github.com/Mittsu-u/alice/releases";
/** The project Alice is based on (GPL-3.0). */
const BLOOM_URL = "https://github.com/little-systems/bloom";

export function AboutTab({
	appVersion,
	exportStatus,
	importStatus,
	handleExportSettings,
	handleImportSettings
}: AboutTabProps) {
	useTranslation();
	const getExportLabel = () => {
		if (exportStatus === "exporting") return t("settings.about.exporting");
		if (exportStatus === "success") return t("settings.about.exported");
		if (exportStatus === "error") return t("ui.aboutTab.exportFailedTryAgain");
		return t("settings.about.export");
	};

	const getImportLabel = () => {
		if (importStatus === "importing") return t("settings.about.importing");
		if (importStatus === "success") return t("settings.about.imported");
		if (importStatus === "error") return t("ui.aboutTab.importFailedCheckTheFileAndTryAgain");
		return t("settings.about.import");
	};

	return (
		<div className="about-tab-container">
			<div className="about-header">
				<img
					src="/alice.png"
					className="about-logo"
					alt={t("ui.aboutTab.bloomLogo")}
					draggable={false}
				/>
				<h1 className="about-title">Alice</h1>
				<p className="about-version">{t("settings.about.version", { version: appVersion })}</p>
				<p className="about-credit">
					{t("settings.about.madeWith")} <span className="about-heart">❤️</span>{" "}
					{t("settings.about.by")}{" "}
					<button
						className="about-author"
						onClick={() => openUrl("https://github.com/Mittsu-u")}
						title={t("ui.aboutTab.authorTitle")}
					>
						<GithubIcon size={12} />
						<span>Mittsu-u</span>
					</button>
				</p>
				{/* Alice is a modified version of Bloom (GPL-3.0); the credit stays. */}
				<p className="about-credit about-based-on">
					{t("ui.aboutTab.basedOn")}{" "}
					<button
						className="about-author"
						onClick={() => openUrl(BLOOM_URL)}
						title={t("settings.about.authorTitle")}
					>
						<GithubIcon size={12} />
						<span>Bloom · {t("ui.aboutTab.sehaz")}</span>
					</button>
					<span className="about-license">GPL-3.0</span>
				</p>
			</div>

			<div className="setting-group-label">{t("settings.groups.updates")}</div>
			<div className="setting-group">
				{/* Alice doesn't update itself; new versions are on GitHub. */}
				<SettingRow
					icon={Download}
					label={t("ui.aboutTab.newVersions")}
					desc={t("ui.aboutTab.newVersionsDesc", { version: appVersion })}
					action
					divider={false}
					onClick={() => openUrl(RELEASES_URL)}
				/>
			</div>

			<div className="setting-group-label setting-group-label--spaced">
				{t("settings.groups.data")}
			</div>
			<div className="setting-group">
				<SettingRow
					icon={FileDown}
					label={getExportLabel()}
					desc={t("settings.about.exportDesc")}
					action
					onClick={handleExportSettings}
				/>
				<SettingRow
					icon={Upload}
					label={getImportLabel()}
					desc={t("settings.about.importDesc")}
					action
					divider={false}
					onClick={handleImportSettings}
				/>
			</div>
		</div>
	);
}
