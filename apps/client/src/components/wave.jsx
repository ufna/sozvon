import React from "react";

export default function Wave() {
	return <span className="duet-wave" aria-hidden="true">
		{[ 22, 38, 63, 84, 100, 84, 63, 38, 22 ].map((height, i) => <i key={i} style={{ "--height": height + "%", "--lag": -i * 0.17 + "s" }} />)}
	</span>;
}
