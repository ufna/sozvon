import { useEffect, useRef } from "react";

import Icon from "@/components/icon.jsx";

import { colors, useAdmin } from "./common.js";

export function Tabs({ value, options, select }) {
	return <div className="tabs">{options.map(([ key, title ]) => <button key={key} aria-pressed={key === value} onClick={() => select(key)}>{title}</button>)}</div>;
}

export function Card({ name, icon, tone = 0, value, note }) {
	return <section className="kpi" style={{ "--tone": colors[tone] }}>
		<div className="row"><Icon name={icon} size={18}/>{name}</div>
		<div className="big">{value ?? "—"}</div><small>{note}</small>
	</section>;
}

export function Head({ title, note, children }) {
	return <div className="hero spread"><div><h1>{title}</h1>{note && <p>{note}</p>}</div>{children}</div>;
}

export function Empty({ error, status }) {
	const { t } = useAdmin();
	const text = error || status === "unavailable" ? t("Не удалось получить данные", "Data unavailable") :
		status === "unconfigured" ? t("История доступна после подключения Prometheus", "Connect Prometheus to see historical data") :
			status ? t("За этот период данных нет", "No data for this period") : t("Загрузка…", "Loading…");
	return <div className="empty" role="status">{text}</div>;
}

export function Confirm({ title, children, danger, submit, close }) {
	const { t } = useAdmin();
	const dialog = useRef();
	useEffect(() => {
		dialog.current.showModal();
	}, []);
	return <dialog ref={dialog} onCancel={(event) => {
		event.preventDefault(); close();
	}} aria-labelledby="modal-heading">
		<form onSubmit={submit}>
			<h2 id="modal-heading">{title}</h2>
			{children}
			<div className="buttonrow">
				<button type="button" onClick={close}>{t("Отмена", "Cancel")}</button>
				<button type="submit" className={danger ? "destructive" : "primary"}>{t("Подтвердить", "Confirm")}</button>
			</div>
		</form>
	</dialog>;
}
