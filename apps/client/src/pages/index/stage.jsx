import { Track } from "livekit-client";
import { runInAction } from "mobx";
import React, { useEffect, useRef, useState } from "react";

import Bird from "@/components/bird.jsx";
import Brand from "@/components/brand.jsx";
import Icon from "@/components/icon.jsx";
import appConfig from "@/config.js";
import { LiveKitRoomController } from "@/controllers/livekit-room-controller.js";
import root from "@/data/root-data.js";
import { UserData } from "@/data/user-data.js";
import { FEATHERS } from "@/utils/bird-color.js";
import { copyText } from "@/utils/clipboard.js";
import { useData } from "@/utils/data-hook.js";
import { getLocale, t } from "@/utils/locale.js";
import { generateRoboName } from "@/utils/user-generator.js";

import page from "./page.module.css";
import s from "./stage.module.css";
import StageDrawer from "./stage-drawer.jsx";

const reactions = [ "👏", "❤️", "👍", "🔥", "😂", "🎉" ];
const label = (name) => t("stage." + name);
const credential = (id) => "stage.key." + id;
const moderator = (role) => role === "owner" || role === "host";
const stamp = (seconds) => Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");

const stageUrl = new URL(appConfig.serverUrl + "room/stage/", location.href);
// Keep the session cookie same-site for either local development address.
const loopback = [ "127.0.0.1", "localhost" ];
if (appConfig.devMode && loopback.includes(location.hostname) && loopback.includes(stageUrl.hostname)) stageUrl.hostname = location.hostname;

async function api(id, op, data = {}) {
	const secret = id && localStorage.getItem(credential(id));
	const res = await fetch(stageUrl.href + (id ? id + "/" : "") + op, {
		method: "POST", credentials: "include", keepalive: op === "leave", headers: { "Content-Type": "application/json", ...(secret && { Authorization: "Bearer " + secret }) },
		body: JSON.stringify(data),
	});
	if (!res.ok) throw new Error(String(res.status));
	return op === "file" ? res.blob() : res.json();
}

function remember(id, secret, title) {
	if (secret) localStorage.setItem(credential(id), secret);
	const history = JSON.parse(localStorage.getItem("stage.history") || "[]");
	localStorage.setItem("stage.history", JSON.stringify([ { id, title }, ...history.filter((e) => e.id !== id) ].slice(0, 25)));
}

function Panel({ title, children, close, action, wide = false }) {
	const ref = useRef(null);
	useEffect(() => {
		ref.current.showModal();
	}, []);
	return <dialog className={s.panel} data-wide={wide} aria-label={title} ref={ref} onClose={close} onClick={(e) => {
		if (e.target === e.currentTarget) ref.current.close();
	}}>
		<div>
			<header><h2>{title}</h2>{action}<button aria-label={t("common.close")} onClick={close}><Icon name="close" /></button></header>
			{children}
		</div>
	</dialog>;
}

function suggestion() {
	const pick = (items) => items[Math.floor(Math.random() * items.length)];
	const words = getLocale() === "ru" ? [
		[ "Лунный", "Секретный", "Солнечный", "Звёздный", "Лимонный", "Космический", "Сонный", "Бархатный", "Бодрый", "Радужный" ],
		[ "слёт", "клуб", "совет", "джем", "пикник", "парад", "квартет", "штаб" ],
		[ "пингвинов", "туканов", "сов", "фламинго", "синиц", "воробьёв", "какаду", "стрижей", "киви", "колибри", "пеликанов" ],
	] : [
		[ "Moonlit", "Secret", "Sunny", "Starlight", "Lemon", "Cosmic", "Sleepy", "Velvet", "Electric", "Rainbow" ],
		[ "Penguin", "Toucan", "Owl", "Flamingo", "Puffin", "Sparrow", "Cockatoo", "Kiwi", "Hummingbird", "Pelican" ],
		[ "Club", "Council", "Jam", "Picnic", "Parade", "Quartet", "Party", "Rally" ],
	];
	return words.map(pick).join(" ");
}

function ModeBirds({ slides }) {
	return <span className={s.art} aria-hidden="true">
		{slides ? <svg viewBox="0 0 64 48" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
			<path d="M17 6h44m-40 0v26h36V6M39 32v7m-6 5 6-5 6 5" />
			<path d="m29 23 6-6 6 4 8-9m-6 0h6v6" />
		</svg> : <Bird flip />}
		<Bird />
	</span>;
}

function SignIn({ features, update }) {
	const [ email, setEmail ] = useState("");
	const [ sent, setSent ] = useState(false);
	const [ busy, setBusy ] = useState(false);
	const [ error, setError ] = useState("");
	async function submit(e) {
		e.preventDefault();
		if (busy) return;
		setBusy(true);
		setError("");
		try {
			const code = new FormData(e.currentTarget).get("pin");
			const data = await api(null, sent ? "account/verify" : "account/request", { email, code, lang: getLocale() });
			if (sent) update({ ...features, ...data });
			else setSent(true);
		} catch (err) {
			setError(label(err.message === "429" ? "later" : sent ? "badCode" : "error"));
		} finally {
			setBusy(false);
		}
	}
	return <form className={s.form} onSubmit={submit}>
		{sent ? <>
			<p className={s.address}>{email}</p>
			<input key="pin" autoFocus name="pin" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required autoComplete="one-time-code" placeholder={label("pin")} aria-label={label("pin")} />
			{features.localMail && <a className={s.mail} href="http://127.0.0.1:8025/" target="_blank" rel="noreferrer">{label("inbox")} ↗</a>}
		</> : <input key="email" autoFocus name="email" type="email" autoComplete="email" readOnly={busy} maxLength={254} required value={email} onChange={(e) => setEmail(e.target.value)} placeholder={label("email")} aria-label={label("email")} />}
		{error && <p role="alert">{error}</p>}
		<button className={s.primary} disabled={busy}>{label(sent ? "login" : "sendCode")}</button>
		{sent && <button type="button" disabled={busy} onClick={() => {
			setSent(false); setError("");
		}}>{label("changeEmail")}</button>}
	</form>;
}

const planName = (id) => id === "studio" ? "Studio" : id === "trial" ? label("trial") : "Pro";
const price = (item) => "$" + item.price;
const minutes = (n) => n >= 60 && n % 60 === 0 ? (n / 60) + " " + label("hourUnit") : n + " " + label("minuteUnit");
function questions(count) {
	const category = new Intl.PluralRules(getLocale()).select(count);
	return count + " " + label(category === "one" ? "aiQuestion" : category === "few" ? "aiFew" : "aiQuestions");
}

function Plans({ features, selected, select, proceed, pending }) {
	const { subscription: plan, email, plans, publicTrial } = features;
	const current = plan?.active && plans.find((item) => item.id === plan.plan);
	function unavailable(item) {
		return (item.id === "trial" && plan && !plan.trialAvailable) || (current && item.price <= current.price);
	}
	const choice = plans.find((item) => item.id === selected && !unavailable(item)) || plans.find((item) => !unavailable(item));
	const contact = publicTrial && choice && choice.id !== "trial";
	return <div className={s.form}>
		<div className={s.offer}>
			<ModeBirds slides />
			<div><strong>{label("organizer")}</strong><p>{label("included")}</p>
				{features.recordingHours && <p>{label("retention").replace("{hours}", features.recordingHours)}</p>}
			</div>
		</div>
		<div className={s.plans}>
			{plans.map((item) => <button key={item.id} aria-pressed={choice === item} disabled={!!unavailable(item) || pending} onClick={() => select(item.id)}>
				<strong>{planName(item.id)}</strong>
				<span>{price(item)} <small>/ {item.days} {label("days")}</small></span>
				<small>{minutes(item.minutes)} {label("transcription")}<span>{questions(item.questions)}</span></small>
				{current === item ? <em>{label("current")}</em> : item.id === "trial" && unavailable(item) ? <em>{label("used")}</em> : null}
			</button>)}
		</div>
		{contact ? <a className={s.contact} href={"mailto:dev@sozvon.now?subject=" + encodeURIComponent("Sozvon " + planName(choice.id))}>
			{label("contactSales")} <strong>dev@sozvon.now</strong>
		</a> : !email ? <button className={s.primary} disabled={!features.login} onClick={() => proceed(choice)}>{label("login")}</button> :
			!publicTrial && !plan?.demo ? <p>{label("checkoutUnavailable")}</p> :
				choice && <button className={s.primary} disabled={pending || plan.busy} onClick={() => proceed(choice)}>
					{choice.id === "trial" ? label("startTrial") : label(plan.plan === choice.id ? "renewPlan" : "getPlan") + " " + planName(choice.id)}
				</button>}
		<p className={s.fineprint}>{plan?.busy ? label("aiBusy") : !features.ai ? label("aiUnavailable") :
			choice?.id === "trial" ? label("trialOnce") : plan?.demo ? label("demoTerms") : label("guestsFree")}</p>
	</div>;
}

function PlanStatus({ plan }) {
	if (!plan?.active) return <span className={s.planStatus}>{label(plan?.until ? "expired" : "free")}</span>;
	const date = new Date(plan.until);
	return <time className={s.planStatus} data-active="true" dateTime={date.toISOString()} title={date.toLocaleString(getLocale())}>
		{planName(plan.plan)} {label("until")} {date.toLocaleDateString(getLocale(), { day: "numeric", month: "long" })}
	</time>;
}

function RecentMeetings({ items, create, saved }) {
	const [ adding, setAdding ] = useState(false);
	const [ busy, setBusy ] = useState(false);
	const [ error, setError ] = useState("");
	async function save(e) {
		e.preventDefault();
		if (busy) return;
		setBusy(true);
		setError("");
		try {
			const link = new URL(new FormData(e.currentTarget).get("link").trim(), location.origin);
			const id = link.pathname.match(/^\/stage\/([a-f0-9-]{36})\/?$/i)?.[1];
			if (!id || link.origin !== location.origin) throw new Error("invalid");
			const data = await api(null, "account/save", { id: id.toLowerCase() });
			saved(data.history);
			setAdding(false);
		} catch (err) {
			setError(label([ "401", "429", "500" ].includes(err.message) ? "error" : "badInvite"));
		} finally {
			setBusy(false);
		}
	}
	return <section className={s.history}>
		<div className={s.recentActions}>
			<button className={s.primary} onClick={create}><Icon name="plus" size={18} />{label("newMeeting")}</button>
			<button aria-expanded={adding} onClick={() => {
				setAdding(!adding); setError("");
			}}><Icon name="link" size={17} />{label("byLink")}</button>
		</div>
		{adding && <form className={s.row} onSubmit={save}>
			<input name="link" autoFocus autoComplete="off" placeholder={label("inviteLink")} aria-label={label("inviteLink")} required />
			<button disabled={busy}>{label("add")}</button>
		</form>}
		{error && <p role="alert">{error}</p>}
		{items.length ? <div className={s.recentList}>{items.map((item) => <a href={"/stage/" + item.id} key={item.id}>
			{item.title}<Icon name="arrow" size={16} />
		</a>)}</div> : <p>{label("emptyRecent")}</p>}
	</section>;
}

export function StageHome() {
	const [ view, setView ] = useState("");
	const [ selection, select ] = useState("trial");
	const [ features, setFeatures ] = useState(null);
	const [ pending, setPending ] = useState(false);
	const [ error, setError ] = useState("");
	const [ mode, setMode ] = useState("presentation");
	const [ suggested, setSuggested ] = useState("");
	const [ draft, setDraft ] = useState(null);
	const local = JSON.parse(localStorage.getItem("stage.history") || "[]");
	const history = [ ...features?.history || [], ...local.filter((h) => !features?.history?.some((item) => item.id === h.id)) ];
	const signedIn = !!features?.email;
	const plan = features?.subscription;
	const selected = features?.plans?.find((item) => item.id === selection);
	const comparing = view === "plans" || (signedIn && view === "create" && !plan?.active);
	function show(next) {
		setError("");
		setView(next);
	}
	function choose(item) {
		select(item.id);
		if (!signedIn) show("create");
		else if (item.id === "trial") changePlan("activate", item.id);
		else show("checkout");
	}
	async function changePlan(action, id) {
		if (pending) return;
		setPending(true);
		try {
			if (action === "logout") {
				await api(null, "account/logout");
				setFeatures({ ...features, email: undefined, subscription: undefined, history: [] });
				setDraft(null); setSuggested(suggestion()); setMode("presentation");
			} else {
				const next = await api(null, features.publicTrial ? "account/trial" : "account/demo", { action, email: features.email, plan: id });
				setFeatures({ ...features, ...next });
			}
			show("create");
		} catch (err) {
			if ([ "401", "409" ].includes(err.message)) return open();
			setError(label("error"));
		} finally {
			setPending(false);
		}
	}
	async function create(e) {
		e.preventDefault();
		const data = new FormData(e.currentTarget);
		const title = data.get("title").trim() || suggested;
		setPending(true);
		try {
			const { id } = await api(null, "create", { mode, title, code: data.get("code") });
			location.assign("/stage/" + id);
		} catch (err) {
			setPending(false);
			if (err.message === "401") return open();
			if (err.message === "402") {
				setFeatures({ ...features, subscription: { ...plan, active: false } });
				setError("");
			} else setError(label(err.message === "403" ? "denied" : "error"));
		}
	}
	async function open() {
		if (pending) return;
		setPending(true);
		setSuggested(suggestion()); setDraft(null); setError(""); select("trial");
		try {
			const options = await api(null, "options");
			setFeatures(options);
			if (!options.login) setError(label("loginUnavailable"));
		} catch {
			setFeatures(null);
			setError(label("error"));
		} finally {
			setPending(false);
			setView("create");
		}
	}
	const title = comparing ? label("plans") : view === "recent" ? label("recent") : view === "account" ? label("account") : view === "checkout" ? label("checkout") :
		features?.login && !signedIn ? label("loginTitle") : "Sozvon Pro";
	return <>
		<button className={s.open} onClick={open} aria-busy={pending}><Icon name="screen" size={18} />{label("presentation")}<small>Pro</small></button>
		{view && <Panel title={title} close={() => setView("")}
			action={view !== "create" ? <button aria-label="Sozvon Pro" disabled={pending} onClick={() => show(view === "checkout" && plan?.active ? "plans" : "create")}><Icon name="back" /></button> :
				signedIn && <button aria-label={label("recent")} title={label("recent")} onClick={() => show("recent")}><Icon name="history" /></button>}>
			{features && !signedIn && view === "create" && <>
				{features.login && <SignIn features={features} update={setFeatures} />}
				<button className={s.browse} onClick={() => show("plans")}>{label("browsePlans")} <Icon name="arrow" size={16} /></button>
			</>}
			{signedIn && (view === "create" || comparing) && <div className={s.profileLine}>
				<button type="button" className={s.profile} aria-label={label("account") + ", " + features.email} onClick={() => show("account")}>
					<Icon name="account" size={16} /><span>{features.email}</span><Icon name="arrow" size={14} />
				</button>
				{comparing ? <PlanStatus plan={plan} /> : <button className={s.browse} onClick={() => show("plans")}>{label("plans")} <Icon name="arrow" size={15} /></button>}
			</div>}
			{plan?.active && [ "create", "plans", "account" ].includes(view) && <div className={s.balance}>
				{view === "create" && <PlanStatus plan={plan} />}
				<span>{plan.busy ? label("aiBusy") : label("aiLeft") + " " + minutes(plan.minutesLeft) + " " + label("transcription")}</span>
				{view !== "create" && <span>{questions(plan.questionsLeft)}</span>}
			</div>}
			{signedIn && view === "account" && <div className={s.form}>
				<div className={s.account}><strong>{features.email}</strong><PlanStatus plan={plan} /></div>
				{plan?.active && plan.demo && <button disabled={pending} onClick={() => changePlan("expire")}>{label("expireDemo")}</button>}
				<button onClick={() => show(plan?.active ? "plans" : "create")}>{label("browsePlans")}</button>
				<button className={s.danger} disabled={pending} onClick={() => changePlan("logout")}>{label("logout")}</button>
			</div>}
			{signedIn && view === "checkout" && plan?.demo && selected && <div className={s.form}>
				<div className={s.order}>
					<strong>Sozvon {planName(selected.id)}</strong><strong>{price(selected)}</strong>
					<p>{selected.days} {label("days")} / {minutes(selected.minutes)} {label("transcription")}</p>
					<p className={s.address}>{features.email}</p>
				</div>
				<button className={s.primary} disabled={pending} onClick={() => changePlan("activate", selected.id)}>{label("confirmDemo")}</button>
				<p className={s.fineprint}>{label("noCharge")}</p>
			</div>}
			{comparing && <Plans features={features} selected={selection} select={select} proceed={choose} pending={pending} />}
			{signedIn && view === "create" && plan?.active && <form onSubmit={create} className={s.form}>
				<div className={s.switch}>{[ "presentation", "call" ].map((key) => <button key={key} type="button" aria-pressed={mode === key} onClick={() => setMode(key)}>
					<ModeBirds slides={key === "presentation"} />{label(key)}
				</button>)}</div>
				<div className={s.titleField}>
					<input name="title" placeholder={label("title")} aria-label={label("title")} maxLength={100}
						value={draft ?? suggested} onChange={(e) => setDraft(e.target.value)}
						onFocus={(e) => {
							if (draft === null) e.currentTarget.select();
						}} />
					<button type="button" title={label("fresh")} aria-label={label("fresh")} onClick={() => {
						let next = suggestion();
						while (next === suggested) next = suggestion();
						setSuggested(next); setDraft(null);
					}}><Icon name="shuffle" size={18} /></button>
				</div>
				{features.protected && <input type="password" name="code" autoComplete="off" placeholder={label("code")} aria-label={label("code")} required />}
				<button className={s.primary} disabled={pending}>{label("create")}</button>
			</form>}
			{error && <p role="alert">{error}</p>}
			{signedIn && view === "recent" && <RecentMeetings items={history} create={() => show("create")}
				saved={(items) => setFeatures({ ...features, history: items })} />}
		</Panel>}
	</>;
}

function Check({ name, children, ...props }) {
	return <label className={s.check}>
		<input type="checkbox" name={name} {...props} />
		<span aria-hidden="true"><Icon name="check" size={16} /></span>
		{children}
	</label>;
}

function RecordForm({ room, send, close }) {
	const [ formats, setFormats ] = useState({ video: true, audio: false, ai: false });
	const quota = room.aiQuota;
	const noAI = !quota?.minutes || quota.busy;
	const [ busy, setBusy ] = useState(false);
	const [ failed, setFailed ] = useState(false);
	async function start(e) {
		e.preventDefault();
		if (busy) return;
		setBusy(true);
		if (await send("record", formats)) close();
		else {
			setBusy(false);
			setFailed(true);
		}
	}
	return <form className={s.form} onSubmit={start}>
		{[ "video", "audio", "ai" ].filter((key) => key !== "ai" || room.features.ai).map((key) => <Check
			key={key} name={key} checked={formats[key]} disabled={busy || (key === "ai" && noAI && !formats.ai)}
			onChange={() => setFormats({ ...formats, [key]: !formats[key] })}>{label(key)}</Check>)}
		{room.features.ai && quota && <p>{quota.busy ? label("aiBusy") : label("aiLeft") + " " + minutes(quota.minutes)}
			{formats.ai && " " + label("aiCap")}</p>}
		{room.features.publicTrial && <p>{label("pilotRecord")}</p>}
		{room.features.recordingHours && <p>{label("deleteAfter").replace("{hours}", room.features.recordingHours)}</p>}
		<p>{label("recordConsent")}{formats.ai && " " + label(room.features.localSpeech ? "consentGiga" : "consentAI")}</p>
		{failed && <p role="alert">{label("recordError")}</p>}
		<button className={s.primary} disabled={busy || (formats.ai && noAI) || !Object.values(formats).some(Boolean)}>{label(busy ? "starting" : "record")}</button>
	</form>;
}

function RecordStatus({ clip, host, stop }) {
	const [ now, setNow ] = useState(Date.now);
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, []);
	const caption = label(clip.video || clip.audio ? "recording" : "aiOnly");
	const timer = stamp(Math.max(0, Math.floor((now - clip.started) / 1000)));
	return <div className={s.recordStatus}>
		<span role="status" aria-label={caption} title={caption}>{clip.ai ? "AI " : ""}{timer}</span>
		{host && <button disabled={!stop} aria-label={label("stop")} title={label("stop")} onClick={stop}><Icon name="stop" size={18} /></button>}
	</div>;
}

// A lobby only needs a wash of motion behind the blur. Sample an already
// published local track, never a camera preview or another participant.
function sampleStage() {
	const local = (source) => document.querySelector("video[data-local-source=\"" + source + "\"]");
	const screen = local(Track.Source.ScreenShare);
	const video = screen || local(Track.Source.Camera);
	if (!video?.videoWidth || video.readyState < 2) return;
	try {
		const canvas = document.createElement("canvas");
		canvas.width = 32;
		canvas.height = 18;
		const ctx = canvas.getContext("2d");
		ctx.drawImage(video, 0, 0, 32, 18);
		const rgb = ctx.getImageData(0, 0, 32, 18).data.filter((_, i) => i % 4 !== 3);
		return { screen: !!screen, pixels: btoa(String.fromCharCode(...rgb)) };
	} catch {
		// A stopped or protected track must not interrupt the presence poll.
		return;
	}
}

function StageFrame({ pixels }) {
	const ref = useRef(null);
	useEffect(() => {
		const ctx = ref.current.getContext("2d");
		const rgb = atob(pixels);
		const frame = ctx.createImageData(32, 18);
		for (let i = 0, j = 0; i < frame.data.length; i++) {
			frame.data[i] = i % 4 === 3 ? 255 : rgb.charCodeAt(j++);
		}
		ctx.putImageData(frame, 0, 0);
	}, [ pixels ]);
	return <canvas ref={ref} width={32} height={18} />;
}

function Entrance({ room, enter, Lobby }) {
	const [ data ] = useState(() => runInAction(() => {
		const user = new UserData();
		user.main = true;
		user.identity = crypto.randomUUID();
		user.name = root.settings.displayName || generateRoboName(user.identity);
		return user;
	}));
	const [ controller ] = useState(() => new LiveKitRoomController());
	const [ cameras, setCameras ] = useState(0);
	const [ consent, setConsent ] = useState(null);
	const take = room.recording;
	const needsConsent = !!take && room.role !== "viewer";
	const [ busy, setBusy ] = useState(false);
	const disableVideo = useData(() => root.settings.disableIncomingVideo);
	const canPresent = moderator(room.role) || room.role === "speaker";
	const disabled = busy || (needsConsent && consent !== take.id);
	useEffect(() => {
		if (!canPresent) return;
		let stopped = false;
		const refresh = () => controller.getDevices(false).then(({ camera }) => {
			if (!stopped) setCameras(camera.length);
		}).catch(() => {});
		refresh();
		navigator.mediaDevices?.addEventListener("devicechange", refresh);
		return () => {
			stopped = true;
			navigator.mediaDevices?.removeEventListener("devicechange", refresh);
			runInAction(() => {
				data.previewCamera = false;
			});
		};
	}, [ canPresent, controller, data ]);

	async function join(devices) {
		if (disabled) return;
		setBusy(true);
		const name = root.settings.displayName || data.name;
		runInAction(() => {
			root.settings.displayName = name;
			root.settings.save();
		});
		if (!await enter({ name, consent }, devices)) setBusy(false);
	}
	const heading = <header className={s.lobbyHeading}>
		<h1>{room.title}</h1>
		<span data-live={room.phase === "live"}>{label(room.role)}</span>
	</header>;
	return <>
		<div aria-hidden="true" className={s.backdrop}>
			{!disableVideo && room.frames?.map((pixels, i) => pixels ? <StageFrame key={i} pixels={pixels} /> :
				<div key={i} style={{ color: FEATHERS[i] }}><Bird /></div>)}
		</div>
		<main className={page.conference_enter + " " + s.entrance} role="region" aria-label={t("conference.prejoin")}>
			<Lobby key={room.role} data={data} lobby={{ controller, canSpeak: canPresent || room.role === "voice",
				hasCamera: canPresent && cameras > 0, canSwapCamera: cameras > 1, heading, join, disabled, busy }}>
				{needsConsent && <div className={s.form}>
					{room.recording && <p className={s.activeNotice}>{label("recording")}{room.recording.ai && " + AI"}</p>}
					<Check name="agree" checked={consent === take.id} onChange={(e) => setConsent(e.target.checked ? take.id : null)}>{label(take.ai ? take.localSpeech ? "agreeGiga" : "agreeAI" : "agree")}</Check>
				</div>}
			</Lobby>
		</main>
	</>;
}

function RecordingConsent({ room, send }) {
	const [ now, setNow ] = useState(Date.now);
	const [ busy, setBusy ] = useState(false);
	const ref = useRef(null);
	const take = room.recording || room.preparing;
	const left = Math.max(0, Math.ceil((room.consentUntil - now) / 1000));
	useEffect(() => {
		ref.current.showModal();
		const timer = setInterval(() => setNow(Date.now()), 500);
		return () => clearInterval(timer);
	}, []);
	useEffect(() => {
		if (!left && !busy) location.replace("/");
	}, [ left, busy ]);
	return <dialog className={s.consent} ref={ref} aria-label={label("consentTitle")} onCancel={(e) => e.preventDefault()}>
		<h2><Icon name="record" />{label(room.recording ? "recording" : "consentTitle")}</h2>
		<p>{label("consentNote")}{take.ai && " " + label(take.localSpeech ? "consentGiga" : "consentAI")}</p>
		<footer><small>{label("countdown")} {stamp(left)}</small>
			<a href="/">{t("tooltip.leave")}</a>
			<button disabled={busy || !left} onClick={async() => {
				setBusy(true);
				if (!await send("consent", { clip: take.id })) setBusy(false);
			}}>{label("agreeButton")}</button>
		</footer>
	</dialog>;
}

function MeetingTitle({ room, send }) {
	const [ draft, setDraft ] = useState(null);
	const [ saving, setSaving ] = useState(false);
	const input = useRef(null);
	const busy = useRef(false);
	const editing = draft !== null;
	useEffect(() => {
		if (editing) input.current?.select();
	}, [ editing ]);

	async function save() {
		if (busy.current || !editing) return;
		const title = draft.trim();
		if (!title || title === room.title) {
			setDraft(null);
			return;
		}
		busy.current = true;
		setSaving(true);
		if (await send("rename", { title })) setDraft(null);
		else input.current?.focus();
		setSaving(false);
		busy.current = false;
	}

	return <div className={s.titleEditor} data-editing={editing}>
		<button className={s.rename} aria-label={label("rename")} title={room.title} onClick={() => setDraft(room.title)}>
			<strong>{room.title}</strong><Icon name="edit" size={15} />
		</button>
		{editing && <form onSubmit={(e) => {
			e.preventDefault(); save();
		}} onBlur={(e) => {
			if (!e.currentTarget.contains(e.relatedTarget)) save();
		}} onKeyDown={(e) => {
			e.stopPropagation();
			if (e.key === "Escape" && !busy.current) {
				e.preventDefault();
				setDraft(null);
			}
		}}>
			<input ref={input} name="title" value={draft} aria-label={label("title")} readOnly={saving} maxLength={100} onChange={(e) => setDraft(e.target.value)} />
			<button aria-label={label("save")} title={label("save")} disabled={saving} onMouseDown={(e) => e.preventDefault()}><Icon name="check" size={17} /></button>
		</form>}
	</div>;
}

function Live({ room, send, request, ConferencePage, deviceChoice }) {
	const [ panel, setPanel ] = useState("");
	const [ side, select ] = useState("");
	const [ copied, setCopied ] = useState("");
	const toastTimer = useRef(null);
	useEffect(() => () => clearTimeout(toastTimer.current), []);
	const toggle = (name) => select((prev) => prev === name ? "" : name);
	const [ busy, setBusy ] = useState(false);
	const [ saved, setSaved ] = useState(false);
	const me = room.people.find((p) => p.id === room.me);
	const hands = room.hands;
	const live = room.phase === "live";
	const host = moderator(room.role);
	const drawer = [ "people", "questions" ].includes(side) && <StageDrawer key={side} room={room} host={host} panel={side} request={request} send={send} close={() => select("")} />;
	const take = room.recording || room.preparing;
	const status = busy && !live ? "starting" : live ? "live" : "backstage";
	const [ stopping, setStopping ] = useState(false);
	async function stop() {
		setStopping(true);
		await send("stop", { clip: take.id });
		setStopping(false);
	}
	function bookmark() {
		const key = "stage.marks." + room.id;
		const marks = JSON.parse(localStorage.getItem(key) || "[]");
		localStorage.setItem(key, JSON.stringify([ ...new Set([ ...marks, Math.floor((Date.now() - room.started) / 1000) ]) ]));
		setSaved(true);
		setTimeout(() => setSaved(false), 1500);
	}
	return <>
		<header className={s.bar}>
			<div className={s.identity}><Brand />{host ? <MeetingTitle room={room} send={send} /> : <strong>{room.title}</strong>}</div>
			<div className={s.status} data-live={live}>{label(status)}</div>
			{host && room.proExpired && <span className={s.expired} title={label("planRequired")}>{label("expired")}</span>}
			{host && (live || !room.proExpired) && <button disabled={busy} className={live ? s.danger : s.primary} onClick={async() => {
				if (live && !confirm(label("confirmEnd"))) return;
				setBusy(true);
				await send(live ? "end" : "start");
				setBusy(false);
			}}>{label(live ? "end" : "start")}</button>}
			{room.preparing ? <div className={s.recordStatus}>
				<span role="status" title={label("waitingConsent")}>{label("waitingConsent")} ({room.preparing.count})</span>
				{host && <button aria-label={label("cancel")} title={label("cancel")} disabled={stopping} onClick={stop}><Icon name="close" size={16} /></button>}
			</div> : room.recording ? <RecordStatus clip={room.recording} host={host} stop={stopping ? undefined : stop} /> :
				host && !room.proExpired && room.features.capture && <button className={s.recordButton} aria-label={label("record")} title={label("record")} onClick={() => setPanel("capture")}><Icon name="record" size={20} /></button>}
			<div className={s.spacer} />
			{room.hasRecordings && <button aria-label={label("recordings")} title={label("recordings")} onClick={() => setPanel("recordings")}><Icon name="recordings" size={18} /></button>}
			{room.role === "voice" && <span className={s.voice} role="status">{label("voiceGiven")}</span>}
			{room.role === "viewer" && <button className={s.hand} aria-pressed={!!me?.hand} onClick={() => send("hand", { value: !me?.hand })} aria-label={label(me?.hand ? "lower" : "raise")}>✋<span>{label(me?.hand ? "lower" : "raise")}</span></button>}
			<button aria-label={label("react")} title={label("react")} popoverTarget="stage-emojis">👏</button>
			<div className={s.emojis} id="stage-emojis" popover="auto">{reactions.map((value) => <button key={value} onClick={(e) => {
				e.currentTarget.parentElement.hidePopover(); send("react", { value });
			}}>{value}</button>)}</div>
			{live && <button title={label("mark")} aria-label={label("mark")} onClick={bookmark}>{saved ? "✓" : "☆"}</button>}
			<button aria-label={label("questions")} aria-pressed={side === "questions"} onClick={() => toggle("questions")}>Q&A {room.questionCount || ""}</button>
			<button className={s.count} aria-label={t("conference.participants") + " " + room.total} aria-pressed={side === "people"} onClick={() => toggle("people")}><Icon name="users" size={17} />{room.total}{hands > 0 && <b>{hands}</b>}</button>
			<button aria-label={t("tooltip.invite")} title={copied ? undefined : t("tooltip.invite")} onClick={async() => {
				const ok = await copyText(location.origin + location.pathname);
				setCopied(ok ? "ok" : "failed");
				clearTimeout(toastTimer.current);
				toastTimer.current = setTimeout(() => setCopied(""), 2100);
			}}><Icon name={copied === "ok" ? "check" : "link"} size={18} /></button>
			{copied && <output className={s.toast}>{copied === "ok" ? label("copied") : t("toast.copy_failed")}</output>}
		</header>
		<div className={s.media}>
			{room.allowed ? <ConferencePage roomId={room.id} stage={{ ...room, side, select, drawer }} request={request} deviceChoice={deviceChoice} /> :
				<><main className={s.center}><div className={s.intro}><Brand duet /><h1>{room.title}</h1><p>{label("waiting")}</p>
					<button className={s.leave} onClick={() => location.assign("/")}><Icon name="phoneDown" size={19} />{t("tooltip.leave")}</button></div></main>
				{drawer && <div className={s.waitDrawer}>{drawer}</div>}</>}
		</div>
		<div className={s.float} aria-live="polite">{room.people.filter((p) => p.reaction).slice(-6).map((p) => <div key={p.id + p.reacted}>{p.reaction} {p.name}</div>)}</div>
		{panel === "capture" && host && !room.recording && <Panel title={label("capture")} close={() => setPanel("")}>
			<RecordForm room={room} send={send} close={() => setPanel("")} />
		</Panel>}
		{panel === "recordings" && <Panel wide title={label("recordings")} close={() => setPanel("")}>
			<Recordings room={room} request={request} send={send} />
		</Panel>}
		{room.recordFailed && <p className={s.error} role="alert">{label("recordError")}</p>}
		{take && room.consentUntil && <RecordingConsent key={take.id} room={room} send={send} />}
	</>;
}

function Recordings({ room, send, request }) {
	const [ list, setList ] = useState([]);
	const [ selected, setSelected ] = useState(null);
	const [ clip, setClip ] = useState(null);
	const [ revision, refresh ] = useState(0);
	const [ error, setError ] = useState(false);
	const [ expired, setExpired ] = useState(false);
	// Use the server's remaining time even if the viewer's clock is off.
	useEffect(() => {
		const next = Math.min(...list.map((item) => item.expiresInMs ?? Infinity));
		if (!Number.isFinite(next)) return;
		const timer = setTimeout(() => {
			const due = list.filter((item) => item.expiresInMs === next);
			setList((items) => items.filter((item) => !due.includes(item)));
			setClip((current) => due.some((item) => item.id === current?.id) ? null : current);
			setExpired(true);
			refresh((n) => n + 1);
		}, next);
		return () => clearTimeout(timer);
	}, [ list ]);
	useEffect(() => {
		let cancelled = false;
		let timer;
		async function update() {
			try {
				const items = await request("recordings");
				if (cancelled) return;
				setError(false);
				setList(items);
				const choice = items.find((item) => item.id === selected) || items[0];
				if (!choice || choice.processing === "pending") setClip(null);
				else {
					const next = await request("clip", { clip: choice.id });
					if (!cancelled) setClip(next);
				}
				if (!cancelled && items.some((item) => item.processing === "pending")) timer = setTimeout(update, 1900);
			} catch {
				if (!cancelled) setError(true);
			}
		}
		update();
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	}, [ selected, revision, room.recording?.id ]);
	async function change(op, data) {
		if (await send(op, { ...data, clip: clip.id })) {
			if (op === "erase") {
				setExpired(false);
				setSelected(null);
				setClip(null);
			}
			refresh((n) => n + 1);
		}
	}
	const current = list.find((item) => item.id === selected) || list[0];
	return <div className={s.collection}>
		{list.length > 0 && <div className={s.takes}>{list.map((item) => <button key={item.id} aria-pressed={current?.id === item.id} onClick={() => {
			if (current?.id === item.id) return;
			setSelected(item.id);
			setClip(null);
		}}>
			<Icon name={item.video ? "video" : "mic"} size={16} />
			{new Date(item.started).toLocaleString(document.documentElement.lang, { dateStyle: "short", timeStyle: "medium" })}
			{item.ai && " AI"}
		</button>)}</div>}
		{current?.processing === "pending" && <p role="status">{current.progress === 100 ? label("summarizing") :
			current.progress > 0 ? label("aiOnly") + " " + current.progress + "%" : label("pending")}</p>}
		{error && <p role="alert">{label("error")}</p>}
		{!list.length && revision > 0 && <p role="status">{label(expired ? "expiredRecording" : "deleted")}</p>}
		{current?.expiresAt && <p className={s.balance}>{label("downloadBefore")} <time dateTime={new Date(current.expiresAt).toISOString()}>
			{new Date(current.expiresAt).toLocaleString(getLocale(), { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}
		</time></p>}
		{clip && current?.id === clip.id && <Playback key={clip.id} room={room} clip={clip} change={change} request={request} />}
	</div>;
}

function Playback({ room, clip, change, request }) {
	const [ url, setUrl ] = useState("");
	const [ error, setError ] = useState(false);
	const player = useRef(null);
	const primaryFile = useRef(null);
	const [ answer, setAnswer ] = useState("");
	const [ asking, setAsking ] = useState(false);
	const marks = JSON.parse(localStorage.getItem("stage.marks." + room.id) || "[]")
		.map((at) => room.started + at * 1000)
		.filter((at) => at >= clip.started - 999 && (!clip.stopped || at <= clip.stopped))
		.map((at) => Math.max(0, Math.floor((at - clip.started) / 1000)));
	const format = clip.files?.[0];
	useEffect(() => {
		let objectUrl;
		let cancelled = false;
		if (!format) return;
		// Share the player's download with Save, including while it is still in flight.
		primaryFile.current = request("file", { clip: clip.id, format });
		primaryFile.current.then((blob) => {
			if (!cancelled) {
				objectUrl = URL.createObjectURL(blob); setUrl(objectUrl);
			}
		}).catch(() => {
			if (cancelled) return;
			primaryFile.current = null;
			setError(true);
		});
		return () => {
			cancelled = true;
			if (objectUrl) URL.revokeObjectURL(objectUrl);
		};
	}, [ format ]);
	function time(at) {
		return <button key={at} disabled={!url} onClick={() => {
			if (!player.current) return;
			player.current.currentTime = at;
			player.current.play();
		}}>{stamp(at)}</button>;
	}
	function download(blob, extension) {
		const link = document.createElement("a");
		link.href = URL.createObjectURL(blob);
		link.download = room.title + "-" + clip.started + "." + extension;
		link.click();
		setTimeout(() => URL.revokeObjectURL(link.href), 5000);
	}
	async function saveFile(ext) {
		try {
			const file = ext === format && primaryFile.current || request("file", { clip: clip.id, format: ext });
			download(await file, ext);
		} catch {
			setError(true);
		}
	}
	function cited(value) {
		return value.split(/(\[\d+\])/).map((part, i) => <React.Fragment key={i}>{i % 2 ? time(Number(part.slice(1, -1))) : part}</React.Fragment>);
	}
	async function ask(e) {
		e.preventDefault();
		const question = new FormData(e.currentTarget).get("question").trim();
		if (!question || asking) return;
		setAsking(true);
		try {
			setAnswer((await request("ask", { clip: clip.id, question })).answer);
		} catch (err) {
			setAnswer(label(err.message === "409" ? "noAIQuestions" : err.message === "402" ? "planRequired" : "error"));
		} finally {
			setAsking(false);
		}
	}
	const notes = clip.notes;
	const ready = [ "ready", "failed" ].includes(clip.processing);
	return <div className={s.playback}>
		{room.owner && ready && <div className={s.actions}>
			<button onClick={() => {
				if (clip.published || confirm(label("confirmPublish"))) change("publish", { value: !clip.published });
			}}>{label(clip.published ? "unpublish" : "publish")}</button>
			<button className={s.danger} onClick={() => {
				if (confirm(label("confirmDelete"))) change("erase");
			}}>{label("erase")}</button>
		</div>}
		{(clip.processing === "failed" || error) && <p role="alert">{label("failed")}</p>}
		{format && url && (format === "mp4" ? <video ref={player} src={url} controls playsInline /> : <audio ref={player} src={url} controls />)}
		<div className={s.actions}>{clip.files?.map((ext) => <button key={ext} onClick={() => saveFile(ext)}>↓ {ext.toUpperCase()}</button>)}
			{notes && <button onClick={() => download(new Blob([ notes.summary, "\n\n", ...notes.transcript.map((line) => stamp(line.at) + " " + line.text + "\n") ], { type: "text/markdown" }), "md")}>↓ Markdown</button>}
		</div>
		{!!marks.length && <><h2>{label("marks")}</h2><div className={s.actions}>{marks.map(time)}</div></>}
		{notes && <><h2>{label("ai")}</h2>
			{notes.interruptedAt !== undefined ? <p role="status">{label("partialTranscript")} {stamp(notes.interruptedAt)}</p> :
				notes.truncated && <p>{label("truncated")}</p>}
			<section>{notes.summaryFailed ? label("summaryFailed") : !notes.transcript.length ? label("noSpeech") : cited(notes.summary)}</section>
			{room.owner && !room.proExpired && room.features.ai && !!clip.localSpeech === room.features.localSpeech && notes.transcript.length > 0 && <>
				{room.aiQuota && <div className={s.balance}>{label("aiLeft")} {questions(room.aiQuota.questions)}</div>}
				<form className={s.row} onSubmit={ask}>
					<input name="question" placeholder={label("askAI")} aria-label={label("askAI")} required maxLength={500} />
					<button disabled={asking} aria-label={label("askAI")}>{asking ? "…" : <Icon name="arrow" />}</button>
				</form>
				{answer && <section aria-live="polite">{cited(answer)}</section>}
			</>}
			<h2>{label("transcript")}</h2>
			{notes.transcript.map((line) => <section key={line.at}>{time(line.at)} {line.text}</section>)}</>}
		{!!clip.questions?.length && <><h2>{label("questions")}</h2>{clip.questions.map((q, i) => <section key={i}>{time(q.answerAt)} {q.question}</section>)}</>}
	</div>;
}

export function StagePage({ id, ConferencePage, Lobby }) {
	const [ room, setRoom ] = useState(null);
	const [ error, setError ] = useState("");
	const [ blocked, setBlocked ] = useState(false);
	const sequence = useRef(0);
	const deviceChoice = useRef(null);
	const entering = useRef(false);
	const previewRequested = useRef(false);
	const request = (op, data) => api(id, op, data);
	async function send(op, data) {
		const ticket = ++sequence.current;
		try {
			const { secret, ...next } = await request(op, data);
			if ([ "enter", "rename" ].includes(op) && (!next.owner || localStorage.getItem(credential(id)))) remember(id, secret, next.title);
			if (ticket === sequence.current) {
				previewRequested.current = next.previewRequested;
				setRoom(next);
			}
			if (op !== "state" && (op !== "info" || !room)) setError("");
			return true;
		} catch (err) {
			if (err.message === "403" && [ "info", "state" ].includes(op)) setBlocked(true);
			setError(label(err.message === "402" ? "planRequired" : err.message === "403" ? "denied" : "error"));
			return false;
		}
	}
	async function enter(data, devices) {
		if (entering.current) return false;
		entering.current = true;
		deviceChoice.current = devices;
		const ok = await send("enter", data);
		if (!ok) entering.current = false;
		return ok;
	}
	const joined = !!room?.me;
	const ended = room?.phase === "ended";
	useEffect(() => {
		if (blocked || ended) return;
		let stopped = false;
		let timer;
		async function poll() {
			if (stopped) return;
			if (joined) {
				await send("state", { name: root.settings.displayName, frame: previewRequested.current ? sampleStage() : undefined });
			} else if (!entering.current) {
				await send("info", { preview: !root.settings.disableIncomingVideo });
			}
			if (!stopped) timer = setTimeout(poll, 1700);
		}
		if (joined) timer = setTimeout(poll, 1700);
		else poll();
		function leave() {
			if (joined) request("leave").catch(() => {});
		}
		window.addEventListener("pagehide", leave);
		return () => {
			stopped = true;
			clearTimeout(timer);
			window.removeEventListener("pagehide", leave);
		};
	}, [ joined, blocked, ended ]);
	return <>
		{error && <button role="alert" className={s.error} onClick={() => setError("")}>{error}</button>}
		{blocked || !room ? <main className={s.center}><a href="/">{error || blocked ? label("home") : t("conference.loading")}</a></main> :
			ended || room.phase === "paused" ? <main className={s.archive}><div>
				<Brand /><h1>{room.title}</h1>
				<p>{label(ended ? "ended" : room.owner ? "planRequired" : "paused")}</p>
				{room.hasRecordings && <Recordings room={room} send={send} request={request} />}
				<a href="/">{label("home")}</a>
			</div></main> :
				joined ? <Live room={room} send={send} request={request} ConferencePage={ConferencePage} deviceChoice={deviceChoice} /> :
					<Entrance room={room} enter={enter} Lobby={Lobby} />}
	</>;
}
