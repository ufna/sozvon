import React, { useRef, useState } from "react";

import Bird from "@/components/bird.jsx";
import Icon from "@/components/icon.jsx";
import { birdStyle, FEATHERS, validColor } from "@/utils/bird-color.js";
import { t } from "@/utils/locale.js";

function fromHex(hex) {
	const [ r, g, b ] = hex.slice(1).match(/../g).map((pair) => parseInt(pair, 16) / 255);
	const v = Math.max(r, g, b);
	const delta = v - Math.min(r, g, b);
	const sector = !delta ? 0 : v === r ? (g - b) / delta : v === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
	return { h: (sector * 60 + 360) % 360, s: v ? delta / v : 0, v };
}

function toHex({ h, s, v }) {
	return "#" + [ 5, 3, 1 ].map((n) => {
		const k = (n + h / 60) % 6;
		const level = v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
		return Math.round(255 * level).toString(16).padStart(2, "0");
	}).join("");
}

const clamp = (x) => Math.min(1, Math.max(0, x));

export default function BirdPicker({ color, onChange }) {
	const dialog = useRef(null);
	const [ hsv, setHsv ] = useState(() => fromHex(color));
	const [ text, setText ] = useState(color);
	const { h, s, v } = hsv;

	function update(next) {
		setHsv(next);
		setText(toHex(next));
	}

	function point(e) {
		const rect = e.currentTarget.getBoundingClientRect();
		update({ h, s: clamp((e.clientX - rect.x) / rect.width), v: clamp(1 - (e.clientY - rect.y) / rect.height) });
	}

	function step(e) {
		const amount = e.shiftKey ? 0.1 : 0.01;
		const dx = Number(e.key === "ArrowRight") - Number(e.key === "ArrowLeft");
		const dy = Number(e.key === "ArrowUp") - Number(e.key === "ArrowDown");
		if (!dx && !dy) return;
		e.preventDefault();
		update({ h, s: clamp(s + amount * dx), v: clamp(v + amount * dy) });
	}

	return <>
		<div className="feathers" role="group" aria-label={t("conference.color")}>
			{FEATHERS.map((hex) => <button key={hex} style={{ "--sample": hex }} aria-pressed={color === hex} aria-label={t("conference.color") + " " + hex} onClick={() => onChange(hex)} />)}
			<button className="custom-feather" aria-pressed={!FEATHERS.includes(color)} aria-label={t("conference.custom_color")} onClick={() => {
				update(fromHex(color));
				dialog.current.showModal();
			}}><Icon name="plus" size={16} /></button>
		</div>
		<dialog ref={dialog} className="bird-picker" aria-label={t("conference.color")} onClick={(e) => {
			if (e.target === e.currentTarget) dialog.current.close();
		}}>
			<form style={{ ...birdStyle(toHex(hsv)), "--hue": `hsl(${h} 100% 50%)` }} onSubmit={(e) => {
				e.preventDefault();
				if (validColor(text)) {
					onChange(text.toLowerCase());
					dialog.current.close();
				}
			}}>
				<header><strong>{t("conference.color")}</strong><button type="button" aria-label={t("common.close")} onClick={() => dialog.current.close()}><Icon name="close" /></button></header>
				<div className="ink-plane" role="group" tabIndex={0} aria-label={t("conference.custom_color")} onKeyDown={step}
					onPointerDown={(e) => {
						e.currentTarget.setPointerCapture(e.pointerId);
						point(e);
					}}
					onPointerMove={(e) => {
						if (e.currentTarget.hasPointerCapture(e.pointerId)) point(e);
					}}>
					<span style={{ left: s * 100 + "%", top: (1 - v) * 100 + "%" }} />
				</div>
				<input className="hue" type="range" aria-label={t("conference.hue")} min="0" max="360" value={h} onChange={(e) => update({ ...hsv, h: e.target.valueAsNumber })} />
				<label><Bird />HEX<input aria-label="HEX" autoComplete="off" maxLength={7} spellCheck={false} aria-invalid={!validColor(text)} value={text} onFocus={(e) => e.target.select()} onChange={(e) => {
					const value = e.target.value.replace(/^([^#])/, "#$1");
					setText(value);
					if (validColor(value)) setHsv(fromHex(value));
				}} /></label>
				<button type="submit" disabled={!validColor(text)}>{t("common.done")}</button>
			</form>
		</dialog>
	</>;
}
