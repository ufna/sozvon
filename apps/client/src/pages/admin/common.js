import { createContext, useContext, useEffect, useState } from "react";

import { api } from "@/utils/stage-api.js";

export const AdminContext = createContext(null);
export const useAdmin = () => useContext(AdminContext);
export const request = (op, params = {}) => api(null, "admin", { ...params, op });
export const number = (n, lang) => n == null ? "—" : n.toLocaleString(lang, { maximumFractionDigits: 1 });
export const date = (n, lang) => new Date(n).toLocaleDateString(lang, { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
export const formats = [ "sfu", "p2p", "stage" ];
export const colors = [ "#ffda56", "#6edfc6", "#b8a5ff", "#ff9d80" ];

export function useQuery(op, params = {}, interval = 0, version = 0) {
	const { onError, refreshers } = useAdmin();
	const [ result, setResult ] = useState(null);
	const key = JSON.stringify([ op, params, version ]);
	useEffect(() => {
		let generation = 0, timer;
		async function load(fresh = false) {
			clearTimeout(timer);
			const current = ++generation;
			try {
				const data = await request(op, fresh ? { ...params, fresh: true } : params);
				if (generation === current) setResult({ key, data });
				return data.status !== "unavailable" && data.live !== false;
			} catch (error) {
				if (generation === current) {
					onError(error);
					setResult({ key, error: true });
				}
				return false;
			} finally {
				if (interval && generation === current) timer = setTimeout(load, interval);
			}
		}
		const refresh = () => load(true);
		refreshers.current.add(refresh);
		load();
		return () => {
			++generation; clearTimeout(timer);
			refreshers.current.delete(refresh);
		};
	}, [ key, interval ]);
	return result?.key === key ? result : {};
}
