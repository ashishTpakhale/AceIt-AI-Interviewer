import { BsDownload } from 'react-icons/bs';
import PageLayout, { PageHeading, PageState } from './PageLayout';
import { buildStyles, CircularProgressbar } from 'react-circular-progressbar';
import 'react-circular-progressbar/dist/styles.css';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import jsPDF from "jspdf"
import autoTable from "jspdf-autotable"

function Step3Report({ report }) {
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


  const downloadPDF = () => {
  const doc = new jsPDF("p", "mm", "a4");

  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 20;
  const contentWidth = pageWidth - margin * 2;

  let currentY = 25;

  // ================= TITLE =================
  doc.setFont("helvetica", "bold");
  doc.setFontSize(20);
  doc.setTextColor(34, 197, 94);
  doc.text("AceIt - AI Interview Performance Report", pageWidth / 2, currentY, {
    align: "center",
  });

  currentY += 5;

  // underline
  doc.setDrawColor(34, 197, 94);
  doc.line(margin, currentY + 2, pageWidth - margin, currentY + 2);

  currentY += 15;

  // ================= FINAL SCORE BOX =================
  doc.setFillColor(240, 253, 244);
  doc.roundedRect(margin, currentY, contentWidth, 20, 4, 4, "F");

  doc.setFontSize(14);
  doc.setTextColor(0, 0, 0);
  doc.text(
    `Final Score: ${finalScore}/10`,
    pageWidth / 2,
    currentY + 12,
    { align: "center" }
  );

  currentY += 30;

  // ================= SKILLS BOX =================
  doc.setFillColor(249, 250, 251);
  doc.roundedRect(margin, currentY, contentWidth, 30, 4, 4, "F");

  doc.setFontSize(12);

  doc.text(`Confidence: ${confidence}`, margin + 10, currentY + 10);
  doc.text(`Communication: ${communication}`, margin + 10, currentY + 18);
  doc.text(`Correctness: ${correctness}`, margin + 10, currentY + 26);

  currentY += 45;

  // ================= ADVICE =================
  let advice = "";

  if (finalScore >= 8) {
    advice =
      "Excellent performance. Maintain confidence and structure. Continue refining clarity and supporting answers with strong real-world examples.";
  } else if (finalScore >= 5) {
    advice =
      "Good foundation shown. Improve clarity and structure. Practice delivering concise, confident answers with stronger supporting examples.";
  } else {
    advice =
      "Significant improvement required. Focus on structured thinking, clarity, and confident delivery. Practice answering aloud regularly.";
  }

  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(220);
  doc.roundedRect(margin, currentY, contentWidth, 35, 4, 4);

  doc.setFont("helvetica", "bold");
  doc.text("Professional Advice", margin + 10, currentY + 10);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(11);

  const splitAdvice = doc.splitTextToSize(advice, contentWidth - 20);
  doc.text(splitAdvice, margin + 10, currentY + 20);

  currentY += 50;

  // ================= QUESTION TABLE =================
  autoTable(doc, {
  startY: currentY,
  rowPageBreak: "avoid",
  margin: { left: margin, right: margin },
  head: [["#", "Question", "Score", "Feedback"]],
  body: questionWiseScore.map((q, i) => [
    `${i + 1}`,
    q.question,
    `${q.score}/10`,
    q.feedback,
  ]),
  styles: {
    fontSize: 9,
    cellPadding: 5,
    valign: "top",
  },
  headStyles: {
    fillColor: [34, 197, 94],
    textColor: 255,
    halign: "center",
  },
  columnStyles: {
    0: { cellWidth: 10, halign: "center" }, // index
    1: { cellWidth: 55 }, // question
    2: { cellWidth: 20, halign: "center" }, // score
    3: { cellWidth: "auto" }, // feedback
  },
  alternateRowStyles: {
    fillColor: [249, 250, 251],
  },
});


  doc.save("AceIt_Interview_Report.pdf");
};

  return (
    <PageLayout>
      <PageHeading title="Interview report" description="Review your scores and feedback for each question."
        backTo="/history" backLabel="Interview history"
        actions={<button className="button button-primary" onClick={downloadPDF}><BsDownload aria-hidden="true" /> Download PDF</button>} />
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
