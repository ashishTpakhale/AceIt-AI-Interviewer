import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import Step1SetUp from "../components/Step1SetUp";
import Step2Interview from "../components/Step2Interview";
import api, { isCanceled } from "../utils/api";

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

  if (!saved) return <p className="p-8 text-center">Loading interview…</p>;
  if (saved.error) return (
    <div className="p-8 text-center">
      <p role="alert">{saved.error}</p>
      <button className="mx-2 underline" onClick={() => setVersion(version + 1)}>Retry</button>
      <Link className="mx-2 underline" to="/history">History</Link>
    </div>
  );
  if (id && saved.interview) {
    if (saved.interview.status === "completed") {
      return <Link className="block p-8 text-center underline" to={"/report/" + id}>Open interview report</Link>;
    }
    return (
      <Step2Interview
        key={id}
        interviewData={saved.interview}
        freshStart={id === freshId}
        onFinish={() => navigate("/report/" + id, { replace: true })}
      />
    );
  }
  return (
    <div className="min-h-screen bg-gray-50">
      {saved.interview && (
        <div className="bg-emerald-50 p-4 text-center text-emerald-800">
          <Link className="font-semibold underline" to={"/interview?id=" + saved.interview.interviewId}>Resume unfinished interview</Link>
        </div>
      )}
      <Step1SetUp onStart={start} />
    </div>
  );
}
