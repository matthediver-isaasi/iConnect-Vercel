// Credentials remain in native code. Only the two questionnaire requests can
// cross this bridge; native must independently validate origin/path/context.
export function mobileSurveyRequest(path, options = {}) {
  if (typeof window === "undefined" || !window.ReactNativeWebView ||
      new URLSearchParams(window.location.search).get("mobileSurvey") !== "1") return null;
  const selected = window.location.pathname.match(/^\/survey\/([A-Za-z0-9_-]+)$/)?.[1];
  const url = new URL(path, window.location.origin);
  const method = (options.method || "GET").toUpperCase();
  const allowed = url.origin === window.location.origin && selected &&
    ((method === "GET" && url.pathname === `/api/public/survey-assignment/${selected}`) ||
      (method === "POST" && url.pathname === "/api/public/form-submission"));
  if (!allowed) return null;
  let body;
  try { body = options.body ? JSON.parse(options.body) : undefined; }
  catch { return Promise.reject(new Error("Invalid survey request")); }
  if (method === "POST" && body?.assignment_token !== selected) {
    return Promise.reject(new Error("Survey context changed. Reopen it from the agenda."));
  }
  return new Promise((resolve, reject) => {
    const requestId = crypto.randomUUID();
    const clean = () => {
      clearTimeout(timer);
      window.removeEventListener("message", receive);
      document.removeEventListener("message", receive);
    };
    const receive = event => {
      let message;
      try { message = typeof event.data === "string" ? JSON.parse(event.data) : event.data; } catch { return; }
      if (message?.type !== "iconn:survey-response" || message.requestId !== requestId) return;
      clean();
      if (message.status >= 200 && message.status < 300) resolve(message.body);
      else reject(Object.assign(new Error(message.body?.error || "Survey request failed"), {
        status: message.status, code: message.body?.code, errorData: message.body,
      }));
    };
    const timer = setTimeout(() => { clean(); reject(new Error("Survey request timed out. Check the result before retrying.")); }, 45000);
    window.addEventListener("message", receive);
    document.addEventListener("message", receive);
    window.ReactNativeWebView.postMessage(JSON.stringify({
      type: "iconn:survey-request", requestId, path: url.pathname + url.search, method, ...(body && { body }),
    }));
  });
}
