// Pilot prices in USD. Public activation is limited to one trial per verified account.
export const plans = [
	{ id: "trial", price: 0, days: 7, minutes: 30, questions: 5 },
	{ id: "pro", price: 12, days: 30, minutes: 1200, questions: 100 },
	{ id: "studio", price: 30, days: 30, minutes: 6000, questions: 500 },
];

const find = (id) => plans.find((plan) => plan.id === id);

export function stagePlans(db, demoBilling, publicTrial) {
	const demo = Number(demoBilling);
	db.exec("CREATE TABLE IF NOT EXISTS subscriptions (account TEXT, demo INTEGER, expires INTEGER NOT NULL, PRIMARY KEY(account,demo))");
	const columns = db.prepare("PRAGMA table_info(subscriptions)").all();
	for (const [ name, type ] of Object.entries({
		plan: "TEXT NOT NULL DEFAULT 'pro'", minutesUsed: "INTEGER NOT NULL DEFAULT 0",
		questionsUsed: "INTEGER NOT NULL DEFAULT 0", reserved: "TEXT",
		blocked: "INTEGER NOT NULL DEFAULT 0", extraMinutes: "INTEGER NOT NULL DEFAULT 0", extraQuestions: "INTEGER NOT NULL DEFAULT 0",
		period: "INTEGER NOT NULL DEFAULT 0",
	})) {
		if (!columns.some((c) => c.name === name)) db.exec("ALTER TABLE subscriptions ADD COLUMN " + name + " " + type);
	}

	const byAccount = db.prepare("SELECT * FROM subscriptions WHERE account=? AND demo=?");
	const byEvent = db.prepare("SELECT subscriptions.* FROM subscriptions JOIN ownership ON account=email WHERE event=? AND demo=?");
	function status(row) {
		const plan = find(row?.plan);
		const active = !!plan && row.expires > Date.now() && !row.blocked;
		return {
			active, until: row?.expires || 0, demo: demoBilling, plan: plan?.id, trialAvailable: !row,
			minutesLeft: active ? Math.max(0, plan.minutes + row.extraMinutes - row.minutesUsed) : 0,
			questionsLeft: active ? Math.max(0, plan.questions + row.extraQuestions - row.questionsUsed) : 0,
			busy: !!row?.reserved,
		};
	}
	const room = (id) => status(byEvent.get(id, demo));
	function change(account, action, id) {
		if (byAccount.get(account, demo)?.blocked) return 403;
		const now = Date.now();
		if (!demoBilling) {
			if (!publicTrial || action !== "activate" || id !== "trial") return 403;
			const trial = find("trial");
			const inserted = db.prepare("INSERT OR IGNORE INTO subscriptions(account,demo,expires,plan) VALUES(?,0,?,?)")
				.run(account, now + trial.days * 86400000, trial.id);
			if (inserted.changes) return 200;
			const current = status(byAccount.get(account, 0));
			return current.active && current.plan === trial.id ? 200 : 409;
		}
		if (action === "expire") {
			db.prepare("UPDATE subscriptions SET expires=? WHERE account=? AND demo=1 AND expires>?").run(now, account, now);
			return 200;
		}
		const next = find(id);
		if (action !== "activate" || !next) return 400;
		const current = status(byAccount.get(account, demo));
		if (current.active && current.plan === id) return 200;
		if (current.busy || (id === "trial" && !current.trialAvailable) ||
			(current.active && find(current.plan).price >= next.price)) return 409;
		db.prepare(`INSERT INTO subscriptions(account,demo,expires,plan) VALUES(?,1,?,?)
			ON CONFLICT(account,demo) DO UPDATE SET expires=excluded.expires, plan=excluded.plan, period=period+1, minutesUsed=0, questionsUsed=0, extraMinutes=0, extraQuestions=0`)
			.run(account, now + next.days * 86400000, id);
		return 200;
	}
	// Reserve the owner's remaining minutes across all rooms before starting Egress.
	// Only the matching take can settle them, even after a restart or deletion.
	function reserve(event, clip) {
		const row = byEvent.get(event, demo);
		const quota = status(row);
		if (!quota.minutesLeft || quota.busy) throw Object.assign(new Error("AI time unavailable"), { status: 409 });
		db.prepare("UPDATE subscriptions SET reserved=? WHERE account=? AND demo=?").run(clip, row.account, demo);
		return Math.min(240, quota.minutesLeft);
	}
	function settle(clip, minutes) {
		db.prepare("UPDATE subscriptions SET reserved=NULL, minutesUsed=minutesUsed+? WHERE reserved=? AND demo=?")
			.run(minutes, clip, demo);
	}
	async function ask(event, answer) {
		const row = byEvent.get(event, demo);
		if (!status(row).questionsLeft) throw Object.assign(new Error("AI questions exhausted"), { status: 409 });
		db.prepare("UPDATE subscriptions SET questionsUsed=questionsUsed+1 WHERE account=? AND demo=?").run(row.account, demo);
		try {
			return await answer();
		} catch (error) {
			db.prepare("UPDATE subscriptions SET questionsUsed=questionsUsed-1 WHERE account=? AND demo=? AND period=? AND questionsUsed>0")
				.run(row.account, demo, row.period);
			throw error;
		}
	}
	return { room, change, reserve, settle, ask, blocked: (account) => !!byAccount.get(account, demo)?.blocked,
		subscription: (account) => status(byAccount.get(account, demo)) };
}
