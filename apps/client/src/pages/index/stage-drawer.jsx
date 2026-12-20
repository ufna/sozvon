import React, { useEffect, useId, useRef, useState } from "react";

import Bird from "@/components/bird.jsx";
import Icon from "@/components/icon.jsx";
import { VolumeSlider } from "@/components/volume.jsx";
import { t } from "@/utils/locale.js";

import s from "./stage.module.css";

const label = (key) => t("stage." + key);

function Search({ value, update, hint }) {
	return <label className={s.search}><Icon name="search" size={17} />
		<input type="search" placeholder={label(hint)} aria-label={label(hint)} value={value} onChange={(e) => update(e.target.value)} />
	</label>;
}

function Actions({ name, children }) {
	const id = useId();
	const button = useRef(null);
	return <>
		<button ref={button} className={s.more} popoverTarget={id} aria-label={label("actions") + " " + name}><Icon name="more" size={18} /></button>
		<div id={id} className={s.menu} popover="auto" onToggle={(e) => {
			if (e.newState !== "open" || !button.current) return;
			const box = button.current.getBoundingClientRect();
			const menu = e.currentTarget;
			menu.style.left = Math.max(8, box.right - menu.offsetWidth) + "px";
			menu.style.top = Math.max(8, Math.min(box.bottom + 5, innerHeight - menu.offsetHeight - 8)) + "px";
		}} onClick={(e) => {
			if (e.target.closest("button")) e.currentTarget.hidePopover();
		}}>{children}</div>
	</>;
}

function Pager({ offset, more, size, move }) {
	return (more || offset > 0) && <div className={s.pager}>
		<button disabled={!offset} onClick={() => move(Math.max(0, offset - size))} aria-label={label("previous")}><Icon name="back" size={16} /></button>
		<span>{1 + Math.floor(offset / size)}</span>
		<button disabled={!more} onClick={() => move(offset + size)} aria-label={label("more")}><Icon name="arrow" size={16} /></button>
	</div>;
}

function Roster({ room, send, request, host }) {
	const [ search, setSearch ] = useState("");
	const [ hands, setHands ] = useState(false);
	const [ offset, setOffset ] = useState(0);
	const [ result, setResult ] = useState(null);
	const paged = room.total > 40;
	const start = paged ? offset : 0;
	useEffect(() => {
		if (!paged) return;
		let stopped = false;
		let timer;
		async function load() {
			try {
				const page = await request("roster", { search, hands, offset });
				if (stopped) return;
				if (offset && !page.rows.length) setOffset(Math.max(0, offset - 40));
				setResult(page);
			} catch {
				if (!stopped) setResult({ failed: true, rows: [] });
			}
			if (!stopped) timer = setTimeout(load, 2000);
		}
		timer = setTimeout(load, search ? 180 : 0);
		return () => {
			stopped = true; clearTimeout(timer);
		};
	}, [ paged, search, hands, offset, room.total, room.hands ]);
	const filtered = paged ? result?.rows || [] : room.people.filter((p) => (!hands || p.hand) && p.name.toLowerCase().includes(search.trim().toLowerCase()));
	return <>
		<div className={s.filters}>
			<Search value={search} hint="find" update={(value) => {
				setSearch(value); setOffset(0);
			}} />
			<button aria-label={label("hands")} title={label("hands")} aria-pressed={hands} onClick={() => {
				setHands(!hands); setOffset(0);
			}}>✋ {room.hands}</button>
		</div>
		<div className={s.feed} key={start}>
			{!filtered.length && (!paged || result) && <p>{label(result?.failed ? "error" : "empty")}</p>}
			{filtered.map((p) => {
				const manage = host && p.id !== room.me && p.role !== "owner" && (room.role === "owner" || p.role !== "host");
				const volume = p.id !== room.me && p.role !== "viewer";
				const change = (role) => send("moderate", { target: p.id, role });
				const act = (action) => send("moderate", { target: p.id, action });
				return <article key={p.id} className={s.person}>
					<span className={s.avatar}>{p.hand ? "✋" : <Bird />}</span>
					<div><strong>{p.name}</strong><small>{label(p.role)}</small></div>
					{p.reaction}
					{(manage || volume) && <Actions name={p.name}>
						{volume && <VolumeSlider identity={p.id} />}
						{manage && <>
							{p.role === "viewer" && room.phase === "live" && <button onClick={() => change("voice")}>{label("give")}</button>}
							{p.role !== "viewer" && <button onClick={() => change("viewer")}>{label(p.role === "voice" ? "revoke" : "demote")}</button>}
							{![ "speaker", "host" ].includes(p.role) && <button onClick={() => change("speaker")}>{label("promote")}</button>}
							{room.role === "owner" && p.role !== "host" && <button onClick={() => change("host")}>{label("appoint")}</button>}
							{!!p.hand && <button onClick={() => act("lower")}>{label("lower")}</button>}
							{p.role !== "viewer" && <button onClick={() => act("mute")}>{label("mute")}</button>}
							<button className={s.danger} onClick={() => {
								if (confirm(label("remove") + " " + p.name + "?")) change("removed");
							}}>{label("remove")}</button>
						</>}
					</Actions>}
				</article>;
			})}
		</div>
		<Pager offset={start} size={40} more={paged && result?.more} move={setOffset} />
	</>;
}

function Composer({ send, parent, submitted }) {
	const [ text, setText ] = useState("");
	const [ busy, setBusy ] = useState(false);
	const hint = label(parent ? "reply" : "ask");
	return <form className={s.composer} onSubmit={async(e) => {
		e.preventDefault();
		if (!text.trim() || busy) return;
		setBusy(true);
		if (await send(parent ? "comment" : "question", { value: text, target: parent })) {
			setText(""); submitted();
		}
		setBusy(false);
	}}>
		<textarea rows={2} placeholder={hint} aria-label={hint} value={text} maxLength={1000} disabled={busy}
			onChange={(e) => setText(e.target.value)} onKeyDown={(e) => {
				if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
					e.preventDefault(); e.currentTarget.form.requestSubmit();
				}
			}} />
		<button disabled={busy || !text.trim()} aria-label={label("post")}><Icon name="arrow" size={19} /></button>
	</form>;
}

function Posts({ room, host, send, request, parent, search, filter, offset, move }) {
	const [ page, setPage ] = useState(null);
	const [ thread, setThread ] = useState(null);
	const [ failed, setFailed ] = useState(false);
	useEffect(() => {
		let stopped = false;
		const timer = setTimeout(async() => {
			try {
				const result = await request("discussion", { parent, search, filter, offset });
				if (stopped) return;
				if (!result.rows.length && offset) move(Math.max(0, offset - result.pageSize));
				else setPage(result);
				setFailed(false);
			} catch {
				if (!stopped) setFailed(true);
			}
		}, search ? 180 : 0);
		return () => {
			stopped = true; clearTimeout(timer);
		};
	}, [ parent, search, filter, offset, room.revision, room.role ]);
	if (!page || failed) return <div className={parent ? s.comments : s.feed} aria-busy={!failed}>
		{failed && <p role="alert">{label("error")}</p>}
	</div>;
	return <>
		<div className={parent ? s.comments : s.feed} key={offset}>
			{!parent && !page.rows.length && <p>{label(search || filter !== "popular" ? "empty" : "noQuestions")}</p>}
			{page.rows.map((q) => <article key={q.id} className={s.post} data-hidden={!!q.hidden}>
				<header><strong>{q.name}</strong>
					{q.answerAt != null && <small>✓ {Math.floor(q.answerAt / 60)}:{String(q.answerAt % 60).padStart(2, "0")}</small>}
					{host && <Actions name={q.name}>
						{!parent && !q.hidden && room.phase === "live" && <button onClick={() => send("answer", { target: q.id })}>{label(q.answerAt == null ? "answer" : "undo")}</button>}
						<button onClick={() => send("hide", { target: q.id, value: !q.hidden })}>{label(q.hidden ? "reveal" : "hide")}</button>
						<button className={s.danger} onClick={() => {
							if (confirm(label("deleteConfirm"))) send("delete", { target: q.id });
						}}>{label("delete")}</button>
					</Actions>}
				</header>
				<p>{q.question}</p>
				{!parent && !q.hidden && <>
					<div className={s.postButtons}>
						<button aria-pressed={!!q.voted} onClick={() => send("vote", { target: q.id })}>↑ {q.count}</button>
						<button aria-label={label("replies") + " " + q.replies} aria-expanded={thread === q.id} onClick={() => setThread(thread === q.id ? null : q.id)}><Icon name="chat" size={15} />{q.replies}</button>
					</div>
					{thread === q.id && <Questions parent={q.id} room={room} host={host} request={request} send={send} />}
				</>}
			</article>)}
		</div>
		<Pager offset={offset} more={page.more} size={page.pageSize} move={move} />
	</>;
}

function Questions(props) {
	const [ search, setSearch ] = useState("");
	const [ filter, setFilter ] = useState("popular");
	const [ offset, move ] = useState(0);
	return <>
		{!props.parent && <div className={s.filters}>
			<Search value={search} hint="search" update={(value) => {
				setSearch(value); move(0);
			}} />
			<select aria-label={label("questions")} value={filter} onChange={(e) => {
				setFilter(e.target.value); move(0);
			}}>
				{[ "popular", "new", "answered", ...(props.host ? [ "hidden" ] : []) ].map((value) => <option value={value} key={value}>{label(value)}</option>)}
			</select>
		</div>}
		<Posts {...props} search={search} filter={filter} offset={offset} move={move} />
		<Composer send={props.send} parent={props.parent} submitted={() => {
			setFilter("new"); setSearch(""); move(0);
		}} />
	</>;
}

export default function StageDrawer({ panel, close, ...props }) {
	const title = panel === "people" ? t("conference.participants") + " (" + props.room.total + ")" : label("questions");
	return <aside role="dialog" aria-label={title} className={s.drawer} onKeyDown={(e) => {
		if (e.key === "Escape" && !e.currentTarget.querySelector(":popover-open")) close();
	}}>
		<header><h2>{title}</h2><button aria-label={t("common.close")} onClick={close}><Icon name="close" /></button></header>
		{panel === "people" ? <Roster {...props} /> : <Questions {...props} />}
	</aside>;
}
