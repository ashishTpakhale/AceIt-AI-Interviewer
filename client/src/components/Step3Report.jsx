import { useState } from "react";
import { BsDownload } from 'react-icons/bs';
import PageLayout, { PageHeading, PageState } from './PageLayout';
import { buildStyles, CircularProgressbar } from 'react-circular-progressbar';
import 'react-circular-progressbar/dist/styles.css';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"

function Step3Report({ report }) {
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState("");
  if (!report) return <PageState>Loading report…</PageState>;
  const {
    finalScore = 0,
    confidence = 0,
    communication = 0,
    correctness = 0,
    questionWiseScore = [],
  } = report;

  const questionScoreData = questionWiseScore.map((score, index) => ({
    name: `Q${index + 1}`,
    score: score.score || 0
  }))

  const skills = [
    { label: "Confidence", value: confidence },
    { label: "Communication", value: communication },
    { label: "Correctness", value: correctness },
  ];

  let performanceText = "";
  let shortTagline = "";

  if (finalScore >= 8) {
    performanceText = "Ready for job opportunities.";
    shortTagline = "Excellent clarity and structured responses.";
  } else if (finalScore >= 5) {
    performanceText = "Needs minor improvement before interviews.";
    shortTagline = "Good foundation, refine articulation.";
  } else {
    performanceText = "Significant improvement required.";
    shortTagline = "Work on clarity and confidence.";
  }

  const score = finalScore;
  const percentage = (score / 10) * 100;


  const downloadPDF = async () => {
    setDownloading(true);
    setDownloadError("");
    try {
      const { createInterviewPdf } = await import("../utils/interviewPdf");
      createInterviewPdf(report).save("AceIt_Interview_Report.pdf");
    } catch {
      setDownloadError("Could not download the PDF. Try again or reload the page.");
    } finally {
      setDownloading(false);
    }
  };

  return (
    <PageLayout>
      <PageHeading title="Interview report" description="Review your scores and feedback for each question."
        backTo="/history" backLabel="Interview history"
        actions={
          <button className="button button-primary" onClick={downloadPDF} disabled={downloading}>
            <BsDownload aria-hidden="true" /> {downloading ? "Preparing PDF…" : "Download PDF"}
          </button>
        } />
      {downloadError && <p role="alert" className="notice notice-error mb-5">{downloadError}</p>}
      <div className="report-grid">
        <div className="report-summary">
          <section className="surface report-card score-card">
            <h2 className="section-title">Overall score</h2>
            <div className="score-ring" role="img" aria-label={`Overall score ${score} out of 10`}>
              <CircularProgressbar value={percentage} text={`${score}/10`} styles={buildStyles({
                textSize: "20px",
                pathColor: "#285640",
                textColor: "#222c26",
                trailColor: "#dce2d8",
              })} />
            </div>
            <p className="font-bold">{performanceText}</p>
            <p className="muted mt-1 text-sm">{shortTagline}</p>
          </section>
          <section className="surface report-card">
            <h2 className="section-title">Skill evaluation</h2>
            <dl className="skill-list">
              {skills.map(({ label, value }) => (
                <div key={label}>
                  <div className="skill-label"><dt>{label}</dt><dd>{value}<small> / 10</small></dd></div>
                  <div className="skill-track" aria-hidden="true"><div style={{ width: `${value * 10}%` }} /></div>
                </div>
              ))}
            </dl>
          </section>
        </div>
        <div className="report-detail">
          <section className="surface report-card">
            <h2 className="section-title">Performance by question</h2>
            {questionScoreData.length ? (
              <div className="report-chart">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={questionScoreData} margin={{ top: 12, right: 13, bottom: 0, left: 0 }}>
                    <CartesianGrid stroke="#dce2d8" vertical={false} />
                    <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: "#566358", fontSize: 12 }} />
                    <YAxis domain={[0, 10]} width={28} axisLine={false} tickLine={false} tick={{ fill: "#566358", fontSize: 12 }} />
                    <Tooltip contentStyle={{ borderRadius: 8, borderColor: "#dce2d8", background: "#fffefa" }} />
                    <Area type="monotone" dataKey="score" name="Score" stroke="#285640" fill="#e0eddf"
                      strokeWidth={2} dot={{ r: 3, fill: "#285640" }} isAnimationActive={false} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            ) : <p className="muted mt-3 text-sm">No question scores are available.</p>}
          </section>
          <section className="surface report-card">
            <h2 className="section-title">Question breakdown</h2>
            {questionWiseScore.length ? (
              <ol className="question-list">
                {questionWiseScore.map((question, index) => (
                  <li key={index}>
                    <div className="question-heading">
                      <div className="min-w-0">
                        <p className="eyebrow">Question {index + 1}</p>
                        <h3>{question.question || "Question not available"}</h3>
                      </div>
                      <span className="chip">{question.score ?? 0}/10</span>
                    </div>
                    <div className="question-feedback">
                      <h4 className="text-sm font-bold">Feedback</h4>
                      <p>{question.feedback?.trim() || "No feedback available for this question."}</p>
                    </div>
                  </li>
                ))}
              </ol>
            ) : <p className="muted mt-3 text-sm">No question feedback is available.</p>}
          </section>
        </div>
      </div>
    </PageLayout>
  );
}

export default Step3Report;
