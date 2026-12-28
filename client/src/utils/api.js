import axios from "axios";
import store from "../redux/store.js";
import { setUserData } from "../redux/userSlice.js";

const env = import.meta.env || {};
const baseURL = (env.VITE_API_BASE_URL ?? (env.DEV ? "http://localhost:8000" : "")).replace(/\/+$/, "");
const api = axios.create({ baseURL, withCredentials: true, timeout: 65_000 });
const isSessionRequest = (url) => !["/api/auth/google", "/api/auth/logout", "/api/payment/plans"].includes(url);

api.interceptors.request.use((config) => {
  config.sessionRevision = store.getState().user.revision;
  return config;
});
api.interceptors.response.use((response) => {
  if (isSessionRequest(response.config.url) && response.config.sessionRevision !== store.getState().user.revision) {
    throw new axios.CanceledError("Session changed.");
  }
  return response;
}, (error) => {
  if (error.config && isSessionRequest(error.config.url) &&
      error.config.sessionRevision === store.getState().user.revision && error.response?.status === 401) {
    store.dispatch(setUserData(null));
  }
  return Promise.reject(error);
});

export const isCanceled = axios.isCancel;
export default api;
