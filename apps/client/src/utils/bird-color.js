export const FEATHERS = [ "#63e2d3", "#ffda56", "#cc9eff", "#fa967b" ];

export function validColor(color) {
	return typeof color === "string" && (/^#[0-9a-f]{6}$/i).test(color);
}

// Older peers only send a name. Keep their color stable as the grid changes.
export function birdColor(user, mine) {
	const color = user?.main ? mine : user?.color;
	if (validColor(color)) return color;
	if (user?.main) return FEATHERS[0];
	const seed = Array.from(user?.identity || "").reduce((n, c) => n + c.codePointAt(0), 0);
	return FEATHERS[1 + seed % 3];
}

export function birdStyle(color) {
	const [ r, g, b ] = color.slice(1).match(/../g).map((pair) => parseInt(pair, 16));
	const dark = r * 0.213 + g * 0.715 + b * 0.072 < 115;
	return {
		"--bird": color,
		"--signal": dark ? "color-mix(in srgb, var(--bird) 38%, white)" : color,
		"--outline": dark ? "drop-shadow(0 0 1px #fff)" : "none",
	};
}
