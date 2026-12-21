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
	const { onError } = useAdmin();
	const [ result, setResult ] = useState(null);
	const key = JSON.stringify([ op, params, version ]);
	useEffect(() => {
		let closed = false, timer;
		async function load() {
			try {
				const data = await request(op, params);
				if (!closed) setResult({ key, data });
			} catch (error) {
				if (!closed) {
					onError(error);
					setResult({ key, error: true });
				}
			} finally {
				if (interval && !closed) timer = setTimeout(load, interval);
			}
		}
		load();
		return () => {
			closed = true; clearTimeout(timer);
		};
	}, [ key, interval ]);
	return result?.key === key ? result : {};
}
