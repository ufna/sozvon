import { lazy, Suspense } from "react";

import Page from "@/pages/index/page.jsx";
import { isAdminPage } from "@/utils/stage-api.js";

const Admin = lazy(() => import("@/pages/admin/admin.jsx"));

export default function App() {
	if (isAdminPage) return <Suspense fallback={null}><Admin /></Suspense>;
	return <Page />;
}
