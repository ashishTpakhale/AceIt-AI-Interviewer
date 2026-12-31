import { lazy, Suspense, useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import PageLayout, { PageHeading, PageState } from "../components/PageLayout";
import Step1SetUp from "../components/Step1SetUp";
import api, { isCanceled } from "../utils/api";

const Step2Interview = lazy(() => import("../components/Step2Interview"));

export default function InterviewPage() {
  const [params, setParams] = useSearchParams();
  const id = params.get("id");
  const navigate = useNavigate();
  const [result, setResult] = useState(null);
  const [version, setVersion] = useState(0);
  const [freshId, setFreshId] = useState(null);
  const saved = result?.id === id && result?.version === version ? result : null;
  const hasSession = Boolean(saved);

  useEffect(() => {
    if (hasSession) return;
    const controller = new AbortController();
    const endpoint = id ? "/api/interview/session/" + encodeURIComponent(id) : "/api/interview/active";
    api.get(endpoint, { signal: controller.signal })
      .then(({ data }) => setResult({ id, version, interview: id ? data : data.interview }))
      .catch((error) => {
        if (!isCanceled(error)) setResult({ id, version, error: error.response?.data?.message || "Could not load your interview." });
      });
    return () => controller.abort();
  }, [hasSession, id, version]);

  const start = (interview) => {
    setFreshId(interview.interviewId);
    setResult({ id: interview.interviewId, version, interview });
    setParams({ id: interview.interviewId }, { replace: true });
  };

  if (!saved) return <PageState>Loading interview…</PageState>;
  if (saved.error) return (
    <PageState error onRetry={() => setVersion(version + 1)} action={<Link className="button button-secondary" to="/history">Interview history</Link>}>
      {saved.error}
    </PageState>
  );
  if (id && saved.interview) {
    if (saved.interview.status === "completed") {
      return (
        <PageState action={<Link className="button button-primary" to={"/report/" + id}>Open interview report</Link>}>
          This interview is complete.
        </PageState>
      );
    }
    return (
      <Suspense fallback={<PageState>Loading practice room…</PageState>}>
        <Step2Interview
          key={id}
          interviewData={saved.interview}
          freshStart={id === freshId}
          onFinish={() => navigate("/report/" + id, { replace: true })}
        />
      </Suspense>
    );
  }
  return (
    <PageLayout className="workspace-narrow">
      <PageHeading title="Set up your interview" description="Choose the role and experience you’d like to practice for." />
      {saved.interview && (
        <div className="notice mb-5 flex flex-wrap items-center justify-between gap-3">
          <p>You have an unfinished interview.</p>
          <Link className="button button-secondary button-small" to={"/interview?id=" + saved.interview.interviewId}>Resume interview</Link>
        </div>
      )}
      <Step1SetUp onStart={start} />
    </PageLayout>
  );
}
