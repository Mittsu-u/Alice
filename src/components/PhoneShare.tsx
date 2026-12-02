import { useMemo } from "react";
import { ChevronLeft, LoaderCircle } from "lucide-react";
import { t, useTranslation } from "../i18n";
import { encodeQr } from "../qr";
import "./PhoneShare.css";

interface PhoneShareProps {
	/** The address the phone opens, once the server is up. */
	url: string | null;
	error: string | null;
	/** Whether a phone has opened the page. */
	connected: boolean;
	/** On a network Windows marks as Public, where others could see the link. */
	publicNetwork: boolean;
	/** Back to where it was opened from, leaving sharing on. */
	onBack: () => void;
}

/** The link as a QR code: dark modules on a white card, with a quiet zone. */
function QrCode({ text, size }: { text: string; size: number }) {
	const modules = useMemo(() => encodeQr(text), [text]);
	const count = modules.length;
	const quiet = 2;
	const total = count + quiet * 2;
	let path = "";
	modules.forEach((row, y) =>
		row.forEach((dark, x) => {
			if (dark) path += `M${x + quiet} ${y + quiet}h1v1h-1z`;
		})
	);
	return (
		<svg
			className="phone-share-qr"
			width={size}
			height={size}
			viewBox={`0 0 ${total} ${total}`}
			shapeRendering="crispEdges"
			role="img"
			aria-label={text}
		>
			<rect width={total} height={total} fill="#fff" />
			<path d={path} fill="#000" />
		</svg>
	);
}

/**
 * Passing files between this PC and a phone: a QR code with the page's
 * address, what to do with it, and a button to stop. The shelf's files are
 * offered for download; what the phone sends lands in Downloads\Bloom.
 */
export function PhoneShare({ url, error, connected, publicNetwork, onBack }: PhoneShareProps) {
	useTranslation();
	return (
		<div className="phone-share" onClick={(e) => e.stopPropagation()}>
			<div className="phone-share-code">
				{url ? (
					<QrCode text={url} size={104} />
				) : error ? (
					<div className="phone-share-placeholder">!</div>
				) : (
					<div className="phone-share-placeholder">
						<LoaderCircle className="qp-spin" />
					</div>
				)}
			</div>
			<div className="phone-share-text">
				<span className="phone-share-title">{t("ui.phoneShare.title")}</span>
				{error ? (
					<span className="phone-share-error">{error}</span>
				) : (
					<>
						<span className="phone-share-hint">
							{connected ? t("ui.phoneShare.connected") : t("ui.phoneShare.scan")}
						</span>
						{publicNetwork ? (
							<span className="phone-share-warning">{t("ui.phoneShare.publicNetwork")}</span>
						) : (
							<span className="phone-share-hint">{t("ui.phoneShare.howItWorks")}</span>
						)}
					</>
				)}
				<div className="phone-share-actions">
					<button className="phone-share-btn" onClick={onBack}>
						<ChevronLeft size={12} strokeWidth={2.5} />
						{t("ui.phoneShare.back")}
					</button>

				</div>
			</div>
		</div>
	);
}

/**
 * Saving a shelf file: a translucent circle with a gently bobbing down arrow
 * and a thin glowing ring that fills with the progress; then the circle turns
 * green and a check draws itself (or red, with a cross).
 */
export function SaveRing({
	fraction,
	state
}: {
	fraction: number;
	state: "progress" | "done" | "error";
}) {
	const r = 22;
	const length = 2 * Math.PI * r;
	return (
		<svg className={`save-ring ${state}`} viewBox="0 0 52 52" width={48} height={48} aria-hidden="true">
			<circle className="disc" cx="26" cy="26" r={r} />
			{state === "progress" && (
				<>
					<circle className="track" cx="26" cy="26" r={r} />
					<circle
						className="ring"
						cx="26"
						cy="26"
						r={r}
						strokeDasharray={length}
						strokeDashoffset={length * (1 - Math.min(1, Math.max(0, fraction)))}
					/>
					<path className="glyph arrow" d="M26 17v16M20 27l6 6 6-6" />
				</>
			)}
			{state === "done" && <path className="glyph draw" d="M17.5 26.5l6 6 11-12" />}
			{state === "error" && <path className="glyph draw" d="M20 20l12 12M32 20l-12 12" />}
		</svg>
	);
}
