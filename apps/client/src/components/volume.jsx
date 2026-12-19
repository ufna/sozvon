import { runInAction } from "mobx";
import React, { useId, useRef } from "react";

import Icon from "@/components/icon.jsx";
import root from "@/data/root-data.js";
import { useData } from "@/utils/data-hook.js";
import { t } from "@/utils/locale.js";

function useLevel(identity) {
	return useData(() => identity ? root.settings.usersVolumes[identity] ?? 1 : root.settings.masterVolume ?? 1, [ identity ]);
}

export function VolumeSlider({ identity }) {
	const level = useLevel(identity);
	const previous = useRef(1);
	function setLevel(value) {
		if (!value && level) previous.current = level;
		runInAction(() => {
			if (identity) root.settings.usersVolumes[identity] = value;
			else root.settings.masterVolume = value;
			root.settings.save();
		});
	}
	return <div className="volume-row" data-no-driving-gesture>
		<button type="button" aria-label={t(level ? "conference.mute" : "conference.unmute")} aria-pressed={level === 0} onClick={() => setLevel(level ? 0 : previous.current)}>
			<Icon name={level ? "volume" : "volumeOff"} size={18} />
		</button>
		<input type="range" min="0" max="1" step="0.05" value={level} style={{ "--level": level * 100 + "%" }} onChange={(e) => setLevel(e.target.valueAsNumber)} aria-label={t("tooltip.volume")} />
		<span>{Math.round(level * 100)}%</span>
	</div>;
}

export function VolumeButton({ identity, className }) {
	const level = useLevel(identity);
	const id = useId();
	const button = useRef(null);
	function place(e) {
		if (e.newState !== "open") return;
		const rect = button.current.getBoundingClientRect();
		const left = Math.max(6, Math.min(rect.left + rect.width / 2 - 122, window.innerWidth - 250));
		const top = rect.bottom + 76 < window.innerHeight ? rect.bottom + 6 : rect.top - 68;
		e.currentTarget.style.left = left + "px";
		e.currentTarget.style.top = top + "px";
	}
	return <>
		<button type="button" ref={button} className={className} popoverTarget={id} aria-label={t("tooltip.volume")} title={t("tooltip.volume")} data-muted={level === 0}>
			<Icon name={level ? "volume" : "volumeOff"} size={identity ? 17 : 22} />
		</button>
		<div id={id} className="volume-panel" popover="auto" onBeforeToggle={place}>
			<VolumeSlider identity={identity} />
		</div>
	</>;
}
