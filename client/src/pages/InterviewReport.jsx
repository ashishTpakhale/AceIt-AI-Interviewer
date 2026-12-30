import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import api, { isCanceled } from "../utils/api";
import { PageState } from "../components/PageLayout";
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
  return error ? (
    <PageState error onRetry={() => setVersion(version + 1)} action={<Link className="button button-secondary" to="/history">Interview history</Link>}>
      {error}
    </PageState>
  ) : <PageState>Loading report…</PageState>;
}
