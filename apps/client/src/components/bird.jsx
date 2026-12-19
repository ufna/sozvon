import "./bird.css";

import React from "react";

export default function Bird({ singing = false, flip = false, perched = false }) {
	return <svg viewBox="0 0 256 256" className="songbird" data-singing={singing} data-flip={flip} aria-hidden="true" fill="currentColor">
		{perched && <path d="M104 207v41m40-41v41" stroke="currentColor" strokeWidth="6" strokeLinecap="round" />}
		<g className="bird-body">
			<path fillRule="evenodd" d="M12 92l80 46V90c0-40 32-72 72-72 27 0 48 12 62 36l-36 36h27l-8 43c0 56-43 99-103 99H32l36-36C32 177 12 147 12 92ZM139 75a17 17 0 1 0 34 0 17 17 0 1 0-34 0ZM42 136c13 39 57 64 96 55Z" />
			<path className="bird-beak" d="M185 92l40-39 21 21Z" />
			<path d="M186 92l59-15-37 57Z" />
			{singing && <path className="bird-notes" d="M251 40l23-30 11 11-30 23Zm9 17 36-9 1 14-36 1Zm0 17 33 8-6 13-29-16Z" />}
		</g>
	</svg>;
}
