import "./admin.css";

import { useEffect, useRef, useState } from "react";

import Brand from "@/components/brand.jsx";
import Icon from "@/components/icon.jsx";
import { getLocale } from "@/utils/locale.js";
import { api } from "@/utils/stage-api.js";

import { AdminContext, request, useAdmin } from "./common.js";
import { Empty } from "./controls.jsx";
import { Activity, Overview, Storage } from "./dashboard.jsx";
import Users from "./users.jsx";

const pages = { overview: Overview, activity: Activity, storage: Storage, users: Users };
const route = () => Object.hasOwn(pages, location.hash.slice(1)) ? location.hash.slice(1) : "overview";

function SignIn({ check }) {
	const { t, lang } = useAdmin();
	const [ sent, setSent ] = useState("");
	const [ error, setError ] = useState(false);
	const [ busy, setBusy ] = useState(false);
	async function submit(event) {
		event.preventDefault();
		if (busy) return;
		setBusy(true);
		setError(false);
		const form = new FormData(event.currentTarget);
		try {
			if (sent) {
				await api(null, "account/verify", { email: sent, code: form.get("code") });
				await check();
			} else {
				const email = form.get("email").trim();
				await api(null, "account/request", { email, lang });
				setSent(email);
			}
		} catch {
			setError(true);
		} finally {
			setBusy(false);
		}
	}
	return <section className="signin">
		<h1>{t("Вход в админку", "Admin sign-in")}</h1>
		<p>{sent || t("Используйте почту администратора", "Use your administrator email")}</p>
		<form onSubmit={submit}>
			{sent ? <input key="code" name="code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required autoComplete="one-time-code" placeholder={t("Код из письма", "Email code")} aria-label={t("Код", "Code")}/> :
				<input key="email" name="email" type="email" autoComplete="email" placeholder="Email" aria-label="Email" required/>}
			{error && <p role="alert">{t("Проверьте данные и повторите попытку", "Check your details and try again")}</p>}
			<button className="primary" disabled={busy}>{sent ? t("Войти", "Sign in") : t("Получить код", "Send code")}</button>
			{sent && <button type="button" className="quiet" disabled={busy} onClick={() => {
				setSent(""); setError(false);
			}}>{t("Изменить email", "Change email")}</button>}
		</form>
	</section>;
}

export default function Admin() {
	const [ lang, language ] = useState(() => localStorage.getItem("admin.lang") || (getLocale() === "ru" ? "ru" : "en"));
	const [ page, setPage ] = useState(route);
	const [ session, setSession ] = useState(null);
	const [ notice, setNotice ] = useState("");
	const [ message, setMessage ] = useState("");
	const scroller = useRef();
	const generation = useRef(0);
	const refreshers = useRef(new Set());
	const [ refreshing, setRefreshing ] = useState(false);
	async function refreshData() {
		if (refreshing) return;
		setRefreshing(true);
		try {
			const results = await Promise.all(Array.from(refreshers.current, (load) => load()));
			setNotice(results.every(Boolean) ? t("Данные обновлены", "Data refreshed") : t("Не все данные доступны", "Some data is unavailable"));
		} finally {
			setRefreshing(false);
		}
	}
	const t = (ru, en) => lang === "ru" ? ru : en;
	const titles = { overview: t("Обзор", "Overview"), activity: t("Нагрузка", "Load"), storage: t("Хранение", "Storage"), users: t("Пользователи", "Users") };
	const icons = { overview: "overview", activity: "activity", storage: "storage", users: "users" };
	const Body = pages[page];
	async function check() {
		const seq = ++generation.current;
		try {
			const data = await request("session");
			if (seq === generation.current) setSession(data);
		} catch (error) {
			if (seq === generation.current) setSession(error.message);
		}
	}
	function onError(error) {
		if (error.message === "403") check();
		if (error.message === "401") {
			++generation.current;
			setSession("401");
		}
	}
	async function logout() {
		++generation.current;
		try {
			await api(null, "account/logout"); setSession("401");
		} catch {
			setMessage(t("Не удалось выйти", "Sign-out failed"));
		}
	}
	useEffect(() => {
		const navigate = () => setPage(route());
		const refresh = (event) => {
			if (document.hidden || event.persisted) {
				++generation.current;
				setSession((previous) => previous?.email ? null : previous);
			}
			if (!document.hidden && event.type !== "pagehide") check();
		};
		check();
		window.addEventListener("hashchange", navigate);
		window.addEventListener("pageshow", refresh);
		document.addEventListener("visibilitychange", refresh);
		window.addEventListener("pagehide", refresh);
		return () => {
			window.removeEventListener("hashchange", navigate);
			window.removeEventListener("pageshow", refresh);
			document.removeEventListener("visibilitychange", refresh);
			window.removeEventListener("pagehide", refresh);
		};
	}, []);
	useEffect(() => {
		if (!session?.email) return;
		const timer = setInterval(check, 30000);
		return () => clearInterval(timer);
	}, [ session?.email ]);
	useEffect(() => {
		scroller.current.scrollTop = 0;
		document.title = titles[page] + " — Sozvon Admin";
		document.documentElement.lang = lang;
		document.documentElement.dir = "ltr";
	}, [ page, lang ]);
	useEffect(() => {
		if (!notice) return;
		const timer = setTimeout(() => setNotice(""), 3200);
		return () => clearTimeout(timer);
	}, [ notice ]);
	function navigate(key) {
		const hash = key === "overview" ? "" : "#" + key;
		if (location.hash !== hash) history.pushState(null, "", "/admin" + hash);
		setPage(key);
		scroller.current.scrollTop = 0;
	}
	const signed = !!session?.email;
	return <AdminContext.Provider value={{ t, lang, session, onError, notify: setNotice, titles, navigate, refreshers }}>
		<div className="admin-shell" ref={scroller}>
			<header><div className="wrap top">
				<Brand home="/admin" onHome={(e) => {
					if (!e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
						e.preventDefault(); navigate("overview");
					}
				}}/>
				{signed && <nav aria-label={t("Разделы", "Sections")}>{Object.keys(pages).map((key) => <button key={key} aria-current={page === key ? "page" : undefined} onClick={() => navigate(key)}><Icon name={icons[key]} size={18}/>{titles[key]}</button>)}</nav>}
				<div className="row tools">
					{signed && <button className="refresh" type="button" disabled={refreshing} aria-busy={refreshing}
						aria-label={t("Обновить", "Refresh")} title={t("Обновить", "Refresh")} onClick={refreshData}>
						<Icon name="rotate" size={16}/>
					</button>}
					<button className="quiet" onClick={() => {
						const next = lang === "ru" ? "en" : "ru";
						localStorage.setItem("admin.lang", next);
						language(next);
					}}>{lang === "ru" ? "EN" : "RU"}</button>
					{(signed || session === "403") && <button className="quiet" onClick={logout} title={session?.email}>{t("Выйти", "Sign out")}</button>}</div>
			</div></header>
			<main className="wrap">
				{!session ? <Empty/> : signed ? <Body key={session.email}/> : session === "401" ? <SignIn check={check}/> :
					<section className="signin"><h2>{session === "403" ? t("Нет доступа к админке", "Admin access denied") : t("Админка недоступна", "Admin unavailable")}</h2>
						<button onClick={check}>{t("Повторить", "Retry")}</button></section>}
				{message && <p role="alert">{message}</p>}
			</main>
			{notice && <output>{notice}</output>}
		</div>
	</AdminContext.Provider>;
}
