import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { lazy, Suspense, useEffect } from "react";
import { useDispatch, useSelector } from "react-redux";
import LoadErrorBoundary from "./components/LoadErrorBoundary";
import { PageState } from "./components/PageLayout";
import api, { isCanceled } from "./utils/api";
import { retrySession, setSessionUnavailable, setUserData } from "./redux/userSlice";

const Home = lazy(() => import("./pages/Home"));
const Auth = lazy(() => import("./pages/Auth"));
const InterviewPage = lazy(() => import("./pages/InterviewPage"));
const InterviewHistory = lazy(() => import("./pages/InterviewHistory"));
const InterviewReport = lazy(() => import("./pages/InterviewReport"));
const Pricing = lazy(() => import("./pages/Pricing"));

function RequireSession({ children }) {
  const status = useSelector((state) => state.user.status);
  const dispatch = useDispatch();
  const location = useLocation();
  if (status === "checking") return <PageState>Checking your session…</PageState>;
  if (status === "unavailable") return (
    <PageState error onRetry={() => dispatch(retrySession())}>Could not check your session.</PageState>
  );
  if (status === "anonymous") return <Navigate to="/auth" replace state={{ returnTo: location.pathname + location.search }} />;
  return children;
}

export default function App() {
  const { pathname } = useLocation();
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
    <LoadErrorBoundary key={pathname} fallback={
      <PageState error onRetry={() => window.location.reload()}>Could not load this page.</PageState>
    }>
      <Suspense fallback={<PageState>Loading page…</PageState>}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/auth" element={<Auth />} />
          <Route path="/interview" element={<RequireSession><InterviewPage /></RequireSession>} />
          <Route path="/history" element={<RequireSession><InterviewHistory /></RequireSession>} />
          <Route path="/pricing" element={<Pricing />} />
          <Route path="/report/:id" element={<RequireSession><InterviewReport /></RequireSession>} />
        </Routes>
      </Suspense>
    </LoadErrorBoundary>
  );
}
