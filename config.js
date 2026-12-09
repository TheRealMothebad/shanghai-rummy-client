// Where the server is. Pages served from localhost (or opened as files) talk to a local server on port
// 8080. Add ?server=http://host:port to any page to point it somewhere else.

const params = new URLSearchParams(location.search);
const host = location.hostname || "localhost";
const local = host === "localhost" || host === "127.0.0.1" || location.protocol === "file:";

export const API_URL = (params.get("server") || (local ? `http://${host}:8080` : "https://shanghai-api.umbriac.com")).replace(/\/$/, "");
export const WS_URL = API_URL.replace(/^http/, "ws") + "/game";

//keep ?server= when moving between pages
export function with_server(url) {
  const server = params.get("server");
  if (!server) return url;
  return url + (url.includes("?") ? "&" : "?") + "server=" + encodeURIComponent(server);
}
