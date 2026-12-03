import { renderSearch } from "./search.js";

const app = document.getElementById("app");
if (!app) throw new Error("Elemento #app não encontrado no index.html");

renderSearch(app);
