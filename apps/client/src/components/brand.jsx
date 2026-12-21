import React, { useEffect, useState } from "react";

import sozvonWordmark from "@/assets/sozvon-wordmark.svg?raw";
import Bird from "@/components/bird.jsx";
import Wave from "@/components/wave.jsx";
import { BRAND_NAMES, getIdentity, getLogo, logoPath } from "@/utils/brand.js";

// Bundled vector lettering keeps the logo stable while interface fonts load.
const WORDMARKS = { sozvon: sozvonWordmark };

export default function Brand({ compact = false, duet = false, home, onHome }) {
	const [ choice, setChoice ] = useState(() => ({ logo: getLogo(), identity: getIdentity() }));
	useEffect(() => {
		function update() {
			setChoice({ logo: getLogo(), identity: getIdentity() });
		}
		window.addEventListener("sozvon:brand", update);
		return () => window.removeEventListener("sozvon:brand", update);
	}, []);
	useEffect(() => {
		const favicon = document.querySelector("link[rel=\"icon\"][type=\"image/svg+xml\"]");
		if (favicon) favicon.href = choice.logo === "zov" ? "/favicon.svg?v=duet-1" : logoPath(choice.logo);
	}, [ choice.logo ]);
	const homeParams = new URLSearchParams(location.search);
	homeParams.delete("view");
	return <a className={duet ? "brand duet-logo" : "brand"} href={home || (location.pathname === "/design" ? `/design?${homeParams}` : "/")} onClick={onHome} aria-label={BRAND_NAMES[choice.identity]}>
		{duet && <>
			<span className="duet-perch"><Bird perched /></span>
			<Wave />
			<span className="duet-perch reply"><Bird perched flip /></span>
		</>}
		<span className="brand-symbol" style={{ "--brand-mask": `url(${logoPath(choice.logo)})` }} />
		{!compact && <span className="brand-name" aria-hidden="true" dangerouslySetInnerHTML={{ __html: WORDMARKS[choice.identity] }} />}
	</a>;
}
