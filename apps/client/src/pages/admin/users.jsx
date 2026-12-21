import { useEffect, useState } from "react";

import Icon from "@/components/icon.jsx";

import { date, number, request, useAdmin, useQuery } from "./common.js";
import { Card, Confirm, Empty, Head } from "./controls.jsx";

const plans = { trial: "Trial", pro: "Pro", studio: "Studio" };

function Badge({ user }) {
	const { t } = useAdmin();
	if (user.blocked) return <span className="pill error">{t("Блокировка", "Blocked")}</span>;
	return user.end <= Date.now() ? <span className="pill">{t("Истёк", "Expired")}</span> : <span className="pill good">{t("Активен", "Active")}</span>;
}

function Action({ op, title, user, close, done }) {
	const { t, notify, onError } = useAdmin();
	const [ error, show ] = useState(false);
	const [ busy, loading ] = useState(false);
	const destructive = [ "remove", "purge" ].includes(op);
	async function submit(event) {
		event.preventDefault();
		if (busy) return;
		const payload = Object.fromEntries(new FormData(event.currentTarget));
		if (op === "block") payload.blocked = !user.blocked;
		if (op === "extend") payload.end = Date.parse(payload.end) + user.end % 86400000;
		if (op === "add") {
			payload.minutes = Number(payload.minutes);
			payload.questions = Number(payload.questions);
		}
		loading(true);
		try {
			await request(op, { email: user.email, ...payload });
			notify(t("Готово", "Done"));
			done(op === "remove" || op === "email");
		} catch (e) {
			onError(e);
			show(e.message === "409" ? t("Действие недоступно. Проверьте записи, встречи и подписку.", "Action unavailable. Check recordings, rooms and plan.") :
				t("Не удалось выполнить действие. Проверьте данные.", "Action failed. Check the input."));
		} finally {
			loading(false);
		}
	}
	return <Confirm title={title} danger={destructive || op === "block" && !user.blocked} close={() => !busy && close()} submit={submit}>
		<p className="good">{user.email}</p>
		{op === "plan" && <><label>{t("Тариф", "Plan")}<select name="plan" defaultValue={user.plan === "trial" ? "pro" : user.plan}>
			{Object.keys(plans).map((id) => <option value={id} key={id}>{plans[id]}</option>)}</select></label>
		<p>{t("Лимиты заменятся. Trial действует 7 дней, остальные тарифы 30 дней. Деньги не списываются.", "Resets allowances. Trial runs for 7 days, other plans for 30. No payment is taken.")}</p></>}
		{op === "add" && <><label>{t("Минуты", "Minutes")}<input type="number" name="minutes" min="0" max="100000" required defaultValue="15"/></label>
			<label>{t("Вопросы", "Questions")}<input type="number" name="questions" min="0" max="100000" defaultValue="0" required/></label></>}
		{op === "extend" && <label>{t("Действует до", "Expires at")} {new Date(user.end).toISOString().slice(11, 16)} UTC<input name="end" type="date" required defaultValue={new Date(user.end).toISOString().slice(0, 10)}/></label>}
		{op === "email" && <><label>{t("Новый email", "New email")}<input name="next" type="email" required autoComplete="off" maxLength={254}/></label>
			<p>{t("Только для подписок без созданных и сохранённых встреч. Сеансы закроются.", "Only for subscriptions without owned or saved meetings. This signs the user out.")}</p></>}
		{op === "logout" && <p>{t("Для входа потребуется новый код из письма.", "Signing in will require a new email code.")}</p>}
		{op === "block" && <p>{user.blocked ? t("Вход в Pro снова станет доступен.", "Restores access to Pro.") :
			t("Закрывает сеансы Pro и блокирует вход. Гостевой режим остаётся доступен.", "Ends Pro sessions and blocks sign-in. Guest calls remain available.")}</p>}
		{op === "purge" && <p>{t("Удалить готовые записи вместе со звуком, расшифровками, сводками и ответами ИИ. Текущие записи продолжатся.", "Permanently delete finished recordings, audio, transcripts, summaries and AI answers. Active recordings continue.")}</p>}
		{op === "remove" && <p>{t("Удалить аккаунт, подписку, встречи и обсуждения безвозвратно. Сначала удалите готовые записи и дождитесь выхода участников.", "Permanently delete the account, plan, meetings and discussions. First remove recordings and wait for participants to leave.")}</p>}
		{destructive && <label>{t("Введите email для подтверждения", "Type the email to confirm")}<input type="email" name="confirm" required autoComplete="off"/></label>}
		{error && <p role="alert">{error}</p>}
		{busy && <p role="status">{t("Выполняется…", "Working…")}</p>}
	</Confirm>;
}

function Profile({ email, back }) {
	const { t, lang, titles } = useAdmin();
	const [ version, reload ] = useState(0);
	const [ op, setOp ] = useState("");
	const { data: user, error } = useQuery("profile", { email }, 0, version);
	const actions = {
		plan: t("Изменить тариф", "Change plan"), add: t("Добавить лимиты", "Add allowance"), extend: t("Изменить срок", "Change expiry"),
		email: t("Изменить email", "Change email"), logout: t("Завершить сеансы", "Revoke sessions"),
		block: user?.blocked ? t("Разблокировать", "Unblock") : t("Заблокировать", "Block"),
		purge: t("Удалить материалы", "Delete materials"), remove: t("Удалить аккаунт", "Delete account"),
	};
	const button = (key, danger = false, disabled = false) => <button key={key} className={danger ? "danger" : ""} onClick={() => setOp(key)} disabled={disabled}>{actions[key]}</button>;
	function gauge(title, value, cap, tone) {
		return <div className="meter"><div className="spread"><span>{title}</span><b>{number(value, lang)} / {number(cap, lang)}</b></div>
			<div className="gauge"><i style={{ "--val": 100 * value / cap + "%", "--tone": tone }}/></div></div>;
	}
	return <>
		<div className="details"><button className="quiet" onClick={back}><Icon name="back" size={16}/> {titles.users}</button>
			<Head title={email} note="Sozvon Pro">{user && <Badge user={user}/>}</Head></div>
		{!user ? <Empty error={error}/> : <>
			<div className="grid two profile">
				<section>
					<div className="spread"><h2>{t("Подписка", "Subscription")}</h2><span className={user.plan}>{plans[user.plan]}</span></div>
					<div className="item">{t("Действует до", "Expires")}<b>{date(user.end, lang)} {new Date(user.end).toISOString().slice(11, 16)} UTC</b></div>
					{gauge(t("Минуты", "Minutes"), user.minutesLeft, user.minutes, "var(--brand)")}
					{gauge(t("Вопросы к ИИ", "AI questions"), user.questionsLeft, user.questions, "var(--good)")}
					<small>{t("Неиспользованные лимиты за период", "Unused allowance this period")}</small>
					<div className="rule"/><div className="buttonrow">{button("plan")}{button("add")}{button("extend")}</div>
				</section>
				<section><h2>{t("Доступ", "Access")}</h2>
					<div className="item">{t("Сеансы входа", "Sessions")}<b>{user.sessions}</b></div>
					{!user.protected && <div className="buttonrow">{button("email")}{button("logout", false, !user.sessions)}{button("block", !user.blocked)}</div>}
					{user.protected && <p>{t("Аккаунт администратора", "Administrator account")}</p>}
					<div className="rule"/><div className="hint">{t("В админке нет доступа к содержимому встреч и записей.", "Meeting and recording content is unavailable in the admin panel.")}</div>
				</section>
			</div>
			<section><div className="profileFoot"><h2>{t("Завершённые записи", "Finished recordings")} — {user.clips}</h2>{button("purge", true, !user.clips)}</div>
				{!user.protected && <><div className="rule"/><div className="profileFoot"><h2>{t("Аккаунт", "Account")}</h2>{button("remove", true, user.clips > 0)}</div></>}
			</section>
			{op && <Action user={user} op={op} title={actions[op]} close={() => setOp("")} done={(leave) => {
				setOp("");
				if (leave) back(); else reload(version + 1);
			}}/>}
		</>}
	</>;
}

export default function Users() {
	const { t, lang, titles } = useAdmin();
	const [ email, select ] = useState("");
	const [ search, type ] = useState("");
	const [ filters, filter ] = useState({ page: 0 });
	const [ version, reload ] = useState(0);
	useEffect(() => {
		const timer = setTimeout(() => filter((prev) => ({ ...prev, search, page: 0 })), 300);
		return () => clearTimeout(timer);
	}, [ search ]);
	const { data, error } = useQuery("users", filters, 0, version);
	function update(values) {
		filter({ ...filters, page: 0, ...values });
	}
	function open(value) {
		document.querySelector(".admin-shell").scrollTop = 0;
		select(value);
		if (!value) {
			update({});
			reload(version + 1);
		}
	}
	if (email) return <Profile email={email} back={() => open("")}/>;
	const pages = data ? Math.ceil(data.total / data.pageSize) : 0;
	const plan = t("Тариф", "Plan"), access = t("Статус", "Status");
	return <>
		<Head title={titles.users} note={t("Подписки Sozvon Pro", "Sozvon Pro subscriptions")}/>
		<div className="grid four">
			<Card name={t("Всего", "Total")} value={data?.counts.reduce((s, p) => s + p.total, 0)} icon="users" note={t("Все подписки", "All subscriptions")}/>
			{Object.keys(plans).map((id, i) => <Card key={id} name={plans[id]} tone={i} icon={[ "history", "stage", "video" ][i]}
				note={t("Действующих", "Active")} value={data ? data.counts.find((p) => p.plan === id)?.active || 0 : null}/>)}
		</div>
		<section className="usersBox">
			<div className="filters"><label className="search"><Icon name="search" size={18}/><input autoComplete="off" type="search" maxLength={254} aria-label="Email" placeholder={t("Поиск по email", "Search by email")} value={search} onChange={(e) => type(e.target.value)}/></label>
				<select aria-label={plan} value={filters.plan || ""} onChange={(e) => update({ plan: e.target.value })}><option value="">{t("Все тарифы", "All plans")}</option>
					{Object.keys(plans).map((id) => <option key={id} value={id}>{plans[id]}</option>)}</select>
				<select aria-label={access} value={filters.access || ""} onChange={(e) => update({ access: e.target.value })}><option value="">{t("Все статусы", "All statuses")}</option>
					<option value="active">{t("Активен", "Active")}</option><option value="expired">{t("Истёк", "Expired")}</option><option value="blocked">{t("Блокировка", "Blocked")}</option></select>
			</div>
			{!data ? <Empty error={error}/> : <>
				<div className="uhead ucols"><button className="quiet" onClick={() => update({ reverse: !filters.reverse })}>Email {filters.reverse ? "↓" : "↑"}</button>
					<span>{plan}</span><span>{access}</span><span>{t("Действует до", "Expires")}</span><span>{t("Минуты", "Minutes")}</span><span>{t("Вопросы", "Questions")}</span></div>
				{data.rows.map((u) => <button key={u.email} className="urow ucols" onClick={() => open(u.email)}>
					<strong>{u.email}</strong><span className={u.plan}>{plans[u.plan]}</span><Badge user={u}/>
					<span className="expiry">{date(u.end, lang)}</span><span className="remaining">{number(u.minutesLeft, lang)}
						<span className="mobile"> {t("мин", "min")}, {u.questionsLeft} {t("вопр.", "Q")}</span></span><span className="questions">{u.questionsLeft}</span>
					<span className="arrow"><Icon name="arrow" size={16}/></span>
				</button>)}
				{!data.total && <div className="empty">{t("Аккаунты не найдены", "No accounts found")}</div>}
				<div className="spread pager"><span>{t("Найдено", "Results")} — {data.total}</span>
					{pages > 1 && <div className="row"><button aria-label={t("Назад", "Previous")} disabled={!filters.page} onClick={() => update({ page: filters.page - 1 })}>←</button>
						<b>{filters.page + 1} / {pages}</b><button aria-label={t("Далее", "Next")} disabled={filters.page + 1 >= pages} onClick={() => update({ page: filters.page + 1 })}>→</button></div>}</div>
			</>}
		</section>
	</>;
}
