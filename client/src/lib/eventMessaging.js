import { apiRequest } from "@/lib/queryClient";

const path = "/api/event-messaging";
async function get(action, values = {}) {
  const query = new URLSearchParams({ action, view: "staff" });
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== "") query.set(key, String(value));
  }
  const result = await apiRequest("GET", `${path}?${query}`);
  return result.data;
}
async function post(action, values) {
  const result = await apiRequest("POST", path, { ...values, action, view: "staff" });
  return result.data;
}
export const eventMessagingApi = {
  capabilities: () => get("capabilities"),
  events: () => get("events"),
  summary: scope => get("summary", scope),
  threads: values => get("threads", values),
  messages: values => get("messages", values),
  savedAnswers: scope => get("saved-answers", scope),
  saveAnswer: values => post("save-answer", values),
  send: values => post("send", values),
  endChat: values => post("end-chat", values),
  read: values => post("read", values),
  realtimeToken: scope => get("realtime-token", scope),
};
