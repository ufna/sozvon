import { useState } from "react";

import Icon from "@/components/icon.jsx";

import { colors, date, formats, number, request, useAdmin, useQuery } from "./common.js";
import { Card, Confirm, Empty, Head, Tabs } from "./controls.jsx";

const sum = (values) => values.reduce((a, b) => a + b, 0);
const formatNames = (t) => [ t("Через сервер", "Server"), "P2P", "Sozvon Pro" ];

function Formats({ values, hours, now = false }) {
	const { t, lang } = useAdmin();
	const [ hover, highlight ] = useState(null);
	const [ pinned, pin ] = useState(null);
	const total = sum(values);
	const active = hover ?? pinned;
	const percent = (i) => total ? values[i] / total * 100 : 0;
	const title = (i) => number(values[i], lang) + (hours ? t(" ч", " h") : "");
	const names = formatNames(t);
	const toggle = (i) => pin(pinned === i ? null : i);
	return <section className="overviewRing" onMouseLeave={() => highlight(null)}>
		<h2>{now ? t("Комнаты сейчас", "Rooms now") : t("Форматы созвонов", "Call formats")}</h2>
		<div className="donut">
			<svg viewBox="0 0 120 120" aria-hidden="true">
				<circle cx="60" cy="60" r="48" stroke="var(--line)" strokeWidth="11" fill="none"/>
				{values.map((v, i) => v > 0 && <circle key={i} cx="60" cy="60" r="48" pathLength="100" fill="none"
					className={active === i ? "arc selected" : "arc"} data-format={formats[i]} transform="rotate(-90 60 60)"
					stroke={colors[i]} opacity={active === null || active === i ? 1 : 0.35}
					strokeDasharray={Math.max(0.05, percent(i) - (v === total ? 0 : 0.38)) + " 100"}
					strokeDashoffset={-sum(values.slice(0, i)) * 100 / total}
					onMouseEnter={() => highlight(i)} onMouseLeave={() => highlight(null)} onClick={() => toggle(i)}/>)}
			</svg>
			<div><strong>{active === null ? number(total, lang) + (hours ? t(" ч", " h") : "") : title(active)}</strong>
				<small>{active === null ? t("всего", "total") : names[active]}</small></div>
		</div>
		<div className="legend">{names.map((name, i) => <button key={i} className="spread" aria-pressed={pinned === i}
			data-selected={active === i} style={{ "--tone": colors[i] }} onMouseEnter={() => highlight(i)} onMouseLeave={() => highlight(null)}
			onFocus={() => highlight(i)} onBlur={() => highlight(null)} onClick={() => toggle(i)}>
			<span className="swatch"><i/>{name}</span><strong>{title(i)} <small>{number(percent(i), lang)}%</small></strong>
		</button>)}</div>
	</section>;
}

function Usage({ metric, period, live }) {
	const { t, lang } = useAdmin();
	const { data, error } = useQuery("overview", { metric, period }, 120000);
	const [ index, select ] = useState(null);
	const hours = metric === "hours";
	const series = data?.series || [];
	const scale = hours ? 3600 : 1;
	const values = series.map((p) => formats.every((key) => p[key] != null) ? sum(formats.map((key) => p[key])) / scale : null);
	const rows = series.filter((_, i) => values[i] != null);
	if (!rows.length) return <div className={live ? "grid split" : ""}>
		<section><Empty status={data?.status} error={error}/></section>
		{live && <Formats now values={formats.map((key) => live[key])}/>}
	</div>;
	const totals = formats.map((key) => sum(rows.map((p) => p[key])) / scale);
	const peak = Math.ceil(Math.max(1, ...values) / 3) * 3;
	const current = index ?? values.findLastIndex((n) => n != null);
	const text = (value) => number(value, lang) + (hours ? t(" ч", " h") : "");
	return <div className="grid split"><section>
		<div className="charthead"><div className="big">{text(sum(totals))}</div>
			<p>{date(series[0].at, lang)} — {date(series.at(-1).at, lang)} UTC</p></div>
		<div className="chart" style={{ "--tone": colors[hours ? 1 : 0] }}>
			{[ 0, 1, 2, 3 ].map((n) => <div key={n} className="line" style={{ bottom: n * 100 / 3 + "%" }}><span>{number(peak * n / 3, lang)}</span></div>)}
			<div className="bars">{values.map((v, i) => <button key={i} className="bar" aria-pressed={current === i}
				onMouseEnter={() => select(i)} onFocus={() => select(i)} onClick={() => select(i)}
				aria-label={date(series[i].at, lang) + ", " + text(v)}><i style={{ "--height": (v || 0) * 100 / peak + "%" }}/></button>)}</div>
		</div>
		<div className="dates" style={{ "--days": period }}>{series.map(({ at }, i) => (period === 7 || [ 1, 6, 12, 17, 23, 28 ].includes(i)) &&
			<span key={at} style={{ gridColumn: i + 1 }}>{new Date(at).getUTCDate()}</span>)}</div>
		<div className="tip"><b>{date(series[current].at, lang)}</b> &nbsp; {text(values[current])}</div>
		{rows.length !== period && <small>{t("Есть пропуски в данных", "Some days are missing")}</small>}
	</section><Formats values={totals} hours={hours}/></div>;
}

export function Overview() {
	const { t, lang, titles, navigate } = useAdmin();
	const { data, error } = useQuery("now", {}, 10000);
	const [ period, setPeriod ] = useState(7);
	const [ metric, setMetric ] = useState("calls");
	const count = (values) => data?.live && values ? sum(Object.values(values)) : null;
	const unit = t("дней", "days");
	return <>
		<Head title={t("Сейчас в Sozvon", "Sozvon now")} note={data && new Date(data.at).toLocaleTimeString(lang)}>
			<button className="link" onClick={() => navigate("activity")}>{titles.activity} <Icon name="arrow" size={17}/></button>
		</Head>
		{(error || data?.live === false) && <p role="alert">{t("Нет данных LiveKit", "LiveKit data unavailable")}</p>}
		<div className="grid four">
			<Card name={t("Комнаты", "Rooms")} value={count(data?.open)} icon="video"
				note={t("С двумя и более", "With 2+ connections") + " — " + number(count(data?.rooms), lang)}/>
			<Card name={t("Подключения", "Connections")} value={count(data?.people)} icon="users" tone={1} note={"P2P — " + number(data?.people.p2p, lang)}/>
			<Card name={t("Идёт запись", "Recording")} icon="record" tone={3} value={data?.takes?.recording} note={t("Активные записи", "Active recordings")}/>
			<Card name={t("Обработка", "Processing")} value={data?.takes?.pending} icon="recordings" tone={2} note={t("Медиа и ИИ", "Media and AI")}/>
		</div>
		<div className="toolbar spread"><h2>{t("Использование", "Usage")}</h2>
			<div className="row"><Tabs value={metric} options={[ [ "calls", t("Созвоны", "Calls") ], [ "hours", t("Часы участия", "Participant hours") ] ]} select={setMetric}/>
				<Tabs value={period} options={[ [ 7, "7 " + unit ], [ 30, "30 " + unit ] ]} select={setPeriod}/></div>
		</div>
		<Usage key={metric + period} period={period} metric={metric} live={data?.live && data.open}/>
		<p className="helpText">{t("В истории учитываются созвоны от двух подключений за полные дни UTC. Для P2P учитываем подключения к сигналингу.", "History counts calls with two or more connections over full UTC days. P2P uses signaling connections.")}</p>
	</>;
}

function Trend({ metric, period, unit }) {
	const { t, lang } = useAdmin();
	const { data, error } = useQuery("activity", { metric, period }, 30000);
	const series = data?.series || [];
	const values = series.map((p) => p.value).filter((v) => v != null);
	if (!values.length) return <Empty error={error} status={data?.status}/>;
	const top = unit === "%" ? 100 : Math.max(1, Math.ceil(Math.max(...values) * 1.15));
	const line = series.map((p, i) => p.value == null ? "" : (series[i - 1]?.value != null ? "L" : "M") + i * 1000 / (series.length - 1) + " " + (138 - 134 * p.value / top)).join(" ");
	const label = (n) => n == null ? "—" : number(n, lang) + unit;
	const tick = (n) => new Date(n).toLocaleString(lang, period === 604800 ? { day: "numeric", month: "short" } : { hour: "2-digit", minute: "2-digit", hour12: false });
	return <>
		<div className="traceHead"><div className="row"><span>{t("Последнее", "Latest")} <b>{label(series.at(-1).value)}</b></span>
			<span>{t("Пик", "Peak")} <b>{label(Math.max(...values))}</b></span></div></div>
		<div className="lineChart">
			<svg viewBox="0 0 1000 140" preserveAspectRatio="none" width="100%" height="134" fill="none">
				<path d="M0 4H1000 M0 71H1000 M0 138H1000" stroke="#fff" opacity=".09" vectorEffect="non-scaling-stroke"/>
				<path d={line} stroke={colors[0]} strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke"/>
			</svg>
			<div className="scale"><span>{top}</span><span>{number(top / 2, lang)}</span><span>0</span></div>
		</div>
		<div className="ticks">{[ 0, 15, 30, 45, 60 ].map((i) => <span key={i}>{tick(series[i].at)}</span>)}</div>
	</>;
}

export function Activity() {
	const { t, titles, session } = useAdmin();
	const [ period, setPeriod ] = useState(3600);
	const [ metric, setMetric ] = useState(session.node ? "cpu" : "connections");
	const options = [ [ "connections", t("Подключения", "Connections") ], [ "latency", "API p95", t(" мс", " ms") ] ];
	if (session.node) options.push([ "cpu", "CPU", "%" ], [ "ram", t("Память", "RAM"), "%" ], [ "net", t("Отдача", "Upload"), t(" Мбит/с", " Mbps") ], [ "disk", t("Диск", "Disk"), "%" ]);
	return <>
		<Head title={titles.activity} note={[ "connections", "latency" ].includes(metric) ? "Sozvon" : t("Весь сервер", "Entire server")}>
			<Tabs value={period} select={setPeriod} options={[ [ 3600, t("Час", "Hour") ], [ 86400, t("Сутки", "Day") ], [ 604800, t("7 дней", "7 days") ] ]}/>
		</Head>
		<section className="trace">
			<Tabs value={metric} select={setMetric} options={options}/>
			<Trend key={metric + period} metric={metric} period={period} unit={options.find(([ key ]) => key === metric)?.[2] || ""}/>
		</section>
	</>;
}

export function Storage() {
	const { t, titles, navigate, onError, notify } = useAdmin();
	const [ version, reload ] = useState(0);
	const { data, error } = useQuery("storage", {}, 15000, version);
	const [ ask, show ] = useState(false);
	const [ busy, loading ] = useState(false);
	async function sweep(event) {
		event.preventDefault();
		if (busy) return;
		loading(true);
		try {
			const result = await request("sweep");
			notify(result.expired ? t("Часть файлов ещё ожидает удаления", "Some files are still pending removal") : t("Очистка завершена", "Cleanup complete"));
			reload(version + 1);
		} catch (e) {
			onError(e); notify(t("Ошибка очистки", "Cleanup failed"));
		} finally {
			loading(false); show(false);
		}
	}
	return <>
		<Head title={titles.storage} note={t("8 часов после остановки записи на всех тарифах", "8 hours after recording ends on every plan")}/>
		{error ? <Empty error/> : <div className="grid four">
			<Card name={t("Готовые записи", "Finished")} value={data?.finished} icon="recordings" note={t("Включая сбои", "Includes failed takes")}/>
			<Card name={t("Обработка", "Processing")} value={data?.pending} icon="stage" tone={2} note={t("Медиа и ИИ", "Media and AI")}/>
			<Card name={t("Идёт запись", "Recording")} value={data?.recording} icon="record" tone={1} note={t("Активные записи", "Active recordings")}/>
			<Card name={t("Просрочено", "Expired")} value={data?.expired} tone={3} icon="history" note={t("Ожидают удаления", "Awaiting deletion")}/>
		</div>}
		<section className="profileFoot"><div><h2>{t("Очистка", "Cleanup")}</h2><p>{t("Удалить просроченные материалы. Текущие записи продолжатся.", "Remove expired materials. Active recordings continue.")}</p></div>
			<button className="danger" disabled={!data?.expired || busy} onClick={() => show(true)}>{t("Очистить", "Clean up")}</button></section>
		{data?.legacy > 0 && <p role="alert">{t("Записи без срока удаления", "Recordings without a deadline")} — {data.legacy}</p>}
		<section className="profileFoot"><h2>{t("Очистка по аккаунту", "Cleanup by account")}</h2><button className="link" onClick={() => navigate("users")}>{titles.users} <Icon name="arrow" size={17}/></button></section>
		{ask && <Confirm danger title={t("Удалить просроченные материалы?", "Remove expired materials?")} submit={sweep} close={() => !busy && show(false)}>
			<p>{t("Видео, аудио и результаты ИИ будут удалены безвозвратно.", "Video, audio and AI outputs will be permanently deleted.")}</p>
		</Confirm>}
	</>;
}
