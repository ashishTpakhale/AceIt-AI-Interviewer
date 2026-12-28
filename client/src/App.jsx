import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useEffect } from "react";
import { useDispatch, useSelector } from "react-redux";
import Home from "./pages/Home";
import Auth from "./pages/Auth";
import InterviewPage from "./pages/InterviewPage";
import InterviewHistory from "./pages/InterviewHistory";
import InterviewReport from "./pages/InterviewReport";
import Pricing from "./pages/Pricing";
import api, { isCanceled } from "./utils/api";
import { retrySession, setSessionUnavailable, setUserData } from "./redux/userSlice";

function RequireSession({ children }) {
  const status = useSelector((state) => state.user.status);
  const dispatch = useDispatch();
  const location = useLocation();
  if (status === "checking") return <p className="p-8 text-center">Checking your session…</p>;
  if (status === "unavailable") return (
    <div className="p-8 text-center">
      <p role="alert">Could not check your session.</p>
      <button className="mt-2 underline" onClick={() => dispatch(retrySession())}>Retry</button>
    </div>
  );
  if (status === "anonymous") return <Navigate to="/auth" replace state={{ returnTo: location.pathname + location.search }} />;
  return children;
}

export default function App() {
  const status = useSelector((state) => state.user.status);
  const dispatch = useDispatch();
  useEffect(() => {
    if (status !== "checking") return;
    const controller = new AbortController();
    api.get("/api/user/current-user", { signal: controller.signal })
      .then(({ data }) => dispatch(setUserData(data)))
      .catch((error) => {
        if (!isCanceled(error) && error.response?.status !== 401) dispatch(setSessionUnavailable());
      });
    return () => controller.abort();
  }, [dispatch, status]);

  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/auth" element={<Auth />} />
      <Route path="/interview" element={<RequireSession><InterviewPage /></RequireSession>} />
      <Route path="/history" element={<RequireSession><InterviewHistory /></RequireSession>} />
      <Route path="/pricing" element={<Pricing />} />
      <Route path="/report/:id" element={<RequireSession><InterviewReport /></RequireSession>} />
    </Routes>
  );
}
