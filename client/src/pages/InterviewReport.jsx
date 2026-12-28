import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import api, { isCanceled } from "../utils/api";
import Step3Report from "../components/Step3Report";

export default function InterviewReport() {
  const { id } = useParams();
  const [result, setResult] = useState(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api.get("/api/interview/report/" + encodeURIComponent(id), { signal: controller.signal })
      .then(({ data }) => setResult({ id, version, report: data }))
      .catch((error) => {
        if (!isCanceled(error)) setResult({ id, version, error: error.response?.data?.message || "Could not load the report." });
      });
    return () => controller.abort();
  }, [id, version]);

  if (result?.id === id && result.version === version && result.report) return <Step3Report report={result.report} />;
  const error = result?.id === id && result.version === version ? result.error : null;
  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-3">
      {error ? <>
        <p role="alert">{error}</p>
        <button className="underline" onClick={() => setVersion(version + 1)}>Retry</button>
        <Link className="underline" to="/history">History</Link>
      </> : <p className="text-gray-500 text-lg">Loading report…</p>}
    </div>
  );
}
