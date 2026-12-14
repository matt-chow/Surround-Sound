import { createRoot } from "react-dom/client";
import { BRAND } from "../shared/brand";

createRoot(document.getElementById("root")!).render(<h1>{BRAND.name}</h1>);
