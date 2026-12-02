import { t, useTranslation } from "../i18n";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ChevronLeft, Laptop, LoaderCircle, MonitorSmartphone, Palette, Zap } from "lucide-react";
import { DeviceArt } from "../devices/DeviceArt";
import { deviceArtFor } from "../devices/deviceArtFor";
import {
	DEVICE_LOOKS,
	WIRED_DEVICE_LOOKS,
	deviceLookFor,
	setDeviceLook
} from "../devices/deviceLooks";
import { isWiredAudio, usbArtFor, usbDisplayName } from "../devices/usbArtFor";
import {
	groupDevices,
	type BudLevel,
	type BudsBattery,
	type DeviceEntry
} from "../devices/connectedDevices";
import type { ConnectedDevicesState, PcBattery } from "../hooks/useConnectedDevices";
import "./QuickPanel.css";

interface AudioOutput {
	id: string;
	name: string;
	is_default: boolean;
}

/**
 * The product part of an output's name: Windows calls every output
 * "Speakers (…)" / "Altavoces (…)" and puts the device in the parentheses.
 */
function outputLabel(name: string): string {
	const inner = name.match(/\(([^()]*)\)\s*$/);
	return (inner ? inner[1] : name).replace(/^\d+\s*-\s*/, "").trim() || name;
}

/** Whether an output belongs to a device row, matched by name. */
function outputMatches(output: AudioOutput, deviceName: string): boolean {
	const device = deviceName.trim().toLowerCase();
	if (!device) return false;
	const full = output.name.trim().toLowerCase();
	const label = outputLabel(output.name).toLowerCase();
	return (
		full === device ||
		label === device ||
		full.includes(`(${device})`) ||
		// Bluetooth outputs can add a suffix: "Headphones (WH-1000XM4 Stereo)".
		label.startsWith(`${device} `)
	);
}

/** How often the outputs are re-read while the panel is open, so a switch
 * made elsewhere (Windows' own flyout) shows up. */
const OUTPUTS_POLL_MS = 3000;

interface ConnectedDevicesPanelProps {
	data: ConnectedDevicesState;
	/** Final notch height, independent of the shell's expansion animation. */
	height: number;
	/** Each bud's and the case's level, by device id, as last reported. */
	buds: Record<string, BudsBattery>;
	/** The user's low battery threshold, in percent. */
	lowThreshold: number;
	/**
	 * Called with the notch height the panel's content needs, so the notch can
	 * grow with the list (up to its limit) instead of keeping a fixed size.
	 */
	onContentHeight?: (height: number) => void;
	/** When set, a back button in the header returns to the music player. */
	onBack?: () => void;
}

/** Room for the loading spinner or the empty message. */
const EMPTY_BODY_HEIGHT = 72;

function duration(seconds: number): string {
	const minutes = Math.round(seconds / 60);
	if (minutes < 60) return t("ui.connectedDevicesPanel.minutesMin", { minutes: minutes });
	const hours = Math.floor(minutes / 60);
	const rest = minutes % 60;
	return rest
		? t("ui.connectedDevicesPanel.hoursHRestMin", { hours: hours, rest: rest })
		: t("ui.connectedDevicesPanel.hoursH", { hours: hours });
}

function pcStatus(pc: PcBattery): string {
	if (pc.charging)
		return pc.seconds_to_full
			? t("ui.connectedDevicesPanel.chargingValue1ToFull", { value1: duration(pc.seconds_to_full) })
			: t("notch.status.charging");
	if (pc.plugged_in) return t("ui.featurePreview.pluggedIn");
	return pc.seconds_left
		? t("ui.connectedDevicesPanel.value1Left", { value1: duration(pc.seconds_left) })
		: t("ui.connectedDevicesPanel.onBattery");
}

/** One level: its percent over a thin bar, green, or red when low. */
function Meter({ label, part, low }: { label?: string; part: BudLevel; low: boolean }) {
	return (
		<div className={`bh-meter${low ? " low" : ""}${part.charging ? " charging" : ""}`}>
			<span className="bh-meter-value">
				{label && <span className="bh-meter-label">{label}</span>}
				{part.level}%{part.charging && <Zap className="bh-meter-bolt" />}
			</span>
			<span className="bh-meter-bar">
				<span style={{ width: `${Math.max(4, part.level)}%` }} />
			</span>
		</div>
	);
}

/**
 * Connected devices: everything connected to the computer, Bluetooth and
 * wired, with its battery by priority. Devices that need charging come
 * first, then this PC, audio, phones and watches, accessories, drives and
 * cameras, and the rest. An audio device's row opens its "Looks like"
 * choice, the drawing its connection popup uses, which wired devices have no
 * other place to set.
 */
export function ConnectedDevicesPanel({
	data,
	height,
	buds,
	lowThreshold,
	onContentHeight,
	onBack
}: ConnectedDevicesPanelProps) {
	const { locale } = useTranslation();
	const panelRef = useRef<HTMLDivElement>(null);
	const headerRef = useRef<HTMLDivElement>(null);
	const listRef = useRef<HTMLDivElement>(null);
	const reportedHeight = useRef(0);
	const { devices, wired, pc } = data;
	const [expanded, setExpanded] = useState<string | null>(null);
	// Bumped when a look is picked, so the rows draw the new pick.
	const [looksVersion, setLooksVersion] = useState(0);

	// Windows' playback outputs, for switching the one in use.
	const [outputs, setOutputs] = useState<AudioOutput[]>([]);
	const [switching, setSwitching] = useState<string | null>(null);
	const refreshOutputs = useCallback(() => {
		invoke<AudioOutput[]>("list_audio_outputs")
			.then(setOutputs)
			.catch(() => {});
	}, []);
	useEffect(() => {
		refreshOutputs();
		const timer = window.setInterval(refreshOutputs, OUTPUTS_POLL_MS);
		return () => window.clearInterval(timer);
	}, [refreshOutputs]);
	// A device plugged in or out adds or removes an output.
	useEffect(refreshOutputs, [devices, wired, refreshOutputs]);
	const pickOutput = (output: AudioOutput) => {
		if (output.is_default || switching) return;
		setSwitching(output.id);
		// Show the pick at once; the next read confirms it.
		setOutputs((list) => list.map((o) => ({ ...o, is_default: o.id === output.id })));
		invoke("set_default_audio_output", { id: output.id })
			.catch(() => {})
			.finally(() => {
				setSwitching(null);
				refreshOutputs();
			});
	};
	// The playback output a device row stands for, if it has one.
	const outputFor = (entry: DeviceEntry) =>
		entry.kind === "audio" ? (outputs.find((o) => outputMatches(o, entry.name)) ?? null) : null;
	const activeOutputFor = (entry: DeviceEntry) => outputFor(entry)?.is_default ?? false;

	useEffect(() => {
		// Earbuds' own levels go stale; read them again (the backend skips
		// any read in the last minute and a half).
		invoke("bluetooth_refresh_buds").catch(() => {});
	}, []);

	const guessFor = useCallback(
		(entry: DeviceEntry) => {
			if (entry.wired) {
				const device = wired.find((d) => d.id === entry.id);
				return device ? usbArtFor(device) : null;
			}
			const device = devices?.find((d) => d.id === entry.id);
			return device ? deviceArtFor(device) : null;
		},
		[devices, wired]
	);

	const groups = useMemo(() => {
		const entries: DeviceEntry[] = [];
		if (pc?.present && pc.percent !== null) {
			entries.push({
				id: "pc",
				name: "This PC",
				kind: "pc",
				wired: false,
				art: null,
				level: pc.percent,
				charging: pc.charging,
				buds: null
			});
		}
		for (const d of devices ?? []) {
			if (!d.connected) continue;
			entries.push({
				id: d.id,
				name: d.name,
				kind: d.kind,
				wired: false,
				art: deviceLookFor(d.name) ?? deviceArtFor(d),
				level: d.battery,
				charging: false,
				buds: buds[d.id] ?? null
			});
		}
		for (const d of wired) {
			const name = usbDisplayName(d);
			const audio = isWiredAudio(d.class);
			entries.push({
				id: d.id,
				name,
				kind: audio ? "audio" : "usb",
				wired: true,
				art: (audio ? deviceLookFor(name) : null) ?? usbArtFor(d),
				level: null,
				charging: false,
				buds: null
			});
		}
		return groupDevices(entries, lowThreshold);
		// looksVersion: a new pick is read from the setting.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [devices, wired, pc, buds, lowThreshold, looksVersion, locale]);

	const isLow = (part: BudLevel) => !part.charging && part.level <= lowThreshold;

	const renderLevels = (entry: DeviceEntry) => {
		if (entry.buds) {
			const parts: [string, BudLevel][] = [];
			if (entry.buds.left) parts.push(["L", entry.buds.left]);
			if (entry.buds.right) parts.push(["R", entry.buds.right]);
			if (entry.buds.case) parts.push([t("ui.app.case"), entry.buds.case]);
			return (
				<div className="bh-meters">
					{parts.map(([label, part]) => (
						<Meter key={label} label={label} part={part} low={isLow(part)} />
					))}
				</div>
			);
		}
		if (entry.level === null)
			return entry.wired ? null : (
				<span className="bh-unknown">{t("ui.connectedDevicesPanel.noBatteryInfo")}</span>
			);
		const part = { level: entry.level, charging: entry.charging };
		return (
			<div className="bh-meters">
				<Meter part={part} low={isLow(part)} />
			</div>
		);
	};

	const subText = (entry: DeviceEntry) => {
		const base = baseSubText(entry);
		return activeOutputFor(entry)
			? `${base} · ${t("ui.connectedDevicesPanel.inUse")}`
			: base;
	};

	const baseSubText = (entry: DeviceEntry) => {
		if (entry.kind === "pc" && pc) return pcStatus(pc);
		if (entry.wired)
			return entry.id === "jack"
				? t("ui.connectedDevicesPanel.headphoneJack")
				: t("ui.connectedDevicesPanel.usb");
		if (entry.buds) return t("ui.connectedDevicesPanel.eachBudAndTheCase");
		return t("notch.commandCenter.connected");
	};

	// The drawing an audio device's popup uses. Picking what Bloom would
	// guess anyway clears the pick, so a later, better guess still applies.
	const renderLooks = (entry: DeviceEntry) => {
		const looks = entry.wired ? WIRED_DEVICE_LOOKS : DEVICE_LOOKS;
		const guess = guessFor(entry);
		return (
			<div
				className="qp-chips bh-looks"
				role="radiogroup"
				aria-label={t("ui.bluetoothPanel.looksLike")}
			>
				<span className="qp-note">{t("ui.bluetoothPanel.looksLike")}</span>
				{looks.map((look) => (
					<button
						key={look.art}
						className={`qp-chip ${entry.art === look.art ? "on" : ""}`}
						role="radio"
						aria-checked={entry.art === look.art}
						onClick={() => {
							setDeviceLook(entry.name, look.art === guess ? null : look.art);
							setLooksVersion((v) => v + 1);
						}}
					>
						{look.label}
					</button>
				))}
			</div>
		);
	};

	const loading = devices === null;
	const empty = !loading && groups.length === 0;

	// The height the notch needs to show everything: the panel's offset and
	// padding, the header, the gap, and the list's full (unclipped) height.
	const measureContent = useCallback(() => {
		const panel = panelRef.current;
		if (!panel || !onContentHeight) return;
		const style = getComputedStyle(panel);
		const body = listRef.current ? listRef.current.scrollHeight : EMPTY_BODY_HEIGHT;
		const height = Math.ceil(
			panel.offsetTop +
				parseFloat(style.paddingTop) +
				(headerRef.current?.offsetHeight ?? 0) +
				(parseFloat(style.rowGap) || 0) +
				body +
				parseFloat(style.paddingBottom)
		);
		if (height === reportedHeight.current) return;
		reportedHeight.current = height;
		onContentHeight(height);
	}, [onContentHeight]);

	useLayoutEffect(measureContent);

	// Rows also change size on their own (a row's "Looks like" choice opening),
	// so watch the list and each group as well as re-measuring on render.
	useEffect(() => {
		const list = listRef.current;
		if (!list) return;
		const observer = new ResizeObserver(measureContent);
		observer.observe(list);
		for (const group of Array.from(list.children)) observer.observe(group);
		return () => observer.disconnect();
	});

	// Lay out against the final height; the expanding shell clips the reveal.
	// Otherwise its intermediate heights briefly make a fitting list scroll.
	return (
		<div
			ref={panelRef}
			className="qp bh"
			style={{ height: height - 36 }}
			onClick={(e) => e.stopPropagation()}
		>
			<div ref={headerRef} className="qp-header">
				{onBack && (
					<button
						className="bh-back"
						aria-label={t("ui.connectedDevicesPanel.backToMusic")}
						onClick={onBack}
					>
						<ChevronLeft />
					</button>
				)}
				<span className="qp-row-icon bh-title-icon">
					<MonitorSmartphone />
				</span>
				<span className="qp-title">{t("ui.connectedDevicesPanel.connectedDevices")}</span>
			</div>
			<div className="qp-body">
				{loading ? (
					<div className="qp-empty">
						<LoaderCircle className="qp-spin" />
					</div>
				) : empty ? (
					<div className="qp-empty">
						<span>{t("ui.connectedDevicesPanel.noDevicesConnected")}</span>
					</div>
				) : (
					<div ref={listRef} className="qp-list bh-list">
						{groups.map((group) => (
							<section key={group.key} className={`bh-group ${group.key}`}>
								<h3 className="bh-group-title">{group.title}</h3>
								<ul>
									{group.entries.map((entry) => {
										const lookable = entry.kind === "audio";
										const open = lookable && expanded === entry.id;
										// Clicking an audio row makes it the output in use; its
										// look is picked from the palette button beside it.
										const output = outputFor(entry);
										const active = output?.is_default ?? false;
										const row = (
											<>
												<span className="bh-art">
													{entry.art ? (
														<DeviceArt art={entry.art} phase="play" runId={0} size={30} still />
													) : (
														<Laptop />
													)}
												</span>
												<span className="qp-row-text">
													<span className="qp-row-name">{entry.name}</span>
													<span className="qp-row-sub">{subText(entry)}</span>
												</span>
												{renderLevels(entry)}
											</>
										);
										return (
											<li
												key={entry.id}
												className={`bh-item${open ? " expanded" : ""}${active ? " in-use" : ""}`}
											>
												{lookable ? (
													<div className="bh-row-line">
														<button
															className="bh-row bh-row-button"
															aria-pressed={output ? active : undefined}
															aria-expanded={output ? undefined : open}
															onClick={() =>
																output
																	? pickOutput(output)
																	: setExpanded(open ? null : entry.id)
															}
														>
															{row}
														</button>
														{output && (
															<button
																className={`bh-looks-toggle${open ? " on" : ""}`}
																aria-label={t("ui.bluetoothPanel.looksLike")}
																aria-expanded={open}
																onClick={() => setExpanded(open ? null : entry.id)}
															>
																<Palette />
															</button>
														)}
													</div>
												) : (
													<div className="bh-row">{row}</div>
												)}
												{open && renderLooks(entry)}
											</li>
										);
									})}
								</ul>
							</section>
						))}
					</div>
				)}
			</div>
		</div>
	);
}
